//! 給瀏覽器呼叫的函式（`frontend/src/games/minigolf/physics.ts`）。只有數字和記憶體位址，不用 wasm-bindgen。
//!
//! 同時只有一個洞、一個「已定案」的狀態（`base`，伺服器送來的）和一個「現在」的狀態（`live`）。

use std::cell::RefCell;
use std::sync::Arc;

use crate::course::{Course, Hole, Lit, Scene};
use crate::math::v3;
use crate::sim::{Ball, PACKED, Shot, Sim};

/// 一個事件攤成幾個數字：第幾步、什麼事、誰、另一個、多大力、x、y、z
const EVENT: usize = 8;
const SEATS: usize = 8;
/// 一個開關攤成幾個數字：從第幾步、到第幾步、第幾次
const LIT: usize = 3;

struct World {
    /// 地圖檔，和裡面的每一洞
    file: Vec<u8>,
    holes: Vec<Arc<Hole>>,
    /// 正在打第幾洞
    at: usize,
    base: Option<Sim>,
    live: Option<Sim>,
    /// 沒有在打的洞的開關（第幾洞、第幾步）：畫面會連著問同一洞的每個機關
    parade: (usize, u32, Scene),
    /// 跟 JavaScript 交換數字的地方
    desk: Vec<f64>,
}

thread_local! {
    static WORLD: RefCell<World> =
        RefCell::new(World {
            file: Vec::new(),
            holes: Vec::new(),
            at: 0,
            base: None,
            live: None,
            parade: (usize::MAX, 0, Scene::default()),
            desk: Vec::new(),
        });
}

fn with<T>(f: impl FnOnce(&mut World) -> T) -> T {
    WORLD.with(|w| f(&mut w.borrow_mut()))
}

/// 準備 `size` 個位元組放地圖檔，回傳寫到哪裡
#[unsafe(no_mangle)]
pub extern "C" fn file(size: usize) -> *mut u8 {
    with(|w| {
        w.file = vec![0; size];
        w.file.as_mut_ptr()
    })
}

/// 跟 JavaScript 交換數字的地方（f64），至少 `size` 個
#[unsafe(no_mangle)]
pub extern "C" fn desk(size: usize) -> *mut f64 {
    with(|w| {
        if w.desk.len() < size {
            w.desk.resize(size, 0.0);
        }
        w.desk.as_mut_ptr()
    })
}

/// 地圖檔寫好了：讀出每一洞，回傳幾洞（看不懂是 0）
#[unsafe(no_mangle)]
pub extern "C" fn ready() -> usize {
    with(|w| {
        w.holes = Course::parse(&w.file).map_or_else(Vec::new, |c| c.holes.into_iter().map(Arc::new).collect());
        (w.base, w.live) = (None, None);
        w.holes.len()
    })
}

/// 物理加上這張地圖的指紋，跟伺服器的不一樣就要重新整理
#[unsafe(no_mangle)]
pub extern "C" fn version() -> u32 {
    with(|w| crate::stamp(&w.file))
}

/// 開始打第 `index` 洞。成功回傳 1
#[unsafe(no_mangle)]
pub extern "C" fn open(index: usize, seats: usize, collide: u32) -> u32 {
    with(|w| {
        let Some(hole) = w.holes.get(index) else { return 0 };
        let sim = Sim::new(Arc::clone(hole), seats.min(SEATS), collide != 0);
        w.live = Some(sim.clone());
        w.base = Some(sim);
        w.at = index;
        1
    })
}

/// 不打了，回大廳
#[unsafe(no_mangle)]
pub extern "C" fn close() {
    with(|w| (w.base, w.live) = (None, None));
}

/// 桌上有伺服器在第 `tick` 步的狀態，當成新的起點：每一顆球、每一個開關、割過的稻子。還沒發生的桿之後用 `shot` 補
#[unsafe(no_mangle)]
pub extern "C" fn load(tick: u32) {
    with(|w| {
        let World { base: Some(base), desk, .. } = w else { return };
        for (i, b) in base.balls.iter_mut().enumerate() {
            if let Some(n) = desk.get(i * PACKED..(i + 1) * PACKED) {
                *b = Ball::unpack(n.try_into().unwrap());
            }
        }
        let rest = desk.get(SEATS * PACKED..).unwrap_or_default();
        for (lit, n) in base.scene.lit.iter_mut().zip(rest.chunks_exact(LIT)) {
            *lit = Lit { from: n[0] as u32, last: n[1] as u32, count: n[2] as u32 };
        }
        let rest = rest.get(base.scene.lit.len() * LIT..).unwrap_or_default();
        for (word, n) in base.scene.mown.iter_mut().zip(rest) {
            *word = *n as u32;
        }
        base.tick = tick;
        base.clear_shots();
        base.events.clear();
        let mut live = base.clone();
        live.heard = w.live.as_ref().map_or(tick, |l| l.tick.max(l.heard));
        w.live = Some(live);
    });
}

/// 加一桿。時間比起點還早的話加不進去，回傳 0
#[unsafe(no_mangle)]
pub extern "C" fn shot(tick: u32, seat: u32, yaw: f64, power: f64) -> u32 {
    with(|w| w.live.as_mut().is_some_and(|l| l.add(Shot { tick, seat: seat as u8, yaw, power })).into())
}

/// 算到第 `tick` 步，把每一顆球的狀態放到桌上
#[unsafe(no_mangle)]
pub extern "C" fn advance(tick: u32) {
    with(|w| {
        let World { live: Some(live), desk, .. } = w else { return };
        live.advance(tick);
        for (i, b) in live.balls.iter().enumerate() {
            if let Some(n) = desk.get_mut(i * PACKED..(i + 1) * PACKED) {
                n.copy_from_slice(&b.pack());
            }
        }
    });
}

/// 把累積的事件放到桌上（最多 `limit` 個），回傳幾個
#[unsafe(no_mangle)]
pub extern "C" fn events(limit: usize) -> usize {
    with(|w| {
        let World { live: Some(live), desk, .. } = w else { return 0 };
        let count = live.events.len().min(limit).min(desk.len() / EVENT);
        for (e, n) in live.events.iter().zip(desk.chunks_exact_mut(EVENT)).take(count) {
            n.copy_from_slice(&[
                f64::from(e.tick),
                f64::from(e.what as u8),
                f64::from(e.seat),
                f64::from(e.other),
                e.force,
                e.at.x,
                e.at.y,
                e.at.z,
            ]);
        }
        live.events.clear();
        count
    })
}

/// 第 `hole` 洞的每一個開關在第 `tick` 步的樣子放到桌上，回傳幾個
#[unsafe(no_mangle)]
pub extern "C" fn lit(hole: usize, tick: u32) -> usize {
    with(|w| {
        let World { holes, live, at, parade, desk, .. } = w;
        let Some(h) = holes.get(hole) else { return 0 };
        let scene = scene(live.as_ref(), *at, parade, h, hole, tick);
        let count = scene.lit.len().min(desk.len() / LIT);
        for (l, n) in scene.lit.iter().zip(desk.chunks_exact_mut(LIT)) {
            n.copy_from_slice(&[f64::from(l.from), f64::from(l.last), f64::from(l.count)]);
        }
        count
    })
}

/// 割過的稻子放到桌上（一個數字 32 格），回傳幾個數字
#[unsafe(no_mangle)]
pub extern "C" fn mown() -> usize {
    with(|w| {
        let World { live: Some(live), desk, .. } = w else { return 0 };
        for (word, n) in live.scene.mown.iter().zip(desk.iter_mut()) {
            *n = f64::from(*word);
        }
        live.scene.mown.len().min(desk.len())
    })
}

/// 第 `hole` 洞在第 `tick` 步的開關：正在打的是球碰出來的，其他的輪流自己動（`parade` 記著上一次算好的）
fn scene<'a>(
    live: Option<&'a Sim>,
    at: usize,
    parade: &'a mut (usize, u32, Scene),
    h: &Hole,
    hole: usize,
    tick: u32,
) -> &'a Scene {
    if let Some(live) = live.filter(|_| at == hole) {
        return &live.scene;
    }
    if (parade.0, parade.1) != (hole, tick) {
        *parade = (hole, tick, Scene::parade(h, tick));
    }
    &parade.2
}

/// 第 `hole` 洞的第 `index` 個機關在第 `tick` 步（可以有小數）的位置：桌上放 4x4 矩陣（直排，跟 three.js 一樣）
#[unsafe(no_mangle)]
pub extern "C" fn pose(hole: usize, index: usize, tick: f64) -> u32 {
    with(|w| {
        let World { holes, live, at, parade, desk, .. } = w;
        let Some(h) = holes.get(hole) else { return 0 };
        let Some(m) = h.movers.get(index) else { return 0 };
        let scene = scene(live.as_ref(), *at, parade, h, hole, tick as u32);
        let pose = m.pose(tick / f64::from(crate::sim::HZ), scene);
        let at = pose.apply(v3(0.0, 0.0, 0.0));
        let t = pose.turn;
        let Some(out) = desk.get_mut(..16) else { return 0 };
        out.copy_from_slice(&[
            t.x.x, t.x.y, t.x.z, 0.0, t.y.x, t.y.y, t.y.z, 0.0, t.z.x, t.z.y, t.z.z, 0.0, at.x, at.y, at.z, 1.0,
        ]);
        1
    })
}

/// 第 `seat` 顆球往上掉的力（公尺／秒²）：平常是負的，在重力反過來的地方是正的
#[unsafe(no_mangle)]
pub extern "C" fn lift(seat: usize) -> f64 {
    with(|w| w.live.as_ref().filter(|l| seat < l.balls.len()).map_or(0.0, |l| l.pull(seat).y))
}

/// 從桌上前三個數字直直到後三個，第一個擋住的地方（0～1）；沒有擋到是 2
#[unsafe(no_mangle)]
pub extern "C" fn ray() -> f64 {
    with(|w| {
        let World { live: Some(live), desk, .. } = w else { return 2.0 };
        let (from, to) = (v3(desk[0], desk[1], desk[2]), v3(desk[3], desk[4], desk[5]));
        live.hole.mesh.ray(from, to).map_or(2.0, |(k, _)| k)
    })
}
