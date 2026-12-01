use crate::common::{TestApp, app};
use axum::{
    body::Body,
    http::{Request, StatusCode},
};
use backend::auth::upsert_admin;
use http_body_util::BodyExt;
use serde_json::{Value, json};
use tower::ServiceExt;

async fn login(app: &TestApp, name: &str) -> String {
    upsert_admin(&app.state.pool, name, "password123".into()).await.unwrap();
    let reply =
        app.call("POST", "/api/auth/login", None, Some(json!({ "username": name, "password": "password123" }))).await;
    reply.cookie.unwrap()
}

/// 一般使用者：拿掉 admin 角色
async fn login_user(app: &TestApp, name: &str) -> String {
    let cookie = login(app, name).await;
    sqlx::query("DELETE FROM user_roles WHERE user_id = (SELECT id FROM users WHERE username = ?)")
        .bind(name)
        .execute(&app.state.pool)
        .await
        .unwrap();
    cookie
}

/// 捷徑的呼叫方式：金鑰放在 X-Threads-Key 標頭
async fn lookup(app: &TestApp, key: Option<&str>, url: &str) -> (StatusCode, Value) {
    let mut request = Request::get(format!("/api/threads/video?url={url}"));
    if let Some(key) = key {
        request = request.header("x-threads-key", key);
    }
    let response = app.router.clone().oneshot(request.body(Body::empty()).unwrap()).await.unwrap();
    let status = response.status();
    let bytes = response.into_body().collect().await.unwrap().to_bytes();
    (status, serde_json::from_slice(&bytes).unwrap_or(Value::Null))
}

#[tokio::test]
async fn needs_a_key_and_one_lookup_per_ip_every_ten_seconds() {
    let app = app().await;
    let (status, body) = lookup(&app, None, "https%3A%2F%2Fwww.threads.com%2Ft%2Fabc").await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    assert!(body["error"].as_str().unwrap().contains("金鑰"), "{body}");
    let (status, body) = lookup(&app, Some("nope"), "https%3A%2F%2Fwww.threads.com%2Ft%2Fabc").await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    assert!(body["error"].as_str().unwrap().contains("金鑰"), "{body}");

    let alice = login_user(&app, "alice").await;
    let key = app.get("/api/threads/setup", Some(&alice)).await.body["key"].as_str().unwrap().to_owned();

    // 網址不對也算一次，不會打到 Threads
    let (status, body) = lookup(&app, Some(&key), "https%3A%2F%2Fexample.com%2Ft%2Fabc").await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
    assert_eq!(body["error"], "請貼上 Threads 貼文或 YouTube 影片的網址");
    let (status, body) = lookup(&app, Some(&key), "https%3A%2F%2Fwww.threads.com%2Ft%2Fabc").await;
    assert_eq!(status, StatusCode::TOO_MANY_REQUESTS, "{body}");
    assert_eq!(body["retry_after"], 10);
}

#[tokio::test]
async fn each_account_has_its_own_key() {
    let app = app().await;
    assert_eq!(app.get("/api/threads/setup", None).await.status, StatusCode::UNAUTHORIZED);

    let alice = login_user(&app, "alice").await;
    let bob = login_user(&app, "bob").await;
    let first = app.get("/api/threads/setup", Some(&alice)).await.body;
    assert_eq!(first["shortcut_url"], Value::Null);
    let key = first["key"].as_str().unwrap();
    assert_eq!(key.len(), 64);
    // 再來一次還是同一把
    assert_eq!(app.get("/api/threads/setup", Some(&alice)).await.body["key"], key);
    assert_ne!(app.get("/api/threads/setup", Some(&bob)).await.body["key"], key);

    // 換新的之後舊的失效
    let reset = app.call("POST", "/api/threads/setup/key", Some(&alice), None).await;
    assert_eq!(reset.status, StatusCode::OK);
    assert_ne!(reset.body["key"], key);
    let (status, _) = lookup(&app, Some(key), "https%3A%2F%2Fwww.threads.com%2Ft%2Fabc").await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);

    // 停用的帳號，金鑰也不能用
    let new_key = reset.body["key"].as_str().unwrap();
    sqlx::query("UPDATE users SET disabled = 1 WHERE username = 'alice'").execute(&app.state.pool).await.unwrap();
    let (status, _) = lookup(&app, Some(new_key), "https%3A%2F%2Fwww.threads.com%2Ft%2Fabc").await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn web_page_uses_the_login_session() {
    let app = app().await;
    let alice = login_user(&app, "alice").await;
    let path = "/api/threads/video?url=https%3A%2F%2Fexample.com%2Ft%2Fabc";

    // 有帶金鑰就只看金鑰：錯的金鑰不會改用登入的帳號
    let request = Request::get(path).header("cookie", &alice).header("x-threads-key", "nope");
    let response = app.router.clone().oneshot(request.body(Body::empty()).unwrap()).await.unwrap();
    assert_eq!(response.status(), StatusCode::UNAUTHORIZED);

    // 沒有金鑰、有登入就過得了驗證（網址不對才回 400）
    let reply = app.get(path, Some(&alice)).await;
    assert_eq!(reply.status, StatusCode::BAD_REQUEST, "{}", reply.body);
    assert_eq!(reply.body["error"], "請貼上 Threads 貼文或 YouTube 影片的網址");

    // YouTube 下載好的檔案用隨機代碼拿，不存在的代碼是 404
    assert_eq!(app.get("/api/threads/files/nope", None).await.status, StatusCode::NOT_FOUND);

    // 停用的帳號，登入狀態也不能用
    sqlx::query("UPDATE users SET disabled = 1 WHERE username = 'alice'").execute(&app.state.pool).await.unwrap();
    let reply = app.get(path, Some(&alice)).await;
    assert_eq!(reply.status, StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn admin_sets_the_shared_shortcut() {
    let app = app().await;
    let admin = login(&app, "admin").await;
    let alice = login_user(&app, "alice").await;
    let link = "https://www.icloud.com/shortcuts/15288f744743420f91b7eea0d039e739";

    let set = |cookie: String, url: &'static str| {
        let app = &app;
        async move { app.call("PUT", "/api/threads/setup/shortcut", Some(&cookie), Some(json!({ "url": url }))).await }
    };
    assert_eq!(set(alice.clone(), link).await.status, StatusCode::FORBIDDEN);
    assert_eq!(set(admin.clone(), "https://evil.com/shortcuts/abc").await.status, StatusCode::BAD_REQUEST);
    assert_eq!(set(admin.clone(), "https://www.icloud.com/shortcuts/").await.status, StatusCode::BAD_REQUEST);
    assert_eq!(set(admin.clone(), link).await.status, StatusCode::NO_CONTENT);
    assert_eq!(app.get("/api/threads/setup", Some(&alice)).await.body["shortcut_url"], link);

    assert_eq!(set(admin, "").await.status, StatusCode::NO_CONTENT);
    assert_eq!(app.get("/api/threads/setup", Some(&alice)).await.body["shortcut_url"], Value::Null);
}

#[tokio::test]
async fn downloads_are_private() {
    let app = app().await;
    let alice = login_user(&app, "alice").await;
    let bob = login_user(&app, "bob").await;
    for (user, url) in [
        ("alice", "https://www.threads.com/@a/post/A1"),
        ("alice", "https://www.threads.com/@a/post/A2"),
        ("bob", "https://www.threads.com/@b/post/B1"),
    ] {
        sqlx::query(
            "INSERT INTO threads_downloads (user_id, url, author, caption, video_count)
             SELECT id, ?, 'a', '說明', 1 FROM users WHERE username = ?",
        )
        .bind(url)
        .bind(user)
        .execute(&app.state.pool)
        .await
        .unwrap();
    }

    assert_eq!(app.get("/api/threads/downloads", None).await.status, StatusCode::UNAUTHORIZED);
    let mine = app.get("/api/threads/downloads", Some(&alice)).await.body;
    let urls: Vec<_> = mine.as_array().unwrap().iter().map(|d| d["url"].as_str().unwrap()).collect();
    // 新的在前，看不到別人的
    assert_eq!(urls, ["https://www.threads.com/@a/post/A2", "https://www.threads.com/@a/post/A1"]);

    let id = mine[0]["id"].as_i64().unwrap();
    let path = format!("/api/threads/downloads/{id}");
    assert_eq!(app.call("DELETE", &path, Some(&bob), None).await.status, StatusCode::NOT_FOUND);
    assert_eq!(app.call("DELETE", &path, Some(&alice), None).await.status, StatusCode::NO_CONTENT);
    assert_eq!(app.get("/api/threads/downloads", Some(&alice)).await.body.as_array().unwrap().len(), 1);
    assert_eq!(app.get("/api/threads/downloads", Some(&bob)).await.body.as_array().unwrap().len(), 1);
}

/// 假的 yt-relay hub：`fail` 是 None 時下載成功，否則工作以這個代碼失敗（no_worker 在建立時就失敗）
async fn fake_relay(fail: Option<&'static str>) -> String {
    use axum::{
        Json, Router,
        extract::Path,
        http::{HeaderMap, header},
        response::IntoResponse,
        routing::{get, post},
    };
    let authorized =
        |headers: &HeaderMap| headers.get(header::AUTHORIZATION).is_some_and(|v| v == "Bearer relay-secret");
    let router = Router::new()
        .route(
            "/api/jobs",
            post(move |headers: HeaderMap, Json(body): Json<Value>| async move {
                assert!(authorized(&headers));
                assert_eq!(body["kind"], "video");
                assert_eq!(body["url"], "https://www.youtube.com/watch?v=jNQXAC9IVRw");
                assert_eq!(body["maxDuration"], 1200);
                if fail == Some("no_worker") {
                    let error = json!({ "error": { "code": "no_worker", "message": "下載用的電腦都沒開" } });
                    return (StatusCode::SERVICE_UNAVAILABLE, Json(error)).into_response();
                }
                (StatusCode::ACCEPTED, Json(json!({ "id": "job1", "status": "queued", "result": null, "error": null })))
                    .into_response()
            }),
        )
        .route(
            "/api/jobs/{id}",
            get(move |headers: HeaderMap, Path(id): Path<String>| async move {
                assert!(authorized(&headers));
                Json(match fail {
                    Some(code) => json!({ "id": id, "status": "failed", "error": { "code": code, "message": "x" } }),
                    None => json!({ "id": id, "status": "done", "error": null, "result": {
                        "id": "jNQXAC9IVRw", "title": "Me at the zoo", "uploader": "jawed", "duration": 19,
                        "width": 320, "height": 240, "thumbnail": "https://i.ytimg.com/vi/x.jpg", "ext": "mp4", "size": 10
                    } }),
                })
            }),
        )
        .route(
            "/api/jobs/{id}/file",
            get(move |headers: HeaderMap, Path(id): Path<String>| async move {
                assert!(authorized(&headers));
                assert_eq!(id, "job1");
                if headers.get(header::RANGE).is_some_and(|v| v == "bytes=2-4") {
                    let headers = [(header::CONTENT_TYPE, "video/mp4"), (header::CONTENT_RANGE, "bytes 2-4/10")];
                    return (StatusCode::PARTIAL_CONTENT, headers, "234").into_response();
                }
                ([(header::CONTENT_TYPE, "video/mp4")], "0123456789").into_response()
            }),
        );
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
    url
}

async fn app_with_relay(relay: Option<String>) -> TestApp {
    let mut state = app().await.state;
    state.youtube = std::sync::Arc::new(backend::youtube::YouTube::new(relay.map(|url| (url, "relay-secret".into()))));
    TestApp { router: backend::router(state.clone(), std::path::Path::new("does-not-exist")), state }
}

/// 網頁版的呼叫方式，Host 和 X-Forwarded-Proto 跟經過 Traefik 時一樣
async fn send(app: &TestApp, path: &str, cookie: Option<&str>, range: Option<&str>) -> axum::response::Response {
    let mut request = Request::get(path).header("host", "ouyang.app").header("x-forwarded-proto", "https");
    if let Some(cookie) = cookie {
        request = request.header("cookie", cookie);
    }
    if let Some(range) = range {
        request = request.header("range", range);
    }
    app.router.clone().oneshot(request.body(Body::empty()).unwrap()).await.unwrap()
}

async fn json_of(response: axum::response::Response) -> (StatusCode, Value) {
    let status = response.status();
    let bytes = response.into_body().collect().await.unwrap().to_bytes();
    (status, serde_json::from_slice(&bytes).unwrap_or(Value::Null))
}

const YOUTUBE: &str = "/api/threads/video?url=https%3A%2F%2Fyoutu.be%2FjNQXAC9IVRw";

#[tokio::test]
async fn youtube_downloads_through_yt_relay() {
    let app = app_with_relay(Some(fake_relay(None).await)).await;
    let alice = login_user(&app, "alice").await;

    let (status, post) = json_of(send(&app, YOUTUBE, Some(&alice), None).await).await;
    assert_eq!(status, StatusCode::OK, "{post}");
    assert_eq!(post["source"], "youtube");
    assert_eq!(post["code"], "jNQXAC9IVRw");
    assert_eq!(post["author"], "jawed");
    assert_eq!(post["caption"], "Me at the zoo");
    assert_eq!(post["videos"][0]["width"], 320);
    let url = post["videos"][0]["url"].as_str().unwrap();
    let path = url.strip_prefix("https://ouyang.app").expect(url);
    assert!(path.starts_with("/api/threads/files/"), "{path}");

    // 檔案從 hub 轉送，不用登入；Range 原樣帶過去
    let response = send(&app, path, None, None).await;
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(response.headers()["content-type"], "video/mp4");
    assert_eq!(response.headers()["content-disposition"], "inline; filename=\"youtube_jNQXAC9IVRw.mp4\"");
    assert_eq!(response.into_body().collect().await.unwrap().to_bytes(), "0123456789");
    let response = send(&app, path, None, Some("bytes=2-4")).await;
    assert_eq!(response.status(), StatusCode::PARTIAL_CONTENT);
    assert_eq!(response.headers()["content-range"], "bytes 2-4/10");
    assert_eq!(response.into_body().collect().await.unwrap().to_bytes(), "234");

    let downloads = app.get("/api/threads/downloads", Some(&alice)).await.body;
    assert_eq!(downloads[0]["url"], "https://www.youtube.com/watch?v=jNQXAC9IVRw");
}

#[tokio::test]
async fn youtube_explains_why_it_cannot_download() {
    for (relay, status, message) in [
        (None, StatusCode::SERVICE_UNAVAILABLE, "還沒設定"),
        (Some("no_worker"), StatusCode::SERVICE_UNAVAILABLE, "電腦沒開"),
        (Some("age_restricted"), StatusCode::BAD_REQUEST, "年齡限制"),
        (Some("too_long"), StatusCode::BAD_REQUEST, "20 分鐘以內"),
        (Some("blocked"), StatusCode::SERVICE_UNAVAILABLE, "擋下"),
    ] {
        let url = match relay {
            Some(code) => Some(fake_relay(Some(code)).await),
            None => None,
        };
        let app = app_with_relay(url).await;
        let alice = login_user(&app, "alice").await;
        let (got, body) = json_of(send(&app, YOUTUBE, Some(&alice), None).await).await;
        assert_eq!(got, status, "{relay:?}: {body}");
        assert!(body["error"].as_str().unwrap().contains(message), "{relay:?}: {body}");
    }
}
