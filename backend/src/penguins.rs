//! 企鵝相撲（派對房間，房間本身見 `party.rs`）。2～8 人，人不夠可以加電腦。
//!
//! 一群企鵝站在六角形冰塊拼成的浮冰上，每一輪：
//! 1. 瞄準（`Stage::Aim`）：大家同時決定往哪滑、多大力，別人看不到。都鎖定或時間到就一起出發。
//! 2. 滑行（`Slide`）：伺服器算完整段碰撞，把每 `FRAME_MS` 的位置一次送出去，用戶端照著播。滑出冰面就掉進海裡。
//! 3. 沉冰（`Sink`）：瞄準時就看得到裂縫的冰塊沉掉，還站在上面的也掉下去。裂的冰從外圈開始，一輪比一輪多。
//!
//! 剩一隻就贏這一盤，先贏指定盤數的人贏整局；最後幾隻同時掉下去這盤就不算。
//! 冰上會出現魚，滑過去吃掉會變胖：撞人更有力、比較撞不動，但起步慢一點（`Body::radius`、`mass`）。
//! 沒瞄準的留在原地；斷線的由電腦代打。電腦玩家把幾十種打法各模擬一次（`think`），只看得到冰面和大家的位置，
//! 不知道別人瞄哪裡，所以假設別人不動或朝最近的人衝。

use std::{collections::HashMap, f64::consts::TAU, sync::Arc, time::Duration};

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tokio::time::Instant;

use crate::{
    AppState,
    party::{Ctx, Parties, PartyGame, Rng, To, shuffle},
};

/// 六角座標最大到多少（陣列的大小）
const EDGE: i32 = 7;
const SPAN: usize = (EDGE * 2 + 1) as usize;
/// 全力衝的初速（單位是六角形的邊長／秒），冰面每秒減掉的速度
const MAX_SPEED: f64 = 8.4;
const DRAG: f64 = 4.0;
/// 碰撞保留多少速度
const BOUNCE: f64 = 0.96;
const STEP: f64 = 1.0 / 90.0;
/// 一輪最久滑幾秒
const MAX_SLIDE: f64 = 6.0;
pub const FRAME_MS: u64 = 50;
const MAX_FAT: u8 = 2;

const READY_TIME: Duration = Duration::from_millis(2200);
/// 出發前先亮大家的箭頭
const LEAD_MS: u64 = 700;
/// 滑完停一下
const REST_MS: u64 = 450;
const SINK_TIME: Duration = Duration::from_millis(1500);
const SET_END_TIME: Duration = Duration::from_millis(4500);
const OFFLINE_WAIT: Duration = Duration::from_secs(3);

pub const AIM_CHOICES: [u16; 4] = [8, 12, 20, 40];
pub const GOAL_CHOICES: [u8; 4] = [1, 2, 3, 5];

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Options {
    /// 先贏幾盤
    pub goal: u8,
    pub aim_secs: u16,
    /// 冰上會不會出現魚
    pub fish: bool,
}

impl Default for Options {
    fn default() -> Self {
        Self { goal: 2, aim_secs: 12, fish: true }
    }
}

type Hex = (i32, i32);

/// 六角座標 → 平面（尖角朝上，邊長 1）
fn center((q, r): Hex) -> (f64, f64) {
    (3f64.sqrt() * (f64::from(q) + f64::from(r) / 2.0), 1.5 * f64::from(r))
}

/// 平面上這一點在哪一塊
fn hex_at(x: f64, y: f64) -> Hex {
    let r = y / 1.5;
    let q = x / 3f64.sqrt() - r / 2.0;
    let s = -q - r;
    let (mut rq, mut rr, rs) = (q.round(), r.round(), s.round());
    let (dq, dr, ds) = ((rq - q).abs(), (rr - r).abs(), (rs - s).abs());
    if dq > dr && dq > ds {
        rq = -rr - rs;
    } else if dr > ds {
        rr = -rq - rs;
    }
    (rq as i32, rr as i32)
}

/// 離中心幾格
fn ring((q, r): Hex) -> i32 {
    q.abs().max(r.abs()).max((q + r).abs())
}

const NEIGHBORS: [Hex; 6] = [(1, 0), (0, 1), (-1, 1), (-1, 0), (0, -1), (1, -1)];

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Ice {
    None,
    Solid,
    /// 這一輪滑完就沉
    Cracked,
}

/// 冰面
#[derive(Clone)]
struct Floe([[Ice; SPAN]; SPAN]);

impl Floe {
    fn get(&self, (q, r): Hex) -> Ice {
        if q.abs() > EDGE || r.abs() > EDGE { Ice::None } else { self.0[(q + EDGE) as usize][(r + EDGE) as usize] }
    }

    fn set(&mut self, (q, r): Hex, ice: Ice) {
        self.0[(q + EDGE) as usize][(r + EDGE) as usize] = ice;
    }

    fn holds(&self, x: f64, y: f64) -> bool {
        self.get(hex_at(x, y)) != Ice::None
    }

    fn tiles(&self) -> impl Iterator<Item = (Hex, Ice)> + '_ {
        (-EDGE..=EDGE)
            .flat_map(|q| (-EDGE..=EDGE).map(move |r| (q, r)))
            .map(|h| (h, self.get(h)))
            .filter(|t| t.1 != Ice::None)
    }

    fn count(&self) -> usize {
        self.tiles().count()
    }

    /// 四種形狀，大小照人數
    fn new(shape: usize, players: usize) -> Self {
        let size = match players {
            0..=3 => 3,
            4..=5 => 4,
            _ => 5,
        };
        let mut floe = Self([[Ice::None; SPAN]; SPAN]);
        for q in -EDGE..=EDGE {
            for r in -EDGE..=EDGE {
                let h = (q, r);
                let far = ring(h);
                let inside = match shape {
                    // 甜甜圈：中間是海
                    1 => far <= size && far > size - 3,
                    // 雪花：三條寬的路交叉
                    2 => far <= size + 1 && [q, r, q + r].iter().any(|v| v.abs() <= 1),
                    // 兩座冰島，中間一條橋
                    3 => {
                        let gap = size - 1;
                        ring((q - gap, r)) < size - 1 || ring((q + gap, r)) < size - 1 || (r.abs() <= 1 && far <= gap)
                    }
                    _ => far <= size,
                };
                if inside {
                    floe.set(h, Ice::Solid);
                }
            }
        }
        floe
    }
}

pub const SHAPES: usize = 4;

#[derive(Clone, Copy, Debug)]
struct Body {
    seat: usize,
    x: f64,
    y: f64,
    vx: f64,
    vy: f64,
    fat: u8,
    alive: bool,
}

impl Body {
    fn radius(&self) -> f64 {
        0.56 + 0.1 * f64::from(self.fat)
    }

    fn mass(&self) -> f64 {
        1.0 + 0.7 * f64::from(self.fat)
    }

    fn launch(&mut self, aim: Aim) {
        let v = MAX_SPEED * aim.power * (1.0 - 0.07 * f64::from(self.fat));
        (self.vx, self.vy) = (aim.angle.cos() * v, aim.angle.sin() * v);
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
struct Aim {
    angle: f64,
    power: f64,
}

/// 一段滑行的過程，給用戶端播
#[derive(Clone, Debug, Default)]
struct Replay {
    /// 出發時的魚和每隻的胖瘦（吃到的在 `eats`）
    fish: Vec<Option<Hex>>,
    fat: Vec<u8>,
    /// 出發時誰還在冰上：播完之前 view 裡的名單照這個，才不會先看到結果
    alive: Vec<bool>,
    /// 每 `FRAME_MS` 一格，依座位放 [x, y, x, y…]
    frames: Vec<Vec<f64>>,
    /// (毫秒, x, y, 多大力 0～1)
    hits: Vec<(u64, f64, f64, f64)>,
    /// (毫秒, 座位)
    falls: Vec<(u64, usize)>,
    /// (毫秒, 座位, 第幾條魚)
    eats: Vec<(u64, usize, usize)>,
}

fn round2(v: f64) -> f64 {
    (v * 100.0).round() / 100.0
}

/// 從現在的速度滑到大家都停下來；`replay` 有給就把過程記下來
fn slide(bodies: &mut [Body], floe: &Floe, fish: &mut Vec<Option<Hex>>, mut replay: Option<&mut Replay>) {
    let snap = |bodies: &[Body]| bodies.iter().flat_map(|b| [round2(b.x), round2(b.y)]).collect::<Vec<_>>();
    let steps = (MAX_SLIDE / STEP) as u64;
    let per_frame = (FRAME_MS as f64 / 1000.0 / STEP).round() as u64;
    if let Some(r) = &mut replay {
        r.frames.push(snap(bodies));
    }
    for step in 1..=steps {
        let at = (step as f64 * STEP * 1000.0) as u64;
        let mut moving = false;
        for b in bodies.iter_mut() {
            let v = b.vx.hypot(b.vy);
            if v <= 0.0 {
                continue;
            }
            // 掉下去的再飄一點點就停，畫面上是滑出去再落水
            let next = if b.alive { v - DRAG * STEP } else { v * 0.93 - 0.02 };
            if next <= 0.0 {
                (b.vx, b.vy) = (0.0, 0.0);
                continue;
            }
            moving = true;
            (b.vx, b.vy) = (b.vx * next / v, b.vy * next / v);
            b.x += b.vx * STEP;
            b.y += b.vy * STEP;
            if !b.alive {
                continue;
            }
            if !floe.holds(b.x, b.y) {
                b.alive = false;
                if let Some(r) = &mut replay {
                    r.falls.push((at, b.seat));
                }
                continue;
            }
            for (i, slot) in fish.iter_mut().enumerate() {
                let Some(h) = *slot else { continue };
                let (fx, fy) = center(h);
                if (b.x - fx).hypot(b.y - fy) < b.radius() + 0.35 {
                    *slot = None;
                    b.fat = (b.fat + 1).min(MAX_FAT);
                    if let Some(r) = &mut replay {
                        r.eats.push((at, b.seat, i));
                    }
                }
            }
        }
        for i in 0..bodies.len() {
            for j in i + 1..bodies.len() {
                let (head, tail) = bodies.split_at_mut(j);
                let (a, b) = (&mut head[i], &mut tail[0]);
                if !a.alive || !b.alive {
                    continue;
                }
                let (dx, dy) = (b.x - a.x, b.y - a.y);
                let (gap, dist) = (a.radius() + b.radius(), dx.hypot(dy));
                if dist >= gap {
                    continue;
                }
                // 完全疊在一起時隨便挑一個方向推開
                let (nx, ny) = if dist > 1e-6 { (dx / dist, dy / dist) } else { (1.0, 0.0) };
                let (ma, mb) = (a.mass(), b.mass());
                let push = (gap - dist) / (ma + mb);
                a.x -= nx * push * mb;
                a.y -= ny * push * mb;
                b.x += nx * push * ma;
                b.y += ny * push * ma;
                let closing = (a.vx - b.vx) * nx + (a.vy - b.vy) * ny;
                if closing <= 0.0 {
                    continue;
                }
                let impulse = (1.0 + BOUNCE) * closing / (1.0 / ma + 1.0 / mb);
                a.vx -= impulse / ma * nx;
                a.vy -= impulse / ma * ny;
                b.vx += impulse / mb * nx;
                b.vy += impulse / mb * ny;
                if let Some(r) = &mut replay
                    && closing > 0.4
                {
                    let (x, y) = (round2(a.x + nx * a.radius()), round2(a.y + ny * a.radius()));
                    r.hits.push((at, x, y, round2((closing / MAX_SPEED).min(1.0))));
                }
            }
        }
        if let Some(r) = &mut replay
            && step % per_frame == 0
        {
            r.frames.push(snap(bodies));
        }
        if !moving {
            break;
        }
    }
    if let Some(r) = &mut replay {
        r.frames.push(snap(bodies));
    }
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Persona {
    /// 專挑旁邊的人撞
    Bully,
    /// 守著中間
    Zen,
    /// 等別人打完
    Sly,
    /// 看心情
    Wild,
}

const BOT_PERSONAS: [(Persona, &str); 4] =
    [(Persona::Bully, "橫綱阿企"), (Persona::Zen, "冰上禪師"), (Persona::Sly, "滑頭"), (Persona::Wild, "暴走企鵝")];

impl Persona {
    fn of_bot(name: &str, pid: u32) -> Self {
        BOT_PERSONAS
            .iter()
            .find(|(_, n)| name.starts_with(*n))
            .map_or(BOT_PERSONAS[pid as usize % BOT_PERSONAS.len()].0, |(p, _)| *p)
    }

    /// （撞掉一個人值多少, 自己掉下去扣多少, 離中心每一格扣多少, 判斷的隨機量）
    fn taste(self) -> (f64, f64, f64, f64) {
        match self {
            Persona::Bully => (3.4, 3.2, 0.05, 0.5),
            Persona::Zen => (1.6, 5.0, 0.3, 0.3),
            Persona::Sly => (2.2, 4.4, 0.16, 0.2),
            Persona::Wild => (2.8, 2.4, 0.04, 1.6),
        }
    }
}

#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
enum Stage {
    /// 新的一盤，大家走上冰面
    Ready,
    Aim,
    Slide,
    Sink,
    SetEnd,
    End,
}

#[derive(Clone, Copy, Default, Debug)]
struct Totals {
    wins: u32,
}

pub struct Penguins {
    options: Options,
    pids: Vec<u32>,
    names: Vec<String>,
    bots: Vec<bool>,
    online: Vec<bool>,
    personas: Vec<Persona>,
    stage: Stage,
    stage_at: Instant,
    next_at: Option<Instant>,
    deadline: Option<Instant>,
    /// 第幾盤、這盤第幾輪（從 1 開始）
    set: u32,
    round: u32,
    shape: usize,
    floe: Floe,
    bodies: Vec<Body>,
    fish: Vec<Option<Hex>>,
    aims: Vec<Option<Aim>>,
    locked: Vec<bool>,
    replay: Option<Replay>,
    /// 這一輪沉掉的冰塊、跟著沉下去的人
    sinking: Vec<Hex>,
    sunk: Vec<usize>,
    bot_at: Vec<Option<Instant>>,
    offline_since: Vec<Option<Instant>>,
    /// 贏了幾盤
    points: Vec<u8>,
    /// 這盤的贏家（同時掉光是 None）
    set_winner: Option<usize>,
    winners: Vec<usize>,
    totals: HashMap<u32, Totals>,
    game: u32,
}

impl Penguins {
    fn n(&self) -> usize {
        self.pids.len()
    }

    fn alive(&self) -> impl Iterator<Item = usize> + '_ {
        self.bodies.iter().filter(|b| b.alive).map(|b| b.seat)
    }

    fn go(&mut self, stage: Stage, wait: Option<Duration>, ctx: &mut Ctx) {
        self.stage = stage;
        self.stage_at = ctx.now;
        self.next_at = wait.map(|w| ctx.now + w);
        self.deadline = None;
        ctx.changed();
    }

    fn start_set(&mut self, ctx: &mut Ctx) {
        self.set += 1;
        self.round = 0;
        // 第一盤一定是最單純的圓形，之後每盤換一種
        self.shape = if self.set == 1 { 0 } else { (self.shape + 1 + ctx.rng.below(SHAPES - 1)) % SHAPES };
        self.floe = Floe::new(self.shape, self.n());
        self.fish.clear();
        self.replay = None;
        self.sinking.clear();
        self.sunk.clear();
        self.set_winner = None;
        self.place(ctx.rng);
        self.go(Stage::Ready, Some(READY_TIME), ctx);
    }

    /// 平均站成一圈：每個人找最靠近理想位置、還沒人站的冰塊
    fn place(&mut self, rng: &mut Rng) {
        let mut free: Vec<Hex> = self.floe.tiles().map(|t| t.0).collect();
        let reach = free.iter().map(|&h| center(h).0.hypot(center(h).1)).fold(0.0, f64::max) * 0.66;
        let turn = rng.range(0.0, TAU);
        let mut order: Vec<usize> = (0..self.n()).collect();
        shuffle(rng, &mut order);
        self.bodies.clear();
        for (k, &seat) in order.iter().enumerate() {
            let a = turn + TAU * k as f64 / self.n() as f64;
            let (gx, gy) = (a.cos() * reach, a.sin() * reach);
            let far = |h: &Hex| (center(*h).0 - gx).hypot(center(*h).1 - gy);
            let i = (0..free.len()).min_by(|&i, &j| far(&free[i]).total_cmp(&far(&free[j]))).unwrap_or(0);
            let (x, y) = center(free.swap_remove(i));
            self.bodies.push(Body { seat, x, y, vx: 0.0, vy: 0.0, fat: 0, alive: true });
        }
        self.bodies.sort_by_key(|b| b.seat);
    }

    fn start_aim(&mut self, ctx: &mut Ctx) {
        self.round += 1;
        self.replay = None;
        self.sinking.clear();
        self.sunk.clear();
        self.crack(ctx.rng);
        if self.options.fish && self.round % 2 == 0 {
            self.drop_fish(ctx.rng);
        }
        self.aims.fill(None);
        self.locked.fill(false);
        self.go(Stage::Aim, None, ctx);
        self.deadline = Some(ctx.now + Duration::from_secs(u64::from(self.options.aim_secs)));
        for s in 0..self.n() {
            self.bot_at[s] = self.bots[s].then(|| ctx.now + Duration::from_secs_f64(ctx.rng.range(1.0, 4.0)));
            if !self.online[s] {
                self.offline_since[s] = Some(ctx.now);
            }
        }
    }

    /// 選這一輪滑完要沉的冰：從邊緣挑，一輪比一輪多；打太久就整片都裂，一定會結束
    fn crack(&mut self, rng: &mut Rng) {
        let left = self.floe.count();
        let want = match self.round {
            1 => left / 12,
            r if r >= 11 => left,
            r => (left as f64 * (0.1 + 0.035 * f64::from(r))).ceil() as usize,
        };
        let mut picked = 0;
        while picked < want {
            // 旁邊有缺口的才算邊緣；裂過的也當缺口，才會一塊一塊往裡面吃
            let mut rim: Vec<Hex> = self
                .floe
                .tiles()
                .filter(|&(h, ice)| {
                    ice == Ice::Solid && NEIGHBORS.iter().any(|d| self.floe.get((h.0 + d.0, h.1 + d.1)) != Ice::Solid)
                })
                .map(|t| t.0)
                .collect();
            if rim.is_empty() {
                break;
            }
            shuffle(rng, &mut rim);
            // 一批最多挑邊緣的一半，免得一次吃掉一整圈
            for h in rim.iter().take((want - picked).min(rim.len().div_ceil(2))) {
                self.floe.set(*h, Ice::Cracked);
                picked += 1;
            }
        }
    }

    fn drop_fish(&mut self, rng: &mut Rng) {
        let spots: Vec<Hex> = self
            .floe
            .tiles()
            .filter(|&(h, ice)| {
                let (x, y) = center(h);
                ice == Ice::Solid
                    && !self.fish.contains(&Some(h))
                    && self.bodies.iter().all(|b| !b.alive || (b.x - x).hypot(b.y - y) > 1.6)
            })
            .map(|t| t.0)
            .collect();
        if !spots.is_empty() {
            self.fish.push(Some(spots[rng.below(spots.len())]));
        }
    }

    fn all_locked(&self) -> bool {
        self.alive().all(|s| self.locked[s])
    }

    fn launch(&mut self, ctx: &mut Ctx) {
        for b in &mut self.bodies {
            (b.vx, b.vy) = (0.0, 0.0);
            if b.alive
                && let Some(aim) = self.aims[b.seat]
            {
                b.launch(aim);
            }
        }
        let mut replay = Replay {
            fish: self.fish.clone(),
            fat: self.bodies.iter().map(|b| b.fat).collect(),
            alive: self.bodies.iter().map(|b| b.alive).collect(),
            ..Replay::default()
        };
        slide(&mut self.bodies, &self.floe, &mut self.fish, Some(&mut replay));
        let ms = LEAD_MS + replay.frames.len().saturating_sub(1) as u64 * FRAME_MS + REST_MS;
        self.replay = Some(replay);
        self.go(Stage::Slide, Some(Duration::from_millis(ms)), ctx);
    }

    fn sink(&mut self, ctx: &mut Ctx) {
        for (h, ice) in self.floe.tiles().collect::<Vec<_>>() {
            if ice == Ice::Cracked {
                self.floe.set(h, Ice::None);
                self.sinking.push(h);
            }
        }
        for f in &mut self.fish {
            if f.is_some_and(|h| self.floe.get(h) == Ice::None) {
                *f = None;
            }
        }
        for b in &mut self.bodies {
            if b.alive && !self.floe.holds(b.x, b.y) {
                b.alive = false;
                self.sunk.push(b.seat);
            }
        }
        self.go(Stage::Sink, Some(SINK_TIME), ctx);
    }

    /// 沉完冰：剩一隻以下就結束這盤
    fn after_sink(&mut self, ctx: &mut Ctx) {
        let alive: Vec<usize> = self.alive().collect();
        if alive.len() > 1 {
            self.start_aim(ctx);
            return;
        }
        self.set_winner = alive.first().copied();
        if let Some(w) = self.set_winner {
            self.points[w] += 1;
            if self.points[w] >= self.options.goal {
                self.winners = vec![w];
                self.totals.entry(self.pids[w]).or_default().wins += 1;
                ctx.announce(To::All, format!("{} 是今晚的橫綱！", self.names[w]), "ok");
                self.go(Stage::End, None, ctx);
                return;
            }
        }
        self.go(Stage::SetEnd, Some(SET_END_TIME), ctx);
    }

    /// 電腦（或代打）想一種打法：候選的方向和力道各模擬一次，挑最划算的
    fn think(&self, seat: usize, persona: Persona, rng: &mut Rng) -> Aim {
        let me = self.bodies[seat];
        let foes: Vec<Body> = self.bodies.iter().filter(|b| b.alive && b.seat != seat).copied().collect();
        let (kill, fall, center_cost, noise) = persona.taste();
        let mut options = vec![Aim { angle: 0.0, power: 0.0 }];
        for f in &foes {
            let to = (f.y - me.y).atan2(f.x - me.x);
            for power in [0.45, 0.7, 1.0] {
                options.push(Aim { angle: to + rng.range(-0.06, 0.06), power });
            }
            options.push(Aim { angle: to + rng.range(-0.3, 0.3), power: rng.range(0.5, 1.0) });
        }
        // 往比較安全的冰塊移
        let safe: Vec<Hex> = self.floe.tiles().filter(|t| t.1 == Ice::Solid).map(|t| t.0).collect();
        for _ in 0..8 {
            if safe.is_empty() {
                break;
            }
            let (x, y) = center(safe[rng.below(safe.len())]);
            let far = (x - me.x).hypot(y - me.y);
            let power = ((2.0 * DRAG * far).sqrt() / MAX_SPEED).min(1.0);
            options.push(Aim { angle: (y - me.y).atan2(x - me.x), power });
        }
        for _ in 0..6 {
            options.push(Aim { angle: rng.range(0.0, TAU), power: rng.range(0.3, 1.0) });
        }
        // 別人會怎麼動：都不動，或是朝離自己最近的人衝
        let charge = |b: &Body| {
            self.bodies
                .iter()
                .filter(|o| o.alive && o.seat != b.seat)
                .min_by(|p, q| (p.x - b.x).hypot(p.y - b.y).total_cmp(&(q.x - b.x).hypot(q.y - b.y)))
                .map(|o| Aim { angle: (o.y - b.y).atan2(o.x - b.x), power: 0.75 })
        };
        let mut best = (f64::NEG_INFINITY, options[0]);
        for aim in options {
            let mut score = rng.range(-noise, noise);
            for scene in 0..2 {
                let mut bodies = self.bodies.clone();
                for b in &mut bodies {
                    (b.vx, b.vy) = (0.0, 0.0);
                    if b.seat == seat {
                        b.launch(aim);
                    } else if scene == 1
                        && b.alive
                        && let Some(a) = charge(b)
                    {
                        b.launch(a);
                    }
                }
                let mut fish = self.fish.clone();
                slide(&mut bodies, &self.floe, &mut fish, None);
                let safe = |b: &Body| b.alive && self.floe.get(hex_at(b.x, b.y)) == Ice::Solid;
                for b in &bodies {
                    if b.seat == seat {
                        if safe(b) {
                            score -= b.x.hypot(b.y) * center_cost;
                            score += 0.5 * f64::from(b.fat - me.fat);
                        } else {
                            score -= fall;
                        }
                    } else if foes.iter().any(|f| f.seat == b.seat) && !safe(b) && scene == 0 {
                        score += kill;
                    }
                }
            }
            if score > best.0 {
                best = (score, aim);
            }
        }
        best.1
    }
}

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Action {
    /// 往哪滑（弧度，x 往右、y 往下）、多大力（0～1）；`lock` 是決定了
    Aim { angle: f64, power: f64, lock: bool },
}

impl PartyGame for Penguins {
    const ID: &'static str = "penguins";
    const MIN_PLAYERS: usize = 2;
    const MAX_PLAYERS: usize = 8;
    const MAX_BOTS: usize = 7;
    const TICK: Duration = Duration::from_millis(50);

    type Options = Options;
    type Action = Action;

    fn rooms(state: &AppState) -> &Arc<Parties<Self>> {
        &state.penguins
    }

    fn check_options(options: Options) -> Result<Options, String> {
        if !AIM_CHOICES.contains(&options.aim_secs) {
            return Err("瞄準時間只能選 8、12、20 或 40 秒".into());
        }
        if !GOAL_CHOICES.contains(&options.goal) {
            return Err("只能選先贏 1、2、3 或 5 盤".into());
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
            deadline: None,
            set: 0,
            round: 0,
            shape: 0,
            floe: Floe::new(0, n),
            bodies: Vec::new(),
            fish: Vec::new(),
            aims: vec![None; n],
            locked: vec![false; n],
            replay: None,
            sinking: Vec::new(),
            sunk: Vec::new(),
            bot_at: vec![None; n],
            offline_since: vec![None; n],
            points: vec![0; n],
            set_winner: None,
            winners: Vec::new(),
            totals: previous.map(|p| p.totals.clone()).unwrap_or_default(),
            game: previous.map_or(1, |p| p.game + 1),
        };
        ctx.system(To::All, format!("第 {} 局開始：先贏 {} 盤的是橫綱", game.game, options.goal));
        game.start_set(ctx);
        game
    }

    fn act(&mut self, seat: usize, action: Action, ctx: &mut Ctx) -> Result<(), String> {
        let Action::Aim { angle, power, lock } = action;
        if self.stage != Stage::Aim {
            // 時間到的同時送來的
            ctx.quiet();
            return Ok(());
        }
        if !self.bodies[seat].alive {
            return Err("你已經掉進海裡了，等下一盤".into());
        }
        if !angle.is_finite() || !power.is_finite() {
            return Err("這個方向怪怪的".into());
        }
        self.aims[seat] = Some(Aim { angle, power: power.clamp(0.0, 1.0) });
        if self.locked[seat] == lock {
            // 還在拉，別人看不到，不用重送
            ctx.quiet();
            return Ok(());
        }
        self.locked[seat] = lock;
        if self.all_locked() {
            self.launch(ctx);
        }
        Ok(())
    }

    fn tick(&mut self, ctx: &mut Ctx) {
        let due = self.next_at.is_some_and(|t| ctx.now >= t);
        match self.stage {
            Stage::Ready if due => self.start_aim(ctx),
            Stage::Aim => {
                // 一次只讓一隻電腦想，免得同一瞬間全部一起算
                let ready = self.alive().find(|&s| {
                    let gone = !self.bots[s]
                        && !self.online[s]
                        && self.offline_since[s].is_some_and(|t| ctx.now.duration_since(t) >= OFFLINE_WAIT);
                    !self.locked[s] && (gone || self.bot_at[s].is_some_and(|t| ctx.now >= t))
                });
                if let Some(s) = ready {
                    self.aims[s] = Some(self.think(s, self.personas[s], ctx.rng));
                    self.locked[s] = true;
                    ctx.changed();
                }
                if self.deadline.is_some_and(|d| ctx.now >= d) || self.all_locked() {
                    self.launch(ctx);
                }
            }
            Stage::Slide if due => self.sink(ctx),
            Stage::Sink if due => self.after_sink(ctx),
            Stage::SetEnd if due => self.start_set(ctx),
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
        let running = self.replay.as_ref().filter(|_| self.stage == Stage::Slide);
        let seats: Vec<Value> = (0..self.n())
            .map(|s| {
                let b = &self.bodies[s];
                json!({
                    "online": self.online[s],
                    "alive": running.map_or(b.alive, |r| r.alive[s]),
                    "x": round2(b.x),
                    "y": round2(b.y),
                    "fat": b.fat,
                    "locked": self.stage == Stage::Aim && self.locked[s],
                    "points": self.points[s],
                    "wins": self.totals.get(&self.pids[s]).map_or(0, |t| t.wins),
                })
            })
            .collect();
        let replay = running.map(|r| {
            json!({
                "frameMs": FRAME_MS,
                "leadMs": LEAD_MS,
                "fish": r.fish,
                "fat": r.fat,
                "frames": r.frames,
                "hits": r.hits,
                "falls": r.falls,
                "eats": r.eats,
                // 出發了才看得到大家瞄哪裡
                "aims": self.aims,
            })
        });
        json!({
            "stage": self.stage,
            // 這個階段過了多久：重連的人從中間接著播
            "stageMs": now.saturating_duration_since(self.stage_at).as_millis() as u64,
            "game": self.game,
            "set": self.set,
            "round": self.round,
            "options": self.options,
            "you": seat,
            "tiles": self.floe.tiles().map(|((q, r), ice)| (q, r, u8::from(ice == Ice::Cracked))).collect::<Vec<_>>(),
            "fish": self.fish,
            "seats": seats,
            "aim": seat.and_then(|s| self.aims[s]).filter(|_| self.stage == Stage::Aim),
            "replay": replay,
            "sinking": self.sinking,
            "sunk": self.sunk,
            "setWinner": self.set_winner,
            "winners": self.winners,
            "endsIn": self.deadline.map(ms),
            "nextIn": self.next_at.filter(|_| self.stage == Stage::SetEnd).map(ms),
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
        g: Penguins,
        seats: Vec<SeatInfo>,
        rng: Rng,
        now: Instant,
    }

    impl Table {
        fn new(humans: usize, bots: usize, options: Options) -> Self {
            let seats: Vec<SeatInfo> = (0..humans + bots)
                .map(|i| {
                    let bot = i >= humans;
                    let name = if bot { Penguins::bot_name(i - humans + 1) } else { format!("P{i}") };
                    SeatInfo { pid: i as u32 + 1, name, bot, online: true }
                })
                .collect();
            let mut rng = Rng::new();
            let now = Instant::now();
            let mut out = Outbox::default();
            let g = Penguins::start(&options, None, &mut test_ctx(now, &mut rng, &seats, &mut out));
            Self { g, seats, rng, now }
        }

        fn with<R>(&mut self, f: impl FnOnce(&mut Penguins, &mut Ctx) -> R) -> R {
            let mut out = Outbox::default();
            let mut ctx = test_ctx(self.now, &mut self.rng, &self.seats, &mut out);
            f(&mut self.g, &mut ctx)
        }

        fn wait(&mut self, ms: u64) {
            self.now += Duration::from_millis(ms);
            self.with(|g, ctx| g.tick(ctx));
        }

        fn aim(&mut self, seat: usize, angle: f64, power: f64) {
            self.with(|g, ctx| g.act(seat, Action::Aim { angle, power, lock: true }, ctx)).unwrap();
        }

        /// 開始瞄準，把企鵝放到指定位置、冰面全部是好的
        fn rig(&mut self, spots: &[(f64, f64)]) {
            self.wait(READY_TIME.as_millis() as u64);
            assert_eq!(self.g.stage, Stage::Aim);
            self.g.floe = Floe::new(0, 6);
            for (b, &(x, y)) in self.g.bodies.iter_mut().zip(spots) {
                (b.x, b.y) = (x, y);
            }
        }
    }

    #[test]
    fn hexes_round_trip() {
        for q in -EDGE..=EDGE {
            for r in -EDGE..=EDGE {
                let (x, y) = center((q, r));
                assert_eq!(hex_at(x, y), (q, r));
                assert_eq!(hex_at(x + 0.5, y - 0.3), (q, r));
            }
        }
        assert_eq!(Floe::new(0, 2).count(), 37);
        for shape in 0..SHAPES {
            for n in [2, 5, 8] {
                let floe = Floe::new(shape, n);
                assert!(floe.count() >= n * 4, "形狀 {shape}、{n} 人只有 {} 塊", floe.count());
            }
        }
    }

    #[test]
    fn a_head_on_hit_passes_the_speed_on() {
        let mut t = Table::new(2, 0, Options::default());
        t.rig(&[(-3.0, 0.0), (0.0, 0.0)]);
        t.aim(0, 0.0, 0.8);
        t.aim(1, 0.0, 0.0);
        assert_eq!(t.g.stage, Stage::Slide);
        let (a, b) = (t.g.bodies[0], t.g.bodies[1]);
        // 撞人的幾乎停在原地，被撞的滑出去
        assert!(a.x > -1.6 && a.x < 0.2, "{a:?}");
        assert!(b.x > 1.0, "{b:?}");
        assert!(a.y.abs() < 1e-9 && b.y.abs() < 1e-9);
        let r = t.g.replay.as_ref().unwrap();
        assert_eq!(r.hits.len(), 1);
        assert!(r.frames.len() > 10 && r.frames.iter().all(|f| f.len() == 4));
    }

    #[test]
    fn fat_penguins_are_harder_to_move() {
        let push = |fat: u8| {
            let floe = Floe::new(0, 8);
            let body = |x: f64, fat| Body { seat: 0, x, y: 0.0, vx: 0.0, vy: 0.0, fat, alive: true };
            let mut bodies = [body(-3.0, 0), body(0.0, fat)];
            bodies[0].launch(Aim { angle: 0.0, power: 0.8 });
            slide(&mut bodies, &floe, &mut vec![], None);
            bodies[1].x
        };
        assert!(push(0) > push(1) + 0.5 && push(1) > push(2), "{} {} {}", push(0), push(1), push(2));
    }

    #[test]
    fn sliding_off_the_ice_is_out() {
        let mut t = Table::new(2, 0, Options { goal: 1, ..Options::default() });
        t.rig(&[(0.0, 0.0), (6.5, 0.0)]);
        t.aim(1, 0.0, 1.0);
        t.aim(0, 0.0, 0.0);
        assert!(!t.g.bodies[1].alive);
        assert_eq!(t.g.replay.as_ref().unwrap().falls[0].1, 1);
        assert_eq!(t.g.view(None, t.now)["seats"][1]["alive"], true, "播完之前不要劇透");
        for _ in 0..200 {
            t.wait(50);
        }
        assert_eq!((t.g.stage, t.g.winners.clone()), (Stage::End, vec![0]));
    }

    #[test]
    fn cracked_ice_sinks_after_the_slide() {
        let mut t = Table::new(3, 0, Options::default());
        t.rig(&[(0.0, 0.0), (3.4641, 0.0), (-3.4641, 0.0)]);
        t.g.floe.set((2, 0), Ice::Cracked);
        (0..3).for_each(|s| t.aim(s, 0.0, 0.0));
        while t.g.stage == Stage::Slide {
            t.wait(50);
        }
        assert_eq!((t.g.stage, t.g.sunk.clone()), (Stage::Sink, vec![1]));
        assert_eq!(t.g.floe.get((2, 0)), Ice::None);
        t.wait(SINK_TIME.as_millis() as u64);
        assert_eq!((t.g.stage, t.g.round), (Stage::Aim, 2), "還有兩隻，繼續");
    }

    #[test]
    fn eating_a_fish_makes_you_fat() {
        let mut t = Table::new(2, 0, Options::default());
        t.rig(&[(-3.0, 0.0), (0.0, 4.5)]);
        t.g.fish = vec![Some((0, 0))];
        t.aim(0, 0.0, 0.7);
        t.aim(1, 0.0, 0.0);
        assert_eq!((t.g.bodies[0].fat, t.g.fish[0]), (1, None));
        assert_eq!(t.g.replay.as_ref().unwrap().eats[0].1, 0);
    }

    #[test]
    fn aims_stay_secret_until_the_launch() {
        let mut t = Table::new(3, 0, Options::default());
        t.wait(READY_TIME.as_millis() as u64);
        t.aim(0, 1.2345, 0.5);
        for seat in [Some(1), None] {
            let v = t.g.view(seat, t.now);
            assert_eq!(v["seats"][0]["locked"], true);
            assert!(v["aim"].is_null() && v["replay"].is_null());
            assert!(!v.to_string().contains("1.2345"));
        }
        assert_eq!(t.g.view(Some(0), t.now)["aim"]["angle"], 1.2345);
        t.aim(1, 0.0, 0.0);
        t.aim(2, 0.0, 0.0);
        assert_eq!(t.g.view(None, t.now)["replay"]["aims"][0]["angle"], 1.2345);
    }

    #[test]
    fn unlocked_aims_still_launch_when_time_runs_out() {
        let mut t = Table::new(2, 0, Options::default());
        t.rig(&[(-3.0, 0.0), (0.0, 4.5)]);
        t.with(|g, ctx| g.act(0, Action::Aim { angle: 0.0, power: 0.5, lock: false }, ctx)).unwrap();
        t.wait(12_000);
        assert_eq!(t.g.stage, Stage::Slide);
        assert!(t.g.bodies[0].x > -2.0, "拉到一半的也算");
        assert_eq!(t.g.bodies[1].x, 0.0, "沒瞄準的留在原地");
    }

    #[test]
    fn bots_finish_matches_of_every_size() {
        for n in [2, 3, 5, 8] {
            let mut t = Table::new(0, n, Options { goal: 2, ..Options::default() });
            let mut rounds = 0;
            for _ in 0..20_000 {
                if t.g.finished() {
                    break;
                }
                t.wait(200);
                rounds = rounds.max(t.g.round);
            }
            assert!(t.g.finished(), "{n} 隻打不完：{:?} 第 {} 盤", t.g.stage, t.g.set);
            assert_eq!(t.g.points[t.g.winners[0]], 2);
            assert!(rounds <= 12, "一盤打了 {rounds} 輪");
        }
    }

    #[test]
    fn thinking_beats_random_shots() {
        // 會想的對上亂衝的，會想的贏比較多
        let mut wins = 0;
        for _ in 0..12 {
            let mut t = Table::new(1, 1, Options { goal: 3, fish: false, ..Options::default() });
            t.g.personas[1] = Persona::Sly;
            for _ in 0..20_000 {
                if t.g.finished() {
                    break;
                }
                if t.g.stage == Stage::Aim && !t.g.locked[0] && t.g.bodies[0].alive {
                    let (angle, power) = (t.rng.range(0.0, TAU), t.rng.range(0.2, 1.0));
                    t.aim(0, angle, power);
                }
                t.wait(200);
            }
            wins += usize::from(t.g.winners == [1]);
        }
        assert!(wins >= 9, "12 局只贏 {wins} 局");
    }
}
