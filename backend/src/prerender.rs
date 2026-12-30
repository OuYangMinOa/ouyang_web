//! 前端打包時預先產生的頁面和文字檔（`frontend/scripts/site-catalog.mjs`），給不跑 JavaScript 的爬蟲
//! （搜尋引擎、AI、公司防火牆的網站分類）看。React 是單頁應用，每個網址本來都拿到同一份 index.html，
//! 所以打包時依頁面寫成幾份，這裡依網址回：
//!
//! - `/`：`index.html`，首頁自己的標題、說明、canonical 和內容。ServeDir 直接當靜態檔送（打包時另存了 .gz），不經過這裡
//! - `/about`：`.prerender/about.html`，關於頁
//! - 其他網址：`.prerender/spa.html`，標題是站名、內容是首頁（React 載入後換成那一頁）。
//!   canonical 和 og:url 要看網址，這裡在 `</head>` 前補上；帶參數或結尾斜線的網址都指向同一個正式網址
//! - 靠傳網址給別人的頁面（一張拼圖）：同一份 spa.html，標題和說明換成它自己的，見 `Prerender::unlisted`
//! - `/llms.txt`、`/index.md`：給 AI 看的網站簡介，和首頁的 Markdown 版
//!
//! `.prerender` 是點開頭的資料夾，`hide_dot_paths` 讓 `/.prerender/…` 回 404，只能從這裡的路由拿到。
//! 這版之前打包的前端（和只放了 index.html 的測試）沒有 `.prerender`：照舊回 index.html。

use std::path::{Path, PathBuf};

use axum::{
    extract::{Request, State},
    http::{StatusCode, header},
    response::{IntoResponse, Response},
};
use tower::ServiceExt;
use tower_http::services::ServeFile;

use crate::{crawlers::escape_xml, site_origin};

const DIR: &str = ".prerender";

#[derive(Clone)]
pub struct Prerender {
    /// 前端打包出來的資料夾（`STATIC_DIR`）
    static_dir: PathBuf,
    /// HTTPS 的環境：沒經過 Traefik（沒有 X-Forwarded-Proto）時 canonical 也用 https
    secure: bool,
}

impl Prerender {
    pub fn new(static_dir: &Path, secure: bool) -> Self {
        Self { static_dir: static_dir.to_owned(), secure }
    }

    /// 首頁和關於頁以外的前端頁面：spa.html 補上這一頁的 canonical 和 og:url
    pub async fn page(&self, request: Request) -> Response {
        self.shell(request, |html| html).await
    }

    /// 拿到網址的人才知道的頁面：標題和說明換成它自己的，貼到聊天室的預覽才看得出是什麼；請搜尋引擎不要收錄
    pub async fn unlisted(&self, request: Request, title: &str, description: &str) -> Response {
        self.shell(request, |html| with_card(&html, title, description)).await
    }

    async fn shell(&self, request: Request, dress: impl FnOnce(String) -> String) -> Response {
        let Ok(html) = tokio::fs::read_to_string(self.static_dir.join(DIR).join("spa.html")).await else {
            return self.index(request).await;
        };
        let html = dress(html);
        let html = match site_origin(request.headers(), self.secure) {
            Some(origin) => with_page_url(&html, &format!("{origin}{}", canonical_path(request.uri().path()))),
            None => html,
        };
        ([(header::CONTENT_TYPE, "text/html; charset=utf-8")], html).into_response()
    }

    /// 沒有 spa.html 時的老樣子：每個網址都回 index.html
    async fn index(&self, request: Request) -> Response {
        let index = ServeFile::new(self.static_dir.join("index.html")).precompressed_gzip();
        match index.oneshot(request).await {
            Ok(response) => response.into_response(),
            Err(never) => match never {},
        }
    }

    async fn text(&self, name: &str, content_type: &'static str) -> Response {
        match tokio::fs::read_to_string(self.static_dir.join(DIR).join(name)).await {
            Ok(text) => ([(header::CONTENT_TYPE, content_type)], text).into_response(),
            Err(_) => (StatusCode::NOT_FOUND, "前端還沒 build").into_response(),
        }
    }
}

/// 前端路由（ServeDir 找不到檔案的網址）
pub async fn page(State(prerender): State<Prerender>, request: Request) -> Response {
    prerender.page(request).await
}

/// GET /about：關於頁有自己打包好的 HTML（另存了 .gz）；還沒有的話跟其他網址一樣
pub async fn about(State(prerender): State<Prerender>, request: Request) -> Response {
    let file = prerender.static_dir.join(DIR).join("about.html");
    if !tokio::fs::try_exists(&file).await.unwrap_or(false) {
        return prerender.page(request).await;
    }
    match ServeFile::new(file).precompressed_gzip().oneshot(request).await {
        Ok(response) => response.into_response(),
        Err(never) => match never {},
    }
}

/// GET /llms.txt：給 AI 看的網站簡介和頁面清單（https://llmstxt.org）
pub async fn llms_txt(State(prerender): State<Prerender>) -> Response {
    prerender.text("llms.txt", "text/plain; charset=utf-8").await
}

/// GET /index.md：首頁的 Markdown 版，首頁的 `<link rel="alternate" type="text/markdown">` 指到這裡
pub async fn index_md(State(prerender): State<Prerender>) -> Response {
    prerender.text("index.md", "text/markdown; charset=utf-8").await
}

/// 正式網址的路徑：去掉結尾的斜線，`/games/` 和 `/games` 是同一頁
fn canonical_path(path: &str) -> &str {
    match path.trim_end_matches('/') {
        "" => "/",
        trimmed => trimmed,
    }
}

/// 在 `</head>` 前補上這一頁的 canonical 和 og:url
fn with_page_url(html: &str, url: &str) -> String {
    let url = escape_xml(url);
    let tags = format!(
        "  <link rel=\"canonical\" href=\"{url}\" />\n    <meta property=\"og:url\" content=\"{url}\" />\n  </head>"
    );
    html.replacen("</head>", &tags, 1)
}

/// 換上這一頁自己的標題和說明
fn with_card(html: &str, title: &str, description: &str) -> String {
    let html = replace_between(html, "<title>", "</title>", title);
    let html = replace_between(&html, "<meta property=\"og:title\" content=\"", "\"", title);
    let html = replace_between(&html, "<meta property=\"og:description\" content=\"", "\"", description);
    let html = replace_between(&html, "<meta name=\"description\" content=\"", "\"", description);
    html.replacen("</head>", "  <meta name=\"robots\" content=\"noindex\" />\n  </head>", 1)
}

/// 把 `before` 到下一個 `after` 之間換成 `text`；找不到就不動
fn replace_between(html: &str, before: &str, after: &str, text: &str) -> String {
    let Some(start) = html.find(before).map(|at| at + before.len()) else { return html.to_owned() };
    let Some(len) = html[start..].find(after) else { return html.to_owned() };
    format!("{}{}{}", &html[..start], escape_xml(text), &html[start + len..])
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_page_can_wear_its_own_title() {
        let html = "<head><title>歐陽天地</title><meta name=\"description\" content=\"網站\" />\
                    <meta property=\"og:title\" content=\"歐陽天地\" /><meta property=\"og:description\" content=\"網站\" /></head>";
        let page = with_card(html, "\"貓\"</title><script>", "96 片");
        assert_eq!(
            page,
            "<head><title>&quot;貓&quot;&lt;/title&gt;&lt;script&gt;</title><meta name=\"description\" content=\"96 片\" />\
             <meta property=\"og:title\" content=\"&quot;貓&quot;&lt;/title&gt;&lt;script&gt;\" />\
             <meta property=\"og:description\" content=\"96 片\" />  <meta name=\"robots\" content=\"noindex\" />\n  </head>"
        );
        // 少了哪個標籤就跳過
        assert_eq!(replace_between("<title>x", "<title>", "</title>", "y"), "<title>x");
        assert_eq!(replace_between("x", "<title>", "</title>", "y"), "x");
    }

    #[test]
    fn trailing_slashes_point_to_the_same_page() {
        assert_eq!(canonical_path("/games/"), "/games");
        assert_eq!(canonical_path("/games//"), "/games");
        assert_eq!(canonical_path("/games/tetris"), "/games/tetris");
        assert_eq!(canonical_path("/"), "/");
        assert_eq!(canonical_path("//"), "/");
    }

    #[test]
    fn page_url_goes_right_before_head_closes() {
        let html = "<html>\n  <head>\n    <title>歐陽天地</title>\n  </head>\n  <body></body>\n</html>";
        assert_eq!(
            with_page_url(html, "https://ouyang.app/games"),
            "<html>\n  <head>\n    <title>歐陽天地</title>\n    <link rel=\"canonical\" href=\"https://ouyang.app/games\" />\n    \
             <meta property=\"og:url\" content=\"https://ouyang.app/games\" />\n  </head>\n  <body></body>\n</html>"
        );
        // 網址裡的引號不會跑出屬性
        assert!(with_page_url(html, "https://ouyang.app/a\"b<c").contains("href=\"https://ouyang.app/a&quot;b&lt;c\""));
        // 沒有 </head> 就不動
        assert_eq!(with_page_url("<title>x</title>", "https://ouyang.app/x"), "<title>x</title>");
    }
}
