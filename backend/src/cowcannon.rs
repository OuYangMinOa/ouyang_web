//! 隔山打牛（派對房間，房間本身見 `party.rs`）。2～8 頭背著大砲的乳牛在一座會被炸爛的島上互轟，可以加電腦。
//!
//! 每一回合大家同時計畫（`Stage::Plan`）：走幾步、角度、力道、用哪種砲彈，別人看不到。都鎖定或時間到，
//! 伺服器把走路、所有砲彈、爆炸、被炸飛的牛一起算完（`resolve`），整段過程一次送給用戶端播（`Stage::Fire`）。
//! 血歸零或掉進水裡就出局，最後剩下的牛（或隊伍）贏；第七回合起漲潮，一定打得完。
//!
//! 座標：x 往右、y 往上，單位大約是一個像素；地面是每 `COL` 一格的高度（沒有懸空的土，炸掉下面、上面會塌下來）。
//! 走路（`walk`）、彈道（`fly`）和挖洞（`carve`）用戶端也有一份（cowcannon/physics.ts），預覽和播放才對得上，
//! 改這裡要一起改。電腦玩家把幾百種打法各模擬一次，再照個性加上誤差（`think`）。

use std::{collections::HashMap, sync::Arc, time::Duration};

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tokio::time::Instant;

use crate::{
    AppState,
    party::{Ctx, Parties, PartyGame, Rng, To, shuffle},
};

pub const WIDTH: f64 = 1600.0;
pub const COL: f64 = 4.0;
const COLS: usize = (WIDTH / COL) as usize + 1;
const WATER: f64 = 46.0;
/// 每秒往下加速多少、力道 100 的初速、一格風是多少加速度
const GRAVITY: f64 = 260.0;
const MAX_SPEED: f64 = 690.0;
const WIND_PULL: f64 = 5.0;
const STEP: f64 = 1.0 / 120.0;
/// 牛的中心離地多高、碰撞半徑、砲管多長
const COW_H: f64 = 20.0;
const COW_R: f64 = 21.0;
const BARREL: f64 = 28.0;
/// 一回合最多走多遠；一步走兩單位，一步最多爬多高
pub const MAX_WALK: f64 = 110.0;
const STRIDE: f64 = 2.0;
const CLIMB: f64 = 4.6;
const FRAME_MS: u64 = 50;
const FRAME_STEPS: u64 = 6;
/// 走完、停一下才開砲；每個人錯開一點，看得清楚
const FIRE_AT: u64 = 130;
const FIRE_GAP: u64 = 22;
const MAX_STEPS: u64 = 120 * 15;

const DROP_TIME: Duration = Duration::from_millis(2600);
const REST_TIME: Duration = Duration::from_millis(1700);
const OFFLINE_WAIT: Duration = Duration::from_secs(3);
/// 從第幾回合開始漲潮
const TIDE_ROUND: u32 = 7;

pub const PLAN_CHOICES: [u16; 4] = [15, 25, 40, 60];
pub const HP_CHOICES: [i32; 3] = [60, 100, 150];

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Options {
    pub hp: i32,
    pub plan_secs: u16,
    /// 分兩隊（座位單號一隊、雙號一隊）
    pub teams: bool,
    /// 0 隨機，1～4 是 `Map` 的順序
    pub map: u8,
}

impl Default for Options {
    fn default() -> Self {
        Self { hp: 100, plan_secs: 25, teams: false, map: 0 }
    }
}

/// 砲彈種類；順序就是用戶端按鈕的順序
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
#[repr(u8)]
enum Weapon {
    Dung,
    Triple,
    Melon,
    Bouncy,
    Drill,
    Shower,
    Mound,
    Warp,
    Milk,
}

const WEAPONS: usize = 9;

struct Spec {
    weapon: Weapon,
    /// 開局有幾發（255 是用不完）
    ammo: u8,
    radius: f64,
    damage: f64,
}

const SPECS: [Spec; WEAPONS] = [
    Spec { weapon: Weapon::Dung, ammo: 255, radius: 50.0, damage: 34.0 },
    Spec { weapon: Weapon::Triple, ammo: 2, radius: 38.0, damage: 20.0 },
    Spec { weapon: Weapon::Melon, ammo: 1, radius: 92.0, damage: 52.0 },
    Spec { weapon: Weapon::Bouncy, ammo: 2, radius: 54.0, damage: 38.0 },
    Spec { weapon: Weapon::Drill, ammo: 2, radius: 60.0, damage: 40.0 },
    Spec { weapon: Weapon::Shower, ammo: 1, radius: 34.0, damage: 18.0 },
    Spec { weapon: Weapon::Mound, ammo: 1, radius: 62.0, damage: 0.0 },
    Spec { weapon: Weapon::Warp, ammo: 1, radius: 0.0, damage: 0.0 },
    Spec { weapon: Weapon::Milk, ammo: 1, radius: 0.0, damage: 0.0 },
];

const MILK_HEAL: i32 = 35;
const CRATE_HEAL: i32 = 30;
/// 補給箱裡是一瓶急救牛奶，馬上補血
const CRATE_MILK: u8 = 100;

type Ground = Vec<f64>;

fn round1(v: f64) -> f64 {
    (v * 10.0).round() / 10.0
}

/// 這個 x 的地面高度；島外面是海
fn height(ground: &[f64], x: f64) -> f64 {
    if !(0.0..=WIDTH).contains(&x) {
        return 0.0;
    }
    let at = x / COL;
    let i = (at as usize).min(COLS - 2);
    let k = at - i as f64;
    ground[i] * (1.0 - k) + ground[i + 1] * k
}

/// 炸一個圓：圓裡的土不見，上面的土塌下來
fn carve(ground: &mut [f64], x: f64, y: f64, r: f64) {
    for (i, h) in ground.iter_mut().enumerate() {
        let dx = i as f64 * COL - x;
        if dx.abs() >= r {
            continue;
        }
        let half = (r * r - dx * dx).sqrt();
        let (low, high) = (y - half, y + half);
        if *h > high {
            *h -= high - low;
        } else if *h > low {
            *h = low;
        }
        *h = round1(h.max(0.0));
    }
}

/// 堆一座小土丘（一次最多墊高 `r` 的 1.3 倍）
fn heap(ground: &mut [f64], x: f64, y: f64, r: f64) {
    for (i, h) in ground.iter_mut().enumerate() {
        let dx = i as f64 * COL - x;
        if dx.abs() < r {
            let top = y + (r * r - dx * dx).sqrt();
            *h = round1(h.max(top.min(*h + r * 1.3)));
        }
    }
}

/// 從 `x` 走 `offset` 遠，回傳每一步的位置；太陡或前面是水就停下來
fn walk(ground: &[f64], water: f64, x: f64, offset: f64) -> Vec<f64> {
    let mut path = Vec::new();
    let mut at = x;
    let dir = offset.signum();
    for _ in 0..(offset.abs() / STRIDE) as usize {
        let next = at + dir * STRIDE;
        let h = height(ground, next);
        if h - height(ground, at) > CLIMB || h < water + 2.0 {
            break;
        }
        at = next;
        path.push(at);
    }
    path
}

#[derive(Clone, Copy, Debug)]
struct Shell {
    seat: usize,
    weapon: Weapon,
    x: f64,
    y: f64,
    vx: f64,
    vy: f64,
    age: u64,
    bounces: u8,
    /// 鑽地彈在土裡走了多遠；鑽出來之後就是一般的砲彈
    dug: f64,
    inside: bool,
    split: bool,
}

/// 一步之後的結果
enum Step {
    Go,
    /// 在這裡爆炸
    Boom,
    /// 花灑：在最高點散開
    Split,
    /// 掉進海裡或飛出去
    Gone,
}

fn fly(s: &mut Shell, ground: &[f64], water: f64, wind: f64) -> Step {
    s.age += 1;
    if s.inside {
        let v = s.vx.hypot(s.vy).max(1.0);
        s.x += s.vx * STEP * 0.8;
        s.y += s.vy * STEP * 0.8;
        s.dug += v * STEP * 0.8;
        if s.y > height(ground, s.x) {
            s.inside = false;
            return Step::Go;
        }
        return if s.dug > 300.0 || s.y < water * 0.4 { Step::Boom } else { Step::Go };
    }
    s.vx += wind * WIND_PULL * STEP;
    s.vy -= GRAVITY * STEP;
    s.x += s.vx * STEP;
    s.y += s.vy * STEP;
    if s.x < -260.0 || s.x > WIDTH + 260.0 {
        return Step::Gone;
    }
    if s.weapon == Weapon::Shower && !s.split && s.vy <= 0.0 {
        return Step::Split;
    }
    let h = height(ground, s.x);
    if s.y <= h {
        if s.weapon == Weapon::Drill && s.dug == 0.0 {
            (s.inside, s.dug) = (true, 1.0);
            return Step::Go;
        }
        if s.weapon == Weapon::Bouncy && s.bounces < 4 {
            s.bounces += 1;
            let slope = (height(ground, s.x + 6.0) - height(ground, s.x - 6.0)) / 12.0;
            let len = slope.hypot(1.0);
            let (nx, ny) = (-slope / len, 1.0 / len);
            let into = s.vx * nx + s.vy * ny;
            s.vx = (s.vx - 2.0 * into * nx) * 0.76;
            s.vy = (s.vy - 2.0 * into * ny) * 0.76;
            s.y = h + 1.5;
            return Step::Go;
        }
        return Step::Boom;
    }
    if s.y < water { Step::Gone } else { Step::Go }
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
struct Plan {
    /// 走多遠（負的往左）
    walk: f64,
    /// 砲管角度：0 是右邊，90 朝上，180 是左邊
    angle: f64,
    power: f64,
    weapon: u8,
}

#[derive(Clone, Debug)]
struct Cow {
    x: f64,
    y: f64,
    vx: f64,
    vy: f64,
    hp: i32,
    alive: bool,
    /// 上一個炸到他的人：被炸進水裡算他的
    blame: Option<usize>,
}

#[derive(Clone, Copy, Debug, Serialize)]
struct Crate {
    id: u32,
    x: f64,
    y: f64,
    /// 武器編號，或 `CRATE_MILK`
    item: u8,
}

/// 一回合的過程，給用戶端播；時間都是毫秒
#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
struct Replay {
    frame_ms: u64,
    /// 播放期間 view 裡的東西照開砲前的樣子，才不會先看到結果
    #[serde(skip)]
    before: Before,
    plans: Vec<Option<Plan>>,
    /// 每格依座位放 [x, y, x, y…]
    cows: Vec<Vec<f64>>,
    shells: Vec<ShellTrack>,
    blasts: Vec<Blast>,
    /// (毫秒, 座位, 血的變化, 之後剩多少)
    hurts: Vec<(u64, usize, i32, i32)>,
    /// (毫秒, 座位, 是不是落水, 誰幹的)
    deaths: Vec<(u64, usize, bool, Option<usize>)>,
    /// (毫秒, 座位, 補給箱, 裡面是什麼)
    picks: Vec<(u64, usize, u32, u8)>,
}

#[derive(Clone, Debug, Default)]
struct Before {
    ground: Ground,
    crates: Vec<Crate>,
    cows: Vec<(f64, f64, i32, bool)>,
    kills: Vec<u32>,
    dealt: Vec<i32>,
}

#[derive(Clone, Debug, Serialize)]
struct ShellTrack {
    seat: usize,
    weapon: u8,
    at: u64,
    /// 每 `FRAME_MS` 一點 [x, y, x, y…]，最後一點是爆炸的地方
    path: Vec<f64>,
}

#[derive(Clone, Copy, Debug, Serialize)]
struct Blast {
    at: u64,
    x: f64,
    y: f64,
    r: f64,
    weapon: u8,
    seat: usize,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Persona {
    /// 打得很準
    Sniper,
    /// 近視，常常打歪
    Blurry,
    /// 有大的就先丟大的
    Raging,
    /// 血少就喝奶、愛堆土
    Careful,
}

const BOT_PERSONAS: [(Persona, &str); 4] = [
    (Persona::Blurry, "近視阿牛"),
    (Persona::Sniper, "神射乳牛"),
    (Persona::Raging, "暴走牛魔王"),
    (Persona::Careful, "養生老牛"),
];

impl Persona {
    fn of_bot(name: &str, pid: u32) -> Self {
        BOT_PERSONAS
            .iter()
            .find(|(_, n)| name.starts_with(*n))
            .map_or(BOT_PERSONAS[pid as usize % BOT_PERSONAS.len()].0, |(p, _)| *p)
    }

    /// 角度和力道會偏多少
    fn wobble(self) -> f64 {
        match self {
            Persona::Sniper => 1.1,
            Persona::Blurry => 5.0,
            Persona::Raging => 3.2,
            Persona::Careful => 2.3,
        }
    }
}

#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
enum Stage {
    /// 開場，牛坐降落傘下來
    Drop,
    Plan,
    Fire,
    /// 打完停一下，看結果
    Rest,
    End,
}

#[derive(Clone, Copy, Default, Debug)]
struct Totals {
    wins: u32,
}

pub struct CowCannon {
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
    round: u32,
    wind: i32,
    water: f64,
    ground: Ground,
    cows: Vec<Cow>,
    crates: Vec<Crate>,
    crate_seq: u32,
    ammo: Vec<[u8; WEAPONS]>,
    plans: Vec<Option<Plan>>,
    locked: Vec<bool>,
    bot_at: Vec<Option<Instant>>,
    offline_since: Vec<Option<Instant>>,
    replay: Option<Replay>,
    kills: Vec<u32>,
    dealt: Vec<i32>,
    /// 出局的順序（越後面撐越久）
    out: Vec<usize>,
    winners: Vec<usize>,
    totals: HashMap<u32, Totals>,
    game: u32,
}

impl CowCannon {
    fn n(&self) -> usize {
        self.pids.len()
    }

    fn team(&self, seat: usize) -> usize {
        if self.options.teams { seat % 2 } else { seat }
    }

    fn alive(&self) -> impl Iterator<Item = usize> + '_ {
        (0..self.n()).filter(|&s| self.cows[s].alive)
    }

    fn go(&mut self, stage: Stage, wait: Option<Duration>, ctx: &mut Ctx) {
        self.stage = stage;
        self.stage_at = ctx.now;
        self.next_at = wait.map(|w| ctx.now + w);
        self.deadline = None;
        ctx.changed();
    }

    /// 每頭牛分到一段地：避開水和太陡的地方，腳下整平一點
    fn place(&mut self, rng: &mut Rng) {
        let n = self.n();
        let mut order: Vec<usize> = (0..n).collect();
        shuffle(rng, &mut order);
        self.cows = vec![Cow { x: 0.0, y: 0.0, vx: 0.0, vy: 0.0, hp: self.options.hp, alive: true, blame: None }; n];
        let dry: Vec<f64> = (12..COLS - 12)
            .map(|i| i as f64 * COL)
            .filter(|&x| (-6..=6).all(|k| height(&self.ground, x + f64::from(k) * COL) > WATER + 22.0))
            .collect();
        for (k, &seat) in order.iter().enumerate() {
            let slot = (k as f64 + rng.range(0.25, 0.75)) / n as f64;
            let x = dry[((dry.len() as f64 * slot) as usize).min(dry.len() - 1)];
            let level = height(&self.ground, x);
            let mid = (x / COL).round() as i32;
            for d in -5..=5i32 {
                let i = (mid + d) as usize;
                let k = (f64::from(d.abs()) / 6.0).powi(2);
                self.ground[i] = round1(level * (1.0 - k) + self.ground[i] * k);
            }
            (self.cows[seat].x, self.cows[seat].y) = (x, height(&self.ground, x));
        }
    }

    fn start_plan(&mut self, ctx: &mut Ctx) {
        self.round += 1;
        self.replay = None;
        if self.round > 1 {
            let shift = ctx.rng.below(9) as i32 - 4;
            self.wind = (self.wind + shift).clamp(-10, 10);
        }
        if self.round >= TIDE_ROUND {
            self.water += 9.0 * f64::from(self.round - TIDE_ROUND + 1);
            self.drown();
            if self.settle(ctx) {
                return;
            }
        }
        if self.round >= 2 && self.crates.len() < 3 && (self.round % 2 == 0 || ctx.rng.chance(0.4)) {
            self.drop_crate(ctx.rng);
        }
        self.plans.fill(None);
        self.locked.fill(false);
        self.go(Stage::Plan, None, ctx);
        self.deadline = Some(ctx.now + Duration::from_secs(u64::from(self.options.plan_secs)));
        for s in 0..self.n() {
            self.bot_at[s] = self.bots[s].then(|| ctx.now + Duration::from_secs_f64(ctx.rng.range(1.5, 6.0)));
            if !self.online[s] {
                self.offline_since[s] = Some(ctx.now);
            }
        }
    }

    /// 漲潮：站在水裡的出局，泡水的補給箱漂走
    fn drown(&mut self) {
        let water = self.water;
        for s in 0..self.n() {
            if self.cows[s].alive && self.cows[s].y + 6.0 < water {
                self.cows[s].alive = false;
                self.out.push(s);
            }
        }
        self.crates.retain(|c| c.y > water);
    }

    fn drop_crate(&mut self, rng: &mut Rng) {
        for _ in 0..30 {
            let x = round1(rng.range(60.0, WIDTH - 60.0));
            let y = height(&self.ground, x);
            let near = self.cows.iter().any(|c| c.alive && (c.x - x).abs() < 70.0);
            if y < self.water + 30.0 || near || self.crates.iter().any(|c| (c.x - x).abs() < 90.0) {
                continue;
            }
            // 三成是急救牛奶，其他是特殊砲彈
            let item = if rng.chance(0.3) { CRATE_MILK } else { 1 + rng.below(WEAPONS - 2) as u8 };
            self.crate_seq += 1;
            self.crates.push(Crate { id: self.crate_seq, x, y, item });
            return;
        }
    }

    fn all_locked(&self) -> bool {
        self.alive().all(|s| self.locked[s])
    }

    /// 給一箱補給：砲彈加一發，牛奶直接補血
    fn give(&mut self, seat: usize, c: Crate, at: u64, replay: &mut Replay) {
        replay.picks.push((at, seat, c.id, c.item));
        if c.item == CRATE_MILK {
            self.heal(seat, CRATE_HEAL, at, replay);
        } else {
            self.ammo[seat][c.item as usize] += 1;
        }
    }

    fn heal(&mut self, seat: usize, amount: i32, at: u64, replay: &mut Replay) {
        let cow = &mut self.cows[seat];
        let up = amount.min(self.options.hp.max(100) - cow.hp).max(0);
        cow.hp += up;
        replay.hurts.push((at, seat, up, cow.hp));
    }

    /// 炸在 (x, y)：挖洞、扣血、炸飛、打中補給箱
    fn blast(&mut self, shell: &Shell, at: u64, replay: &mut Replay) {
        let spec = &SPECS[shell.weapon as usize];
        let (x, y, by) = (shell.x, shell.y, shell.seat);
        let mark = Blast { at, x: round1(x), y: round1(y), r: spec.radius, weapon: shell.weapon as u8, seat: by };
        replay.blasts.push(mark);
        match shell.weapon {
            Weapon::Mound => {
                heap(&mut self.ground, mark.x, mark.y, spec.radius);
                for c in &mut self.cows {
                    c.y = c.y.max(height(&self.ground, c.x));
                }
                return;
            }
            Weapon::Warp => {
                if self.cows[by].alive {
                    let cow = &mut self.cows[by];
                    (cow.x, cow.y, cow.vx, cow.vy) = (x.clamp(0.0, WIDTH), y, 0.0, 0.0);
                }
                return;
            }
            _ => carve(&mut self.ground, mark.x, mark.y, spec.radius),
        }
        for s in 0..self.n() {
            if !self.cows[s].alive {
                continue;
            }
            let (dx, dy) = (self.cows[s].x - x, self.cows[s].y + COW_H - y);
            let far = dx.hypot(dy);
            let reach = spec.radius + 18.0;
            if far >= reach {
                continue;
            }
            let hit = (1.15 - far / reach).clamp(0.2, 1.0);
            let friend = s != by && self.team(s) == self.team(by);
            let hurt = ((spec.damage * hit * if friend { 0.5 } else { 1.0 }).round() as i32).max(1);
            let push = (150.0 + spec.radius * 2.2) * hit;
            let cow = &mut self.cows[s];
            cow.vx += dx / far.max(8.0) * push;
            cow.vy += (dy / far.max(8.0)).max(0.25) * push * 0.9 + 40.0;
            cow.y += 1.0;
            cow.hp -= hurt;
            if s != by {
                cow.blame = Some(by);
            }
            replay.hurts.push((at, s, -hurt, cow.hp.max(0)));
            if self.team(s) != self.team(by) {
                self.dealt[by] += hurt;
            }
        }
        // 打中的補給箱歸開砲的人
        let hits: Vec<Crate> =
            self.crates.iter().filter(|c| (c.x - x).hypot(c.y + 12.0 - y) < spec.radius + 12.0).copied().collect();
        for c in hits {
            self.crates.retain(|o| o.id != c.id);
            if self.cows[by].alive {
                self.give(by, c, at, replay);
            }
        }
    }

    fn die(&mut self, seat: usize, wet: bool, at: u64, replay: &mut Replay) {
        self.cows[seat].alive = false;
        self.out.push(seat);
        let by = self.cows[seat].blame.filter(|&b| self.team(b) != self.team(seat));
        if let Some(b) = by {
            self.kills[b] += 1;
        }
        replay.deaths.push((at, seat, wet, by));
    }

    /// 牛被炸飛、腳下的土不見了：往下掉、落地滑一段
    fn tumble(&mut self, seat: usize) {
        let cow = &mut self.cows[seat];
        let h = height(&self.ground, cow.x);
        if cow.y > h + 0.5 || cow.vy > 0.0 {
            cow.vy -= GRAVITY * 1.6 * STEP;
            cow.x += cow.vx * STEP;
            cow.y += cow.vy * STEP;
            let h = height(&self.ground, cow.x);
            if cow.y <= h {
                // 撞到比自己高很多的土牆就貼著牆往下掉
                if h - cow.y > 14.0 {
                    cow.x -= cow.vx * STEP;
                    cow.vx = 0.0;
                    cow.y = cow.y.max(height(&self.ground, cow.x));
                } else {
                    cow.y = h;
                    cow.vy = 0.0;
                    cow.vx *= 0.7;
                }
            }
            return;
        }
        cow.y = h;
        cow.vy = 0.0;
        if cow.vx.abs() < 6.0 {
            cow.vx = 0.0;
            return;
        }
        cow.vx -= cow.vx.signum() * 420.0 * STEP;
        let next = cow.x + cow.vx * STEP;
        let ahead = height(&self.ground, next);
        if ahead - h > (cow.vx * STEP).abs() * 2.4 + 0.3 {
            cow.vx = 0.0;
        } else {
            cow.x = next;
            // 地面突然往下就飛出去，不會黏在斜坡上
            cow.y = if h - ahead > 3.0 { h } else { ahead };
        }
    }

    /// 從這個計畫打出去的砲彈
    fn shoot(&self, seat: usize, x: f64, y: f64, plan: &Plan) -> Vec<Shell> {
        let weapon = SPECS[plan.weapon as usize].weapon;
        let spread: &[f64] = match weapon {
            Weapon::Triple => &[-5.0, 0.0, 5.0],
            Weapon::Milk => &[],
            _ => &[0.0],
        };
        let v = MAX_SPEED * plan.power / 100.0;
        spread
            .iter()
            .map(|d| {
                let a = (plan.angle + d).to_radians();
                let (c, s) = (a.cos(), a.sin());
                Shell {
                    seat,
                    weapon,
                    x: x + c * BARREL,
                    y: y + COW_H + s * BARREL,
                    vx: c * v,
                    vy: s * v,
                    age: 0,
                    bounces: 0,
                    dug: 0.0,
                    inside: false,
                    split: false,
                }
            })
            .collect()
    }

    /// 花灑散開成五顆
    fn scatter(s: &Shell) -> [Shell; 5] {
        [-84.0, -42.0, 0.0, 42.0, 84.0].map(|d| Shell {
            vx: s.vx * 0.8 + d,
            vy: 30.0 - d.abs() * 0.2,
            split: true,
            ..*s
        })
    }

    /// 打中哪一頭牛（剛出砲口不會打到自己）
    fn struck(s: &Shell, cows: &[Cow]) -> bool {
        cows.iter()
            .enumerate()
            .any(|(i, c)| c.alive && !(i == s.seat && s.age < 30) && (c.x - s.x).hypot(c.y + COW_H - s.y) < COW_R + 4.0)
    }

    /// 算完一整個回合
    fn resolve(&mut self, rng: &mut Rng) {
        let n = self.n();
        let mut replay = Replay {
            frame_ms: FRAME_MS,
            before: Before {
                ground: self.ground.clone(),
                crates: self.crates.clone(),
                cows: self.cows.iter().map(|c| (c.x, c.y, c.hp, c.alive)).collect(),
                kills: self.kills.clone(),
                dealt: self.dealt.clone(),
            },
            plans: self.plans.clone(),
            ..Replay::default()
        };
        for c in &mut self.cows {
            c.blame = None;
        }
        let walks: Vec<Vec<f64>> = (0..n)
            .map(|s| match self.plans[s] {
                Some(p) if self.cows[s].alive => walk(&self.ground, self.water, self.cows[s].x, p.walk),
                _ => Vec::new(),
            })
            .collect();
        let mut order: Vec<usize> = self.alive().filter(|&s| self.plans[s].is_some()).collect();
        shuffle(rng, &mut order);
        let turn = |s: usize| order.iter().position(|&o| o == s).map(|i| FIRE_AT + i as u64 * FIRE_GAP);
        let fire: Vec<Option<u64>> = (0..n).map(turn).collect();
        let last_fire = FIRE_AT + order.len() as u64 * FIRE_GAP;
        // 飛行中的砲彈和它在 replay.shells 的編號
        let mut flying: Vec<(Shell, usize)> = Vec::new();
        let mut still = 0;
        let snap = |cows: &[Cow]| cows.iter().flat_map(|c| [round1(c.x), round1(c.y)]).collect::<Vec<_>>();
        replay.cows.push(snap(&self.cows));
        for step in 1..=MAX_STEPS {
            let at = step * 1000 / 120;
            // 走路：一步走 1/60 秒
            if step % 2 == 0 {
                for (s, path) in walks.iter().enumerate() {
                    if let Some(&x) = path.get(step as usize / 2 - 1)
                        && self.cows[s].alive
                    {
                        (self.cows[s].x, self.cows[s].y) = (x, height(&self.ground, x));
                    }
                }
            }
            for s in 0..n {
                if fire[s] == Some(step) && self.cows[s].alive {
                    let plan = self.plans[s].expect("有計畫才會開砲");
                    let w = plan.weapon as usize;
                    if self.ammo[s][w] != 255 {
                        self.ammo[s][w] -= 1;
                    }
                    if SPECS[w].weapon == Weapon::Milk {
                        self.heal(s, MILK_HEAL, at, &mut replay);
                    }
                    for shell in self.shoot(s, self.cows[s].x, self.cows[s].y, &plan) {
                        replay.shells.push(ShellTrack {
                            seat: s,
                            weapon: plan.weapon,
                            at,
                            path: vec![round1(shell.x), round1(shell.y)],
                        });
                        flying.push((shell, replay.shells.len() - 1));
                    }
                }
            }
            let mut fresh = Vec::new();
            let mut i = 0;
            while i < flying.len() {
                let (shell, track) = &mut flying[i];
                let mut out = fly(shell, &self.ground, self.water, f64::from(self.wind));
                if matches!(out, Step::Go) && Self::struck(shell, &self.cows) && shell.weapon != Weapon::Warp {
                    out = Step::Boom;
                }
                let (shell, track) = (*shell, *track);
                let path = &mut replay.shells[track].path;
                if shell.age % FRAME_STEPS == 0 || !matches!(out, Step::Go) {
                    path.extend([round1(shell.x), round1(shell.y)]);
                }
                match out {
                    Step::Go => {
                        i += 1;
                        continue;
                    }
                    Step::Boom => self.blast(&shell, at, &mut replay),
                    Step::Split => {
                        for bit in Self::scatter(&shell) {
                            let path = vec![round1(bit.x), round1(bit.y)];
                            replay.shells.push(ShellTrack { seat: bit.seat, weapon: bit.weapon as u8, at, path });
                            fresh.push((Shell { age: 0, ..bit }, replay.shells.len() - 1));
                        }
                    }
                    Step::Gone => {}
                }
                flying.swap_remove(i);
            }
            flying.extend(fresh);
            let mut moving = false;
            for (s, path) in walks.iter().enumerate() {
                if !self.cows[s].alive {
                    continue;
                }
                let (x, y) = (self.cows[s].x, self.cows[s].y);
                // 走路的時候位置照 walks，被炸到就開始飛
                if step as usize / 2 >= path.len() || self.cows[s].vx != 0.0 || self.cows[s].vy != 0.0 {
                    self.tumble(s);
                }
                let c = &self.cows[s];
                moving |= (c.x - x).abs() > 0.001 || (c.y - y).abs() > 0.001 || c.vx != 0.0 || c.vy != 0.0;
                if c.y + 8.0 < self.water {
                    self.die(s, true, at, &mut replay);
                } else if c.hp <= 0 {
                    self.die(s, false, at, &mut replay);
                } else {
                    let (cx, cy) = (c.x, c.y);
                    let got: Vec<Crate> =
                        self.crates.iter().filter(|b| (b.x - cx).hypot(b.y - cy) < 30.0).copied().collect();
                    for b in got {
                        self.crates.retain(|o| o.id != b.id);
                        self.give(s, b, at, &mut replay);
                    }
                }
            }
            for c in &mut self.crates {
                c.y = (c.y - 260.0 * STEP).max(height(&self.ground, c.x));
            }
            if step % FRAME_STEPS == 0 {
                replay.cows.push(snap(&self.cows));
            }
            still = if step <= last_fire || moving || !flying.is_empty() { 0 } else { still + 1 };
            if still > 50 {
                break;
            }
        }
        for c in &mut self.cows {
            (c.vx, c.vy) = (0.0, 0.0);
            (c.x, c.y) = (round1(c.x), round1(c.y));
        }
        let water = self.water;
        self.crates.retain(|c| c.y > water);
        for c in &mut self.crates {
            c.y = round1(c.y);
        }
        self.replay = Some(replay);
    }

    fn fire(&mut self, ctx: &mut Ctx) {
        self.resolve(ctx.rng);
        let ms = self.replay.as_ref().map_or(0, |r| (r.cows.len() as u64 - 1) * FRAME_MS);
        self.go(Stage::Fire, Some(Duration::from_millis(ms + 300)), ctx);
    }

    /// 剩一隊（或沒人）就結束；同歸於盡時算撐最久的贏
    fn settle(&mut self, ctx: &mut Ctx) -> bool {
        let mut left: Vec<usize> = self.alive().map(|s| self.team(s)).collect();
        left.sort_unstable();
        left.dedup();
        if left.len() > 1 {
            return false;
        }
        let team = left.first().copied().or_else(|| self.out.last().map(|&s| self.team(s)));
        self.winners = (0..self.n()).filter(|&s| Some(self.team(s)) == team).collect();
        for &w in &self.winners {
            self.totals.entry(self.pids[w]).or_default().wins += 1;
        }
        let names: Vec<&str> = self.winners.iter().map(|&w| self.names[w].as_str()).collect();
        ctx.announce(To::All, format!("{} 贏了這局！", names.join("、")), "ok");
        self.replay = None;
        self.go(Stage::End, None, ctx);
        true
    }

    /// 一種打法值多少：打到敵人的血，減掉炸到自己和隊友的
    fn trial(&self, seat: usize, x: f64, plan: &Plan) -> f64 {
        let spec = &SPECS[plan.weapon as usize];
        let y = height(&self.ground, x);
        let mut cows = self.cows.clone();
        (cows[seat].x, cows[seat].y) = (x, y);
        let mut shells = self.shoot(seat, x, y, plan);
        let mut score = 0.0;
        // 沒打到人時，離最近的敵人多近
        let mut near = 0.0f64;
        while let Some(mut s) = shells.pop() {
            for _ in 0..1100 {
                let mut out = fly(&mut s, &self.ground, self.water, f64::from(self.wind));
                if matches!(out, Step::Go) && Self::struck(&s, &cows) {
                    out = Step::Boom;
                }
                match out {
                    Step::Go => continue,
                    Step::Split => shells.extend(Self::scatter(&s)),
                    Step::Boom => {
                        let reach = spec.radius + 18.0;
                        for (i, c) in cows.iter().enumerate().filter(|(_, c)| c.alive) {
                            let far = (c.x - s.x).hypot(c.y + COW_H - s.y);
                            let foe = self.team(i) != self.team(seat);
                            if foe {
                                near = near.max(1.0 - far / 500.0);
                            }
                            if far < reach {
                                let hurt = spec.damage * (1.15 - far / reach).clamp(0.2, 1.0);
                                score += if foe {
                                    hurt + if hurt >= f64::from(c.hp) { 25.0 } else { 0.0 }
                                } else if i == seat {
                                    -hurt * 1.6
                                } else {
                                    -hurt * 0.7
                                };
                            }
                        }
                    }
                    Step::Gone => {}
                }
                break;
            }
        }
        score + near * 4.0
    }

    fn think(&self, seat: usize, persona: Persona, rng: &mut Rng) -> Plan {
        let cow = &self.cows[seat];
        let ammo = &self.ammo[seat];
        // 走去哪：原地、左右；走得到補給箱就去拿
        let mut spots = vec![0.0, -50.0, 50.0];
        for c in &self.crates {
            if (c.x - cow.x).abs() < MAX_WALK {
                spots = vec![c.x - cow.x];
            }
        }
        // 快被淹到了就往高處走
        if cow.y < self.water + 30.0 {
            spots = vec![-MAX_WALK, MAX_WALK];
            spots.retain(|&d| {
                walk(&self.ground, self.water, cow.x, d).last().is_some_and(|&x| height(&self.ground, x) > cow.y)
            });
            if spots.is_empty() {
                spots.push(0.0);
            }
        }
        let mut best = (f64::NEG_INFINITY, Plan { walk: 0.0, angle: 60.0, power: 60.0, weapon: 0 });
        for walk_by in spots {
            let x = walk(&self.ground, self.water, cow.x, walk_by).last().copied().unwrap_or(cow.x);
            for angle in (18..=162).step_by(8) {
                for power in (28..=100).step_by(8) {
                    let plan = Plan { walk: walk_by, angle: f64::from(angle), power: f64::from(power), weapon: 0 };
                    let score = self.trial(seat, x, &plan) + rng.range(0.0, 3.0);
                    if score > best.0 {
                        best = (score, plan);
                    }
                }
            }
        }
        let x = walk(&self.ground, self.water, cow.x, best.1.walk).last().copied().unwrap_or(cow.x);
        // 在附近再找準一點
        for spread in [4.0, 2.0, 1.0] {
            for _ in 0..14 {
                let plan = Plan {
                    angle: (best.1.angle + rng.range(-spread, spread)).clamp(5.0, 175.0),
                    power: (best.1.power + rng.range(-spread, spread)).clamp(10.0, 100.0),
                    ..best.1
                };
                let score = self.trial(seat, x, &plan);
                if score > best.0 {
                    best = (score, plan);
                }
            }
        }
        // 打法一樣，換別種砲彈會不會更好
        let base = best.1;
        for w in [Weapon::Triple, Weapon::Melon, Weapon::Bouncy, Weapon::Drill, Weapon::Shower] {
            if ammo[w as usize] == 0 {
                continue;
            }
            let plan = Plan { weapon: w as u8, ..base };
            let eager = if persona == Persona::Raging { 14.0 } else { -4.0 };
            let score = self.trial(seat, x, &plan) + eager + rng.range(0.0, 6.0);
            if score > best.0 {
                best = (score, plan);
            }
        }
        // 山擋住了：鑽過去
        if best.0 < 12.0 && ammo[Weapon::Drill as usize] > 0 {
            for angle in (6..=174).step_by(7) {
                for power in [70.0, 100.0] {
                    let plan = Plan { angle: f64::from(angle), power, weapon: Weapon::Drill as u8, ..base };
                    let score = self.trial(seat, x, &plan);
                    if score > best.0 {
                        best = (score, plan);
                    }
                }
            }
        }
        let low = cow.hp * 5 < self.options.hp * 2;
        if low && ammo[Weapon::Milk as usize] > 0 && rng.chance(if persona == Persona::Careful { 0.9 } else { 0.5 }) {
            return Plan { weapon: Weapon::Milk as u8, ..base };
        }
        let wobble = persona.wobble();
        let mut plan = best.1;
        plan.angle = (plan.angle + rng.range(-wobble, wobble)).clamp(0.0, 180.0);
        plan.power = (plan.power + rng.range(-wobble, wobble)).clamp(5.0, 100.0);
        plan
    }
}

/// 隨機長一座島：四種地形，兩邊都是海
fn island(kind: u8, rng: &mut Rng) -> Ground {
    let waves: Vec<(f64, f64, f64)> = [(520.0, 46.0), (260.0, 26.0), (120.0, 9.0), (56.0, 3.0)]
        .iter()
        .map(|&(len, amp)| (std::f64::consts::TAU / (len * rng.range(0.8, 1.25)), amp, rng.range(0.0, 6.3)))
        .collect();
    let bump = |x: f64, mid: f64, wide: f64, tall: f64| tall * (-((x - mid) / wide).powi(2)).exp();
    let (a, b) = (rng.range(-70.0, 70.0), rng.range(0.85, 1.15));
    // 群島：三到四座，中間的海溝
    let gaps: Vec<f64> = match rng.below(2) {
        0 => vec![1.0 / 3.0, 2.0 / 3.0],
        _ => vec![0.27, 0.5, 0.73],
    };
    (0..COLS)
        .map(|i| {
            let x = i as f64 * COL;
            let rough: f64 = waves.iter().map(|&(f, amp, p)| amp * (x * f + p).sin()).sum();
            let h = match kind {
                // 大山：中間一座高的，逼你吊射或鑽過去
                2 => 150.0 + rough * 0.7 + bump(x, WIDTH / 2.0 + a, 190.0, 330.0 * b),
                // 峽谷：兩邊高台，中間一道水
                3 => {
                    130.0 + rough * 0.6 + bump(x, 260.0, 270.0, 190.0 * b) + bump(x, WIDTH - 260.0, 270.0, 190.0 / b)
                        - bump(x, WIDTH / 2.0 + a, 90.0, 190.0)
                }
                4 => {
                    let cut: f64 = gaps.iter().map(|g| bump(x, g * WIDTH + a * 0.3, 46.0, 230.0)).sum();
                    185.0 + rough * 1.1 - cut
                }
                _ => 190.0 + rough * 1.5,
            };
            let shore = (x.min(WIDTH - x) / 90.0).min(1.0);
            round1((h.clamp(14.0, 560.0) * (shore * (2.0 - shore))).max(0.0))
        })
        .collect()
}

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Action {
    /// `lock` 是決定了；還沒鎖定的也會記著，時間到就照這個打
    Plan { walk: f64, angle: f64, power: f64, weapon: u8, lock: bool },
}

impl PartyGame for CowCannon {
    const ID: &'static str = "cowcannon";
    const MIN_PLAYERS: usize = 2;
    const MAX_PLAYERS: usize = 8;
    const MAX_BOTS: usize = 7;
    const TICK: Duration = Duration::from_millis(50);

    type Options = Options;
    type Action = Action;

    fn rooms(state: &AppState) -> &Arc<Parties<Self>> {
        &state.cowcannon
    }

    fn check_options(options: Options) -> Result<Options, String> {
        if !PLAN_CHOICES.contains(&options.plan_secs) {
            return Err("計畫時間只能選 15、25、40 或 60 秒".into());
        }
        if !HP_CHOICES.contains(&options.hp) {
            return Err("血量只能選 60、100 或 150".into());
        }
        if options.map > 4 {
            return Err("沒有這張地圖".into());
        }
        Ok(options)
    }

    fn start(options: &Options, previous: Option<&Self>, ctx: &mut Ctx) -> Self {
        let n = ctx.seats.len();
        let kind = if options.map == 0 { 1 + ctx.rng.below(4) as u8 } else { options.map };
        let mut ammo = [0; WEAPONS];
        for s in &SPECS {
            ammo[s.weapon as usize] = s.ammo;
        }
        let mut game = Self {
            options: options.clone(),
            pids: ctx.seats.iter().map(|s| s.pid).collect(),
            names: ctx.seats.iter().map(|s| s.name.clone()).collect(),
            bots: ctx.seats.iter().map(|s| s.bot).collect(),
            online: ctx.seats.iter().map(|s| s.online).collect(),
            personas: ctx.seats.iter().map(|s| Persona::of_bot(&s.name, s.pid)).collect(),
            stage: Stage::Drop,
            stage_at: ctx.now,
            next_at: Some(ctx.now + DROP_TIME),
            deadline: None,
            round: 0,
            wind: ctx.rng.below(13) as i32 - 6,
            water: WATER,
            ground: island(kind, ctx.rng),
            cows: Vec::new(),
            crates: Vec::new(),
            crate_seq: 0,
            ammo: vec![ammo; n],
            plans: vec![None; n],
            locked: vec![false; n],
            bot_at: vec![None; n],
            offline_since: vec![None; n],
            replay: None,
            kills: vec![0; n],
            dealt: vec![0; n],
            out: Vec::new(),
            winners: Vec::new(),
            totals: previous.map(|p| p.totals.clone()).unwrap_or_default(),
            game: previous.map_or(1, |p| p.game + 1),
        };
        game.place(ctx.rng);
        let how = if options.teams { "兩隊對轟" } else { "剩最後一頭牛" };
        ctx.system(To::All, format!("第 {} 局開始：{how}，第 {TIDE_ROUND} 回合起漲潮", game.game));
        ctx.changed();
        game
    }

    fn act(&mut self, seat: usize, action: Action, ctx: &mut Ctx) -> Result<(), String> {
        let Action::Plan { walk, angle, power, weapon, lock } = action;
        if self.stage != Stage::Plan {
            ctx.quiet();
            return Ok(());
        }
        if !self.cows[seat].alive {
            return Err("你已經出局了，看他們打吧".into());
        }
        if ![walk, angle, power].iter().all(|v| v.is_finite()) || usize::from(weapon) >= WEAPONS {
            return Err("這一砲怪怪的".into());
        }
        if self.ammo[seat][usize::from(weapon)] == 0 {
            return Err("這種砲彈用完了".into());
        }
        self.plans[seat] = Some(Plan {
            walk: walk.clamp(-MAX_WALK, MAX_WALK),
            angle: angle.clamp(0.0, 180.0),
            power: power.clamp(5.0, 100.0),
            weapon,
        });
        if self.locked[seat] == lock {
            ctx.quiet();
            return Ok(());
        }
        self.locked[seat] = lock;
        if self.all_locked() {
            self.fire(ctx);
        }
        Ok(())
    }

    fn tick(&mut self, ctx: &mut Ctx) {
        let due = self.next_at.is_some_and(|t| ctx.now >= t);
        match self.stage {
            Stage::Drop if due => self.start_plan(ctx),
            Stage::Plan => {
                // 一次只讓一頭電腦想，免得同一瞬間全部一起算
                let ready = self.alive().find(|&s| {
                    let gone = !self.bots[s]
                        && !self.online[s]
                        && self.offline_since[s].is_some_and(|t| ctx.now.duration_since(t) >= OFFLINE_WAIT);
                    !self.locked[s] && (gone || self.bot_at[s].is_some_and(|t| ctx.now >= t))
                });
                if let Some(s) = ready {
                    self.plans[s] = Some(self.think(s, self.personas[s], ctx.rng));
                    self.locked[s] = true;
                    ctx.changed();
                }
                if self.deadline.is_some_and(|d| ctx.now >= d) || self.all_locked() {
                    self.fire(ctx);
                }
            }
            Stage::Fire if due => {
                self.replay = None;
                self.go(Stage::Rest, Some(REST_TIME), ctx);
            }
            Stage::Rest if due => {
                if !self.settle(ctx) {
                    self.start_plan(ctx);
                }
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
        let replay = self.replay.as_ref().filter(|_| self.stage == Stage::Fire);
        let before = replay.map(|r| &r.before);
        let seats: Vec<Value> = (0..self.n())
            .map(|s| {
                let c = &self.cows[s];
                let (x, y, hp, alive) = before.map_or((c.x, c.y, c.hp.max(0), c.alive), |b| b.cows[s]);
                json!({
                    "online": self.online[s],
                    "team": self.team(s),
                    "x": x,
                    "y": y,
                    "hp": hp,
                    "alive": alive,
                    "locked": self.stage == Stage::Plan && self.locked[s],
                    "kills": before.map_or(self.kills[s], |b| b.kills[s]),
                    "dealt": before.map_or(self.dealt[s], |b| b.dealt[s]),
                    "wins": self.totals.get(&self.pids[s]).map_or(0, |t| t.wins),
                })
            })
            .collect();
        json!({
            "stage": self.stage,
            "stageMs": now.saturating_duration_since(self.stage_at).as_millis() as u64,
            "game": self.game,
            "round": self.round,
            "options": self.options,
            "you": seat,
            "wind": self.wind,
            "water": self.water,
            // 幾回合後漲潮（0 是正在漲）
            "tideIn": TIDE_ROUND.saturating_sub(self.round),
            "ground": before.map_or(&self.ground, |b| &b.ground),
            "crates": before.map_or(&self.crates, |b| &b.crates),
            "seats": seats,
            "ammo": seat.map(|s| self.ammo[s]),
            "plan": seat.and_then(|s| self.plans[s]).filter(|_| self.stage == Stage::Plan),
            "replay": replay,
            "winners": self.winners,
            "endsIn": self.deadline.map(ms),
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
        g: CowCannon,
        seats: Vec<SeatInfo>,
        rng: Rng,
        now: Instant,
    }

    impl Table {
        fn new(humans: usize, bots: usize, options: Options) -> Self {
            let seats: Vec<SeatInfo> = (0..humans + bots)
                .map(|i| {
                    let bot = i >= humans;
                    let name = if bot { CowCannon::bot_name(i - humans + 1) } else { format!("P{i}") };
                    SeatInfo { pid: i as u32 + 1, name, bot, online: true }
                })
                .collect();
            let mut rng = Rng::new();
            let now = Instant::now();
            let mut out = Outbox::default();
            let g = CowCannon::start(&options, None, &mut test_ctx(now, &mut rng, &seats, &mut out));
            Self { g, seats, rng, now }
        }

        fn with<R>(&mut self, f: impl FnOnce(&mut CowCannon, &mut Ctx) -> R) -> R {
            let mut out = Outbox::default();
            let mut ctx = test_ctx(self.now, &mut self.rng, &self.seats, &mut out);
            f(&mut self.g, &mut ctx)
        }

        fn wait(&mut self, ms: u64) {
            self.now += Duration::from_millis(ms);
            self.with(|g, ctx| g.tick(ctx));
        }

        /// 開始計畫：平地高 200、沒有風，牛站在指定的 x
        fn rig(&mut self, xs: &[f64]) {
            self.wait(DROP_TIME.as_millis() as u64);
            assert_eq!(self.g.stage, Stage::Plan);
            self.g.ground = vec![200.0; COLS];
            self.g.wind = 0;
            self.g.crates.clear();
            for (c, &x) in self.g.cows.iter_mut().zip(xs) {
                (c.x, c.y) = (x, 200.0);
            }
        }

        fn plan(&mut self, seat: usize, walk: f64, angle: f64, power: f64, weapon: Weapon) -> Result<(), String> {
            let action = Action::Plan { walk, angle, power, weapon: weapon as u8, lock: true };
            self.with(|g, ctx| g.act(seat, action, ctx))
        }

        /// 朝天上放空砲，砲彈落在旁邊的海裡之外的地方：這裡用喝牛奶代替「什麼都不做」
        fn idle(&mut self, seat: usize) {
            self.g.ammo[seat][Weapon::Milk as usize] = 1;
            self.plan(seat, 0.0, 90.0, 5.0, Weapon::Milk).unwrap();
        }
    }

    /// 平地上 45 度打 `range` 遠要多大力
    fn power_for(range: f64) -> f64 {
        (range * GRAVITY).sqrt() / MAX_SPEED * 100.0
    }

    #[test]
    fn craters_and_collapsing_soil() {
        let mut g = vec![200.0; COLS];
        carve(&mut g, 800.0, 200.0, 40.0);
        assert_eq!(g[200], 160.0);
        assert_eq!(g[190], 200.0, "圓的外面不動");
        // 炸在很深的地方：上面的土整塊掉下來
        carve(&mut g, 400.0, 100.0, 40.0);
        assert_eq!(g[100], 120.0);
        heap(&mut g, 1200.0, 200.0, 50.0);
        assert_eq!(g[300], 250.0);
    }

    #[test]
    fn walking_stops_at_cliffs_and_water() {
        let mut g = vec![200.0; COLS];
        assert_eq!(walk(&g, WATER, 400.0, 60.0).last(), Some(&460.0));
        for h in &mut g[110..] {
            *h = 260.0;
        }
        let x = *walk(&g, WATER, 400.0, 60.0).last().unwrap();
        assert!(x < 440.0, "牆擋住了：{x}");
        for h in &mut g[110..] {
            *h = 10.0;
        }
        let x = *walk(&g, WATER, 400.0, 60.0).last().unwrap();
        assert!(x < 442.0, "不會自己走進水裡：{x}");
    }

    #[test]
    fn a_hit_hurts_pushes_and_digs() {
        let mut t = Table::new(2, 0, Options::default());
        t.rig(&[400.0, 900.0]);
        t.plan(0, 0.0, 45.0, power_for(480.0), Weapon::Dung).unwrap();
        t.idle(1);
        assert_eq!(t.g.stage, Stage::Fire);
        let r = t.g.replay.as_ref().unwrap();
        assert_eq!((r.shells.len(), r.blasts.len()), (1, 1));
        assert!(t.g.cows[1].hp < 90, "{:?}", t.g.cows[1]);
        assert!(t.g.cows[1].x > 905.0, "往後飛：{}", t.g.cows[1].x);
        assert!(t.g.ground.iter().any(|&h| h < 198.0));
        assert_eq!(t.g.dealt[0], 100 - t.g.cows[1].hp);
        assert_eq!(t.g.cows[0].hp, 100);
        // 播完之前看到的還是開砲前的樣子
        let v = t.g.view(Some(1), t.now);
        assert_eq!((v["seats"][1]["hp"].as_i64(), v["seats"][0]["dealt"].as_i64()), (Some(100), Some(0)));
        assert!(v["ground"].as_array().unwrap().iter().all(|h| h.as_f64() == Some(200.0)));
        while t.g.stage == Stage::Fire {
            t.wait(50);
        }
        assert!(t.g.view(None, t.now)["seats"][1]["hp"].as_i64().unwrap() < 90);
    }

    #[test]
    fn drills_go_through_the_mountain() {
        let shot = |weapon| {
            let mut t = Table::new(2, 0, Options::default());
            t.rig(&[500.0, 1000.0]);
            // 中間一道牆
            for h in &mut t.g.ground[165..210] {
                *h = 420.0;
            }
            t.plan(0, 0.0, 20.0, 60.0, weapon).unwrap();
            t.idle(1);
            t.g.replay.as_ref().unwrap().blasts[0].x
        };
        assert!(shot(Weapon::Dung) < 670.0);
        assert!(shot(Weapon::Drill) > 850.0);
    }

    #[test]
    fn knocked_into_the_sea_counts_for_the_shooter() {
        let mut t = Table::new(2, 0, Options::default());
        t.rig(&[600.0, 1540.0]);
        for (i, h) in t.g.ground.iter_mut().enumerate() {
            if i as f64 * COL > 1560.0 {
                *h = 0.0;
            }
        }
        t.plan(0, 0.0, 45.0, power_for(905.0), Weapon::Melon).unwrap();
        t.idle(1);
        let r = t.g.replay.as_ref().unwrap();
        assert_eq!(r.deaths.len(), 1, "{:?}", t.g.cows[1]);
        assert_eq!((r.deaths[0].1, r.deaths[0].2, r.deaths[0].3), (1, true, Some(0)));
        assert_eq!(t.g.kills, [1, 0]);
        for _ in 0..200 {
            t.wait(50);
        }
        assert_eq!((t.g.stage, t.g.winners.clone()), (Stage::End, vec![0]));
    }

    #[test]
    fn plans_are_secret_and_ammo_runs_out() {
        let mut t = Table::new(3, 0, Options::default());
        t.rig(&[300.0, 800.0, 1300.0]);
        t.plan(0, 12.0, 33.25, 77.5, Weapon::Melon).unwrap();
        for seat in [Some(1), None] {
            let v = t.g.view(seat, t.now);
            assert_eq!(v["seats"][0]["locked"], true);
            assert!(v["plan"].is_null() && v["replay"].is_null() && !v.to_string().contains("33.25"));
        }
        assert_eq!(t.g.view(Some(0), t.now)["plan"]["angle"], 33.25);
        t.idle(1);
        t.idle(2);
        assert_eq!(t.g.ammo[0][Weapon::Melon as usize], 0);
        while t.g.stage != Stage::Plan {
            t.wait(50);
        }
        assert!(t.plan(0, 0.0, 45.0, 50.0, Weapon::Melon).is_err());
        assert!(t.plan(0, 0.0, 45.0, 50.0, Weapon::Dung).is_ok());
    }

    #[test]
    fn milk_mounds_and_warps() {
        let mut t = Table::new(3, 0, Options::default());
        t.rig(&[300.0, 800.0, 1300.0]);
        t.g.cows[0].hp = 50;
        t.plan(0, 0.0, 90.0, 50.0, Weapon::Milk).unwrap();
        t.plan(1, 0.0, 45.0, power_for(250.0), Weapon::Mound).unwrap();
        t.plan(2, 0.0, 135.0, power_for(300.0), Weapon::Warp).unwrap();
        assert_eq!(t.g.cows[0].hp, 50 + MILK_HEAL);
        assert!(t.g.ground.iter().any(|&h| h > 240.0));
        assert!(t.g.cows[2].x < 1050.0 && t.g.cows[2].hp == 100, "{:?}", t.g.cows[2]);
    }

    #[test]
    fn crates_go_to_walkers_and_shooters() {
        let mut t = Table::new(2, 0, Options::default());
        t.rig(&[400.0, 1200.0]);
        t.g.crates = vec![
            Crate { id: 1, x: 460.0, y: 200.0, item: Weapon::Shower as u8 },
            Crate { id: 2, x: 800.0, y: 200.0, item: CRATE_MILK },
        ];
        t.g.cows[1].hp = 40;
        t.plan(0, 80.0, 90.0, 5.0, Weapon::Milk).unwrap();
        t.plan(1, 0.0, 135.0, power_for(380.0), Weapon::Dung).unwrap();
        assert_eq!(t.g.ammo[0][Weapon::Shower as usize], 2);
        assert_eq!(t.g.cows[1].hp, 40 + CRATE_HEAL);
        assert!(t.g.crates.is_empty());
        assert_eq!(t.g.replay.as_ref().unwrap().picks.len(), 2);
    }

    #[test]
    fn unlocked_plans_fire_when_time_runs_out() {
        let mut t = Table::new(2, 0, Options::default());
        t.rig(&[400.0, 1200.0]);
        let action = Action::Plan { walk: 0.0, angle: 60.0, power: 40.0, weapon: 0, lock: false };
        t.with(|g, ctx| g.act(0, action, ctx)).unwrap();
        t.wait(25_000);
        assert_eq!(t.g.stage, Stage::Fire);
        assert_eq!(t.g.replay.as_ref().unwrap().shells.len(), 1, "沒動過的人這回合發呆");
    }

    fn play_out(n: usize, teams: bool, map: u8) -> Table {
        let mut t = Table::new(0, n, Options { teams, map, ..Options::default() });
        for _ in 0..4000 {
            if t.g.finished() {
                break;
            }
            t.wait(300);
        }
        assert!(t.g.finished(), "{n} 頭牛打不完：{:?} 第 {} 回合", t.g.stage, t.g.round);
        assert!(!t.g.winners.is_empty());
        t
    }

    #[test]
    fn bots_finish_duels() {
        for map in 1..=4 {
            let t = play_out(2, false, map);
            assert!(t.g.round <= 20);
        }
    }

    #[test]
    fn bots_finish_team_games() {
        let t = play_out(6, true, 1);
        let team = t.g.team(t.g.winners[0]);
        assert!(t.g.winners.iter().all(|&w| t.g.team(w) == team));
        assert_eq!(t.g.winners.len(), 3);
    }

    #[test]
    fn bots_finish_a_full_free_for_all() {
        let t = play_out(8, false, 0);
        assert_eq!(t.g.winners.len(), 1);
    }

    #[test]
    fn sharp_bots_hit_more_often() {
        let mut dealt = [0, 0];
        for (i, persona) in [Persona::Sniper, Persona::Blurry].into_iter().enumerate() {
            for _ in 0..6 {
                let mut t = Table::new(2, 0, Options::default());
                t.rig(&[400.0, 1100.0]);
                let plan = t.g.think(0, persona, &mut t.rng);
                t.g.plans[0] = Some(plan);
                t.g.locked[0] = true;
                t.idle(1);
                dealt[i] += t.g.dealt[0];
            }
        }
        assert!(dealt[0] > 90 && dealt[0] > dealt[1], "{dealt:?}");
    }
}
