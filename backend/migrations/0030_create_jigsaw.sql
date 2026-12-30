-- 多人拼圖（/games/jigsaw，見 src/jigsaw.rs）：一張拼圖就是一個網址，拿到網址的人隨時都能回來接著拼，所以不會自動清掉。
--   id           網址裡的代碼，猜不到；知道網址的人就看得到圖片
--   cols, rows   切成幾欄幾列；拼片的形狀由前端照 seed 產生
--   width,height 圖片的尺寸，bytes 是檔案大小（算總共用了多少空間）
--   joined       接上了幾片（0 到 cols*rows），列表上的進度用
--   played_ms    實際有人在動手拼的時間
--   version      每存一次加一；換版的幾秒新舊兩個容器都可能開著同一張，靠它發現對方存過了
--   owner_user   上傳的人（登入的帳號）；owner_key 是給上傳的那個瀏覽器的鑰匙的 SHA-256，訪客靠它刪除自己的拼圖
--   ip           上傳的人的 IP，只拿來算一天上傳幾張，過了一天就清掉
--   board        每一片在哪裡、誰跟誰接在一起，credits 是每個人接上幾片，都是 JSON（格式見 src/jigsaw_board.rs、jigsaw.rs）
--   chat         最近聊的那些話（JSON），隔幾天再回來也看得到
CREATE TABLE jigsaws (
    id          TEXT    PRIMARY KEY,
    title       TEXT    NOT NULL,
    cols        INTEGER NOT NULL,
    rows        INTEGER NOT NULL,
    seed        INTEGER NOT NULL,
    width       INTEGER NOT NULL,
    height      INTEGER NOT NULL,
    bytes       INTEGER NOT NULL,
    joined      INTEGER NOT NULL DEFAULT 0,
    played_ms   INTEGER NOT NULL DEFAULT 0,
    version     INTEGER NOT NULL DEFAULT 0,
    owner_user  INTEGER REFERENCES users (id) ON DELETE SET NULL,
    owner_key   TEXT    NOT NULL,
    ip          TEXT    NOT NULL,
    created_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
    updated_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
    finished_at TEXT,
    credits     TEXT    NOT NULL DEFAULT '{}',
    chat        TEXT    NOT NULL DEFAULT '[]',
    board       TEXT    NOT NULL
);
CREATE INDEX jigsaws_ip ON jigsaws (ip, created_at);

-- 圖片另外放一張表：拼的時候每幾秒就存一次 board，SQLite 更新一列會整列重寫，不能跟幾 MB 的圖片放在一起
CREATE TABLE jigsaw_images (
    id           TEXT PRIMARY KEY REFERENCES jigsaws (id) ON DELETE CASCADE,
    content_type TEXT NOT NULL,
    data         BLOB NOT NULL
);
