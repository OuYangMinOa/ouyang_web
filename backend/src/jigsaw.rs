//! 多人拼圖（`/games/jigsaw`）：一個人上傳圖片、選切成幾片，拿到網址的人都能進來一起拼。
//!
//! - 沒有房間、沒有人數上限：一張拼圖就是一個網址（`/games/jigsaw/<id>`），存在資料庫裡不會過期，隨時回來都能接著拼。
//! - 誰跟誰接在一起、放下時吸到哪裡由伺服器決定（`jigsaw_board.rs`）；拼片長什麼樣子是前端照 `seed` 和 `shape` 畫的。
//! - 有人在的拼圖整張放在記憶體，每幾秒存回資料庫（`SAVE_EVERY`），最後一個人離開、換版關機前也會存。
//!   換版的幾秒新舊兩個容器可能各開著同一張：存檔時版本對不上，就把這份丟掉、請大家重連，從資料庫重新載入。
//! - 人再多，送出去的訊息也不會跟著暴增：發生的事和滑鼠位置都是每隔一小段時間（`TICK`）整批送一次，每個人收到同一份。
//!   人多時間隔會拉長，一張拼圖每秒最多送大約 `BYTES_PER_SEC`。
//! - 桌邊可以聊天，最近的 `CHAT_LINES` 句跟著拼圖一起存；也可以在桌上點一個「？」叫大家看那裡，點完就過了，不存。
//!
//! 協定（WebSocket，`/api/games/jigsaw/{id}/ws?v=<PROTOCOL>&player=<這個瀏覽器>&tab=<這個分頁>&name=<名字>`；登入的人用帳號認）。
//! 座標的單位是千分之一片，見 `jigsaw_board.rs`；「手」是一次拿著的東西，每一組各記一片，第一片是滑鼠抓著的：
//!
//! ```text
//! client → server  4 bytes [x u16][y u16]            滑鼠在哪（little endian，見 `pack`）；其他長度是離開桌面了
//!                  { type: 'grab', p: [片, …], x, y } 拿起這一手（每一片連同它那一組），x、y 是滑鼠的位置
//!                  { type: 'drop', x, y, r }          第一組放在位移 (x, y)，其他的移動一樣多，r 是多近就吸過去
//!                  { type: 'name', name }             改名字
//!                  { type: 'sync' }                   整張桌面再送一次（前端發現跟伺服器對不起來）
//!                  { type: 'again', key? }            重新打散：拼完之後誰都可以，還沒拼完只有上傳的人可以
//!                  { type: 'say', text }              說一句話
//!                  { type: 'wipe', key? }             清掉聊天，只有上傳的人可以
//!                  { type: 'ping', x, y }             在這裡點一個「？」；x、y 跟滑鼠一樣是 `pack` 過的
//! server → client  6 bytes 一筆 [id u16][x u16][y u16]  大家的滑鼠；x 是 65535 表示離開桌面了
//!                  { type: 'welcome', you, owner }
//!                  { type: 'state', … }               整張桌面，見 `StateMessage`
//!                  { type: 'ev', e: [事件] }           照順序發生的事：
//!                      { e: 'join', p: [id, 名字, 顏色, 接上幾片] }、{ e: 'leave', id }、{ e: 'name', id, name }
//!                      { e: 'grab', id, p: [片, …], x, y }  真的拿起來的這一手，x、y 是滑鼠減掉第一組的位移
//!                      { e: 'drop', id, p, k, x, y, hits: [Hit], c, s }  p 是第一片、k 是這一手有幾組，第一組移到 (x, y)，
//!                                                      其他的移動一樣多；吸過去、接起來的組再照 hits 改（見 `jigsaw_board::Hit`）。
//!                                                      c 是整張接上幾片，s 是這個人接上幾片
//!                      { e: 'done', … }、{ e: 'again', id }、{ e: 'ping', id, x, y }
//!                  { type: 'chat', all?, lines: [Line] }  新說的話；有 all 的是全部（剛進來、被清掉的時候），換掉手上的
//!                  { type: 'deny', p }                第一片已經在別人手上，這一手都沒拿到
//!                  { type: 'notice', message }
//!                  { type: 'error', code, message }   之後會關閉連線，不要再重連
//! ```

use std::{
    collections::{BTreeMap, HashMap, HashSet, VecDeque},
    sync::{
        Arc, Mutex, Weak,
        atomic::{AtomicU64, Ordering},
    },
    time::Duration,
};

use axum::{
    Json,
    body::Bytes,
    extract::{
        Path, Query, Request, State,
        ws::{Message, WebSocket, WebSocketUpgrade},
    },
    http::{HeaderMap, StatusCode, header},
    response::{IntoResponse, Response},
};
use chrono::Utc;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sqlx::SqlitePool;
use tokio::{
    sync::{Mutex as AsyncMutex, OnceCell, mpsc},
    time::Instant,
};

use crate::{
    AppError, AppState,
    arena::Rng,
    auth::{AdminUsers, CurrentUser, Permission, client_key, random_token, token_hash},
    game_monitor::{PlayerInfo, RoomInfo},
    jigsaw_board::{Board, MIN_REACH, Saved, UNIT},
    party::{MAX_CHAT_CHARS, MAX_NAME_CHARS, clean},
    prerender::Prerender,
};

/// 協定的版本。訊息的格式改得舊的前端看不懂時加一：一直開著舊頁面的人重連時，會請他重新整理
const PROTOCOL: u32 = 2;
/// 拼片可以切成哪些形狀；怎麼切在前端（`cut.ts` 的 `SHAPES`），這裡只認名字
const SHAPES: [&str; 8] = ["classic", "square", "round", "star", "triangle", "wave", "arc", "lace"];

/// 上傳的圖片上限；前端會先縮小、重新壓縮，一般照片大約 1–3 MB
pub const MAX_IMAGE_BYTES: usize = 8 * 1024 * 1024;
/// 圖片最長邊：每個進來的人都要整張解開放進顯示卡，再大手機會受不了
const MAX_SIDE: u32 = 4096;
const MIN_SIDE: u32 = 64;
const MIN_PIECES: u32 = 4;
const MAX_PIECES: u32 = 2000;
/// 一片的長寬最多差幾倍；前端本來就會挑最接近正方形的切法
const MAX_STRETCH: f64 = 2.0;
const MAX_TITLE_CHARS: usize = 40;
/// 每個 IP 一天最多上傳幾張（管理員不限）
const PUZZLES_PER_DAY: i64 = 20;
/// 全部的圖片最多佔多少空間。拼圖不會過期，滿了就不收新的，不會去刪舊的
const MAX_TOTAL_BYTES: i64 = 2 * 1024 * 1024 * 1024;
/// 一次最多查幾張的進度
const MAX_LISTED: usize = 60;

/// 去掉容易看錯的 l、o、0、1；剛好 32 個字，`byte % 32` 不會有偏差
const ID_CHARS: &[u8; 32] = b"abcdefghijkmnpqrstuvwxyz23456789";
/// 32^10 大約是 10^15：網址就是鑰匙，要猜不到
const ID_LEN: usize = 10;

/// 人物的顏色有幾種（前端的 `--lot-1` 到 `--lot-9`）
const COLORS: usize = 9;
/// 發生的事和滑鼠位置多久送一次
const TICK: Duration = Duration::from_millis(50);
const MAX_TICK: Duration = Duration::from_millis(400);
/// 一張拼圖的滑鼠位置每秒大約最多送多少（所有人加起來），超過就把間隔拉長
const BYTES_PER_SEC: f64 = 2_000_000.0;
/// 一次最多送幾個人的滑鼠：手上拿著東西的先送，其他人輪流
const MAX_POINTERS: usize = 200;
/// 滑鼠位置的範圍比桌面再往外這麼多（千分之一片）
const AROUND: i32 = 3 * UNIT;
const HIDDEN: u16 = u16::MAX;
/// 每個人的送出佇列；塞滿代表網路跟不上，斷開讓他重連
const QUEUE: usize = 64;
const SAVE_EVERY: Duration = Duration::from_secs(3);
/// 最後一個人離開後還留在記憶體多久（重新整理就不用重新載入）
const UNLOAD_AFTER: Duration = Duration::from_secs(10);
/// 拿著東西這麼久沒動（例如手機螢幕關了、連線還在）就替他放下
const HOLD_IDLE: Duration = Duration::from_secs(60);
/// 兩次動手隔超過這麼久就當作在休息，不算進拼圖的時間
const BREAK_AFTER: Duration = Duration::from_secs(60);
const PING_INTERVAL: Duration = Duration::from_secs(25);
const IDLE_TIMEOUT: Duration = Duration::from_secs(60);
const SEND_TIMEOUT: Duration = Duration::from_secs(20);
/// 最長的是一次拿起 2000 片
const MAX_FRAME_BYTES: usize = 12 * 1024;
const MAX_MSGS_PER_SEC: u32 = 90;
const MAX_ID_CHARS: usize = 64;
/// 拼完的名單最多列幾個人
const MAX_CREDITS: usize = 50;
/// 聊天留最近幾句
const CHAT_LINES: usize = 100;
/// 一口氣最多說幾句、之後多久補回一句；前端擋得比這裡嚴一點，照著用不會碰到
const CHAT_BURST: u32 = 6;
const CHAT_EVERY: Duration = Duration::from_millis(1200);
const PING_BURST: u32 = 6;
const PING_EVERY: Duration = Duration::from_millis(800);
/// 一次拿好幾組的額度：第二組開始每組算一次。拿了什麼要告訴每個人，不能讓亂送的人一直拿起整桌再放下；
/// 正常玩用不完，把 2000 片全部選起來也能連搬三次
const HAUL_BURST: u32 = 6000;
const HAUL_EVERY: Duration = Duration::from_millis(1);
/// 整桌一次最多送幾個「？」，人很多的時候一起亂點也不會塞爆大家
const MAX_PINGS: u32 = 8;

type Reject = (&'static str, &'static str);
const NOT_FOUND: Reject = ("not_found", "找不到這張拼圖，可能網址不完整，或是上傳的人刪掉了");
const DELETED: Reject = ("deleted", "上傳的人把這張拼圖刪掉了");
const UNAVAILABLE: Reject = ("unavailable", "現在打不開這張拼圖，請稍後再試");
const OUTDATED: Reject = ("outdated", "網站更新了，重新整理就能接著拼");

// ---- 桌面 ----

/// 拼圖本身，建立之後不會變
struct Info {
    id: String,
    title: String,
    cols: u32,
    rows: u32,
    shape: String,
    seed: u32,
    width: u32,
    height: u32,
    created_at: String,
    owner_user: Option<i64>,
    owner_key: String,
}

/// 連進來的是誰
#[derive(Clone)]
struct Who {
    /// `user:<id>` 或 `guest:<雜湊>`：換分頁、隔天再來都一樣，用來記他接上了幾片
    key: String,
    /// 這個分頁（重新整理會換一個）：斷線重連時，把伺服器還沒發現斷掉的舊連線換掉
    tab: String,
    name: String,
    ip: String,
    user_id: Option<i64>,
    admin: bool,
}

/// 手上拿著的東西
struct Hold {
    /// 每一組各記一片，第一片是滑鼠抓著的。拿著的時候別人動不了，所以一直都是一片一組
    hand: Vec<u32>,
    /// 滑鼠減掉第一組的位移
    grip: (i32, i32),
}

struct Person {
    who: Who,
    conn: u64,
    color: u8,
    owner: bool,
    tx: mpsc::Sender<Message>,
    since: Instant,
    /// 滑鼠在哪（`pack` 過的）；離開桌面是 `(HIDDEN, HIDDEN)`
    pointer: (u16, u16),
    /// 上次送出去之後又動了
    moved: bool,
    moved_at: Instant,
    sent_at: Instant,
    hold: Option<Hold>,
    /// 還沒送出去的事件（`Table::events`）從第幾件開始才要給他：前面的已經包含在他剛拿到的整張桌面裡
    from: usize,
    /// 說話、點「？」、一次拿好幾組的額度什麼時候全部補滿（見 `allow`）
    chat_full: Instant,
    ping_full: Instant,
    haul_full: Instant,
}

/// 一個人接上了幾片
#[derive(Serialize, Deserialize, Clone)]
struct Credit {
    name: String,
    n: u32,
}

/// 聊天的一句話
#[derive(Serialize, Deserialize, Clone)]
struct Line {
    /// 誰說的。編號只有當下有意義，從資料庫載入的都是 0
    #[serde(skip_deserializing)]
    id: u16,
    name: String,
    color: u8,
    text: String,
    /// Unix 秒
    at: i64,
}

struct Table {
    info: Info,
    board: Board,
    people: BTreeMap<u16, Person>,
    last_pid: u16,
    /// 有人拿著的組
    held: HashSet<u32>,
    credits: BTreeMap<String, Credit>,
    played: Duration,
    last_move: Option<Instant>,
    finished_at: Option<String>,
    /// 等下一次整批送出去的事件
    events: Vec<Value>,
    /// 這一批裡有幾個「？」
    pings: u32,
    chat: VecDeque<Line>,
    /// 最後幾句還沒送出去。跟 `events` 分開：`Person::from` 會跳過已經包含在桌面裡的事，聊天不在桌面裡
    unsent: usize,
    /// 資料庫裡的版本
    version: i64,
    /// 改了幾次、存到第幾次：存檔的時候又有人動，兩個就會不一樣
    edits: u64,
    saved: u64,
    opened: Instant,
    empty_since: Instant,
    closed: bool,
}

#[derive(Serialize)]
struct StateMessage<'a> {
    r#type: &'static str,
    id: &'a str,
    title: &'a str,
    cols: u32,
    rows: u32,
    shape: &'a str,
    seed: u32,
    width: u32,
    height: u32,
    created_at: &'a str,
    #[serde(flatten)]
    board: Saved,
    joined: u32,
    /// `[id, 名字, 顏色, 接上幾片, x, y]`
    people: Vec<(u16, &'a str, u8, u32, u16, u16)>,
    /// `[id, 滑鼠減掉第一組位移的 x, y, 片, 片, …]`
    held: Vec<Vec<i32>>,
    done: Option<Done<'a>>,
}

#[derive(Serialize)]
struct Done<'a> {
    at: &'a str,
    secs: u64,
    /// 一共幾個人接過
    people: usize,
    /// 接最多的在前面
    by: Vec<(&'a str, u32)>,
}

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "lowercase")]
enum ClientMessage {
    Grab {
        p: Vec<u32>,
        x: i32,
        y: i32,
    },
    Drop {
        x: i32,
        y: i32,
        #[serde(default)]
        r: i32,
    },
    Name {
        name: String,
    },
    Sync,
    Again {
        #[serde(default)]
        key: Option<String>,
    },
    Say {
        text: String,
    },
    Wipe {
        #[serde(default)]
        key: Option<String>,
    },
    Ping {
        x: u16,
        y: u16,
    },
}

/// 一口氣最多 `burst` 次，之後每 `every` 補回一次，這次要用掉 `n` 次；`full` 是額度全部補滿的時間
fn allow(full: &mut Instant, now: Instant, n: u32, burst: u32, every: Duration) -> bool {
    let next = (*full).max(now) + every * n;
    let ok = next <= now + every * burst;
    if ok {
        *full = next;
    }
    ok
}

fn text(value: &impl Serialize) -> Message {
    Message::Text(serde_json::to_string(value).unwrap_or_default().into())
}

fn error_message((code, message): Reject) -> Message {
    text(&json!({ "type": "error", "code": code, "message": message }))
}

/// 桌面上的位置壓成兩個 u16：桌面往外再多 `AROUND`，分成 65534 格
fn pack([x0, y0, x1, y1]: [i32; 4], (x, y): (i32, i32)) -> (u16, u16) {
    let one = |v: i32, lo: i32, hi: i32| {
        let (lo, hi) = (f64::from(lo - AROUND), f64::from(hi + AROUND));
        ((f64::from(v) - lo) / (hi - lo) * 65534.0).round().clamp(0.0, 65534.0) as u16
    };
    (one(x, x0, x1), one(y, y0, y1))
}

fn unpack([x0, y0, x1, y1]: [i32; 4], (x, y): (u16, u16)) -> (i32, i32) {
    let one = |v: u16, lo: i32, hi: i32| {
        let (lo, hi) = (f64::from(lo - AROUND), f64::from(hi + AROUND));
        (lo + f64::from(v) / 65534.0 * (hi - lo)).round() as i32
    };
    (one(x, x0, x1), one(y, y0, y1))
}

impl Table {
    fn new(info: Info, board: Board, now: Instant) -> Self {
        Self {
            info,
            board,
            people: BTreeMap::new(),
            last_pid: 0,
            held: HashSet::new(),
            credits: BTreeMap::new(),
            played: Duration::ZERO,
            last_move: None,
            finished_at: None,
            events: Vec::new(),
            pings: 0,
            chat: VecDeque::new(),
            unsent: 0,
            version: 0,
            edits: 0,
            saved: 0,
            opened: now,
            empty_since: now,
            closed: false,
        }
    }

    fn snaps(&self, key: &str) -> u32 {
        self.credits.get(key).map_or(0, |c| c.n)
    }

    /// 坐下來：先收到 `welcome` 和整張桌面。桌子已經收掉了是 None，要重新載入
    fn join(&mut self, who: Who, tx: mpsc::Sender<Message>, conn: u64, now: Instant) -> Option<u16> {
        if self.closed {
            return None;
        }
        let ghost = self.people.iter().find(|(_, p)| p.who.key == who.key && p.who.tab == who.tab).map(|(&pid, _)| pid);
        if let Some(pid) = ghost {
            self.remove(pid, now);
        }
        // 剛說的話先送給大家，不然等一下新來的人會收到兩次（下面給他的是全部）
        self.flush_chat(now);
        let pid = self.next_pid()?;
        let mut used = [0; COLORS];
        for p in self.people.values() {
            used[usize::from(p.color) % COLORS] += 1;
        }
        let color = (0..COLORS).min_by_key(|&c| used[c]).unwrap_or(0) as u8;
        let owner = who.admin || (who.user_id.is_some() && who.user_id == self.info.owner_user);
        self.events.push(json!({ "e": "join", "p": [pid, who.name, color, self.snaps(&who.key)] }));
        let person = Person {
            who,
            conn,
            color,
            owner,
            tx: tx.clone(),
            since: now,
            pointer: (HIDDEN, HIDDEN),
            moved: false,
            moved_at: now,
            sent_at: now,
            hold: None,
            from: self.events.len(),
            chat_full: now,
            ping_full: now,
            haul_full: now,
        };
        self.people.insert(pid, person);
        // 佇列是空的，一定放得下
        let _ = tx.try_send(text(&json!({ "type": "welcome", "you": pid, "owner": owner })));
        let _ = tx.try_send(self.state());
        let _ = tx.try_send(self.whole_chat());
        Some(pid)
    }

    /// 編號輪流用，剛離開的人的編號不會馬上給別人
    fn next_pid(&mut self) -> Option<u16> {
        for _ in 0..u16::MAX {
            self.last_pid = self.last_pid.wrapping_add(1);
            if self.last_pid != 0 && !self.people.contains_key(&self.last_pid) {
                return Some(self.last_pid);
            }
        }
        None
    }

    fn state(&self) -> Message {
        text(&StateMessage {
            r#type: "state",
            id: &self.info.id,
            title: &self.info.title,
            cols: self.info.cols,
            rows: self.info.rows,
            shape: &self.info.shape,
            seed: self.info.seed,
            width: self.info.width,
            height: self.info.height,
            created_at: &self.info.created_at,
            board: self.board.save(),
            joined: self.board.joined(),
            people: self
                .people
                .iter()
                .map(|(&pid, p)| (pid, p.who.name.as_str(), p.color, self.snaps(&p.who.key), p.pointer.0, p.pointer.1))
                .collect(),
            held: self
                .people
                .iter()
                .filter_map(|(&pid, p)| {
                    let hold = p.hold.as_ref()?;
                    let head = [i32::from(pid), hold.grip.0, hold.grip.1];
                    Some(head.into_iter().chain(hold.hand.iter().map(|&p| p as i32)).collect())
                })
                .collect(),
            done: self.done(),
        })
    }

    fn done(&self) -> Option<Done<'_>> {
        let at = self.finished_at.as_deref()?;
        let mut by: Vec<(&str, u32)> = self.credits.values().map(|c| (c.name.as_str(), c.n)).collect();
        by.sort_by_key(|&(_, n)| std::cmp::Reverse(n));
        by.truncate(MAX_CREDITS);
        Some(Done { at, secs: self.played.as_secs(), people: self.credits.len(), by })
    }

    /// 連線結束。`conn` 對不上代表這個編號已經換人了
    fn leave(&mut self, pid: u16, conn: u64, now: Instant) {
        if self.people.get(&pid).is_some_and(|p| p.conn == conn) {
            self.remove(pid, now);
        }
    }

    fn remove(&mut self, pid: u16, now: Instant) {
        self.release(pid, None, MIN_REACH, now);
        if self.people.remove(&pid).is_some() {
            self.events.push(json!({ "e": "leave", "id": pid }));
            if self.people.is_empty() {
                self.empty_since = now;
            }
        }
    }

    fn tell(&self, pid: u16, value: &Value) {
        if let Some(person) = self.people.get(&pid) {
            let _ = person.tx.try_send(text(value));
        }
    }

    fn point(&mut self, pid: u16, conn: u64, at: Option<(u16, u16)>, now: Instant) {
        let Some(person) = self.people.get_mut(&pid).filter(|p| p.conn == conn) else { return };
        let at = match at {
            Some(at) if at.0 != HIDDEN => at,
            // 手上拿著東西的時候滑出視窗：還是停在最後的位置，不然那組不知道該畫在哪裡
            _ if person.hold.is_some() => return,
            _ => (HIDDEN, HIDDEN),
        };
        if person.pointer != at {
            person.pointer = at;
            person.moved = true;
        }
        person.moved_at = now;
    }

    fn handle(&mut self, pid: u16, conn: u64, message: ClientMessage, now: Instant) {
        if !self.people.get(&pid).is_some_and(|p| p.conn == conn) {
            return;
        }
        match message {
            ClientMessage::Grab { p, x, y } => self.grab(pid, p, (x, y), now),
            ClientMessage::Drop { x, y, r } => self.release(pid, Some((x, y)), r, now),
            ClientMessage::Name { name } => self.rename(pid, &name),
            ClientMessage::Sync => {
                let state = self.state();
                if let Some(person) = self.people.get_mut(&pid) {
                    let _ = person.tx.try_send(state);
                    person.from = self.events.len();
                }
            }
            ClientMessage::Again { key } => self.again(pid, key.as_deref()),
            ClientMessage::Say { text } => self.say(pid, &text, now),
            ClientMessage::Wipe { key } => self.wipe(pid, key.as_deref(), now),
            ClientMessage::Ping { x, y } => self.ping(pid, (x, y), now),
        }
    }

    /// 上傳的人（或管理員）；訪客上傳的靠鑰匙證明
    fn owns(&self, pid: u16, key: Option<&str>) -> bool {
        self.people.get(&pid).is_some_and(|p| p.owner) || key.is_some_and(|key| token_hash(key) == self.info.owner_key)
    }

    /// 拿起這一手，第一片是滑鼠抓著的：它拿不到就都不拿，其他的在別人手上、固定住了就少拿那幾組
    fn grab(&mut self, pid: u16, mut hand: Vec<u32>, at: (i32, i32), now: Instant) {
        // 手上只有一份：前一手沒放下就先放在原地
        self.release(pid, None, MIN_REACH, now);
        let (Some(&piece), Some(person)) = (hand.first(), self.people.get_mut(&pid)) else { return };
        let free = self.board.group_of(piece).filter(|g| !self.held.contains(g));
        let (Some(group), true) =
            (free, allow(&mut person.haul_full, now, hand.len() as u32 - 1, HAUL_BURST, HAUL_EVERY))
        else {
            return self.tell(pid, &json!({ "type": "deny", "p": piece }));
        };
        let (x, y) = self.board.at(group);
        // 選起來之後兩組被別人接成一組了，也只算一組
        let mut groups = Vec::new();
        hand.retain(|&p| {
            let group = self.board.group_of(p).filter(|&g| self.held.insert(g));
            groups.extend(group);
            group.is_some()
        });
        self.board.raise(&groups);
        // 滑鼠最遠到桌面外一點點，超過的是亂送的
        let pointer = pack(self.board.table(), at);
        let at = unpack(self.board.table(), pointer);
        let grip = (at.0 - x, at.1 - y);
        // 手指剛按下去、還沒動：也要告訴大家，不然手上的東西會畫在他上次停的地方
        person.moved |= person.pointer != pointer;
        person.pointer = pointer;
        person.moved_at = now;
        self.events.push(json!({ "e": "grab", "id": pid, "p": hand, "x": grip.0, "y": grip.1 }));
        person.hold = Some(Hold { hand, grip });
        self.clock(now);
    }

    /// 放下手上的東西；`to` 是 None 就放在滑鼠現在的位置（斷線、太久沒動）
    fn release(&mut self, pid: u16, to: Option<(i32, i32)>, reach: i32, now: Instant) {
        let Some(person) = self.people.get_mut(&pid) else { return };
        let Some(hold) = person.hold.take() else { return };
        let (x, y) = to.unwrap_or_else(|| {
            let (x, y) = unpack(self.board.table(), person.pointer);
            (x - hold.grip.0, y - hold.grip.1)
        });
        for &p in &hold.hand {
            if let Some(group) = self.board.group_of(p) {
                self.held.remove(&group);
            }
        }
        let before = self.board.joined();
        let held = &self.held;
        let dropped = self.board.drop(&hold.hand, x, y, reach, |g| held.contains(&g));
        let joined = self.board.joined();
        if joined > before {
            let credit = self
                .credits
                .entry(person.who.key.clone())
                .or_insert_with(|| Credit { name: person.who.name.clone(), n: 0 });
            credit.n += joined - before;
            credit.name.clone_from(&person.who.name);
        }
        let snaps = self.credits.get(&person.who.key).map_or(0, |c| c.n);
        self.events.push(json!({
            "e": "drop", "id": pid, "p": hold.hand[0], "k": hold.hand.len(), "x": dropped.x, "y": dropped.y,
            "hits": dropped.hits, "c": joined, "s": snaps,
        }));
        self.clock(now);
        self.edits += 1;
        if self.board.done() && self.finished_at.is_none() {
            self.finished_at = Some(Utc::now().format("%Y-%m-%dT%H:%M:%SZ").to_string());
            let done = json!({ "e": "done", "done": self.done() });
            self.events.push(done);
        }
    }

    /// 算實際在拼的時間
    fn clock(&mut self, now: Instant) {
        if let Some(last) = self.last_move
            && self.finished_at.is_none()
        {
            self.played += now.duration_since(last).min(BREAK_AFTER);
        }
        self.last_move = Some(now);
    }

    fn rename(&mut self, pid: u16, name: &str) {
        let name = clean(name, MAX_NAME_CHARS);
        let Some(person) = self.people.get_mut(&pid) else { return };
        if name.is_empty() || name == person.who.name {
            return;
        }
        person.who.name.clone_from(&name);
        if let Some(credit) = self.credits.get_mut(&person.who.key) {
            credit.name.clone_from(&name);
            self.edits += 1;
        }
        self.events.push(json!({ "e": "name", "id": pid, "name": name }));
    }

    /// 重新打散，從頭再拼一次
    fn again(&mut self, pid: u16, key: Option<&str>) {
        if self.finished_at.is_none() && !self.owns(pid, key) {
            let message = "還沒拼完，只有上傳的人可以重新打散";
            return self.tell(pid, &json!({ "type": "notice", "message": message }));
        }
        self.board = Board::scatter(self.info.cols, self.info.rows, &mut Rng::new());
        for person in self.people.values_mut() {
            person.hold = None;
            person.from = 0;
        }
        self.held.clear();
        self.credits.clear();
        self.played = Duration::ZERO;
        self.last_move = None;
        self.finished_at = None;
        self.edits += 1;
        // 整張重送，還沒送出去的事都不用送了
        self.events = vec![json!({ "e": "again", "id": pid })];
        let state = self.state();
        self.broadcast(&state, Instant::now());
    }

    // ---- 聊天和「？」 ----

    fn say(&mut self, pid: u16, raw: &str, now: Instant) {
        let text = clean(raw, MAX_CHAT_CHARS);
        let Some(person) = self.people.get_mut(&pid).filter(|_| !text.is_empty()) else { return };
        if !allow(&mut person.chat_full, now, 1, CHAT_BURST, CHAT_EVERY) {
            return self.tell(pid, &json!({ "type": "notice", "message": "說得太快了，稍等一下" }));
        }
        let line =
            Line { id: pid, name: person.who.name.clone(), color: person.color, text, at: Utc::now().timestamp() };
        self.chat.push_back(line);
        if self.chat.len() > CHAT_LINES {
            self.chat.pop_front();
        }
        self.unsent = (self.unsent + 1).min(self.chat.len());
        self.edits += 1;
    }

    fn wipe(&mut self, pid: u16, key: Option<&str>, now: Instant) {
        if !self.owns(pid, key) {
            return self.tell(pid, &json!({ "type": "notice", "message": "只有上傳的人可以清掉聊天" }));
        }
        self.chat.clear();
        self.unsent = 0;
        self.edits += 1;
        let nothing = self.whole_chat();
        self.broadcast(&nothing, now);
    }

    fn whole_chat(&self) -> Message {
        text(&json!({ "type": "chat", "all": true, "lines": self.chat }))
    }

    /// 前端自己會擋，會多出來的只有亂送的，不用回話
    fn ping(&mut self, pid: u16, (x, y): (u16, u16), now: Instant) {
        let Some(person) = self.people.get_mut(&pid) else { return };
        if self.pings < MAX_PINGS
            && x != HIDDEN
            && y != HIDDEN
            && allow(&mut person.ping_full, now, 1, PING_BURST, PING_EVERY)
        {
            self.pings += 1;
            self.events.push(json!({ "e": "ping", "id": pid, "x": x, "y": y }));
        }
    }

    // ---- 整批送出去 ----

    /// 回傳多久之後再來一次
    fn tick(&mut self, now: Instant) -> Duration {
        let stuck: Vec<u16> = self
            .people
            .iter()
            .filter(|(_, p)| p.hold.is_some() && now.duration_since(p.moved_at) >= HOLD_IDLE)
            .map(|(&pid, _)| pid)
            .collect();
        for pid in stuck {
            self.release(pid, None, MIN_REACH, now);
        }
        self.flush_events(now);
        self.flush_chat(now);
        let pointers = self.flush_pointers(now);
        tick_after(self.people.len(), pointers)
    }

    fn flush_events(&mut self, now: Instant) {
        if self.events.is_empty() {
            return;
        }
        let events = std::mem::take(&mut self.events);
        self.pings = 0;
        let message = |events: &[Value]| text(&json!({ "type": "ev", "e": events }));
        let all = message(&events);
        let mut lost = Vec::new();
        for (&pid, person) in &mut self.people {
            let sent = match std::mem::take(&mut person.from) {
                0 => person.tx.try_send(all.clone()),
                from if from < events.len() => person.tx.try_send(message(&events[from..])),
                _ => continue,
            };
            if sent.is_err() {
                lost.push(pid);
            }
        }
        for pid in lost {
            self.remove(pid, now);
        }
    }

    fn flush_chat(&mut self, now: Instant) {
        let unsent = std::mem::take(&mut self.unsent);
        if unsent > 0 {
            let lines: Vec<&Line> = self.chat.iter().skip(self.chat.len() - unsent).collect();
            let message = text(&json!({ "type": "chat", "lines": lines }));
            self.broadcast(&message, now);
        }
    }

    /// 每個人都要收到的；佇列塞滿的人跟不上了，斷開讓他重連重新拿一次
    fn broadcast(&mut self, message: &Message, now: Instant) {
        let lost: Vec<u16> =
            self.people.iter().filter(|(_, p)| p.tx.try_send(message.clone()).is_err()).map(|(&pid, _)| pid).collect();
        for pid in lost {
            self.remove(pid, now);
        }
    }

    /// 動過的滑鼠合成一份送給大家，回傳送了幾個人的
    fn flush_pointers(&mut self, now: Instant) -> usize {
        let mut due: Vec<(bool, Instant, u16)> =
            self.people.iter().filter(|(_, p)| p.moved).map(|(&pid, p)| (p.hold.is_none(), p.sent_at, pid)).collect();
        if due.is_empty() {
            return 0;
        }
        if due.len() > MAX_POINTERS {
            // 手上拿著東西的先送，再來是最久沒送的
            due.sort_unstable();
            due.truncate(MAX_POINTERS);
        }
        let mut frame = Vec::with_capacity(due.len() * 6);
        for &(_, _, pid) in &due {
            let Some(person) = self.people.get_mut(&pid) else { continue };
            person.moved = false;
            person.sent_at = now;
            for v in [pid, person.pointer.0, person.pointer.1] {
                frame.extend(v.to_le_bytes());
            }
        }
        // 只有自己一個人：沒有別人要看
        if self.people.len() < 2 {
            return 0;
        }
        let frame = Message::Binary(frame.into());
        for person in self.people.values() {
            // 滑鼠位置掉了沒關係，下一份會補上；佇列留給一定要收到的事件
            if person.tx.capacity() > QUEUE / 2 {
                let _ = person.tx.try_send(frame.clone());
            }
        }
        due.len()
    }

    /// 關掉這張桌子：手上的東西放下，所有連線都斷開。之後進來的人會重新載入
    fn close(&mut self, now: Instant) {
        let pids: Vec<u16> = self.people.keys().copied().collect();
        for pid in pids {
            self.release(pid, None, MIN_REACH, now);
        }
        self.closed = true;
        self.people.clear();
    }

    fn room(&self, now: Instant) -> RoomInfo {
        RoomInfo {
            kind: "jigsaw",
            game: "jigsaw",
            code: self.info.id.clone(),
            phase: if self.finished_at.is_some() { "results" } else { "playing" },
            round: 0,
            age_secs: now.duration_since(self.opened).as_secs(),
            bots: 0,
            public: false,
            events: None,
            alive: None,
            players: self
                .people
                .values()
                .map(|p| {
                    let conn = Some((p.who.ip.as_str(), p.since));
                    PlayerInfo::new(&p.who.key, p.who.name.clone(), conn, now)
                        .status(format!("接上 {} 片", self.snaps(&p.who.key)))
                })
                .collect(),
        }
    }
}

/// 人越多、動的人越多，隔越久送一次：總量大約不超過 `BYTES_PER_SEC`
fn tick_after(people: usize, pointers: usize) -> Duration {
    let bytes = (people * pointers * 6) as f64;
    Duration::from_secs_f64(bytes / BYTES_PER_SEC).clamp(TICK, MAX_TICK)
}

// ---- 開著的桌子 ----

struct Live {
    table: Mutex<Table>,
    /// 一次只有一個人在存
    saving: AsyncMutex<()>,
}

type Slot = Arc<OnceCell<Arc<Live>>>;

struct Picture {
    content_type: String,
    data: Vec<u8>,
}

/// 讓回應直接用共用的那份圖片，不用每個人複製一份
struct Shared(Arc<OnceCell<Picture>>);

impl AsRef<[u8]> for Shared {
    fn as_ref(&self) -> &[u8] {
        self.0.get().map_or(&[], |picture| &picture.data)
    }
}

#[derive(Default)]
pub struct Tables {
    live: Mutex<HashMap<String, Slot>>,
    /// 正在下載的圖片：很多人同時打開同一張時，記憶體裡只放一份，都載完就放掉
    images: Mutex<HashMap<String, Weak<OnceCell<Picture>>>>,
    next_conn: AtomicU64,
}

#[derive(sqlx::FromRow)]
struct Row {
    title: String,
    cols: u32,
    rows: u32,
    shape: String,
    seed: u32,
    width: u32,
    height: u32,
    played_ms: i64,
    version: i64,
    owner_user: Option<i64>,
    owner_key: String,
    created_at: String,
    finished_at: Option<String>,
    credits: String,
    chat: String,
    board: String,
}

impl Live {
    async fn load(pool: &SqlitePool, id: &str) -> Result<Self, Reject> {
        let row = sqlx::query_as::<_, Row>(
            "SELECT title, cols, rows, shape, seed, width, height, played_ms, version, owner_user, owner_key, created_at,
                finished_at, credits, chat, board FROM jigsaws WHERE id = ?",
        )
        .bind(id)
        .fetch_optional(pool)
        .await
        .map_err(|err| {
            tracing::error!(error = %err, "failed to load a jigsaw");
            UNAVAILABLE
        })?
        .ok_or(NOT_FOUND)?;
        let board = serde_json::from_str(&row.board).ok().and_then(|saved| Board::restore(row.cols, row.rows, saved));
        let board = board.ok_or_else(|| {
            tracing::error!(id, "jigsaw board is corrupted");
            UNAVAILABLE
        })?;
        let info = Info {
            id: id.to_owned(),
            title: row.title,
            cols: row.cols,
            rows: row.rows,
            shape: row.shape,
            seed: row.seed,
            width: row.width,
            height: row.height,
            created_at: row.created_at,
            owner_user: row.owner_user,
            owner_key: row.owner_key,
        };
        let mut table = Table::new(info, board, Instant::now());
        table.credits = serde_json::from_str(&row.credits).unwrap_or_default();
        table.chat = serde_json::from_str(&row.chat).unwrap_or_default();
        table.played = Duration::from_millis(row.played_ms.max(0) as u64);
        table.finished_at = row.finished_at;
        table.version = row.version;
        Ok(Self { table: Mutex::new(table), saving: AsyncMutex::new(()) })
    }

    /// 有改過才存。false 是資料庫裡的已經不是這份的下一版：另一個容器存過了，或整張被刪掉了
    async fn save(&self, pool: &SqlitePool) -> Result<bool, sqlx::Error> {
        let _one = self.saving.lock().await;
        let (edits, query) = {
            let table = self.table.lock().unwrap();
            if table.edits == table.saved {
                return Ok(true);
            }
            let query = sqlx::query(
                "UPDATE jigsaws SET board = ?, credits = ?, chat = ?, joined = ?, played_ms = ?, finished_at = ?,
                    version = version + 1, updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
                 WHERE id = ? AND version = ?",
            )
            .bind(serde_json::to_string(&table.board.save()).unwrap_or_default())
            .bind(serde_json::to_string(&table.credits).unwrap_or_default())
            .bind(serde_json::to_string(&table.chat).unwrap_or_default())
            .bind(table.board.joined())
            .bind(table.played.as_millis() as i64)
            .bind(table.finished_at.clone())
            .bind(table.info.id.clone())
            .bind(table.version);
            (table.edits, query)
        };
        if query.execute(pool).await?.rows_affected() == 0 {
            return Ok(false);
        }
        let mut table = self.table.lock().unwrap();
        table.version += 1;
        table.saved = edits;
        Ok(true)
    }

    /// 記憶體裡的還是最新的嗎：換版的時候另一個容器可能也開著這張，而且已經存過
    async fn fresh(&self, pool: &SqlitePool, id: &str) -> Result<bool, sqlx::Error> {
        let _one = self.saving.lock().await;
        let version: Option<i64> =
            sqlx::query_scalar("SELECT version FROM jigsaws WHERE id = ?").bind(id).fetch_optional(pool).await?;
        Ok(version == Some(self.table.lock().unwrap().version))
    }
}

impl Tables {
    /// 坐到一張拼圖前面，還沒有人開著就從資料庫載入
    async fn enter(
        &self,
        state: &AppState,
        id: &str,
        who: Who,
        tx: mpsc::Sender<Message>,
    ) -> Result<(Arc<Live>, u16, u64), Reject> {
        let conn = self.next_conn.fetch_add(1, Ordering::Relaxed);
        for _ in 0..4 {
            let slot = self.live.lock().unwrap().entry(id.to_owned()).or_default().clone();
            let live = slot
                .get_or_try_init(async || {
                    let live = Arc::new(Live::load(&state.pool, id).await?);
                    tokio::spawn(run(state.clone(), id.to_owned(), live.clone()));
                    Ok(live)
                })
                .await;
            let live = match live {
                Ok(live) => live.clone(),
                Err(reject) => {
                    self.forget(id, |s| Arc::ptr_eq(s, &slot));
                    return Err(reject);
                }
            };
            let fresh = live.fresh(&state.pool, id).await.map_err(|err| {
                tracing::error!(error = %err, "failed to check a jigsaw");
                UNAVAILABLE
            })?;
            let mut table = live.table.lock().unwrap();
            if fresh && let Some(pid) = table.join(who.clone(), tx.clone(), conn, Instant::now()) {
                drop(table);
                return Ok((live, pid, conn));
            }
            // 剛好收掉了，或別的容器存過更新的：大家都重新載入
            table.close(Instant::now());
            drop(table);
            self.forget(id, |s| Arc::ptr_eq(s, &slot));
        }
        Err(UNAVAILABLE)
    }

    fn forget(&self, id: &str, same: impl Fn(&Slot) -> bool) {
        let mut live = self.live.lock().unwrap();
        if live.get(id).is_some_and(same) {
            live.remove(id);
        }
    }

    fn get(&self, id: &str) -> Option<Arc<Live>> {
        self.live.lock().unwrap().get(id).and_then(|slot| slot.get().cloned())
    }

    fn all(&self) -> Vec<Arc<Live>> {
        self.live.lock().unwrap().values().filter_map(|slot| slot.get().cloned()).collect()
    }

    /// 關機前把還沒存的都存好
    pub async fn save_all(&self, pool: &SqlitePool) {
        for live in self.all() {
            live.table.lock().unwrap().close(Instant::now());
            if let Err(err) = live.save(pool).await {
                tracing::warn!(error = %err, "failed to save a jigsaw on shutdown");
            }
        }
    }

    pub(crate) fn snapshot(&self, now: Instant) -> Vec<RoomInfo> {
        self.all()
            .into_iter()
            .filter_map(|live| {
                let table = live.table.lock().unwrap();
                (!table.closed).then(|| table.room(now))
            })
            .collect()
    }

    fn picture(&self, id: &str) -> Arc<OnceCell<Picture>> {
        let mut images = self.images.lock().unwrap();
        images.retain(|_, picture| picture.strong_count() > 0);
        if let Some(picture) = images.get(id).and_then(Weak::upgrade) {
            return picture;
        }
        let picture = Arc::default();
        images.insert(id.to_owned(), Arc::downgrade(&picture));
        picture
    }
}

/// 一張開著的拼圖：定時把發生的事送出去、存檔，沒有人了就收掉
async fn run(state: AppState, id: String, live: Arc<Live>) {
    let mut last_save = Instant::now();
    loop {
        let wait = live.table.lock().unwrap().tick(Instant::now());
        tokio::time::sleep(wait).await;
        let now = Instant::now();
        // 換版：先請大家離開再存，他們重連時會連到新的容器，載入的就是最後的樣子
        let draining = state.draining.load(Ordering::Relaxed);
        if draining {
            live.table.lock().unwrap().close(now);
        }
        let (closed, empty_for, dirty) = {
            let table = live.table.lock().unwrap();
            let empty_for = table.people.is_empty().then(|| now.duration_since(table.empty_since));
            (table.closed, empty_for, table.edits != table.saved)
        };
        if dirty && (closed || empty_for.is_some() || now.duration_since(last_save) >= SAVE_EVERY) {
            last_save = now;
            match live.save(&state.pool).await {
                Ok(true) => {}
                Ok(false) => {
                    tracing::info!(id, "jigsaw changed elsewhere, dropping this copy");
                    live.table.lock().unwrap().close(now);
                    break;
                }
                Err(err) => tracing::warn!(error = %err, id, "failed to save a jigsaw"),
            }
        }
        if closed {
            break;
        }
        if empty_for.is_some_and(|d| d >= UNLOAD_AFTER) {
            let mut table = live.table.lock().unwrap();
            // 存檔的時候可能又有人進來，或是沒存成功
            if table.people.is_empty() && table.edits == table.saved {
                table.closed = true;
                break;
            }
        }
    }
    state.jigsaw.forget(&id, |slot| slot.get().is_some_and(|l| Arc::ptr_eq(l, &live)));
}

// ---- 建立、查詢、刪除 ----

/// 從檔頭看格式和尺寸。尺寸不能信用戶端說的：幾 KB 的檔案可以宣稱自己是幾萬乘幾萬，打開的人瀏覽器會當掉
fn image_info(data: &[u8]) -> Option<(&'static str, u32, u32)> {
    let be16 = |i: usize| Some(u32::from(u16::from_be_bytes([*data.get(i)?, *data.get(i + 1)?])));
    let le16 = |i: usize| Some(u32::from(u16::from_le_bytes([*data.get(i)?, *data.get(i + 1)?])));
    if data.starts_with(b"\xff\xd8") {
        // 一段一段跳到 SOF（圖片尺寸在那裡）
        let mut i = 2;
        loop {
            if *data.get(i)? != 0xff {
                return None;
            }
            match *data.get(i + 1)? {
                0xff => i += 1,
                0x01 | 0xd0..=0xd8 => i += 2,
                // SOF0–15，扣掉 DHT（c4）、JPG（c8）、DAC（cc）
                0xc0..=0xc3 | 0xc5..=0xc7 | 0xc9..=0xcb | 0xcd..=0xcf => {
                    return Some(("image/jpeg", be16(i + 7)?, be16(i + 5)?));
                }
                0xd9 | 0xda => return None,
                _ => i += 2 + be16(i + 2)? as usize,
            }
        }
    }
    if data.starts_with(b"RIFF") && data.get(8..12)? == b"WEBP" {
        let (w, h) = match data.get(12..16)? {
            b"VP8 " if data.get(23..26)? == b"\x9d\x01\x2a" => (le16(26)? & 0x3fff, le16(28)? & 0x3fff),
            b"VP8L" if *data.get(20)? == 0x2f => {
                let bits = u32::from_le_bytes(data.get(21..25)?.try_into().ok()?);
                ((bits & 0x3fff) + 1, (bits >> 14 & 0x3fff) + 1)
            }
            b"VP8X" => {
                let le24 = |i: usize| Some(le16(i)? | u32::from(*data.get(i + 2)?) << 16);
                (le24(24)? + 1, le24(27)? + 1)
            }
            _ => return None,
        };
        return Some(("image/webp", w, h));
    }
    None
}

fn random_id() -> Result<String, AppError> {
    let mut bytes = [0u8; ID_LEN];
    getrandom::fill(&mut bytes).map_err(|err| AppError::Internal(format!("getrandom: {err}")))?;
    Ok(bytes.iter().map(|b| char::from(ID_CHARS[usize::from(b % 32)])).collect())
}

fn is_admin(user: Option<&CurrentUser>) -> bool {
    user.is_some_and(|u| u.has(AdminUsers::NAME))
}

#[derive(Deserialize)]
pub struct NewPuzzle {
    #[serde(default)]
    title: String,
    cols: u32,
    rows: u32,
    /// 沒說就是經典
    shape: Option<String>,
}

/// POST /api/games/jigsaw?title=&cols=&rows=&shape=：內容就是圖片本身。
/// 回傳的 `key` 只給一次，沒登入的人靠它之後刪除或重新打散自己的拼圖
pub async fn create(
    State(state): State<AppState>,
    Query(input): Query<NewPuzzle>,
    headers: HeaderMap,
    user: Option<CurrentUser>,
    body: Bytes,
) -> Result<(StatusCode, Json<Value>), AppError> {
    let bad = |message: &str| AppError::BadRequest(message.into());
    let (content_type, width, height) = image_info(&body).ok_or_else(|| bad("只能上傳 JPEG 或 WebP 圖片"))?;
    if width.max(height) > MAX_SIDE || width.min(height) < MIN_SIDE {
        return Err(AppError::BadRequest(format!("圖片的長寬要在 {MIN_SIDE}–{MAX_SIDE} 像素之間")));
    }
    let (cols, rows) = (input.cols, input.rows);
    if cols < 2 || rows < 2 || !(MIN_PIECES..=MAX_PIECES).contains(&cols.saturating_mul(rows)) {
        return Err(AppError::BadRequest(format!("片數要在 {MIN_PIECES}–{MAX_PIECES} 之間")));
    }
    let stretch = f64::from(width) / f64::from(cols) / (f64::from(height) / f64::from(rows));
    if !(1.0 / MAX_STRETCH..=MAX_STRETCH).contains(&stretch) {
        return Err(bad("這樣切出來的拼片太扁了，換一種切法"));
    }
    let shape = input.shape.as_deref().unwrap_or(SHAPES[0]);
    if !SHAPES.contains(&shape) {
        return Err(bad("沒有這種形狀"));
    }

    let ip = client_key(&headers);
    if !is_admin(user.as_ref()) {
        let today: i64 = sqlx::query_scalar(
            "SELECT COUNT(*) FROM jigsaws WHERE ip = ? AND created_at > strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-1 day')",
        )
        .bind(&ip)
        .fetch_one(&state.pool)
        .await?;
        if today >= PUZZLES_PER_DAY {
            return Err(AppError::TooManyRequests("今天做了太多張拼圖，請明天再試"));
        }
    }
    let used: i64 = sqlx::query_scalar("SELECT COALESCE(SUM(bytes), 0) FROM jigsaws").fetch_one(&state.pool).await?;
    if used + body.len() as i64 > MAX_TOTAL_BYTES {
        tracing::warn!(used, "jigsaw storage is full");
        return Err(AppError::ServiceUnavailable("放拼圖的空間滿了，暫時不能再新增"));
    }

    // IP 只拿來算一天上傳幾張，過了一天就不留
    sqlx::query(
        "UPDATE jigsaws SET ip = '' WHERE ip != '' AND created_at < strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-1 day')",
    )
    .execute(&state.pool)
    .await?;

    let id = random_id()?;
    let key = random_token()?;
    let mut rng = Rng::new();
    let board = Board::scatter(cols, rows, &mut rng).save();
    let mut tx = state.pool.begin().await?;
    sqlx::query(
        "INSERT INTO jigsaws (id, title, cols, rows, shape, seed, width, height, bytes, owner_user, owner_key, ip, board)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(&id)
    .bind(clean(&input.title, MAX_TITLE_CHARS))
    .bind(cols)
    .bind(rows)
    .bind(shape)
    .bind(rng.below(u32::MAX as usize) as i64)
    .bind(width)
    .bind(height)
    .bind(body.len() as i64)
    .bind(user.as_ref().map(|u| u.id))
    .bind(token_hash(&key))
    .bind(&ip)
    .bind(serde_json::to_string(&board).map_err(|err| AppError::Internal(err.to_string()))?)
    .execute(&mut *tx)
    .await?;
    sqlx::query("INSERT INTO jigsaw_images (id, content_type, data) VALUES (?, ?, ?)")
        .bind(&id)
        .bind(content_type)
        .bind(body.as_ref())
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok((StatusCode::CREATED, Json(json!({ "id": id, "key": key }))))
}

#[derive(Deserialize)]
pub struct ListQuery {
    /// 逗號分開的拼圖代碼（這個瀏覽器拼過的，記在 localStorage）
    #[serde(default)]
    ids: String,
}

#[derive(Serialize, sqlx::FromRow)]
pub struct Summary {
    id: String,
    title: String,
    cols: i64,
    rows: i64,
    shape: String,
    width: i64,
    height: i64,
    joined: i64,
    created_at: String,
    updated_at: String,
    finished_at: Option<String>,
    /// 登入的帳號自己上傳的
    mine: bool,
    /// 現在有幾個人在拼
    #[sqlx(default)]
    online: i64,
}

/// GET /api/games/jigsaw?ids=：這幾張現在拼到哪裡、有誰在；登入的人連同自己上傳的一起列出來。
/// 沒有「全部的拼圖」：網址就是鑰匙，別人的拼圖不能列出來。
/// 問到的排在前面，不會被自己上傳的擠掉：前端看到少了哪張，就當作被刪掉、不再記得它的網址。
pub async fn list(
    State(state): State<AppState>,
    Query(query): Query<ListQuery>,
    user: Option<CurrentUser>,
) -> Result<Json<Vec<Summary>>, AppError> {
    let ids: Vec<&str> = query.ids.split(',').filter(|id| id.len() == ID_LEN).take(MAX_LISTED).collect();
    let mut puzzles = sqlx::query_as::<_, Summary>(
        "SELECT id, title, cols, rows, shape, width, height, joined, created_at, updated_at, finished_at,
            COALESCE(owner_user = ?1, 0) AS mine
         FROM jigsaws WHERE id IN (SELECT value FROM json_each(?2)) OR owner_user = ?1
         ORDER BY id IN (SELECT value FROM json_each(?2)) DESC, updated_at DESC LIMIT ?3",
    )
    .bind(user.map(|u| u.id))
    .bind(json!(ids).to_string())
    .bind(MAX_LISTED as i64)
    .fetch_all(&state.pool)
    .await?;
    for puzzle in &mut puzzles {
        if let Some(live) = state.jigsaw.get(&puzzle.id) {
            let table = live.table.lock().unwrap();
            puzzle.online = table.people.len() as i64;
            puzzle.joined = i64::from(table.board.joined());
        }
    }
    Ok(Json(puzzles))
}

/// GET /games/jigsaw/{id}：前端的頁面，標題換成這張拼圖的名字，網址貼到聊天室的預覽才看得出是什麼
pub async fn page(shell: Prerender, state: AppState, id: String, request: Request) -> Response {
    let row = sqlx::query_as::<_, (String, u32)>("SELECT title, cols * rows FROM jigsaws WHERE id = ?")
        .bind(&id)
        .fetch_optional(&state.pool)
        .await;
    // 沒有這張、資料庫出錯：照一般的頁面回，前端連不上時會說明原因
    let Ok(Some((title, pieces))) = row else { return shell.page(request).await };
    let title = if title.is_empty() { "多人拼圖".to_owned() } else { format!("{title}｜多人拼圖") };
    let description = format!("切成 {pieces} 片的拼圖，打開就能跟大家一起拼，不用登入，也沒有人數上限。");
    shell.unlisted(request, &title, &description).await
}

/// GET /api/games/jigsaw/{id}/image：知道代碼的人就看得到。圖片不會變，瀏覽器可以一直留著
pub async fn image(State(state): State<AppState>, Path(id): Path<String>) -> Result<Response, AppError> {
    let picture = state.jigsaw.picture(&id);
    let content_type = picture
        .get_or_try_init(async || {
            let row =
                sqlx::query_as::<_, (String, Vec<u8>)>("SELECT content_type, data FROM jigsaw_images WHERE id = ?")
                    .bind(&id)
                    .fetch_optional(&state.pool)
                    .await?;
            row.map(|(content_type, data)| Picture { content_type, data }).ok_or(AppError::NotFound)
        })
        .await?
        .content_type
        .clone();
    let headers = [
        (header::CONTENT_TYPE, content_type),
        (header::CACHE_CONTROL, "private, max-age=31536000, immutable".to_owned()),
        (header::X_CONTENT_TYPE_OPTIONS, "nosniff".to_owned()),
    ];
    Ok((headers, Bytes::from_owner(Shared(picture))).into_response())
}

/// DELETE /api/games/jigsaw/{id}：上傳的人（帳號，或 `x-jigsaw-key` 帶著建立時拿到的鑰匙）和管理員可以刪
pub async fn remove(
    State(state): State<AppState>,
    Path(id): Path<String>,
    headers: HeaderMap,
    user: Option<CurrentUser>,
) -> Result<StatusCode, AppError> {
    let (owner_user, owner_key) =
        sqlx::query_as::<_, (Option<i64>, String)>("SELECT owner_user, owner_key FROM jigsaws WHERE id = ?")
            .bind(&id)
            .fetch_optional(&state.pool)
            .await?
            .ok_or(AppError::NotFound)?;
    let key = headers.get("x-jigsaw-key").and_then(|v| v.to_str().ok());
    let mine =
        user.as_ref().is_some_and(|u| Some(u.id) == owner_user) || key.is_some_and(|k| token_hash(k) == owner_key);
    if !mine && !is_admin(user.as_ref()) {
        return Err(AppError::Denied("只有上傳的人可以刪除這張拼圖".into()));
    }
    sqlx::query("DELETE FROM jigsaws WHERE id = ?").bind(&id).execute(&state.pool).await?;
    if let Some(live) = state.jigsaw.get(&id) {
        let now = Instant::now();
        let mut table = live.table.lock().unwrap();
        table.broadcast(&error_message(DELETED), now);
        table.close(now);
    }
    Ok(StatusCode::NO_CONTENT)
}

// ---- 連線 ----

#[derive(Deserialize)]
pub struct JoinQuery {
    /// 前端用的是哪一版協定；最早的那一版沒有說
    v: Option<u32>,
    player: Option<String>,
    tab: Option<String>,
    name: Option<String>,
}

/// 登入的人用帳號認，訪客用瀏覽器自己產生、記在 localStorage 的代碼。
/// 一律先升級再用 `{type:"error"}` 回報問題：瀏覽器的 WebSocket 讀不到升級失敗時的 HTTP 狀態。
pub async fn connect(
    ws: WebSocketUpgrade,
    State(state): State<AppState>,
    Path(id): Path<String>,
    Query(query): Query<JoinQuery>,
    headers: HeaderMap,
    user: Option<CurrentUser>,
) -> Response {
    // 換版時這個容器快關了，不收新的人；用戶端會自己重試，下一次就連到新的容器
    if state.draining.load(Ordering::Relaxed) {
        return AppError::ServiceUnavailable("正在更新，請稍候").into_response();
    }
    let valid = |v: &String| !v.is_empty() && v.chars().count() <= MAX_ID_CHARS;
    let name = clean(query.name.as_deref().unwrap_or_default(), MAX_NAME_CHARS);
    let or = |name: String, fallback: &str| if name.is_empty() { clean(fallback, MAX_NAME_CHARS) } else { name };
    let identity = match (&user, query.player.filter(valid)) {
        (Some(user), _) => Some((format!("user:{}", user.id), or(name, &user.username))),
        // 訪客的代碼拿來連線就能冒充他，存進資料庫的是雜湊
        (None, Some(player)) => Some((format!("guest:{}", &token_hash(&player)[..16]), or(name, "訪客"))),
        (None, None) => None,
    };
    let who = match identity {
        _ if query.v != Some(PROTOCOL) => Err(OUTDATED),
        None => Err(("bad_request", "缺少 player，或 player 太長")),
        Some((key, name)) => Ok(Who {
            key,
            tab: query.tab.filter(valid).unwrap_or_default(),
            name,
            ip: client_key(&headers),
            user_id: user.as_ref().map(|u| u.id),
            admin: is_admin(user.as_ref()),
        }),
    };
    // 預設每條連線先配 128 KiB 的讀取緩衝；這裡收的都很小，人多的時候省下來
    ws.max_message_size(MAX_FRAME_BYTES)
        .read_buffer_size(4 * 1024)
        .write_buffer_size(4 * 1024)
        .on_upgrade(move |socket| session(socket, state, id, who))
}

async fn session(mut socket: WebSocket, state: AppState, id: String, who: Result<Who, Reject>) {
    let who = match who {
        Ok(who) => who,
        Err(reject) => return close_with(socket, reject).await,
    };
    let (tx, mut rx) = mpsc::channel(QUEUE);
    // tx 只留在桌子那邊：被移出去的時候佇列跟著關掉，這裡就知道要斷線
    let (live, pid, conn) = match state.jigsaw.enter(&state, &id, who, tx).await {
        Ok(joined) => joined,
        Err(reject) => return close_with(socket, reject).await,
    };

    let mut ping = tokio::time::interval_at(Instant::now() + PING_INTERVAL, PING_INTERVAL);
    let mut last_seen = Instant::now();
    let mut window = (Instant::now(), 0);
    let error = loop {
        tokio::select! {
            outgoing = rx.recv() => {
                let Some(message) = outgoing else { break None };
                match tokio::time::timeout(SEND_TIMEOUT, socket.send(message)).await {
                    Ok(Ok(())) => {}
                    _ => break None,
                }
            }
            incoming = socket.recv() => {
                let Some(Ok(message)) = incoming else { break None };
                let now = Instant::now();
                last_seen = now;
                if now.duration_since(window.0) >= Duration::from_secs(1) {
                    window = (now, 0);
                }
                window.1 += 1;
                if window.1 > MAX_MSGS_PER_SEC {
                    break Some(("rate_limited", "訊息送得太快了"));
                }
                match message {
                    Message::Binary(data) => {
                        let at = <[u8; 4]>::try_from(data.as_ref())
                            .ok()
                            .map(|[a, b, c, d]| (u16::from_le_bytes([a, b]), u16::from_le_bytes([c, d])));
                        live.table.lock().unwrap().point(pid, conn, at, now);
                    }
                    Message::Text(text) => {
                        if let Ok(message) = serde_json::from_str::<ClientMessage>(&text) {
                            live.table.lock().unwrap().handle(pid, conn, message, now);
                        }
                    }
                    _ => {}
                }
            }
            _ = ping.tick() => {
                match tokio::time::timeout(SEND_TIMEOUT, socket.send(Message::Ping(Default::default()))).await {
                    Ok(Ok(())) => {}
                    _ => break None,
                }
            }
            _ = tokio::time::sleep_until(last_seen + IDLE_TIMEOUT) => break None,
        }
    };
    live.table.lock().unwrap().leave(pid, conn, Instant::now());
    match error {
        Some(reject) => close_with(socket, reject).await,
        None => {
            let _ = tokio::time::timeout(SEND_TIMEOUT, socket.send(Message::Close(None))).await;
        }
    }
}

async fn close_with(mut socket: WebSocket, reject: Reject) {
    if socket.send(error_message(reject)).await.is_err() || socket.send(Message::Close(None)).await.is_err() {
        return;
    }
    // 等用戶端回應關閉，避免還沒讀完就被斷線而漏掉錯誤訊息
    let _ =
        tokio::time::timeout(Duration::from_secs(2), async { while let Some(Ok(_)) = socket.recv().await {} }).await;
}

#[cfg(test)]
mod tests {
    use super::*;

    const KEY: &str = "secret";

    /// 3 欄 2 列的桌子
    fn table() -> Table {
        let info = Info {
            id: "abcdefghij".into(),
            title: "測試".into(),
            cols: 3,
            rows: 2,
            shape: "star".into(),
            seed: 7,
            width: 600,
            height: 400,
            created_at: "2026-12-30T00:00:00Z".into(),
            owner_user: Some(1),
            owner_key: token_hash(KEY),
        };
        Table::new(info, Board::scatter(3, 2, &mut Rng::new()), Instant::now())
    }

    struct Peer {
        rx: mpsc::Receiver<Message>,
        pid: u16,
        conn: u64,
    }

    impl Peer {
        fn drain(&mut self) -> Vec<Message> {
            std::iter::from_fn(|| self.rx.try_recv().ok()).collect()
        }

        /// 收到的 JSON
        fn read(&mut self) -> Vec<Value> {
            self.drain()
                .into_iter()
                .filter_map(|m| match m {
                    Message::Text(text) => serde_json::from_str(&text).ok(),
                    _ => None,
                })
                .collect()
        }

        /// 把還沒送的事件送出去，收下自己的那份
        fn events(&mut self, table: &mut Table) -> Vec<Value> {
            table.tick(Instant::now());
            self.read()
                .into_iter()
                .filter(|m| m["type"] == "ev")
                .flat_map(|m| m["e"].as_array().unwrap().clone())
                .collect()
        }

        fn send(&self, table: &mut Table, message: Value) {
            table.handle(self.pid, self.conn, serde_json::from_value(message).unwrap(), Instant::now());
        }
    }

    fn who(key: &str, tab: &str) -> Who {
        Who {
            key: format!("guest:{key}"),
            tab: tab.into(),
            name: key.into(),
            ip: "local".into(),
            user_id: None,
            admin: false,
        }
    }

    fn sit(table: &mut Table, who: Who, conn: u64) -> Peer {
        let (tx, rx) = mpsc::channel(QUEUE);
        let pid = table.join(who, tx, conn, Instant::now()).unwrap();
        Peer { rx, pid, conn }
    }

    /// 把第 p 片放到底板上正確的位置
    fn place(table: &mut Table, peer: &Peer, p: u32) {
        peer.send(table, json!({ "type": "grab", "p": [p], "x": 0, "y": 0 }));
        peer.send(table, json!({ "type": "drop", "x": 10, "y": -10 }));
    }

    #[test]
    fn newcomers_get_the_whole_table() {
        let mut table = table();
        let mut a = sit(&mut table, who("a", "1"), 1);
        let first = a.read();
        assert_eq!((&first[0]["type"], &first[0]["owner"]), (&json!("welcome"), &json!(false)));
        assert_eq!(first[1]["type"], "state");
        assert_eq!(first[1]["groups"].as_array().unwrap().len(), 6);
        assert_eq!((&first[1]["people"][0][1], &first[1]["shape"]), (&json!("a"), &json!("star")));

        a.send(&mut table, json!({ "type": "grab", "p": [4], "x": 100, "y": 200 }));
        let mut b = sit(&mut table, who("b", "2"), 2);
        b.send(&mut table, json!({ "type": "name", "name": "bob" }));
        let kinds = |events: Vec<Value>| events.into_iter().map(|e| e["e"].clone()).collect::<Vec<_>>();
        assert_eq!(kinds(a.events(&mut table)), ["grab", "join", "name"]);
        // b 看到的桌面包含 a 手上的那片，所以只會再收到進來之後的事
        let seen = b.read();
        let state = &seen[1];
        assert_eq!((&seen[2]["type"], &seen[3]["type"]), (&json!("chat"), &json!("ev")));
        assert_eq!(kinds(seen[3]["e"].as_array().unwrap().clone()), ["name"]);
        assert_eq!((&state["held"][0][0], &state["held"][0][3]), (&json!(a.pid), &json!(4)));
        assert_ne!(state["people"][0][2], state["people"][1][2], "顏色不一樣");
    }

    #[test]
    fn only_one_hand_on_a_piece() {
        let mut table = table();
        let mut a = sit(&mut table, who("a", "1"), 1);
        let mut b = sit(&mut table, who("b", "2"), 2);
        a.read();
        b.read();
        a.send(&mut table, json!({ "type": "grab", "p": [0], "x": 0, "y": 0 }));
        b.send(&mut table, json!({ "type": "grab", "p": [0], "x": 0, "y": 0 }));
        assert_eq!(b.read(), [json!({ "type": "deny", "p": 0 })]);
        // 沒拿到的人放下，不會動到別人手上的
        b.send(&mut table, json!({ "type": "drop", "x": 0, "y": 0 }));
        a.send(&mut table, json!({ "type": "drop", "x": 0, "y": 0 }));
        let drops: Vec<Value> = b.events(&mut table).into_iter().filter(|e| e["e"] == "drop").collect();
        assert_eq!(drops.len(), 1);
        assert_eq!((&drops[0]["id"], &drops[0]["s"]), (&json!(a.pid), &json!(1)));
        assert_eq!(drops[0]["hits"], json!([{ "p": 0, "x": 0, "y": 0, "j": [], "n": 1, "lock": true }]));
    }

    #[test]
    fn a_handful_goes_up_and_down_together() {
        let mut table = table();
        let mut a = sit(&mut table, who("a", "1"), 1);
        let b = sit(&mut table, who("b", "2"), 2);
        let at = |t: &Table, p: u32| t.board.at(t.board.group_of(p).unwrap());
        a.read();
        b.send(&mut table, json!({ "type": "grab", "p": [1], "x": 0, "y": 0 }));
        // 1 在 b 手上、9 不存在、2 說了兩次：只拿得到 0 和 2
        a.send(&mut table, json!({ "type": "grab", "p": [0, 1, 2, 9, 2], "x": 0, "y": 0 }));
        assert_eq!(table.held.len(), 3);
        let (from, other) = (at(&table, 0), at(&table, 2));
        let grab = a.events(&mut table).pop().unwrap();
        let near = |v: &Value, want: i32| (v.as_i64().unwrap() - i64::from(want)).abs() <= 2;
        assert_eq!((&grab["e"], &grab["p"]), (&json!("grab"), &json!([0, 2])));
        assert!(near(&grab["x"], -from.0) && near(&grab["y"], -from.1), "{grab} {from:?}");
        // 這時候進來的人看得到整手
        let late = sit(&mut table, who("c", "3"), 3).read();
        let held = late[1]["held"].as_array().unwrap();
        assert!(held.iter().any(|h| h[0] == a.pid && h.as_array().unwrap()[3..] == [json!(0), json!(2)]), "{held:?}");

        // 往桌子裡面搬一點，兩組移動的一樣多
        let by = (from.0.signum() * -40, from.1.signum() * -30);
        a.send(&mut table, json!({ "type": "drop", "x": from.0 + by.0, "y": from.1 + by.1 }));
        let drop = a.events(&mut table).pop().unwrap();
        assert_eq!((&drop["p"], &drop["k"]), (&json!(0), &json!(2)));
        if drop["hits"] == json!([]) {
            let to = (at(&table, 0), at(&table, 2));
            assert_eq!((to.0.0 - from.0, to.0.1 - from.1), (to.1.0 - other.0, to.1.1 - other.1));
            assert_eq!((&drop["x"], &drop["y"]), (&json!(to.0.0), &json!(to.0.1)));
        }
        assert_eq!(table.held.len(), 1, "只剩 b 手上的");

        // 第一片在別人手上：整手都不拿
        a.send(&mut table, json!({ "type": "grab", "p": [1, 0, 2], "x": 0, "y": 0 }));
        assert_eq!(a.read(), [json!({ "type": "deny", "p": 1 })]);
        assert_eq!(table.held.len(), 1);

        // 拿著一手就離開：全部放下
        a.send(&mut table, json!({ "type": "grab", "p": [3, 4, 5], "x": 0, "y": 0 }));
        assert_eq!(table.held.len(), 4);
        table.leave(a.pid, a.conn, Instant::now());
        b.send(&mut table, json!({ "type": "drop", "x": 9000, "y": 9000 }));
        assert!(table.held.is_empty());
    }

    /// 拿了什麼要告訴每個人：正常玩用不完，一直拿起整桌再放下的會被擋掉，而且不影響只拿一片的
    #[test]
    fn hauling_everything_over_and_over_runs_out() {
        let mut table = table();
        let mut a = sit(&mut table, who("a", "1"), 1);
        a.read();
        let all: Vec<u32> = (0..6).chain(6..2000).collect();
        let now = Instant::now();
        let mut haul = |table: &mut Table, p: &[u32], now: Instant| {
            let grab = serde_json::from_value(json!({ "type": "grab", "p": p, "x": 0, "y": 0 })).unwrap();
            table.handle(a.pid, a.conn, grab, now);
            let ok = !table.held.is_empty();
            let drop = serde_json::from_value(json!({ "type": "drop", "x": 9000, "y": 9000 })).unwrap();
            table.handle(a.pid, a.conn, drop, now);
            a.read();
            ok
        };
        assert_eq!([0; 5].map(|_| haul(&mut table, &all, now)), [true, true, true, false, false]);
        assert!(haul(&mut table, &[3], now), "一片一片拿的不受影響");
        assert!(haul(&mut table, &all, now + Duration::from_secs(2)));
        // 2000 片全選的訊息也要送得過來
        let longest = json!({ "type": "grab", "p": (0..2000).collect::<Vec<_>>(), "x": -100_000, "y": -100_000 });
        assert!(longest.to_string().len() < MAX_FRAME_BYTES);
    }

    #[test]
    fn leaving_puts_the_piece_down_where_the_pointer_was() {
        let mut table = table();
        let a = sit(&mut table, who("a", "1"), 1);
        let mut b = sit(&mut table, who("b", "2"), 2);
        let from = table.board.at(table.board.group_of(5).unwrap());
        a.send(&mut table, json!({ "type": "grab", "p": [5], "x": from.0, "y": from.1 }));
        let to = pack(table.board.table(), (from.0 + 700, from.1));
        table.point(a.pid, a.conn, Some(to), Instant::now());
        table.leave(a.pid, a.conn, Instant::now());
        let events = b.events(&mut table);
        let kinds: Vec<&Value> = events.iter().map(|e| &e["e"]).collect();
        assert!(kinds.ends_with(&[&json!("drop"), &json!("leave")]), "{events:?}");
        assert!(table.held.is_empty());
        let now = table.board.group_of(5).map(|g| table.board.at(g));
        // 桌邊會擋住，不一定走滿 700
        assert!(now.is_none_or(|n| (n.0 - from.0 - 700).abs() < 5 || n.0 != from.0), "{from:?} → {now:?}");
    }

    #[test]
    fn reconnecting_replaces_the_ghost_but_other_tabs_stay() {
        let mut table = table();
        let ghost = sit(&mut table, who("a", "1"), 1);
        let other = sit(&mut table, who("a", "2"), 2);
        let back = sit(&mut table, who("a", "1"), 3);
        assert_eq!(table.people.keys().copied().collect::<Vec<_>>(), [other.pid, back.pid]);
        // 舊連線晚一步才發現斷了，不能把別人移走
        table.leave(back.pid, ghost.conn, Instant::now());
        table.leave(ghost.pid, ghost.conn, Instant::now());
        assert_eq!(table.people.len(), 2);
    }

    #[test]
    fn finishing_counts_everyones_pieces_and_starts_over() {
        let mut table = table();
        let mut a = sit(&mut table, who("a", "1"), 1);
        let b = sit(&mut table, who("b", "2"), 2);
        // 還沒拼完，不是上傳的人不能重來；有鑰匙就可以
        a.read();
        a.send(&mut table, json!({ "type": "again" }));
        assert_eq!(a.read()[0]["type"], "notice");
        for p in 0..4 {
            place(&mut table, &a, p);
        }
        for p in 4..6 {
            place(&mut table, &b, p);
        }
        let done = a.events(&mut table).pop().unwrap();
        assert_eq!(done["e"], "done");
        assert_eq!(done["done"]["by"], json!([["a", 4], ["b", 2]]));
        assert_eq!(done["done"]["people"], 2);
        assert!(table.finished_at.is_some());

        b.send(&mut table, json!({ "type": "again" }));
        let state = a.read().pop().unwrap();
        assert_eq!((&state["type"], &state["joined"], &state["done"]), (&json!("state"), &json!(0), &Value::Null));
        assert_eq!(a.events(&mut table), [json!({ "e": "again", "id": b.pid })]);
        assert_eq!(table.snaps("guest:a"), 0);

        place(&mut table, &a, 0);
        b.send(&mut table, json!({ "type": "again", "key": "wrong" }));
        assert_eq!(table.board.joined(), 1);
        b.send(&mut table, json!({ "type": "again", "key": KEY }));
        assert_eq!(table.board.joined(), 0);
    }

    /// 收到的聊天：`(是不是全部, 每一句的內容)`
    fn chats(messages: Vec<Value>) -> Vec<(bool, Vec<String>)> {
        let lines =
            |m: &Value| m["lines"].as_array().unwrap().iter().map(|l| l["text"].as_str().unwrap().to_owned()).collect();
        messages.iter().filter(|m| m["type"] == "chat").map(|m| (m["all"] == true, lines(m))).collect()
    }

    #[test]
    fn everyone_hears_each_line_once() {
        let mut table = table();
        let mut a = sit(&mut table, who("a", "1"), 1);
        let mut b = sit(&mut table, who("b", "2"), 2);
        assert_eq!(chats(a.read()), [(true, vec![])]);
        b.read();
        a.send(&mut table, json!({ "type": "say", "text": "  邊邊\n先拼  " }));
        // 還沒整批送出去就有人進來、有人重拿桌面：都不會漏，也不會聽到兩次
        let mut c = sit(&mut table, who("c", "3"), 3);
        b.send(&mut table, json!({ "type": "sync" }));
        b.send(&mut table, json!({ "type": "say", "text": "好" }));
        table.tick(Instant::now());
        table.tick(Instant::now());
        let line = |text: &str| (false, vec![text.to_owned()]);
        assert_eq!(chats(a.read()), [line("邊邊 先拼"), line("好")]);
        assert_eq!(chats(b.read()), [line("邊邊 先拼"), line("好")]);
        assert_eq!(chats(c.read()), [(true, vec!["邊邊 先拼".into()]), line("好")]);

        let last = table.chat.back().unwrap();
        assert_eq!((last.id, last.name.as_str(), last.color), (b.pid, "b", table.people[&b.pid].color));
        // 改名字之後，說過的話還是當時的名字
        b.send(&mut table, json!({ "type": "name", "name": "bob" }));
        assert_eq!(table.chat.back().unwrap().name, "b");
    }

    #[test]
    fn chat_has_a_pace_and_a_length() {
        let mut table = table();
        let mut a = sit(&mut table, who("a", "1"), 1);
        a.read();
        let mut now = Instant::now();
        let say = |table: &mut Table, text: &str, now: Instant| {
            let message = serde_json::from_value(json!({ "type": "say", "text": text })).unwrap();
            table.handle(a.pid, a.conn, message, now);
        };
        say(&mut table, " \t ", now);
        for i in 0..CHAT_BURST + 3 {
            say(&mut table, &i.to_string(), now);
        }
        assert_eq!(table.chat.len(), CHAT_BURST as usize, "空白不算，太快的也不算");
        now += CHAT_EVERY;
        say(&mut table, &"長".repeat(MAX_CHAT_CHARS + 50), now);
        say(&mut table, "還是太快", now);
        assert_eq!(table.chat.len(), CHAT_BURST as usize + 1);
        assert_eq!(table.chat.back().unwrap().text.chars().count(), MAX_CHAT_CHARS);
        for i in 0..CHAT_LINES + 20 {
            now += CHAT_EVERY;
            say(&mut table, &format!("第 {i} 句"), now);
        }
        assert_eq!(table.chat.len(), CHAT_LINES);
        assert_eq!(table.chat.back().unwrap().text, format!("第 {} 句", CHAT_LINES + 19));
        // 一次說了比留著的還多，也只送得出留著的
        assert_eq!(table.unsent, CHAT_LINES);
        table.tick(now);
        let got = a.read();
        assert_eq!(got.iter().filter(|m| m["type"] == "notice").count(), 4);
        assert_eq!(chats(got)[0].1.len(), CHAT_LINES);
    }

    #[test]
    fn only_the_owner_clears_the_chat() {
        let mut table = table();
        let mut a = sit(&mut table, who("a", "1"), 1);
        a.send(&mut table, json!({ "type": "say", "text": "亂講話" }));
        a.send(&mut table, json!({ "type": "wipe" }));
        a.send(&mut table, json!({ "type": "wipe", "key": "wrong" }));
        assert_eq!(table.chat.len(), 1);
        a.send(&mut table, json!({ "type": "wipe", "key": KEY }));
        assert!(table.chat.is_empty());
        table.tick(Instant::now());
        // 還沒送出去的那句也不會再冒出來
        assert_eq!(chats(a.read()), [(true, vec![]), (true, vec![])]);
        let owner = sit(&mut table, Who { user_id: Some(1), ..who("me", "2") }, 2);
        a.send(&mut table, json!({ "type": "say", "text": "又來" }));
        owner.send(&mut table, json!({ "type": "wipe" }));
        assert!(table.chat.is_empty());
    }

    #[test]
    fn pings_go_to_everyone_but_not_too_many() {
        let mut table = table();
        let people: Vec<Peer> = (0..4).map(|i| sit(&mut table, who(&i.to_string(), "1"), i)).collect();
        let mut watcher = sit(&mut table, who("w", "1"), 9);
        watcher.events(&mut table);
        let edits = table.edits;
        people[0].send(&mut table, json!({ "type": "ping", "x": 1000, "y": 65534 }));
        people[0].send(&mut table, json!({ "type": "ping", "x": HIDDEN, "y": 5 }));
        assert_eq!(watcher.events(&mut table), [json!({ "e": "ping", "id": people[0].pid, "x": 1000, "y": 65534 })]);
        assert_eq!(table.edits, edits, "點「？」不用存檔");
        for _ in 0..20 {
            people[1].send(&mut table, json!({ "type": "ping", "x": 1, "y": 1 }));
        }
        assert_eq!(watcher.events(&mut table).len(), PING_BURST as usize, "一個人有額度");
        for peer in &people {
            for _ in 0..4 {
                peer.send(&mut table, json!({ "type": "ping", "x": 1, "y": 1 }));
            }
        }
        assert_eq!(watcher.events(&mut table).len(), MAX_PINGS as usize, "整桌一次也有上限");
        assert!(serde_json::from_value::<ClientMessage>(json!({ "type": "ping", "x": -1, "y": 70000 })).is_err());
    }

    #[test]
    fn pointers_go_out_in_one_frame() {
        let mut table = table();
        let mut a = sit(&mut table, who("a", "1"), 1);
        table.point(a.pid, a.conn, Some((5, 6)), Instant::now());
        assert_eq!(table.flush_pointers(Instant::now()), 0, "只有自己就不用送");
        let mut b = sit(&mut table, who("b", "2"), 2);
        table.tick(Instant::now());
        a.drain();
        b.drain();
        table.point(a.pid, a.conn, Some((1000, 2000)), Instant::now());
        table.point(b.pid, b.conn, None, Instant::now());
        table.tick(Instant::now());
        let mut expected = Vec::new();
        for v in [a.pid, 1000, 2000] {
            expected.extend(v.to_le_bytes());
        }
        // b 本來就不在桌面上，沒有變就不送
        assert_eq!(a.drain(), [Message::Binary(expected.clone().into())]);
        assert_eq!(b.drain(), [Message::Binary(expected.into())]);
    }

    #[test]
    fn a_finger_shows_up_as_soon_as_it_grabs() {
        let mut table = table();
        let a = sit(&mut table, who("a", "1"), 1);
        let mut b = sit(&mut table, who("b", "2"), 2);
        table.tick(Instant::now());
        b.drain();
        a.send(&mut table, json!({ "type": "grab", "p": [1, 2], "x": 500, "y": 500 }));
        // 手指還沒動：送來的位置跟按下去的地方一樣
        let at = table.people[&a.pid].pointer;
        table.point(a.pid, a.conn, Some(at), Instant::now());
        table.tick(Instant::now());
        let expected: Vec<u8> = [a.pid, at.0, at.1].iter().flat_map(|v| v.to_le_bytes()).collect();
        assert!(b.drain().contains(&Message::Binary(expected.into())));
    }

    #[test]
    fn idle_hands_let_go() {
        let mut table = table();
        let a = sit(&mut table, who("a", "1"), 1);
        a.send(&mut table, json!({ "type": "grab", "p": [1, 2], "x": 0, "y": 0 }));
        table.tick(Instant::now());
        assert_eq!(table.held.len(), 2);
        table.tick(Instant::now() + HOLD_IDLE);
        assert!(table.held.is_empty());
    }

    #[test]
    fn slow_clients_are_dropped_and_the_rest_carry_on() {
        let mut table = table();
        let slow = sit(&mut table, who("a", "1"), 1);
        let mut b = sit(&mut table, who("b", "2"), 2);
        for i in 0..QUEUE {
            b.send(&mut table, json!({ "type": "name", "name": format!("b{i}") }));
            b.events(&mut table);
        }
        assert!(!table.people.contains_key(&slow.pid), "佇列塞滿的人要被移出去");
        assert!(table.people.contains_key(&b.pid));
    }

    #[test]
    fn traffic_stays_bounded_however_many_people_come() {
        assert_eq!(tick_after(1, 0), TICK);
        assert_eq!(tick_after(20, 20), TICK);
        for people in [50, 100, 300, 1000] {
            let pointers = people.min(MAX_POINTERS);
            let per_sec = (people * pointers * 6) as f64 / tick_after(people, pointers).as_secs_f64();
            assert!(per_sec <= BYTES_PER_SEC * 1.6, "{people} 人：每秒 {per_sec} bytes");
        }
    }

    #[test]
    fn packed_positions_survive_the_trip() {
        let area = [-40_000, -20_000, 95_000, 60_000];
        for at in [(-40_000, -20_000), (0, 0), (12_345, 54_321), (97_999, 62_999)] {
            let back = unpack(area, pack(area, at));
            assert!((back.0 - at.0).abs() <= 2 && (back.1 - at.1).abs() <= 2, "{at:?} → {back:?}");
        }
        assert_eq!(pack(area, (i32::MAX, i32::MIN)), (65534, 0), "超出範圍的留在邊上，不會變成「離開桌面」");
    }

    #[test]
    fn reads_image_sizes_from_the_header() {
        // JPEG：先一段 APP0，再 SOF0（高 0x0190、寬 0x0258）
        let jpeg = b"\xff\xd8\xff\xe0\x00\x04ab\xff\xc0\x00\x11\x08\x01\x90\x02\x58\x03";
        assert_eq!(image_info(jpeg), Some(("image/jpeg", 600, 400)));
        assert_eq!(image_info(b"\xff\xd8\xff\xda\x00\x04"), None);
        assert_eq!(image_info(b"\xff\xd8\xff"), None, "檔案斷在中間");
        let webp = |chunk: &[u8]| [b"RIFF\0\0\0\0WEBP", chunk].concat();
        assert_eq!(
            image_info(&webp(b"VP8 \0\0\0\0\0\0\0\x9d\x01\x2a\x58\x02\x90\x01")),
            Some(("image/webp", 600, 400))
        );
        // VP8L：14 bits 的寬減一、14 bits 的高減一
        let bits = (599u32 | 399 << 14).to_le_bytes();
        assert_eq!(image_info(&webp(&[b"VP8L\0\0\0\0\x2f", &bits[..]].concat())), Some(("image/webp", 600, 400)));
        let vp8x = b"VP8X\0\0\0\0\0\0\0\0\x57\x02\0\x8f\x01\0";
        assert_eq!(image_info(&webp(vp8x)), Some(("image/webp", 600, 400)));
        assert_eq!(image_info(b"\x89PNG\r\n\x1a\n"), None);
        assert_eq!(image_info(b"<svg onload=alert(1)>"), None);
        assert_eq!(image_info(b""), None);
    }
}
