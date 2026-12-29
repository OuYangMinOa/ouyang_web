//! 球怎麼滾。每一步 1/240 秒：先受力前進，再從最深的接觸點開始一個一個推開、彈開或貼著滾。
//!
//! `Sim` 是某一洞在某一步的完整狀態，加上「還沒發生的桿」。要倒帶就留一份舊的，補上晚到的那一桿再往前算（`advance`）。
//! 球碰到開關、割過稻子留下的樣子在 `Sim::scene`，也是狀態的一部分。

use std::sync::Arc;

use crate::course::{Hole, Pose, Scene, ZoneKind};
use crate::math::{V3, sincos, v3};
use crate::mesh::{Touch, Tri};
use crate::surface::{self, surface};

pub const HZ: u32 = 240;
pub const DT: f64 = 1.0 / 240.0;
pub const RADIUS: f64 = 0.1;
const GRAVITY: f64 = 10.4;
/// 滾動的球一部分的力花在轉動上，斜坡上的加速只有滑動的 5/7
const ROLL: f64 = 5.0 / 7.0;
/// 離表面這麼近就算碰到，貼著滾的時候才不會一下有一下沒有
const SKIN: f64 = 0.002;
/// 跟表面的夾角（正弦）小於這個就順著滾、不損失速度：彎的坡道是很多小平面拼成的
const GLIDE: f64 = 0.16;
/// 撞得比這個輕就不彈
const SOFT: f64 = 0.5;

/// 兩顆球靠近的速度比這個慢就只是靠在一起，不算撞（重力一步加 0.043，一堆球擠著的時候會加在一起）
const LEAN: f64 = 0.15;
/// 靠在一起、疊得比這個淺的時候，停好的球不動
const OVERLAP: f64 = 0.002;

/// 力道 0～1 對應的球速
const SLOWEST: f64 = 0.3;
const FASTEST: f64 = 13.4;

/// 靜止這麼多步才算停好，可以打下一桿
pub const REST: u16 = 20;
/// 停穩這麼多步（三秒，夠瞄準再打出去）才重新計時：在機關旁邊停一下又被碰走的，算是一直在滾，不然永遠輪不到人打
const SETTLED: u16 = REST + 3 * HZ as u16;
/// 滾了這麼久，又一直這麼慢（公尺／秒）這麼多步的話，不用等停好就能打：
/// 在冰上慢慢溜、被鐘的指針推著跑的球，不然要等很久
const WAITED: u16 = 8 * HZ as u16;
const SLOW: f64 = 1.6;
pub const SLOW_FOR: u16 = 200;
/// 再久就在平緩的地方（法線的 y 大於這個，約 7 度）慢慢煞住，彈簧和鼓面也越彈越小力；最後放回上次停的地方
const TIRED: u16 = 14 * HZ as u16;
const GENTLE: f64 = 0.9925;
const LOST: u16 = 45 * HZ as u16;
/// 停著的、滾太久的球多出來的摩擦力：斜坡上停住了就不會自己又滾下去
const GRIP: f64 = 2.5;
/// 打水漂：貼著水面至少要這麼快、往下的速度最多是往前的幾成才跳得起來；每跳一下剩幾成，
/// 往上彈回幾成，太平的話至少往上這麼多（往前速度的幾成）
const SKIP: f64 = 3.4;
const STEEP: f64 = 0.8;
const SKIPPED: f64 = 0.935;
const LIFT: f64 = 0.55;
const FLOAT: f64 = 0.13;
/// 比這個慢就割不動稻子
const REAP: f64 = 0.35;
/// 一直沒離開原地（水平、上下各幾公尺）這麼多步，也算停好：卡在夾縫裡的球會一直抖
const STUCK: f64 = 0.02;
const JITTER: f64 = 0.12;
const STUCK_FOR: u16 = HZ as u16;
/// 碰到場外的地多久算出界、出界後多久放回去
const OUT_AFTER: u16 = 150;
const OUT_SHOW: u16 = 110;
const SUNK_SHOW: u16 = 210;
/// 要放回去的地方有機關正要掃過，最多再等這麼久；每隔這麼多步看一次
const HOLD_ON: u16 = 5 * HZ as u16;
const LOOK: u16 = 12;
/// `Ball::skip` 是這個的話：剛放回去，還沒停穩、也還沒打
const LOOSE: u8 = u8::MAX;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u8)]
pub enum Phase {
    /// 還在發球點，沒打過：別的球會穿過去
    Tee = 0,
    Live = 1,
    /// 在水管、大砲裡
    Ride = 2,
    /// 掉進水裡
    Sunk = 3,
    /// 出界了，等著放回去
    Out = 4,
    /// 進洞
    Cup = 5,
    /// 拿走了（桿數用完）
    Gone = 6,
}

impl Phase {
    fn from(v: f64) -> Self {
        match v as i64 {
            0 => Phase::Tee,
            1 => Phase::Live,
            2 => Phase::Ride,
            3 => Phase::Sunk,
            4 => Phase::Out,
            5 => Phase::Cup,
            _ => Phase::Gone,
        }
    }
}

/// 不在任何表面上
pub const AIR: u8 = 255;

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Ball {
    pub phase: Phase,
    pub pos: V3,
    pub vel: V3,
    /// 上次停好的地方：掉水裡、出界就回到這裡
    pub home: V3,
    /// 腳下那一面的方向
    pub up: V3,
    /// 腳下是什麼表面；在空中是 `AIR`
    pub on: u8,
    /// 靜止了幾步
    pub rest: u16,
    /// 這個階段過了幾步
    pub timer: u16,
    /// 碰到場外幾步了
    out: u16,
    /// 正在哪個區域裡（`Phase::Ride`）
    pub zone: u8,
    /// 剛從這個區域（編號加一）出來，離開之前不會再被吸進去
    skip: u8,
    /// 一直待在這附近、待了幾步
    spot: V3,
    dwell: u16,
    /// 滾了很久以後，慢慢滾了幾步
    slow: u16,
    /// 再前一次停好的地方：`home` 一直被機關擋著、或是那裡站不住的話，改放回這裡
    prev: V3,
}

/// `Ball::pack` 有幾個數字
pub const PACKED: usize = 27;

impl Ball {
    pub fn at(pos: V3) -> Self {
        Self {
            phase: Phase::Tee,
            pos,
            vel: V3::ZERO,
            home: pos,
            up: v3(0.0, 1.0, 0.0),
            on: surface::TURF,
            rest: REST,
            timer: 0,
            out: 0,
            zone: 0,
            skip: 0,
            spot: pos,
            dwell: 0,
            slow: 0,
            prev: pos,
        }
    }

    /// 停好了
    pub fn still(&self) -> bool {
        matches!(self.phase, Phase::Tee | Phase::Live) && self.rest >= REST
    }

    /// 可以打：停好了，或是滾了很久、已經很慢
    pub fn ready(&self) -> bool {
        self.still() || (self.phase == Phase::Live && self.slow >= SLOW_FOR)
    }

    /// 停好了，或是再等也不會停
    pub fn spent(&self) -> bool {
        self.still() || (self.ready() && self.timer >= TIRED)
    }

    /// 還在場上（沒進洞、沒被拿走）
    pub fn playing(&self) -> bool {
        !matches!(self.phase, Phase::Cup | Phase::Gone)
    }

    /// 會跟別的球撞
    fn solid(&self) -> bool {
        matches!(self.phase, Phase::Live | Phase::Out)
    }

    /// 存成一串數字，送給別人
    pub fn pack(&self) -> [f64; PACKED] {
        let (p, v, h, u, s, w) = (self.pos, self.vel, self.home, self.up, self.spot, self.prev);
        [
            f64::from(self.phase as u8),
            p.x,
            p.y,
            p.z,
            v.x,
            v.y,
            v.z,
            h.x,
            h.y,
            h.z,
            u.x,
            u.y,
            u.z,
            f64::from(self.on),
            f64::from(self.rest),
            f64::from(self.timer),
            f64::from(self.out),
            f64::from(self.zone),
            f64::from(self.skip),
            s.x,
            s.y,
            s.z,
            f64::from(self.dwell),
            f64::from(self.slow),
            w.x,
            w.y,
            w.z,
        ]
    }

    pub fn unpack(n: &[f64; PACKED]) -> Self {
        Self {
            phase: Phase::from(n[0]),
            pos: v3(n[1], n[2], n[3]),
            vel: v3(n[4], n[5], n[6]),
            home: v3(n[7], n[8], n[9]),
            up: v3(n[10], n[11], n[12]),
            on: n[13] as u8,
            rest: n[14] as u16,
            timer: n[15] as u16,
            out: n[16] as u16,
            zone: n[17] as u8,
            skip: n[18] as u8,
            spot: v3(n[19], n[20], n[21]),
            dwell: n[22] as u16,
            slow: n[23] as u16,
            prev: v3(n[24], n[25], n[26]),
        }
    }

    fn respawn(&mut self) {
        *self = Self { phase: Phase::Live, on: self.on, prev: self.prev, skip: LOOSE, ..Ball::at(self.home) };
    }

    /// 在這裡停好了：之後弄丟就回到這裡
    fn settle(&mut self) {
        if (self.pos - self.home).len() > 4.0 * RADIUS {
            self.prev = self.home;
        }
        self.home = self.pos;
        self.steady();
    }

    /// 放回去的地方站得住
    fn steady(&mut self) {
        if self.skip == LOOSE {
            self.skip = 0;
        }
    }
}

/// 一桿：在第 `tick` 步把 `seat` 的球往 `yaw`（弧度，0 是 -z、逆時針）打，`power` 是 0～1
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Shot {
    pub tick: u32,
    pub seat: u8,
    pub yaw: f64,
    pub power: f64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u8)]
pub enum What {
    /// 打出去
    Shot = 0,
    /// 撞到（`other` 是表面）
    Hit = 1,
    /// 進洞
    Cup = 2,
    /// 掉進水裡
    Splash = 3,
    /// 出界
    Out = 4,
    /// 放回原位
    Back = 5,
    /// 進了水管、大砲（`other` 是第幾個區域）
    Enter = 6,
    Leave = 7,
    /// 彈簧柱
    Kick = 8,
    /// 兩顆球相撞（`other` 是另一個座位）
    Clack = 9,
    /// 停好了
    Rest = 10,
    /// 碰到開關（`other` 是第幾個）
    Cue = 11,
}

/// 發生了什麼事，給音效、特效和計分用
#[derive(Clone, Copy, Debug)]
pub struct Event {
    pub tick: u32,
    pub what: What,
    pub seat: u8,
    pub other: u8,
    /// 多大力（公尺／秒）
    pub force: f64,
    pub at: V3,
}

#[derive(Clone)]
pub struct Sim {
    pub hole: Arc<Hole>,
    pub tick: u32,
    pub balls: Vec<Ball>,
    /// 球會不會互撞
    pub collide: bool,
    /// 當作沒有自己會動的機關（電腦玩家找路線用）；跟著開關動的還在，球就是走在那上面
    pub bare: bool,
    /// 開關、割過的稻子
    pub scene: Scene,
    /// 還沒發生的桿，照時間排
    shots: Vec<Shot>,
    pub events: Vec<Event>,
    /// 這一步（含）以前的事件不記：倒帶重算時才不會把聲音再放一次
    pub heard: u32,
    /// 每個機關這一步和上一步的位置，有球靠近才算
    poses: Vec<Option<(Pose, Pose)>>,
}

/// 力道換成球速
pub fn launch(power: f64) -> f64 {
    SLOWEST + (FASTEST - SLOWEST) * power.clamp(0.0, 1.0)
}

/// 往哪個方向看：yaw 是 0 的時候朝 -z
pub fn heading(yaw: f64) -> V3 {
    let (s, c) = sincos(yaw);
    v3(-s, 0.0, -c)
}

struct Contact {
    n: V3,
    /// 表面在那一點動得多快
    slide: V3,
    mat: u8,
    depth: f64,
    /// 會動的東西
    moving: bool,
}

const NEARBY: usize = 128;

impl Sim {
    pub fn new(hole: Arc<Hole>, seats: usize, collide: bool) -> Self {
        let (tee, scene) = (hole.tee, Scene::new(&hole));
        Self {
            hole,
            tick: 0,
            balls: vec![Ball::at(tee); seats],
            collide,
            bare: false,
            scene,
            shots: Vec::new(),
            events: Vec::new(),
            heard: 0,
            poses: Vec::new(),
        }
    }

    /// 加一桿；已經過去的時間不行（要先回到那之前的狀態）
    pub fn add(&mut self, shot: Shot) -> bool {
        if shot.tick < self.tick || shot.seat as usize >= self.balls.len() {
            return false;
        }
        let at = self.shots.partition_point(|s| (s.tick, s.seat) <= (shot.tick, shot.seat));
        self.shots.insert(at, shot);
        true
    }

    pub fn pending(&self) -> &[Shot] {
        &self.shots
    }

    pub fn clear_shots(&mut self) {
        self.shots.clear();
    }

    /// 算到第 `to` 步
    pub fn advance(&mut self, to: u32) {
        while self.tick < to {
            // 全部都停著、也沒有人要打：直接跳過去
            if self.quiet() {
                let next = self.shots.first().map_or(to, |s| s.tick.min(to));
                if next > self.tick {
                    self.tick = next;
                    continue;
                }
            }
            self.step();
        }
    }

    /// 現在往哪邊掉：重力加上球所在的重力區（鏡頭要知道哪一邊是下面）
    pub fn pull(&self, seat: usize) -> V3 {
        let (p, t) = (self.balls[seat].pos, f64::from(self.tick) * DT);
        let zones = self.hole.zones.iter().filter(|z| z.on(t, &self.scene) && z.holds(p));
        zones.fold(v3(0.0, -GRAVITY, 0.0), |sum, z| match z.kind {
            ZoneKind::Field | ZoneKind::Wade => sum + z.push,
            ZoneKind::Well => sum + z.pull(p),
            _ => sum,
        })
    }

    /// 停在不會動的地方（不是停在車上、也不在風裡）；沒有人碰就不會動的機關不算
    pub fn settled(&self, seat: usize) -> bool {
        let b = &self.balls[seat];
        b.still() && calm(&self.hole, b.pos, false)
    }

    /// 沒有任何東西會讓球動起來
    fn quiet(&self) -> bool {
        self.shots.first().is_none_or(|s| s.tick > self.tick)
            && self.balls.iter().all(|b| match b.phase {
                Phase::Tee | Phase::Cup | Phase::Gone => true,
                Phase::Live => b.rest > REST && calm(&self.hole, b.pos, true),
                _ => false,
            })
    }

    fn step(&mut self) {
        let hole = Arc::clone(&self.hole);
        let mut poses = std::mem::take(&mut self.poses);
        poses.clear();
        poses.resize(hole.movers.len(), None);
        let t = f64::from(self.tick + 1) * DT;
        // 先往前一步再打：這一步發生的事都算在新的時間，`heard` 才分得清楚聽過了沒
        self.tick += 1;
        while self.shots.first().is_some_and(|s| s.tick < self.tick) {
            let shot = self.shots.remove(0);
            self.fire(shot);
        }
        for seat in 0..self.balls.len() {
            let mut ball = self.balls[seat];
            self.roll(&hole, &mut poses, &mut ball, seat as u8, t);
            self.balls[seat] = ball;
        }
        if self.collide {
            self.clack(&hole);
        }
        self.poses = poses;
        if !hole.cues.is_empty() {
            let live = self.balls.iter().enumerate().filter(|(_, b)| b.phase == Phase::Live);
            let live: Vec<(u8, V3, f64)> = live.map(|(i, b)| (i as u8, b.pos, b.vel.len())).collect();
            for (cue, seat) in self.scene.touch(&hole, self.tick, &live) {
                let b = &self.balls[usize::from(seat)];
                self.say(What::Cue, seat, cue as u8, b.vel.len(), b.pos);
            }
        }
    }

    fn say(&mut self, what: What, seat: u8, other: u8, force: f64, at: V3) {
        if self.tick > self.heard {
            self.events.push(Event { tick: self.tick, what, seat, other, force, at });
        }
    }

    fn fire(&mut self, shot: Shot) {
        let i = shot.seat as usize;
        let mut b = self.balls[i];
        if !b.ready() {
            return;
        }
        // 順著腳下的坡面打出去
        let way = heading(shot.yaw);
        let along = (way - b.up * way.dot(b.up)).unit();
        let speed = launch(shot.power);
        b.vel = along * speed;
        b.phase = Phase::Live;
        b.rest = 0;
        b.timer = 0;
        b.out = 0;
        b.slow = 0;
        b.steady();
        (b.spot, b.dwell) = (b.pos, 0);
        self.balls[i] = b;
        self.say(What::Shot, shot.seat, 0, speed, b.pos);
    }

    fn roll(&mut self, hole: &Hole, poses: &mut [Option<(Pose, Pose)>], b: &mut Ball, seat: u8, t: f64) {
        match b.phase {
            Phase::Tee | Phase::Cup | Phase::Gone => return,
            Phase::Sunk => {
                b.timer += 1;
                b.vel = v3(b.vel.x * 0.975, -0.55, b.vel.z * 0.975);
                b.pos += b.vel * DT;
                self.back(hole, b, seat, t, SUNK_SHOW);
                return;
            }
            Phase::Ride => {
                b.timer += 1;
                let zone = &hole.zones[b.zone as usize];
                match zone.ride(f64::from(b.timer) * DT) {
                    Some(q) => {
                        b.vel = (q - b.pos) * f64::from(HZ);
                        b.pos = q;
                    }
                    None => {
                        b.pos = zone.path[zone.path.len() - 1];
                        b.vel = zone.exit;
                        b.phase = Phase::Live;
                        b.timer = 0;
                        b.skip = b.zone + 1;
                        self.say(What::Leave, seat, b.zone, b.vel.len(), b.pos);
                    }
                }
                return;
            }
            Phase::Live if b.rest > REST && calm(hole, b.pos, true) => return,
            Phase::Live | Phase::Out => {}
        }

        let parts = 1 + (b.vel.len() * DT / (RADIUS * 0.55)) as u32;
        let dt = DT / f64::from(parts);
        let mut firm = false;
        for _ in 0..parts {
            firm = self.part(hole, poses, b, seat, t, dt);
            if !matches!(b.phase, Phase::Live | Phase::Out) {
                return;
            }
        }
        b.timer = b.timer.saturating_add(1);
        if b.phase == Phase::Out {
            self.back(hole, b, seat, t, OUT_SHOW);
            return;
        }
        if let Some(crop) = hole.crop.as_ref().filter(|_| b.on == surface::RICE && b.vel.len2() > REAP * REAP) {
            // 割一格花一份力氣：第一個過去的人最辛苦，後面的人走他割出來的路
            let cut = crop.mow(b.pos, &mut self.scene.mown);
            if cut > 0 {
                let l2 = b.vel.len2();
                b.vel = b.vel * ((l2 - 2.0 * crop.cost * f64::from(cut)).max(0.0) / l2).sqrt();
            }
        }
        let moved = b.pos - b.spot;
        if moved.flat() > STUCK || moved.y.abs() > JITTER {
            (b.spot, b.dwell) = (b.pos, 0);
        } else {
            b.dwell = b.dwell.saturating_add(1);
        }
        if b.rest >= SETTLED || b.dwell >= SETTLED || (b.rest == REST && calm(hole, b.pos, true)) {
            b.timer = 0;
            if b.out == 0 {
                b.steady();
            }
        }
        if b.rest == REST {
            self.say(What::Rest, seat, b.on, 0.0, b.pos);
        } else if b.rest < REST
            && b.dwell >= STUCK_FOR
            && b.out == 0
            && !hole.zones.iter().any(|z| z.fickle() && z.holds(b.pos))
        {
            if b.dwell == STUCK_FOR {
                if firm && !hole.floods(b.pos) {
                    b.settle();
                }
                self.say(What::Rest, seat, b.on, 0.0, b.pos);
            }
            b.rest = REST + 1;
            b.vel = V3::ZERO;
        }
        let speed = b.vel.len();
        // 倒掛在天花板上的不算慢：等它自己掉下來再打
        let quick = if b.slow < SLOW_FOR { speed > SLOW || b.on == AIR || b.up.y < 0.0 } else { speed > 2.0 * SLOW };
        b.slow = if b.timer < WAITED || b.out > 0 || quick { 0 } else { (b.slow + 1).min(SLOW_FOR) };
        let p = b.pos;
        let gone = p.x < hole.lo.x
            || p.y < hole.lo.y
            || p.z < hole.lo.z
            || p.x > hole.hi.x
            || p.y > hole.hi.y
            || p.z > hole.hi.z
            || !p.finite();
        if gone || b.out >= OUT_AFTER || (b.out > 0 && b.rest >= REST) {
            b.phase = Phase::Out;
            b.timer = 0;
            b.rest = 0;
            b.out = 0;
            self.say(What::Out, seat, 0, 0.0, p);
            if !p.finite() {
                b.respawn();
            }
        } else if !b.ready() {
            // 一直彈來彈去停不下來：不算出界
            self.back(hole, b, seat, t, LOST);
        }
    }

    /// 這個階段過了 `due` 步就放回上次停的地方。機關剛好要掃過那裡的話等它過去，不然一放就又被撞走
    fn back(&mut self, hole: &Hole, b: &mut Ball, seat: u8, t: f64, due: u16) {
        if b.timer < due {
            return;
        }
        let late = b.timer - due;
        let blocked = |p: V3| !self.bare && swept(hole, &self.scene, p, t);
        if late == 0 && b.skip == LOOSE {
            // 放回去還沒停穩、也沒打，就又弄丟：那裡站不住，再放回去只會一直掉。再往前退一步
            (b.home, b.prev) = (if b.prev == b.home { hole.tee } else { b.prev }, hole.tee);
        }
        if late < HOLD_ON {
            if !late.is_multiple_of(LOOK) || blocked(b.home) {
                return;
            }
        } else if blocked(b.home) {
            b.home = if blocked(b.prev) { hole.tee } else { b.prev };
        }
        b.respawn();
        self.say(What::Back, seat, 0, 0.0, b.pos);
    }

    /// 一小段（`dt` 秒）：受力、前進、處理接觸。回傳球是不是穩穩停在不會動的地上
    fn part(
        &mut self,
        hole: &Hole,
        poses: &mut [Option<(Pose, Pose)>],
        b: &mut Ball,
        seat: u8,
        t: f64,
        dt: f64,
    ) -> bool {
        let mut force = v3(0.0, -GRAVITY, 0.0);
        let playing = b.phase == Phase::Live;
        if playing {
            self.zones(hole, b, seat, t, &mut force);
            if b.phase != Phase::Live {
                return false;
            }
            // 慢慢滾到洞邊會被洞口的弧度帶進去一點
            let to = hole.cup - b.pos;
            let far = to.flat();
            if far < hole.cup_r * 1.35 && far > 1e-6 && (to.y + RADIUS).abs() < 0.08 && b.vel.len2() < 5.5 {
                force += v3(to.x / far, 0.0, to.z / far) * 2.0;
            }
        }
        // 彈太久了，彈簧和鼓面一下比一下小力
        let fresh = 1.0 - ((f64::from(b.timer) - f64::from(WAITED)) / f64::from(TIRED - WAITED)).clamp(0.0, 1.0);
        // 這一段之前的速度：貼著彎曲的表面滾時，照這個大小轉方向
        let mut before = b.vel;
        let mut v = b.vel + force * dt;
        let mut p = b.pos + v * dt;
        let mut fell = false;

        let room = RADIUS + SKIN + 0.03;
        let around = v3(room, room, room);
        let mut near: [Option<Tri>; NEARBY] = [None; NEARBY];
        let mut count = 0;
        hole.mesh.near(p - around, p + around, |tri| {
            if count < NEARBY {
                near[count] = Some(*tri);
                count += 1;
            }
        });

        let mut ground: Option<Contact> = None;
        // 有沒有靠著會動的東西
        let mut leaning = false;
        for _ in 0..8 {
            let mut worst: Option<Contact> = None;
            // 球心還在正面的先處理，陷到背面的後處理：正反兩片疊成的薄牆才不會把快球推到另一邊
            let mut front = false;
            let mut consider = |touch: Touch, slide: V3, moving: bool| {
                let (depth, ahead) = (RADIUS - touch.gap, touch.gap >= 0.0);
                if (depth > 1e-7 || (v - slide).dot(touch.n) < -1e-7)
                    && worst.as_ref().is_none_or(|w| if ahead == front { depth > w.depth } else { ahead })
                {
                    worst = Some(Contact { n: touch.n, slide, mat: touch.mat, depth, moving });
                    front = ahead;
                }
            };
            for tri in near[..count].iter().flatten() {
                if let Some(touch) = tri.touch(p, RADIUS + SKIN) {
                    consider(touch, V3::ZERO, false);
                }
            }
            for (m, pose) in hole.movers.iter().zip(poses.iter_mut()) {
                if p.x < m.lo.x || p.y < m.lo.y || p.z < m.lo.z || p.x > m.hi.x || p.y > m.hi.y || p.z > m.hi.z {
                    continue;
                }
                if self.bare && !m.cued() {
                    continue;
                }
                let (now, then) = pose.get_or_insert_with(|| (m.pose(t, &self.scene), m.pose(t - DT, &self.scene)));
                let q = now.undo(p);
                m.mesh.near(q - around, q + around, |tri| {
                    if let Some(touch) = tri.touch(q, RADIUS + SKIN) {
                        let at = now.apply(touch.at);
                        let slide = (at - then.apply(touch.at)) * f64::from(HZ);
                        consider(Touch { n: now.turn.apply(touch.n), at, ..touch }, slide, true);
                    }
                });
            }
            let Some(c) = worst else { break };

            if c.mat == surface::LAKE {
                let into = -v.dot(c.n);
                let flat = v + c.n * into;
                let l = flat.len();
                if l > SKIP && into < STEEP * l {
                    p += c.n * c.depth.max(0.0);
                    v = flat * SKIPPED + c.n * (into * LIFT).max(l * FLOAT);
                    before = v;
                    self.say(What::Kick, seat, c.mat, l, p);
                    continue;
                }
            }
            if c.mat == surface::WATER || c.mat == surface::LAKE {
                b.phase = Phase::Sunk;
                b.timer = 0;
                b.pos = p;
                self.say(What::Splash, seat, 0, v.len(), p);
                b.vel = v * 0.35;
                b.rest = 0;
                return false;
            }

            leaning |= c.moving;
            if c.depth > 0.0 {
                p += c.n * c.depth;
            }
            // 琴鍵不管碰到哪裡都往正上方彈：一格一格跳上去才不會被邊角踢回來
            let n = if c.mat == surface::KEY && c.n.y > 0.05 { v3(0.0, 1.0, 0.0) } else { c.n };
            let rel = v - c.slide;
            let into = -rel.dot(n);
            if into > 0.0 {
                let sf = surface(c.mat);
                let was = before - c.slide;
                let (down, speed) = (was.dot(n), was.len());
                let grazing = down.abs() <= GLIDE * speed;
                let next = if sf.kick > 0.0 && into > 0.12 && (fresh > 0.0 || into > SOFT) {
                    self.say(What::Kick, seat, c.mat, into, p);
                    rel + n * (into + (into * sf.bounce * (0.4 + 0.6 * fresh)).max(sf.kick * fresh))
                } else if grazing || into < SOFT {
                    // 貼著滾：方向轉到表面上，大小不變，再加上重力順著坡的那一份
                    let flat = was - n * down;
                    let l = flat.len();
                    let keep = if grazing && down < 0.0 && l > 1e-9 { speed / l } else { 1.0 };
                    let mut next = flat * keep;
                    if !fell {
                        next += (force - n * force.dot(n)) * (ROLL * dt);
                    }
                    next
                } else {
                    self.say(What::Hit, seat, c.mat, into, p);
                    let flat = rel + n * into;
                    let l = flat.len();
                    let rub = if l > 1e-9 { (0.09 * into / l).min(1.0) } else { 0.0 };
                    flat * (1.0 - rub) + n * (into * sf.bounce)
                };
                fell = true;
                v = next + c.slide;
                before = v;
            }
            if ground.as_ref().is_none_or(|g| c.n.y > g.n.y) {
                ground = Some(c);
            }
        }

        let mut still = false;
        // 卡在地板邊緣和機關中間的不算穩：機關一走開，放回去的球會一直掉下去
        let firm = ground.as_ref().is_some_and(|g| !g.moving && (!leaning || g.n.y > 0.99));
        match ground {
            Some(g) => {
                let sf = surface(g.mat);
                let rel = v - g.slide;
                let lift = rel.dot(g.n);
                let flat = rel - g.n * lift;
                let l = flat.len();
                let mut slow = sf.roll * g.n.y.max(0.35) + sf.drag * l;
                // 在會動的地板上（木筏、車子）慢下來就跟著走，不會一直滾來滾去停不住
                if g.moving && g.n.y > 0.9 && l < 0.9 {
                    slow += 3.4;
                }
                if b.rest >= REST || (b.timer > TIRED && l < 2.0 * SLOW && g.n.y > GENTLE) {
                    slow += GRIP;
                }
                // 已經坐在車上的，車子轉彎、加速晃一下不算又開始滾
                let seated = g.moving && g.n.y > 0.9 && b.rest > 0 && l < 0.5;
                let k = if seated || l <= slow * dt { 0.0 } else { 1.0 - slow * dt / l };
                v = flat * k + g.n * lift + g.slide;
                still = k == 0.0 && g.n.y > 0.7 && lift.abs() < 0.3;
                b.up = g.n;
                b.on = g.mat;
                if g.mat == surface::OUT {
                    b.out = b.out.saturating_add(1);
                } else if g.n.y > 0.5 {
                    b.out = 0;
                }
                if still && firm && playing && b.rest + 1 == REST && g.mat != surface::OUT && !hole.floods(p) {
                    b.pos = p;
                    b.settle();
                }
            }
            None => b.on = AIR,
        }
        b.rest = if still { b.rest.saturating_add(1).min(SETTLED) } else { 0 };
        b.vel = v;
        b.pos = p;

        if playing {
            let d = p - hole.cup;
            if d.y < -RADIUS && d.y > -1.2 && d.flat() < hole.cup_r {
                b.phase = Phase::Cup;
                b.timer = 0;
                b.rest = 0;
                self.say(What::Cup, seat, 0, v.len(), p);
            }
        }
        firm
    }

    fn zones(&mut self, hole: &Hole, b: &mut Ball, seat: u8, t: f64, force: &mut V3) {
        for (i, z) in hole.zones.iter().enumerate() {
            let inside = z.holds(b.pos);
            if b.skip as usize == i + 1 && !inside {
                b.skip = 0;
            }
            if !inside || !z.on(t, &self.scene) {
                continue;
            }
            match z.kind {
                ZoneKind::Push => {
                    let l = z.push.len();
                    if z.limit <= 0.0 || b.vel.dot(z.push) < z.limit * l {
                        *force += z.push;
                        b.rest = 0;
                    }
                }
                ZoneKind::Belt => {
                    if b.on != AIR {
                        let gap = z.push - v3(b.vel.x, 0.0, b.vel.z);
                        let l = gap.len();
                        if l > 1e-6 {
                            *force += gap * (z.limit / l).min(f64::from(HZ));
                            b.rest = 0;
                        }
                    }
                }
                ZoneKind::Field => *force += z.push,
                ZoneKind::Wade => *force += z.push - b.vel * z.limit,
                ZoneKind::Well => *force += z.pull(b.pos),
                ZoneKind::Carry => {
                    if b.skip as usize != i + 1 {
                        b.phase = Phase::Ride;
                        b.zone = i as u8;
                        b.timer = 0;
                        b.rest = 0;
                        self.say(What::Enter, seat, i as u8, b.vel.len(), b.pos);
                        return;
                    }
                }
                ZoneKind::Launch => {
                    if (b.vel - z.exit).len2() > 1.0 {
                        self.say(What::Leave, seat, i as u8, z.exit.len(), b.pos);
                    }
                    b.vel = z.exit;
                    b.rest = 0;
                }
                ZoneKind::Kill => {
                    b.timer = 0;
                    b.rest = 0;
                    if z.limit > 0.0 {
                        b.phase = Phase::Sunk;
                        self.say(What::Splash, seat, 0, b.vel.len(), b.pos);
                    } else {
                        b.phase = Phase::Out;
                        self.say(What::Out, seat, 0, 0.0, b.pos);
                    }
                    return;
                }
            }
        }
    }

    /// 球撞球：一樣重，彈回九成多。只是靠在一起的不算撞，待在原地多久照樣算下去：
    /// 每一步都當成剛被撞到的話，貼在一起的球永遠停不好，那幾個人就打不了了
    fn clack(&mut self, hole: &Hole) {
        let asleep = |b: &Ball| b.phase == Phase::Live && b.rest > REST && calm(hole, b.pos, true);
        for i in 0..self.balls.len() {
            for j in i + 1..self.balls.len() {
                let (mut a, mut b) = (self.balls[i], self.balls[j]);
                if !a.solid() || !b.solid() {
                    continue;
                }
                let d = a.pos - b.pos;
                let far = d.len2();
                if far >= 4.0 * RADIUS * RADIUS {
                    continue;
                }
                let l = far.sqrt();
                let n = if l > 1e-6 { d * (1.0 / l) } else { v3(1.0, 0.0, 0.0) };
                let deep = 2.0 * RADIUS - l;
                let into = (b.vel - a.vel).dot(n).max(0.0);
                let hit = into > LEAN;
                // 兩邊各讓幾成
                let (x, y) = match (asleep(&a), asleep(&b)) {
                    _ if hit || deep > OVERLAP => (0.5, 0.5),
                    (true, true) => continue,
                    (true, false) => (0.0, 1.0),
                    (false, true) => (1.0, 0.0),
                    (false, false) => (0.5, 0.5),
                };
                a.pos += n * (deep * x);
                b.pos -= n * (deep * y);
                let k = if hit { 1.94 } else { 1.0 };
                a.vel += n * (into * k * x);
                b.vel -= n * (into * k * y);
                if hit {
                    self.say(What::Clack, i as u8, j as u8, into, (a.pos + b.pos) * 0.5);
                }
                for ball in [&mut a, &mut b] {
                    let moved = ball.pos - ball.spot;
                    if hit || moved.flat() > STUCK || moved.y.abs() > JITTER {
                        (ball.rest, ball.dwell, ball.spot) = (0, 0, ball.pos);
                    } else if deep > OVERLAP && ball.dwell < STUCK_FOR {
                        ball.rest = 0;
                    }
                }
                (self.balls[i], self.balls[j]) = (a, b);
            }
        }
    }
}

fn inside(p: V3, lo: V3, hi: V3) -> bool {
    p.x >= lo.x && p.x <= hi.x && p.y >= lo.y && p.y <= hi.y && p.z >= lo.z && p.z <= hi.z
}

/// 停在這裡的球不會被機關或風碰到。`cued`：跟著開關動的機關、壓著的開關也算
fn calm(hole: &Hole, p: V3, cued: bool) -> bool {
    !hole.movers.iter().any(|m| (cued || !m.cued()) && inside(p, m.lo, m.hi))
        && !hole.zones.iter().any(|z| z.stirs() && z.holds(p))
        && !(cued && hole.cues.iter().any(|c| c.kept(p)))
}

/// 有沒有機關剛掃過、或是馬上要掃過放在 `p` 的球（第 `t` 秒的前半秒到後一秒多）
fn swept(hole: &Hole, scene: &Scene, p: V3, t: f64) -> bool {
    let room = v3(RADIUS, RADIUS, RADIUS);
    hole.movers.iter().filter(|m| inside(p, m.lo, m.hi)).any(|m| {
        (-30..72).any(|k| {
            let q = m.pose(t + f64::from(k) / 60.0, scene).undo(p);
            let mut hit = false;
            m.mesh.near(q - room, q + room, |tri| hit |= tri.touch(q, RADIUS).is_some());
            hit
        })
    })
}

#[cfg(test)]
mod tests;
