//! 光跡大亂鬥（派對房間，房間本身見 `party.rs`）。2～8 人，可以加電腦。
//!
//! 每個人是一個停不下來的光點，身後留下一條光跡，只能左轉或右轉，撞到牆或任何人的線（包括自己的）就出局。
//! 線每隔一陣子會斷一小段，可以鑽過去。有人出局時還活著的人各得一分；撞上你的線，你再多得一分（出局了也算）。
//! 時間久了場地會從四周往內縮，活著的只剩電腦時縮得更快。打滿幾回合，總分最高的贏。
//!
//! 移動和碰撞全部在伺服器算，固定每步 `STEP_MS`：收到轉彎就先補算到現在再轉（`advance`），所以不受 `TICK` 的格子影響。
//! 每個 `TICK` 用 `tick` 事件送所有人的頭，光跡就是這些點連起來的（畫不畫只在 `TICK` 的邊界換，兩邊畫出來才會一樣）。
//! 用戶端照來回時間（`Ping`）把每顆頭往前推算到「自己現在按的鍵送到伺服器的那一刻」。`view` 帶著整張圖，給中途進來的人。

use std::{collections::HashMap, sync::Arc, time::Duration};

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tokio::time::Instant;

use crate::{
    AppState,
    party::{Ctx, Parties, PartyGame, Rng, To},
};

type P = (f64, f64);

const STEP_MS: u64 = 8;
const STEP: f64 = 0.008;
/// 伺服器卡住的話，一次最多補算多久
const MAX_CATCH_UP: u64 = 400;

const RADIUS: f64 = 3.0;
/// 每秒最多轉幾弧度
const TURN: f64 = 2.9;
/// 每走多遠記一段線
const DOT: f64 = 3.0;
/// view 裡的線每多遠一點就好（畫出來差不到半格）
const COARSE: f64 = 11.0;

const READY_TIME: Duration = Duration::from_millis(3200);
const OVER_TIME: Duration = Duration::from_millis(3600);
/// 開打多久之後場地開始縮小
const SHRINK_AFTER: u64 = 40_000;
/// 每秒往內縮多少；活著的只剩電腦時快一點
const SHRINK: f64 = 5.0;
const SHRINK_FAST: f64 = 26.0;
/// 最小剩下多大
const SMALLEST: f64 = 90.0;

/// 道具：前面四種是給自己的，再來三種是整別人的，最後一種清空全場
const SLOW: usize = 0;
const THIN: usize = 1;
const GHOST: usize = 2;
const WARP: usize = 3;
const RUSH: usize = 4;
const FAT: usize = 5;
const MIRROR: usize = 6;
const WIPE: usize = 7;
const KINDS: usize = 8;
/// 效果持續幾毫秒（用戶端的 `types.ts` 有一份一樣的）
const LASTS: [u64; 7] = [5000, 8000, 3000, 9000, 4000, 6000, 4500];
const MAX_ITEMS: usize = 5;
const ITEM_REACH: f64 = 14.0;

pub const ROUND_CHOICES: [u8; 3] = [3, 5, 10];

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Pace {
    Slow,
    Normal,
    Fast,
}

impl Pace {
    fn speed(self) -> f64 {
        match self {
            Pace::Slow => 68.0,
            Pace::Normal => 88.0,
            Pace::Fast => 112.0,
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Options {
    pub rounds: u8,
    pub pace: Pace,
    pub items: bool,
}

impl Default for Options {
    fn default() -> Self {
        Self { rounds: 5, pace: Pace::Normal, items: true }
    }
}

fn round1(v: f64) -> f64 {
    (v * 10.0).round() / 10.0
}

/// 點到線段的距離
fn gap((x, y): P, a: P, b: P) -> f64 {
    let (dx, dy) = (b.0 - a.0, b.1 - a.1);
    let len = dx * dx + dy * dy;
    let k = if len > 0.0 { (((x - a.0) * dx + (y - a.1) * dy) / len).clamp(0.0, 1.0) } else { 0.0 };
    (x - a.0 - dx * k).hypot(y - a.1 - dy * k)
}

/// 一小段線；`far` 是主人走了多遠時畫的（才不會撞到自己剛畫的）
#[derive(Clone, Copy, Debug)]
struct Dot {
    a: P,
    b: P,
    r: f64,
    owner: usize,
    far: f64,
}

const CELL: f64 = 16.0;
/// 查詢的人最粗有多粗：線段先登記到這麼遠的格子，查的時候只看一格
const WIDEST: f64 = 9.0;

struct Lines {
    cols: usize,
    dots: Vec<Dot>,
    cells: Vec<Vec<u32>>,
}

impl Lines {
    fn new(size: f64) -> Self {
        let cols = (size / CELL).ceil() as usize + 1;
        Self { cols, dots: Vec::new(), cells: vec![Vec::new(); cols * cols] }
    }

    fn cell(&self, v: f64) -> usize {
        ((v.max(0.0) / CELL) as usize).min(self.cols - 1)
    }

    fn add(&mut self, dot: Dot) {
        let reach = dot.r + WIDEST;
        let id = self.dots.len() as u32;
        for cy in self.cell(dot.a.1.min(dot.b.1) - reach)..=self.cell(dot.a.1.max(dot.b.1) + reach) {
            for cx in self.cell(dot.a.0.min(dot.b.0) - reach)..=self.cell(dot.a.0.max(dot.b.0) + reach) {
                self.cells[cy * self.cols + cx].push(id);
            }
        }
        self.dots.push(dot);
    }

    fn clear(&mut self) {
        self.dots.clear();
        self.cells.iter_mut().for_each(Vec::clear);
    }

    /// 半徑 `r` 的光點在這裡會撞到誰的線；`seat` 走了 `far` 遠，自己剛畫的不算
    fn hit(&self, at: P, r: f64, seat: usize, far: f64) -> Option<usize> {
        let cell = &self.cells[self.cell(at.1) * self.cols + self.cell(at.0)];
        cell.iter().map(|&i| &self.dots[i as usize]).find_map(|d| {
            let fresh = d.owner == seat && far - d.far < (r + d.r) * 2.5 + 4.0;
            // 擦邊不算
            (!fresh && gap(at, d.a, d.b) < r + d.r - 0.8).then_some(d.owner)
        })
    }
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Persona {
    Hunter,
    Greedy,
    Straight,
    Clumsy,
}

const BOT_PERSONAS: [(Persona, &str); 4] = [
    (Persona::Greedy, "貪吃蛇"),
    (Persona::Straight, "直線狂"),
    (Persona::Hunter, "包圍王"),
    (Persona::Clumsy, "手殘黨"),
];

impl Persona {
    fn of_bot(name: &str, pid: u32) -> Self {
        BOT_PERSONAS
            .iter()
            .find(|(_, n)| name.starts_with(*n))
            .map_or(BOT_PERSONAS[pid as usize % BOT_PERSONAS.len()].0, |(p, _)| *p)
    }

    /// （多久想一次（毫秒）, 往前看幾秒）
    fn brain(self) -> (u64, f64) {
        match self {
            Persona::Hunter => (90, 2.3),
            Persona::Greedy => (120, 1.9),
            Persona::Straight => (130, 1.9),
            Persona::Clumsy => (210, 1.1),
        }
    }
}

#[derive(Clone, Debug)]
struct Head {
    at: P,
    a: f64,
    /// 按著的方向：-1 左、0 直走、1 右
    turn: i8,
    alive: bool,
    far: f64,
    /// 上一段線畫到哪
    mark: P,
    drawing: bool,
    /// 走到多遠時換成斷開／接上
    flip: f64,
    broken: bool,
    /// 每種效果到什麼時候（`clock`）
    fx: [u64; LASTS.len()],
}

impl Head {
    fn has(&self, kind: usize, clock: u64) -> bool {
        self.fx[kind] > clock
    }

    fn radius(&self, clock: u64) -> f64 {
        match (self.has(THIN, clock), self.has(FAT, clock)) {
            (true, false) => RADIUS * 0.5,
            (false, true) => RADIUS * 2.3,
            _ => RADIUS,
        }
    }

    fn speed(&self, base: f64, clock: u64) -> f64 {
        let slow = if self.has(SLOW, clock) { 0.6 } else { 1.0 };
        let rush = if self.has(RUSH, clock) { 1.6 } else { 1.0 };
        base * slow * rush
    }

    fn turning(&self, clock: u64) -> f64 {
        f64::from(if self.has(MIRROR, clock) { -self.turn } else { self.turn })
    }

    /// 效果、有沒有在畫、往哪邊轉，合成一個數字
    fn flags(&self, clock: u64) -> u32 {
        let fx: u32 = (0..LASTS.len()).filter(|&k| self.has(k, clock)).map(|k| 1 << k).sum();
        fx | u32::from(self.drawing) << 7 | ((self.turning(clock) + 1.0) as u32) << 8
    }

    fn wire(&self, clock: u64) -> Value {
        if !self.alive {
            return Value::Null;
        }
        let a = (self.a.rem_euclid(std::f64::consts::TAU) * 1000.0).round() / 1000.0;
        json!([round1(self.at.0), round1(self.at.1), a, self.flags(clock)])
    }
}

#[derive(Clone, Copy, Debug)]
struct Item {
    id: u32,
    kind: usize,
    at: P,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
enum Stage {
    /// 看清楚自己在哪
    Ready,
    Play,
    /// 這回合結束
    Over,
    End,
}

#[derive(Clone, Copy, Default, Debug)]
struct Totals {
    wins: u32,
}

pub struct Trails {
    options: Options,
    pids: Vec<u32>,
    names: Vec<String>,
    bots: Vec<bool>,
    online: Vec<bool>,
    personas: Vec<Persona>,
    stage: Stage,
    stage_at: Instant,
    next_at: Option<Instant>,
    /// `clock` 從這裡起算
    origin: Instant,
    /// 算到哪了（毫秒）
    clock: u64,
    /// 這回合什麼時候開打（`clock`）
    began: u64,
    round: u32,
    size: f64,
    /// 四周往內縮了多少
    inset: f64,
    heads: Vec<Head>,
    lines: Lines,
    /// 每個人的線，給 view：每一筆是 [半徑, x, y, x, y…]
    strokes: Vec<Vec<Vec<f64>>>,
    items: Vec<Item>,
    next_item: u64,
    item_id: u32,
    scores: Vec<u32>,
    gained: Vec<u32>,
    /// 出局的順序
    fallen: Vec<usize>,
    think_at: Vec<u64>,
    offline_since: Vec<Option<Instant>>,
    winners: Vec<usize>,
    totals: HashMap<u32, Totals>,
    game: u32,
}

impl Trails {
    fn n(&self) -> usize {
        self.pids.len()
    }

    fn since(&self, now: Instant) -> u64 {
        now.saturating_duration_since(self.origin).as_millis() as u64
    }

    fn go(&mut self, stage: Stage, wait: Option<Duration>, ctx: &mut Ctx) {
        self.stage = stage;
        self.stage_at = ctx.now;
        self.next_at = wait.map(|w| ctx.now + w);
        ctx.changed();
    }

    fn start_round(&mut self, ctx: &mut Ctx) {
        let n = self.n();
        self.round += 1;
        self.size = match n {
            2 | 3 => 420.0,
            4 | 5 => 500.0,
            _ => 580.0,
        };
        self.inset = 0.0;
        self.lines = Lines::new(self.size);
        self.strokes = vec![Vec::new(); n];
        self.items.clear();
        self.gained.fill(0);
        self.fallen.clear();
        self.clock = self.since(ctx.now);
        // 繞著中心站一圈，面向旁邊，免得一開打就撞在一起
        let mid = self.size / 2.0;
        let start = ctx.rng.range(0.0, std::f64::consts::TAU);
        let way = if ctx.rng.chance(0.5) { 1.0 } else { -1.0 };
        let mut order: Vec<usize> = (0..n).collect();
        crate::party::shuffle(ctx.rng, &mut order);
        self.heads = vec![
            Head {
                at: (mid, mid),
                a: 0.0,
                turn: 0,
                alive: true,
                far: 0.0,
                mark: (mid, mid),
                drawing: false,
                flip: 0.0,
                broken: false,
                fx: [0; LASTS.len()],
            };
            n
        ];
        for (i, &s) in order.iter().enumerate() {
            let turn = start + std::f64::consts::TAU * i as f64 / n as f64;
            let far = self.size * ctx.rng.range(0.27, 0.35);
            let head = &mut self.heads[s];
            head.at = (mid + turn.cos() * far, mid + turn.sin() * far);
            head.mark = head.at;
            head.a = turn + way * (std::f64::consts::FRAC_PI_2 + ctx.rng.range(0.1, 0.7));
            head.flip = ctx.rng.range(120.0, 260.0);
        }
        self.go(Stage::Ready, Some(READY_TIME), ctx);
    }

    fn start_play(&mut self, ctx: &mut Ctx) {
        self.clock = self.since(ctx.now);
        self.began = self.clock;
        self.next_item = self.clock + 2500;
        for s in 0..self.n() {
            self.heads[s].drawing = true;
            self.open_stroke(s);
            self.think_at[s] = self.clock + ctx.rng.below(150) as u64;
        }
        self.go(Stage::Play, None, ctx);
    }

    fn open_stroke(&mut self, s: usize) {
        let head = &mut self.heads[s];
        head.mark = head.at;
        self.strokes[s].push(vec![head.radius(self.clock), round1(head.at.0), round1(head.at.1)]);
    }

    /// 把上一段線到現在這裡畫下來
    fn ink(&mut self, s: usize) {
        let head = &mut self.heads[s];
        let r = head.radius(self.clock);
        self.lines.add(Dot { a: head.mark, b: head.at, r, owner: s, far: head.far });
        head.mark = head.at;
        let at = [round1(head.at.0), round1(head.at.1)];
        let Some(stroke) = self.strokes[s].last_mut() else { return };
        if (stroke[0] - r).abs() > 0.1 {
            // 粗細變了，另起一筆
            stroke.extend(at);
            self.strokes[s].push(vec![r, at[0], at[1]]);
            return;
        }
        let k = stroke.len();
        if (stroke[k - 2] - at[0]).hypot(stroke[k - 1] - at[1]) >= COARSE {
            stroke.extend(at);
        }
    }

    fn close_stroke(&mut self, s: usize) {
        let at = self.heads[s].at;
        if let Some(stroke) = self.strokes[s].last_mut() {
            stroke.extend([round1(at.0), round1(at.1)]);
        }
    }

    /// 算到現在
    fn advance(&mut self, ctx: &mut Ctx) {
        let target = self.since(ctx.now);
        self.clock = self.clock.max(target.saturating_sub(MAX_CATCH_UP));
        while self.stage == Stage::Play && self.clock + STEP_MS <= target {
            self.clock += STEP_MS;
            self.step(ctx);
        }
    }

    fn step(&mut self, ctx: &mut Ctx) {
        let clock = self.clock;
        let humans = (0..self.n()).any(|s| !self.bots[s] && self.online[s]);
        let human_alive = (0..self.n()).any(|s| !self.bots[s] && self.online[s] && self.heads[s].alive);
        // 真人都出局了：不要讓大家乾等電腦
        let rate = if humans && !human_alive {
            SHRINK_FAST
        } else if clock - self.began > SHRINK_AFTER {
            SHRINK
        } else {
            0.0
        };
        self.inset = (self.inset + rate * STEP).min((self.size - SMALLEST) / 2.0);
        let base = self.options.pace.speed();
        let mut dead: Vec<(usize, Option<usize>)> = Vec::new();
        for s in 0..self.n() {
            if !self.heads[s].alive {
                continue;
            }
            let (lo, hi) = (self.inset, self.size - self.inset);
            let head = &mut self.heads[s];
            let r = head.radius(clock);
            let v = head.speed(base, clock);
            head.a += head.turning(clock) * TURN * STEP;
            head.at.0 += head.a.cos() * v * STEP;
            head.at.1 += head.a.sin() * v * STEP;
            head.far += v * STEP;
            let at = head.at;
            if at.0 < lo + r || at.1 < lo + r || at.0 > hi - r || at.1 > hi - r {
                if !head.has(WARP, clock) {
                    dead.push((s, None));
                    continue;
                }
                // 穿牆：整顆出去了才從另一邊出來，線在牆邊斷開
                let wrap = |v: f64| {
                    if v < lo {
                        v + (hi - lo)
                    } else if v > hi {
                        v - (hi - lo)
                    } else {
                        v
                    }
                };
                let to = (wrap(at.0), wrap(at.1));
                if to != at {
                    if head.drawing {
                        self.close_stroke(s);
                    }
                    self.heads[s].at = to;
                    if self.heads[s].drawing {
                        self.open_stroke(s);
                    }
                }
            }
            let head = &self.heads[s];
            if !head.has(GHOST, clock)
                && let Some(owner) = self.lines.hit(head.at, r, s, head.far)
            {
                dead.push((s, Some(owner)));
                continue;
            }
            if head.drawing && (head.at.0 - head.mark.0).hypot(head.at.1 - head.mark.1) >= DOT {
                self.ink(s);
            }
            self.pick_up(s, ctx);
        }
        if !dead.is_empty() {
            self.bury(&dead, ctx);
        }
    }

    fn bury(&mut self, dead: &[(usize, Option<usize>)], ctx: &mut Ctx) {
        for &(s, _) in dead {
            self.heads[s].alive = false;
            if self.heads[s].drawing {
                self.close_stroke(s);
            }
            self.fallen.push(s);
        }
        let alive: Vec<usize> = (0..self.n()).filter(|&s| self.heads[s].alive).collect();
        for &(s, by) in dead {
            for &a in &alive {
                self.score(a, 1);
            }
            if let Some(k) = by.filter(|&k| k != s) {
                self.score(k, 1);
            }
            let at = self.heads[s].at;
            ctx.emit(To::All, json!({ "type": "dead", "seat": s, "by": by, "x": round1(at.0), "y": round1(at.1) }));
        }
        ctx.changed();
        if alive.len() <= 1 {
            self.end_round(ctx);
        }
    }

    fn score(&mut self, s: usize, points: u32) {
        self.scores[s] += points;
        self.gained[s] += points;
    }

    fn end_round(&mut self, ctx: &mut Ctx) {
        if self.round < u32::from(self.options.rounds) {
            self.go(Stage::Over, Some(OVER_TIME), ctx);
            return;
        }
        let best = self.scores.iter().copied().max().unwrap_or(0);
        self.winners = (0..self.n()).filter(|&s| self.scores[s] == best).collect();
        for &w in &self.winners {
            self.totals.entry(self.pids[w]).or_default().wins += 1;
        }
        let names: Vec<&str> = self.winners.iter().map(|&w| self.names[w].as_str()).collect();
        ctx.announce(To::All, format!("{} 以 {best} 分贏了這局！", names.join("、")), "ok");
        self.go(Stage::End, None, ctx);
    }

    // ---- 道具 ----

    fn pick_up(&mut self, s: usize, ctx: &mut Ctx) {
        let head = &self.heads[s];
        let reach = ITEM_REACH + head.radius(self.clock);
        let at = head.at;
        let Some(i) = self.items.iter().position(|it| (it.at.0 - at.0).hypot(it.at.1 - at.1) < reach) else { return };
        let item = self.items.swap_remove(i);
        let until = LASTS.get(item.kind).map(|ms| self.clock + ms);
        match (item.kind, until) {
            (SLOW..=WARP, Some(until)) => self.heads[s].fx[item.kind] = until,
            (RUSH..=MIRROR, Some(until)) => {
                for t in (0..self.n()).filter(|&t| t != s) {
                    self.heads[t].fx[item.kind] = until;
                }
            }
            _ => {
                self.lines.clear();
                self.strokes.iter_mut().for_each(Vec::clear);
                for t in 0..self.n() {
                    if self.heads[t].alive && self.heads[t].drawing {
                        self.open_stroke(t);
                    }
                }
            }
        }
        ctx.emit(To::All, json!({ "type": "got", "id": item.id, "seat": s, "kind": item.kind, "until": until }));
    }

    fn spawn_item(&mut self, ctx: &mut Ctx) {
        self.next_item = self.clock + ctx.rng.range(2200.0, 4200.0) as u64;
        if self.items.len() >= MAX_ITEMS {
            return;
        }
        let (lo, hi) = (self.inset + 30.0, self.size - self.inset - 30.0);
        if hi <= lo {
            return;
        }
        for _ in 0..12 {
            let at = (ctx.rng.range(lo, hi), ctx.rng.range(lo, hi));
            let crowded = self.heads.iter().any(|h| h.alive && (h.at.0 - at.0).hypot(h.at.1 - at.1) < 60.0)
                || self.items.iter().any(|i| (i.at.0 - at.0).hypot(i.at.1 - at.1) < 50.0)
                || self.lines.hit(at, WIDEST, usize::MAX, 0.0).is_some();
            if crowded {
                continue;
            }
            // 清空全場比較少出現，線太少時沒意思
            let mut kind = ctx.rng.below(KINDS);
            if kind == WIPE && self.lines.dots.len() < 250 {
                kind = ctx.rng.below(WIPE);
            }
            let item = Item { id: self.item_id, kind, at };
            self.item_id += 1;
            self.items.push(item);
            ctx.emit(
                To::All,
                json!({ "type": "item", "id": item.id, "kind": kind, "x": round1(at.0), "y": round1(at.1) }),
            );
            return;
        }
    }

    // ---- 電腦 ----

    /// 先往 `turn` 轉 `hold` 秒再直走，可以活幾秒（最多 `horizon`）；路過 `want` 附近的話也回報多近
    fn explore(&self, s: usize, turn: f64, hold: f64, horizon: f64, want: Option<P>) -> (f64, f64) {
        const DT: f64 = 0.03;
        let head = &self.heads[s];
        let clock = self.clock;
        let base = self.options.pace.speed();
        let (v, r) = (head.speed(base, clock), head.radius(clock));
        let (mut at, mut a, mut far, mut t) = (head.at, head.a, head.far, 0.0);
        let mut near = f64::INFINITY;
        let ghost = head.fx[GHOST].saturating_sub(clock) as f64 / 1000.0;
        let warp = head.has(WARP, clock);
        let squeeze = if clock - self.began > SHRINK_AFTER { SHRINK } else { 0.0 };
        let others: Vec<(P, P, f64)> = (0..self.n())
            .filter(|&o| o != s && self.heads[o].alive)
            .map(|o| {
                let h = &self.heads[o];
                let ov = h.speed(base, clock);
                (h.at, (h.a.cos() * ov, h.a.sin() * ov), h.radius(clock))
            })
            .collect();
        while t < horizon {
            t += DT;
            if t <= hold {
                a += turn * TURN * DT;
            }
            at = (at.0 + a.cos() * v * DT, at.1 + a.sin() * v * DT);
            far += v * DT;
            let (lo, hi) = (self.inset + squeeze * t + r + 1.5, self.size - self.inset - squeeze * t - r - 1.5);
            if at.0 < lo || at.1 < lo || at.0 > hi || at.1 > hi {
                if warp {
                    // 穿過去之後看不準，當作還好
                    return (horizon.min(t + 0.8), near);
                }
                return (t, near);
            }
            if t > ghost && self.lines.hit(at, r + 1.6, s, far).is_some() {
                return (t, near);
            }
            // 別人往前直走會畫出來的線
            for &(p, step, or) in &others {
                let ahead = (p.0 + step.0 * t, p.1 + step.1 * t);
                if t < 1.2 && gap(at, p, ahead) < r + or + 2.0 {
                    return (t, near);
                }
            }
            if let Some(w) = want {
                near = near.min((w.0 - at.0).hypot(w.1 - at.1) + t * 12.0);
            }
        }
        (horizon, near)
    }

    fn think(&self, s: usize, persona: Persona, rng: &mut Rng) -> i8 {
        let head = &self.heads[s];
        let (_, horizon) = persona.brain();
        let away = |p: P| (p.0 - head.at.0).hypot(p.1 - head.at.1);
        // 想去的地方：道具，或別人前面
        let item = self.items.iter().map(|i| i.at).min_by(|a, b| away(*a).total_cmp(&away(*b)));
        let prey = (0..self.n())
            .filter(|&o| o != s && self.heads[o].alive)
            .map(|o| {
                let h = &self.heads[o];
                (h.at.0 + h.a.cos() * 75.0, h.at.1 + h.a.sin() * 75.0)
            })
            .min_by(|a, b| away(*a).total_cmp(&away(*b)));
        let (want, pull) = match persona {
            Persona::Hunter => (prey.filter(|p| away(*p) < 190.0).or(item), 0.35),
            Persona::Greedy => (item, 0.55),
            Persona::Straight => (item.filter(|p| away(*p) < 90.0), 0.2),
            Persona::Clumsy => (item, 0.3),
        };
        let mut best = (f64::MIN, 0i8);
        for (turn, hold) in [
            (0i8, 0.0),
            (-1, 0.12),
            (1, 0.12),
            (-1, 0.3),
            (1, 0.3),
            (-1, 0.55),
            (1, 0.55),
            (-1, 0.9),
            (1, 0.9),
            (-1, 1.5),
            (1, 1.5),
        ] {
            let (alive, near) = self.explore(s, f64::from(turn), hold, horizon, want);
            let mut score = alive;
            if near.is_finite() {
                score += pull * (1.0 - (near / 200.0).min(1.0));
            }
            if turn != 0 {
                score -= if persona == Persona::Straight { 0.12 } else { 0.04 };
            }
            score += rng.range(0.0, if persona == Persona::Clumsy { 0.35 } else { 0.05 });
            if score > best.0 {
                best = (score, turn);
            }
        }
        // 被指令弄反的時候，厲害的會記得反著按
        let confused = head.has(MIRROR, self.clock) && persona != Persona::Clumsy;
        if confused { -best.1 } else { best.1 }
    }
}

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Action {
    /// 開始往左（-1）、往右（1）轉，或放開（0）
    Turn { dir: i8 },
    /// 對時：回 `{type:"pong", t, clock}`
    Ping { t: f64 },
}

impl PartyGame for Trails {
    const ID: &'static str = "trails";
    const MIN_PLAYERS: usize = 2;
    const MAX_PLAYERS: usize = 8;
    const MAX_BOTS: usize = 7;
    const TICK: Duration = Duration::from_millis(32);
    const MSGS_PER_SEC: u32 = 60;

    type Options = Options;
    type Action = Action;

    fn rooms(state: &AppState) -> &Arc<Parties<Self>> {
        &state.trails
    }

    fn check_options(options: Options) -> Result<Options, String> {
        if !ROUND_CHOICES.contains(&options.rounds) {
            return Err("只能打 3、5 或 10 回合".into());
        }
        Ok(options)
    }

    fn start(options: &Options, previous: Option<&Self>, ctx: &mut Ctx) -> Self {
        let n = ctx.seats.len();
        let mut game = Self {
            options: options.clone(),
            pids: ctx.seats.iter().map(|s| s.pid).collect(),
            names: ctx.seats.iter().map(|s| s.name.clone()).collect(),
            bots: ctx.seats.iter().map(|s| s.bot).collect(),
            online: ctx.seats.iter().map(|s| s.online).collect(),
            personas: ctx.seats.iter().map(|s| Persona::of_bot(&s.name, s.pid)).collect(),
            stage: Stage::Ready,
            stage_at: ctx.now,
            next_at: None,
            origin: ctx.now,
            clock: 0,
            began: 0,
            round: 0,
            size: 0.0,
            inset: 0.0,
            heads: Vec::new(),
            lines: Lines::new(1.0),
            strokes: Vec::new(),
            items: Vec::new(),
            next_item: 0,
            item_id: 0,
            scores: vec![0; n],
            gained: vec![0; n],
            fallen: Vec::new(),
            think_at: vec![0; n],
            offline_since: vec![None; n],
            winners: Vec::new(),
            totals: previous.map(|p| p.totals.clone()).unwrap_or_default(),
            game: previous.map_or(1, |p| p.game + 1),
        };
        ctx.system(To::All, format!("第 {} 局開始：打 {} 回合，活得越久分數越高", game.game, options.rounds));
        game.start_round(ctx);
        game
    }

    fn act(&mut self, seat: usize, action: Action, ctx: &mut Ctx) -> Result<(), String> {
        match action {
            Action::Turn { dir } => {
                self.advance(ctx);
                if let Some(head) = self.heads.get_mut(seat) {
                    head.turn = dir.signum();
                }
            }
            Action::Ping { t } => {
                let clock = self.since(ctx.now);
                ctx.emit(To::Seat(seat), json!({ "type": "pong", "t": t, "clock": clock }));
            }
        }
        // 有人出局時 `bury` 會標記 changed，照樣會重送
        ctx.quiet();
        Ok(())
    }

    fn tick(&mut self, ctx: &mut Ctx) {
        match self.stage {
            Stage::Ready if self.next_at.is_some_and(|t| ctx.now >= t) => self.start_play(ctx),
            Stage::Over if self.next_at.is_some_and(|t| ctx.now >= t) => self.start_round(ctx),
            Stage::Play => {
                self.advance(ctx);
                let clock = self.clock;
                let heads: Vec<Value> = self.heads.iter().map(|h| h.wire(clock)).collect();
                let mut event = json!({ "type": "tick", "at": clock, "h": heads });
                if self.inset > 0.0 {
                    event["b"] = json!(round1(self.inset));
                }
                ctx.emit(To::All, event);
                if self.stage != Stage::Play {
                    return;
                }
                // 畫不畫只在這裡換，用戶端連起來的線才會一樣
                for s in 0..self.n() {
                    let head = &mut self.heads[s];
                    if !head.alive {
                        continue;
                    }
                    if head.far >= head.flip {
                        head.broken = !head.broken;
                        let r = head.radius(clock);
                        head.flip = head.far + if head.broken { 16.0 + 4.0 * r } else { ctx.rng.range(150.0, 320.0) };
                    }
                    let draw = !head.broken && !head.has(GHOST, clock);
                    if draw != head.drawing {
                        head.drawing = draw;
                        if draw {
                            self.open_stroke(s);
                        } else {
                            self.ink(s);
                            self.close_stroke(s);
                        }
                    }
                }
                let (lo, hi) = (self.inset + 6.0, self.size - self.inset - 6.0);
                let gone: Vec<u32> = self
                    .items
                    .iter()
                    .filter(|i| i.at.0 < lo || i.at.1 < lo || i.at.0 > hi || i.at.1 > hi)
                    .map(|i| i.id)
                    .collect();
                for id in gone {
                    self.items.retain(|i| i.id != id);
                    ctx.emit(To::All, json!({ "type": "gone", "id": id }));
                }
                if self.options.items && clock >= self.next_item {
                    self.spawn_item(ctx);
                }
                for s in 0..self.n() {
                    let gone = self.offline_since[s].is_some_and(|t| ctx.now.duration_since(t).as_millis() > 1500);
                    if !self.heads[s].alive || !(self.bots[s] || gone) || clock < self.think_at[s] {
                        continue;
                    }
                    let persona = self.personas[s];
                    self.think_at[s] = clock + persona.brain().0;
                    let turn = self.think(s, persona, ctx.rng);
                    self.heads[s].turn = turn;
                }
            }
            _ => {}
        }
    }

    fn presence(&mut self, seat: usize, online: bool, ctx: &mut Ctx) {
        self.online[seat] = online;
        self.offline_since[seat] = (!online).then_some(ctx.now);
        if let Some(head) = self.heads.get_mut(seat) {
            head.turn = 0;
        }
        ctx.changed();
    }

    fn view(&self, seat: Option<usize>, now: Instant) -> Value {
        let ms = |t: Instant| t.saturating_duration_since(now).as_millis() as u64;
        let seats: Vec<Value> = (0..self.n())
            .map(|s| {
                json!({
                    "online": self.online[s],
                    "alive": self.heads[s].alive,
                    "score": self.scores[s],
                    "gained": self.gained[s],
                    "wins": self.totals.get(&self.pids[s]).map_or(0, |t| t.wins),
                    "fx": self.heads[s].fx,
                })
            })
            .collect();
        // 畫到一半的那筆補上現在的位置
        let trails: Vec<Vec<Vec<f64>>> = (0..self.n())
            .map(|s| {
                let mut strokes = self.strokes[s].clone();
                let head = &self.heads[s];
                if let Some(last) = strokes.last_mut().filter(|_| head.alive && head.drawing) {
                    last.extend([round1(head.at.0), round1(head.at.1)]);
                }
                strokes
            })
            .collect();
        json!({
            "stage": self.stage,
            "stageMs": now.saturating_duration_since(self.stage_at).as_millis() as u64,
            "clock": self.since(now),
            // `heads`、`trails` 是這個時間的樣子
            "at": self.clock,
            "began": self.began,
            "game": self.game,
            "round": self.round,
            "options": self.options,
            "you": seat,
            "size": self.size,
            "inset": round1(self.inset),
            "speed": self.options.pace.speed(),
            "seats": seats,
            "heads": self.heads.iter().map(|h| h.wire(self.clock)).collect::<Vec<_>>(),
            "trails": trails,
            "items": self.items.iter().map(|i| json!([i.id, i.kind, round1(i.at.0), round1(i.at.1)])).collect::<Vec<_>>(),
            "winners": self.winners,
            "nextIn": self.next_at.map(ms),
        })
    }

    fn finished(&self) -> bool {
        self.stage == Stage::End
    }

    fn bot_name(n: usize) -> String {
        BOT_PERSONAS[(n - 1) % BOT_PERSONAS.len()].1.to_owned()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::party::{Outbox, SeatInfo, test_ctx};

    struct Table {
        g: Trails,
        seats: Vec<SeatInfo>,
        rng: Rng,
        now: Instant,
        out: Outbox,
    }

    impl Table {
        fn new(humans: usize, bots: usize, options: Options) -> Self {
            let seats: Vec<SeatInfo> = (0..humans + bots)
                .map(|i| {
                    let bot = i >= humans;
                    let name = if bot { Trails::bot_name(i - humans + 1) } else { format!("P{i}") };
                    SeatInfo { pid: i as u32 + 1, name, bot, online: true }
                })
                .collect();
            let mut rng = Rng::new();
            let now = Instant::now();
            let mut out = Outbox::default();
            let g = Trails::start(&options, None, &mut test_ctx(now, &mut rng, &seats, &mut out));
            Self { g, seats, rng, now, out }
        }

        /// 開打，沒有道具、線不會斷；每個人放在指定的位置和方向
        fn playing(places: &[(P, f64)]) -> Self {
            let mut t = Self::new(places.len(), 0, Options { items: false, ..Options::default() });
            t.wait(READY_TIME.as_millis() as u64);
            assert_eq!(t.g.stage, Stage::Play);
            for (s, &(at, a)) in places.iter().enumerate() {
                let head = &mut t.g.heads[s];
                (head.at, head.mark, head.a, head.flip) = (at, at, a, 1e9);
            }
            t
        }

        fn with<R>(&mut self, f: impl FnOnce(&mut Trails, &mut Ctx) -> R) -> R {
            self.out = Outbox::default();
            let mut ctx = test_ctx(self.now, &mut self.rng, &self.seats, &mut self.out);
            f(&mut self.g, &mut ctx)
        }

        fn wait(&mut self, ms: u64) {
            self.now += Duration::from_millis(ms);
            self.with(|g, ctx| g.tick(ctx));
        }

        /// 一格一格走
        fn run(&mut self, ms: u64) {
            for _ in 0..ms / 32 {
                self.wait(32);
            }
        }

        fn turn(&mut self, seat: usize, dir: i8) {
            self.with(|g, ctx| g.act(seat, Action::Turn { dir }, ctx)).unwrap();
        }
    }

    const EAST: f64 = 0.0;
    const NORTH: f64 = -std::f64::consts::FRAC_PI_2;

    #[test]
    fn walls_kill_and_survivors_score() {
        let mut t = Table::playing(&[((380.0, 200.0), EAST), ((60.0, 300.0), EAST), ((60.0, 100.0), EAST)]);
        t.run(640);
        assert_eq!((t.g.heads[0].alive, t.g.scores.clone()), (false, vec![0, 1, 1]));
        assert_eq!(t.g.stage, Stage::Play, "還有兩個人");
        let v = t.g.view(None, t.now);
        assert_eq!((v["seats"][0]["alive"].as_bool(), v["heads"][0].is_null()), (Some(false), true));
    }

    #[test]
    fn crossing_a_line_credits_its_owner() {
        let mut t = Table::playing(&[((100.0, 200.0), EAST), ((200.0, 330.0), NORTH)]);
        t.run(2000);
        assert!(t.g.heads[0].alive && !t.g.heads[1].alive);
        assert_eq!(t.g.scores, [2, 0], "活著一分、撞上他的線再一分");
        assert_eq!(t.g.stage, Stage::Over);
        let y = t.g.heads[1].at.1;
        assert!((203.0..207.5).contains(&y), "碰到線的邊緣就停：{y}");
        t.wait(OVER_TIME.as_millis() as u64);
        assert_eq!((t.g.stage, t.g.round), (Stage::Ready, 2));
        assert!(t.g.heads.iter().all(|h| h.alive) && t.g.lines.dots.is_empty());
    }

    #[test]
    fn holding_a_turn_hits_your_own_tail() {
        let mut t = Table::playing(&[((200.0, 200.0), EAST), ((60.0, 380.0), EAST)]);
        t.turn(0, -1);
        t.run(1900);
        assert!(t.g.heads[0].alive, "一圈還沒繞完");
        t.run(700);
        assert!(!t.g.heads[0].alive);
        assert_eq!(t.g.scores, [0, 1], "撞自己的線不會幫自己加分");
    }

    #[test]
    fn gaps_let_you_through() {
        let mut t = Table::playing(&[((100.0, 200.0), EAST), ((200.0, 330.0), NORTH)]);
        // 剛好在 x = 190～215 斷開
        t.g.heads[0].flip = 88.0;
        t.run(2300);
        assert!(t.g.heads[1].alive, "鑽過去了");
        assert!(t.g.heads[1].at.1 < 190.0);
        assert!(t.g.strokes[0].len() >= 2);
    }

    #[test]
    fn turns_apply_at_the_moment_they_arrive() {
        let (mut early, mut late) = (Table::playing(&[((200.0, 200.0), EAST), ((60.0, 380.0), EAST)]), None);
        for wait in [8, 24] {
            let mut t = Table::playing(&[((200.0, 200.0), EAST), ((60.0, 380.0), EAST)]);
            t.now += Duration::from_millis(wait);
            t.turn(0, 1);
            t.now += Duration::from_millis(320 - wait);
            t.with(|g, ctx| g.tick(ctx));
            if wait == 8 { early = t } else { late = Some(t) }
        }
        let (a, b) = (early.g.heads[0].a, late.unwrap().g.heads[0].a);
        assert!((a - b - 0.016 * TURN).abs() < 1e-9, "差兩步：{a} {b}");
    }

    #[test]
    fn ghosts_pass_lines_and_warps_pass_walls() {
        let mut t = Table::playing(&[((100.0, 200.0), EAST), ((200.0, 330.0), NORTH), ((60.0, 390.0), EAST)]);
        let clock = t.g.clock;
        t.g.heads[1].fx[GHOST] = clock + 2500;
        t.g.heads[0].fx[WARP] = clock + 9000;
        t.run(2000);
        assert!(t.g.heads[1].alive && t.g.heads[1].at.1 < 190.0);
        t.g.heads[1].at = (300.0, 60.0);
        t.g.heads[1].a = NORTH + 3.0;
        t.run(1900);
        assert!(t.g.heads[0].alive, "從右邊穿到左邊");
        assert!(t.g.heads[0].at.0 < 100.0, "{:?}", t.g.heads[0].at);
    }

    #[test]
    fn items_help_you_or_bother_others() {
        let mut t = Table::playing(&[((100.0, 200.0), EAST), ((60.0, 330.0), EAST)]);
        t.run(500);
        for (id, kind) in [THIN, MIRROR, RUSH, WIPE].into_iter().enumerate() {
            let at = t.g.heads[0].at;
            t.g.items.push(Item { id: id as u32, kind, at });
            t.wait(32);
        }
        assert!(t.g.items.is_empty());
        let clock = t.g.clock;
        assert!(t.g.heads[0].has(THIN, clock) && !t.g.heads[1].has(THIN, clock));
        assert!(t.g.heads[1].has(MIRROR, clock) && !t.g.heads[0].has(MIRROR, clock));
        assert!(t.g.heads[1].speed(100.0, clock) > 150.0);
        assert!(t.g.lines.dots.len() < 6, "清空了");
        t.g.heads[1].turn = 1;
        let a = t.g.heads[1].a;
        t.wait(32);
        assert!(t.g.heads[1].a < a, "右轉變左轉");
    }

    #[test]
    fn the_arena_shrinks_faster_without_humans() {
        let mut t = Table::new(1, 3, Options { items: false, ..Options::default() });
        t.wait(READY_TIME.as_millis() as u64);
        t.run(320);
        assert_eq!(t.g.inset, 0.0);
        t.g.heads[0].at = (-5.0, 100.0);
        t.run(320);
        assert!(!t.g.heads[0].alive);
        assert!(t.g.inset > 5.0, "{}", t.g.inset);
    }

    #[test]
    fn late_joiners_get_the_whole_picture() {
        let mut t = Table::playing(&[((100.0, 200.0), EAST), ((60.0, 330.0), EAST)]);
        t.run(1500);
        let v = t.g.view(None, t.now);
        let stroke: Vec<f64> = v["trails"][0].as_array().unwrap().last().unwrap().as_array().unwrap()[1..]
            .iter()
            .map(|p| p.as_f64().unwrap())
            .collect();
        assert!(stroke.len() < 40, "只留需要的點：{}", stroke.len());
        let head = &v["heads"][0];
        assert_eq!(stroke[stroke.len() - 2..], [head[0].as_f64().unwrap(), head[1].as_f64().unwrap()]);
    }

    #[test]
    fn pings_answer_only_the_sender() {
        let mut t = Table::playing(&[((100.0, 200.0), EAST), ((60.0, 330.0), EAST)]);
        t.with(|g, ctx| g.act(1, Action::Ping { t: 12.5 }, ctx)).unwrap();
        let (to, pong) = &t.out.events()[0];
        assert!(matches!(to, To::Seat(1)));
        assert_eq!((pong["t"].as_f64(), pong["clock"].as_u64()), (Some(12.5), Some(t.g.since(t.now))));
    }

    /// 只有電腦的一整局；回傳每回合平均幾秒
    fn bot_game(bots: usize, rounds: u8) -> f64 {
        let mut t = Table::new(0, bots, Options { rounds, ..Options::default() });
        let start = t.now;
        for _ in 0..40_000 {
            if t.g.finished() {
                break;
            }
            t.wait(32);
        }
        assert!(t.g.finished(), "打不完");
        let best = *t.g.scores.iter().max().unwrap();
        assert!(t.g.winners.iter().all(|&w| t.g.scores[w] == best));
        assert!(t.g.scores.iter().sum::<u32>() >= u32::from(rounds) * (bots as u32 - 1), "每回合至少這麼多分");
        t.now.duration_since(start).as_secs_f64() / f64::from(rounds)
    }

    #[test]
    fn bots_play_duels() {
        let secs = bot_game(2, 5);
        assert!((8.0..90.0).contains(&secs), "一回合平均 {secs} 秒");
    }

    #[test]
    fn bots_play_a_full_arena() {
        let secs = bot_game(7, 5);
        assert!((12.0..90.0).contains(&secs), "一回合平均 {secs} 秒");
    }
}
