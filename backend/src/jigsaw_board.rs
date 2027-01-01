//! 多人拼圖的桌面：每一片在哪裡、誰跟誰接在一起、放下時吸到哪裡（連線和存檔見 `jigsaw.rs`）。
//!
//! 座標的單位是千分之一片：拼好時第 c 欄第 r 列那片的左上角在 `(c * 1000, r * 1000)`，圖片的長寬比不影響這裡。
//! 一片的位置 = 拼好時的位置 + 它那一組的位移。同一組共用一個位移，所以接在一起的片永遠對得剛好；
//! 位移 `(0, 0)` 就是在底板上正確的位置，放到那裡的組會固定住，不能再拿起來。
//!
//! 手上可以同時拿著好幾組（框選），一起移動一樣多，放下時再一組一組看有沒有吸過去、接起來。
//!
//! 拼片的形狀（凸耳、凹槽）由前端照 seed 畫，這裡不用知道。
//! 放下的規則在前端也有一份（`frontend/src/games/jigsaw/board.ts`）：放手的瞬間先自己算一次，不用等伺服器才「喀」一聲。
//! 改這裡的規則時兩邊要一起改，不一樣的話前端會跟伺服器重拿一次整張桌面。

use serde::{Deserialize, Serialize};

use crate::arena::Rng;

/// 一片的寬（和高）
pub const UNIT: i32 = 1000;
/// 放下時離正確的位置多近就吸過去；畫面縮得很小時前端可以放寬到 `MAX_REACH`
pub const MIN_REACH: i32 = 200;
pub const MAX_REACH: i32 = 420;
/// 凸耳凸出來的部分：離桌邊至少這麼遠，拼片才不會超出桌面
const EDGE: i32 = 300;
/// 打散時拼片離底板至少這麼遠
const CLEAR: f64 = 0.4;

/// 固定在底板上的片不屬於任何一組
const LOCKED: u32 = u32::MAX;

struct Group {
    pieces: Vec<u32>,
    /// 編號最小的那片：兩組一樣大時用它決定先後，前端算出來才會一樣
    first: u32,
    x: i32,
    y: i32,
    /// 佔了哪幾欄、哪幾列：`[c0, r0, c1, r1]`，含頭含尾
    span: [i32; 4],
    /// 越大越後面動過，疊在上面
    z: u64,
}

pub struct Board {
    cols: u32,
    rows: u32,
    /// 桌面的範圍 `[x0, y0, x1, y1]`，底板在 `(0, 0)` 到 `(cols, rows)`
    table: [i32; 4],
    /// 每一片在哪一組
    of: Vec<u32>,
    /// 併進別組或固定住之後留著空的，編號才不會變
    groups: Vec<Group>,
    /// 還沒固定的組數
    loose: u32,
    top: u64,
}

/// 存進資料庫的樣子，也直接送給剛連進來的人
#[derive(Serialize, Deserialize)]
pub struct Saved {
    pub table: [i32; 4],
    /// 固定在底板上的片
    pub locked: Vec<u32>,
    /// 每組是 `[x, y, 片, 片, …]`，後面的疊在前面的上面
    pub groups: Vec<Vec<i32>>,
}

/// 放下之後變成怎樣
#[derive(Debug, PartialEq)]
pub struct Dropped {
    /// 手上的第一組移到哪裡（吸過去之前）；其他組跟著移動一樣多
    pub x: i32,
    pub y: i32,
    /// 吸過去、接起來的組，照發生的順序；只是換個地方放的不在裡面
    pub hits: Vec<Hit>,
}

/// 一組吸過去之後變成怎樣，也直接送給前端
#[derive(Debug, PartialEq, Serialize)]
pub struct Hit {
    /// 手上的哪一片（它那一組）
    pub p: u32,
    pub x: i32,
    pub y: i32,
    /// 接上了哪幾組（每組裡編號最小的那片）
    pub j: Vec<u32>,
    /// 接完之後這組有幾片
    pub n: u32,
    /// 固定在底板上了
    pub lock: bool,
}

fn near(a: (i32, i32), b: (i32, i32), reach: i32) -> bool {
    (a.0 - b.0).abs() <= reach && (a.1 - b.1).abs() <= reach
}

impl Board {
    /// 桌面比底板大一圈，拼片打散在底板四周，一片一格不重疊
    pub fn scatter(cols: u32, rows: u32, rng: &mut Rng) -> Self {
        let (c, r) = (f64::from(cols), f64::from(rows));
        let n = c * r;
        // 桌面的比例介於圖片和一般螢幕之間，很寬或很高的圖兩邊都有地方放
        let aspect = (c / r * 1.35).sqrt();
        let area = n * 3.2 + n.sqrt() * 12.0;
        let w = (area * aspect).sqrt().max(c + 5.0);
        let h = (area / aspect).sqrt().max(r + 4.0);
        let table = [(c - w) / 2.0, (r - h) / 2.0, (c + w) / 2.0, (r + h) / 2.0];

        // 找得下所有拼片的最寬鬆的間距
        let mut gap = 1.8;
        let slots = loop {
            let slots = slots(table, c, r, gap);
            if slots.len() >= n as usize || gap <= 1.0 {
                break slots;
            }
            gap -= 0.02;
        };
        // 離底板近的先放，剩下的格子留在外圍
        let mut slots = slots;
        slots.sort_by(|a, b| off_board(*a, c, r).total_cmp(&off_board(*b, c, r)));
        slots.truncate(n as usize);
        let mut order: Vec<u32> = (0..cols * rows).collect();
        for i in (1..order.len()).rev() {
            order.swap(i, rng.below(i + 1));
        }

        // 四周再多留一圈，拼片才不會壓在桌墊的縫線上（前端的縫線離邊緣大約是短邊的 1.3%）
        let rim = h.min(w) * 0.02 + 0.35;
        let table = [table[0] - rim, table[1] - rim, table[2] + rim, table[3] + rim];
        let sway = ((gap - 1.3) / 2.0).clamp(0.03, 0.16);
        let mut board = Self::empty(cols, rows, table.map(|v| (v * f64::from(UNIT)).round() as i32));
        for (i, piece) in order.into_iter().enumerate() {
            // 格子不夠只會發生在圖片極端細長的時候：多的疊上去，拿開就看得到
            let (x, y) = slots[i % slots.len()];
            let home = (f64::from(piece % cols), f64::from(piece / cols));
            let x = (x + rng.range(-sway, sway) - home.0) * f64::from(UNIT);
            let y = (y + rng.range(-sway, sway) - home.1) * f64::from(UNIT);
            board.add(vec![piece], x.round() as i32, y.round() as i32);
        }
        board
    }

    fn empty(cols: u32, rows: u32, table: [i32; 4]) -> Self {
        Self { cols, rows, table, of: vec![LOCKED; (cols * rows) as usize], groups: Vec::new(), loose: 0, top: 0 }
    }

    fn add(&mut self, pieces: Vec<u32>, x: i32, y: i32) {
        let index = self.groups.len() as u32;
        let mut span = [i32::MAX, i32::MAX, i32::MIN, i32::MIN];
        for &p in &pieces {
            self.of[p as usize] = index;
            let (c, r) = self.cell(p);
            span = [span[0].min(c), span[1].min(r), span[2].max(c), span[3].max(r)];
        }
        let first = pieces.iter().copied().min().unwrap_or(0);
        self.top += 1;
        self.groups.push(Group { pieces, first, x, y, span, z: self.top });
        self.loose += 1;
    }

    /// 資料庫裡的內容對不起來（片數不對、重複）就是 None
    pub fn restore(cols: u32, rows: u32, saved: Saved) -> Option<Self> {
        let mut board = Self::empty(cols, rows, saved.table);
        let mut seen = vec![false; board.of.len()];
        let mut mark = |piece: u32| {
            let slot = seen.get_mut(piece as usize)?;
            (!std::mem::replace(slot, true)).then_some(piece)
        };
        for piece in saved.locked {
            mark(piece)?;
        }
        for group in saved.groups {
            let [x, y, pieces @ ..] = group.as_slice() else { return None };
            let pieces = pieces.iter().map(|&p| mark(u32::try_from(p).ok()?)).collect::<Option<Vec<_>>>()?;
            if pieces.is_empty() {
                return None;
            }
            board.add(pieces, *x, *y);
        }
        seen.iter().all(|&s| s).then_some(board)
    }

    pub fn save(&self) -> Saved {
        let mut groups: Vec<&Group> = self.groups.iter().filter(|g| !g.pieces.is_empty()).collect();
        groups.sort_by_key(|g| g.z);
        Saved {
            table: self.table,
            locked: (0..self.pieces()).filter(|&p| self.of[p as usize] == LOCKED).collect(),
            groups: groups
                .into_iter()
                .map(|g| [g.x, g.y].into_iter().chain(g.pieces.iter().map(|&p| p as i32)).collect())
                .collect(),
        }
    }

    pub fn pieces(&self) -> u32 {
        self.cols * self.rows
    }

    /// 接上了幾片：散著的每一組還差一次才會接到底板上，全部接好就等於片數
    pub fn joined(&self) -> u32 {
        self.pieces() - self.loose
    }

    pub fn done(&self) -> bool {
        self.loose == 0
    }

    pub fn table(&self) -> [i32; 4] {
        self.table
    }

    /// 這片在哪一組；固定住的、沒有這片的是 None
    pub fn group_of(&self, piece: u32) -> Option<u32> {
        self.of.get(piece as usize).copied().filter(|&g| g != LOCKED)
    }

    pub fn at(&self, group: u32) -> (i32, i32) {
        let g = &self.groups[group as usize];
        (g.x, g.y)
    }

    /// 手上的都疊到最上面，彼此的前後不變
    pub fn raise(&mut self, hand: &[u32]) {
        let mut order = hand.to_vec();
        order.sort_by_key(|&g| self.groups[g as usize].z);
        for group in order {
            self.top += 1;
            self.groups[group as usize].z = self.top;
        }
    }

    fn cell(&self, piece: u32) -> (i32, i32) {
        ((piece % self.cols) as i32, (piece / self.cols) as i32)
    }

    /// 上下左右的片
    fn beside(&self, piece: u32) -> impl Iterator<Item = u32> + use<> {
        let (cols, rows) = (self.cols, self.rows);
        let (c, r) = (piece % cols, piece / cols);
        [
            (r > 0).then(|| piece - cols),
            (c + 1 < cols).then(|| piece + 1),
            (r + 1 < rows).then(|| piece + cols),
            (c > 0).then(|| piece - 1),
        ]
        .into_iter()
        .flatten()
    }

    /// 手上的每一組一起移動 `(dx, dy)`，最多能走多遠：全部都要留在桌面上，最靠近桌邊的那組說了算
    fn slide(&self, hand: &[u32], dx: i32, dy: i32) -> (i32, i32) {
        let [x0, y0, x1, y1] = self.table;
        let (mut lo, mut hi) = ((i32::MIN, i32::MIN), (i32::MAX, i32::MAX));
        for &group in hand {
            let g = &self.groups[group as usize];
            let [c0, r0, c1, r1] = g.span;
            lo.0 = lo.0.max(x0 + EDGE - c0 * UNIT - g.x);
            lo.1 = lo.1.max(y0 + EDGE - r0 * UNIT - g.y);
            hi.0 = hi.0.min(x1 - EDGE - (c1 + 1) * UNIT - g.x);
            hi.1 = hi.1.min(y1 - EDGE - (r1 + 1) * UNIT - g.y);
        }
        let keep = |v: i32, lo: i32, hi: i32| v.clamp(lo.min(hi), hi.max(lo));
        (keep(dx, lo.0, hi.0), keep(dy, lo.1, hi.1))
    }

    /// 放下手上的東西：`hand` 是每一組各一片，第一片那組放在位移 `(x, y)`，其他的跟著移動一樣多，
    /// 再照順序一組一組看有沒有吸過去（`snap`）。`held` 是別人正拿著的組，不能接。
    pub fn drop(&mut self, hand: &[u32], x: i32, y: i32, reach: i32, held: impl Fn(u32) -> bool) -> Dropped {
        let reach = reach.clamp(MIN_REACH, MAX_REACH);
        let hand: Vec<(u32, u32)> = hand.iter().filter_map(|&p| Some((p, self.group_of(p)?))).collect();
        let groups: Vec<u32> = hand.iter().map(|&(_, g)| g).collect();
        let Some(&first) = groups.first() else { return Dropped { x, y, hits: Vec::new() } };
        let from = self.at(first);
        let (dx, dy) = self.slide(&groups, x.saturating_sub(from.0), y.saturating_sub(from.1));
        for &g in &groups {
            let g = &mut self.groups[g as usize];
            (g.x, g.y) = (g.x + dx, g.y + dy);
        }
        self.raise(&groups);
        let hits = hand.iter().filter_map(|&(piece, group)| self.snap(piece, group, reach, &held)).collect();
        Dropped { x: from.0 + dx, y: from.1 + dy, hits }
    }

    /// 放在現在的位置：離底板上正確的位置夠近就固定住，不然對齊旁邊最大的一組；
    /// 對齊之後旁邊位移差不多的組也一起接上。都沒有就是 None
    fn snap(&mut self, piece: u32, group: u32, reach: i32, held: &impl Fn(u32) -> bool) -> Option<Hit> {
        // 被同一手的別組接走了
        if self.groups[group as usize].pieces.is_empty() {
            return None;
        }
        let mut to = self.at(group);
        if !near(to, (0, 0), reach) {
            let anchor = self.groups[group as usize]
                .pieces
                .iter()
                .flat_map(|&p| self.beside(p))
                .map(|p| self.of[p as usize])
                .filter(|&g| g != group && g != LOCKED && !held(g) && near(self.at(g), to, reach))
                .max_by_key(|&g| {
                    let g = &self.groups[g as usize];
                    (g.pieces.len(), std::cmp::Reverse(g.first))
                });
            if let Some(anchor) = anchor {
                to = self.at(anchor);
            }
        }
        let locked = near(to, (0, 0), reach);
        if locked {
            to = (0, 0);
        }

        let mut joined = Vec::new();
        let mut queue = self.groups[group as usize].pieces.clone();
        while let Some(piece) = queue.pop() {
            for p in self.beside(piece) {
                let other = self.of[p as usize];
                if other == group || other == LOCKED || held(other) || !near(self.at(other), to, reach) {
                    continue;
                }
                let taken = std::mem::take(&mut self.groups[other as usize].pieces);
                let (first, span) = (self.groups[other as usize].first, self.groups[other as usize].span);
                for &p in &taken {
                    self.of[p as usize] = group;
                }
                queue.extend(&taken);
                joined.push(first);
                let g = &mut self.groups[group as usize];
                g.pieces.extend(taken);
                g.first = g.first.min(first);
                g.span =
                    [g.span[0].min(span[0]), g.span[1].min(span[1]), g.span[2].max(span[2]), g.span[3].max(span[3])];
                self.loose -= 1;
            }
        }
        let g = &mut self.groups[group as usize];
        (g.x, g.y) = to;
        let size = g.pieces.len() as u32;
        if locked {
            for p in std::mem::take(&mut g.pieces) {
                self.of[p as usize] = LOCKED;
            }
            self.loose -= 1;
        }
        if joined.is_empty() && !locked {
            return None;
        }
        joined.sort_unstable();
        Some(Hit { p: piece, x: to.0, y: to.1, j: joined, n: size, lock: locked })
    }
}

/// 桌面上間距 `gap` 的格子（拼片左上角的位置），不含會碰到底板的
fn slots([x0, y0, x1, y1]: [f64; 4], cols: f64, rows: f64, gap: f64) -> Vec<(f64, f64)> {
    let edge = f64::from(EDGE) / f64::from(UNIT) + 0.1;
    let (w, h) = (x1 - x0 - 2.0 * edge - 1.0, y1 - y0 - 2.0 * edge - 1.0);
    let (nx, ny) = ((w / gap).floor() as i32, (h / gap).floor() as i32);
    // 多出來的空間平均分給每一格
    let (sx, sy) = (w / f64::from(nx.max(1)), h / f64::from(ny.max(1)));
    let mut out = Vec::new();
    for j in 0..=ny {
        for i in 0..=nx {
            let (x, y) = (x0 + edge + f64::from(i) * sx, y0 + edge + f64::from(j) * sy);
            if off_board((x, y), cols, rows) >= CLEAR {
                out.push((x, y));
            }
        }
    }
    out
}

/// 放在這裡的拼片離底板多遠（碰到就是 0 以下）
fn off_board((x, y): (f64, f64), cols: f64, rows: f64) -> f64 {
    let dx = (-1.0 - x).max(x - cols);
    let dy = (-1.0 - y).max(y - rows);
    dx.max(dy)
}

#[cfg(test)]
mod tests {
    use super::*;

    const NOBODY: fn(u32) -> bool = |_| false;

    /// 2 欄 2 列，四片排成一排散在底板下面
    fn small() -> Board {
        let mut board = Board::empty(2, 2, [-5000, -5000, 7000, 7000]);
        for p in 0..4 {
            let (c, r) = board.cell(p);
            board.add(vec![p], -4000 + p as i32 * 2000 - c * UNIT, 4000 - r * UNIT);
        }
        board
    }

    fn put(board: &mut Board, piece: u32, x: i32, y: i32) -> Dropped {
        board.drop(&[piece], x, y, MIN_REACH, NOBODY)
    }

    /// 只拿一組放下，而且吸過去了
    fn one(dropped: Dropped) -> Hit {
        assert_eq!(dropped.hits.len(), 1, "{dropped:?}");
        dropped.hits.into_iter().next().unwrap()
    }

    #[test]
    fn scatter_leaves_every_piece_on_the_table_and_off_the_board() {
        for (cols, rows) in [(3, 2), (6, 4), (4, 6), (9, 3), (20, 15), (28, 18), (55, 36), (18, 111)] {
            let board = Board::scatter(cols, rows, &mut Rng::new());
            let [x0, y0, x1, y1] = board.table;
            let mut spots: Vec<(i32, i32)> = Vec::new();
            for p in 0..board.pieces() {
                let (dx, dy) = board.at(board.group_of(p).unwrap());
                let (c, r) = board.cell(p);
                let (x, y) = (c * UNIT + dx, r * UNIT + dy);
                assert!(x >= x0 && y >= y0 && x + UNIT <= x1 && y + UNIT <= y1, "{cols}x{rows}: {p} 在桌面外");
                let clear = x + UNIT <= 0 || y + UNIT <= 0 || x >= cols as i32 * UNIT || y >= rows as i32 * UNIT;
                assert!(clear, "{cols}x{rows}: {p} 壓在底板上");
                assert!(!spots.iter().any(|s| near(*s, (x, y), 940)), "{cols}x{rows}: {p} 跟別片疊在一起");
                spots.push((x, y));
            }
            assert_eq!(board.joined(), 0);
            assert!(!board.done());
        }
    }

    #[test]
    fn a_piece_dropped_near_its_place_locks() {
        let mut board = small();
        let miss = put(&mut board, 0, 300, 0);
        assert_eq!(miss, Dropped { x: 300, y: 0, hits: vec![] });
        let hit = put(&mut board, 0, 150, -180);
        assert_eq!(hit, Dropped { x: 150, y: -180, hits: vec![Hit { p: 0, x: 0, y: 0, j: vec![], n: 1, lock: true }] });
        assert_eq!(board.group_of(0), None, "固定住就不能再拿");
        assert_eq!(board.joined(), 1);
    }

    #[test]
    fn wider_reach_when_zoomed_out_has_a_limit() {
        let mut board = small();
        assert!(board.drop(&[0], 430, 0, 9999, NOBODY).hits.is_empty());
        assert!(one(board.drop(&[0], 400, 0, 9999, NOBODY)).lock);
    }

    #[test]
    fn neighbours_join_away_from_the_board() {
        let mut board = small();
        put(&mut board, 0, -3000, 3000);
        // 1 在 0 的右邊：位移差不多就接上，對齊 0 的位移
        let joined = one(put(&mut board, 1, -3120, 3090));
        assert_eq!(joined, Hit { p: 1, x: -3000, y: 3000, j: vec![0], n: 2, lock: false });
        assert_eq!(board.group_of(0), board.group_of(1));
        assert_eq!(board.joined(), 1);
        // 0 和 3 是對角，不相鄰，靠得再近也不會接
        let mut board = small();
        put(&mut board, 0, -3000, 3000);
        assert!(put(&mut board, 3, -3000, 3000).hits.is_empty());
    }

    #[test]
    fn one_drop_can_join_several_groups_and_lock_them() {
        let mut board = small();
        put(&mut board, 0, -3000, 3000);
        put(&mut board, 3, -3050, 3050);
        // 1 同時碰到 0（左）和 3（下）
        let both = one(put(&mut board, 1, -3000, 3010));
        assert_eq!((both.j, both.n), (vec![0, 3], 3));
        assert_eq!(board.joined(), 2);
        // 最後一片先放到底板上，整組放下時全部固定
        assert!(one(put(&mut board, 2, 0, 0)).lock);
        let last = one(put(&mut board, 3, 90, 90));
        assert_eq!((last.n, last.lock), (3, true));
        assert!(board.done());
        assert_eq!(board.joined(), 4);
    }

    #[test]
    fn groups_in_someone_elses_hand_do_not_join() {
        let mut board = small();
        put(&mut board, 0, -3000, 3000);
        let held = board.group_of(0).unwrap();
        assert!(board.drop(&[1], -3000, 3000, MIN_REACH, |g| g == held).hits.is_empty());
    }

    /// 一起拿著的排列不會變：碰到桌邊就整手一起停下來，不會擠成一堆
    #[test]
    fn a_handful_moves_as_one_and_stops_at_the_edge() {
        let mut board = small();
        let spots = |b: &Board| [0, 1, 3].map(|p| b.at(b.group_of(p).unwrap()));
        let before = spots(&board);
        let moved = |b: &Board| {
            let now = spots(b);
            let by = (now[0].0 - before[0].0, now[0].1 - before[0].1);
            for (now, before) in now.iter().zip(before) {
                assert_eq!((now.0 - before.0, now.1 - before.1), by, "每一組移動的一樣多");
            }
            by
        };
        let other = board.at(board.group_of(2).unwrap());
        let down = board.drop(&[0, 1, 3], before[0].0 + 700, before[0].1 - 900, MIN_REACH, NOBODY);
        assert_eq!((down.x, down.y, down.hits), (before[0].0 + 700, before[0].1 - 900, vec![]));
        assert_eq!(moved(&board), (700, -900));
        // 3 在最右邊，離桌邊剩下的最少：大家都只能走這麼多
        let far = board.drop(&[0, 1, 3], i32::MAX, i32::MIN, MIN_REACH, NOBODY);
        let by = moved(&board);
        assert_eq!((far.x, far.y), (before[0].0 + by.0, before[0].1 + by.1));
        let at = board.at(board.group_of(3).unwrap());
        assert_eq!(at.0 + 2 * UNIT, 7000 - EDGE, "最右邊的那片貼著桌邊");
        assert_eq!(board.at(board.group_of(2).unwrap()), other, "沒拿的不會動");
        // 手上的都疊到最上面，抓著哪一片都一樣，彼此的前後不變
        let order = |b: &Board| b.save().groups.iter().map(|g| g[2]).collect::<Vec<i32>>();
        assert_eq!(order(&board), [2, 0, 1, 3]);
        board.drop(&[3, 0], 0, -4000, MIN_REACH, NOBODY);
        assert_eq!(order(&board), [2, 1, 0, 3]);
    }

    #[test]
    fn each_group_in_a_handful_snaps_on_its_own() {
        // 2 在一邊，手上的 0 吸過去接起來；1 差 300，留在手放開的地方
        let mut board = small();
        put(&mut board, 2, -3000, 3000);
        put(&mut board, 1, 1900, -3060);
        put(&mut board, 0, 2300, -3060);
        let down = board.drop(&[0, 1], -2900, 3050, MIN_REACH, NOBODY);
        assert_eq!(
            down,
            Dropped { x: -2900, y: 3050, hits: vec![Hit { p: 0, x: -3000, y: 3000, j: vec![2], n: 2, lock: false }] }
        );
        assert_eq!(board.at(board.group_of(1).unwrap()), (-3300, 3050));

        // 0 吸過去之後剛好離 1 夠近，一起接上：1 已經在 0 那組裡，不會再算一次
        let mut board = small();
        put(&mut board, 2, -3000, 3000);
        put(&mut board, 1, 2000, -3060);
        put(&mut board, 0, 2300, -3060);
        let down = board.drop(&[0, 1], -2900, 3050, MIN_REACH, NOBODY);
        assert_eq!(down.hits, [Hit { p: 0, x: -3000, y: 3000, j: vec![1, 2], n: 3, lock: false }]);

        // 一起放到底板上：夠近的都固定，其他的留在手放開的地方
        let mut board = small();
        put(&mut board, 0, 3000, -4000);
        put(&mut board, 3, 3300, -4000);
        put(&mut board, 2, 3000, -3000);
        let down = board.drop(&[0, 2, 3], -150, -70, MIN_REACH, NOBODY);
        let lock = |p| Hit { p, x: 0, y: 0, j: vec![], n: 1, lock: true };
        assert_eq!(down.hits, [lock(0), lock(3)]);
        assert_eq!(board.at(board.group_of(2).unwrap()), (-150, 930));
        assert_eq!(board.joined(), 2);
    }

    #[test]
    fn nothing_leaves_the_table() {
        let mut board = small();
        let far = put(&mut board, 3, 1_000_000, -1_000_000);
        // 3 在第 1 欄第 1 列
        assert_eq!((far.x, far.y), (7000 - EDGE - 2000, -5000 + EDGE - 1000));
    }

    #[test]
    fn saves_and_restores() {
        let mut board = small();
        put(&mut board, 0, -3000, 3000);
        put(&mut board, 1, -3000, 3000);
        put(&mut board, 2, 0, 0);
        let json = serde_json::to_string(&board.save()).unwrap();
        let back = Board::restore(2, 2, serde_json::from_str(&json).unwrap()).unwrap();
        assert_eq!(back.joined(), board.joined());
        assert_eq!(back.group_of(2), None);
        assert_eq!(back.group_of(0), back.group_of(1));
        assert_eq!(back.at(back.group_of(0).unwrap()), (-3000, 3000));
        assert_eq!(serde_json::to_string(&back.save()).unwrap(), json, "疊的順序也要一樣");
    }

    #[test]
    fn refuses_a_broken_save() {
        let saved = |locked: &[u32], groups: &[&[i32]]| Saved {
            table: [-5000, -5000, 7000, 7000],
            locked: locked.to_vec(),
            groups: groups.iter().map(|g| g.to_vec()).collect(),
        };
        assert!(Board::restore(2, 2, saved(&[0, 1], &[&[5, 5, 2, 3]])).is_some());
        assert!(Board::restore(2, 2, saved(&[0, 1], &[&[5, 5, 2]])).is_none(), "少一片");
        assert!(Board::restore(2, 2, saved(&[0, 1], &[&[5, 5, 1, 2, 3]])).is_none(), "重複");
        assert!(Board::restore(2, 2, saved(&[0, 1, 2, 3], &[&[5, 5]])).is_none(), "空的組");
        assert!(Board::restore(2, 2, saved(&[0, 1, 2, 9], &[])).is_none(), "沒有這片");
        assert!(Board::restore(2, 2, saved(&[0, 1, 2], &[&[5, 5, -1]])).is_none(), "負的編號");
    }

    /// 亂拿亂放之後，片數、組數還是對得起來
    #[test]
    fn random_play_keeps_the_books_straight() {
        let mut rng = Rng::new();
        let mut board = Board::scatter(7, 5, &mut rng);
        let mut turns = 0;
        while !board.done() {
            turns += 1;
            assert!(turns < 20_000, "拼不完");
            let piece = rng.below(35) as u32;
            // 有時候一次拿好幾組
            let mut hand = vec![piece];
            let more = if rng.chance(0.4) { rng.below(6) } else { 0 };
            hand.extend((0..more).map(|_| rng.below(35) as u32));
            let mut groups = std::collections::HashSet::new();
            hand.retain(|&p| board.group_of(p).is_some_and(|g| groups.insert(g)));
            if hand.first() != Some(&piece) {
                continue;
            }
            // 一半的時候往隨便一片的位移放，另一半亂放
            let (x, y) = match board.group_of(rng.below(35) as u32) {
                Some(other) if rng.chance(0.5) => board.at(other),
                _ if rng.chance(0.2) => (0, 0),
                _ => (rng.range(-6000.0, 6000.0) as i32, rng.range(-6000.0, 6000.0) as i32),
            };
            let before = board.joined();
            let dropped = board.drop(&hand, x, y, MIN_REACH, NOBODY);
            let gained: u32 = dropped.hits.iter().map(|h| h.j.len() as u32 + u32::from(h.lock)).sum();
            assert_eq!(board.joined() - before, gained);
            let saved = board.save();
            let count = saved.locked.len() + saved.groups.iter().map(|g| g.len() - 2).sum::<usize>();
            assert_eq!(count, 35);
            assert_eq!(saved.groups.len() as u32, 35 - board.joined());
        }
    }
}
