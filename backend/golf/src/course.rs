//! 一張地圖：幾個洞，每個洞有會擋球的網格、會動的機關和特別的區域。
//!
//! 檔案由 `frontend/scripts/golf/course.py` 寫出來，全部是小端序；座標是公尺、Y 朝上。格式：
//!
//! ```text
//! "GLF1"、u8 幾個洞，每個洞：
//!   u32 後面幾個位元組、str 名字、u8 標準桿、v3 發球點、f32 一開始面向哪（弧度）、
//!   v3 洞口中心、f32 洞口半徑、path 建議路線、v3 v3 範圍、mesh 不動的網格、
//!   u8 幾個機關（u8 種類、v3 軸、v3 轉軸位置、v3 從、v3 到、f32 週期、f32 起點、f32 擺幅、f32 停留、path 軌道、mesh）、
//!   u8 幾個區域（u8 種類、u8 形狀、v3 中心、v3 半徑、f32 轉角、v3 推力、f32 上限、f32 週期、f32 開多久、f32 起點、
//!     f32 速度、f32 等多久、v3 出口速度、path 路線）
//! str 是 u8 長度加 UTF-8；v3 是三個 f32；path 是 u16 幾點加那麼多個 v3；
//! mesh 是 u32 幾點、那麼多個 v3、u32 幾個面、每面三個 u32、每面一個 u8（表面種類）
//! ```
//!
//! 開頭是 "GLF2" 的地圖，球碰到東西會有反應（`Cue`），格式多了：
//!
//! ```text
//! 每個機關後面：u8 跟著第幾個開關（0 是沒有），有的話：f32 等多久、f32 過去幾秒、f32 停幾秒、f32 回來幾秒、u8 怎麼動、u8 哪幾種手氣
//! 每個區域後面：u8 跟著第幾個開關（0 是沒有），有的話：u8 什麼時候開、f32 從第幾秒、f32 到第幾秒、u8 哪幾種手氣
//! 區域的後面：
//!   u8 幾個開關（area 範圍、f32 至少多快、f32 最多多快、f32 隔多久才能再觸發、u8 有沒有續著的範圍，有的話：area、u8 哪幾種手氣才續、
//!     u8 被第幾個開關蓋過（0 是沒有），有的話：f32 幾秒）、
//!   u8 有沒有稻田（v3 角落、f32 轉角、u16 幾行、u16 幾列、f32 一格多大、f32 割一格花多少力）
//! area 是 u8 形狀、v3 中心、v3 半徑、f32 轉角
//! ```

use crate::math::{TAU, Turn, V3, sincos, v3};
use crate::mesh::Mesh;
use crate::sim::{DT, RADIUS};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum MoverKind {
    /// 一直轉
    Spin,
    /// 像鐘擺來回擺；有 `hold` 的平常不動，時間到快速撥一下再放下來（彈珠台的撥桿）
    Swing,
    /// 在兩個位置之間來回，兩頭可以停一下
    Slide,
    /// 沿著一圈軌道跑，朝著前進的方向
    Track,
    /// 在兩個角度之間來回轉，兩頭可以停一下（會轉的樓梯、門）
    Gate,
    /// 繞著軸轉圈，自己不跟著轉（摩天輪的車廂）。`from`：從軸心到它
    Wheel,
    /// 往上拋、落在 `to`（跳開的羊、擲出去的筊）。`from.y`：拋多高；一路上翻 `amount` 個半圈，`hold` 選哪一個手氣決定要不要多翻半圈
    Toss,
}

/// 跟著開關動的時候怎麼動
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Curve {
    /// 慢慢開始、慢慢停
    Smooth,
    /// 像倒下來：越來越快，最後輕輕彈一下
    Fall,
    /// 一樣快
    Even,
}

/// 跟著哪個開關動：碰到以後等 `delay` 秒，花 `rise` 秒過去，停 `stay` 秒，再花 `back` 秒回來
#[derive(Clone, Copy, Debug)]
struct Play {
    cue: usize,
    delay: f64,
    rise: f64,
    stay: f64,
    back: f64,
    curve: Curve,
    /// 哪幾種手氣才動（每一位元一種）；0 是都動
    luck: u8,
}

impl Play {
    /// 第 `t` 秒走到幾成（0～1）
    fn go(&self, t: f64, scene: &Scene) -> f64 {
        let Some(lit) = scene.lucky(self.cue, self.luck) else { return 0.0 };
        let on = t - f64::from(lit.from) * DT - self.delay;
        if on <= 0.0 {
            return 0.0;
        }
        let smooth = |k: f64| k * k * (3.0 - 2.0 * k);
        let stay = if scene.parade { self.stay.min(8.0) } else { self.stay };
        let off = t - f64::from(lit.last) * DT - self.delay - self.rise - stay;
        if off > 0.0 {
            let k = if off < self.back { 1.0 - off / self.back } else { 0.0 };
            return if self.curve == Curve::Even { k } else { smooth(k) };
        }
        let k = if on < self.rise { on / self.rise } else { 1.0 };
        match self.curve {
            Curve::Smooth => smooth(k),
            Curve::Even => k,
            Curve::Fall if k < 0.8 => (k / 0.8) * (k / 0.8),
            Curve::Fall => {
                let y = (k - 0.8) / 0.2;
                1.0 - 0.08 * y * (1.0 - y)
            }
        }
    }

    /// 開始回去之前有幾秒、全部走完要幾秒（從最後一次有球算起）
    fn span(&self) -> (f64, f64) {
        let there = self.delay + self.rise + self.stay;
        (there, there + self.back)
    }
}

/// 會動的東西。位置只看時間和開關，所以每個人看到的都一樣
#[derive(Clone, Debug)]
pub struct Mover {
    pub kind: MoverKind,
    axis: V3,
    origin: V3,
    from: V3,
    to: V3,
    period: f64,
    phase: f64,
    amount: f64,
    hold: f64,
    track: Vec<V3>,
    /// 軌道每一點之前走了多遠；最後一個是全長
    along: Vec<f64>,
    play: Option<Play>,
    pub mesh: Mesh,
    /// 動的時候掃過的整個範圍
    pub lo: V3,
    pub hi: V3,
}

/// 機關在某一刻的位置：先繞 `pivot` 轉，再移 `shift`
#[derive(Clone, Copy, Debug)]
pub struct Pose {
    pub turn: Turn,
    pub pivot: V3,
    pub shift: V3,
}

impl Pose {
    pub fn apply(&self, p: V3) -> V3 {
        self.turn.apply(p - self.pivot) + self.pivot + self.shift
    }

    pub fn undo(&self, p: V3) -> V3 {
        self.turn.undo(p - self.pivot - self.shift) + self.pivot
    }
}

fn fract(x: f64) -> f64 {
    x - x.floor()
}

#[cfg(test)]
impl Mover {
    /// 測試用：先停一下，再滑到 `to`，停一下又回來
    pub fn sliding(to: V3, period: f64, hold: f64, mesh: Mesh) -> Self {
        Self::test(MoverKind::Slide, V3::ZERO, to, period, 1.0 - hold, 0.0, hold, mesh)
    }

    /// 測試用：先停一下，再繞著 y 軸轉 `amount`，停一下又回來
    pub fn turning(amount: f64, period: f64, hold: f64, mesh: Mesh) -> Self {
        Self::test(MoverKind::Gate, V3::ZERO, V3::ZERO, period, 1.0 - hold, amount, hold, mesh)
    }

    /// 測試用：繞著原點、軸是 z，從 `from` 開始轉圈
    pub fn circling(from: V3, period: f64, mesh: Mesh) -> Self {
        Self { axis: v3(0.0, 0.0, 1.0), ..Self::test(MoverKind::Wheel, from, V3::ZERO, period, 0.0, 0.0, 0.0, mesh) }
            .swept()
    }

    #[expect(clippy::too_many_arguments)]
    fn test(kind: MoverKind, from: V3, to: V3, period: f64, phase: f64, amount: f64, hold: f64, mesh: Mesh) -> Self {
        Self {
            kind,
            axis: v3(0.0, 1.0, 0.0),
            origin: V3::ZERO,
            from,
            to,
            period,
            phase,
            amount,
            hold,
            track: Vec::new(),
            along: Vec::new(),
            play: None,
            mesh,
            lo: V3::ZERO,
            hi: V3::ZERO,
        }
        .swept()
    }

    /// 測試用：第 0 個開關一碰到就花 `rise` 秒升到 `to`，停 `stay` 秒再回去
    pub fn rising(to: V3, rise: f64, stay: f64, mesh: Mesh) -> Self {
        let play = Play { cue: 0, delay: 0.0, rise, stay, back: rise, curve: Curve::Smooth, luck: 0 };
        let mut m = Self::test(MoverKind::Slide, V3::ZERO, to, 0.0, 0.0, 0.0, 0.0, mesh);
        m.play = Some(play);
        m.swept()
    }

    /// 測試用：第 0 個開關碰到、手氣又對的時候才升上去
    pub fn lucky(self, luck: u8) -> Self {
        Self { play: self.play.map(|p| Play { luck, ..p }), ..self }
    }

    fn swept(mut self) -> Self {
        self.sweep();
        self
    }
}

impl Mover {
    /// 多久動一輪（秒）；跟著開關動的是 0
    pub fn period(&self) -> f64 {
        if self.cued() { 0.0 } else { self.period.abs() }
    }

    /// 跟著開關動，不是跟著時間
    pub fn cued(&self) -> bool {
        self.play.is_some()
    }

    /// 走到 `k`（0～1）的樣子；`luck`：這一次的手氣
    fn part_way(&self, k: f64, luck: u32) -> Pose {
        let mut pose = Pose { turn: Turn::NONE, pivot: self.origin, shift: V3::ZERO };
        match self.kind {
            MoverKind::Slide => pose.shift = self.from.lerp(self.to, k),
            MoverKind::Toss => {
                let more = f64::from(luck >> (self.hold as u32) & 1);
                pose.shift = self.to * k + v3(0.0, 4.0 * self.from.y * k * (1.0 - k), 0.0);
                if self.amount > 0.0 {
                    pose.turn = Turn::about(self.axis, (self.amount + more) * k * (TAU / 2.0));
                }
            }
            _ => pose.turn = Turn::about(self.axis, self.amount * k),
        }
        pose
    }

    pub fn pose(&self, t: f64, scene: &Scene) -> Pose {
        if let Some(play) = &self.play {
            return self.part_way(play.go(t, scene), scene.lit.get(play.cue).map_or(0, Lit::luck));
        }
        let u = if self.period == 0.0 { self.phase } else { t / self.period + self.phase };
        let mut pose = Pose { turn: Turn::NONE, pivot: self.origin, shift: V3::ZERO };
        match self.kind {
            // 只能跟著開關動
            MoverKind::Toss => {}
            MoverKind::Spin => pose.turn = Turn::about(self.axis, fract(u) * TAU),
            MoverKind::Swing if self.hold > 0.0 => {
                // `hold`：撥這一下佔一輪的多少。抬得快、放得慢
                let f = fract(u) / self.hold;
                let k = if f < 0.3 { f / 0.3 } else { ((1.0 - f) / 0.55).clamp(0.0, 1.0) };
                pose.turn = Turn::about(self.axis, self.amount * k * k * (3.0 - 2.0 * k));
            }
            MoverKind::Swing => pose.turn = Turn::about(self.axis, self.amount * sincos(fract(u) * TAU).0),
            MoverKind::Slide => pose.shift = self.from.lerp(self.to, self.there(u)),
            MoverKind::Gate => pose.turn = Turn::about(self.axis, self.amount * self.there(u)),
            MoverKind::Wheel => pose.shift = Turn::about(self.axis, fract(u) * TAU).apply(self.from) - self.from,
            MoverKind::Track => {
                let all = self.along[self.along.len() - 1];
                let s = fract(u) * all;
                let i = self.along.partition_point(|&a| a <= s).clamp(1, self.along.len() - 1);
                let n = self.track.len();
                let (a, b) = (self.track[i - 1], self.track[i % n]);
                let k = (s - self.along[i - 1]) / (self.along[i] - self.along[i - 1]).max(1e-9);
                pose.shift = a.lerp(b, k) - self.origin;
                // 車頭朝前進的方向：看前後各半公尺，轉彎才不會一格一格的
                let way = self.spot(s + 0.5) - self.spot(s - 0.5);
                let l = way.flat();
                if l > 1e-9 {
                    // 模型朝 -z：轉到水平方向 way
                    let (c, s) = (-way.z / l, -way.x / l);
                    pose.turn = Turn { x: v3(c, 0.0, -s), y: v3(0.0, 1.0, 0.0), z: v3(s, 0.0, c) };
                }
            }
        }
        pose
    }

    /// 一個來回：過去、停、回來、停。現在離起點幾成（0～1）
    fn there(&self, u: f64) -> f64 {
        let f = fract(u);
        let go = 0.5 - self.hold;
        let k = if f < go {
            f / go
        } else if f < 0.5 {
            1.0
        } else if f < 0.5 + go {
            1.0 - (f - 0.5) / go
        } else {
            0.0
        };
        k * k * (3.0 - 2.0 * k)
    }

    fn spot(&self, s: f64) -> V3 {
        let all = self.along[self.along.len() - 1];
        let s = fract(s / all) * all;
        let i = self.along.partition_point(|&a| a <= s).clamp(1, self.along.len() - 1);
        let (a, b) = (self.track[i - 1], self.track[i % self.track.len()]);
        a.lerp(b, (s - self.along[i - 1]) / (self.along[i] - self.along[i - 1]).max(1e-9))
    }

    /// 掃過的範圍：取一個週期裡的很多個時刻
    fn sweep(&mut self) {
        let huge = v3(f64::MAX, f64::MAX, f64::MAX);
        let (mut lo, mut hi) = (huge, -huge);
        let span = if self.period == 0.0 { 1.0 } else { self.period.abs() };
        let steps = 96;
        let idle = Scene::default();
        for i in 0..steps {
            let pose = match self.play {
                Some(_) => self.part_way(f64::from(i / 4) / f64::from(steps / 4 - 1), (i % 4) as u32),
                None => self.pose(span * f64::from(i) / f64::from(steps), &idle),
            };
            for t in &self.mesh.tris {
                for p in [t.a, t.b, t.c] {
                    let q = pose.apply(p);
                    lo = lo.min(q);
                    hi = hi.max(q);
                }
            }
        }
        let room = v3(RADIUS * 2.0, RADIUS * 2.0, RADIUS * 2.0);
        self.lo = lo - room;
        self.hi = hi + room;
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ZoneKind {
    /// 在裡面就一直被推（加速帶、風）
    Push,
    /// 進去就沿著路線走，走完從出口飛出去（水管、大砲、升降機）
    Carry,
    /// 進去就算出界；`limit` 大於 0 的是被水淹掉
    Kill,
    /// 輸送帶：慢慢被帶到這個速度
    Belt,
    /// 重力場：多一份固定的力（往上就是低重力）。停好的球不會被弄醒
    Field,
    /// 引力井：往中心拉，越靠近越強，到範圍的邊上剛好沒有。`limit` 是中心的力。停好的球不會被弄醒
    Well,
    /// 開著的那一下，在裡面的球都用出口的速度射出去（煙火）
    Launch,
    /// 水裡：`push` 是浮力，越快阻力越大（`limit` 是每秒減掉幾成）。停好的球不會被弄醒
    Wade,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Shape {
    Box,
    Cylinder,
    Ball,
}

/// 一塊範圍
#[derive(Clone, Copy, Debug)]
pub struct Area {
    shape: Shape,
    centre: V3,
    half: V3,
    turn: (f64, f64),
}

impl Area {
    pub fn holds(&self, p: V3) -> bool {
        let d = p - self.centre;
        match self.shape {
            Shape::Ball => d.len2() < self.half.x * self.half.x,
            Shape::Cylinder => d.y.abs() < self.half.y && d.x * d.x + d.z * d.z < self.half.x * self.half.x,
            Shape::Box => {
                let (s, c) = self.turn;
                let (x, z) = (d.x * c - d.z * s, d.x * s + d.z * c);
                x.abs() < self.half.x && d.y.abs() < self.half.y && z.abs() < self.half.z
            }
        }
    }
}

/// 球碰到就會有反應的開關：骨牌、荷葉、廟門…
#[derive(Clone, Debug)]
pub struct Cue {
    /// 球進到這裡就觸發
    pub area: Area,
    /// 有球在這裡就一直算剛碰到（荷葉：球還在上面就不會沉下去），和哪幾種手氣才這樣（0 是都算）
    keep: Option<(Area, u8)>,
    /// 至少、最多多快才算
    speed: (f64, f64),
    /// 從最後一次有球算起：過這麼多秒全部歸位了，才能再觸發；在這麼多秒以內還能續。每種手氣要動的東西不一樣，各算各的
    again: [f64; LUCKS],
    soon: [f64; LUCKS],
    /// 另一個開關碰過以後，這麼多秒裡面不理這一個（大煙火的引線還在燒，就不點小的）
    hush: Option<(usize, f64)>,
}

/// 有幾種手氣
const LUCKS: usize = 4;

/// `luck`（每一位元一種，0 是都算）包不包含第 `k` 種
fn suits(luck: u8, k: u32) -> bool {
    luck == 0 || u32::from(luck) >> k & 1 == 1
}

impl Cue {
    /// 停在這裡的球會讓它一直開著
    pub fn kept(&self, p: V3) -> bool {
        self.keep.is_some_and(|(a, _)| a.holds(p))
    }
}

/// 一個開關現在的樣子
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Lit {
    /// 這一次是第幾步開始的
    pub from: u32,
    /// 最後一次有球是第幾步
    pub last: u32,
    /// 觸發過幾次；0 是還沒有
    pub count: u32,
}

impl Lit {
    /// 這一次的手氣（0～3）：看是第幾步碰到的，誰都算不準、大家看到的都一樣
    pub fn luck(&self) -> u32 {
        self.from.wrapping_mul(2_654_435_761) >> 30
    }
}

/// 這一洞被球改變了什麼：開關、割過的稻子。跟球一起存、一起倒帶
#[derive(Clone, Debug, PartialEq)]
pub struct Scene {
    pub lit: Vec<Lit>,
    /// 割過的格子，一格一個位元
    pub mown: Vec<u32>,
    /// 這一步以後才碰到的開關看不到手氣，一律當作沒中：電腦玩家想的時候用，不然它每次都擲得到聖筊
    pub blind: u32,
    /// 只是給人看的（`parade`）：碰過就不會回去的東西也會回去
    parade: bool,
}

impl Default for Scene {
    fn default() -> Self {
        Self { lit: Vec::new(), mown: Vec::new(), blind: u32::MAX, parade: false }
    }
}

impl Scene {
    pub fn new(hole: &Hole) -> Self {
        let mown = hole.crop.as_ref().map_or(0, |c| (c.cols * c.rows).div_ceil(32));
        Self { lit: vec![Lit::default(); hole.cues.len()], mown: vec![0; mown], ..Self::default() }
    }

    /// 沒有人在打的洞：每個開關輪流自己動，遠遠看才有東西看
    pub fn parade(hole: &Hole, tick: u32) -> Self {
        const ROUND: u32 = 18 * 240;
        let mut scene = Self { parade: true, ..Self::new(hole) };
        let gap = ROUND / hole.cues.len().max(1) as u32;
        for (i, lit) in scene.lit.iter_mut().enumerate() {
            let wait = i as u32 * gap;
            if tick >= wait {
                let from = tick - (tick - wait) % ROUND;
                *lit = Lit { from, last: from, count: 1 + (tick - wait) / ROUND };
            }
        }
        scene
    }

    /// 第 `cue` 個開關碰過了、手氣也對
    fn lucky(&self, cue: usize, luck: u8) -> Option<&Lit> {
        let lit = self.lit.get(cue).filter(|l| l.count > 0)?;
        (luck == 0 || (lit.from < self.blind && suits(luck, lit.luck()))).then_some(lit)
    }

    /// 進行一步之後：有沒有球碰到哪個開關。`balls` 是還在滾的球（座位、在哪、多快），回傳剛觸發的（第幾個、誰）
    pub fn touch(&mut self, hole: &Hole, tick: u32, balls: &[(u8, V3, f64)]) -> Vec<(usize, u8)> {
        let mut hits = Vec::new();
        for (i, cue) in hole.cues.iter().enumerate() {
            let hushed = cue.hush.is_some_and(|(j, secs)| {
                self.lit.get(j).is_some_and(|l| l.count > 0 && f64::from(tick - l.from.min(tick)) * DT < secs)
            });
            let lit = &mut self.lit[i];
            let (since, k) = (f64::from(tick - lit.last.min(tick)) * DT, lit.luck());
            if lit.count > 0 && since < cue.again[k as usize] {
                let kept = |b: &(u8, V3, f64)| cue.keep.is_some_and(|(a, luck)| suits(luck, k) && a.holds(b.1));
                if since < cue.soon[k as usize] && balls.iter().any(kept) {
                    lit.last = tick;
                }
                continue;
            }
            if hushed {
                continue;
            }
            let (least, most) = cue.speed;
            if let Some(b) = balls.iter().find(|b| b.2 >= least && b.2 < most && cue.area.holds(b.1)) {
                *lit = Lit { from: tick, last: tick, count: lit.count + 1 };
                hits.push((i, b.0));
            }
        }
        hits
    }
}

/// 什麼時候開著
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum When {
    /// 碰到開關以後
    With,
    /// 時間到了，或是碰到開關以後
    Also,
    /// 時間還沒到，也沒有人碰開關
    Unless,
}

/// 區域跟著哪個開關
#[derive(Clone, Copy, Debug)]
struct Tie {
    cue: usize,
    when: When,
    /// 從碰到以後第幾秒，到最後一次有球以後第幾秒
    from: f64,
    to: f64,
    luck: u8,
}

/// 稻田：球滾過去就割出一條路，割的時候會慢下來，之後就好走了
#[derive(Clone, Debug)]
pub struct Crop {
    corner: V3,
    turn: (f64, f64),
    pub cols: usize,
    pub rows: usize,
    pub cell: f64,
    /// 割一格少掉多少（速度平方的一半）
    pub cost: f64,
}

/// 球割得到多遠
const SCYTHE: f64 = 0.27;

impl Crop {
    /// 球在 `p`：把旁邊還站著的割掉，回傳割了幾格
    pub fn mow(&self, p: V3, mown: &mut [u32]) -> u32 {
        let d = p - self.corner;
        let (s, c) = self.turn;
        let (x, z) = ((d.x * c - d.z * s) / self.cell, -(d.x * s + d.z * c) / self.cell);
        let r = SCYTHE / self.cell;
        let mut cut = 0;
        for row in (z - r).floor() as i64..=(z + r).floor() as i64 {
            for col in (x - r).floor() as i64..=(x + r).floor() as i64 {
                if row < 0 || col < 0 || row >= self.rows as i64 || col >= self.cols as i64 {
                    continue;
                }
                let (a, b) = (col as f64 + 0.5 - x, row as f64 + 0.5 - z);
                if a * a + b * b > r * r {
                    continue;
                }
                let i = row as usize * self.cols + col as usize;
                if mown[i / 32] >> (i % 32) & 1 == 0 {
                    mown[i / 32] |= 1 << (i % 32);
                    cut += 1;
                }
            }
        }
        cut
    }
}

#[derive(Clone, Debug)]
pub struct Zone {
    pub kind: ZoneKind,
    area: Area,
    tie: Option<Tie>,
    pub push: V3,
    pub limit: f64,
    period: f64,
    duty: f64,
    phase: f64,
    pub speed: f64,
    pub wait: f64,
    pub exit: V3,
    pub path: Vec<V3>,
    along: Vec<f64>,
}

#[cfg(test)]
impl Zone {
    /// 測試用：以 `centre` 為中心、半徑 `r` 的一團重力
    pub fn gravity(kind: ZoneKind, centre: V3, r: f64, push: V3, limit: f64) -> Self {
        Self {
            kind,
            area: Area::ball(centre, r),
            tie: None,
            push,
            limit,
            period: 0.0,
            duty: 1.0,
            phase: 0.0,
            speed: 0.0,
            wait: 0.0,
            exit: V3::ZERO,
            path: Vec::new(),
            along: Vec::new(),
        }
    }

    /// 測試用：每 `period` 秒只開前面 `duty` 成
    pub fn every(self, period: f64, duty: f64) -> Self {
        Self { period, duty, ..self }
    }

    /// 測試用：碰到第 0 個開關以後第 `from`～`to` 秒，把球用 `exit` 的速度射出去
    pub fn launch(centre: V3, r: f64, exit: V3, from: f64, to: f64) -> Self {
        let tie = Tie { cue: 0, when: When::With, from, to, luck: 0 };
        Self { exit, tie: Some(tie), ..Self::gravity(ZoneKind::Launch, centre, r, V3::ZERO, 0.0) }
    }

    /// 測試用：平常照時間開，碰到第 0 個開關以後 `to` 秒也開（`with`）；反過來就是兩個都沒有的時候才開
    pub fn also(self, to: f64, with: bool) -> Self {
        let when = if with { When::Also } else { When::Unless };
        Self { tie: Some(Tie { cue: 0, when, from: 0.0, to, luck: 0 }), ..self }
    }
}

#[cfg(test)]
impl Area {
    pub fn ball(centre: V3, r: f64) -> Self {
        Self { shape: Shape::Ball, centre, half: v3(r, r, r), turn: (0.0, 1.0) }
    }
}

#[cfg(test)]
impl Cue {
    /// 測試用：滾進 `area` 就觸發；`keep`：待在裡面就一直開著
    pub fn test(area: Area, keep: bool, soon: f64, again: f64) -> Self {
        let keep = keep.then_some((area, 0));
        Self { area, keep, speed: (0.2, 99.0), again: [again; LUCKS], soon: [soon; LUCKS], hush: None }
    }

    /// 測試用：這幾種手氣才續
    pub fn only(self, luck: u8) -> Self {
        Self { keep: self.keep.map(|(a, _)| (a, luck)), ..self }
    }

    /// 測試用：第 0 個開關碰過以後 `secs` 秒內不算
    pub fn hushed(self, secs: f64) -> Self {
        Self { hush: Some((0, secs)), ..self }
    }

    /// 測試用：這幾種手氣過 `again` 秒就能再觸發
    pub fn after(&mut self, luck: u8, again: f64) {
        for k in (0..LUCKS).filter(|&k| suits(luck, k as u32)) {
            self.again[k] = again;
        }
    }
}

#[cfg(test)]
impl Crop {
    /// 測試用：一塊以原點為中心、每邊 `half` 公尺的稻田
    pub fn test(half: f64, cost: f64) -> Self {
        let n = (half * 2.0 / 0.35) as usize;
        Self { corner: v3(-half, 0.0, half), turn: (0.0, 1.0), cols: n, rows: n, cell: 0.35, cost }
    }
}

impl Zone {
    pub fn holds(&self, p: V3) -> bool {
        self.area.holds(p)
    }

    /// 現在有沒有開著（一陣一陣的風、碰到開關才有的爆炸）
    pub fn on(&self, t: f64, scene: &Scene) -> bool {
        let beat = self.period == 0.0 || fract(t / self.period + self.phase) < self.duty;
        let Some(tie) = &self.tie else { return beat };
        let lit = scene
            .lucky(tie.cue, tie.luck)
            .is_some_and(|l| t >= f64::from(l.from) * DT + tie.from && t < f64::from(l.last) * DT + tie.to);
        match tie.when {
            When::With => beat && lit,
            When::Also => beat || lit,
            When::Unless => !(beat || lit),
        }
    }

    /// 會讓停好的球動起來：一直都在的重力停得住就是停得住，忽強忽弱的不算
    pub fn stirs(&self) -> bool {
        !matches!(self.kind, ZoneKind::Field | ZoneKind::Well | ZoneKind::Wade) || self.fickle()
    }

    /// 忽強忽弱的重力：被它壓在天花板上不動的球不算停好，重力一變就會掉下來
    pub fn fickle(&self) -> bool {
        matches!(self.kind, ZoneKind::Field | ZoneKind::Well | ZoneKind::Wade)
            && (self.period != 0.0 || self.tie.is_some())
    }

    /// 有時候淹水的地方：停在這裡不算數，被沖走要回到更之前停的位置
    pub fn floods(&self) -> bool {
        self.kind == ZoneKind::Kill && (self.period != 0.0 || self.tie.is_some())
    }

    /// 引力井在 `p` 拉多大力、往哪裡
    pub fn pull(&self, p: V3) -> V3 {
        let to = self.area.centre - p;
        let far = to.len();
        let near = 1.0 - far / self.area.half.x;
        if far < 1e-6 || near <= 0.0 {
            return V3::ZERO;
        }
        to * (self.limit * near * near / far)
    }

    /// 進去 `t` 秒後在路線的哪裡；走完了是 None
    pub fn ride(&self, t: f64) -> Option<V3> {
        let s = (t - self.wait).max(0.0) * self.speed;
        let all = *self.along.last()?;
        if s >= all {
            return None;
        }
        let i = self.along.partition_point(|&a| a <= s).clamp(1, self.along.len() - 1);
        let k = (s - self.along[i - 1]) / (self.along[i] - self.along[i - 1]).max(1e-9);
        Some(self.path[i - 1].lerp(self.path[i], k))
    }
}

pub struct Hole {
    pub name: String,
    pub par: u8,
    pub tee: V3,
    pub yaw: f64,
    pub cup: V3,
    pub cup_r: f64,
    /// 從發球點到洞口的建議路線：開場的鏡頭、電腦玩家、一開始面向哪裡都看這個
    pub guide: Vec<V3>,
    pub lo: V3,
    pub hi: V3,
    pub mesh: Mesh,
    pub movers: Vec<Mover>,
    pub zones: Vec<Zone>,
    pub cues: Vec<Cue>,
    pub crop: Option<Crop>,
}

/// 照建議路線接下來要怎麼走（`Hole::ahead`）
#[derive(Clone, Copy, Debug)]
pub struct Way {
    /// 到洞口還有多遠；離路線越遠越吃虧
    pub left: f64,
    /// 接下來該往哪個點走
    pub next: V3,
    /// 跟整條路線都隔著牆（在茶杯底下、果嶺外面）：`left` 多加了一整條路線的長度，比從頭開始還糟
    pub astray: bool,
}

impl Hole {
    /// 碰到會起風的開關：第幾個、在哪裡。沒有風過不去的地方，要先去碰它
    pub fn winds(&self) -> impl Iterator<Item = (usize, V3)> {
        let blows = |i: usize| {
            self.zones
                .iter()
                .any(|z| z.kind == ZoneKind::Push && z.tie.as_ref().is_some_and(|t| t.cue == i && t.when == When::With))
        };
        self.cues.iter().enumerate().filter(move |(i, _)| blows(*i)).map(|(i, c)| (i, c.area.centre))
    }

    /// 這裡有時候會淹水
    pub fn floods(&self, p: V3) -> bool {
        self.zones.iter().any(|z| z.floods() && z.holds(p))
    }

    /// 站在 `p` 的話，照建議路線接下來要怎麼走
    pub fn ahead(&self, p: V3) -> Way {
        let mut rest = 0.0;
        // 每一段：多靠近、剩多遠、路線上最近的點、接下來的點
        let mut spots: Vec<(f64, f64, V3, V3)> = Vec::with_capacity(self.guide.len());
        for i in (1..self.guide.len()).rev() {
            let (a, b) = (self.guide[i - 1], self.guide[i]);
            let way = b - a;
            let l2 = way.len2().max(1e-9);
            let k = ((p - a).dot(way) / l2).clamp(0.0, 1.0);
            let q = a.lerp(b, k);
            let mut off = p - q;
            // 高度差很嚴重：在橋上不算在橋下，螺旋的上一圈也不算到了下一圈
            let floors = (off.y.abs() - 0.5).max(0.0) * 30.0;
            off.y *= 2.5;
            let left = rest + (b - q).len();
            // 快到這一段的終點就看下一段
            let next = if (b - q).len() > 1.2 || i + 1 >= self.guide.len() { b } else { self.guide[i + 1] };
            // 算在最靠近的那一段；差不多近的時候才挑後面的
            spots.push((off.len() * 4.0 + floors + left * 0.2, left + off.len() * 1.6 + floors, q, next));
            rest += way.len();
        }
        spots.sort_by(|a, b| a.0.total_cmp(&b.0));
        // 中間隔著牆的不算靠近：果嶺常常就在球道隔壁
        let up = v3(0.0, 0.14, 0.0);
        // 很近的話不用看牆，除非路線在上面（在坡道底下）
        let beside = |q: V3| (p - q).len() < 0.5 && q.y - p.y < 0.12;
        let open = |q: V3| beside(q) || self.mesh.ray(p + up, q + up).is_none();
        match (spots.iter().take(5).find(|s| open(s.2)), spots.first()) {
            (Some(s), _) => Way { left: s.1, next: s.3, astray: false },
            (None, Some(s)) => Way { left: rest + s.1, next: s.3, astray: true },
            (None, None) => Way { left: 0.0, next: self.cup, astray: false },
        }
    }
}

pub struct Course {
    pub holes: Vec<Hole>,
}

struct Reader<'a> {
    data: &'a [u8],
    at: usize,
    /// "GLF2"：有開關的格式
    cues: bool,
}

impl Reader<'_> {
    fn take(&mut self, n: usize) -> Option<&[u8]> {
        let out = self.data.get(self.at..self.at.checked_add(n)?)?;
        self.at += n;
        Some(out)
    }

    fn u8(&mut self) -> Option<u8> {
        Some(self.take(1)?[0])
    }

    fn u16(&mut self) -> Option<u16> {
        Some(u16::from_le_bytes(self.take(2)?.try_into().ok()?))
    }

    fn u32(&mut self) -> Option<u32> {
        Some(u32::from_le_bytes(self.take(4)?.try_into().ok()?))
    }

    fn f(&mut self) -> Option<f64> {
        Some(f64::from(f32::from_le_bytes(self.take(4)?.try_into().ok()?)))
    }

    fn v(&mut self) -> Option<V3> {
        Some(v3(self.f()?, self.f()?, self.f()?))
    }

    fn text(&mut self) -> Option<String> {
        let n = self.u8()? as usize;
        String::from_utf8(self.take(n)?.to_vec()).ok()
    }

    fn path(&mut self) -> Option<Vec<V3>> {
        let n = self.u16()?;
        (0..n).map(|_| self.v()).collect()
    }

    fn mesh(&mut self) -> Option<Mesh> {
        let nv = self.u32()?;
        let points: Vec<V3> = (0..nv).map(|_| self.v()).collect::<Option<_>>()?;
        let nt = self.u32()?;
        let faces: Vec<[u32; 3]> =
            (0..nt).map(|_| Some([self.u32()?, self.u32()?, self.u32()?])).collect::<Option<_>>()?;
        if faces.iter().flatten().any(|&i| i >= nv) {
            return None;
        }
        let mats = self.take(nt as usize)?.to_vec();
        Some(Mesh::new(&points, &faces, &mats))
    }

    fn mover(&mut self) -> Option<Mover> {
        let kind = match self.u8()? {
            0 => MoverKind::Spin,
            1 => MoverKind::Swing,
            2 => MoverKind::Slide,
            3 => MoverKind::Track,
            4 => MoverKind::Gate,
            5 => MoverKind::Wheel,
            6 => MoverKind::Toss,
            _ => return None,
        };
        let (axis, origin, from, to) = (self.v()?.unit(), self.v()?, self.v()?, self.v()?);
        let (period, phase, amount, hold) =
            (self.f()?, self.f()?, self.f()?, self.f()?.clamp(0.0, if kind == MoverKind::Toss { 31.0 } else { 0.45 }));
        let track = self.path()?;
        let mesh = self.mesh()?;
        if kind == MoverKind::Track && track.len() < 3 {
            return None;
        }
        let along = lengths(&track, true);
        let play = match self.tied()? {
            None => None,
            Some(cue) => Some(Play {
                cue,
                delay: self.f()?.max(0.0),
                rise: self.f()?.max(0.0),
                stay: self.f()?.max(0.0),
                back: self.f()?.max(0.0),
                curve: match self.u8()? {
                    0 => Curve::Smooth,
                    1 => Curve::Fall,
                    2 => Curve::Even,
                    _ => return None,
                },
                luck: self.u8()?,
            }),
        };
        // 繞圈的不能跟著開關動，拋起來的只能跟著開關動
        if play.is_some() && matches!(kind, MoverKind::Track | MoverKind::Wheel)
            || play.is_none() && kind == MoverKind::Toss
        {
            return None;
        }
        let mut m = Mover {
            kind,
            axis,
            origin,
            from,
            to,
            period,
            phase,
            amount,
            hold,
            track,
            along,
            play,
            mesh,
            lo: V3::ZERO,
            hi: V3::ZERO,
        };
        m.sweep();
        Some(m)
    }

    /// 跟著第幾個開關；舊的格式沒有
    fn tied(&mut self) -> Option<Option<usize>> {
        Some(if self.cues { usize::from(self.u8()?).checked_sub(1) } else { None })
    }

    fn area(&mut self) -> Option<Area> {
        let shape = match self.u8()? {
            0 => Shape::Box,
            1 => Shape::Cylinder,
            2 => Shape::Ball,
            _ => return None,
        };
        Some(Area { shape, centre: self.v()?, half: self.v()?, turn: sincos(self.f()?) })
    }

    fn cue(&mut self) -> Option<Cue> {
        let area = self.area()?;
        let (least, most, again) = (self.f()?, self.f()?, self.f()?);
        let keep = if self.u8()? == 1 { Some((self.area()?, self.u8()?)) } else { None };
        let hush = match self.u8()? {
            0 => None,
            j => Some((usize::from(j) - 1, self.f()?)),
        };
        // 停著的球不能觸發：大家都停好的時候 `Sim` 會直接跳過去，不會一步一步看
        Some(Cue { area, keep, speed: (least.max(0.1), most), again: [again; LUCKS], soon: [f64::MAX; LUCKS], hush })
    }

    fn crop(&mut self) -> Option<Crop> {
        let (corner, turn) = (self.v()?, sincos(self.f()?));
        let (cols, rows) = (usize::from(self.u16()?), usize::from(self.u16()?));
        let (cell, cost) = (self.f()?, self.f()?);
        (cell > 0.0 && cols * rows > 0).then_some(Crop { corner, turn, cols, rows, cell, cost })
    }

    fn zone(&mut self) -> Option<Zone> {
        let kind = match self.u8()? {
            0 => ZoneKind::Push,
            1 => ZoneKind::Carry,
            2 => ZoneKind::Kill,
            3 => ZoneKind::Belt,
            4 => ZoneKind::Field,
            5 => ZoneKind::Well,
            6 => ZoneKind::Launch,
            7 => ZoneKind::Wade,
            _ => return None,
        };
        let area = self.area()?;
        let push = self.v()?;
        let (limit, period, duty, phase) = (self.f()?, self.f()?, self.f()?, self.f()?);
        let (speed, wait, exit) = (self.f()?, self.f()?, self.v()?);
        let path = self.path()?;
        if kind == ZoneKind::Carry && (path.len() < 2 || speed <= 0.0) {
            return None;
        }
        let along = lengths(&path, false);
        let tie = match self.tied()? {
            None => None,
            Some(cue) => Some(Tie {
                cue,
                when: match self.u8()? {
                    0 => When::With,
                    1 => When::Also,
                    2 => When::Unless,
                    _ => return None,
                },
                from: self.f()?,
                to: self.f()?,
                luck: self.u8()?,
            }),
        };
        Some(Zone { kind, area, tie, push, limit, period, duty, phase, speed, wait, exit, path, along })
    }

    fn hole(&mut self) -> Option<Hole> {
        let _size = self.u32()?;
        let name = self.text()?;
        let par = self.u8()?;
        let (tee, yaw, cup, cup_r) = (self.v()?, self.f()?, self.v()?, self.f()?);
        let guide = self.path()?;
        let (lo, hi) = (self.v()?, self.v()?);
        let mesh = self.mesh()?;
        let movers: Vec<Mover> = (0..self.u8()?).map(|_| self.mover()).collect::<Option<_>>()?;
        let zones: Vec<Zone> = (0..self.u8()?).map(|_| self.zone()).collect::<Option<_>>()?;
        let (mut cues, mut crop) = (Vec::new(), None);
        if self.cues {
            cues = (0..self.u8()?).map(|_| self.cue()).collect::<Option<_>>()?;
            crop = if self.u8()? == 1 { Some(self.crop()?) } else { None };
        }
        // 跟著同一個開關的東西全部歸位了才能再觸發；有一個開始回去了就不能再續。不然會突然跳到別的地方
        let plays = movers.iter().filter_map(|m| m.play.map(|p| (p.cue, p.luck, p.span())));
        let ties = zones.iter().filter_map(|z| z.tie.map(|t| (t.cue, t.luck, (t.to, t.to))));
        for (cue, luck, (soon, done)) in plays.chain(ties) {
            let c: &mut Cue = cues.get_mut(cue)?;
            for k in (0..LUCKS).filter(|&k| suits(luck, k as u32)) {
                (c.soon[k], c.again[k]) = (c.soon[k].min(soon), c.again[k].max(done));
            }
        }
        if guide.len() < 2 {
            return None;
        }
        Some(Hole { name, par, tee, yaw, cup, cup_r, guide, lo, hi, mesh, movers, zones, cues, crop })
    }
}

fn lengths(path: &[V3], closed: bool) -> Vec<f64> {
    let mut out = vec![0.0];
    let mut sum = 0.0;
    let n = path.len();
    for i in 1..n + usize::from(closed && n > 0) {
        sum += (path[i % n] - path[i - 1]).len();
        out.push(sum);
    }
    out
}

impl Course {
    pub fn parse(data: &[u8]) -> Option<Self> {
        let mut r = Reader { data, at: 4, cues: data.get(..4)? == b"GLF2" };
        if !r.cues && data.get(..4)? != b"GLF1" {
            return None;
        }
        let holes = (0..r.u8()?).map(|_| r.hole()).collect::<Option<Vec<_>>>()?;
        (r.at == data.len() && !holes.is_empty()).then_some(Self { holes })
    }
}
