//! 給爬蟲的 robots.txt 和 sitemap.xml（crawlers.rs）：只有正式站讓人爬，
//! 網站地圖和要登入的 APP 都照前端 build 時產生的功能清單。

use std::path::PathBuf;

use axum::{
    body::Body,
    http::{Request, StatusCode, header},
};
use backend::router;
use http_body_util::BodyExt;
use serde_json::json;
use tower::ServiceExt;

use crate::common::{TestApp, app};

/// 前端 build 出來的檔案：index.html（前端的頁面）和功能清單
fn static_dir(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("crawlers-{name}-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join("index.html"), "<!doctype html><title>ouyang.app</title>").unwrap();
    let catalog = json!({ "items": [
        { "kind": "app", "name": "小遊戲", "url": "/games" },
        { "kind": "app", "name": "AI 助手", "url": "/ai", "login": true },
        { "kind": "app", "name": "系統管理", "url": "/admin", "permission": "admin.users" },
        { "kind": "tool", "name": "QR Code", "url": "/tools/qrcode" },
        { "kind": "game", "name": "俄羅斯方塊 99", "url": "/games/tetris" },
        { "kind": "page", "name": "回報與許願", "url": "/feedback" },
        { "kind": "page", "name": "我的帳號", "url": "/account", "login": true },
    ] });
    std::fs::write(dir.join("site-catalog.json"), catalog.to_string()).unwrap();
    dir
}

/// `env` 環境的 app，前端的檔案在 `dir`
async fn app_in(env: &str, dir: &PathBuf) -> TestApp {
    let mut state = app().await.state;
    state.app_env = env.into();
    state.site_catalog = dir.join("site-catalog.json");
    TestApp { router: router(state.clone(), dir), state }
}

/// 經過 Traefik 的 GET：Host 是正式站的網址、X-Forwarded-Proto 是 https
async fn get(app: &TestApp, path: &str) -> (StatusCode, String, String) {
    let request = Request::get(path)
        .header(header::HOST, "ouyang.app")
        .header("x-forwarded-proto", "https")
        .body(Body::empty())
        .unwrap();
    let response = app.router.clone().oneshot(request).await.unwrap();
    let status = response.status();
    let kind = response.headers().get(header::CONTENT_TYPE).map(|v| v.to_str().unwrap().to_owned()).unwrap_or_default();
    let bytes = response.into_body().collect().await.unwrap().to_bytes();
    (status, kind, String::from_utf8(bytes.to_vec()).unwrap())
}

#[tokio::test]
async fn only_prod_lets_crawlers_in() {
    let dir = static_dir("robots");
    // staging、本機：整站都不讓爬（前端有 index.html 也一樣是這裡回，不是前端的頁面）
    for env in ["staging", "dev"] {
        let (status, kind, body) = get(&app_in(env, &dir).await, "/robots.txt").await;
        assert_eq!((status, kind.as_str()), (StatusCode::OK, "text/plain; charset=utf-8"), "{env}");
        assert_eq!(body, "User-agent: *\nDisallow: /\n", "{env}");
    }

    let (status, _, body) = get(&app_in("prod", &dir).await, "/robots.txt").await;
    assert_eq!(status, StatusCode::OK);
    let lines: Vec<&str> = body.lines().collect();
    for line in [
        "User-agent: *",
        "Disallow: /api/",
        "Disallow: /s/",
        // 要登入或權限的 APP 和頁面
        "Disallow: /ai$",
        "Disallow: /ai/",
        "Disallow: /admin$",
        "Disallow: /admin/",
        "Disallow: /account$",
        "Sitemap: https://ouyang.app/sitemap.xml",
    ] {
        assert!(lines.contains(&line), "少了 {line}：\n{body}");
    }
    // 不用登入的都可以爬
    for public in ["/games", "/tools", "/feedback"] {
        assert!(!lines.iter().any(|l| l.starts_with(&format!("Disallow: {public}"))), "{public} 被擋了：\n{body}");
    }

    // 前端還沒 build（沒有功能清單）：照樣回，只是少了要登入的 APP
    let mut state = app().await.state;
    state.app_env = "prod".into();
    state.site_catalog = dir.join("missing.json");
    let bare = TestApp { router: router(state.clone(), &dir), state };
    let (status, _, body) = get(&bare, "/robots.txt").await;
    assert_eq!(status, StatusCode::OK);
    assert!(body.contains("Disallow: /api/\n") && !body.contains("/ai$"), "{body}");
}

#[tokio::test]
async fn sitemap_lists_public_pages() {
    let dir = static_dir("sitemap");
    let app = app_in("prod", &dir).await;
    let (status, kind, body) = get(&app, "/sitemap.xml").await;
    assert_eq!((status, kind.as_str()), (StatusCode::OK, "application/xml; charset=utf-8"));
    assert!(body.starts_with("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<urlset "), "{body}");
    let locs: Vec<&str> =
        body.lines().filter_map(|l| l.trim().strip_prefix("<url><loc>")?.strip_suffix("</loc></url>")).collect();
    assert_eq!(
        locs,
        [
            "https://ouyang.app/",
            "https://ouyang.app/games",
            "https://ouyang.app/tools/qrcode",
            "https://ouyang.app/games/tetris",
            "https://ouyang.app/feedback",
        ]
    );

    // 沒有功能清單：404，不要回一個只有首頁的地圖
    let mut state = app.state.clone();
    state.site_catalog = dir.join("missing.json");
    let bare = TestApp { router: router(state.clone(), &dir), state };
    assert_eq!(get(&bare, "/sitemap.xml").await.0, StatusCode::NOT_FOUND);
}

/// 打包時產生的頁面（prerender.rs）：首頁照樣是靜態檔，關於頁有自己的 HTML，其他網址拿到共用的空殼，
/// 補上自己的 canonical 和 og:url，帶參數和結尾斜線的都指向同一個正式網址
#[tokio::test]
async fn every_page_gets_its_own_canonical() {
    let dir = static_dir("prerender");
    let home = "<html><head><link rel=\"canonical\" href=\"https://ouyang.app/\" /></head><body>首頁</body></html>";
    std::fs::write(dir.join("index.html"), home).unwrap();
    std::fs::create_dir_all(dir.join(".prerender")).unwrap();
    std::fs::write(
        dir.join(".prerender/spa.html"),
        "<html><head>\n    <title>歐陽天地</title>\n  </head><body></body></html>",
    )
    .unwrap();
    std::fs::write(dir.join(".prerender/about.html"), "<title>關於歐陽天地</title>").unwrap();
    std::fs::write(dir.join(".prerender/llms.txt"), "# 歐陽天地").unwrap();
    std::fs::write(dir.join(".prerender/index.md"), "# 歐陽明崴").unwrap();
    let app = app_in("prod", &dir).await;

    // 首頁：打包好的靜態檔，canonical 本來就在裡面
    assert_eq!(get(&app, "/").await.2, home);

    for (path, url) in [
        ("/games", "https://ouyang.app/games"),
        ("/games/", "https://ouyang.app/games"),
        ("/games/tetris?room=AB12", "https://ouyang.app/games/tetris"),
        // 瀏覽器打開 /mcp 也是前端的頁面
        ("/mcp", "https://ouyang.app/mcp"),
    ] {
        let (status, kind, body) = get(&app, path).await;
        assert_eq!((status, kind.as_str()), (StatusCode::OK, "text/html; charset=utf-8"), "{path}");
        assert!(body.contains(&format!("<link rel=\"canonical\" href=\"{url}\" />")), "{path}：{body}");
        assert!(body.contains(&format!("<meta property=\"og:url\" content=\"{url}\" />")), "{path}：{body}");
        assert_eq!(body.matches("rel=\"canonical\"").count(), 1, "{path}：{body}");
    }

    for path in ["/about", "/about/"] {
        let (status, _, body) = get(&app, path).await;
        assert_eq!((status, body.as_str()), (StatusCode::OK, "<title>關於歐陽天地</title>"), "{path}");
    }
    assert_eq!(get(&app, "/llms.txt").await, (StatusCode::OK, "text/plain; charset=utf-8".into(), "# 歐陽天地".into()));
    assert_eq!(
        get(&app, "/index.md").await,
        (StatusCode::OK, "text/markdown; charset=utf-8".into(), "# 歐陽明崴".into())
    );
    // .prerender 只從上面的路由拿得到，不能當靜態檔直接拿
    assert_eq!(get(&app, "/.prerender/spa.html").await.0, StatusCode::NOT_FOUND);

    // 這版之前打包的前端沒有 .prerender：每個網址照舊回 index.html，給 AI 的文字檔沒有
    let old = app_in("prod", &static_dir("prerender-old")).await;
    for path in ["/games", "/about"] {
        let (status, kind, body) = get(&old, path).await;
        assert_eq!(
            (status, kind.as_str(), body.as_str()),
            (StatusCode::OK, "text/html", "<!doctype html><title>ouyang.app</title>")
        );
    }
    assert_eq!(get(&old, "/llms.txt").await.0, StatusCode::NOT_FOUND);
}

/// 一張拼圖的網址（jigsaw.rs）：標題是它的名字，貼到聊天室才看得出是什麼；不讓搜尋引擎收錄
#[tokio::test]
async fn a_shared_puzzle_shows_its_own_title() {
    let dir = static_dir("jigsaw");
    std::fs::create_dir_all(dir.join(".prerender")).unwrap();
    std::fs::write(
        dir.join(".prerender/spa.html"),
        "<html><head>\n    <title>歐陽天地</title>\n    <meta property=\"og:title\" content=\"歐陽天地\" />\n  </head></html>",
    )
    .unwrap();
    let app = app_in("prod", &dir).await;
    for (id, title) in [("abc", "<貓>"), ("def", "")] {
        sqlx::query(
            "INSERT INTO jigsaws (id, title, cols, rows, seed, width, height, bytes, board, owner_key, ip)
             VALUES (?, ?, 12, 8, 1, 600, 400, 1, '', '', '')",
        )
        .bind(id)
        .bind(title)
        .execute(&app.state.pool)
        .await
        .unwrap();
    }

    let (_, _, body) = get(&app, "/games/jigsaw/abc").await;
    assert!(body.contains("<title>&lt;貓&gt;｜多人拼圖</title>"), "{body}");
    assert!(body.contains("og:title\" content=\"&lt;貓&gt;｜多人拼圖\""), "{body}");
    assert!(body.contains("href=\"https://ouyang.app/games/jigsaw/abc\""), "{body}");
    assert!(body.contains("content=\"noindex\""), "{body}");
    assert!(get(&app, "/games/jigsaw/def").await.2.contains("<title>多人拼圖</title>"));
    // 沒有這張：一般的頁面，由前端說明
    let (status, _, body) = get(&app, "/games/jigsaw/nope").await;
    assert_eq!(status, StatusCode::OK);
    assert!(body.contains("<title>歐陽天地</title>") && !body.contains("noindex"), "{body}");
}
