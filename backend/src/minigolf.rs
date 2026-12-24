//! 迷你高爾夫（派對房間，房間本身見 `party.rs`）。1～8 人，可以加電腦。
//!
//! 大家在同一個球道上同時打、不用等別人，球不會互撞。拖好方向和力道送過來，伺服器把整段滾動算完（`roll`），
//! 用事件把路線送給大家播；球停了、進洞或掉水裡，要等播完才公布（`Rolling::until`）。掉水裡加一桿、回到原位。
//! 風車和移動的門照這一洞開始後的時間轉，用戶端送出當時畫面上的時間，差一點點延遲也打得到看到的那個空隙。
//!
//! 球道在 `minigolf/courses.rs`。打滿 `MAX_STROKES` 桿或時間到還沒進洞記 `FAILED` 桿，全部打完桿數最少的贏。
//! 電腦玩家用走到洞口的距離（`World::reach`，繞開牆和水）替每一種打法打分數，再照個性加上誤差。

mod courses;

use std::{
    collections::{BinaryHeap, HashMap},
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
use courses::{COURSES, Course, P, Zone};

const BALL: f64 = 6.0;
/// 球心離牆的線多近算碰到
const HIT: f64 = 10.0;
const CUP: f64 = 9.0;
/// 太快會直接飛過洞口
const CUP_SPEED: f64 = 340.0;
const MAX_SPEED: f64 = 640.0;
const GRASS: f64 = 190.0;
const SAND: f64 = 950.0;
const ICE: f64 = 42.0;
const STEP: f64 = 1.0 / 240.0;
const MAX_ROLL: u32 = 240 * 11;
const PORTAL: f64 = 12.0;

/// 路線每幾毫秒一點
pub const FRAME_MS: u64 = 25;
const FRAME_STEPS: u32 = 6;
const MAX_STROKES: u8 = 9;
const FAILED: u8 = 10;

const INTRO_TIME: Duration = Duration::from_millis(3400);
const HOLE_TIME: Duration = Duration::from_millis(7000);
const OFFLINE_WAIT: Duration = Duration::from_secs(4);
/// 用戶端送來的時間最多可以比伺服器早多少
const LAG_MS: u64 = 700;

pub const HOLE_CHOICES: [u8; 3] = [3, 6, 9];
pub const TIME_CHOICES: [u16; 3] = [45, 75, 120];

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Options {
    pub holes: u8,
    /// 一洞最多幾秒
    pub secs: u16,
}

impl Default for Options {
    fn default() -> Self {
        Self { holes: 9, secs: 75 }
    }
}

fn inside(z: &Zone, x: f64, y: f64) -> bool {
    if z.3 == 0.0 { (x - z.0).hypot(y - z.1) < z.2 } else { x > z.0 && x < z.0 + z.2 && y > z.1 && y < z.1 + z.3 }
}

fn in_polygon(poly: &[P], x: f64, y: f64) -> bool {
    let mut odd = false;
    for i in 0..poly.len() {
        let (a, b) = (poly[i], poly[(i + 1) % poly.len()]);
        if (a.1 > y) != (b.1 > y) && x < (b.0 - a.0) * (y - a.1) / (b.1 - a.1) + a.0 {
            odd = !odd;
        }
    }
    odd
}

/// 線段上離這一點最近的地方
fn closest(a: P, b: P, x: f64, y: f64) -> P {
    let (dx, dy) = (b.0 - a.0, b.1 - a.1);
    let len = dx * dx + dy * dy;
    let k = if len > 0.0 { (((x - a.0) * dx + (y - a.1) * dy) / len).clamp(0.0, 1.0) } else { 0.0 };
    (a.0 + dx * k, a.1 + dy * k)
}

fn crosses(a: P, b: P, c: P, d: P) -> bool {
    let side = |p: P, q: P, r: P| (q.0 - p.0) * (r.1 - p.1) - (q.1 - p.1) * (r.0 - p.0);
    side(a, b, c) * side(a, b, d) < 0.0 && side(c, d, a) * side(c, d, b) < 0.0
}

const CELL: f64 = 20.0;
const NODE: f64 = 10.0;

/// 一個球道算好的東西：附近有哪些牆、每一點走到洞口多遠
struct World {
    course: &'static Course,
    walls: Vec<(P, P)>,
    cols: usize,
    /// 每一格（`CELL`）附近的牆
    near: Vec<Vec<u16>>,
    nodes: (usize, usize),
    reach: Vec<f64>,
}

impl World {
    fn new(course: &'static Course) -> Self {
        let mut walls = Vec::new();
        for loops in [course.rooms, course.blocks] {
            for poly in loops {
                walls.extend((0..poly.len()).map(|i| (poly[i], poly[(i + 1) % poly.len()])));
            }
        }
        for line in course.walls {
            walls.extend(line.windows(2).map(|w| (w[0], w[1])));
        }
        let cols = (course.size.0 / CELL).ceil() as usize + 1;
        let rows = (course.size.1 / CELL).ceil() as usize + 1;
        let near = (0..rows * cols)
            .map(|i| {
                let (x, y) = (((i % cols) as f64 + 0.5) * CELL, ((i / cols) as f64 + 0.5) * CELL);
                let close = |&(a, b): &(P, P)| {
                    let p = closest(a, b, x, y);
                    (p.0 - x).hypot(p.1 - y) < CELL * 0.71 + HIT + 4.0
                };
                (0..walls.len()).filter(|&w| close(&walls[w])).map(|w| w as u16).collect()
            })
            .collect();
        let nodes = ((course.size.0 / NODE) as usize + 1, (course.size.1 / NODE) as usize + 1);
        let mut world = Self { course, walls, cols, near, nodes, reach: Vec::new() };
        world.reach = world.distances();
        world
    }

    fn near(&self, x: f64, y: f64) -> &[u16] {
        let i = (y.max(0.0) / CELL) as usize * self.cols + ((x.max(0.0) / CELL) as usize).min(self.cols - 1);
        self.near.get(i).map_or(&[], Vec::as_slice)
    }

    fn on_course(&self, x: f64, y: f64) -> bool {
        self.course.rooms.iter().any(|r| in_polygon(r, x, y)) && !self.course.blocks.iter().any(|b| in_polygon(b, x, y))
    }

    /// 從洞口往外擴散，每個點走到洞口最短多遠（不穿牆、不走水裡，傳送門可以走）
    fn distances(&self) -> Vec<f64> {
        let (w, h) = self.nodes;
        let spot = |i: usize| ((i % w) as f64 * NODE, (i / w) as f64 * NODE);
        let open: Vec<bool> = (0..w * h)
            .map(|i| {
                let (x, y) = spot(i);
                self.on_course(x, y)
                    && !self.course.water.iter().any(|z| inside(z, x, y))
                    && self.walls.iter().all(|&(a, b)| {
                        let p = closest(a, b, x, y);
                        (p.0 - x).hypot(p.1 - y) > HIT - 3.0
                    })
            })
            .collect();
        let mut best = vec![f64::INFINITY; w * h];
        let mut heap = BinaryHeap::new();
        let cup = self.course.cup;
        for i in 0..w * h {
            let (x, y) = spot(i);
            let far = (x - cup.0).hypot(y - cup.1);
            if far < NODE * 1.5 {
                best[i] = far;
                heap.push((std::cmp::Reverse((far * 16.0) as u64), i));
            }
        }
        while let Some((_, i)) = heap.pop() {
            let (x, y) = spot(i);
            let mut visit = |j: usize, cost: f64, best: &mut Vec<f64>| {
                if best[i] + cost < best[j] - 1e-6 {
                    best[j] = best[i] + cost;
                    heap.push((std::cmp::Reverse((best[j] * 16.0) as u64), j));
                }
            };
            for (dx, dy) in [(1, 0), (-1, 0), (0, 1), (0, -1), (1, 1), (1, -1), (-1, 1), (-1, -1)] {
                let (cx, cy) = ((i % w) as i32 + dx, (i / w) as i32 + dy);
                if cx < 0 || cy < 0 || cx >= w as i32 || cy >= h as i32 {
                    continue;
                }
                let j = cy as usize * w + cx as usize;
                if open[j] && !self.walls.iter().any(|&(a, b)| crosses(a, b, (x, y), spot(j))) {
                    visit(j, NODE * f64::from(dx * dx + dy * dy).sqrt(), &mut best);
                }
            }
            // 倒著走傳送門：從出口附近回到入口附近
            for &(a, b) in self.course.portals {
                for (from, to) in [(a, b), (b, a)] {
                    if (x - from.0).hypot(y - from.1) < NODE * 1.5 {
                        for j in 0..w * h {
                            let (jx, jy) = spot(j);
                            if open[j] && (jx - to.0).hypot(jy - to.1) < NODE * 1.5 {
                                visit(j, NODE, &mut best);
                            }
                        }
                    }
                }
            }
        }
        best
    }

    /// 走到洞口多遠；走不到的地方很遠
    fn reach(&self, x: f64, y: f64) -> f64 {
        let (w, h) = self.nodes;
        let (cx, cy) = ((x / NODE).round() as i32, (y / NODE).round() as i32);
        let mut best = 2000.0f64;
        for dy in -1..=1 {
            for dx in -1..=1 {
                let (nx, ny) = (cx + dx, cy + dy);
                if nx < 0 || ny < 0 || nx >= w as i32 || ny >= h as i32 {
                    continue;
                }
                let spot = (f64::from(nx) * NODE, f64::from(ny) * NODE);
                let d = self.reach[ny as usize * w + nx as usize] + (spot.0 - x).hypot(spot.1 - y);
                if d < best && !self.walls.iter().any(|&(a, b)| crosses(a, b, (x, y), spot)) {
                    best = d;
                }
            }
        }
        best
    }

    /// 移動的門現在在哪、往哪移動
    fn gate(g: &(P, P, P, f64), t: f64) -> (P, P, P) {
        let w = std::f64::consts::TAU / g.3;
        let (k, v) = ((w * t).sin(), (w * t).cos() * w);
        let shift = |p: P| (p.0 + g.2.0 * k, p.1 + g.2.1 * k);
        (shift(g.0), shift(g.1), (g.2.0 * v, g.2.1 * v))
    }
}

#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
enum Fate {
    Rest,
    Water,
    Cup,
}

struct Roll {
    /// [x, y, x, y…]，每 `FRAME_MS` 一點，最後一點是停下來的地方
    path: Vec<f64>,
    end: P,
    fate: Fate,
    ms: u64,
}

fn round1(v: f64) -> f64 {
    (v * 10.0).round() / 10.0
}

/// 從 `start` 用這個速度打出去；`at` 是這一洞開始後幾秒（風車的位置）
fn roll(world: &World, start: P, velocity: P, at: f64) -> Roll {
    let c = world.course;
    let (mut x, mut y) = start;
    let (mut vx, mut vy) = velocity;
    let mut path = vec![round1(x), round1(y)];
    let mut fate = Fate::Rest;
    let mut portal_rest = 0u32;
    // 碰到會動或不會動的東西：推開、照相對速度反彈
    let bounce = |x: &mut f64, y: &mut f64, vx: &mut f64, vy: &mut f64, p: P, gap: f64, wall: P, keep: f64| {
        let (dx, dy) = (*x - p.0, *y - p.1);
        let far = dx.hypot(dy);
        if far >= gap || far < 1e-9 {
            return false;
        }
        let (nx, ny) = (dx / far, dy / far);
        *x = p.0 + nx * gap;
        *y = p.1 + ny * gap;
        let into = (*vx - wall.0) * nx + (*vy - wall.1) * ny;
        if into < 0.0 {
            *vx -= (1.0 + keep) * into * nx;
            *vy -= (1.0 + keep) * into * ny;
        }
        true
    };
    for step in 1..=MAX_ROLL {
        let t = at + f64::from(step) * STEP;
        let drag = if c.sand.iter().any(|z| inside(z, x, y)) {
            SAND
        } else if c.ice.iter().any(|z| inside(z, x, y)) {
            ICE
        } else {
            GRASS
        };
        let (mut ax, mut ay) = (0.0, 0.0);
        for (z, pull) in c.slopes {
            if inside(z, x, y) {
                (ax, ay) = (ax + pull.0, ay + pull.1);
            }
        }
        for (z, dir) in c.boosts {
            if inside(z, x, y) && vx * dir.0 + vy * dir.1 < 520.0 {
                (ax, ay) = (ax + dir.0 * 1700.0, ay + dir.1 * 1700.0);
            }
        }
        let speed = vx.hypot(vy);
        // 洞口邊緣有一點凹，慢慢滾過去會被吸進去
        let (hx, hy) = (c.cup.0 - x, c.cup.1 - y);
        let hole = hx.hypot(hy);
        if hole < CUP && speed < CUP_SPEED {
            fate = Fate::Cup;
            (x, y) = c.cup;
            break;
        }
        if hole < CUP * 2.0 && speed < 170.0 {
            (ax, ay) = (ax + hx / hole * 420.0, ay + hy / hole * 420.0);
        }
        if speed > 0.0 {
            let slow = (speed - drag * STEP).max(0.0) / speed;
            (vx, vy) = (vx * slow, vy * slow);
        }
        if vx.hypot(vy) < 4.0 && ax.hypot(ay) <= drag {
            break;
        }
        (vx, vy) = (vx + ax * STEP, vy + ay * STEP);
        (x, y) = (x + vx * STEP, y + vy * STEP);
        for &w in world.near(x, y) {
            let (a, b) = world.walls[w as usize];
            let p = closest(a, b, x, y);
            bounce(&mut x, &mut y, &mut vx, &mut vy, p, HIT, (0.0, 0.0), 0.78);
        }
        for &(bx, by, r) in c.bumpers {
            if bounce(&mut x, &mut y, &mut vx, &mut vy, (bx, by), r + BALL, (0.0, 0.0), 0.95) {
                // 彈簧柱至少彈這麼快
                let v = vx.hypot(vy).max(1.0);
                let boost = (330.0 / v).max(1.0);
                (vx, vy) = (vx * boost, vy * boost);
            }
        }
        for &(hub, len, arms, spin) in c.mills {
            if (x - hub.0).hypot(y - hub.1) > len + HIT {
                continue;
            }
            for k in 0..arms {
                let a = spin * t + std::f64::consts::TAU * f64::from(k) / f64::from(arms);
                let p = closest(hub, (hub.0 + a.cos() * len, hub.1 + a.sin() * len), x, y);
                let wall = (-spin * (p.1 - hub.1), spin * (p.0 - hub.0));
                bounce(&mut x, &mut y, &mut vx, &mut vy, p, HIT, wall, 0.6);
            }
        }
        for g in c.gates {
            let (a, b, wall) = World::gate(g, t);
            let p = closest(a, b, x, y);
            bounce(&mut x, &mut y, &mut vx, &mut vy, p, HIT, wall, 0.6);
        }
        portal_rest = portal_rest.saturating_sub(1);
        if portal_rest == 0 {
            for &(a, b) in c.portals {
                for (from, to) in [(a, b), (b, a)] {
                    if portal_rest == 0 && (x - from.0).hypot(y - from.1) < PORTAL {
                        (x, y) = to;
                        portal_rest = 110;
                        // 播放時看得出是跳過去的：兩邊各留一點
                        path.extend([from.0, from.1, to.0, to.1]);
                    }
                }
            }
        }
        if c.water.iter().any(|z| inside(z, x, y)) {
            fate = Fate::Water;
            break;
        }
        // 被夾到牆外面（理論上不會）：當作沒打
        if !(-40.0..=c.size.0 + 40.0).contains(&x) || !(-40.0..=c.size.1 + 40.0).contains(&y) {
            (x, y) = start;
            break;
        }
        if step % FRAME_STEPS == 0 {
            path.extend([round1(x), round1(y)]);
        }
    }
    if fate == Fate::Rest && !world.on_course(x, y) {
        (x, y) = start;
    }
    path.extend([round1(x), round1(y)]);
    let ms = (path.len() as u64 / 2 - 1) * FRAME_MS;
    Roll { path, end: (round1(x), round1(y)), fate, ms }
}

fn velocity(angle: f64, power: f64) -> P {
    // 力道和滾多遠成正比（距離是速度的平方）
    let v = MAX_SPEED * power.clamp(0.0, 1.0).sqrt();
    (angle.cos() * v, angle.sin() * v)
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Persona {
    Master,
    Rookie,
    Strong,
    Steady,
}

const BOT_PERSONAS: [(Persona, &str); 4] = [
    (Persona::Steady, "穩穩推"),
    (Persona::Rookie, "推桿新手"),
    (Persona::Master, "果嶺大師"),
    (Persona::Strong, "蠻力王"),
];

impl Persona {
    fn of_bot(name: &str, pid: u32) -> Self {
        BOT_PERSONAS
            .iter()
            .find(|(_, n)| name.starts_with(*n))
            .map_or(BOT_PERSONAS[pid as usize % BOT_PERSONAS.len()].0, |(p, _)| *p)
    }

    /// （角度偏幾弧度, 力道偏幾成, 試幾種打法, 離洞多近才會瞄洞口）
    fn skill(self) -> (f64, f64, usize, f64) {
        match self {
            Persona::Master => (0.03, 0.07, 45, 200.0),
            Persona::Steady => (0.06, 0.12, 26, 110.0),
            Persona::Strong => (0.06, 0.2, 24, 100.0),
            Persona::Rookie => (0.1, 0.2, 13, 70.0),
        }
    }
}

#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
enum Stage {
    Intro,
    Play,
    /// 這一洞打完，看成績
    Hole,
    End,
}

#[derive(Clone, Copy, Debug)]
struct Rolling {
    until: Instant,
    end: P,
    fate: Fate,
}

#[derive(Clone, Copy, Debug)]
struct Ball {
    at: P,
    strokes: u8,
    holed: bool,
    rolling: Option<Rolling>,
}

impl Ball {
    fn done(&self) -> bool {
        self.holed || self.strokes >= MAX_STROKES && self.rolling.is_none()
    }

    fn score(&self) -> u8 {
        if self.holed { self.strokes } else { FAILED }
    }
}

#[derive(Clone, Copy, Default, Debug)]
struct Totals {
    wins: u32,
}

pub struct MiniGolf {
    options: Options,
    pids: Vec<u32>,
    names: Vec<String>,
    bots: Vec<bool>,
    online: Vec<bool>,
    personas: Vec<Persona>,
    stage: Stage,
    stage_at: Instant,
    /// 這一洞開始的時間：風車照這個轉
    hole_at: Instant,
    next_at: Option<Instant>,
    deadline: Option<Instant>,
    /// 這局要打哪幾洞、現在第幾個
    list: Vec<usize>,
    hole: usize,
    world: World,
    balls: Vec<Ball>,
    /// 每個人每一洞幾桿
    cards: Vec<Vec<u8>>,
    ready: Vec<bool>,
    bot_at: Vec<Option<Instant>>,
    offline_since: Vec<Option<Instant>>,
    winners: Vec<usize>,
    totals: HashMap<u32, Totals>,
    game: u32,
}

impl MiniGolf {
    fn n(&self) -> usize {
        self.pids.len()
    }

    fn go(&mut self, stage: Stage, wait: Option<Duration>, ctx: &mut Ctx) {
        self.stage = stage;
        self.stage_at = ctx.now;
        self.next_at = wait.map(|w| ctx.now + w);
        self.deadline = None;
        ctx.changed();
    }

    fn total(&self, seat: usize) -> u32 {
        self.cards[seat].iter().map(|&s| u32::from(s)).sum()
    }

    fn start_hole(&mut self, ctx: &mut Ctx) {
        let course = &COURSES[self.list[self.hole]];
        self.world = World::new(course);
        self.balls = vec![Ball { at: course.tee, strokes: 0, holed: false, rolling: None }; self.n()];
        self.ready.fill(false);
        self.hole_at = ctx.now;
        self.go(Stage::Intro, Some(INTRO_TIME), ctx);
    }

    fn start_play(&mut self, ctx: &mut Ctx) {
        self.go(Stage::Play, None, ctx);
        self.deadline = Some(ctx.now + Duration::from_secs(u64::from(self.options.secs)));
        for s in 0..self.n() {
            self.bot_at[s] = self.bots[s].then(|| ctx.now + Duration::from_secs_f64(ctx.rng.range(0.8, 3.0)));
            if !self.online[s] {
                self.offline_since[s] = Some(ctx.now);
            }
        }
    }

    fn shoot(&mut self, seat: usize, angle: f64, power: f64, at_ms: u64, ctx: &mut Ctx) {
        let start = self.balls[seat].at;
        let r = roll(&self.world, start, velocity(angle, power), at_ms as f64 / 1000.0);
        let ball = &mut self.balls[seat];
        ball.strokes += 1;
        ball.rolling = Some(Rolling { until: ctx.now + Duration::from_millis(r.ms), end: r.end, fate: r.fate });
        ctx.emit(
            To::All,
            json!({
                "type": "shot",
                "seat": seat,
                "hole": self.hole,
                "at": at_ms,
                "power": round1(power * 100.0) / 100.0,
                "path": r.path,
                "fate": r.fate,
            }),
        );
        ctx.changed();
    }

    /// 播完了：公布停在哪
    fn land(&mut self, seat: usize, ctx: &mut Ctx) {
        let par = self.world.course.par;
        let ball = &mut self.balls[seat];
        let Some(r) = ball.rolling.take() else { return };
        match r.fate {
            Fate::Rest => ball.at = r.end,
            Fate::Water => ball.strokes = (ball.strokes + 1).min(MAX_STROKES),
            Fate::Cup => {
                ball.at = r.end;
                ball.holed = true;
                let name = &self.names[seat];
                if ball.strokes == 1 {
                    ctx.announce(To::All, format!("{name} 一桿進洞！！"), "accent");
                } else if ball.strokes < par {
                    ctx.announce(To::All, format!("{name} 低於標準桿進洞（{} 桿）", ball.strokes), "ok");
                }
            }
        }
        if self.bots[seat] {
            self.bot_at[seat] = Some(ctx.now + Duration::from_secs_f64(ctx.rng.range(0.9, 2.6)));
        }
        ctx.changed();
    }

    fn end_hole(&mut self, ctx: &mut Ctx) {
        for s in 0..self.n() {
            self.cards[s].push(self.balls[s].score());
        }
        if self.hole + 1 < self.list.len() {
            self.go(Stage::Hole, Some(HOLE_TIME), ctx);
            return;
        }
        let best = (0..self.n()).map(|s| self.total(s)).min().unwrap_or(0);
        self.winners = (0..self.n()).filter(|&s| self.total(s) == best).collect();
        for &w in &self.winners {
            self.totals.entry(self.pids[w]).or_default().wins += 1;
        }
        if self.n() > 1 {
            let names: Vec<&str> = self.winners.iter().map(|&w| self.names[w].as_str()).collect();
            ctx.announce(To::All, format!("{} 用 {best} 桿贏了這局！", names.join("、")), "ok");
        }
        self.go(Stage::End, None, ctx);
    }

    fn think(&self, seat: usize, persona: Persona, at_ms: u64, rng: &mut Rng) -> (f64, f64) {
        let start = self.balls[seat].at;
        let c = self.world.course;
        let at = at_ms as f64 / 1000.0;
        let (turn, push, tries, sure) = persona.skill();
        let far = self.world.reach(start.0, start.1);
        let judge = |angle: f64, power: f64| {
            let r = roll(&self.world, start, velocity(angle, power), at);
            match r.fate {
                Fate::Cup if far < sure => -1000.0,
                // 太遠的時候不會神準地算到進洞，只當作停在洞口附近
                Fate::Cup => 60.0,
                Fate::Water => far + 220.0,
                Fate::Rest => self.world.reach(r.end.0, r.end.1),
            }
        };
        let straight = (c.cup.1 - start.1).atan2(c.cup.0 - start.0);
        let mut best = (f64::INFINITY, straight, 0.5);
        for i in 0..tries {
            let angle =
                if i % 5 == 0 { straight + rng.range(-0.25, 0.25) } else { rng.range(0.0, std::f64::consts::TAU) };
            let power = rng.range(0.04, 1.0);
            let score = judge(angle, power);
            if score < best.0 {
                best = (score, angle, power);
            }
        }
        for spread in [0.12, 0.05, 0.02] {
            for _ in 0..tries / 6 {
                let angle = best.1 + rng.range(-spread, spread);
                let power = (best.2 + rng.range(-spread, spread) * 1.4).clamp(0.02, 1.0);
                let score = judge(angle, power);
                if score < best.0 {
                    best = (score, angle, power);
                }
            }
        }
        let power = best.2 * (1.0 + rng.range(-push, push)) + if persona == Persona::Strong { 0.03 } else { 0.0 };
        (best.1 + rng.range(-turn, turn), power.clamp(0.02, 1.0))
    }
}

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Action {
    /// 往哪打（弧度，x 往右、y 往下）、多大力（0～1）；`at` 是畫面上這一洞開始後幾毫秒
    Shoot { angle: f64, power: f64, at: f64 },
    /// 看完成績了
    Ready,
}

impl PartyGame for MiniGolf {
    const ID: &'static str = "minigolf";
    const MIN_PLAYERS: usize = 1;
    const MAX_PLAYERS: usize = 8;
    const MAX_BOTS: usize = 7;
    const TICK: Duration = Duration::from_millis(50);

    type Options = Options;
    type Action = Action;

    fn rooms(state: &AppState) -> &Arc<Parties<Self>> {
        &state.minigolf
    }

    fn check_options(options: Options) -> Result<Options, String> {
        if !HOLE_CHOICES.contains(&options.holes) {
            return Err("只能打 3、6 或 9 洞".into());
        }
        if !TIME_CHOICES.contains(&options.secs) {
            return Err("一洞只能選 45、75 或 120 秒".into());
        }
        Ok(options)
    }

    fn start(options: &Options, previous: Option<&Self>, ctx: &mut Ctx) -> Self {
        let n = ctx.seats.len();
        // 打不滿九洞就隨機挑，還是照順序（越後面越難）
        let mut list: Vec<usize> = (0..COURSES.len()).collect();
        shuffle(ctx.rng, &mut list);
        list.truncate(usize::from(options.holes));
        list.sort_unstable();
        let mut game = Self {
            options: options.clone(),
            pids: ctx.seats.iter().map(|s| s.pid).collect(),
            names: ctx.seats.iter().map(|s| s.name.clone()).collect(),
            bots: ctx.seats.iter().map(|s| s.bot).collect(),
            online: ctx.seats.iter().map(|s| s.online).collect(),
            personas: ctx.seats.iter().map(|s| Persona::of_bot(&s.name, s.pid)).collect(),
            stage: Stage::Intro,
            stage_at: ctx.now,
            hole_at: ctx.now,
            next_at: None,
            deadline: None,
            world: World::new(&COURSES[list[0]]),
            list,
            hole: 0,
            balls: Vec::new(),
            cards: vec![Vec::new(); n],
            ready: vec![false; n],
            bot_at: vec![None; n],
            offline_since: vec![None; n],
            winners: Vec::new(),
            totals: previous.map(|p| p.totals.clone()).unwrap_or_default(),
            game: previous.map_or(1, |p| p.game + 1),
        };
        ctx.system(To::All, format!("第 {} 局開始：打 {} 洞，桿數最少的贏", game.game, options.holes));
        game.start_hole(ctx);
        game
    }

    fn act(&mut self, seat: usize, action: Action, ctx: &mut Ctx) -> Result<(), String> {
        match action {
            Action::Shoot { angle, power, at } => {
                let ball = &self.balls[seat];
                // 時間到、球還在滾：晚到的就不理
                if self.stage != Stage::Play || ball.rolling.is_some() || ball.done() {
                    ctx.quiet();
                    return Ok(());
                }
                if !angle.is_finite() || !power.is_finite() || !at.is_finite() {
                    return Err("這一桿怪怪的".into());
                }
                let now = ctx.now.duration_since(self.hole_at).as_millis() as u64;
                let at = (at.max(0.0) as u64).clamp(now.saturating_sub(LAG_MS), now);
                self.shoot(seat, angle, power.clamp(0.01, 1.0), at, ctx);
            }
            Action::Ready => {
                if self.stage != Stage::Hole || self.ready[seat] {
                    ctx.quiet();
                    return Ok(());
                }
                self.ready[seat] = true;
                if (0..self.n()).all(|s| self.ready[s] || self.bots[s] || !self.online[s]) {
                    self.hole += 1;
                    self.start_hole(ctx);
                }
            }
        }
        Ok(())
    }

    fn tick(&mut self, ctx: &mut Ctx) {
        let due = self.next_at.is_some_and(|t| ctx.now >= t);
        match self.stage {
            Stage::Intro if due => self.start_play(ctx),
            Stage::Play => {
                for s in 0..self.n() {
                    if self.balls[s].rolling.is_some_and(|r| ctx.now >= r.until) {
                        self.land(s, ctx);
                    }
                }
                let over = self.deadline.is_some_and(|d| ctx.now >= d);
                if !over {
                    // 一次只讓一個電腦想，免得同一瞬間全部一起算
                    let next = (0..self.n()).find(|&s| {
                        let gone = !self.bots[s]
                            && !self.online[s]
                            && self.offline_since[s].is_some_and(|t| ctx.now.duration_since(t) >= OFFLINE_WAIT);
                        let ball = &self.balls[s];
                        ball.rolling.is_none() && !ball.done() && (gone || self.bot_at[s].is_some_and(|t| ctx.now >= t))
                    });
                    if let Some(s) = next {
                        let at = ctx.now.duration_since(self.hole_at).as_millis() as u64;
                        let (angle, power) = self.think(s, self.personas[s], at, ctx.rng);
                        if !self.bots[s] {
                            // 代打的也不要連發
                            self.offline_since[s] = Some(ctx.now);
                        }
                        self.shoot(s, angle, power, at, ctx);
                    }
                }
                // 時間到了也等還在滾的球停下來
                let rolling = self.balls.iter().any(|b| b.rolling.is_some());
                if !rolling && (over || self.balls.iter().all(Ball::done)) {
                    self.end_hole(ctx);
                }
            }
            Stage::Hole if due => {
                self.hole += 1;
                self.start_hole(ctx);
            }
            _ => {}
        }
    }

    fn presence(&mut self, seat: usize, online: bool, ctx: &mut Ctx) {
        self.online[seat] = online;
        self.offline_since[seat] = (!online).then_some(ctx.now);
        ctx.changed();
    }

    fn view(&self, seat: Option<usize>, now: Instant) -> Value {
        let ms = |t: Instant| t.saturating_duration_since(now).as_millis() as u64;
        let seats: Vec<Value> = (0..self.n())
            .map(|s| {
                let b = &self.balls[s];
                json!({
                    "online": self.online[s],
                    "x": b.at.0,
                    "y": b.at.1,
                    "strokes": b.strokes,
                    "holed": b.holed,
                    "rolling": b.rolling.is_some(),
                    "done": b.done(),
                    "card": self.cards[s],
                    "total": self.total(s),
                    "ready": self.ready[s],
                    "wins": self.totals.get(&self.pids[s]).map_or(0, |t| t.wins),
                })
            })
            .collect();
        json!({
            "stage": self.stage,
            "stageMs": now.saturating_duration_since(self.stage_at).as_millis() as u64,
            // 風車的時間
            "clock": now.saturating_duration_since(self.hole_at).as_millis() as u64,
            "game": self.game,
            "hole": self.hole,
            "pars": self.list.iter().map(|&i| COURSES[i].par).collect::<Vec<_>>(),
            "options": self.options,
            "you": seat,
            "course": self.world.course,
            "seats": seats,
            "maxStrokes": MAX_STROKES,
            "winners": self.winners,
            "endsIn": self.deadline.map(ms),
            "nextIn": self.next_at.filter(|_| self.stage == Stage::Hole).map(ms),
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
        g: MiniGolf,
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
                    let name = if bot { MiniGolf::bot_name(i - humans + 1) } else { format!("P{i}") };
                    SeatInfo { pid: i as u32 + 1, name, bot, online: true }
                })
                .collect();
            let mut rng = Rng::new();
            let now = Instant::now();
            let mut out = Outbox::default();
            let g = MiniGolf::start(&options, None, &mut test_ctx(now, &mut rng, &seats, &mut out));
            Self { g, seats, rng, now, out }
        }

        fn with<R>(&mut self, f: impl FnOnce(&mut MiniGolf, &mut Ctx) -> R) -> R {
            self.out = Outbox::default();
            let mut ctx = test_ctx(self.now, &mut self.rng, &self.seats, &mut self.out);
            f(&mut self.g, &mut ctx)
        }

        fn wait(&mut self, ms: u64) {
            self.now += Duration::from_millis(ms);
            self.with(|g, ctx| g.tick(ctx));
        }

        /// 從第 `hole` 個球道開始打
        fn at_hole(&mut self, hole: usize) {
            self.g.list = vec![hole, 0];
            self.g.hole = 0;
            self.with(|g, ctx| g.start_hole(ctx));
            self.wait(INTRO_TIME.as_millis() as u64);
            assert_eq!(self.g.stage, Stage::Play);
        }

        fn shoot(&mut self, seat: usize, angle: f64, power: f64) {
            let at = self.now.duration_since(self.g.hole_at).as_millis() as f64;
            self.with(|g, ctx| g.act(seat, Action::Shoot { angle, power, at }, ctx)).unwrap();
        }

        fn settle(&mut self) {
            for _ in 0..400 {
                self.wait(50);
                if self.g.balls.iter().all(|b| b.rolling.is_none()) {
                    return;
                }
            }
            panic!("球停不下來");
        }
    }

    const UP: f64 = -std::f64::consts::FRAC_PI_2;

    #[test]
    fn every_course_is_playable() {
        for (i, c) in COURSES.iter().enumerate() {
            let world = World::new(c);
            assert!(world.on_course(c.tee.0, c.tee.1), "第 {} 洞的發球台在場外", i + 1);
            assert!(world.on_course(c.cup.0, c.cup.1), "第 {} 洞的洞在場外", i + 1);
            let far = world.reach(c.tee.0, c.tee.1);
            assert!((200.0..1500.0).contains(&far), "第 {} 洞走不到洞口：{far}", i + 1);
            for p in [c.tee, c.cup] {
                assert!(!c.water.iter().any(|z| inside(z, p.0, p.1)));
            }
        }
    }

    #[test]
    fn balls_never_leave_the_course() {
        let mut rng = Rng::new();
        for c in &COURSES {
            let world = World::new(c);
            for _ in 0..60 {
                let v = velocity(rng.range(0.0, 6.3), rng.range(0.1, 1.0));
                let r = roll(&world, c.tee, v, rng.range(0.0, 20.0));
                assert!(world.on_course(r.end.0, r.end.1), "{} 跑出去了：{:?}", c.name, r.end);
                assert!(r.ms < 12_000);
                let wall = world.walls.iter().map(|&(a, b)| {
                    let p = closest(a, b, r.end.0, r.end.1);
                    (p.0 - r.end.0).hypot(p.1 - r.end.1)
                });
                assert!(wall.fold(f64::INFINITY, f64::min) > HIT - 2.0, "{} 卡在牆裡：{:?}", c.name, r.end);
            }
        }
    }

    #[test]
    fn a_putt_rolls_drops_and_scores() {
        let mut t = Table::new(1, 0, Options::default());
        t.at_hole(1);
        // 輕輕推：往上滾一小段
        t.shoot(0, UP, 0.1);
        assert!(t.g.balls[0].rolling.is_some());
        let v = t.g.view(None, t.now);
        assert_eq!(
            (v["seats"][0]["strokes"].as_u64(), v["seats"][0]["y"].as_f64()),
            (Some(1), Some(425.0)),
            "播完才公布"
        );
        t.settle();
        let y = t.g.balls[0].at.1;
        assert!((300.0..340.0).contains(&y), "{y}");
        // 把球放到洞口前面推進去
        t.g.balls[0].at = (180.0, 85.0);
        t.shoot(0, 0.0, 0.08);
        t.settle();
        assert!(t.g.balls[0].holed);
        assert_eq!(t.g.balls[0].strokes, 2);
        t.wait(50);
        assert_eq!((t.g.stage, t.g.cards[0].clone()), (Stage::Hole, vec![2]));
    }

    #[test]
    fn too_fast_flies_over_the_cup() {
        let world = World::new(&COURSES[0]);
        let r = roll(&world, (150.0, 170.0), (0.0, -600.0), 0.0);
        let first_pass = r.path.chunks(2).take(8).all(|p| p[1] > 30.0);
        assert!(first_pass && r.ms > 500, "太快不會直接進");
        let r = roll(&world, (150.0, 120.0), (0.0, -170.0), 0.0);
        assert_eq!(r.fate, Fate::Cup);
    }

    #[test]
    fn water_costs_a_stroke_and_puts_you_back() {
        let mut t = Table::new(1, 0, Options::default());
        t.at_hole(3);
        t.g.balls[0].at = (60.0, 380.0);
        t.shoot(0, UP, 0.3);
        t.settle();
        assert_eq!((t.g.balls[0].strokes, t.g.balls[0].at), (2, (60.0, 380.0)));
    }

    #[test]
    fn portals_jump_and_boosts_push() {
        let door = World::new(&COURSES[6]);
        let r = roll(&door, (225.0, 400.0), (0.0, -330.0), 0.0);
        assert!(r.end.1 < 215.0, "穿過傳送門到上面的房間：{:?}", r.end);
        let slide = World::new(&COURSES[5]);
        let r = roll(&slide, (65.0, 300.0), (0.0, -200.0), 0.0);
        let top = r.path.chunks(2).map(|p| p[1]).fold(f64::INFINITY, f64::min);
        assert!(top < 60.0, "加速帶推到最上面：{top}");
    }

    #[test]
    fn windmills_follow_the_clock() {
        let world = World::new(&COURSES[2]);
        let ends: Vec<P> =
            (0..12).map(|i| roll(&world, (120.0, 425.0), (0.0, -430.0), f64::from(i) * 0.1).end).collect();
        let through = ends.iter().filter(|e| e.1 < 225.0).count();
        assert!(through > 0 && through < 12, "有時候過得去、有時候被打回來：{ends:?}");
    }

    #[test]
    fn the_shot_clock_only_goes_back_a_little() {
        let mut t = Table::new(1, 0, Options::default());
        t.at_hole(2);
        t.wait(5000);
        t.with(|g, ctx| g.act(0, Action::Shoot { angle: UP, power: 0.2, at: 0.0 }, ctx)).unwrap();
        let now = t.now.duration_since(t.g.hole_at).as_millis() as u64;
        let (_, shot) = t.out.events().into_iter().find(|e| e.1["type"] == "shot").unwrap();
        assert_eq!(shot["at"].as_u64(), Some(now - LAG_MS));
    }

    #[test]
    fn running_out_of_strokes_or_time_scores_ten() {
        let mut t = Table::new(2, 0, Options { secs: 45, ..Options::default() });
        t.at_hole(1);
        for _ in 0..MAX_STROKES {
            t.shoot(0, UP, 0.02);
            t.settle();
        }
        assert!(t.g.balls[0].done() && !t.g.balls[0].holed);
        t.wait(45_000);
        assert_eq!(t.g.stage, Stage::Hole);
        assert_eq!(t.g.cards, [vec![FAILED], vec![FAILED]]);
    }

    /// 電腦在每一洞都打得進去，平均不會離標準桿太遠
    fn bot_average(hole: usize) -> f64 {
        let mut t = Table::new(0, 4, Options::default());
        t.at_hole(hole);
        for _ in 0..2000 {
            if t.g.stage != Stage::Play {
                break;
            }
            t.wait(100);
        }
        assert_eq!(t.g.stage, Stage::Hole, "第 {} 洞打不完", hole + 1);
        t.g.cards.iter().map(|c| f64::from(c[0])).sum::<f64>() / 4.0
    }

    #[test]
    fn bots_can_finish_the_front_holes() {
        for hole in 0..3 {
            let avg = bot_average(hole);
            let par = f64::from(COURSES[hole].par);
            assert!(avg < par + 3.5, "第 {} 洞平均 {avg} 桿（標準 {par}）", hole + 1);
        }
    }

    #[test]
    fn bots_can_finish_the_middle_holes() {
        for hole in 3..6 {
            let avg = bot_average(hole);
            let par = f64::from(COURSES[hole].par);
            assert!(avg < par + 3.5, "第 {} 洞平均 {avg} 桿（標準 {par}）", hole + 1);
        }
    }

    #[test]
    fn bots_can_finish_the_back_holes() {
        for hole in 6..9 {
            let avg = bot_average(hole);
            let par = f64::from(COURSES[hole].par);
            assert!(avg < par + 3.5, "第 {} 洞平均 {avg} 桿（標準 {par}）", hole + 1);
        }
    }

    #[test]
    fn a_whole_match_ends_with_the_lowest_score() {
        let mut t = Table::new(0, 3, Options { holes: 3, ..Options::default() });
        for _ in 0..6000 {
            if t.g.finished() {
                break;
            }
            t.wait(100);
        }
        assert!(t.g.finished());
        let best = (0..3).map(|s| t.g.total(s)).min().unwrap();
        assert!(t.g.winners.iter().all(|&w| t.g.total(w) == best));
        assert!(t.g.cards.iter().all(|c| c.len() == 3));
    }
}
