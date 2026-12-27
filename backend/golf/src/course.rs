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

use crate::math::{TAU, Turn, V3, sincos, v3};
use crate::mesh::Mesh;
use crate::sim::RADIUS;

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
}

/// 會動的東西。位置只看時間，所以每個人看到的都一樣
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
            mesh,
            lo: V3::ZERO,
            hi: V3::ZERO,
        }
        .swept()
    }

    fn swept(mut self) -> Self {
        self.sweep();
        self
    }
}

impl Mover {
    /// 多久動一輪（秒）
    pub fn period(&self) -> f64 {
        self.period.abs()
    }

    pub fn pose(&self, t: f64) -> Pose {
        let u = if self.period == 0.0 { self.phase } else { t / self.period + self.phase };
        let mut pose = Pose { turn: Turn::NONE, pivot: self.origin, shift: V3::ZERO };
        match self.kind {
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
        for i in 0..steps {
            let pose = self.pose(span * f64::from(i) / f64::from(steps));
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
    /// 進去就算出界
    Kill,
    /// 輸送帶：慢慢被帶到這個速度
    Belt,
    /// 重力場：多一份固定的力（往上就是低重力）。停好的球不會被弄醒
    Field,
    /// 引力井：往中心拉，越靠近越強，到範圍的邊上剛好沒有。`limit` 是中心的力。停好的球不會被弄醒
    Well,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Shape {
    Box,
    Cylinder,
    Ball,
}

#[derive(Clone, Debug)]
pub struct Zone {
    pub kind: ZoneKind,
    shape: Shape,
    centre: V3,
    half: V3,
    turn: (f64, f64),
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
            shape: Shape::Ball,
            centre,
            half: v3(r, r, r),
            turn: (0.0, 1.0),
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
}

impl Zone {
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

    /// 現在有沒有開著（一陣一陣的風）
    pub fn on(&self, t: f64) -> bool {
        self.period == 0.0 || fract(t / self.period + self.phase) < self.duty
    }

    /// 會讓停好的球動起來：一直都在的重力停得住就是停得住，忽強忽弱的不算
    pub fn stirs(&self) -> bool {
        !matches!(self.kind, ZoneKind::Field | ZoneKind::Well) || self.fickle()
    }

    /// 忽強忽弱的重力：被它壓在天花板上不動的球不算停好，重力一變就會掉下來
    pub fn fickle(&self) -> bool {
        matches!(self.kind, ZoneKind::Field | ZoneKind::Well) && self.period != 0.0
    }

    /// 引力井在 `p` 拉多大力、往哪裡
    pub fn pull(&self, p: V3) -> V3 {
        let to = self.centre - p;
        let far = to.len();
        let near = 1.0 - far / self.half.x;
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
            _ => return None,
        };
        let (axis, origin, from, to) = (self.v()?.unit(), self.v()?, self.v()?, self.v()?);
        let (period, phase, amount, hold) = (self.f()?, self.f()?, self.f()?, self.f()?.clamp(0.0, 0.45));
        let track = self.path()?;
        let mesh = self.mesh()?;
        if kind == MoverKind::Track && track.len() < 3 {
            return None;
        }
        let along = lengths(&track, true);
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
            mesh,
            lo: V3::ZERO,
            hi: V3::ZERO,
        };
        m.sweep();
        Some(m)
    }

    fn zone(&mut self) -> Option<Zone> {
        let kind = match self.u8()? {
            0 => ZoneKind::Push,
            1 => ZoneKind::Carry,
            2 => ZoneKind::Kill,
            3 => ZoneKind::Belt,
            4 => ZoneKind::Field,
            5 => ZoneKind::Well,
            _ => return None,
        };
        let shape = match self.u8()? {
            0 => Shape::Box,
            1 => Shape::Cylinder,
            2 => Shape::Ball,
            _ => return None,
        };
        let (centre, half) = (self.v()?, self.v()?);
        let turn = sincos(self.f()?);
        let push = self.v()?;
        let (limit, period, duty, phase) = (self.f()?, self.f()?, self.f()?, self.f()?);
        let (speed, wait, exit) = (self.f()?, self.f()?, self.v()?);
        let path = self.path()?;
        if kind == ZoneKind::Carry && (path.len() < 2 || speed <= 0.0) {
            return None;
        }
        let along = lengths(&path, false);
        Some(Zone { kind, shape, centre, half, turn, push, limit, period, duty, phase, speed, wait, exit, path, along })
    }

    fn hole(&mut self) -> Option<Hole> {
        let _size = self.u32()?;
        let name = self.text()?;
        let par = self.u8()?;
        let (tee, yaw, cup, cup_r) = (self.v()?, self.f()?, self.v()?, self.f()?);
        let guide = self.path()?;
        let (lo, hi) = (self.v()?, self.v()?);
        let mesh = self.mesh()?;
        let movers = (0..self.u8()?).map(|_| self.mover()).collect::<Option<_>>()?;
        let zones = (0..self.u8()?).map(|_| self.zone()).collect::<Option<_>>()?;
        if guide.len() < 2 {
            return None;
        }
        Some(Hole { name, par, tee, yaw, cup, cup_r, guide, lo, hi, mesh, movers, zones })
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
        let mut r = Reader { data, at: 0 };
        if r.take(4)? != b"GLF1" {
            return None;
        }
        let holes = (0..r.u8()?).map(|_| r.hole()).collect::<Option<Vec<_>>>()?;
        (r.at == data.len() && !holes.is_empty()).then_some(Self { holes })
    }
}
