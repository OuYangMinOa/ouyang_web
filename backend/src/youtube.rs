//! YouTube 影片下載：跟 Threads 共用 `/api/threads/video`（同一把金鑰、同一份下載紀錄、同一個冷卻時間），
//! 貼的是 YouTube 網址就走這裡。
//!
//! YouTube 的串流網址綁下載者的 IP，而且影音分開，沒辦法像 Threads 一樣把 CDN 網址丟給捷徑；
//! YouTube 也擋資料中心的 IP，伺服器自己下載常被要求登入。所以下載交給 [yt-relay](https://github.com/OuYangMinOa/yt-relay)：
//! 同一台主機上的 hub 把工作派給家裡電腦上的 worker，worker 用那台電腦的網路跑 yt-dlp、合併成 H.264 + AAC 的 mp4 再傳回 hub。
//! 這裡建立工作、等它下載好，回傳 `/api/threads/files/<代碼>` 讓捷徑或網頁來拿，拿的時候再從 hub 轉送（支援 Range）。
//! 代碼是隨機的，拿檔案不用金鑰；[`KEEP`] 之後失效（hub 那邊也只留這麼久）。
//!
//! 只抓公開影片，最長 [`MAX_DURATION_SECS`]、最高 1080p、最大 1 GB。

use std::{
    collections::HashMap,
    sync::Mutex,
    time::{Duration, Instant},
};

use axum::{
    body::Body,
    extract::{self, State},
    http::{HeaderMap, HeaderValue, StatusCode, header},
    response::{IntoResponse, Response},
};
use reqwest::Url;
use serde::Deserialize;
use serde_json::json;
use tokio::sync::Semaphore;

use crate::{
    AppError, AppState,
    auth::random_token,
    threads::{Post, Video},
};

const HOSTS: &[&str] = &["youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com", "youtu.be"];
const MAX_DURATION_SECS: u64 = 20 * 60;
const MAX_HEIGHT: u64 = 1080;
const MAX_BYTES: u64 = 1024 * 1024 * 1024;
/// 下載好的檔案留多久
const KEEP: Duration = Duration::from_secs(60 * 60);
/// 最多等多久：worker 要下載再上傳，家裡的上傳頻寬比較慢
const WAIT: Duration = Duration::from_secs(10 * 60);
/// 同時最多幾個請求在等下載，其他的直接請他稍後再試
const CONCURRENT: usize = 3;

pub struct YouTube {
    /// 沒設定 yt-relay 就不能下載
    relay: Option<Relay>,
    http: reqwest::Client,
    slots: Semaphore,
    files: Mutex<HashMap<String, File>>,
}

struct Relay {
    /// hub 的網址，例如 `http://yt-relay:8080`
    url: String,
    token: String,
}

struct File {
    /// hub 的工作 id
    job: String,
    /// 下載時的檔名
    name: String,
    at: Instant,
}

/// hub 的工作（只取用得到的欄位，見 yt-relay 的 README）
#[derive(Deserialize)]
struct Job {
    id: String,
    status: String,
    result: Option<JobResult>,
    error: Option<JobError>,
}

#[derive(Deserialize)]
struct JobResult {
    id: String,
    #[serde(default)]
    title: String,
    #[serde(default)]
    uploader: String,
    width: Option<u64>,
    height: Option<u64>,
    #[serde(default)]
    thumbnail: String,
    #[serde(default)]
    ext: String,
}

#[derive(Deserialize)]
struct JobError {
    code: String,
    #[serde(default)]
    detail: String,
}

#[derive(Deserialize)]
struct ErrorBody {
    error: JobError,
}

impl Default for YouTube {
    /// 沒有 yt-relay：下載一律回 503
    fn default() -> Self {
        Self::new(None)
    }
}

impl YouTube {
    /// `relay` 是 hub 的網址和呼叫端金鑰
    pub fn new(relay: Option<(String, String)>) -> Self {
        let http = reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(5))
            // 長輪詢每次最多等 50 秒；轉送檔案時每一塊資料之間也不會隔這麼久
            .read_timeout(Duration::from_secs(70))
            // hub 送的影片不壓縮，原樣轉給使用者，Content-Length 和 Range 才對得上
            .no_gzip()
            .build()
            .expect("failed to build http client");
        Self {
            relay: relay.map(|(url, token)| Relay { url: url.trim_end_matches('/').to_owned(), token }),
            http,
            slots: Semaphore::new(CONCURRENT),
            files: Mutex::default(),
        }
    }

    /// `YT_RELAY_URL`（hub 的網址）和 `YT_RELAY_TOKEN`（呼叫端金鑰），兩個都有才能下載
    pub fn from_env() -> Self {
        let var = |name: &str| std::env::var(name).ok().filter(|v| !v.trim().is_empty());
        let relay = var("YT_RELAY_URL").zip(var("YT_RELAY_TOKEN"));
        if relay.is_none() {
            tracing::warn!("YT_RELAY_URL or YT_RELAY_TOKEN is not set, YouTube downloads are off");
        }
        Self::new(relay)
    }

    /// 下載一部影片，回傳跟 Threads 一樣格式的貼文；影片網址指向自己的 `/api/threads/files/…`
    pub async fn fetch(&self, id: &str, origin: &str) -> Result<Post, AppError> {
        let relay = self.relay.as_ref().ok_or(AppError::ServiceUnavailable("伺服器還沒設定 YouTube 下載"))?;
        let _permit =
            self.slots.try_acquire().map_err(|_| AppError::ServiceUnavailable("伺服器正在下載別的影片，請稍後再試"))?;
        self.sweep();

        // 網址是自己組的，不直接傳使用者貼的字。同一部影片 hub 會共用同一個工作，捷徑逾時重試也接得上
        let body = json!({
            "kind": "video",
            "url": format!("https://www.youtube.com/watch?v={id}"),
            "maxDuration": MAX_DURATION_SECS,
            "maxHeight": MAX_HEIGHT,
            "maxBytes": MAX_BYTES,
        });
        let request = self.http.post(format!("{}/api/jobs", relay.url)).json(&body).timeout(Duration::from_secs(15));
        let mut job = relay.call(request).await?;
        let deadline = Instant::now() + WAIT;
        while job.status == "queued" || job.status == "running" {
            if Instant::now() >= deadline {
                tracing::warn!(job = %job.id, "youtube download took too long");
                return Err(AppError::ServiceUnavailable("影片下載太久，請稍後再試"));
            }
            let url = format!("{}/api/jobs/{}?wait=50", relay.url, job.id);
            job = relay.call(self.http.get(url).timeout(Duration::from_secs(70))).await?;
        }
        if job.status == "failed" {
            let (code, detail) = job.error.map(|e| (e.code, e.detail)).unwrap_or_default();
            tracing::warn!(%id, %code, %detail, "youtube download failed");
            return Err(failure(&code));
        }
        let info = job.result.ok_or_else(|| AppError::Internal(format!("yt-relay job {} has no result", job.id)))?;

        let token = random_token()?;
        let ext = if info.ext.is_empty() { "mp4" } else { &info.ext };
        let name = format!("youtube_{}.{ext}", info.id);
        self.files.lock().unwrap().insert(token.clone(), File { job: job.id, name, at: Instant::now() });
        Ok(Post {
            source: "youtube",
            code: info.id,
            author: info.uploader,
            caption: info.title,
            videos: vec![Video {
                url: format!("{origin}/api/threads/files/{token}"),
                thumbnail: info.thumbnail,
                width: info.width.unwrap_or(0),
                height: info.height.unwrap_or(0),
            }],
        })
    }

    /// 忘掉放太久的檔案
    fn sweep(&self) {
        self.files.lock().unwrap().retain(|_, file| file.at.elapsed() < KEEP);
    }

    fn file(&self, token: &str) -> Option<(String, String)> {
        let files = self.files.lock().unwrap();
        files.get(token).filter(|file| file.at.elapsed() < KEEP).map(|file| (file.job.clone(), file.name.clone()))
    }
}

impl Relay {
    async fn call(&self, request: reqwest::RequestBuilder) -> Result<Job, AppError> {
        const UNREACHABLE: &str = "YouTube 下載服務暫時連不上，請稍後再試";
        let response = request.bearer_auth(&self.token).send().await.map_err(|error| {
            tracing::error!(%error, "yt-relay request failed");
            AppError::ServiceUnavailable(UNREACHABLE)
        })?;
        let status = response.status();
        let bytes = response.bytes().await.map_err(|error| {
            tracing::error!(%error, "yt-relay response failed");
            AppError::ServiceUnavailable(UNREACHABLE)
        })?;
        if status.is_success() {
            return serde_json::from_slice(&bytes).map_err(|e| AppError::Internal(format!("yt-relay job: {e}")));
        }
        let Ok(body) = serde_json::from_slice::<ErrorBody>(&bytes) else {
            tracing::error!(%status, "yt-relay answered without an error body");
            return Err(AppError::ServiceUnavailable(UNREACHABLE));
        };
        if status == StatusCode::UNAUTHORIZED {
            tracing::error!("yt-relay rejected YT_RELAY_TOKEN");
        }
        Err(failure(&body.error.code))
    }
}

/// yt-relay 的失敗代碼 → 給使用者看的
fn failure(code: &str) -> AppError {
    match code {
        "no_worker" => AppError::ServiceUnavailable("下載 YouTube 用的電腦沒開，請稍後再試"),
        "age_restricted" => AppError::BadRequest("這部影片有年齡限制，沒辦法下載".into()),
        "blocked" => AppError::ServiceUnavailable("YouTube 暫時擋下了下載，請過一陣子再試"),
        "unavailable" => AppError::BadRequest("找不到這部影片，可能是私人、會員限定或已刪除".into()),
        "not_started" => AppError::BadRequest("直播或首播還沒開始，沒辦法下載".into()),
        "live" | "too_long" | "too_large" => {
            AppError::BadRequest(format!("只能下載 {} 分鐘以內、1 GB 以下的影片，直播也不行", MAX_DURATION_SECS / 60))
        }
        "bad_request" => AppError::BadRequest("請貼上 YouTube 影片的網址".into()),
        "timeout" => AppError::ServiceUnavailable("影片下載太久，請稍後再試"),
        "unauthorized" => AppError::ServiceUnavailable("YouTube 下載服務的設定有誤"),
        _ => AppError::ServiceUnavailable("YouTube 暫時下載不了，請稍後再試"),
    }
}

/// 下載好的影片：從 hub 轉送，Range 原樣帶過去，網頁的 `<video>` 才能拖曳進度
pub async fn file(
    State(state): State<AppState>,
    extract::Path(token): extract::Path<String>,
    headers: HeaderMap,
) -> Response {
    let youtube = &state.youtube;
    let (Some(relay), Some((job, name))) = (&youtube.relay, youtube.file(&token)) else {
        return AppError::NotFound.into_response();
    };
    let mut request = youtube.http.get(format!("{}/api/jobs/{job}/file", relay.url)).bearer_auth(&relay.token);
    for header_name in [header::RANGE, header::IF_RANGE] {
        if let Some(value) = headers.get(&header_name) {
            request = request.header(header_name, value);
        }
    }
    let upstream = match request.send().await {
        Ok(upstream) => upstream,
        Err(error) => {
            tracing::error!(%error, "yt-relay file request failed");
            return AppError::ServiceUnavailable("影片暫時拿不到，請稍後再試").into_response();
        }
    };
    let status = upstream.status();
    if status == StatusCode::NOT_FOUND {
        return AppError::NotFound.into_response();
    }
    if !status.is_success() && status != StatusCode::RANGE_NOT_SATISFIABLE {
        tracing::error!(%status, "yt-relay file request failed");
        return AppError::ServiceUnavailable("影片暫時拿不到，請稍後再試").into_response();
    }

    let mut response = Response::builder().status(status);
    for header_name in
        [header::CONTENT_TYPE, header::CONTENT_LENGTH, header::CONTENT_RANGE, header::ACCEPT_RANGES, header::ETAG]
    {
        if let Some(value) = upstream.headers().get(&header_name) {
            response = response.header(header_name, value);
        }
    }
    if let Ok(value) = HeaderValue::from_str(&format!("inline; filename=\"{name}\"")) {
        response = response.header(header::CONTENT_DISPOSITION, value);
    }
    let body = futures_util::stream::try_unfold(upstream, |mut upstream| async move {
        Ok::<_, reqwest::Error>(upstream.chunk().await?.map(|chunk| (chunk, upstream)))
    });
    response.body(Body::from_stream(body)).unwrap_or_else(|_| AppError::NotFound.into_response())
}

/// 捷徑要完整的網址才下載得到。Traefik 會帶 `X-Forwarded-Proto`，本機開發沒有就當 http。
pub fn origin(headers: &HeaderMap) -> String {
    let header = |name: &str| headers.get(name).and_then(|v| v.to_str().ok()).filter(|v| !v.is_empty());
    let proto = header("x-forwarded-proto").unwrap_or("http");
    let host = header(header::HOST.as_str()).unwrap_or("localhost");
    format!("{proto}://{host}")
}

/// 從貼上的文字裡找出 YouTube 影片的 id；不是 YouTube 的網址就是 None
pub fn video_id(input: &str) -> Option<String> {
    input.split_whitespace().find_map(parse_video_id)
}

fn parse_video_id(input: &str) -> Option<String> {
    let input = if input.contains("://") { input.to_owned() } else { format!("https://{input}") };
    let url = Url::parse(&input).ok()?;
    if !matches!(url.scheme(), "http" | "https") || !url.host_str().is_some_and(|host| HOSTS.contains(&host)) {
        return None;
    }
    let segments: Vec<&str> = url.path_segments()?.filter(|s| !s.is_empty()).collect();
    let id = match (url.host_str()?, segments.as_slice()) {
        ("youtu.be", [id, ..]) => id.to_string(),
        (_, ["watch"]) => url.query_pairs().find(|(k, _)| k == "v")?.1.into_owned(),
        (_, ["shorts" | "live" | "embed" | "v", id, ..]) => id.to_string(),
        _ => return None,
    };
    (id.len() == 11 && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')).then_some(id)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_video_id() {
        for (input, id) in [
            ("https://www.youtube.com/watch?v=jNQXAC9IVRw", "jNQXAC9IVRw"),
            ("https://youtube.com/watch?feature=share&v=jNQXAC9IVRw&t=10", "jNQXAC9IVRw"),
            ("m.youtube.com/watch?v=jNQXAC9IVRw", "jNQXAC9IVRw"),
            ("https://music.youtube.com/watch?v=jNQXAC9IVRw&list=RD", "jNQXAC9IVRw"),
            ("https://youtu.be/jNQXAC9IVRw?si=abc", "jNQXAC9IVRw"),
            ("https://www.youtube.com/shorts/aBc-_12345x", "aBc-_12345x"),
            ("https://www.youtube.com/live/aBc-_12345x?feature=share", "aBc-_12345x"),
            ("看這個 https://youtu.be/jNQXAC9IVRw 笑死", "jNQXAC9IVRw"),
        ] {
            assert_eq!(video_id(input).as_deref(), Some(id), "{input}");
        }
        for bad in [
            "https://www.threads.com/@a/post/X",
            "https://evil.com/watch?v=jNQXAC9IVRw",
            "https://youtube.com.evil.com/watch?v=jNQXAC9IVRw",
            "https://www.youtube.com/@channel",
            "https://www.youtube.com/watch?v=short",
            "https://www.youtube.com/watch?v=--rm-rf-xx;",
            "https://youtu.be/",
            "ftp://youtu.be/jNQXAC9IVRw",
            "",
        ] {
            assert_eq!(video_id(bad), None, "{bad}");
        }
    }

    #[test]
    fn explains_failures() {
        let message = |code: &str| failure(code).to_string();
        assert!(message("blocked").contains("擋下"));
        assert!(message("age_restricted").contains("年齡"));
        assert!(message("unavailable").contains("私人"));
        assert!(message("too_long").contains("20 分鐘"));
        assert!(message("no_worker").contains("電腦沒開"));
        assert!(message("something new").contains("暫時"));
    }

    #[test]
    fn origin_follows_proxy() {
        let mut headers = HeaderMap::new();
        assert_eq!(origin(&headers), "http://localhost");
        headers.insert(header::HOST, HeaderValue::from_static("ouyang.app"));
        headers.insert("x-forwarded-proto", HeaderValue::from_static("https"));
        assert_eq!(origin(&headers), "https://ouyang.app");
    }
}
