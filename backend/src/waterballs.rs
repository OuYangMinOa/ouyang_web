//! 水球大戰（派對房間，房間本身見 `party.rs`）。2～8 人，可以加電腦，個人戰或分兩隊。
//!
//! 在格子路上放水球，`FUSE` 之後爆成十字形的水柱：打破碰到的第一個箱子（可能掉道具）、連帶引爆別的水球，
//! 噴到的人困在泡泡裡。困住時狂按可以掙脫（`Trap::need`）；在那之前被敵人碰到就出局、被隊友碰到會得救，
//! 撐到 `DROWN` 還沒掙脫也出局。`TIDE_AFTER` 之後從外圈開始漲潮，路越來越少，真人都出局時漲得很快。
//! 每回合活到最後的人（隊）贏一回合，先贏 `goal` 回合的贏。
//!
//! 和光跡大亂鬥一樣，移動、水球、碰撞全部在伺服器算，固定每步 `STEP_MS`；收到動作先補算到現在（`advance`）。
//! 每個 `TICK` 送所有人的位置（`tick` 事件），其他變化各有事件；`view` 是完整的現況，給中途進來的人。
//! 用戶端推算自己的位置，用的是和 `walk` 一樣的走法（`frontend/src/games/waterballs/walk.ts`），要改兩邊一起改。

use std::{
    collections::{HashMap, VecDeque},
    sync::Arc,
    time::Duration,
};

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tokio::time::Instant;

use crate::{
    AppState,
    party::{Ctx, Parties, PartyGame, Rng, To, shuffle},
};

type P = (f64, f64);
type Cell = (i32, i32);

const STEP_MS: u64 = 8;
const STEP: f64 = 0.008;
const MAX_CATCH_UP: u64 = 400;

const READY_TIME: Duration = Duration::from_millis(3200);
const OVER_TIME: Duration = Duration::from_millis(3800);

const FUSE: u64 = 2500;
/// 水柱留多久
const WATER: u64 = 450;
/// 困在泡泡裡多久沒掙脫就出局
const DROWN: u64 = 5000;
/// 掙脫之後多久不會再被困住
const SAFE: u64 = 1600;
/// 按得再快，這麼久才算一下
const TAP_GAP: u64 = 60;
/// 踢出去的水球一秒滑幾格
const SLIDE: f64 = 9.0;
/// 離泡泡多近算碰到
const TOUCH: f64 = 0.62;

const TIDE_AFTER: u64 = 95_000;
/// 漲潮時每一格隔多久
const TIDE_GAP: u64 = 330;
const TIDE_RUSH: u64 = 55;

const MAX_COUNT: u8 = 6;
const MAX_RANGE: u8 = 7;
const MAX_SHOES: u8 = 5;

/// 道具：水球、水柱、鞋子、飛踢、別針、超級水柱（順序和用戶端的 `ITEMS` 一樣）
const MORE: u8 = 0;
const FAR: u8 = 1;
const SHOES: u8 = 2;
const KICK: u8 = 3;
const PIN: u8 = 4;
const SUPER: u8 = 5;
/// 打破箱子掉每一種的機會（百分比），剩下的什麼都沒有
const LOOT: [(u8, usize); 6] = [(MORE, 14), (FAR, 14), (SHOES, 11), (KICK, 5), (PIN, 5), (SUPER, 2)];

const FLOOR: u8 = 0;
const ROCK: u8 = 1;
const CRATE: u8 = 2;

/// 不動、上、右、下、左
const DIRS: [Cell; 5] = [(0, 0), (0, -1), (1, 0), (0, 1), (-1, 0)];

pub const GOAL_CHOICES: [u8; 3] = [2, 3, 5];
/// 0 是每回合隨機
pub const MAPS: u8 = 4;

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Options {
    /// 先贏幾回合
    pub goal: u8,
    pub teams: bool,
    /// 0 隨機、1～`MAPS`
    pub map: u8,
}

impl Default for Options {
    fn default() -> Self {
        Self { goal: 2, teams: false, map: 0 }
    }
}

fn speed(shoes: u8) -> f64 {
    3.5 + 0.5 * f64::from(shoes)
}

fn cell_of(at: P) -> Cell {
    (at.0.floor() as i32, at.1.floor() as i32)
}

fn middle(c: Cell) -> P {
    (f64::from(c.0) + 0.5, f64::from(c.1) + 0.5)
}

fn round2(v: f64) -> f64 {
    (v * 100.0).round() / 100.0
}

/// 沿著格線走 `dist` 格：轉彎時先對齊那一排；被擋住、但偏向隔壁排而且隔壁走得過去，就順著滑過去。
fn walk(open: impl Fn(Cell) -> bool, at: P, dir: u8, mut dist: f64) -> P {
    const EPS: f64 = 1e-6;
    if dir == 0 {
        return at;
    }
    let flat = dir == 2 || dir == 4;
    let s = if dir == 2 || dir == 3 { 1 } else { -1 };
    // a 是往前的方向、b 是垂直的方向
    let (mut a, mut b) = if flat { at } else { (at.1, at.0) };
    let free = |ca: i32, cb: i32| if flat { open((ca, cb)) } else { open((cb, ca)) };
    while dist > EPS {
        let (ca, cb) = (a.floor() as i32, b.floor() as i32);
        let off = b - (f64::from(cb) + 0.5);
        let t = if off > 0.0 { 1 } else { -1 };
        if free(ca + s, cb) {
            if off.abs() > EPS {
                let m = off.abs().min(dist);
                b -= f64::from(t) * m;
                dist -= m;
                continue;
            }
            let goal = f64::from(ca + s) + 0.5;
            let m = (goal - a).abs().min(dist);
            a += f64::from(s) * m;
            dist -= m;
            continue;
        }
        let left = (f64::from(ca) + 0.5 - a) * f64::from(s);
        if left > EPS {
            let m = left.min(dist);
            a += f64::from(s) * m;
            dist -= m;
            continue;
        }
        if off.abs() > EPS && free(ca, cb + t) && free(ca + s, cb + t) {
            let goal = f64::from(cb + t) + 0.5;
            let m = (goal - b).abs().min(dist);
            b += f64::from(t) * m;
            dist -= m;
            continue;
        }
        break;
    }
    if flat { (a, b) } else { (b, a) }
}

/// 從左上角順時針往內繞，漲潮照這個順序
fn spiral(w: i32, h: i32) -> Vec<Cell> {
    let mut out = Vec::new();
    let (mut x0, mut y0, mut x1, mut y1) = (0, 0, w - 1, h - 1);
    while x0 <= x1 && y0 <= y1 {
        out.extend((x0..=x1).map(|x| (x, y0)));
        out.extend((y0 + 1..=y1).map(|y| (x1, y)));
        if y1 > y0 {
            out.extend((x0..x1).rev().map(|x| (x, y1)));
        }
        if x1 > x0 {
            out.extend((y0 + 1..y1).rev().map(|y| (x0, y)));
        }
        (x0, y0, x1, y1) = (x0 + 1, y0 + 1, x1 - 1, y1 - 1);
    }
    out
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Persona {
    Bomber,
    Careful,
    Hoarder,
    Prankster,
}

const BOT_PERSONAS: [(Persona, &str); 4] = [
    (Persona::Hoarder, "撿破爛"),
    (Persona::Bomber, "爆破狂"),
    (Persona::Careful, "膽小鬼"),
    (Persona::Prankster, "搗蛋鬼"),
];

struct Brain {
    /// 多久想一次（毫秒）
    think: u64,
    /// 多想撿道具、多想打人
    greed: f64,
    fight: f64,
    /// 沒發現危險的機會
    slip: f64,
    /// 困住時多久按一下
    tap: u64,
}

impl Persona {
    fn of_bot(name: &str, pid: u32) -> Self {
        BOT_PERSONAS
            .iter()
            .find(|(_, n)| name.starts_with(*n))
            .map_or(BOT_PERSONAS[pid as usize % BOT_PERSONAS.len()].0, |(p, _)| *p)
    }

    fn brain(self) -> Brain {
        match self {
            Persona::Bomber => Brain { think: 110, greed: 0.8, fight: 1.6, slip: 0.05, tap: 230 },
            Persona::Careful => Brain { think: 100, greed: 1.0, fight: 0.6, slip: 0.01, tap: 260 },
            Persona::Hoarder => Brain { think: 130, greed: 1.8, fight: 0.7, slip: 0.04, tap: 290 },
            Persona::Prankster => Brain { think: 150, greed: 1.0, fight: 1.2, slip: 0.08, tap: 200 },
        }
    }
}

#[derive(Clone, Debug)]
struct Balloon {
    id: u32,
    owner: usize,
    at: P,
    range: u8,
    burst: u64,
    /// 被踢了，往哪滑
    slide: u8,
}

#[derive(Clone, Copy, Debug)]
struct Splash {
    cell: Cell,
    until: u64,
    owner: usize,
}

#[derive(Clone, Copy, Debug)]
struct Trap {
    until: u64,
    taps: u8,
    need: u8,
    by: usize,
}

#[derive(Clone, Debug)]
struct Body {
    at: P,
    dir: u8,
    face: u8,
    alive: bool,
    count: u8,
    range: u8,
    shoes: u8,
    kick: bool,
    pins: u8,
    trap: Option<Trap>,
    /// 這回合被困過幾次（越多次越難掙脫）
    traps: u8,
    safe: u64,
    tapped: u64,
}

impl Body {
    fn wire(&self, clock: u64) -> Value {
        if !self.alive {
            return Value::Null;
        }
        let flags = u32::from(if self.trap.is_some() { 0 } else { self.dir })
            | u32::from(self.face) << 3
            | u32::from(self.trap.is_some()) << 6
            | u32::from(self.safe > clock) << 7;
        json!([round2(self.at.0), round2(self.at.1), flags])
    }

    fn stats(&self) -> [u8; 5] {
        [self.count, self.range, self.shoes, u8::from(self.kick), self.pins]
    }
}

#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
enum Stage {
    Ready,
    Play,
    Over,
    End,
}

#[derive(Clone, Copy, Default, Debug)]
struct Totals {
    wins: u32,
}

pub struct WaterBalls {
    options: Options,
    pids: Vec<u32>,
    names: Vec<String>,
    bots: Vec<bool>,
    online: Vec<bool>,
    personas: Vec<Persona>,
    stage: Stage,
    stage_at: Instant,
    next_at: Option<Instant>,
    origin: Instant,
    /// 算到哪了（從 `origin` 起算的毫秒）
    clock: u64,
    began: u64,
    round: u32,
    map: u8,
    w: i32,
    h: i32,
    tiles: Vec<u8>,
    items: HashMap<Cell, u8>,
    balloons: Vec<Balloon>,
    splashes: Vec<Splash>,
    next_id: u32,
    bodies: Vec<Body>,
    /// 漲潮：順序、已經淹了幾格、第一格什麼時候、每格隔多久
    order: Vec<Cell>,
    wet: usize,
    tide_at: u64,
    tide_gap: u64,
    /// 贏了幾回合、把幾個人弄出局
    rounds: Vec<u8>,
    kos: Vec<u32>,
    /// 這回合誰贏（個人戰是一個人，分隊是整隊）；同歸於盡是空的
    champions: Vec<usize>,
    think_at: Vec<u64>,
    /// 電腦上次想去哪（避免一直換）
    aims: Vec<Option<Cell>>,
    offline_since: Vec<Option<Instant>>,
    winners: Vec<usize>,
    totals: HashMap<u32, Totals>,
    game: u32,
}

impl WaterBalls {
    fn n(&self) -> usize {
        self.pids.len()
    }

    fn team(&self, s: usize) -> usize {
        if self.options.teams { s % 2 } else { s }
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

    // ---- 地圖 ----

    fn inside(&self, (x, y): Cell) -> bool {
        x >= 0 && y >= 0 && x < self.w && y < self.h
    }

    fn index(&self, (x, y): Cell) -> usize {
        (y * self.w + x) as usize
    }

    fn tile(&self, c: Cell) -> u8 {
        if self.inside(c) { self.tiles[self.index(c)] } else { ROCK }
    }

    fn balloon_at(&self, c: Cell) -> Option<usize> {
        self.balloons.iter().position(|b| cell_of(b.at) == c)
    }

    fn open(&self, c: Cell) -> bool {
        self.tile(c) == FLOOR && self.balloon_at(c).is_none()
    }

    fn build(&mut self, spawns: &[Cell], rng: &mut Rng) {
        let (w, h) = (self.w, self.h);
        let map = if self.options.map == 0 { rng.below(usize::from(MAPS)) as u8 + 1 } else { self.options.map };
        self.map = map;
        let clear = |c: Cell| spawns.iter().any(|s| (s.0 - c.0).abs() + (s.1 - c.1).abs() <= 2);
        // 左右上下對稱：m、n 是離最近的邊多遠
        let edge = |(x, y): Cell| (x.min(w - 1 - x), y.min(h - 1 - y));
        let plaza = |(m, n): Cell| map == 2 && m >= 4 && n >= 3;
        loop {
            let mut pile = HashMap::new();
            self.tiles = (0..w * h)
                .map(|i| {
                    let c = (i % w, i / w);
                    let (m, n) = edge(c);
                    let rock = match map {
                        2 => m % 2 == 1 && n % 2 == 1 && !plaza((m, n)),
                        3 => n % 2 == 1 && m % 3 != 0,
                        // 亂石堆：對稱地隨機放
                        4 => !clear(c) && *pile.entry((m, n)).or_insert_with(|| rng.chance(0.2)),
                        _ => m % 2 == 1 && n % 2 == 1,
                    };
                    if rock { ROCK } else { FLOOR }
                })
                .collect();
            if self.connected() {
                break;
            }
        }
        for y in 0..h {
            for x in 0..w {
                let c = (x, y);
                let chance = if plaza(edge(c)) { 0.3 } else { 0.72 };
                if self.tile(c) == FLOOR && !clear(c) && rng.chance(chance) {
                    let i = self.index(c);
                    self.tiles[i] = CRATE;
                }
            }
        }
    }

    /// 不看箱子的話，每一格路都走得到
    fn connected(&self) -> bool {
        let floors = self.tiles.iter().filter(|&&t| t != ROCK).count();
        let mut seen = vec![false; self.tiles.len()];
        let mut todo = vec![(0, 0)];
        seen[0] = true;
        let mut count = 0;
        while let Some(c) = todo.pop() {
            count += 1;
            for d in &DIRS[1..] {
                let next = (c.0 + d.0, c.1 + d.1);
                if self.tile(next) != ROCK && !std::mem::replace(&mut seen[self.index(next)], true) {
                    todo.push(next);
                }
            }
        }
        self.tiles[0] != ROCK && count == floors
    }

    fn start_round(&mut self, ctx: &mut Ctx) {
        let n = self.n();
        self.round += 1;
        (self.w, self.h) = if n <= 4 { (13, 11) } else { (15, 13) };
        let (w, h) = (self.w, self.h);
        // 前四個站角落（兩個人站對角），之後站四邊中間；每回合換位置，同隊的盡量隔開
        let corners = [(0, 0), (w - 1, h - 1), (w - 1, 0), (0, h - 1)];
        let sides = [(w / 2, 0), (w / 2, h - 1), (0, h / 2), (w - 1, h / 2)];
        let mut spawns: Vec<Cell> = corners.iter().chain(&sides).copied().take(n).collect();
        shuffle(ctx.rng, &mut spawns);
        self.build(&spawns, ctx.rng);
        self.bodies = spawns
            .iter()
            .map(|&c| Body {
                at: middle(c),
                dir: 0,
                face: 3,
                alive: true,
                count: 1,
                range: 2,
                shoes: 0,
                kick: false,
                pins: 0,
                trap: None,
                traps: 0,
                safe: 0,
                tapped: 0,
            })
            .collect();
        self.items.clear();
        self.balloons.clear();
        self.splashes.clear();
        self.champions.clear();
        self.aims = vec![None; n];
        self.order = spiral(w, h);
        self.wet = 0;
        self.tide_at = u64::MAX;
        self.tide_gap = TIDE_GAP;
        self.clock = self.since(ctx.now);
        self.go(Stage::Ready, Some(READY_TIME), ctx);
    }

    fn start_play(&mut self, ctx: &mut Ctx) {
        self.clock = self.since(ctx.now);
        self.began = self.clock;
        self.tide_at = self.clock + TIDE_AFTER;
        for s in 0..self.n() {
            self.think_at[s] = self.clock + ctx.rng.below(500) as u64;
        }
        self.go(Stage::Play, None, ctx);
    }

    // ---- 時間 ----

    fn advance(&mut self, ctx: &mut Ctx) {
        let target = self.since(ctx.now);
        self.clock = self.clock.max(target.saturating_sub(MAX_CATCH_UP));
        while self.stage == Stage::Play && self.clock + STEP_MS <= target {
            self.clock += STEP_MS;
            self.step(ctx);
        }
    }

    fn step(&mut self, ctx: &mut Ctx) {
        self.tide(ctx);
        for s in 0..self.n() {
            self.move_body(s, ctx);
        }
        self.slide(ctx);
        let due: Vec<usize> = (0..self.balloons.len()).filter(|&i| self.balloons[i].burst <= self.clock).collect();
        if !due.is_empty() {
            self.explode(due, ctx);
        }
        let clock = self.clock;
        self.splashes.retain(|p| p.until > clock);
        for s in 0..self.n() {
            let body = &self.bodies[s];
            if !body.alive || body.trap.is_some() || body.safe > clock {
                continue;
            }
            let cell = cell_of(body.at);
            if let Some(owner) = self.splashes.iter().find(|p| p.cell == cell).map(|p| p.owner) {
                self.catch(s, owner, ctx);
            }
        }
        self.bubbles(ctx);
        self.check_round(ctx);
    }

    fn move_body(&mut self, s: usize, ctx: &mut Ctx) {
        let body = &self.bodies[s];
        if !body.alive || body.trap.is_some() {
            return;
        }
        let dir = body.dir;
        if dir != 0 {
            let to = walk(|c| self.open(c), body.at, dir, speed(body.shoes) * STEP);
            let stuck = (to.0 - body.at.0).abs() + (to.1 - body.at.1).abs() < 1e-9;
            let kick = body.kick;
            self.bodies[s].at = to;
            self.bodies[s].face = dir;
            if stuck && kick {
                self.kick(s, dir, ctx);
            }
        }
        let cell = cell_of(self.bodies[s].at);
        if let Some(kind) = self.items.remove(&cell) {
            self.take(s, cell, kind, ctx);
        }
    }

    fn take(&mut self, s: usize, cell: Cell, kind: u8, ctx: &mut Ctx) {
        let body = &mut self.bodies[s];
        match kind {
            MORE => body.count = (body.count + 1).min(MAX_COUNT),
            FAR => body.range = (body.range + 1).min(MAX_RANGE),
            SHOES => body.shoes = (body.shoes + 1).min(MAX_SHOES),
            KICK => body.kick = true,
            PIN => body.pins = (body.pins + 1).min(2),
            _ => body.range = MAX_RANGE,
        }
        ctx.emit(
            To::All,
            json!({ "type": "take", "seat": s, "x": cell.0, "y": cell.1, "kind": kind, "stats": body.stats() }),
        );
    }

    // ---- 水球 ----

    fn drop_balloon(&mut self, s: usize, ctx: &mut Ctx) -> bool {
        let body = &self.bodies[s];
        let cell = cell_of(body.at);
        let mine = self.balloons.iter().filter(|b| b.owner == s).count();
        if !body.alive || body.trap.is_some() || mine >= usize::from(body.count) || !self.open(cell) {
            return false;
        }
        let balloon = Balloon {
            id: self.next_id,
            owner: s,
            at: middle(cell),
            range: body.range,
            burst: self.clock + FUSE,
            slide: 0,
        };
        self.next_id += 1;
        ctx.emit(To::All, json!({ "type": "drop", "b": balloon.wire() }));
        self.balloons.push(balloon);
        true
    }

    fn kick(&mut self, s: usize, dir: u8, ctx: &mut Ctx) {
        let here = cell_of(self.bodies[s].at);
        let d = DIRS[usize::from(dir)];
        let Some(i) = self.balloon_at((here.0 + d.0, here.1 + d.1)) else { return };
        if self.balloons[i].slide != 0 || !self.can_slide((here.0 + d.0 * 2, here.1 + d.1 * 2)) {
            return;
        }
        self.balloons[i].slide = dir;
        ctx.emit(To::All, json!({ "type": "slide", "at": self.clock, "seat": s, "b": self.balloons[i].wire() }));
    }

    fn can_slide(&self, c: Cell) -> bool {
        self.open(c) && !self.bodies.iter().any(|b| b.alive && cell_of(b.at) == c)
    }

    fn slide(&mut self, ctx: &mut Ctx) {
        for i in 0..self.balloons.len() {
            let dir = self.balloons[i].slide;
            if dir == 0 {
                continue;
            }
            let d = DIRS[usize::from(dir)];
            let at = self.balloons[i].at;
            let cell = cell_of(at);
            let mid = middle(cell);
            // 還要多遠到這一格的中間（正的是還沒到）
            let left = (mid.0 - at.0) * f64::from(d.0) + (mid.1 - at.1) * f64::from(d.1);
            let step = SLIDE * STEP;
            let next = (cell.0 + d.0, cell.1 + d.1);
            if left <= step && !self.can_slide(next) {
                self.balloons[i].at = mid;
                self.balloons[i].slide = 0;
                ctx.emit(
                    To::All,
                    json!({ "type": "slide", "at": self.clock, "seat": null, "b": self.balloons[i].wire() }),
                );
            } else {
                self.balloons[i].at = (at.0 + f64::from(d.0) * step, at.1 + f64::from(d.1) * step);
            }
        }
    }

    /// 這顆水球往上右下左各噴幾格；打到的箱子也算一格
    fn arms(&self, cell: Cell, range: u8) -> [i32; 4] {
        [1, 2, 3, 4].map(|dir: usize| {
            let d = DIRS[dir];
            for k in 1..=i32::from(range) {
                match self.tile((cell.0 + d.0 * k, cell.1 + d.1 * k)) {
                    ROCK => return k - 1,
                    CRATE => return k,
                    _ => {}
                }
            }
            i32::from(range)
        })
    }

    fn cross(cell: Cell, arms: [i32; 4]) -> impl Iterator<Item = Cell> {
        std::iter::once(cell).chain((0..4).flat_map(move |i| {
            let d = DIRS[i + 1];
            (1..=arms[i]).map(move |k| (cell.0 + d.0 * k, cell.1 + d.1 * k))
        }))
    }

    /// 這些水球爆開，噴到的水球一起爆；箱子等全部算完才破（所以一起爆的都只打到第一個箱子）
    fn explode(&mut self, due: Vec<usize>, ctx: &mut Ctx) {
        let mut queue: VecDeque<usize> = due.into();
        let mut gone = vec![false; self.balloons.len()];
        queue.iter().for_each(|&i| gone[i] = true);
        let mut bursts = Vec::new();
        let mut cells: Vec<(Cell, usize)> = Vec::new();
        while let Some(i) = queue.pop_front() {
            let b = &self.balloons[i];
            let cell = cell_of(b.at);
            let arms = self.arms(cell, b.range);
            bursts.push(json!([b.id, cell.0, cell.1, arms[0], arms[1], arms[2], arms[3], b.owner]));
            for c in Self::cross(cell, arms) {
                cells.push((c, b.owner));
                if let Some(k) = self.balloon_at(c).filter(|&k| !gone[k]) {
                    gone[k] = true;
                    queue.push_back(k);
                }
            }
        }
        let mut keep = gone.iter().map(|g| !g);
        self.balloons.retain(|_| keep.next().unwrap());
        let (mut crates, mut loot, mut lost) = (Vec::new(), Vec::new(), Vec::new());
        for (c, owner) in cells {
            if self.items.remove(&c).is_some() {
                lost.push([c.0, c.1]);
            }
            if self.tile(c) == CRATE {
                let i = self.index(c);
                self.tiles[i] = FLOOR;
                crates.push([c.0, c.1]);
                if let Some(kind) = roll_loot(ctx.rng) {
                    loot.push((c, kind));
                }
            }
            match self.splashes.iter_mut().find(|p| p.cell == c) {
                Some(p) => p.until = self.clock + WATER,
                None => self.splashes.push(Splash { cell: c, until: self.clock + WATER, owner }),
            }
        }
        // 剛掉出來的道具不會被同一波水噴掉
        for &(c, kind) in &loot {
            self.items.insert(c, kind);
        }
        ctx.emit(
            To::All,
            json!({
                "type": "burst",
                "at": self.clock,
                "b": bursts,
                "crates": crates,
                "loot": loot.iter().map(|&(c, k)| json!([c.0, c.1, k])).collect::<Vec<_>>(),
                "lost": lost,
            }),
        );
    }

    // ---- 泡泡 ----

    fn catch(&mut self, s: usize, by: usize, ctx: &mut Ctx) {
        let body = &mut self.bodies[s];
        body.traps = body.traps.saturating_add(1);
        let need = (8 + 5 * body.traps).min(40);
        body.trap = Some(Trap { until: self.clock + DROWN, taps: 0, need, by });
        ctx.emit(
            To::All,
            json!({ "type": "trap", "at": self.clock, "seat": s, "by": by, "need": need, "until": self.clock + DROWN }),
        );
        ctx.changed();
    }

    fn free(&mut self, s: usize, by: Option<usize>, ctx: &mut Ctx) {
        let body = &mut self.bodies[s];
        body.trap = None;
        body.safe = self.clock + SAFE;
        ctx.emit(To::All, json!({ "type": "free", "seat": s, "by": by }));
        ctx.changed();
    }

    fn tap(&mut self, s: usize, ctx: &mut Ctx) {
        let clock = self.clock;
        let body = &mut self.bodies[s];
        let Some(trap) = &mut body.trap else { return };
        if clock < body.tapped + TAP_GAP {
            return;
        }
        body.tapped = clock;
        trap.taps += 1;
        let (taps, need) = (trap.taps, trap.need);
        if body.pins > 0 {
            body.pins -= 1;
            self.free(s, Some(s), ctx);
        } else if taps >= need {
            self.free(s, Some(s), ctx);
        } else {
            ctx.emit(To::All, json!({ "type": "tap", "seat": s, "taps": taps }));
        }
    }

    /// 碰到泡泡、撐不住的
    fn bubbles(&mut self, ctx: &mut Ctx) {
        for s in 0..self.n() {
            let body = &self.bodies[s];
            let Some(trap) = body.trap.filter(|_| body.alive) else { continue };
            // 剛困住的一瞬間不算，站在旁邊的人才不會莫名其妙撿到
            let fresh = trap.until.saturating_sub(self.clock) > DROWN - 250;
            let near = (0..self.n()).find(|&o| {
                let other = &self.bodies[o];
                o != s
                    && other.alive
                    && other.trap.is_none()
                    && (other.at.0 - body.at.0).hypot(other.at.1 - body.at.1) < TOUCH
            });
            match near.filter(|_| !fresh) {
                Some(o) if self.team(o) == self.team(s) => self.free(s, Some(o), ctx),
                Some(o) => self.knock_out(s, Some(o), "pop", ctx),
                None if self.clock >= trap.until => self.knock_out(s, Some(trap.by), "drown", ctx),
                None => {}
            }
        }
    }

    fn knock_out(&mut self, s: usize, by: Option<usize>, how: &str, ctx: &mut Ctx) {
        let body = &mut self.bodies[s];
        body.alive = false;
        body.trap = None;
        let at = body.at;
        // 身上的道具掉一些出來
        let mut bag = Vec::new();
        bag.extend(std::iter::repeat_n(MORE, usize::from(body.count - 1)));
        bag.extend(std::iter::repeat_n(FAR, usize::from(body.range.min(5) - 2)));
        bag.extend(std::iter::repeat_n(SHOES, usize::from(body.shoes)));
        bag.extend(std::iter::repeat_n(KICK, usize::from(body.kick)));
        shuffle(ctx.rng, &mut bag);
        bag.truncate(3);
        let mut spots: Vec<Cell> = (0..self.w * self.h)
            .map(|i| (i % self.w, i / self.w))
            .filter(|&c| self.open(c) && !self.items.contains_key(&c))
            .collect();
        shuffle(ctx.rng, &mut spots);
        let loot: Vec<Value> = spots
            .into_iter()
            .zip(bag)
            .map(|(c, kind)| {
                self.items.insert(c, kind);
                json!([c.0, c.1, kind])
            })
            .collect();
        let credit = by.filter(|&b| self.team(b) != self.team(s));
        if let Some(b) = credit {
            self.kos[b] += 1;
        }
        ctx.emit(
            To::All,
            json!({
                "type": "out",
                "seat": s,
                "by": credit,
                "how": how,
                "x": round2(at.0),
                "y": round2(at.1),
                "loot": loot,
            }),
        );
        ctx.changed();
    }

    fn tide(&mut self, ctx: &mut Ctx) {
        while self.wet < self.order.len() && self.clock >= self.tide_at.saturating_add(self.wet as u64 * self.tide_gap)
        {
            let c = self.order[self.wet];
            self.wet += 1;
            let i = self.index(c);
            self.tiles[i] = ROCK;
            self.items.remove(&c);
            self.balloons.retain(|b| cell_of(b.at) != c);
            for s in 0..self.n() {
                if self.bodies[s].alive && cell_of(self.bodies[s].at) == c {
                    self.knock_out(s, None, "tide", ctx);
                }
            }
        }
    }

    fn check_round(&mut self, ctx: &mut Ctx) {
        if self.stage != Stage::Play {
            return;
        }
        let mut alive: Vec<usize> = (0..self.n()).filter(|&s| self.bodies[s].alive).map(|s| self.team(s)).collect();
        alive.sort_unstable();
        alive.dedup();
        if alive.len() > 1 {
            let humans = (0..self.n()).filter(|&s| !self.bots[s] && self.online[s]);
            let (mut any, mut left) = (false, false);
            for s in humans {
                any = true;
                left |= self.bodies[s].alive;
            }
            if any && !left && self.tide_gap != TIDE_RUSH {
                // 真人都出局了：趕快漲潮，不要讓大家乾等
                self.tide_gap = TIDE_RUSH;
                self.tide_at = self.clock + 600 - (self.wet as u64 * TIDE_RUSH).min(self.clock);
                ctx.changed();
            }
            return;
        }
        self.champions = match alive.first() {
            Some(&t) => (0..self.n()).filter(|&s| self.team(s) == t).collect(),
            None => Vec::new(),
        };
        for &s in &self.champions {
            self.rounds[s] += 1;
        }
        if self.champions.iter().all(|&s| self.rounds[s] < self.options.goal) {
            self.go(Stage::Over, Some(OVER_TIME), ctx);
            return;
        }
        self.winners = self.champions.clone();
        for &w in &self.winners {
            self.totals.entry(self.pids[w]).or_default().wins += 1;
        }
        let names: Vec<&str> = self.winners.iter().map(|&w| self.names[w].as_str()).collect();
        ctx.announce(To::All, format!("{} 贏了這局！", names.join("、")), "ok");
        self.go(Stage::End, None, ctx);
    }

    // ---- 電腦 ----

    /// 每一格什麼時候會有水：（開始, 結束）；`extra` 是「如果我在這裡放一顆」
    fn danger(&self, extra: Option<(Cell, u8)>) -> Vec<Option<(u64, u64)>> {
        let mut out: Vec<Option<(u64, u64)>> = vec![None; self.tiles.len()];
        let mut list: Vec<(Cell, u8, u64)> = self.balloons.iter().map(|b| (cell_of(b.at), b.range, b.burst)).collect();
        list.extend(extra.map(|(c, r)| (c, r, self.clock + FUSE)));
        let crosses: Vec<Vec<Cell>> = list.iter().map(|&(c, r, _)| Self::cross(c, self.arms(c, r)).collect()).collect();
        // 連鎖：被早爆的噴到就跟著早爆
        for _ in 0..list.len() {
            let mut moved = false;
            for i in 0..list.len() {
                for j in 0..list.len() {
                    if list[j].2 > list[i].2 && crosses[i].contains(&list[j].0) {
                        list[j].2 = list[i].2;
                        moved = true;
                    }
                }
            }
            if !moved {
                break;
            }
        }
        for (b, cells) in list.iter().zip(&crosses) {
            for &c in cells.iter().filter(|&&c| self.inside(c)) {
                let slot = &mut out[self.index(c)];
                let from = slot.map_or(b.2, |s| s.0.min(b.2));
                *slot = Some((from, b.2 + WATER));
            }
        }
        for p in &self.splashes {
            let slot = &mut out[self.index(p.cell)];
            *slot = Some((self.clock, slot.map_or(p.until, |s| s.1.max(p.until))));
        }
        // 快淹到的地方
        for (k, &c) in self.order.iter().enumerate().skip(self.wet) {
            let at = self.tide_at.saturating_add(k as u64 * self.tide_gap);
            if at > self.clock + 4000 {
                break;
            }
            out[self.index(c)] = Some((at.min(out[self.index(c)].map_or(u64::MAX, |s| s.0)), u64::MAX));
        }
        out
    }

    /// 從現在的位置走得到哪些格子：（幾毫秒後到, 前一格）；不會走進正在噴水的地方
    fn reach(&self, s: usize, danger: &[Option<(u64, u64)>]) -> Vec<Option<(u64, Cell)>> {
        let mut out = vec![None; self.tiles.len()];
        let from = cell_of(self.bodies[s].at);
        let pace = (1000.0 / speed(self.bodies[s].shoes)) as u64;
        out[self.index(from)] = Some((0, from));
        let mut queue = VecDeque::from([from]);
        while let Some(c) = queue.pop_front() {
            let (t, _) = out[self.index(c)].unwrap();
            for d in &DIRS[1..] {
                let next = (c.0 + d.0, c.1 + d.1);
                if !self.open(next) || out[self.index(next)].is_some() {
                    continue;
                }
                let arrive = t + pace;
                let (a, b) = (self.clock + arrive.saturating_sub(pace * 6 / 10), self.clock + arrive + pace * 6 / 10);
                if danger[self.index(next)].is_some_and(|(x, y)| a < y.saturating_add(40) && b + 60 > x) {
                    continue;
                }
                out[self.index(next)] = Some((arrive, c));
                queue.push_back(next);
            }
        }
        out
    }

    /// 走得到、又不會被噴到的格子，和幾毫秒後到
    fn calm(&self, reach: &[Option<(u64, Cell)>], danger: &[Option<(u64, u64)>]) -> Vec<(Cell, u64)> {
        (0..reach.len())
            .filter(|&i| danger[i].is_none())
            .filter_map(|i| reach[i].map(|(t, _)| ((i as i32 % self.w, i as i32 / self.w), t)))
            .collect()
    }

    /// 走到 `to` 的第一步要按哪邊
    fn first_step(&self, s: usize, reach: &[Option<(u64, Cell)>], to: Cell) -> u8 {
        let from = cell_of(self.bodies[s].at);
        let mut c = to;
        while let Some((_, prev)) = reach[self.index(c)] {
            if prev == from {
                break;
            }
            c = prev;
        }
        if c == from {
            // 已經在這格：走到正中間
            let (mid, at) = (middle(from), self.bodies[s].at);
            let (dx, dy) = (mid.0 - at.0, mid.1 - at.1);
            return if dx > 0.06 {
                2
            } else if dx < -0.06 {
                4
            } else if dy > 0.06 {
                3
            } else {
                u8::from(dy < -0.06)
            };
        }
        let d = (c.0 - from.0, c.1 - from.1);
        (1..5).find(|&k| DIRS[k] == d).unwrap_or(0) as u8
    }

    fn think(&mut self, s: usize, rng: &mut Rng) -> (u8, bool) {
        let brain = self.personas[s].brain();
        let here = cell_of(self.bodies[s].at);
        let danger = if rng.chance(brain.slip) { vec![None; self.tiles.len()] } else { self.danger(None) };
        let reach = self.reach(s, &danger);
        let safe = self.calm(&reach, &danger);
        if danger[self.index(here)].is_some() {
            // 先逃：最近的安全格，差不多近的話隨便挑
            let refuge = safe.iter().min_by_key(|(_, t)| t + rng.below(90) as u64).map(|&(c, _)| c);
            self.aims[s] = refuge;
            return (refuge.map_or(0, |c| self.first_step(s, &reach, c)), false);
        }
        let body = &self.bodies[s];
        let mine = self.balloons.iter().filter(|b| b.owner == s).count();
        let armed = mine < usize::from(body.count);
        let foes: Vec<usize> =
            (0..self.n()).filter(|&o| self.bodies[o].alive && self.team(o) != self.team(s)).collect();
        let mut best = (0.0, here, false);
        for &(c, t) in &safe {
            let mut value: f64 = 0.0;
            let mut act = false;
            for o in (0..self.n()).filter(|&o| o != s && self.bodies[o].alive && self.bodies[o].trap.is_some()) {
                if cell_of(self.bodies[o].at) == c {
                    value += if self.team(o) == self.team(s) { 9.0 } else { 7.0 * brain.fight };
                }
            }
            if self.items.contains_key(&c) {
                value += 3.0 * brain.greed;
            }
            if armed {
                let arms = self.arms(c, body.range);
                let hit: Vec<Cell> = Self::cross(c, arms).collect();
                let crates = hit.iter().filter(|&&h| self.tile(h) == CRATE).count();
                // 對手會跑，要離得近才值得放
                let targets = foes
                    .iter()
                    .filter(|&&o| {
                        let p = cell_of(self.bodies[o].at);
                        self.bodies[o].trap.is_none() && hit.contains(&p) && (p.0 - c.0).abs() + (p.1 - c.1).abs() <= 3
                    })
                    .count();
                let worth = crates as f64 * 1.1 + targets as f64 * 2.4 * brain.fight;
                if worth > value {
                    (value, act) = (worth, true);
                }
            }
            if value == 0.0 {
                // 沒事做就往對手那邊晃
                let near = foes
                    .iter()
                    .map(|&o| {
                        let p = cell_of(self.bodies[o].at);
                        (p.0 - c.0).abs() + (p.1 - c.1).abs()
                    })
                    .min()
                    .unwrap_or(20);
                value = 0.5 * brain.fight / f64::from(near.max(2));
            }
            if self.aims[s] == Some(c) {
                value *= 1.25;
            }
            let score = value / (t as f64 / 1000.0 + 0.55) + rng.range(0.0, 0.03);
            if score > best.0 {
                best = (score, c, act);
            }
        }
        let (_, goal, act) = best;
        self.aims[s] = Some(goal);
        if goal == here && act {
            // 放之前先想好退路
            let danger = self.danger(Some((here, self.bodies[s].range)));
            let reach = self.reach(s, &danger);
            let refuge = self.calm(&reach, &danger).into_iter().min_by_key(|(_, t)| *t).map(|(c, _)| c);
            if let Some(c) = refuge {
                self.aims[s] = Some(c);
                return (self.first_step(s, &reach, c), true);
            }
            return (rng.below(5) as u8, false);
        }
        (self.first_step(s, &reach, goal), false)
    }
}

fn roll_loot(rng: &mut Rng) -> Option<u8> {
    let mut roll = rng.below(100);
    for (kind, chance) in LOOT {
        if roll < chance {
            return Some(kind);
        }
        roll -= chance;
    }
    None
}

impl Balloon {
    /// [編號, 主人, x, y, 水柱多長, 什麼時候爆, 往哪滑]
    fn wire(&self) -> Value {
        json!([self.id, self.owner, round2(self.at.0), round2(self.at.1), self.range, self.burst, self.slide])
    }
}

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Action {
    /// 開始往哪邊走：0 停、1 上、2 右、3 下、4 左
    Move { dir: u8 },
    /// 放水球；困在泡泡裡的時候是掙扎一下
    Drop,
    /// 對時：回 `{type:"pong", t, clock}`
    Ping { t: f64 },
}

impl PartyGame for WaterBalls {
    const ID: &'static str = "waterballs";
    const MIN_PLAYERS: usize = 2;
    const MAX_PLAYERS: usize = 8;
    const MAX_BOTS: usize = 7;
    const TICK: Duration = Duration::from_millis(40);
    const MSGS_PER_SEC: u32 = 60;

    type Options = Options;
    type Action = Action;

    fn rooms(state: &AppState) -> &Arc<Parties<Self>> {
        &state.waterballs
    }

    fn check_options(options: Options) -> Result<Options, String> {
        if !GOAL_CHOICES.contains(&options.goal) {
            return Err("只能選先贏 2、3 或 5 回合".into());
        }
        if options.map > MAPS {
            return Err("沒有這張地圖".into());
        }
        Ok(options)
    }

    fn can_start(options: &Options, players: usize) -> Result<(), String> {
        if options.teams && players % 2 == 1 {
            return Err("分兩隊要雙數的人，可以加一個電腦".into());
        }
        Ok(())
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
            map: 1,
            w: 0,
            h: 0,
            tiles: Vec::new(),
            items: HashMap::new(),
            balloons: Vec::new(),
            splashes: Vec::new(),
            next_id: 1,
            bodies: Vec::new(),
            order: Vec::new(),
            wet: 0,
            tide_at: u64::MAX,
            tide_gap: TIDE_GAP,
            rounds: vec![0; n],
            kos: vec![0; n],
            champions: Vec::new(),
            think_at: vec![0; n],
            aims: vec![None; n],
            offline_since: vec![None; n],
            winners: Vec::new(),
            totals: previous.map(|p| p.totals.clone()).unwrap_or_default(),
            game: previous.map_or(1, |p| p.game + 1),
        };
        ctx.system(To::All, format!("第 {} 局開始：先贏 {} 回合的贏", game.game, options.goal));
        game.start_round(ctx);
        game
    }

    fn act(&mut self, seat: usize, action: Action, ctx: &mut Ctx) -> Result<(), String> {
        self.advance(ctx);
        // 有變化的地方（困住、出局…）自己會標記 changed
        ctx.quiet();
        match action {
            Action::Move { dir } => {
                if dir > 4 {
                    return Err("沒有這個方向".into());
                }
                let body = &mut self.bodies[seat];
                body.dir = dir;
                if dir != 0 && body.trap.is_none() && self.stage == Stage::Play {
                    body.face = dir;
                }
            }
            Action::Drop if self.stage == Stage::Play => {
                if self.bodies[seat].trap.is_some() {
                    self.tap(seat, ctx);
                } else {
                    self.drop_balloon(seat, ctx);
                }
            }
            Action::Drop => {}
            Action::Ping { t } => {
                let clock = self.since(ctx.now);
                ctx.emit(To::Seat(seat), json!({ "type": "pong", "t": t, "clock": clock }));
            }
        }
        Ok(())
    }

    fn tick(&mut self, ctx: &mut Ctx) {
        match self.stage {
            Stage::Ready if self.next_at.is_some_and(|t| ctx.now >= t) => self.start_play(ctx),
            Stage::Over if self.next_at.is_some_and(|t| ctx.now >= t) => self.start_round(ctx),
            Stage::Play => {
                self.advance(ctx);
                let clock = self.clock;
                let bodies: Vec<Value> = self.bodies.iter().map(|b| b.wire(clock)).collect();
                ctx.emit(To::All, json!({ "type": "tick", "at": clock, "p": bodies }));
                for s in 0..self.n() {
                    let gone = self.offline_since[s].is_some_and(|t| ctx.now.duration_since(t).as_millis() > 1500);
                    if self.stage != Stage::Play
                        || !self.bodies[s].alive
                        || !(self.bots[s] || gone)
                        || clock < self.think_at[s]
                    {
                        continue;
                    }
                    let brain = self.personas[s].brain();
                    if self.bodies[s].trap.is_some() {
                        self.think_at[s] = clock + brain.tap + ctx.rng.below(80) as u64;
                        self.tap(s, ctx);
                        continue;
                    }
                    self.think_at[s] = clock + brain.think;
                    let (dir, drop) = self.think(s, ctx.rng);
                    if drop {
                        self.drop_balloon(s, ctx);
                    }
                    self.bodies[s].dir = dir;
                }
            }
            _ => {}
        }
    }

    fn presence(&mut self, seat: usize, online: bool, ctx: &mut Ctx) {
        self.online[seat] = online;
        self.offline_since[seat] = (!online).then_some(ctx.now);
        self.bodies[seat].dir = 0;
        ctx.changed();
    }

    fn view(&self, seat: Option<usize>, now: Instant) -> Value {
        let ms = |t: Instant| t.saturating_duration_since(now).as_millis() as u64;
        let seats: Vec<Value> = (0..self.n())
            .map(|s| {
                let b = &self.bodies[s];
                json!({
                    "online": self.online[s],
                    "alive": b.alive,
                    "team": self.team(s),
                    "rounds": self.rounds[s],
                    "kos": self.kos[s],
                    "wins": self.totals.get(&self.pids[s]).map_or(0, |t| t.wins),
                    "stats": b.stats(),
                    "trap": b.trap.map(|t| json!({ "until": t.until, "taps": t.taps, "need": t.need })),
                })
            })
            .collect();
        let mut items: Vec<[i32; 3]> = self.items.iter().map(|(c, k)| [c.0, c.1, i32::from(*k)]).collect();
        items.sort_unstable();
        json!({
            "stage": self.stage,
            "stageMs": now.saturating_duration_since(self.stage_at).as_millis() as u64,
            "clock": self.since(now),
            // 下面的東西是這個時間的樣子
            "at": self.clock,
            "game": self.game,
            "round": self.round,
            "options": self.options,
            "you": seat,
            "map": self.map,
            "w": self.w,
            "h": self.h,
            "tiles": self.tiles,
            "items": items,
            "balloons": self.balloons.iter().map(Balloon::wire).collect::<Vec<_>>(),
            "bodies": self.bodies.iter().map(|b| b.wire(self.clock)).collect::<Vec<_>>(),
            // [第一格什麼時候淹, 每格隔多久, 已經淹了幾格]
            "tide": (self.tide_at != u64::MAX).then(|| json!([self.tide_at, self.tide_gap, self.wet])),
            "seats": seats,
            "champions": self.champions,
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
        g: WaterBalls,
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
                    let name = if bot { WaterBalls::bot_name(i - humans + 1) } else { format!("P{i}") };
                    SeatInfo { pid: i as u32 + 1, name, bot, online: true }
                })
                .collect();
            let mut rng = Rng::new();
            let now = Instant::now();
            let mut out = Outbox::default();
            let g = WaterBalls::start(&options, None, &mut test_ctx(now, &mut rng, &seats, &mut out));
            Self { g, seats, rng, now, out }
        }

        /// 開打；地上什麼都沒有，每個人站在指定的格子
        fn empty(places: &[Cell], teams: bool) -> Self {
            let mut t = Self::new(places.len(), 0, Options { teams, map: 1, ..Options::default() });
            t.wait(READY_TIME.as_millis() as u64);
            t.g.tiles.fill(FLOOR);
            for (s, &c) in places.iter().enumerate() {
                t.g.bodies[s].at = middle(c);
            }
            t
        }

        fn with<R>(&mut self, f: impl FnOnce(&mut WaterBalls, &mut Ctx) -> R) -> R {
            self.out = Outbox::default();
            let mut ctx = test_ctx(self.now, &mut self.rng, &self.seats, &mut self.out);
            f(&mut self.g, &mut ctx)
        }

        fn wait(&mut self, ms: u64) {
            self.now += Duration::from_millis(ms);
            self.with(|g, ctx| g.tick(ctx));
        }

        fn run(&mut self, ms: u64) {
            for _ in 0..ms / 40 {
                self.wait(40);
            }
        }

        fn act(&mut self, seat: usize, action: Action) {
            self.with(|g, ctx| g.act(seat, action, ctx)).unwrap();
        }

        fn events(&self, kind: &str) -> Vec<Value> {
            self.out.events().iter().filter(|e| e.1["type"] == kind).map(|e| e.1.clone()).collect()
        }

        fn set(&mut self, c: Cell, tile: u8) {
            let i = self.g.index(c);
            self.g.tiles[i] = tile;
        }
    }

    #[test]
    fn walking_follows_the_lanes() {
        // 一條橫的路（y = 0）和 x = 2 往下的路
        let open = |c: Cell| (c.1 == 0 && (0..5).contains(&c.0)) || (c.0 == 2 && (0..4).contains(&c.1));
        let near = |a: P, b: P| (a.0 - b.0).abs() + (a.1 - b.1).abs() < 1e-6;
        assert!(near(walk(open, (0.5, 0.5), 2, 1.25), (1.75, 0.5)));
        assert!(near(walk(open, (0.5, 0.5), 4, 1.0), (0.5, 0.5)), "牆邊走不動");
        assert!(near(walk(open, (4.2, 0.5), 2, 1.0), (4.5, 0.5)), "走到底那格的中間");
        // 在路口偏一點往下按：先滑回路口再往下
        assert!(near(walk(open, (2.2, 0.5), 3, 0.5), (2.5, 0.7)));
        assert!(near(walk(open, (1.8, 0.5), 3, 0.9), (2.5, 0.7)), "還差一點也會自己滑過去");
        assert!(near(walk(open, (1.4, 0.5), 3, 0.9), (1.4, 0.5)), "離路口太遠就不動");
        assert!(near(walk(open, (2.5, 1.7), 2, 0.6), (2.5, 1.7)), "兩邊都是牆");
        // 走幾小步和走一大步要一樣（用戶端推算時步長不同）
        let mut at = (1.8, 0.5);
        for _ in 0..90 {
            at = walk(open, at, 3, 0.02);
        }
        assert!(near(at, walk(open, (1.8, 0.5), 3, 1.8)));
    }

    #[test]
    fn balloons_burst_in_a_cross_and_break_the_first_crate() {
        let mut t = Table::empty(&[(4, 4), (12, 10)], false);
        t.set((4, 3), ROCK);
        t.set((6, 4), CRATE);
        t.set((7, 4), CRATE);
        t.act(0, Action::Drop);
        assert_eq!(t.events("drop").len(), 1);
        t.act(0, Action::Drop);
        assert!(t.events("drop").is_empty(), "只有一顆");
        t.g.bodies[0].at = middle((0, 0));
        t.run(2440);
        assert_eq!(t.g.balloons.len(), 1);
        t.wait(80);
        let burst = &t.events("burst")[0];
        assert_eq!(
            burst["b"][0].as_array().unwrap()[1..7],
            [json!(4), json!(4), json!(0), json!(2), json!(2), json!(2)]
        );
        assert_eq!(burst["crates"], json!([[6, 4]]));
        assert_eq!((t.g.tile((6, 4)), t.g.tile((7, 4))), (FLOOR, CRATE));
        assert!(t.g.balloons.is_empty());
    }

    #[test]
    fn water_sets_off_other_balloons() {
        let mut t = Table::empty(&[(4, 4), (6, 4)], false);
        t.act(0, Action::Drop);
        t.run(1000);
        t.act(1, Action::Drop);
        t.g.bodies[0].at = middle((0, 0));
        t.g.bodies[1].at = middle((12, 10));
        t.run(1560);
        assert!(t.g.balloons.is_empty(), "第二顆提早一起爆");
    }

    #[test]
    fn trapped_players_can_struggle_free_or_drown() {
        let mut t = Table::empty(&[(4, 4), (12, 10), (0, 10)], false);
        t.act(0, Action::Drop);
        t.run(2560);
        let need = t.g.bodies[0].trap.expect("自己的水球也會困住自己").need;
        t.act(0, Action::Move { dir: 2 });
        t.run(200);
        assert_eq!(t.g.bodies[0].at, (4.5, 4.5), "困住時不能走");
        t.act(0, Action::Drop);
        t.act(0, Action::Drop);
        assert_eq!(t.g.bodies[0].trap.unwrap().taps, 1, "按太快只算一下");
        for _ in 1..need {
            t.now += Duration::from_millis(72);
            t.act(0, Action::Drop);
        }
        assert!(t.g.bodies[0].trap.is_none() && t.g.bodies[0].alive);
        // 剛掙脫不會馬上又被困住；再被困就淹死
        t.g.bodies[0].safe = 0;
        t.g.bodies[0].dir = 0;
        t.with(|g, ctx| g.catch(0, 1, ctx));
        assert!(t.g.bodies[0].trap.unwrap().need > need);
        t.run(5040);
        assert!(!t.g.bodies[0].alive);
        assert_eq!(t.g.kos, [0, 1, 0], "算在放水球的人頭上");
    }

    #[test]
    fn touching_a_bubble_pops_enemies_and_saves_friends() {
        let mut t = Table::empty(&[(2, 2), (4, 2), (9, 9), (0, 9)], true);
        t.with(|g, ctx| g.catch(0, 1, ctx));
        t.run(320);
        t.g.bodies[2].at = middle((2, 2));
        t.wait(40);
        assert!(t.g.bodies[0].trap.is_none() && t.g.bodies[0].alive, "隊友救");
        t.with(|g, ctx| g.catch(1, 0, ctx));
        t.run(320);
        t.g.bodies[0].at = middle((4, 2));
        t.wait(40);
        assert!(!t.g.bodies[1].alive);
        assert_eq!((t.g.kos[0], t.g.stage), (1, Stage::Play));
        t.with(|g, ctx| g.knock_out(3, None, "tide", ctx));
        t.wait(40);
        assert_eq!((t.g.stage, t.g.champions.clone()), (Stage::Over, vec![0, 2]));
        assert_eq!(t.g.rounds, [1, 0, 1, 0]);
    }

    #[test]
    fn pins_free_you_on_the_first_tap() {
        let mut t = Table::empty(&[(4, 4), (12, 10)], false);
        t.with(|g, ctx| g.take(0, (4, 4), PIN, ctx));
        t.with(|g, ctx| g.catch(0, 1, ctx));
        t.act(0, Action::Drop);
        assert!(t.g.bodies[0].trap.is_none());
        assert_eq!(t.g.bodies[0].pins, 0);
    }

    #[test]
    fn kicked_balloons_slide_until_something_stops_them() {
        let mut t = Table::empty(&[(2, 4), (12, 10)], false);
        t.set((9, 4), CRATE);
        t.g.bodies[0].kick = true;
        t.act(0, Action::Drop);
        t.g.bodies[0].at = middle((1, 4));
        t.act(0, Action::Move { dir: 2 });
        t.wait(40);
        assert_eq!(t.g.balloons[0].slide, 2);
        t.act(0, Action::Move { dir: 0 });
        t.run(1000);
        assert_eq!((cell_of(t.g.balloons[0].at), t.g.balloons[0].slide), ((8, 4), 0));
    }

    #[test]
    fn balloons_block_the_way_but_not_whoever_stands_on_them() {
        let mut t = Table::empty(&[(4, 4), (12, 10)], false);
        t.act(0, Action::Drop);
        t.act(0, Action::Move { dir: 2 });
        t.run(400);
        assert!(t.g.bodies[0].at.0 > 5.5, "走得出去");
        t.act(0, Action::Move { dir: 4 });
        t.run(800);
        assert!((t.g.bodies[0].at.0 - 5.5).abs() < 1e-6, "走不回去：{:?}", t.g.bodies[0].at);
    }

    #[test]
    fn the_tide_floods_from_the_outside() {
        let order = spiral(13, 11);
        assert_eq!(order.len(), 13 * 11);
        let mut seen = order.clone();
        seen.sort_unstable();
        seen.dedup();
        assert_eq!(seen.len(), order.len(), "每格一次");
        assert_eq!((order[0], *order.last().unwrap()), ((0, 0), (7, 5)));
        let mut t = Table::empty(&[(0, 0), (6, 5), (6, 6)], false);
        t.g.tide_at = t.g.clock + 100;
        t.wait(200);
        assert!(!t.g.bodies[0].alive, "站在第一格被沖走");
        assert_eq!(t.g.tile((0, 0)), ROCK);
        assert_eq!(t.g.kos, [0, 0, 0]);
    }

    #[test]
    fn maps_are_fair_and_connected() {
        for map in 1..=MAPS {
            for n in [2, 4, 8] {
                let t = Table::new(n, 0, Options { map, ..Options::default() });
                assert!(t.g.connected());
                for b in &t.g.bodies {
                    let c = cell_of(b.at);
                    let ways = DIRS[1..].iter().filter(|d| t.g.open((c.0 + d.0, c.1 + d.1))).count();
                    assert!(t.g.open(c) && ways >= 2, "地圖 {map}：出生點要有路");
                }
                let crates = t.g.tiles.iter().filter(|&&x| x == CRATE).count();
                assert!(crates > 25, "地圖 {map}：箱子太少 {crates}");
            }
        }
    }

    #[test]
    fn teams_need_an_even_number() {
        let teams = Options { teams: true, ..Options::default() };
        assert!(WaterBalls::can_start(&teams, 5).is_err());
        assert!(WaterBalls::can_start(&teams, 6).is_ok());
    }

    /// 只有電腦的一整局；回傳（平均一回合幾秒, 被漲潮沖走的比例）
    fn bot_game(bots: usize, options: Options) -> (f64, f64) {
        let goal = options.goal;
        let mut t = Table::new(0, bots, options);
        let start = t.now;
        let (mut outs, mut tides) = (0, 0);
        for _ in 0..60_000 {
            if t.g.finished() {
                break;
            }
            t.wait(40);
            for e in t.events("out") {
                outs += 1;
                tides += i32::from(e["how"] == "tide");
            }
        }
        assert!(t.g.finished(), "打不完");
        assert!(t.g.winners.iter().all(|&w| t.g.rounds[w] == goal));
        (t.now.duration_since(start).as_secs_f64() / f64::from(t.g.round), f64::from(tides) / f64::from(outs))
    }

    #[test]
    fn bots_finish_duels() {
        let (secs, tides) = bot_game(2, Options::default());
        assert!((15.0..160.0).contains(&secs), "一回合 {secs} 秒、{tides} 被沖走");
    }

    #[test]
    fn bots_finish_a_full_free_for_all() {
        let (secs, tides) = bot_game(7, Options::default());
        assert!((20.0..150.0).contains(&secs), "一回合 {secs} 秒");
        assert!(tides < 0.6, "大部分應該是被打敗的，{tides} 被沖走");
    }

    #[test]
    fn bots_finish_team_games() {
        let (secs, _) = bot_game(6, Options { teams: true, ..Options::default() });
        assert!((15.0..160.0).contains(&secs), "一回合 {secs} 秒");
    }
}
