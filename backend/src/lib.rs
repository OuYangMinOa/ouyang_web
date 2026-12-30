pub mod access_log;
pub mod admin;
pub mod ai;
pub mod ai_builtin;
pub mod ai_calendar;
pub mod ai_chat;
pub mod ai_tools;
pub mod ai_usage;
pub mod ai_web;
pub mod antique;
pub mod arena;
pub mod auth;
pub mod bigtwo;
pub mod buffet;
pub mod calendar;
pub mod chat;
pub mod chat_rooms;
pub mod chinesecheckers;
pub mod contact;
pub mod cowcannon;
pub mod crawlers;
pub mod dinner;
pub mod draw;
pub mod draw_words;
pub mod feedback;
pub mod funcsay;
pub mod game_monitor;
pub mod game_settings;
pub mod games;
pub mod haunted;
pub mod honeypot;
pub mod invoice;
pub mod jigsaw;
pub mod jigsaw_board;
pub mod justone;
pub mod liarsdice;
pub mod lobby;
pub mod lunar;
pub mod mahjong;
pub mod mcp;
pub mod mcp_server;
pub mod mecha;
pub mod michelin;
pub mod michelin_availability;
pub mod minesrace;
pub mod minigolf;
pub mod monitor;
pub mod music;
pub mod nav_pins;
pub mod party;
#[cfg(test)]
mod party_fuzz;
pub mod penguins;
pub mod poker;
pub mod prerender;
pub mod puyo;
pub mod puyo_scores;
pub mod racing;
pub mod raid;
pub mod registration;
pub mod short_links;
pub mod site_catalog;
pub mod telepathy;
pub mod telephone;
pub mod tenseconds;
pub mod tetris;
pub mod tetris_scores;
pub mod threads;
pub mod towerdefense;
pub mod towerdefense_bot;
pub mod towerdefense_field;
pub mod towerdefense_spec;
pub mod trails;
pub mod undercover;
pub mod uno;
pub mod visits;
pub mod waterballs;
pub mod weather;
pub mod webpush;
pub mod werewolf;
pub mod youtube;

use std::{
    io::{Read, Write},
    net::{SocketAddr, TcpStream},
    path::{Path, PathBuf},
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    },
    time::Duration,
};

use axum::{
    Json, Router,
    extract::{DefaultBodyLimit, Path as UrlPath, Request, State},
    http::{HeaderMap, HeaderValue, StatusCode, header},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::{delete, get, patch, post, put},
};
use serde::{Deserialize, Serialize};
use serde_json::json;
use sqlx::SqlitePool;
use tower_http::{services::ServeDir, trace::TraceLayer};

const MAX_MESSAGE_LEN: usize = 500;

#[derive(Clone)]
pub struct AppState {
    pub pool: SqlitePool,
    pub app_env: String,
    /// 建置時的 git commit，用來確認目前是哪一版在接流量
    pub commit: String,
    /// 收到 SIGTERM 後設為 true：health 回 503 讓 Traefik 移除這個容器，其他請求照常處理
    pub draining: Arc<AtomicBool>,
    /// 有 HTTPS 之後要設成 true，session cookie 才只會經由 HTTPS 傳送
    pub cookie_secure: bool,
    pub login_limiter: Arc<auth::LoginLimiter>,
    /// 小遊戲線上對戰中有人連線的房間（房間本身存在資料庫）
    pub rooms: Arc<games::Rooms>,
    /// 俄羅斯方塊大逃殺的房間（只在記憶體裡）
    pub tetris: Arc<arena::Arenas<tetris::Tetris>>,
    pub puyo: Arc<arena::Arenas<puyo::Puyo>>,
    /// 派對遊戲的房間（只在記憶體裡，見 party.rs）
    pub undercover: Arc<party::Parties<undercover::Undercover>>,
    pub bigtwo: Arc<party::Parties<bigtwo::BigTwo>>,
    pub minesrace: Arc<party::Parties<minesrace::MinesRace>>,
    pub racing: Arc<party::Parties<racing::Racing>>,
    pub mecha: Arc<party::Parties<mecha::Mecha>>,
    pub raid: Arc<party::Parties<raid::Raid>>,
    pub draw: Arc<party::Parties<draw::Draw>>,
    pub antique: Arc<party::Parties<antique::Antique>>,
    pub uno: Arc<party::Parties<uno::Uno>>,
    pub justone: Arc<party::Parties<justone::JustOne>>,
    pub contact: Arc<party::Parties<contact::Contact>>,
    pub liarsdice: Arc<party::Parties<liarsdice::LiarsDice>>,
    pub telephone: Arc<party::Parties<telephone::Telephone>>,
    pub poker: Arc<party::Parties<poker::Poker>>,
    pub werewolf: Arc<party::Parties<werewolf::Werewolf>>,
    pub chinesecheckers: Arc<party::Parties<chinesecheckers::ChineseCheckers>>,
    pub towerdefense: Arc<party::Parties<towerdefense::TowerDefense>>,
    pub buffet: Arc<party::Parties<buffet::Buffet>>,
    pub haunted: Arc<party::Parties<haunted::Haunted>>,
    pub telepathy: Arc<party::Parties<telepathy::Telepathy>>,
    pub tenseconds: Arc<party::Parties<tenseconds::TenSeconds>>,
    pub penguins: Arc<party::Parties<penguins::Penguins>>,
    pub cowcannon: Arc<party::Parties<cowcannon::CowCannon>>,
    pub minigolf: Arc<party::Parties<minigolf::MiniGolf>>,
    pub trails: Arc<party::Parties<trails::Trails>>,
    pub waterballs: Arc<party::Parties<waterballs::WaterBalls>>,
    pub mahjong: Arc<party::Parties<mahjong::Mahjong>>,
    /// 吃哪家：一群人投票決定吃哪一家米其林（見 dinner.rs）
    pub dinner: Arc<party::Parties<dinner::Dinner>>,
    /// 遊戲室：同一群人換著玩不同遊戲（只在記憶體裡，見 lobby.rs）
    pub lobbies: Arc<lobby::Lobbies>,
    /// 多人拼圖中有人在的（拼圖本身存在資料庫，見 jigsaw.rs）
    pub jigsaw: Arc<jigsaw::Tables>,
    /// 俄羅斯方塊單人模式進行中的局（上傳排行榜前檢查中間態用）
    pub tetris_runs: Arc<tetris_scores::Runs>,
    /// 魔法氣泡單人模式進行中的局
    pub puyo_runs: Arc<puyo_scores::Runs>,
    /// 音樂資料夾（唯讀），見 music.rs
    pub music_dir: PathBuf,
    /// 天氣與環境：外部資料的快取，以及地震速報的即時連線
    pub weather: Arc<weather::Weather>,
    /// 統一發票中獎號碼的快取（見 invoice.rs）
    pub invoice: Arc<invoice::Invoice>,
    pub visit_limiter: Arc<visits::VisitLimiter>,
    /// 假的 `.env`：產生假密碼的金鑰、每個 IP 最多記幾筆（見 honeypot.rs）
    pub honeypot: Arc<honeypot::Honeypot>,
    /// 全站的 IP 訪問紀錄，背景整批寫進資料庫（見 access_log.rs）
    pub access_log: Arc<access_log::AccessLog>,
    /// 主機監控：背景取樣的 CPU、記憶體、磁碟和各服務的用量（見 monitor.rs）
    pub monitor: Arc<monitor::Monitor>,
    /// Threads 影片下載的 HTTP client 和每個 IP 的查詢間隔（見 threads.rs）
    pub threads: Arc<threads::Threads>,
    /// YouTube 影片下載：交給 yt-relay，記著哪個代碼對到哪個工作（見 youtube.rs）
    pub youtube: Arc<youtube::YouTube>,
    /// 短網址每個 IP 最多記幾次點擊（見 short_links.rs）
    pub short_link_limiter: Arc<visits::VisitLimiter>,
    /// 每一組 AI 設定的連線狀態，背景定時檢查（設定存在資料庫，見 ai.rs）
    pub ai: Arc<ai::Ai>,
    /// 正在跑的 AI 請求（每人一個、全站有上限，見 ai_usage.rs）
    pub ai_running: Arc<ai_usage::Running>,
    /// MCP 伺服器的連線（session），見 mcp.rs
    pub mcp: Arc<mcp::Mcp>,
    /// 本站的 MCP 伺服器（/mcp）每把金鑰呼叫工具的次數，見 mcp_server.rs
    pub mcp_server: Arc<mcp_server::McpServer>,
    /// 前端 build 時產生的本站功能清單（frontend/scripts/site-catalog.mjs），AI 助手的 site_search 查這份
    pub site_catalog: PathBuf,
    /// AI 助手的網路搜尋（SearXNG）和讀網頁，見 ai_web.rs
    pub web: Arc<ai_web::Web>,
    /// 聊天室裡有人連線中的視窗（訊息存在資料庫，見 chat.rs）
    pub chat: Arc<chat::Chat>,
    /// Web Push：VAPID 金鑰和送推播用的 HTTP client（見 webpush.rs）
    pub push: Arc<webpush::WebPush>,
    /// 幹話語錄：主機上語錄服務的網址和清單快取（見 funcsay.rs）
    pub funcsay: Arc<funcsay::FuncSay>,
    /// 米其林空位的上傳金鑰（MICHELIN_UPLOAD_KEY）；沒設定就不收上傳（見 michelin_availability.rs）
    pub michelin_upload_key: Option<String>,
}

impl AppState {
    pub fn new(pool: SqlitePool, app_env: impl Into<String>, commit: impl Into<String>) -> Self {
        Self {
            pool,
            app_env: app_env.into(),
            commit: commit.into(),
            draining: Arc::default(),
            cookie_secure: false,
            login_limiter: Arc::default(),
            rooms: Arc::default(),
            tetris: Arc::default(),
            puyo: Arc::default(),
            undercover: Arc::default(),
            bigtwo: Arc::default(),
            minesrace: Arc::default(),
            racing: Arc::default(),
            mecha: Arc::default(),
            raid: Arc::default(),
            draw: Arc::default(),
            antique: Arc::default(),
            uno: Arc::default(),
            justone: Arc::default(),
            contact: Arc::default(),
            liarsdice: Arc::default(),
            telephone: Arc::default(),
            poker: Arc::default(),
            werewolf: Arc::default(),
            chinesecheckers: Arc::default(),
            towerdefense: Arc::default(),
            buffet: Arc::default(),
            haunted: Arc::default(),
            telepathy: Arc::default(),
            tenseconds: Arc::default(),
            penguins: Arc::default(),
            cowcannon: Arc::default(),
            minigolf: Arc::default(),
            trails: Arc::default(),
            waterballs: Arc::default(),
            mahjong: Arc::default(),
            dinner: Arc::default(),
            lobbies: Arc::default(),
            jigsaw: Arc::default(),
            tetris_runs: Arc::default(),
            puyo_runs: Arc::default(),
            music_dir: PathBuf::from("data/music"),
            weather: Arc::default(),
            invoice: Arc::default(),
            visit_limiter: Arc::default(),
            honeypot: Arc::default(),
            access_log: Arc::default(),
            monitor: Arc::default(),
            threads: Arc::default(),
            youtube: Arc::default(),
            short_link_limiter: Arc::default(),
            ai: Arc::default(),
            ai_running: Arc::default(),
            mcp: Arc::default(),
            mcp_server: Arc::default(),
            site_catalog: PathBuf::from("../frontend/dist/site-catalog.json"),
            web: Arc::default(),
            chat: Arc::default(),
            push: Arc::default(),
            funcsay: Arc::default(),
            michelin_upload_key: None,
        }
    }
}

/// `/api/*` 走 JSON API，其他路徑交給 React 的靜態檔（找不到就回 index.html 讓前端路由處理）。
pub fn router(state: AppState, static_dir: &Path) -> Router {
    let api = Router::new()
        .route("/health", get(health))
        .route("/messages", get(list_messages).post(create_message))
        .route("/auth/login", post(auth::login))
        .route("/auth/logout", post(auth::logout))
        .route("/auth/me", get(auth::me))
        .route("/auth/password", post(auth::change_password))
        .route("/auth/register", get(registration::status).post(registration::register))
        .route("/admin/users", get(admin::list_users).post(admin::create_user))
        .route("/admin/users/{id}", patch(admin::update_user))
        .route("/admin/roles", get(admin::list_roles))
        .route("/admin/registrations", get(registration::list))
        .route("/admin/registrations/open", put(registration::set_open))
        .route("/admin/registrations/{id}/approve", post(registration::approve))
        .route("/admin/registrations/{id}/reject", post(registration::reject))
        .route("/admin/access", get(access_log::report))
        .route("/admin/access/requests", get(access_log::requests))
        .route("/admin/honeypot", get(honeypot::report))
        .route("/admin/honeypot/hits", get(honeypot::hits))
        .route("/admin/honeypot/auto-block", put(honeypot::set_auto_block))
        .route("/admin/honeypot/blocks", post(honeypot::create_block))
        .route("/admin/honeypot/blocks/{ip}", delete(honeypot::unblock))
        .route("/admin/feedback", get(feedback::admin_list))
        .route("/admin/feedback/{id}", get(feedback::admin_get).delete(feedback::admin_delete))
        .route("/admin/feedback/{id}/messages", post(feedback::admin_reply))
        .route("/admin/feedback/{id}/status", put(feedback::admin_set_status))
        .route("/admin/games", get(game_monitor::report))
        .route("/admin/draw-words", get(draw_words::admin_list))
        .route("/admin/draw-words/status", put(draw_words::admin_review))
        .route("/admin/draw-words/{id}", patch(draw_words::admin_update).delete(draw_words::admin_delete))
        .route("/admin/system", get(monitor::status))
        .route("/admin/system/history", get(monitor::history))
        .route("/admin/system/targets", post(monitor::create_target))
        .route("/admin/system/targets/{id}", delete(monitor::delete_target))
        .route("/admin/ai", get(ai::admin_get))
        .route("/admin/ai/providers", post(ai::admin_create))
        .route("/admin/ai/providers/{id}", put(ai::admin_update).delete(ai::admin_delete))
        .route("/admin/ai/active", put(ai::admin_set_active))
        .route("/admin/ai/check", post(ai::admin_check))
        .route("/admin/ai/models", post(ai::admin_models))
        .route("/admin/ai/chat", post(ai::admin_chat))
        .route("/ai/status", get(ai::public_status))
        .route("/admin/ai/usage", get(ai_usage::admin_report))
        .route("/admin/ai/usage/defaults", put(ai_usage::admin_set_defaults))
        .route("/admin/ai/usage/users/{id}", put(ai_usage::admin_set_user))
        .route("/admin/ai/tools", get(ai_tools::admin_get))
        .route("/admin/ai/tools/{name}", put(ai_tools::admin_set_tool))
        .route("/admin/ai/mcp", post(mcp::admin_create))
        .route("/admin/ai/mcp/{id}", put(mcp::admin_update).delete(mcp::admin_delete))
        .route("/admin/ai/mcp/{id}/refresh", post(mcp::admin_refresh))
        .route("/ai/usage", get(ai_usage::mine))
        .route("/ai/tools", get(ai_tools::mine))
        .route("/ai/chats", get(ai_chat::list).post(ai_chat::create))
        .route("/ai/chats/{id}", get(ai_chat::get).patch(ai_chat::rename).delete(ai_chat::delete))
        .route("/ai/chats/{id}/messages", post(ai_chat::send))
        .route("/ai/chats/{id}/approve", post(ai_chat::approve))
        .route("/ai/calendar/parse", post(ai_calendar::parse))
        .route("/admin/visits/{page}", get(visits::list_sessions))
        .route("/admin/visits/{page}/{session}", get(visits::session_events))
        .route("/visits/{page}", post(visits::track))
        .route("/feedback", get(feedback::list_mine).post(feedback::create_thread))
        .route("/feedback/unread", get(feedback::unread))
        .route("/feedback/images", post(feedback::upload_image).layer(DefaultBodyLimit::max(feedback::MAX_IMAGE_BYTES)))
        .route("/feedback/images/{id}", get(feedback::image))
        .route("/feedback/{id}", get(feedback::get_mine))
        .route("/feedback/{id}/messages", post(feedback::reply_mine))
        .route("/calendar/events", get(calendar::list_events).post(calendar::create_event))
        .route("/calendar/events/{id}", put(calendar::update_event).delete(calendar::delete_event))
        .route("/games/rooms", post(games::create_room))
        .route("/games/rooms/{code}/ws", get(games::connect))
        .route("/games/tetris/rooms", post(arena::create_arena::<tetris::Tetris>))
        .route("/games/tetris/rooms/{code}/ws", get(arena::connect::<tetris::Tetris>))
        .route("/games/tetris/scores", get(tetris_scores::list_scores))
        .route("/games/tetris/runs", post(tetris_scores::start_run))
        .route("/games/tetris/runs/{id}/checkpoints", post(tetris_scores::checkpoint))
        .route("/games/tetris/runs/{id}/finish", post(tetris_scores::finish_run))
        .route("/games/tetris/settings", get(game_settings::get_tetris).put(game_settings::put_tetris))
        .route(
            "/games/tetris/handling",
            get(game_settings::get_tetris_handling).put(game_settings::put_tetris_handling),
        )
        .route("/games/puyo/rooms", post(arena::create_arena::<puyo::Puyo>))
        .route("/games/puyo/rooms/{code}/ws", get(arena::connect::<puyo::Puyo>))
        .route("/games/puyo/scores", get(puyo_scores::list_scores))
        .route("/games/puyo/runs", post(puyo_scores::start_run))
        .route("/games/puyo/runs/{id}/checkpoints", post(puyo_scores::checkpoint))
        .route("/games/puyo/runs/{id}/finish", post(puyo_scores::finish_run))
        .route("/games/puyo/settings", get(game_settings::get_puyo).put(game_settings::put_puyo))
        .route("/games/undercover/party", post(party::create::<undercover::Undercover>))
        .route("/games/undercover/party/{code}/ws", get(party::connect::<undercover::Undercover>))
        .route("/games/bigtwo/party", post(party::create::<bigtwo::BigTwo>))
        .route("/games/bigtwo/party/{code}/ws", get(party::connect::<bigtwo::BigTwo>))
        .route("/games/minesrace/party", post(party::create::<minesrace::MinesRace>))
        .route("/games/minesrace/party/{code}/ws", get(party::connect::<minesrace::MinesRace>))
        .route("/games/racing/party", post(party::create::<racing::Racing>))
        .route("/games/racing/party/{code}/ws", get(party::connect::<racing::Racing>))
        .route("/games/mecha/party", post(party::create::<mecha::Mecha>))
        .route("/games/mecha/party/{code}/ws", get(party::connect::<mecha::Mecha>))
        .route("/games/raid/party", post(party::create::<raid::Raid>))
        .route("/games/raid/party/{code}/ws", get(party::connect::<raid::Raid>))
        .route("/games/draw/party", post(party::create::<draw::Draw>))
        .route("/games/draw/party/{code}/ws", get(party::connect::<draw::Draw>))
        .route("/games/draw/categories", get(draw_words::categories_list))
        .route("/games/draw/words", get(draw_words::mine).post(draw_words::submit))
        .route("/games/draw/words/{id}", delete(draw_words::withdraw))
        .route("/games/antique/party", post(party::create::<antique::Antique>))
        .route("/games/antique/party/{code}/ws", get(party::connect::<antique::Antique>))
        .route("/games/uno/party", post(party::create::<uno::Uno>))
        .route("/games/uno/party/{code}/ws", get(party::connect::<uno::Uno>))
        .route("/games/justone/party", post(party::create::<justone::JustOne>))
        .route("/games/justone/party/{code}/ws", get(party::connect::<justone::JustOne>))
        .route("/games/contact/party", post(party::create::<contact::Contact>))
        .route("/games/contact/party/{code}/ws", get(party::connect::<contact::Contact>))
        .route("/games/liarsdice/party", post(party::create::<liarsdice::LiarsDice>))
        .route("/games/liarsdice/party/{code}/ws", get(party::connect::<liarsdice::LiarsDice>))
        .route("/games/telephone/party", post(party::create::<telephone::Telephone>))
        .route("/games/telephone/party/{code}/ws", get(party::connect::<telephone::Telephone>))
        .route("/games/poker/party", post(party::create::<poker::Poker>))
        .route("/games/poker/party/{code}/ws", get(party::connect::<poker::Poker>))
        .route("/games/werewolf/party", post(party::create::<werewolf::Werewolf>))
        .route("/games/werewolf/party/{code}/ws", get(party::connect::<werewolf::Werewolf>))
        .route("/games/chinesecheckers/party", post(party::create::<chinesecheckers::ChineseCheckers>))
        .route("/games/chinesecheckers/party/{code}/ws", get(party::connect::<chinesecheckers::ChineseCheckers>))
        .route("/games/towerdefense/spec", get(towerdefense_spec::spec))
        .route("/games/towerdefense/party", post(party::create::<towerdefense::TowerDefense>))
        .route("/games/towerdefense/party/{code}/ws", get(party::connect::<towerdefense::TowerDefense>))
        .route("/games/buffet/party", post(party::create::<buffet::Buffet>))
        .route("/games/buffet/party/{code}/ws", get(party::connect::<buffet::Buffet>))
        .route("/games/haunted/party", post(party::create::<haunted::Haunted>))
        .route("/games/haunted/party/{code}/ws", get(party::connect::<haunted::Haunted>))
        .route("/games/telepathy/party", post(party::create::<telepathy::Telepathy>))
        .route("/games/telepathy/party/{code}/ws", get(party::connect::<telepathy::Telepathy>))
        .route("/games/tenseconds/party", post(party::create::<tenseconds::TenSeconds>))
        .route("/games/tenseconds/party/{code}/ws", get(party::connect::<tenseconds::TenSeconds>))
        .route("/games/penguins/party", post(party::create::<penguins::Penguins>))
        .route("/games/penguins/party/{code}/ws", get(party::connect::<penguins::Penguins>))
        .route("/games/cowcannon/party", post(party::create::<cowcannon::CowCannon>))
        .route("/games/cowcannon/party/{code}/ws", get(party::connect::<cowcannon::CowCannon>))
        .route("/games/minigolf/party", post(party::create::<minigolf::MiniGolf>))
        .route("/games/minigolf/party/{code}/ws", get(party::connect::<minigolf::MiniGolf>))
        .route("/games/trails/party", post(party::create::<trails::Trails>))
        .route("/games/trails/party/{code}/ws", get(party::connect::<trails::Trails>))
        .route("/games/waterballs/party", post(party::create::<waterballs::WaterBalls>))
        .route("/games/waterballs/party/{code}/ws", get(party::connect::<waterballs::WaterBalls>))
        .route("/games/mahjong/party", post(party::create::<mahjong::Mahjong>))
        .route("/games/mahjong/party/{code}/ws", get(party::connect::<mahjong::Mahjong>))
        .route("/games/dinner/party", post(party::create::<dinner::Dinner>))
        .route("/games/dinner/party/{code}/ws", get(party::connect::<dinner::Dinner>))
        .route("/games/lobby", post(lobby::create))
        .route("/games/lobby/{code}/ws", get(lobby::connect))
        .route(
            "/games/jigsaw",
            get(jigsaw::list).post(jigsaw::create).layer(DefaultBodyLimit::max(jigsaw::MAX_IMAGE_BYTES)),
        )
        .route("/games/jigsaw/{id}", delete(jigsaw::remove))
        .route("/games/jigsaw/{id}/image", get(jigsaw::image))
        .route("/games/jigsaw/{id}/ws", get(jigsaw::connect))
        .route("/music", get(music::list_tracks))
        .route("/music/files/{name}", get(music::track_file))
        .route("/music/s/{alias}", get(music::shared_file))
        .route("/weather/forecast", get(weather::forecast::forecast))
        .route("/weather/typhoons", get(weather::typhoon::typhoons))
        .route("/weather/typhoon-names", get(weather::typhoon_names::names))
        .route("/weather/quakes", get(weather::quake::quakes))
        .route("/weather/quakes/ws", get(weather::quake::connect))
        .route("/invoice/winning", get(invoice::winning))
        .route("/threads/video", get(threads::video))
        .route("/threads/setup", get(threads::setup))
        .route("/threads/setup/key", post(threads::reset_key))
        .route("/threads/setup/shortcut", put(threads::set_shortcut))
        .route("/threads/downloads", get(threads::downloads))
        .route("/threads/downloads/{id}", delete(threads::delete_download))
        .route("/threads/files/{token}", get(youtube::file))
        .route("/funcsay", get(funcsay::list))
        .route("/funcsay/{id}/vote", put(funcsay::vote))
        .route("/funcsay/{id}/favorite", put(funcsay::favorite))
        .route("/links", get(short_links::list).post(short_links::create))
        .route("/links/{id}", get(short_links::get).put(short_links::update).delete(short_links::delete))
        .route("/links/{id}/stats", get(short_links::stats))
        .route("/nav/pins", get(nav_pins::list))
        .route("/nav/pins/{app}", put(nav_pins::set))
        .route("/chat/ws", get(chat::connect))
        .route("/chat/messages", get(chat::history))
        .route("/chat/rooms", get(chat_rooms::list).post(chat_rooms::create))
        .route("/chat/rooms/join", post(chat_rooms::join))
        .route("/chat/rooms/{id}", patch(chat_rooms::rename).delete(chat_rooms::delete))
        .route("/chat/rooms/{id}/code", post(chat_rooms::new_code))
        .route("/chat/rooms/{id}/members/{user}", delete(chat_rooms::remove_member))
        .route("/michelin/marks", get(michelin::list_marks))
        .route("/michelin/marks/{restaurant}", put(michelin::set_mark).delete(michelin::delete_mark))
        .route("/michelin/reminders", get(michelin::list_reminders).post(michelin::create_reminder))
        .route("/michelin/reminders/{id}", delete(michelin::delete_reminder))
        .route("/michelin/availability", get(michelin_availability::latest).put(michelin_availability::upload))
        .route("/mcp/keys", get(mcp_server::list_keys).post(mcp_server::create_key))
        .route("/mcp/keys/{id}", delete(mcp_server::delete_key))
        .route("/push/key", get(webpush::public_key))
        .route("/push/subscriptions", post(webpush::subscribe).delete(webpush::unsubscribe))
        .route("/push/test", post(webpush::test))
        .fallback(api_not_found);

    // 打包時已經把較大的檔案另存一份 .gz（Dockerfile），瀏覽器支援 gzip 就直接送那份。
    // 找不到檔案的是前端的路由：回打包時產生的頁面，補上這一頁的 canonical（見 prerender.rs）
    let prerender = prerender::Prerender::new(static_dir, state.cookie_secure);
    let files =
        ServeDir::new(static_dir).precompressed_gzip().fallback(get(prerender::page).with_state(prerender.clone()));
    let spa = Router::new().fallback_service(files).layer(middleware::from_fn(hide_dot_paths));

    // 本站的 MCP 伺服器（給別人的 AI 用，見 mcp_server.rs）；瀏覽器打開 /mcp 是前端的 MCP 頁面
    let mcp_page = prerender.clone();
    let mcp = post(mcp_server::post)
        .get(move |request: Request| mcp_server::get(mcp_page.clone(), request))
        .delete(mcp_server::not_allowed)
        .options(mcp_server::preflight);

    // 一張拼圖的頁面：標題換成它的名字（見 jigsaw.rs）
    let jigsaw_page = prerender.clone();
    let jigsaw_page = get(move |State(state): State<AppState>, UrlPath(id): UrlPath<String>, request: Request| {
        jigsaw::page(jigsaw_page.clone(), state, id, request)
    });

    let recorder = access_log::Recorder::new(state.clone(), static_dir);
    Router::new()
        .nest("/api", api)
        // 短網址不放在 /api 底下，網址才短
        .route("/s/{code}", get(short_links::follow))
        .route("/mcp", mcp.clone())
        .route("/mcp/", mcp)
        // 給搜尋引擎和網站分類的爬蟲（見 crawlers.rs）
        .route("/robots.txt", get(crawlers::robots))
        .route("/sitemap.xml", get(crawlers::sitemap))
        // 打包時產生的關於頁和給 AI 看的文字檔（見 prerender.rs）
        .route_service("/about", get(prerender::about).with_state(prerender.clone()))
        .route_service("/about/", get(prerender::about).with_state(prerender.clone()))
        .route_service("/llms.txt", get(prerender::llms_txt).with_state(prerender.clone()))
        .route_service("/index.md", get(prerender::index_md).with_state(prerender))
        .route("/games/jigsaw/{id}", jigsaw_page)
        .fallback_service(spa)
        // 在 /api 和前端之前攔下 `.env`（含 `/api/.env`），IP 訪問紀錄在外層，所以也會記到
        .layer(middleware::from_fn_with_state(state.clone(), honeypot::intercept))
        .layer(middleware::from_fn_with_state(recorder, access_log::record))
        .layer(TraceLayer::new_for_http())
        .layer(middleware::from_fn_with_state(state.cookie_secure, security_headers))
        .with_state(state)
}

async fn health(State(state): State<AppState>) -> Response {
    let db_ok = sqlx::query("SELECT 1").execute(&state.pool).await.is_ok();
    let draining = state.draining.load(Ordering::Relaxed);
    let (status, label) = match (draining, db_ok) {
        (true, _) => (StatusCode::SERVICE_UNAVAILABLE, "draining"),
        (false, false) => (StatusCode::SERVICE_UNAVAILABLE, "degraded"),
        (false, true) => (StatusCode::OK, "ok"),
    };
    let body = json!({
        "status": label,
        "env": state.app_env,
        "version": env!("CARGO_PKG_VERSION"),
        "commit": state.commit,
        "db": db_ok,
    });
    (status, Json(body)).into_response()
}

/// 給 Docker healthcheck 用：distroless 沒有 curl，所以由程式自己打 /api/health。
pub fn healthcheck(port: u16) -> bool {
    let check = || -> std::io::Result<bool> {
        let addr = SocketAddr::from(([127, 0, 0, 1], port));
        let mut stream = TcpStream::connect_timeout(&addr, Duration::from_secs(2))?;
        stream.set_read_timeout(Some(Duration::from_secs(2)))?;
        stream.write_all(b"GET /api/health HTTP/1.0\r\nHost: localhost\r\n\r\n")?;
        let mut status_line = [0u8; 12];
        stream.read_exact(&mut status_line)?;
        Ok(status_line.ends_with(b" 200"))
    };
    check().unwrap_or(false)
}

#[derive(Serialize, sqlx::FromRow)]
pub struct Message {
    pub id: i64,
    pub content: String,
    pub created_at: String,
}

#[derive(Deserialize)]
pub struct NewMessage {
    pub content: String,
}

async fn list_messages(State(state): State<AppState>) -> Result<Json<Vec<Message>>, AppError> {
    let messages =
        sqlx::query_as::<_, Message>("SELECT id, content, created_at FROM messages ORDER BY id DESC LIMIT 50")
            .fetch_all(&state.pool)
            .await?;
    Ok(Json(messages))
}

async fn create_message(
    State(state): State<AppState>,
    Json(input): Json<NewMessage>,
) -> Result<(StatusCode, Json<Message>), AppError> {
    let content = input.content.trim();
    if content.is_empty() {
        return Err(AppError::BadRequest("content 不可為空".into()));
    }
    if content.chars().count() > MAX_MESSAGE_LEN {
        return Err(AppError::BadRequest(format!("content 不可超過 {MAX_MESSAGE_LEN} 字")));
    }

    let message =
        sqlx::query_as::<_, Message>("INSERT INTO messages (content) VALUES (?) RETURNING id, content, created_at")
            .bind(content)
            .fetch_one(&state.pool)
            .await?;
    Ok((StatusCode::CREATED, Json(message)))
}

async fn api_not_found() -> AppError {
    AppError::NotFound
}

/// 掃描器常找 `/.git/config`、`/.vscode/sftp.json`：前端不會有點開頭的路徑，直接 404，不要回 index.html 讓它們以為找到東西。
/// `.env` 在更外層就被 `honeypot::intercept` 攔下來回假檔案，不會走到這裡。
async fn hide_dot_paths(request: Request, next: Next) -> Response {
    if request.uri().path().split('/').any(|segment| segment.starts_with('.')) {
        return StatusCode::NOT_FOUND.into_response();
    }
    next.run(request).await
}

/// 每個回應都帶的安全性標頭，已經有的（例如回報的圖片自己設的 nosniff）不蓋掉。
/// - HSTS 只在 HTTPS 的環境（`COOKIE_SECURE=true`）送。`.app` 整個網域本來就在瀏覽器的 HSTS 預載清單裡，
///   送這個是讓其他工具也看得到；子網域（test.ouyang.app）一樣只走 HTTPS，所以帶 includeSubDomains。
/// - CSP 只擋用不到的 `<object>` 和 `<base>`：前端有 inline script、wasm、worker 和外部的字型、地圖、直播，
///   要限制 script 和連線得一個個 APP 檢查過。
async fn security_headers(State(secure): State<bool>, request: Request, next: Next) -> Response {
    let mut response = next.run(request).await;
    let headers = response.headers_mut();
    if secure {
        headers
            .entry(header::STRICT_TRANSPORT_SECURITY)
            .or_insert(HeaderValue::from_static("max-age=63072000; includeSubDomains"));
    }
    headers.entry(header::X_CONTENT_TYPE_OPTIONS).or_insert(HeaderValue::from_static("nosniff"));
    headers.entry(header::REFERRER_POLICY).or_insert(HeaderValue::from_static("strict-origin-when-cross-origin"));
    headers
        .entry(header::CONTENT_SECURITY_POLICY)
        .or_insert(HeaderValue::from_static("object-src 'none'; base-uri 'self'"));
    response
}

/// 本站的網址（https://ouyang.app），從請求的 Host 看；經過 Traefik 的會帶 X-Forwarded-Proto
pub fn site_origin(headers: &HeaderMap, secure: bool) -> Option<String> {
    let host = headers.get(header::HOST)?.to_str().ok()?;
    let scheme =
        headers.get("x-forwarded-proto").and_then(|v| v.to_str().ok()).unwrap_or(if secure { "https" } else { "http" });
    Some(format!("{scheme}://{host}"))
}

#[derive(Debug)]
pub enum AppError {
    BadRequest(String),
    Unauthorized(&'static str),
    Forbidden,
    /// 403，附上給使用者看的原因
    Denied(String),
    NotFound,
    Conflict(String),
    TooManyRequests(&'static str),
    /// 429，訊息裡有數字（例如 AI 的每日額度）
    QuotaExceeded(String),
    ServiceUnavailable(&'static str),
    Database(sqlx::Error),
    Internal(String),
}

impl std::fmt::Display for AppError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::BadRequest(message)
            | Self::Conflict(message)
            | Self::Internal(message)
            | Self::Denied(message)
            | Self::QuotaExceeded(message) => f.write_str(message),
            Self::Unauthorized(message) | Self::TooManyRequests(message) | Self::ServiceUnavailable(message) => {
                f.write_str(message)
            }
            Self::Forbidden => f.write_str("沒有權限"),
            Self::NotFound => f.write_str("not found"),
            Self::Database(err) => write!(f, "database error: {err}"),
        }
    }
}

impl std::error::Error for AppError {}

impl From<sqlx::Error> for AppError {
    fn from(err: sqlx::Error) -> Self {
        Self::Database(err)
    }
}

impl IntoResponse for AppError {
    fn into_response(self) -> Response {
        let status = match &self {
            Self::BadRequest(_) => StatusCode::BAD_REQUEST,
            Self::Unauthorized(_) => StatusCode::UNAUTHORIZED,
            Self::Forbidden | Self::Denied(_) => StatusCode::FORBIDDEN,
            Self::NotFound => StatusCode::NOT_FOUND,
            Self::Conflict(_) => StatusCode::CONFLICT,
            Self::TooManyRequests(_) | Self::QuotaExceeded(_) => StatusCode::TOO_MANY_REQUESTS,
            Self::ServiceUnavailable(_) => StatusCode::SERVICE_UNAVAILABLE,
            Self::Database(_) | Self::Internal(_) => StatusCode::INTERNAL_SERVER_ERROR,
        };
        let message = if status == StatusCode::INTERNAL_SERVER_ERROR {
            tracing::error!(error = %self, "internal error");
            "internal server error".to_owned()
        } else {
            self.to_string()
        };
        (status, Json(json!({ "error": message }))).into_response()
    }
}
