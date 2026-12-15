use std::sync::atomic::Ordering;

use crate::common::app;
use axum::{
    body::Body,
    http::{Request, StatusCode, header},
};
use backend::{AppState, healthcheck, router};
use http_body_util::BodyExt;
use serde_json::json;
use tower::ServiceExt;

#[tokio::test]
async fn health_reports_ok() {
    let app = app().await;
    let reply = app.get("/api/health", None).await;
    assert_eq!(reply.status, StatusCode::OK);
    assert_eq!(reply.body["status"], "ok");
    assert_eq!(reply.body["env"], "test");
    assert_eq!(reply.body["commit"], "test-sha");
}

/// 每個回應都帶安全性標頭；HSTS 只在 HTTPS 的環境（COOKIE_SECURE=true）送
#[tokio::test]
async fn responses_carry_security_headers() {
    for secure in [true, false] {
        let mut state = app().await.state;
        state.cookie_secure = secure;
        let router = router(state, std::path::Path::new("missing-static-dir"));
        for path in ["/api/health", "/games"] {
            let response = router.clone().oneshot(Request::get(path).body(Body::empty()).unwrap()).await.unwrap();
            let headers = response.headers();
            let value = |name: header::HeaderName| headers.get(name).map(|v| v.to_str().unwrap().to_owned());
            assert_eq!(
                value(header::STRICT_TRANSPORT_SECURITY),
                secure.then(|| "max-age=63072000; includeSubDomains".to_owned()),
                "{path} secure={secure}"
            );
            assert_eq!(value(header::X_CONTENT_TYPE_OPTIONS).as_deref(), Some("nosniff"), "{path}");
            assert_eq!(value(header::REFERRER_POLICY).as_deref(), Some("strict-origin-when-cross-origin"), "{path}");
            assert_eq!(
                value(header::CONTENT_SECURITY_POLICY).as_deref(),
                Some("object-src 'none'; base-uri 'self'"),
                "{path}"
            );
        }
    }
}

#[tokio::test]
async fn draining_fails_health_but_keeps_serving() {
    let app = app().await;
    app.state.draining.store(true, Ordering::Relaxed);

    let reply = app.get("/api/health", None).await;
    assert_eq!(reply.status, StatusCode::SERVICE_UNAVAILABLE);
    assert_eq!(reply.body["status"], "draining");

    assert_eq!(app.get("/api/messages", None).await.status, StatusCode::OK);
}

#[tokio::test]
async fn healthcheck_command_hits_running_server() {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    tokio::spawn(axum::serve(listener, app().await.router).into_future());

    let healthy = tokio::task::spawn_blocking(move || healthcheck(port)).await.unwrap();
    assert!(healthy);

    // 沒有服務在聽的 port 要回報失敗
    let unused = std::net::TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
    assert!(!tokio::task::spawn_blocking(move || healthcheck(unused)).await.unwrap());
}

#[tokio::test]
async fn created_messages_are_listed_newest_first() {
    let app = app().await;
    let created = app.call("POST", "/api/messages", None, Some(json!({ "content": "  hello  " }))).await;
    assert_eq!(created.status, StatusCode::CREATED);
    assert_eq!(created.body["content"], "hello");
    app.call("POST", "/api/messages", None, Some(json!({ "content": "world" }))).await;

    let list = app.get("/api/messages", None).await;
    assert_eq!(list.status, StatusCode::OK);
    let contents: Vec<_> = list.body.as_array().unwrap().iter().map(|m| m["content"].clone()).collect();
    assert_eq!(contents, [json!("world"), json!("hello")]);
}

#[tokio::test]
async fn blank_message_is_rejected() {
    let app = app().await;
    let reply = app.call("POST", "/api/messages", None, Some(json!({ "content": "   " }))).await;
    assert_eq!(reply.status, StatusCode::BAD_REQUEST);
    assert!(reply.body["error"].is_string());
}

#[tokio::test]
async fn unknown_api_route_is_json_404() {
    let app = app().await;
    let reply = app.get("/api/nope", None).await;
    assert_eq!(reply.status, StatusCode::NOT_FOUND);
    assert_eq!(reply.body["error"], "not found");
}

#[tokio::test]
async fn static_files_use_precompressed_gzip() {
    let dir = std::env::temp_dir().join(format!("ouyang-static-{}", std::process::id()));
    std::fs::create_dir_all(dir.join("assets")).unwrap();
    std::fs::write(dir.join("index.html"), "<html>").unwrap();
    std::fs::write(dir.join("assets/app.js"), "plain").unwrap();
    std::fs::write(dir.join("assets/app.js.gz"), "gzipped").unwrap();

    let pool = sqlx::SqlitePool::connect("sqlite::memory:").await.unwrap();
    let app = router(AppState::new(pool, "test", "test-sha"), &dir);
    let fetch = |gzip: bool| {
        let mut request = Request::builder().uri("/assets/app.js");
        if gzip {
            request = request.header(header::ACCEPT_ENCODING, "gzip");
        }
        let app = app.clone();
        async move {
            let response = app.oneshot(request.body(Body::empty()).unwrap()).await.unwrap();
            let encoding = response.headers().get(header::CONTENT_ENCODING).map(|v| v.to_str().unwrap().to_owned());
            let body = response.into_body().collect().await.unwrap().to_bytes();
            (encoding, String::from_utf8(body.to_vec()).unwrap())
        }
    };

    assert_eq!(fetch(true).await, (Some("gzip".into()), "gzipped".into()));
    assert_eq!(fetch(false).await, (None, "plain".into()));
    std::fs::remove_dir_all(&dir).unwrap();
}

#[tokio::test]
async fn dot_paths_are_404_instead_of_index() {
    let dir = std::env::temp_dir().join(format!("ouyang-dot-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join("index.html"), "<html>").unwrap();

    let pool = sqlx::SqlitePool::connect("sqlite::memory:").await.unwrap();
    let app = router(AppState::new(pool, "test", "test-sha"), &dir);
    let status = |path: &'static str| {
        let app = app.clone();
        async move { app.oneshot(Request::builder().uri(path).body(Body::empty()).unwrap()).await.unwrap().status() }
    };

    for path in ["/.git/config", "/.vscode/sftp.json", "/foo/.htaccess", "/.envrc"] {
        assert_eq!(status(path).await, StatusCode::NOT_FOUND, "{path}");
    }
    // `.env` 會拿到假的設定檔（honeypot.rs），不是 index.html
    assert_eq!(status("/.env").await, StatusCode::OK);
    // 前端路由照樣拿到 index.html
    assert_eq!(status("/games/tetris").await, StatusCode::OK);
    std::fs::remove_dir_all(&dir).unwrap();
}
