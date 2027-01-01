-- 拼片的形狀：classic（經典）、square（方塊）、triangle（三角）…，清單見 src/jigsaw.rs 的 SHAPES，
-- 怎麼切在前端（frontend/src/games/jigsaw/cut.ts）。在這之前做的都是經典。
ALTER TABLE jigsaws ADD COLUMN shape TEXT NOT NULL DEFAULT 'classic';
