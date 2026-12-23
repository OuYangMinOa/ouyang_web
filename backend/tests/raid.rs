//! 星穹討伐（raid.rs）的 WebSocket 整合測試：兩個人進同一間房、選流派、開打，
//! 角色的狀態合併轉送，施法轉給隊友，打中巨像的傷害由伺服器算；木樁模式開打後可以換流派、把冷卻歸零

use std::time::Duration;

use crate::common::{TestApp, app};
use axum::http::StatusCode;
use futures_util::{SinkExt, StreamExt};
use serde_json::{Value, json};
use tokio::net::TcpStream;
use tokio_tungstenite::{MaybeTlsStream, WebSocketStream, connect_async, tungstenite::Message};

async fn serve() -> (TestApp, String) {
    let app = app().await;
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap().to_string();
    tokio::spawn(axum::serve(listener, app.router.clone()).into_future());
    (app, addr)
}

struct Client(WebSocketStream<MaybeTlsStream<TcpStream>>);

impl Client {
    async fn connect(addr: &str, code: &str, player: &str) -> Self {
        let url = format!("ws://{addr}/api/games/raid/party/{code}/ws?player={player}&name={player}");
        Self(connect_async(url).await.unwrap().0)
    }

    async fn next(&mut self) -> Value {
        loop {
            let message = tokio::time::timeout(Duration::from_secs(10), self.0.next())
                .await
                .expect("timed out waiting for a message")
                .expect("connection closed")
                .unwrap();
            match message {
                Message::Text(text) => return serde_json::from_str(&text).unwrap(),
                Message::Ping(_) | Message::Pong(_) => {}
                other => panic!("unexpected message: {other:?}"),
            }
        }
    }

    async fn until(&mut self, check: impl Fn(&Value) -> bool) -> Value {
        loop {
            let message = self.next().await;
            if check(&message) {
                return message;
            }
        }
    }

    async fn send(&mut self, value: Value) {
        self.0.send(Message::text(value.to_string())).await.unwrap();
    }

    async fn act(&mut self, action: Value) {
        self.send(json!({ "type": "action", "action": action })).await;
    }
}

/// 角色的狀態：[時間, x, y, z, vx, vy, vz, 身體的方向, 瞄準水平角, 瞄準仰角, 旗標]
fn state(x: f64, z: f64) -> Value {
    json!([1000, x, 0, z, 0, 0, 0, 0, 0, 0, 1])
}

#[tokio::test]
async fn two_mages_fight_the_colossus_through_the_server() {
    let (app, addr) = serve().await;
    let reply = app.call("POST", "/api/games/raid/party", None, None).await;
    assert_eq!(reply.status, StatusCode::CREATED);
    let code = reply.body["code"].as_str().unwrap().to_owned();

    let mut a = Client::connect(&addr, &code, "alice").await;
    let room = a.until(|m| m["type"] == "room").await;
    assert_eq!(room["min"], 1);
    assert_eq!(room["max"], 4);
    assert_eq!(room["maxBots"], 3);
    assert_eq!(room["options"], json!({ "boss": "colossus", "difficulty": "normal", "dummy": false }));
    let mut b = Client::connect(&addr, &code, "bob").await;
    a.until(|m| m["type"] == "room" && m["players"].as_array().unwrap().len() == 2).await;
    a.send(json!({ "type": "start" })).await;

    // 選流派：按了準備好就不能再換，兩個人都準備好就開始倒數
    let view = a.until(|m| m["type"] == "view" && !m["view"].is_null()).await["view"].clone();
    assert_eq!(view["you"], 0);
    assert_eq!(view["select"]["ready"], json!([false, false]));
    a.act(json!({ "type": "class", "class": "pyro" })).await;
    b.act(json!({ "type": "class", "class": "lumen" })).await;
    let view = a
        .until(|m| {
            m["type"] == "view" && m["view"]["players"][0]["cls"] == "pyro" && m["view"]["players"][1]["cls"] == "lumen"
        })
        .await["view"]
        .clone();
    // 兩個人：巨像的血量是單人的 2.1 倍
    assert_eq!(view["boss"]["maxHp"], 107_100.0);
    a.act(json!({ "type": "ready" })).await;
    a.until(|m| m["type"] == "view" && m["view"]["select"]["ready"] == json!([true, false])).await;
    a.act(json!({ "type": "class", "class": "storm" })).await;
    assert_eq!(a.until(|m| m["type"] == "notice").await["message"], "已經按了準備好，不能再換");
    b.act(json!({ "type": "ready" })).await;
    let view = a.until(|m| m["type"] == "view" && m["view"]["select"].is_null()).await["view"].clone();
    assert_eq!(view["players"][0]["cls"], "pyro");
    // 四招各還要等多久只給自己那一筆（重新整理後接回冷卻用），隊友的那一筆沒有
    assert_eq!(view["players"][0]["cd"], json!([0.0, 0.0, 0.0, 0.0]));
    assert!(view["players"][1].get("cd").is_none());
    let starts_in = view["startsIn"].as_u64().unwrap();
    assert!((4500..=6000).contains(&starts_in), "倒數 {starts_in}");
    // 還沒開打：放的招式不算
    a.act(json!({ "type": "cast", "slot": 0, "id": 1, "o": [0, 1.7, 27], "dir": [0, 0.3, -1] })).await;

    tokio::time::sleep(Duration::from_millis(starts_in + 200)).await;
    // 對時：只回給送的人
    a.act(json!({ "type": "ping", "t": 123 })).await;
    let pong = a.until(|m| m["type"] == "event" && m["event"]["type"] == "pong").await["event"].clone();
    assert_eq!(pong["t"], 123.0);
    assert!(pong["clock"].as_f64().unwrap() >= 0.0);
    // 狀態合併成 tick 事件：alice 收得到 bob 的角色
    a.act(json!({ "type": "state", "d": state(0.0, 27.0) })).await;
    b.act(json!({ "type": "state", "d": state(5.5, 26.0) })).await;
    let tick = a
        .until(|m| m["type"] == "event" && m["event"]["m"].as_array().is_some_and(|m| m.iter().any(|row| row[0] == 1)))
        .await["event"]
        .clone();
    let bob = tick["m"].as_array().unwrap().iter().find(|row| row[0] == 1).unwrap();
    assert_eq!(bob.as_array().unwrap().len(), 12);
    assert_eq!(bob[2], 5.5);
    assert_eq!(bob[4], 26.0);

    // 開打前放的那一發（id 1）打中不算；開打後的爆炎彈：隊友看得到施法，打中巨像身體 115
    a.act(json!({ "type": "hit", "hits": [{ "id": 1, "part": 0 }] })).await;
    a.act(json!({ "type": "cast", "slot": 0, "id": 2, "o": [0, 1.7, 27], "dir": [0, 0.3, -1] })).await;
    let cast = b.until(|m| m["type"] == "event" && m["event"]["type"] == "cast").await["event"].clone();
    assert_eq!(cast["seat"], 0);
    assert_eq!(cast["slot"], 0);
    assert_eq!(cast["id"], 2);
    a.act(json!({ "type": "hit", "hits": [{ "id": 2, "part": 0 }] })).await;
    let tick = b.until(|m| m["type"] == "event" && m["event"]["d"].is_array()).await["event"].clone();
    // [誰, 目標（0 是巨像）, 傷害, 元素（0 火）, 記號, 部位]
    assert_eq!(tick["d"], json!([[0.0, 0.0, 115.0, 0.0, 0.0, 0.0]]));
    assert_eq!(tick["b"][0], 106_985.0);

    // 開打後不能換流派，冷卻也不能歸零（那是木樁模式的）
    b.act(json!({ "type": "class", "class": "cryo" })).await;
    assert_eq!(b.until(|m| m["type"] == "notice").await["message"], "已經開打了，這局不能換流派");
    b.act(json!({ "type": "reset" })).await;
    assert_eq!(b.until(|m| m["type"] == "notice").await["message"], "只有木樁模式可以把冷卻歸零");
}

#[tokio::test]
async fn the_twins_can_be_chosen_in_the_lobby() {
    let (app, addr) = serve().await;
    let reply = app.call("POST", "/api/games/raid/party", None, None).await;
    let code = reply.body["code"].as_str().unwrap().to_owned();

    let mut a = Client::connect(&addr, &code, "alice").await;
    a.until(|m| m["type"] == "room").await;
    a.send(json!({ "type": "options", "options": { "boss": "twins", "difficulty": "normal", "dummy": false } })).await;
    a.until(|m| m["type"] == "room" && m["options"]["boss"] == "twins").await;
    a.send(json!({ "type": "start" })).await;
    let view = a.until(|m| m["type"] == "view" && !m["view"].is_null()).await["view"].clone();
    assert_eq!(view["foe"], "twins");
    assert_eq!(view["boss"]["maxHp"], 69_000.0);
    a.act(json!({ "type": "class", "class": "pyro" })).await;
    a.act(json!({ "type": "ready" })).await;
    let view = a.until(|m| m["type"] == "view" && m["view"]["select"].is_null()).await["view"].clone();
    // 開場：商在天，參伏在祭壇上，背上三顆星都亮著，時間還沒開始倒數
    assert_eq!(view["boss"]["phase"], 1);
    assert_eq!(view["boss"]["twins"]["stars"], json!([1.0, 1.0, 1.0]));
    assert!(view["boss"]["twins"]["dawn"].is_null());
    // 第一招一定是火雨：地上一排一排的圓
    let view =
        a.until(|m| m["type"] == "view" && m["view"]["zones"].as_array().is_some_and(|z| !z.is_empty())).await["view"]
            .clone();
    assert_eq!(view["boss"]["atk"]["kind"], "rain");
    assert_eq!(view["zones"][0]["k"], "circle");
}

/// 場上有沒有這個座位放的聖裁
fn has_verdict(message: &Value) -> bool {
    message["type"] == "view"
        && message["view"]["fields"].as_array().is_some_and(|fields| fields.iter().any(|f| f["k"] == "verdict"))
}

#[tokio::test]
async fn the_training_dummy_lets_you_swap_class_and_reset_cooldowns() {
    let (app, addr) = serve().await;
    let reply = app.call("POST", "/api/games/raid/party", None, None).await;
    let code = reply.body["code"].as_str().unwrap().to_owned();

    // 房主在大廳把模式改成木樁
    let mut a = Client::connect(&addr, &code, "alice").await;
    a.until(|m| m["type"] == "room").await;
    a.send(json!({ "type": "options", "options": { "difficulty": "normal", "dummy": true } })).await;
    a.until(|m| m["type"] == "room" && m["options"]["dummy"] == true).await;
    a.send(json!({ "type": "start" })).await;
    let view = a.until(|m| m["type"] == "view" && !m["view"].is_null()).await["view"].clone();
    assert_eq!(view["dummy"], true);
    a.act(json!({ "type": "class", "class": "lumen" })).await;
    a.act(json!({ "type": "ready" })).await;
    let view = a.until(|m| m["type"] == "view" && m["view"]["select"].is_null()).await["view"].clone();
    assert_eq!(view["players"][0]["cls"], "lumen");
    let full = view["boss"]["maxHp"].as_f64().unwrap();
    tokio::time::sleep(Duration::from_millis(view["startsIn"].as_u64().unwrap() + 200)).await;

    // 聖裁：場上多一根光槍，過一下巨像扣 1800（[誰, 目標, 傷害, 元素（3 光）, 記號, 部位]）
    a.act(json!({ "type": "state", "d": state(0.0, 27.0) })).await;
    a.act(json!({ "type": "cast", "slot": 3, "id": 1, "o": [0, 1.7, 27], "dir": [0, 0.3, -1] })).await;
    a.until(has_verdict).await;
    let tick = a.until(|m| m["type"] == "event" && m["event"]["d"].is_array()).await["event"].clone();
    assert_eq!(tick["d"], json!([[0.0, 0.0, 1800.0, 3.0, 0.0, 0.0]]));
    assert_eq!(tick["b"][0], full - 1800.0);
    // 光槍收掉了；冷卻還有幾十秒，再放一次不算
    a.until(|m| m["type"] == "view" && !has_verdict(m)).await;
    a.act(json!({ "type": "cast", "slot": 3, "id": 2, "o": [0, 1.7, 27], "dir": [0, 0.3, -1] })).await;
    // 冷卻歸零之後就可以了
    a.act(json!({ "type": "reset" })).await;
    a.act(json!({ "type": "cast", "slot": 3, "id": 3, "o": [0, 1.7, 27], "dir": [0, 0.3, -1] })).await;
    a.until(has_verdict).await;
    let tick = a.until(|m| m["type"] == "event" && m["event"]["d"].is_array()).await["event"].clone();
    assert_eq!(tick["b"][0], full - 3600.0);

    // 開打後換流派：大家的畫面都換，自己放在場上的東西收掉
    a.act(json!({ "type": "class", "class": "cryo" })).await;
    let view = a.until(|m| m["type"] == "view" && m["view"]["players"][0]["cls"] == "cryo").await["view"].clone();
    assert_eq!(view["players"][0]["maxHp"], 120.0);
    assert_eq!(view["fields"], json!([]));
    // 木樁不出招：場上沒有預告區，自己的血是滿的
    assert_eq!(view["zones"], json!([]));
    assert_eq!(view["players"][0]["hp"], 120.0);
}
