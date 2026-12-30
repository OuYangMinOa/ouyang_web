use std::{
    env,
    net::SocketAddr,
    path::PathBuf,
    str::FromStr,
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    },
    time::Duration,
};

use backend::{
    AppState, access_log, ai, ai_web,
    auth::upsert_admin,
    draw_words,
    funcsay::FuncSay,
    healthcheck,
    honeypot::Honeypot,
    michelin,
    monitor::{self, Monitor},
    router,
    weather::{self, Weather},
    webpush::WebPush,
    youtube::YouTube,
};
use sqlx::{
    SqlitePool,
    sqlite::{SqliteConnectOptions, SqliteJournalMode, SqlitePoolOptions},
};
use tracing_subscriber::EnvFilter;

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let port = env::var("PORT").ok().and_then(|p| p.parse().ok()).unwrap_or(8080);
    let args: Vec<String> = env::args().collect();
    if args.get(1).map(String::as_str) == Some("healthcheck") {
        std::process::exit(if healthcheck(port) { 0 } else { 1 });
    }

    tracing_subscriber::fmt()
        .with_env_filter(EnvFilter::try_from_default_env().unwrap_or_else(|_| "info".into()))
        .init();

    let database_url = env::var("DATABASE_URL").unwrap_or_else(|_| "sqlite://data/app.db".into());
    let pool = connect(&database_url).await?;
    // 主機監控看資料庫所在的分割區
    let data_dir = SqliteConnectOptions::from_str(&database_url)?
        .get_filename()
        .parent()
        .filter(|dir| !dir.as_os_str().is_empty())
        .map_or_else(|| PathBuf::from("."), PathBuf::from);

    if args.get(1).map(String::as_str) == Some("create-admin") {
        let username = args.get(2).ok_or("用法：backend create-admin <帳號>（密碼從 stdin 讀一行）")?;
        return create_admin(&pool, username).await;
    }

    let static_dir = PathBuf::from(env::var("STATIC_DIR").unwrap_or_else(|_| "../frontend/dist".into()));
    let app_env = env::var("APP_ENV").unwrap_or_else(|_| "dev".into());
    let commit = env::var("GIT_SHA").unwrap_or_else(|_| "local".into());
    let drain = Duration::from_secs(env::var("DRAIN_SECS").ok().and_then(|s| s.parse().ok()).unwrap_or(5));

    // 你畫我猜的詞庫：內建的加上審核通過的投稿
    draw_words::reload(&pool).await?;
    let mut state = AppState::new(pool.clone(), app_env.clone(), commit.clone());
    state.site_catalog = static_dir.join("site-catalog.json");
    state.cookie_secure = env::var("COOKIE_SECURE").is_ok_and(|v| v == "true");
    // VAPID 的 sub 填這個環境的網址，推播服務有問題時知道是誰送的
    if let Ok(host) = env::var("APP_HOST")
        && !host.is_empty()
    {
        state.push = Arc::new(WebPush::new(format!("https://{host}")));
    }
    state.honeypot = Arc::new(Honeypot::from_env());
    if let Ok(dir) = env::var("MUSIC_DIR") {
        state.music_dir = dir.into();
    }
    // YouTube 下載交給 yt-relay（YT_RELAY_URL、YT_RELAY_TOKEN，見 youtube.rs）
    state.youtube = Arc::new(YouTube::from_env());
    state.weather = Arc::new(Weather::from_env());
    // 地震速報要一直連著，不等有人來看；本機的 relay 見 weather/quake.rs
    weather::quake::spawn(state.weather.clone(), env::var("EEW_RELAY_URL").ok());
    // 颱風、天氣、地震報告在背景先抓好，有人來看時直接回快取
    weather::spawn_refresh(state.weather.clone());
    access_log::spawn(state.access_log.clone(), pool.clone());
    // 容器裡要讀主機的 /proc（compose.yaml 掛在 /host/proc），本機開發直接讀 /proc
    let host_proc = env::var("HOST_PROC").unwrap_or_else(|_| "/proc".into());
    state.monitor = Arc::new(Monitor::new(host_proc, data_dir));
    monitor::spawn(state.monitor.clone(), pool.clone());
    // AI 服務掛掉時要馬上知道，前端的 AI 功能才能先告訴使用者
    ai::spawn(state.ai.clone(), pool.clone());
    // AI 助手的網路搜尋：SEARXNG_URL 沒設定就沒有 web_search（讀網頁不用設定）
    state.web = Arc::new(ai_web::Web::from_env());
    // 幹話語錄：主機上的語錄服務（FUNCSAY_API_URL），沒設定時頁面顯示連不上
    state.funcsay = Arc::new(FuncSay::from_env());
    // 米其林地圖的訂位提醒：到了時間推播
    michelin::spawn(state.clone());
    // 米其林空位：家裡電腦上的爬蟲用這把金鑰上傳結果，沒設定就不收（見 michelin_availability.rs）
    state.michelin_upload_key =
        env::var("MICHELIN_UPLOAD_KEY").ok().map(|key| key.trim().to_owned()).filter(|key| !key.is_empty());
    let draining = state.draining.clone();
    let access = state.access_log.clone();
    let jigsaw = state.jigsaw.clone();
    let app = router(state, &static_dir);
    let listener = tokio::net::TcpListener::bind(SocketAddr::from(([0, 0, 0, 0], port))).await?;
    tracing::info!(%app_env, %commit, port, static_dir = %static_dir.display(), "listening");

    axum::serve(listener, app).with_graceful_shutdown(shutdown_signal(draining, drain)).await?;
    // 背景每 2 秒才寫一次，關機前把剩下的寫完
    if let Err(err) = access.flush(&pool).await {
        tracing::warn!(error = %err, "failed to write access logs");
    }
    // 拼圖每幾秒才存一次，把最後動的存好
    jigsaw.save_all(&pool).await;
    pool.close().await;
    Ok(())
}

async fn connect(database_url: &str) -> Result<SqlitePool, Box<dyn std::error::Error>> {
    let options = SqliteConnectOptions::from_str(database_url)?
        .create_if_missing(true)
        .journal_mode(SqliteJournalMode::Wal)
        .busy_timeout(Duration::from_secs(5))
        .foreign_keys(true);
    if let Some(parent) = options.get_filename().parent() {
        std::fs::create_dir_all(parent)?;
    }

    let pool = SqlitePoolOptions::new().max_connections(5).connect_with(options).await?;
    sqlx::migrate!().run(&pool).await?;
    Ok(pool)
}

/// 建立管理員，或重設既有帳號的密碼（忘記密碼時用）。密碼從 stdin 讀，不會出現在指令列或 shell 歷史裡。
async fn create_admin(pool: &SqlitePool, username: &str) -> Result<(), Box<dyn std::error::Error>> {
    eprint!("{username} 的密碼：");
    let mut password = String::new();
    std::io::stdin().read_line(&mut password)?;
    let password = password.trim_end_matches(['\r', '\n']).to_owned();
    upsert_admin(pool, username, password).await?;
    eprintln!();
    tracing::info!(%username, "admin account ready");
    pool.close().await;
    Ok(())
}

/// docker stop 會送 SIGTERM：先進入 draining 繼續服務 `drain` 這段時間，
/// 等 Traefik 的 health check 把這個容器移出負載平衡後，才停止接新連線並讓進行中的請求跑完。
/// 本機 Ctrl-C 則直接關閉。
async fn shutdown_signal(draining: Arc<AtomicBool>, drain: Duration) {
    let ctrl_c = async {
        tokio::signal::ctrl_c().await.expect("failed to listen for ctrl-c");
    };

    #[cfg(unix)]
    let terminate = async {
        tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
            .expect("failed to listen for SIGTERM")
            .recv()
            .await;
    };
    #[cfg(not(unix))]
    let terminate = std::future::pending::<()>();

    tokio::select! {
        _ = ctrl_c => {},
        _ = terminate => {
            draining.store(true, Ordering::Relaxed);
            tracing::info!(secs = drain.as_secs(), "SIGTERM received, draining");
            tokio::time::sleep(drain).await;
        },
    }
    tracing::info!("shutting down");
}
