//! 多人拼圖（jigsaw.rs）：上傳、好幾個人一起拼、離開再回來、換容器、刪除

use std::{sync::atomic::Ordering, time::Duration};

use crate::common::{TestApp, app, app_on};
use axum::{
    body::Body,
    http::{Request, StatusCode, header},
};
use backend::auth::upsert_admin;
use futures_util::{SinkExt, StreamExt};
use http_body_util::BodyExt;
use serde_json::{Value, json};
use tokio::net::TcpStream;
use tokio_tungstenite::{
    MaybeTlsStream, WebSocketStream, connect_async,
    tungstenite::{Message, client::IntoClientRequest},
};
use tower::ServiceExt;

/// 600x400 的 JPEG 檔頭，夠讓伺服器看出尺寸
const JPEG: &[u8] = b"\xff\xd8\xff\xe0\x00\x04ab\xff\xc0\x00\x11\x08\x01\x90\x02\x58\x03-pixels";

async fn listen(app: &TestApp) -> String {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap().to_string();
    tokio::spawn(axum::serve(listener, app.router.clone()).into_future());
    addr
}

async fn login(app: &TestApp, username: &str) -> String {
    upsert_admin(&app.state.pool, username, "password123".into()).await.unwrap();
    let credentials = json!({ "username": username, "password": "password123" });
    app.call("POST", "/api/auth/login", None, Some(credentials)).await.cookie.unwrap()
}

/// 上傳一張，回傳 (代碼, 鑰匙)
async fn create(app: &TestApp, cookie: Option<&str>, cols: u32, rows: u32) -> (String, String) {
    create_as(app, cookie, &format!("cols={cols}&rows={rows}")).await
}

async fn create_as(app: &TestApp, cookie: Option<&str>, cut: &str) -> (String, String) {
    let path = format!("/api/games/jigsaw?title=%E8%B2%93&{cut}");
    let reply = app.raw("POST", &path, cookie, JPEG.to_vec()).await;
    assert_eq!(reply.status, StatusCode::CREATED, "{}", String::from_utf8_lossy(&reply.bytes));
    let body: Value = serde_json::from_slice(&reply.bytes).unwrap();
    (body["id"].as_str().unwrap().to_owned(), body["key"].as_str().unwrap().to_owned())
}

struct Client {
    socket: WebSocketStream<MaybeTlsStream<TcpStream>>,
    you: u64,
    state: Value,
    /// 進來的時候看到的聊天：`[名字, 內容]`
    chat: Value,
}

impl Client {
    async fn connect(addr: &str, id: &str, player: &str) -> Self {
        Self::connect_as(addr, id, &format!("player={player}&tab={player}&name={player}"), None).await
    }

    async fn connect_as(addr: &str, id: &str, query: &str, cookie: Option<&str>) -> Self {
        let socket = open(addr, id, query, cookie).await;
        let mut client = Self { socket, you: 0, state: Value::Null, chat: Value::Null };
        let welcome = client.next().await;
        assert_eq!(welcome["type"], "welcome", "{welcome}");
        client.you = welcome["you"].as_u64().unwrap();
        client.state = client.next().await;
        assert_eq!(client.state["type"], "state");
        client.state["owner"] = welcome["owner"].clone();
        let chat = client.next().await;
        assert_eq!((&chat["type"], &chat["all"]), (&json!("chat"), &json!(true)));
        client.chat = chat["lines"].as_array().unwrap().iter().map(|l| json!([l["name"], l["text"]])).collect();
        client
    }

    async fn message(&mut self) -> Option<Message> {
        tokio::time::timeout(Duration::from_secs(5), self.socket.next()).await.expect("timed out").and_then(Result::ok)
    }

    /// 下一則 JSON（略過滑鼠位置和 ping）
    async fn next(&mut self) -> Value {
        loop {
            match self.message().await {
                Some(Message::Text(text)) => return serde_json::from_str(&text).unwrap(),
                Some(Message::Binary(_) | Message::Ping(_) | Message::Pong(_)) => {}
                other => panic!("unexpected message: {other:?}"),
            }
        }
    }

    /// 等到某一種事件（同一批裡其他的事件就略過了）
    async fn event(&mut self, kind: &str) -> Value {
        loop {
            let message = self.next().await;
            let events = message["e"].as_array().cloned().unwrap_or_default();
            if let Some(event) = events.into_iter().find(|e| e["e"] == kind) {
                return event;
            }
        }
    }

    /// 等到下一句話，回傳 `[名字, 內容]`
    async fn hear(&mut self) -> Value {
        loop {
            let message = self.next().await;
            if message["type"] == "chat" {
                return json!([message["lines"][0]["name"], message["lines"][0]["text"]]);
            }
        }
    }

    async fn send(&mut self, value: Value) {
        self.socket.send(Message::text(value.to_string())).await.unwrap();
    }

    /// 把第 p 片放到位移 (x, y)
    async fn put(&mut self, p: u32, x: i32, y: i32) {
        self.send(json!({ "type": "grab", "p": [p], "x": 0, "y": 0 })).await;
        self.send(json!({ "type": "drop", "x": x, "y": y })).await;
    }

    async fn closed(&mut self) {
        while let Some(message) = self.message().await {
            if matches!(message, Message::Close(_)) {
                return;
            }
        }
    }
}

async fn open(addr: &str, id: &str, query: &str, cookie: Option<&str>) -> WebSocketStream<MaybeTlsStream<TcpStream>> {
    let mut request = format!("ws://{addr}/api/games/jigsaw/{id}/ws?v=2&{query}").into_client_request().unwrap();
    if let Some(cookie) = cookie {
        request.headers_mut().insert("cookie", cookie.parse().unwrap());
    }
    connect_async(request).await.unwrap().0
}

/// 等資料庫裡的進度變成 `joined`（離開後才在背景存）
async fn saved(app: &TestApp, id: &str, joined: i64) {
    for _ in 0..100 {
        let now: i64 = sqlx::query_scalar("SELECT joined FROM jigsaws WHERE id = ?")
            .bind(id)
            .fetch_one(&app.state.pool)
            .await
            .unwrap();
        if now == joined {
            return;
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    panic!("一直沒存到 {joined}");
}

#[tokio::test]
async fn several_people_finish_a_puzzle_together() {
    let app = app().await;
    let addr = listen(&app).await;
    let (id, _) = create(&app, None, 3, 2).await;
    assert_eq!(id.len(), 10);

    let mut a = Client::connect(&addr, &id, "amy").await;
    assert_eq!((&a.state["title"], &a.state["cols"], &a.state["width"]), (&json!("貓"), &json!(3), &json!(600)));
    let mut b = Client::connect(&addr, &id, "bob").await;
    assert_eq!(b.state["people"].as_array().unwrap().len(), 2);
    assert_eq!(a.event("join").await["p"][1], "bob");

    // 滑鼠位置：a 動了，b 收得到
    a.socket.send(Message::binary(vec![1, 0, 2, 0])).await.unwrap();
    let frame = loop {
        if let Some(Message::Binary(frame)) = b.message().await {
            break frame;
        }
    };
    assert_eq!(frame.as_ref(), [a.you as u8, 0, 1, 0, 2, 0]);

    // a 拿著的時候 b 拿不到
    a.send(json!({ "type": "grab", "p": [0], "x": 0, "y": 0 })).await;
    b.event("grab").await;
    b.send(json!({ "type": "grab", "p": [0], "x": 0, "y": 0 })).await;
    assert_eq!(b.next().await, json!({ "type": "deny", "p": 0 }));
    a.send(json!({ "type": "drop", "x": 100, "y": 0 })).await;
    let drop = b.event("drop").await;
    assert_eq!((&drop["x"], &drop["c"]), (&json!(100), &json!(1)));
    assert_eq!(drop["hits"], json!([{ "p": 0, "x": 0, "y": 0, "j": [], "n": 1, "lock": true }]));

    for p in 1..3 {
        a.put(p, 0, 0).await;
    }
    for p in 3..6 {
        b.put(p, 0, 0).await;
    }
    let done = a.event("done").await;
    assert_eq!(done["done"]["people"], 2);
    drop_all([a, b]).await;
    saved(&app, &id, 6).await;

    // 隔很久再回來：伺服器重啟過，還是拼好的樣子
    let restarted = app_on(app.state.pool.clone());
    let addr = listen(&restarted).await;
    let c = Client::connect(&addr, &id, "carol").await;
    assert_eq!(c.state["joined"], 6);
    assert_eq!(c.state["locked"], json!([0, 1, 2, 3, 4, 5]));
    assert_eq!(c.state["done"]["by"], json!([["amy", 3], ["bob", 3]]));
}

async fn drop_all<const N: usize>(clients: [Client; N]) {
    for mut client in clients {
        let _ = client.socket.close(None).await;
    }
}

#[tokio::test]
async fn unfinished_work_is_there_when_you_come_back() {
    let app = app().await;
    let addr = listen(&app).await;
    let (id, _) = create(&app, None, 4, 3).await;
    let mut a = Client::connect(&addr, &id, "amy").await;
    a.put(0, 0, 0).await;
    a.event("drop").await;
    // 手上拿著東西就斷線：放在原地，不會不見
    a.send(json!({ "type": "grab", "p": [5, 6, 7], "x": 0, "y": 0 })).await;
    a.event("grab").await;
    drop(a);
    saved(&app, &id, 1).await;

    let back = Client::connect(&addr, &id, "amy").await;
    assert_eq!(back.state["joined"], 1);
    assert_eq!(back.state["locked"], json!([0]));
    assert_eq!(back.state["held"], json!([]));
    assert_eq!(back.state["groups"].as_array().unwrap().len(), 11);
    // 同一個瀏覽器回來，之前接上幾片還記得
    assert_eq!(back.state["people"][0][3], 1);
}

#[tokio::test]
async fn a_rolling_deploy_keeps_the_last_move() {
    let old = app().await;
    let new = app_on(old.state.pool.clone());
    let (old_addr, new_addr) = (listen(&old).await, listen(&new).await);
    let (id, _) = create(&old, None, 4, 3).await;
    let mut a = Client::connect(&old_addr, &id, "amy").await;
    // 新的容器也開著同一張，還是舊的樣子
    let mut early = Client::connect(&new_addr, &id, "early").await;
    a.put(3, 0, 0).await;
    a.event("drop").await;
    a.send(json!({ "type": "say", "text": "天空交給你" })).await;
    assert_eq!(a.hear().await, json!(["amy", "天空交給你"]));

    // 舊的收到 SIGTERM：存好、請大家離開，也不再收人
    old.state.draining.store(true, Ordering::Relaxed);
    a.closed().await;
    let refused = connect_async(format!("ws://{old_addr}/api/games/jigsaw/{id}/ws?v=2&player=amy")).await;
    assert!(refused.is_err());

    // 重連到新的：看到的是最後的樣子，原本開著舊樣子的人也會被請去重連
    let again = Client::connect(&new_addr, &id, "amy").await;
    assert_eq!(again.state["joined"], 1);
    assert_eq!(again.chat, json!([["amy", "天空交給你"]]));
    early.closed().await;
    let early = Client::connect(&new_addr, &id, "early").await;
    assert_eq!(early.state["joined"], 1);
    assert_eq!(early.state["people"].as_array().unwrap().len(), 2);
}

#[tokio::test]
async fn people_talk_and_point_at_things() {
    let app = app().await;
    let addr = listen(&app).await;
    let (id, key) = create(&app, None, 3, 2).await;
    let mut a = Client::connect(&addr, &id, "amy").await;
    let mut b = Client::connect(&addr, &id, "bob").await;
    assert_eq!(b.chat, json!([]));
    a.send(json!({ "type": "say", "text": "這片是誰的" })).await;
    a.send(json!({ "type": "ping", "x": 30000, "y": 20000 })).await;
    let ping = b.event("ping").await;
    assert_eq!(ping, json!({ "e": "ping", "id": a.you, "x": 30000, "y": 20000 }));
    assert_eq!(b.hear().await, json!(["amy", "這片是誰的"]));

    // 隔幾天再來還看得到聊過什麼；上傳的人清掉就真的沒了
    let chat = async || {
        let chat: String = sqlx::query_scalar("SELECT chat FROM jigsaws WHERE id = ?")
            .bind(&id)
            .fetch_one(&app.state.pool)
            .await
            .unwrap();
        chat
    };
    drop_all([a, b]).await;
    for _ in 0..100 {
        if chat().await != "[]" {
            break;
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    let restarted = app_on(app.state.pool.clone());
    let addr = listen(&restarted).await;
    let mut c = Client::connect(&addr, &id, "carol").await;
    assert_eq!(c.chat, json!([["amy", "這片是誰的"]]));
    c.send(json!({ "type": "wipe" })).await;
    assert_eq!(c.next().await["type"], "notice");
    c.send(json!({ "type": "wipe", "key": key })).await;
    assert_eq!(c.next().await, json!({ "type": "chat", "all": true, "lines": [] }));
    drop_all([c]).await;
    for _ in 0..100 {
        if chat().await == "[]" {
            return;
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    panic!("沒有存到清掉的聊天");
}

#[tokio::test]
async fn bad_links_say_so() {
    let app = app().await;
    let addr = listen(&app).await;
    let (id, _) = create(&app, None, 3, 2).await;
    for (id, query, code) in [("zzzzzzzzzz", "player=a", "not_found"), (id.as_str(), "name=a", "bad_request")] {
        let mut socket = open(&addr, id, query, None).await;
        let Some(Ok(Message::Text(text))) = socket.next().await else { panic!("no error message") };
        let error: Value = serde_json::from_str(&text).unwrap();
        assert_eq!((&error["type"], &error["code"]), (&json!("error"), &json!(code)));
    }
}

/// 開著舊頁面的人（不會說自己是哪一版）重連時請他重新整理，不會兩邊講不一樣的話
#[tokio::test]
async fn old_pages_are_told_to_reload() {
    let app = app().await;
    let addr = listen(&app).await;
    let (id, _) = create(&app, None, 3, 2).await;
    for query in ["player=a&tab=a&name=a", "v=1&player=a"] {
        let url = format!("ws://{addr}/api/games/jigsaw/{id}/ws?{query}");
        let (mut socket, _) = connect_async(url).await.unwrap();
        let Some(Ok(Message::Text(text))) = socket.next().await else { panic!("no error message") };
        let error: Value = serde_json::from_str(&text).unwrap();
        assert_eq!((&error["type"], &error["code"]), (&json!("error"), &json!("outdated")));
    }
}

#[tokio::test]
async fn the_shape_is_remembered() {
    let app = app().await;
    let addr = listen(&app).await;
    let (plain, _) = create(&app, None, 3, 2).await;
    let (star, _) = create_as(&app, None, "cols=3&rows=2&shape=star").await;
    assert_eq!(Client::connect(&addr, &plain, "amy").await.state["shape"], "classic");
    assert_eq!(Client::connect(&addr, &star, "amy").await.state["shape"], "star");
    // 換個切法的時候要先選好原本的形狀
    let list = app.get(&format!("/api/games/jigsaw?ids={star}"), None).await.body;
    assert_eq!(list[0]["shape"], "star");
}

#[tokio::test]
async fn checks_the_picture_and_the_cut() {
    let app = app().await;
    let post = async |query: &str, body: &[u8]| {
        app.raw("POST", &format!("/api/games/jigsaw?{query}"), None, body.to_vec()).await.status
    };
    assert_eq!(post("cols=3&rows=2", b"\x89PNG\r\n\x1a\n").await, StatusCode::BAD_REQUEST);
    // 檔案很小，卻說自己是 60000x60000
    let bomb = b"\xff\xd8\xff\xc0\x00\x11\x08\xea\x60\xea\x60\x03";
    assert_eq!(post("cols=3&rows=3", bomb).await, StatusCode::BAD_REQUEST);
    let cuts = ["cols=1&rows=2", "cols=60&rows=40", "cols=4294967295&rows=4294967295", "cols=12&rows=2", "rows=2"];
    for query in cuts.into_iter().chain(["cols=3&rows=2&shape=heart", "cols=3&rows=2&shape="]) {
        assert_eq!(post(query, JPEG).await, StatusCode::BAD_REQUEST, "{query}");
    }
    let huge = [JPEG, &vec![0; backend::jigsaw::MAX_IMAGE_BYTES]].concat();
    assert_eq!(post("cols=3&rows=2", &huge).await, StatusCode::PAYLOAD_TOO_LARGE);

    for _ in 0..20 {
        assert_eq!(post("cols=3&rows=2", JPEG).await, StatusCode::CREATED);
    }
    assert_eq!(post("cols=3&rows=2", JPEG).await, StatusCode::TOO_MANY_REQUESTS);
}

#[tokio::test]
async fn the_picture_is_served_to_anyone_with_the_link() {
    let app = app().await;
    let (id, _) = create(&app, None, 3, 2).await;
    let path = format!("/api/games/jigsaw/{id}/image");
    let request = || Request::builder().uri(&path).body(Body::empty()).unwrap();
    // 好幾個人同時下載
    let (a, b) = tokio::join!(app.router.clone().oneshot(request()), app.router.clone().oneshot(request()));
    for reply in [a.unwrap(), b.unwrap()] {
        assert_eq!(reply.status(), StatusCode::OK);
        assert_eq!(reply.headers()[header::CONTENT_TYPE], "image/jpeg");
        assert!(reply.headers()[header::CACHE_CONTROL].to_str().unwrap().contains("immutable"));
        assert_eq!(reply.into_body().collect().await.unwrap().to_bytes().as_ref(), JPEG);
    }
    assert_eq!(app.raw("GET", "/api/games/jigsaw/zzzzzzzzzz/image", None, vec![]).await.status, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn lists_only_what_you_know_or_own() {
    let app = app().await;
    let addr = listen(&app).await;
    let alice = login(&app, "alice").await;
    let (mine, _) = create(&app, Some(&alice), 3, 2).await;
    let (theirs, _) = create(&app, None, 4, 3).await;

    // 沒有「全部」：不知道代碼就看不到
    assert_eq!(app.get("/api/games/jigsaw", None).await.body, json!([]));
    let known = app.get(&format!("/api/games/jigsaw?ids={theirs},zzzzzzzzzz"), None).await.body;
    assert_eq!(known.as_array().unwrap().len(), 1);
    assert_eq!((&known[0]["id"], &known[0]["mine"], &known[0]["online"]), (&json!(theirs), &json!(false), &json!(0)));

    // 帳號上傳的，換一台電腦登入也看得到；進度是現在的，不用等存檔
    let mut b = Client::connect(&addr, &mine, "bob").await;
    b.put(0, 0, 0).await;
    b.event("drop").await;
    let list = app.get("/api/games/jigsaw", Some(&alice)).await.body;
    assert_eq!(list.as_array().unwrap().len(), 1);
    assert_eq!((&list[0]["id"], &list[0]["mine"]), (&json!(mine), &json!(true)));
    assert_eq!((&list[0]["online"], &list[0]["joined"]), (&json!(1), &json!(1)));
}

/// 前端看到清單裡少了哪張，就當作被刪掉、不再記得它的網址，所以問到的一定要回，不能被自己上傳的擠掉
#[tokio::test]
async fn owning_many_puzzles_does_not_hide_the_ones_you_asked_for() {
    let app = app().await;
    let alice = login(&app, "alice").await;
    let (theirs, _) = create(&app, None, 3, 2).await;
    let (first, _) = create(&app, Some(&alice), 3, 2).await;
    sqlx::query("UPDATE jigsaws SET updated_at = '2020-01-01T00:00:00Z' WHERE id = ?")
        .bind(&theirs)
        .execute(&app.state.pool)
        .await
        .unwrap();
    for i in 0..70 {
        sqlx::query(
            "INSERT INTO jigsaws (id, title, cols, rows, seed, width, height, bytes, board, owner_key, ip, owner_user)
             SELECT ?, title, cols, rows, seed, width, height, bytes, board, owner_key, ip, owner_user
             FROM jigsaws WHERE id = ?",
        )
        .bind(format!("mine{i:06}"))
        .bind(&first)
        .execute(&app.state.pool)
        .await
        .unwrap();
    }
    let list = app.get(&format!("/api/games/jigsaw?ids={theirs}"), Some(&alice)).await.body;
    let list = list.as_array().unwrap();
    assert_eq!(list.len(), 60);
    assert!(list.iter().any(|p| p["id"] == theirs));
}

/// IP 只拿來算一天上傳幾張，過了一天就不留
#[tokio::test]
async fn addresses_are_forgotten_after_a_day() {
    let app = app().await;
    let (old, _) = create(&app, None, 3, 2).await;
    sqlx::query("UPDATE jigsaws SET ip = '203.0.113.7', created_at = '2020-01-01T00:00:00Z' WHERE id = ?")
        .bind(&old)
        .execute(&app.state.pool)
        .await
        .unwrap();
    let (new, _) = create(&app, None, 3, 2).await;
    let ip = async |id: &str| -> String {
        sqlx::query_scalar("SELECT ip FROM jigsaws WHERE id = ?").bind(id).fetch_one(&app.state.pool).await.unwrap()
    };
    assert_eq!(ip(&old).await, "");
    assert_ne!(ip(&new).await, "");
}

#[tokio::test]
async fn only_the_owner_can_delete() {
    let app = app().await;
    let addr = listen(&app).await;
    let delete = async |id: &str, key: Option<&str>, cookie: Option<&str>| {
        let mut request = Request::builder().method("DELETE").uri(format!("/api/games/jigsaw/{id}"));
        if let Some(key) = key {
            request = request.header("x-jigsaw-key", key);
        }
        if let Some(cookie) = cookie {
            request = request.header(header::COOKIE, cookie);
        }
        app.router.clone().oneshot(request.body(Body::empty()).unwrap()).await.unwrap().status()
    };

    let (id, key) = create(&app, None, 3, 2).await;
    let mut visitor = Client::connect(&addr, &id, "amy").await;
    assert_eq!(visitor.state["owner"], false);
    assert_eq!(delete(&id, None, None).await, StatusCode::FORBIDDEN);
    assert_eq!(delete(&id, Some("wrong"), None).await, StatusCode::FORBIDDEN);
    assert_eq!(delete(&id, Some(&key), None).await, StatusCode::NO_CONTENT);
    // 正在拼的人會被告知，圖片也真的不在了
    let error = loop {
        let message = visitor.next().await;
        if message["type"] == "error" {
            break message;
        }
    };
    assert_eq!(error["code"], "deleted");
    assert_eq!(
        app.raw("GET", &format!("/api/games/jigsaw/{id}/image"), None, vec![]).await.status,
        StatusCode::NOT_FOUND
    );
    let left: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM jigsaw_images").fetch_one(&app.state.pool).await.unwrap();
    assert_eq!(left, 0);
    assert_eq!(delete(&id, Some(&key), None).await, StatusCode::NOT_FOUND);

    // 帳號上傳的用帳號認；管理員都可以刪
    let alice = login(&app, "alice").await;
    let (id, _) = create(&app, Some(&alice), 3, 2).await;
    let owner = Client::connect_as(&addr, &id, "player=x&tab=1", Some(&alice)).await;
    assert_eq!((&owner.state["owner"], &owner.state["people"][0][1]), (&json!(true), &json!("alice")));
    assert_eq!(delete(&id, None, Some(&alice)).await, StatusCode::NO_CONTENT);
}

#[tokio::test]
async fn admins_see_who_is_playing() {
    let app = app().await;
    let addr = listen(&app).await;
    let admin = login(&app, "admin").await;
    let (id, _) = create(&app, None, 3, 2).await;
    let mut a = Client::connect(&addr, &id, "amy").await;
    a.put(0, 0, 0).await;
    a.event("drop").await;
    let report = app.get("/api/admin/games", Some(&admin)).await.body;
    let room = report["rooms"].as_array().unwrap().iter().find(|r| r["code"] == id).unwrap().clone();
    assert_eq!((&room["kind"], &room["phase"]), (&json!("jigsaw"), &json!("playing")));
    assert_eq!((&room["players"][0]["name"], &room["players"][0]["status"]), (&json!("amy"), &json!("接上 1 片")));
}
