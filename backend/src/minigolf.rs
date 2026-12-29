//! 迷你高爾夫（派對房間，房間本身見 `party.rs`）。1～8 人，可以加電腦。
//!
//! 大家在同一個 3D 球道上同時打、不用等別人；房主可以選球會不會互撞。物理在 `golf/`，伺服器和瀏覽器（wasm）
//! 跑同一份，同樣的輸入算出一模一樣的結果，所以連線只送「誰在第幾步、往哪、多大力」：
//! - 伺服器留一份 `LAG` 步以前、已經定案的球（`sim`），加上那之後的每一桿；view 送的就是這兩樣，
//!   瀏覽器自己從那裡往前算到現在。自己打的那一桿瀏覽器馬上就動，不等伺服器。
//! - 晚到的一桿只要不比定案的早就照原本的時間補進去，所以延遲 300 毫秒以內，打的時候看到什麼就是什麼。
//!   伺服器沒收下的（球剛好被撞走、時間到了）也會回 `ack`，瀏覽器就知道要收回來。
//! - 桿數、進洞都看定案的球算，瀏覽器說的不算。
//! - 球碰倒的骨牌、割過的稻子也是定案狀態的一部分，跟球一起送（`base` 的 `lit`、`mown`）。
//!
//! 掉水裡或出界就回到原位，不多加桿（打出去的那一桿還是算）。打滿 `MAX_STROKES` 桿或時間到還沒進洞
//! 記 `FAILED` 桿，全部打完桿數最少的贏。人都打完了就不等電腦打完，還沒進洞的電腦照剩下的路補桿數（`likely`）。
//! 有人斷線就由電腦替他打，人全都斷線就停錶等他們回來（`paused`）。
//! 每張地圖前九洞是前半場，再加 `BACK` 洞比較難的後半場；後半場是另一個場景，走到那裡時瀏覽器要換地圖，開場多等一下。
//! 地圖在 `minigolf/maps.rs`，電腦玩家在 `minigolf/bot.rs`。

mod bot;
mod maps;

use std::{collections::HashMap, sync::Arc, time::Duration};

use golf::{
    Phase, Shot, Sim,
    sim::{Event, HZ, What},
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tokio::time::Instant;

use crate::{
    AppState,
    party::{Ctx, Parties, PartyGame, To, shuffle},
};
use bot::{Answer, Job, PERSONAS, Persona};
use maps::{FRONT, Map, MapId, half};

/// 幾步以前的球算定案（300 毫秒）
const LAG: u32 = HZ * 3 / 10;
/// 瀏覽器的時鐘可以比伺服器快幾步
const AHEAD: u32 = HZ / 10;
const MAX_STROKES: u8 = 13;
const FAILED: u8 = 14;
/// 後半場幾洞；選項的洞數選這個就是只打後半場
const BACK: u8 = 5;

/// 開場鏡頭從洞口飛回發球點（前端的 FLY 要比它短）
const INTRO_TIME: Duration = Duration::from_millis(4200);
/// 走進後半場的第一洞，開場前多留多久給瀏覽器換場景
const MOVE_TIME: Duration = Duration::from_millis(3600);
/// 最後一球進洞之後停一下才看成績
const CLOSE_TIME: Duration = Duration::from_millis(1900);
const HOLE_TIME: Duration = Duration::from_millis(8000);
/// 時間到了，最多再等還在滾的球多久
const GRACE: Duration = Duration::from_secs(8);
/// 人都打完了，電腦最多再打多久
const BOTS_LEFT: Duration = Duration::from_secs(15);
const OFFLINE_WAIT: Duration = Duration::from_secs(4);
/// 人全都斷線了（手機切出去、重新整理）就停錶，最多等這麼久
const PAUSE: Duration = Duration::from_secs(180);
/// 有球在動的時候，隔多久重送一次定案的狀態（瀏覽器就不用從很久以前算起）
const REFRESH: Duration = Duration::from_millis(900);

const HOLE_CHOICES: [u8; 5] = [3, 6, FRONT as u8, FRONT as u8 + BACK, BACK];
const TIME_CHOICES: [u16; 3] = [60, 120, 180];

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Options {
    map: MapId,
    holes: u8,
    /// 一洞最多幾秒
    secs: u16,
    /// 球會不會互撞
    collide: bool,
}

impl Default for Options {
    fn default() -> Self {
        Self { map: MapId::Frost, holes: 9, secs: 120, collide: true }
    }
}

#[derive(Serialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
enum Stage {
    Intro,
    Play,
    /// 這一洞的成績
    Hole,
    End,
}

struct Seat {
    pid: u32,
    name: String,
    bot: bool,
    online: bool,
    offline_since: Option<Instant>,
    persona: Persona,
    /// 定案的桿數
    strokes: u8,
    holed: bool,
    done: bool,
    /// 打完的每一洞幾桿
    card: Vec<u8>,
    ready: bool,
    /// 處理到瀏覽器的第幾桿
    ack: u32,
    /// 電腦正在想的一桿
    thinking: Option<Answer>,
}

impl Seat {
    fn total(&self) -> u32 {
        self.card.iter().map(|&n| u32::from(n)).sum()
    }
}

pub struct MiniGolf {
    options: Options,
    map: &'static Map,
    seats: Vec<Seat>,
    stage: Stage,
    stage_at: Instant,
    started: Instant,
    ticked_at: Instant,
    /// 這一洞從這局開始後幾毫秒開始打
    hole_ms: u64,
    next_at: Option<Instant>,
    deadline: Option<Instant>,
    /// 只剩電腦在打，時間縮短了：這是原本的時間
    rushed: Option<Instant>,
    /// 打哪幾洞、現在第幾個
    list: Vec<usize>,
    hole: usize,
    sim: Sim,
    fresh_at: Instant,
    winners: Vec<usize>,
    wins: HashMap<u32, u32>,
    game: u32,
}

/// 這一洞打得怎樣
fn verdict(strokes: u8, par: u8) -> &'static str {
    match i16::from(strokes) - i16::from(par) {
        ..=-3 => "信天翁",
        -2 => "老鷹",
        _ => "小鳥",
    }
}

impl MiniGolf {
    fn clock(&self, now: Instant) -> u64 {
        now.saturating_duration_since(self.started).as_millis() as u64
    }

    /// 這一洞現在是第幾步
    fn tick_at(&self, now: Instant) -> u32 {
        (self.clock(now).saturating_sub(self.hole_ms) * u64::from(HZ) / 1000) as u32
    }

    fn par(&self) -> u8 {
        self.sim.hole.par
    }

    fn go(&mut self, stage: Stage, wait: Option<Duration>, ctx: &mut Ctx) {
        self.stage = stage;
        self.stage_at = ctx.now;
        self.next_at = wait.map(|d| ctx.now + d);
        self.deadline = None;
        ctx.changed();
    }

    fn start_hole(&mut self, ctx: &mut Ctx) {
        for s in &mut self.seats {
            (s.strokes, s.holed, s.done, s.ready, s.thinking) = (0, false, false, false, None);
        }
        let hole = Arc::clone(&self.map.holes[self.list[self.hole]]);
        self.sim = Sim::new(hole, self.seats.len(), self.options.collide);
        let moved = self.hole > 0 && half(self.list[self.hole - 1]) != half(self.list[self.hole]);
        let wait = INTRO_TIME + if moved { MOVE_TIME } else { Duration::ZERO };
        self.hole_ms = self.clock(ctx.now + wait);
        self.rushed = None;
        self.go(Stage::Intro, Some(wait), ctx);
    }

    /// 還沒定案的桿也算進去
    fn strokes(&self, seat: usize) -> u8 {
        let waiting = self.sim.pending().iter().filter(|s| usize::from(s.seat) == seat).count() as u8;
        self.seats[seat].strokes + waiting
    }

    /// 收下一桿；球那時候不能打就不收
    fn shoot(&mut self, seat: usize, tick: u32, yaw: f64, power: f64) -> bool {
        if self.seats[seat].done || self.strokes(seat) >= MAX_STROKES {
            return false;
        }
        let mut probe = self.sim.clone();
        probe.heard = u32::MAX;
        probe.advance(tick);
        probe.balls[seat].ready() && self.sim.add(Shot { tick, seat: seat as u8, yaw, power })
    }

    /// 算到定案的時間，照發生的事計分
    fn settle(&mut self, ctx: &mut Ctx) {
        self.sim.advance(self.tick_at(ctx.now).saturating_sub(LAG));
        for e in std::mem::take(&mut self.sim.events) {
            self.hear(e, ctx);
        }
        for s in 0..self.seats.len() {
            let ball = &mut self.sim.balls[s];
            if !self.seats[s].done && self.seats[s].strokes >= MAX_STROKES && ball.spent() {
                ball.phase = Phase::Gone;
                self.seats[s].done = true;
                ctx.changed();
            }
        }
        if self.moving() && ctx.now.saturating_duration_since(self.fresh_at) >= REFRESH {
            self.fresh_at = ctx.now;
            ctx.changed();
        }
    }

    fn moving(&self) -> bool {
        !self.sim.pending().is_empty() || self.sim.balls.iter().any(|b| b.playing() && !b.still())
    }

    fn hear(&mut self, e: Event, ctx: &mut Ctx) {
        let par = self.par();
        let s = &mut self.seats[usize::from(e.seat)];
        match e.what {
            What::Shot => s.strokes += 1,
            What::Splash | What::Out | What::Rest | What::Back => {}
            What::Cup => {
                (s.holed, s.done) = (true, true);
                let (name, n) = (&s.name, s.strokes);
                if n <= 1 {
                    ctx.announce(To::All, format!("{name} 一桿進洞！"), "accent");
                } else if n < par {
                    ctx.announce(To::All, format!("{name} {}（{n} 桿）", verdict(n, par)), "ok");
                }
            }
            _ => return,
        }
        self.fresh_at = ctx.now;
        ctx.changed();
    }

    /// 電腦玩家，還有替離線的人打
    fn bots(&mut self, ctx: &mut Ctx) {
        let now = self.tick_at(ctx.now);
        for i in 0..self.seats.len() {
            let ball = self.sim.balls[i];
            let first = self.strokes(i) == 0;
            let waiting = self.sim.pending().iter().any(|s| usize::from(s.seat) == i);
            // 有會動的東西：要抓準時機
            let timed = !self.sim.hole.movers.is_empty();
            let s = &mut self.seats[i];
            let away = s.offline_since.is_some_and(|t| ctx.now.saturating_duration_since(t) >= OFFLINE_WAIT);
            if s.done || !(s.bot || away) || waiting {
                s.thinking = None;
                continue;
            }
            // 已經想好的就照原本的時間打，那時候能不能打由 `shoot` 看
            if s.thinking.is_none() && !ball.spent() {
                continue;
            }
            let plan = match &s.thinking {
                Some(answer) => match answer.get() {
                    Some(plan) => *plan,
                    None => continue,
                },
                None => {
                    let wait = if first { ctx.rng.range(0.5, 3.4) } else { ctx.rng.range(0.9, 2.3) };
                    let tick = now + (wait * f64::from(HZ)) as u32;
                    let (hole, scene) = (Arc::clone(&self.sim.hole), self.sim.scene.clone());
                    let job = Job { hole, ball, scene, at: self.sim.tick, tick, persona: s.persona };
                    s.thinking = Some(bot::ask(job));
                    continue;
                }
            };
            if now + AHEAD / 2 < plan.tick {
                continue;
            }
            s.thinking = None;
            // 想太久，錯過了算好的時機：有會動的東西就重想，不然現在打
            if plan.tick < self.sim.tick && timed {
                continue;
            }
            // 想的時候被別人撞走了
            if (bot::later(&self.sim, ball, plan.tick.max(self.sim.tick)) - plan.from).len() > 0.4 {
                continue;
            }
            if self.shoot(i, plan.tick.max(now), plan.yaw, plan.power) {
                self.fresh_at = ctx.now;
                ctx.changed();
            }
        }
    }

    /// 人全都斷線的時候整局停著：沒有人在等，回來的時候要跟離開的時候一樣
    fn paused(&mut self, now: Instant) -> bool {
        let gone = now.saturating_duration_since(std::mem::replace(&mut self.ticked_at, now));
        let away = self.seats.iter().filter(|s| !s.bot).map(|s| s.offline_since);
        // 最後一個是什麼時候斷線的；沒有真人，或還有人在線上就是 None
        let last = away.reduce(|a, b| a.zip(b).map(|(a, b)| a.max(b))).flatten();
        if last.is_none_or(|t| now.saturating_duration_since(t) >= PAUSE) {
            return false;
        }
        self.started += gone;
        self.stage_at += gone;
        self.fresh_at += gone;
        for t in [&mut self.next_at, &mut self.deadline, &mut self.rushed].into_iter().flatten() {
            *t += gone;
        }
        true
    }

    fn play(&mut self, ctx: &mut Ctx) {
        self.settle(ctx);
        let over = self.deadline.is_some_and(|d| ctx.now >= d);
        if !over {
            self.bots(ctx);
        }
        let all = self.seats.iter().all(|s| s.done);
        if all || over {
            let late = self.deadline.is_some_and(|d| ctx.now >= d + GRACE);
            if self.next_at.is_none() && (all || late || !self.moving()) {
                self.next_at = Some(ctx.now + if all { CLOSE_TIME } else { Duration::ZERO });
            }
            if self.next_at.is_some_and(|t| ctx.now >= t) {
                self.end_hole(ctx);
            }
        } else if self.seats.iter().any(|s| !s.bot) && self.seats.iter().all(|s| s.done || s.bot || !s.online) {
            // 只剩電腦在打：不要讓人等太久
            let soon = ctx.now + BOTS_LEFT;
            if self.deadline.is_some_and(|d| d > soon) {
                self.rushed = self.deadline.replace(soon);
                ctx.changed();
            }
        } else if let Some(d) = self.rushed.take() {
            // 斷線的人回來了（手機切出去一下、重新整理）：時間還給他
            self.deadline = Some(d);
            ctx.changed();
        }
    }

    /// 不等電腦打完的時候算它幾桿：剩下的路佔整條的幾成，就當作還要標準桿的幾成，至少一桿
    fn likely(&self, seat: usize) -> u8 {
        let (hole, ball) = (&self.sim.hole, &self.sim.balls[seat]);
        let at = if matches!(ball.phase, Phase::Sunk | Phase::Out) { ball.home } else { ball.pos };
        let whole = hole.ahead(hole.tee).left.max(1.0);
        let more = f64::from(hole.par) * (hole.ahead(at).left / whole).min(1.0);
        (self.seats[seat].strokes + more.round().max(1.0) as u8).min(MAX_STROKES)
    }

    fn end_hole(&mut self, ctx: &mut Ctx) {
        for i in 0..self.seats.len() {
            let s = &self.seats[i];
            let cut = self.rushed.is_some() && (s.bot || !s.online) && s.strokes < MAX_STROKES;
            let n = match s.holed {
                true => s.strokes.min(MAX_STROKES),
                false if cut => self.likely(i),
                false => FAILED,
            };
            self.seats[i].card.push(n);
            self.seats[i].thinking = None;
        }
        if self.hole + 1 < self.list.len() {
            self.go(Stage::Hole, Some(HOLE_TIME), ctx);
            return;
        }
        let best = self.seats.iter().map(Seat::total).min().unwrap_or(0);
        self.winners = (0..self.seats.len()).filter(|&s| self.seats[s].total() == best).collect();
        for &w in &self.winners {
            *self.wins.entry(self.seats[w].pid).or_default() += 1;
        }
        if self.seats.len() > 1 {
            let names: Vec<&str> = self.winners.iter().map(|&w| self.seats[w].name.as_str()).collect();
            ctx.announce(To::All, format!("{} 用 {best} 桿贏了這局！", names.join("、")), "ok");
        }
        self.go(Stage::End, None, ctx);
    }
}

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "lowercase")]
pub enum Action {
    /// 打一桿：`id` 是瀏覽器自己編的號碼（越來越大），`tick` 是畫面上那一刻是這一洞的第幾步
    Shoot {
        id: u32,
        tick: f64,
        yaw: f64,
        power: f64,
    },
    /// 對時
    Ping {
        t: f64,
    },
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
            return Err("只能打 3、6、9、14 洞，或只打後 5 洞".into());
        }
        if !TIME_CHOICES.contains(&options.secs) {
            return Err("一洞只能選 60、120 或 180 秒".into());
        }
        Ok(options)
    }

    fn start(options: &Options, previous: Option<&Self>, ctx: &mut Ctx) -> Self {
        let map = options.map.map();
        // 打不滿九洞就從前半場隨機挑，還是照順序（越後面越難）
        let mut list: Vec<usize> = match options.holes {
            BACK => (FRONT..map.holes.len()).collect(),
            n if usize::from(n) > FRONT => (0..usize::from(n)).collect(),
            _ => (0..FRONT).collect(),
        };
        if usize::from(options.holes) < FRONT && options.holes != BACK {
            shuffle(ctx.rng, &mut list);
            list.truncate(usize::from(options.holes));
            list.sort_unstable();
        }
        let seats = ctx.seats.iter().map(|s| Seat {
            pid: s.pid,
            name: s.name.clone(),
            bot: s.bot,
            online: s.online,
            offline_since: (!s.online && !s.bot).then_some(ctx.now),
            persona: Persona::of_bot(&s.name, s.pid),
            strokes: 0,
            holed: false,
            done: false,
            card: Vec::new(),
            ready: false,
            ack: 0,
            thinking: None,
        });
        let mut game = Self {
            options: options.clone(),
            map,
            seats: seats.collect(),
            stage: Stage::Intro,
            stage_at: ctx.now,
            started: ctx.now,
            ticked_at: ctx.now,
            hole_ms: 0,
            next_at: None,
            deadline: None,
            rushed: None,
            sim: Sim::new(Arc::clone(&map.holes[list[0]]), 0, false),
            list,
            hole: 0,
            fresh_at: ctx.now,
            winners: Vec::new(),
            wins: previous.map(|p| p.wins.clone()).unwrap_or_default(),
            game: previous.map_or(1, |p| p.game + 1),
        };
        let holes = if options.holes == BACK { format!("後 {BACK} 洞") } else { format!(" {} 洞", game.list.len()) };
        ctx.system(To::All, format!("第 {} 局：{}，打{holes}，桿數最少的贏", game.game, map.name));
        game.start_hole(ctx);
        game
    }

    fn act(&mut self, seat: usize, action: Action, ctx: &mut Ctx) -> Result<(), String> {
        match action {
            Action::Shoot { id, tick, yaw, power } => {
                if !(tick.is_finite() && yaw.is_finite() && power.is_finite()) || yaw.abs() > 1e5 {
                    return Err("這一桿怪怪的".into());
                }
                // 收不收都要回覆處理到第幾桿
                self.seats[seat].ack = self.seats[seat].ack.max(id);
                if self.stage == Stage::Play && self.deadline.is_none_or(|d| ctx.now < d) {
                    let now = self.tick_at(ctx.now);
                    let tick = (tick.max(0.0) as u32).clamp(self.sim.tick, (now + AHEAD).max(self.sim.tick));
                    self.shoot(seat, tick, yaw, power.clamp(0.0, 1.0));
                }
                self.fresh_at = ctx.now;
            }
            Action::Ping { t } => {
                ctx.quiet();
                ctx.emit(To::Seat(seat), json!({ "type": "pong", "t": t, "clock": self.clock(ctx.now) }));
            }
            Action::Ready => {
                if self.stage != Stage::Hole || self.seats[seat].ready {
                    ctx.quiet();
                    return Ok(());
                }
                self.seats[seat].ready = true;
                if self.seats.iter().all(|s| s.ready || s.bot || !s.online) {
                    self.hole += 1;
                    self.start_hole(ctx);
                }
            }
        }
        Ok(())
    }

    fn tick(&mut self, ctx: &mut Ctx) {
        if self.paused(ctx.now) {
            return;
        }
        let due = self.next_at.is_some_and(|t| ctx.now >= t);
        match self.stage {
            Stage::Intro if due => {
                self.go(Stage::Play, None, ctx);
                self.deadline = Some(ctx.now + Duration::from_secs(u64::from(self.options.secs)));
            }
            Stage::Play => self.play(ctx),
            Stage::Hole if due => {
                self.hole += 1;
                self.start_hole(ctx);
            }
            _ => {}
        }
    }

    fn presence(&mut self, seat: usize, online: bool, ctx: &mut Ctx) {
        let s = &mut self.seats[seat];
        s.online = online;
        s.offline_since = (!online).then_some(ctx.now);
        ctx.changed();
    }

    fn view(&self, seat: Option<usize>, now: Instant) -> Value {
        let ms = |t: Instant| t.saturating_duration_since(now).as_millis() as u64;
        let seats: Vec<Value> = self
            .seats
            .iter()
            .enumerate()
            .map(|(i, s)| {
                json!({
                    "online": s.online,
                    "strokes": self.strokes(i),
                    "holed": s.holed,
                    "done": s.done,
                    "card": s.card,
                    "total": s.total(),
                    "ready": s.ready,
                    "wins": self.wins.get(&s.pid).copied().unwrap_or(0),
                    "ack": s.ack,
                })
            })
            .collect();
        json!({
            "stage": self.stage,
            "stageMs": now.saturating_duration_since(self.stage_at).as_millis() as u64,
            "clock": self.clock(now),
            "holeAt": self.hole_ms,
            "game": self.game,
            "hole": self.hole,
            "list": self.list,
            "pars": self.list.iter().map(|&i| self.map.holes[i].par).collect::<Vec<_>>(),
            "options": self.options,
            "you": seat,
            "base": {
                "tick": self.sim.tick,
                "balls": self.sim.balls.iter().map(|b| b.pack()).collect::<Vec<_>>(),
                "lit": self.sim.scene.lit.iter().map(|l| [l.from, l.last, l.count]).collect::<Vec<_>>(),
                "mown": self.sim.scene.mown,
            },
            "shots": self.sim.pending().iter().map(|s| json!([s.tick, s.seat, s.yaw, s.power])).collect::<Vec<_>>(),
            "seats": seats,
            "maxStrokes": MAX_STROKES,
            "winners": self.winners,
            "endsIn": self.deadline.map(ms),
            "nextIn": self.next_at.filter(|_| self.stage == Stage::Hole).map(ms),
            "version": self.map.stamps[half(self.list[self.hole])],
        })
    }

    fn finished(&self) -> bool {
        self.stage == Stage::End
    }

    fn bot_name(n: usize) -> String {
        PERSONAS[(n - 1) % PERSONAS.len()].1.to_owned()
    }
}

#[cfg(test)]
mod tests;
