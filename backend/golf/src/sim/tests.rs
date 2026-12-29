use super::*;
use crate::course::{Area, Crop, Cue, Hole, Mover, Zone, ZoneKind};
use crate::math::TAU;
use crate::mesh::Mesh;
use crate::surface::*;

/// 用四邊形拼出測試用的場地
#[derive(Default)]
struct Yard {
    points: Vec<V3>,
    faces: Vec<[u32; 3]>,
    mats: Vec<u8>,
}

impl Yard {
    fn point(&mut self, p: V3) -> u32 {
        if let Some(i) = self.points.iter().position(|q| (*q - p).len() < 1e-6) {
            return i as u32;
        }
        self.points.push(p);
        self.points.len() as u32 - 1
    }

    /// 四個角，從外面看是逆時針
    fn quad(&mut self, a: V3, b: V3, c: V3, d: V3, mat: u8) {
        let [a, b, c, d] = [a, b, c, d].map(|p| self.point(p));
        self.faces.extend([[a, b, c], [a, c, d]]);
        self.mats.extend([mat, mat]);
    }

    /// y = 0 的地板
    fn floor(&mut self, x0: f64, x1: f64, z0: f64, z1: f64, mat: u8) {
        self.quad(v3(x0, 0.0, z1), v3(x1, 0.0, z1), v3(x1, 0.0, z0), v3(x0, 0.0, z0), mat);
    }

    /// 有厚度的矮牆（只有側面和上面）
    fn block(&mut self, lo: V3, hi: V3, mat: u8) {
        let p = |x: f64, y: f64, z: f64| v3(x, y, z);
        let (a, b) = (lo, hi);
        self.quad(p(a.x, a.y, b.z), p(b.x, a.y, b.z), p(b.x, b.y, b.z), p(a.x, b.y, b.z), mat);
        self.quad(p(b.x, a.y, a.z), p(a.x, a.y, a.z), p(a.x, b.y, a.z), p(b.x, b.y, a.z), mat);
        self.quad(p(b.x, a.y, b.z), p(b.x, a.y, a.z), p(b.x, b.y, a.z), p(b.x, b.y, b.z), mat);
        self.quad(p(a.x, a.y, a.z), p(a.x, a.y, b.z), p(a.x, b.y, b.z), p(a.x, b.y, a.z), mat);
        self.quad(p(a.x, b.y, b.z), p(b.x, b.y, b.z), p(b.x, b.y, a.z), p(a.x, b.y, a.z), mat);
    }

    /// 沿著一條 (z, y) 曲線、寬 `x0`～`x1` 的彎面，正面朝左手邊（往 -z 走時朝上）
    fn ribbon(&mut self, x0: f64, x1: f64, line: &[(f64, f64)], mat: u8) {
        for w in line.windows(2) {
            let ((z0, y0), (z1, y1)) = (w[0], w[1]);
            self.quad(v3(x0, y0, z0), v3(x1, y0, z0), v3(x1, y1, z1), v3(x0, y1, z1), mat);
        }
    }

    /// 中間有一個圓洞的方形草皮，洞在原點
    fn green(&mut self, half: f64, r: f64) {
        let n = 32;
        let at = |i: usize, r: f64| {
            let (s, c) = sincos(TAU * i as f64 / n as f64);
            (s * r, c * r)
        };
        for i in 0..n {
            let ((x0, z0), (x1, z1)) = (at(i, r), at(i + 1, r));
            let far = |x: f64, z: f64| {
                let k = half / x.abs().max(z.abs());
                v3(x * k, 0.0, z * k)
            };
            self.quad(v3(x0, 0.0, z0), far(x0, z0), far(x1, z1), v3(x1, 0.0, z1), TURF);
            self.quad(v3(x0, -0.4, z0), v3(x0, 0.0, z0), v3(x1, 0.0, z1), v3(x1, -0.4, z1), CUP);
            self.quad(v3(0.0, -0.4, 0.0), v3(x0, -0.4, z0), v3(x1, -0.4, z1), v3(0.0, -0.4, 0.0), CUP);
        }
    }

    fn hole(self, tee: V3) -> Hole {
        Hole {
            name: "測試".into(),
            par: 3,
            tee: tee + v3(0.0, RADIUS, 0.0),
            yaw: 0.0,
            cup: v3(0.0, 0.0, 0.0),
            cup_r: 0.27,
            guide: vec![tee, V3::ZERO],
            lo: v3(-60.0, -8.0, -60.0),
            hi: v3(60.0, 40.0, 60.0),
            mesh: Mesh::new(&self.points, &self.faces, &self.mats),
            movers: Vec::new(),
            zones: Vec::new(),
            cues: Vec::new(),
            crop: None,
        }
    }

    fn sim(self, tee: V3, seats: usize) -> Sim {
        Sim::new(Arc::new(self.hole(tee)), seats, true)
    }
}

const FAR: V3 = v3(500.0, 0.0, 500.0);

/// 沒有洞口的場地
fn yard(build: impl FnOnce(&mut Yard)) -> Yard {
    let mut y = Yard::default();
    build(&mut y);
    y
}

fn open(build: impl FnOnce(&mut Yard), tee: V3, seats: usize) -> Sim {
    let mut hole = yard(build).hole(tee);
    hole.cup = FAR;
    Sim::new(Arc::new(hole), seats, true)
}

fn hit(sim: &mut Sim, seat: u8, yaw: f64, power: f64) {
    assert!(sim.add(Shot { tick: sim.tick, seat, yaw, power }));
}

/// 往前算到每一顆球都停好或結束，回傳花了幾秒
fn settle(sim: &mut Sim) -> f64 {
    let from = sim.tick;
    sim.advance(from + 2);
    while sim.balls.iter().any(|b| !b.ready() && b.playing()) {
        sim.advance(sim.tick + 1);
        assert!(sim.tick - from < 40 * HZ, "停不下來：{:?}", sim.balls);
    }
    f64::from(sim.tick - from) * DT
}

#[test]
fn a_full_swing_on_flat_turf_goes_about_thirty_metres() {
    for (power, lo, hi) in [(1.0, 27.0, 38.0), (0.5, 9.0, 14.0), (0.2, 1.8, 4.0), (0.05, 0.15, 0.9)] {
        let mut s = open(|y| y.floor(-10.0, 10.0, -55.0, 20.0, TURF), v3(0.0, 0.0, 0.0), 1);
        hit(&mut s, 0, 0.0, power);
        let secs = settle(&mut s);
        let far = -s.balls[0].pos.z;
        println!("力道 {power}：{far:.2} 公尺、{secs:.2} 秒");
        assert!((lo..hi).contains(&far), "力道 {power} 滾了 {far} 公尺");
        assert!(secs < 8.0, "滾太久：{secs}");
        assert!(s.balls[0].pos.x.abs() < 1e-9 && (s.balls[0].pos.y - RADIUS).abs() < 0.005);
    }
}

#[test]
fn ice_is_slippery_and_deep_snow_is_not() {
    let far = |mat: u8| {
        let mut s = open(|y| y.floor(-10.0, 10.0, -59.0, 5.0, mat), v3(0.0, 0.0, 0.0), 1);
        hit(&mut s, 0, 0.0, 0.3);
        settle(&mut s);
        -s.balls[0].pos.z
    };
    let (turf, ice, deep) = (far(TURF), far(ICE), far(DEEP));
    println!("草 {turf:.1} 冰 {ice:.1} 雪 {deep:.1}");
    assert!(ice > turf * 4.0 && deep < turf * 0.4);
}

#[test]
fn walls_bounce_back_and_are_never_crossed() {
    // 四面牆的房間，用各種角度全力打
    for i in 0..120 {
        let mut s = open(
            |y| {
                y.floor(-3.0, 3.0, -3.0, 3.0, TURF);
                y.block(v3(-3.2, -0.2, -3.2), v3(-3.0, 0.4, 3.2), CURB);
                y.block(v3(3.0, -0.2, -3.2), v3(3.2, 0.4, 3.2), CURB);
                y.block(v3(-3.0, -0.2, -3.2), v3(3.0, 0.4, -3.0), CURB);
                y.block(v3(-3.0, -0.2, 3.0), v3(3.0, 0.4, 3.2), CURB);
            },
            v3(0.7, 0.0, -0.4),
            1,
        );
        hit(&mut s, 0, f64::from(i) * 0.0523, 1.0);
        s.advance(2);
        while !s.balls[0].ready() {
            s.advance(s.tick + 1);
            let p = s.balls[0].pos;
            assert!(p.x.abs() < 2.95 && p.z.abs() < 2.95 && p.y > 0.09, "第 {i} 桿跑出去了：{p:?}");
            assert!(s.tick < 20 * HZ);
        }
        assert!(s.events.iter().filter(|e| e.what == What::Hit).count() >= 3, "全力打應該撞好幾次");
    }
}

/// 往左邊的牆傾斜的下坡，離牆一顆球半徑的地方有一條細細的折線：球貼著牆滾，球心正好在折線上
#[test]
fn rolling_along_a_wall_never_sinks_into_the_floor() {
    for i in 0..12 {
        let fold = 0.0975 + f64::from(i) * 0.0003;
        let height = |x: f64, z: f64| (if x < fold { 0.13 * x } else { 0.13 * fold + 0.115 * (x - fold) }) + 0.06 * z;
        let at = |x: f64, z: f64| v3(x, height(x, z), z);
        let top = v3(-0.037, 0.3, 0.0);
        let mut sim = open(
            |y| {
                for i in 0..30 {
                    let (z0, z1) = (f64::from(i) * -0.34, f64::from(i + 1) * -0.34);
                    for (a, b) in [(0.0, fold), (fold, 0.38), (0.38, 1.4)] {
                        y.quad(at(a, z0), at(b, z0), at(b, z1), at(a, z1), ICE);
                    }
                    y.quad(at(0.0, z0), at(0.0, z1), at(0.0, z1) + top, at(0.0, z0) + top, CURB);
                }
            },
            at(0.12, -0.5),
            1,
        );
        hit(&mut sim, 0, 0.0, 0.05);
        for tick in 0..1600 {
            sim.advance(sim.tick + 1);
            let p = sim.balls[0].pos;
            if p.z < -9.8 {
                break;
            }
            let over = p.y - height(p.x, p.z);
            assert!(over > RADIUS * 0.97, "折線在 {fold:.4}，第 {tick} 步陷到 {over:.3}：{p:?}");
        }
    }
}

#[test]
fn a_straight_hit_comes_straight_back() {
    let mut s = open(
        |y| {
            y.floor(-3.0, 3.0, -8.0, 8.0, TURF);
            y.block(v3(-3.0, -0.2, -4.2), v3(3.0, 0.4, -4.0), CURB);
        },
        v3(0.0, 0.0, 0.0),
        1,
    );
    hit(&mut s, 0, 0.0, 0.6);
    settle(&mut s);
    let b = s.balls[0];
    assert!(b.pos.z > -2.0 && b.pos.x.abs() < 1e-6, "{b:?}");
}

/// 往 -z 上坡，坡度 `deg`，兩頭接平地
fn slope(deg: f64) -> Vec<(f64, f64)> {
    let k = deg.to_radians().tan();
    vec![(20.0, 0.0), (0.0, 0.0), (-10.0, 10.0 * k), (-30.0, 10.0 * k)]
}

#[test]
fn gentle_slopes_hold_the_ball_and_steep_ones_do_not() {
    for (deg, holds) in [(3.0, true), (6.0, true), (9.0, false), (15.0, false)] {
        let mut s = open(|y| y.ribbon(-3.0, 3.0, &slope(deg), TURF), v3(0.0, 0.0, 2.0), 1);
        // 放在半坡上
        let y = 5.0 * f64::to_radians(deg).tan() + RADIUS / f64::to_radians(deg).cos();
        s.balls[0] = Ball { phase: Phase::Live, rest: 0, ..Ball::at(v3(0.0, y, -5.0)) };
        s.advance(3 * HZ);
        let moved = s.balls[0].pos.z + 5.0;
        assert_eq!(moved.abs() < 0.05, holds, "{deg} 度滾了 {moved} 公尺");
    }
}

/// 滾太久、在斜坡上被煞住的球，放回去也要站得住：不然自己又滾下去掉進水裡，永遠打不到
#[test]
fn a_ball_put_back_on_a_slope_stays_there() {
    let deg = 6.0f64.to_radians();
    let mut s = open(|y| y.ribbon(-3.0, 3.0, &slope(6.0), WOOD), v3(0.0, 0.0, 2.0), 1);
    let at = v3(0.0, 5.0 * deg.tan() + RADIUS / deg.cos(), -5.0);
    s.balls[0] = Ball { phase: Phase::Live, rest: 0, timer: TIRED + 1, ..Ball::at(at) };
    s.advance(HZ);
    assert!(s.balls[0].still(), "{:?}", s.balls[0]);
    let home = s.balls[0].home;
    (s.balls[0].phase, s.balls[0].timer) = (Phase::Out, 0);
    s.advance(4 * HZ);
    assert!(s.balls[0].still() && (s.balls[0].pos - home).len() < 0.01, "{:?}", s.balls[0]);
}

/// 在冰上慢慢溜的球，不用等到完全停下來就能打
#[test]
fn a_ball_that_rolls_for_long_can_be_hit_before_it_stops() {
    let mut s = open(|y| y.floor(-4.0, 4.0, -60.0, 4.0, ICE), V3::ZERO, 1);
    hit(&mut s, 0, 0.0, 0.25);
    s.advance(8 * HZ);
    assert!(!s.balls[0].ready());
    while !s.balls[0].ready() {
        s.advance(s.tick + 1);
        assert!(s.tick < 13 * HZ, "{:?}", s.balls[0]);
    }
    let b = s.balls[0];
    assert!(!b.still() && b.vel.z < -0.3, "{b:?}");
    hit(&mut s, 0, TAU / 2.0, 0.4);
    s.advance(s.tick + 2);
    assert!(s.balls[0].vel.z > 3.0 && !s.balls[0].ready());
}

#[test]
fn curved_ramps_keep_the_speed() {
    // 半徑 3 公尺的 U 形坡（每 4 度一段），冰面：從一邊放開，另一邊幾乎一樣高
    let line: Vec<(f64, f64)> = (0..=45)
        .map(|i| {
            let (s, c) = sincos((f64::from(i) * 4.0 - 90.0).to_radians());
            (-3.0 * s, 3.0 - 3.0 * c)
        })
        .collect();
    let mut s = open(|y| y.ribbon(-3.0, 3.0, &line, ICE), v3(0.0, 0.0, 0.0), 1);
    let (sn, cs) = sincos((-60.0f64).to_radians());
    let r = 3.0 - RADIUS;
    s.balls[0] = Ball { phase: Phase::Live, rest: 0, ..Ball::at(v3(0.0, 3.0 - r * cs, -r * sn)) };
    let top = s.balls[0].pos.y;
    let mut best = 0.0f64;
    for _ in 0..3 * HZ {
        s.advance(s.tick + 1);
        if s.balls[0].pos.z < 0.0 {
            best = best.max(s.balls[0].pos.y);
        }
    }
    println!("從 {top:.2} 放開，對面到 {best:.2}");
    assert!(best > top * 0.86 && best <= top + 0.01, "從 {top} 放開，對面到 {best}");
}

/// 半徑 `r` 的環：進去是平地，繞一圈往旁邊偏一點出來；兩邊有矮牆
fn looping(y: &mut Yard, r: f64) {
    y.floor(-1.0, 1.0, 0.0, 12.0, WOOD);
    let n = 72;
    let at = |i: i32| {
        let k = f64::from(i) / f64::from(n);
        let (s, c) = sincos(TAU * k);
        let x = 2.4 * k;
        let rim = v3(0.0, c, s) * 0.35;
        let (a, b) = (v3(x - 1.0, r - r * c, -r * s), v3(x + 1.0, r - r * c, -r * s));
        (a, b, a + rim, b + rim)
    };
    for i in 0..n {
        let ((a, b, ar, br), (c, d, cr, dr)) = (at(i), at(i + 1));
        y.quad(a, b, d, c, WOOD);
        y.quad(a, c, cr, ar, RAIL);
        y.quad(b, br, dr, d, RAIL);
    }
    y.floor(1.4, 40.0, -50.0, 0.0, WOOD);
}

#[test]
fn a_fast_ball_makes_the_loop_and_a_slow_one_falls() {
    let run = |power: f64| {
        let mut s = open(|y| looping(y, 1.2), v3(-0.4, 0.0, 4.0), 1);
        // 往旁邊偏一點點，跟著環的歪斜走
        hit(&mut s, 0, -0.02, power);
        let mut top = 0.0f64;
        for _ in 0..4 * HZ {
            s.advance(s.tick + 1);
            top = top.max(s.balls[0].pos.y);
        }
        (top, s.balls[0].pos)
    };
    let (top, end) = run(0.8);
    println!("快：最高 {top:.2}、停在 {end:?}");
    assert!(top > 2.1 && end.z < -1.5 && end.x > 1.2, "快的要繞過去：{top} {end:?}");
    let (top, end) = run(0.45);
    println!("慢：最高 {top:.2}、停在 {end:?}");
    assert!(top < 2.1, "慢的上不去：{top} {end:?}");
}

#[test]
fn slow_putts_drop_and_fast_ones_fly_over() {
    let run = |power: f64, aside: f64| {
        let mut s = yard(|y| y.green(12.0, 0.27)).sim(v3(aside, 0.0, 3.0), 1);
        hit(&mut s, 0, 0.0, power);
        settle(&mut s);
        s.balls[0].phase == Phase::Cup
    };
    assert!(run(0.24, 0.0), "剛好推到");
    assert!(run(0.3, 0.0), "稍微大力一點");
    assert!(run(0.25, 0.14), "偏一點也進");
    assert!(!run(0.9, 0.0), "太大力會飛過去");
    assert!(!run(0.1, 0.0), "太小力到不了");
    assert!(!run(0.3, 0.5), "偏太多");
    let speeds: Vec<bool> = (4..40).map(|i| run(f64::from(i) * 0.025, 0.0)).collect();
    println!("{speeds:?}");
}

#[test]
fn water_and_out_of_bounds_put_the_ball_back() {
    for (mat, what) in [(WATER, What::Splash), (OUT, What::Out)] {
        let mut s = open(
            |y| {
                y.floor(-3.0, 3.0, -2.0, 3.0, TURF);
                y.floor(-3.0, 3.0, -30.0, -2.0, mat);
            },
            v3(0.0, 0.0, 1.0),
            1,
        );
        let home = s.balls[0].pos;
        hit(&mut s, 0, 0.0, 0.5);
        settle(&mut s);
        assert!(s.events.iter().any(|e| e.what == what), "{mat}: {:?}", s.events);
        assert!((s.balls[0].pos - home).len() < 0.01, "要回到原位：{:?}", s.balls[0]);
    }
}

#[test]
fn springs_kick_and_turf_does_not() {
    let mut s = open(
        |y| {
            y.floor(-3.0, 3.0, -8.0, 30.0, TURF);
            y.block(v3(-0.5, -0.2, -3.5), v3(0.5, 0.4, -3.0), SPRING);
        },
        v3(0.0, 0.0, 0.0),
        1,
    );
    hit(&mut s, 0, 0.0, 0.3);
    settle(&mut s);
    assert!(s.balls[0].pos.z > 1.5, "彈簧要彈得比來的時候快：{:?}", s.balls[0].pos);
}

#[test]
fn balls_pass_the_speed_on() {
    let mut s = open(|y| y.floor(-10.0, 10.0, -40.0, 10.0, TURF), v3(0.0, 0.0, 0.0), 2);
    s.balls[1] = Ball { phase: Phase::Live, ..Ball::at(v3(0.0, RADIUS, -3.0)) };
    hit(&mut s, 0, 0.0, 0.5);
    settle(&mut s);
    let (a, b) = (s.balls[0].pos.z, s.balls[1].pos.z);
    assert!(b < -8.0 && a > -4.2, "正面撞上，速度交給對方：{a} {b}");
    // 不碰撞的時候穿過去
    let mut s = open(|y| y.floor(-10.0, 10.0, -40.0, 10.0, TURF), v3(0.0, 0.0, 0.0), 2);
    s.collide = false;
    s.balls[1] = Ball { phase: Phase::Live, ..Ball::at(v3(0.0, RADIUS, -3.0)) };
    hit(&mut s, 0, 0.0, 0.5);
    settle(&mut s);
    assert!(s.balls[1].pos.z == -3.0 && s.balls[0].pos.z < -8.0);
}

/// 把球直接放在場上
fn put(sim: &mut Sim, seat: usize, pos: V3) {
    sim.balls[seat] = Ball { phase: Phase::Live, rest: 0, ..Ball::at(pos) };
}

/// 球夾在地板邊緣和機關中間停住，機關一走開就掉進水裡：要回到上一次停好的地方，不能放回縫裡一直掉
#[test]
fn a_ball_resting_against_a_moving_part_is_not_put_back_there() {
    let mut hole = yard(|y| {
        y.floor(-3.0, 3.0, 0.0, 3.0, TURF);
        y.quad(v3(-3.0, -2.0, 3.0), v3(3.0, -2.0, 3.0), v3(3.0, -2.0, -9.0), v3(-3.0, -2.0, -9.0), WATER);
    })
    .hole(v3(0.0, 0.0, 2.0));
    hole.cup = FAR;
    let raft = yard(|y| y.block(v3(-1.0, -0.4, -2.0), v3(1.0, 0.0, -0.12), WOOD));
    hole.movers.push(Mover::sliding(v3(0.0, 0.0, -5.0), 20.0, 0.4, Mesh::new(&raft.points, &raft.faces, &raft.mats)));
    let mut s = Sim::new(Arc::new(hole), 1, true);
    let tee = s.balls[0].home;
    s.balls[0] =
        Ball { home: tee, prev: tee, ..Ball { phase: Phase::Live, rest: 0, ..Ball::at(v3(0.0, RADIUS, -0.06)) } };
    s.advance(4 * HZ);
    assert!(s.balls[0].still() && s.balls[0].pos.z < 0.0, "先停在縫裡：{:?}", s.balls[0]);
    s.advance(19 * HZ);
    assert!(s.events.iter().any(|e| e.what == What::Splash), "機關走開就掉下去：{:?}", s.events);
    assert!((s.balls[0].pos - tee).len() < 0.01, "要回到發球的地方：{:?}", s.balls[0]);
}

/// 停好的地方其實站不住（雪牆的尖端、陡坡上）：不能一直掉、一直放回去，要往前退到更早停過的地方，再不行就回發球點
#[test]
fn a_ball_that_slides_off_where_it_was_put_back_goes_further_back() {
    let slope = |below: u8| {
        let mut hole = yard(|y| {
            y.floor(-3.0, 3.0, 0.0, 3.0, TURF);
            y.quad(v3(-3.0, 0.0, 0.0), v3(3.0, 0.0, 0.0), v3(3.0, -4.0, -4.0), v3(-3.0, -4.0, -4.0), ICE);
            y.quad(v3(-3.0, -4.0, -4.0), v3(3.0, -4.0, -4.0), v3(3.0, -4.0, -9.0), v3(-3.0, -4.0, -9.0), below);
            // 球滑下來會停在這道牆前面：在場外停好了不算站穩
            y.block(v3(-3.0, -4.0, -5.0), v3(3.0, 0.0, -4.4), DEEP);
        })
        .hole(v3(0.0, 0.0, 2.0));
        hole.cup = FAR;
        Arc::new(hole)
    };
    let (safe, steep, steeper) = (v3(1.0, RADIUS, 1.0), v3(0.0, -0.85, -1.0), v3(0.0, -1.85, -2.0));
    for (below, what) in [(WATER, What::Splash), (OUT, What::Out)] {
        for (prev, ends, lost) in [(safe, safe, 2), (steeper, v3(0.0, RADIUS, 2.0), 3)] {
            let mut s = Sim::new(slope(below), 1, true);
            s.balls[0] = Ball { phase: Phase::Live, rest: 0, prev, ..Ball::at(steep) };
            s.advance(15 * HZ);
            let b = &s.balls[0];
            assert!(b.still() && (b.pos - ends).len() < 0.01, "要回到 {ends:?}：{b:?}");
            assert_eq!(s.events.iter().filter(|e| e.what == what).count(), lost);
            // 之後打出去弄丟，照樣回到打的地方
            let from = b.pos;
            s.events.clear();
            hit(&mut s, 0, 0.0, 0.3);
            s.advance(s.tick + 10 * HZ);
            assert!(s.events.iter().any(|e| e.what == what));
            assert!((s.balls[0].pos - from).len() < 0.01, "{:?}", s.balls[0]);
        }
    }
}

/// 貼在一起的球不能一直把對方吵醒，不然誰都打不了
#[test]
fn balls_leaning_on_each_other_come_to_rest() {
    let mut sim = open(|y| y.floor(-9.0, 9.0, -9.0, 9.0, TURF), V3::ZERO, 4);
    for k in 0..200 {
        let way = heading(f64::from(k) * 0.377);
        for s in 0..4 {
            // 疊進去一點點，或剛好貼著
            let gap = 2.0 * RADIUS - 0.0004 * f64::from(k % 5);
            put(&mut sim, s, v3(0.3, RADIUS, -0.2) + way * (gap * s as f64));
        }
        assert!(settle(&mut sim) < 1.0, "第 {k} 種擺法");
        let still = sim.balls.clone();
        sim.advance(sim.tick + 2 * HZ);
        for (a, b) in sim.balls.iter().zip(&still) {
            assert!(a.ready() && (a.pos - b.pos).len() < 1e-4, "第 {k} 種擺法停好了又動");
        }
    }
    // 停在一起之後照樣可以打，貼著的那顆會被帶走
    let way = (sim.balls[1].pos - sim.balls[0].pos).unit();
    let was = sim.balls[3].pos;
    hit(&mut sim, 0, f64::atan2(-way.x, -way.z), 0.4);
    settle(&mut sim);
    assert!((sim.balls[3].pos - was).len() > 1.0);
}

/// 慢慢滾過去、剛好在碰到的時候快停了：不管剩多少速度，兩顆最後都能打
#[test]
fn a_slow_ball_can_stop_against_another() {
    let mut leaning = 0;
    for k in 0..400 {
        let mut sim = open(|y| y.floor(-9.0, 9.0, -9.0, 9.0, TURF), V3::ZERO, 2);
        put(&mut sim, 1, v3(0.002 * f64::from(k % 7), RADIUS, -1.1));
        settle(&mut sim);
        hit(&mut sim, 0, 0.0, 0.07 + 0.0001 * f64::from(k));
        assert!(settle(&mut sim) < 6.0);
        leaning += u32::from((sim.balls[0].pos - sim.balls[1].pos).len() < 0.2005);
    }
    assert!(leaning > 0, "應該有剛好停在一起的");
}

/// 一堆球一起掉進溝底、碗底、牆角、比兩顆球還窄的縫：不管怎麼疊都要停得下來
#[test]
fn balls_piled_up_come_to_rest() {
    let curve: Vec<(f64, f64)> = (0..=80).map(|i| f64::from(i) * 0.05 - 2.0).map(|z| (-z, z * z * 0.8)).collect();
    let gutter = |y: &mut Yard, mat: u8| {
        y.ribbon(-6.0, 6.0, &curve, mat);
        y.block(v3(-6.3, -0.3, -2.2), v3(-6.0, 9.0, 2.2), CURB);
        y.block(v3(6.0, -0.3, -2.2), v3(6.3, 9.0, 2.2), CURB);
    };
    let tall = |y: &mut Yard, x0: f64, x1: f64, z0: f64, z1: f64| {
        y.floor(-3.0, 3.0, -3.0, 3.0, TURF);
        y.block(v3(x0 - 0.3, 0.0, -3.0), v3(x0, 9.0, 3.0), CURB);
        y.block(v3(x1, 0.0, -3.0), v3(x1 + 0.3, 9.0, 3.0), CURB);
        y.block(v3(x0, 0.0, z0 - 0.3), v3(x1, 9.0, z0), CURB);
        y.block(v3(x0, 0.0, z1), v3(x1, 9.0, z1 + 0.3), CURB);
    };
    type Shape<'a> = &'a dyn Fn(&mut Yard);
    let places: [(&str, Shape); 5] = [
        ("溝底", &|y| gutter(y, TURF)),
        ("冰溝", &|y| gutter(y, ICE)),
        ("小坑", &|y| tall(y, -0.35, 0.35, -0.35, 0.35)),
        ("窄縫", &|y| tall(y, -0.15, 0.15, -0.6, 0.6)),
        ("長溝", &|y| tall(y, -0.12, 0.12, -1.5, 1.5)),
    ];
    for (name, build) in places {
        // 一顆、兩顆、八顆各要多久
        let worst = [1, 2, 8].map(|n| {
            let mut worst = 0.0f64;
            for k in 0..40 {
                let mut sim = open(build, V3::ZERO, n);
                for s in 0..n {
                    // 有的排得整整齊齊，有的歪一點
                    let turn = heading(f64::from(k) * 0.7 + s as f64 * 1.9);
                    let off = 0.002 + f64::from(k % 4) * 0.007;
                    put(&mut sim, s, v3(turn.x * off, 0.6 + 0.23 * s as f64, turn.z * off + 0.004 * f64::from(k % 5)));
                }
                worst = worst.max(settle(&mut sim));
            }
            worst
        });
        println!("{name}：最久 {worst:.1?} 秒");
        // 冰上本來就會撞來撞去很久
        assert!(worst[2] < if name == "冰溝" { 29.0 } else { 12.0 }, "{name}停了 {worst:.1?} 秒");
    }
}

#[test]
fn balls_on_the_tee_are_ghosts() {
    let mut s = open(|y| y.floor(-10.0, 10.0, -40.0, 10.0, TURF), v3(0.0, 0.0, 0.0), 3);
    hit(&mut s, 0, 0.0, 0.4);
    settle(&mut s);
    assert!(s.balls[1].pos == s.balls[2].pos && s.balls[1].phase == Phase::Tee);
    assert!(s.events.iter().all(|e| e.what != What::Clack));
}

#[test]
fn a_late_shot_replayed_from_an_old_state_gives_the_same_result() {
    let build = || {
        open(
            |y| {
                y.floor(-3.0, 3.0, -9.0, 3.0, TURF);
                y.block(v3(-3.2, -0.2, -9.0), v3(-3.0, 0.4, 3.0), CURB);
                y.block(v3(3.0, -0.2, -9.0), v3(3.2, 0.4, 3.0), CURB);
                y.block(v3(-3.0, -0.2, -9.2), v3(3.0, 0.4, -9.0), CURB);
            },
            v3(0.0, 0.0, 1.0),
            2,
        )
    };
    let shots = [Shot { tick: 40, seat: 0, yaw: 0.4, power: 0.8 }, Shot { tick: 131, seat: 1, yaw: 0.35, power: 0.9 }];
    let mut straight = build();
    for s in shots {
        straight.add(s);
    }
    straight.advance(1500);
    // 第二桿晚到：先算到 200，再從 100 的狀態倒回去補
    let mut late = build();
    late.add(shots[0]);
    late.advance(100);
    let kept = late.clone();
    late.advance(200);
    let mut late = kept;
    late.add(shots[1]);
    late.advance(1500);
    assert_eq!(straight.balls, late.balls);
    // 存成數字再讀回來也一樣
    for b in &straight.balls {
        assert_eq!(Ball::unpack(&b.pack()), *b);
    }
}

#[test]
fn nonsense_never_breaks_it() {
    let mut s = open(|y| y.floor(-3.0, 3.0, -3.0, 3.0, TURF), v3(0.0, 0.0, 0.0), 2);
    for (yaw, power) in [(1e9, 5.0), (-1e6, -3.0), (0.0, 0.0), (12.0, 1.0)] {
        s.add(Shot { tick: s.tick, seat: 0, yaw, power });
        assert!(!s.add(Shot { tick: s.tick, seat: 9, yaw, power }));
        settle(&mut s);
        assert!(s.balls[0].pos.finite());
    }
}

/// 加一團重力的平地
fn pulled(zone: Zone, tee: V3) -> Sim {
    let mut hole = yard(|y| y.floor(-30.0, 30.0, -30.0, 30.0, TURF)).hole(tee);
    hole.cup = FAR;
    hole.zones.push(zone);
    Sim::new(Arc::new(hole), 1, true)
}

/// 低重力：飛得又高又久，落地一樣會停好，停好了就不用再算
#[test]
fn a_ball_flies_longer_in_low_gravity_and_still_comes_to_rest() {
    let fly = |push: f64| {
        let mut s = pulled(Zone::gravity(ZoneKind::Field, V3::ZERO, 60.0, v3(0.0, push, 0.0), 0.0), v3(0.0, 0.0, 20.0));
        s.balls[0] = Ball { phase: Phase::Live, rest: 0, vel: v3(0.0, 4.0, -4.0), ..Ball::at(v3(0.0, 0.2, 20.0)) };
        let mut air = 0;
        while s.balls[0].on == AIR || s.tick < 10 {
            s.advance(s.tick + 1);
            air += 1;
        }
        settle(&mut s);
        s.advance(s.tick + 2);
        assert!(s.settled(0) && s.quiet(), "{:?}", s.balls[0]);
        f64::from(air) * DT
    };
    let (earth, moon) = (fly(0.0), fly(GRAVITY * 0.6));
    assert!((0.7..0.9).contains(&earth) && (1.8..2.2).contains(&moon), "{earth} {moon}");
}

/// 水裡：衝得再快也很快慢下來，慢慢沉到底，停好了一樣可以打
#[test]
fn water_slows_a_ball_and_lets_it_sink_gently() {
    let water = Zone::gravity(ZoneKind::Wade, V3::ZERO, 60.0, v3(0.0, GRAVITY * 0.7, 0.0), 0.6);
    let mut s = pulled(water, v3(0.0, 0.0, 20.0));
    s.balls[0] = Ball { phase: Phase::Live, rest: 0, vel: v3(0.0, 0.0, -10.0), ..Ball::at(v3(0.0, 4.0, 20.0)) };
    let mut fall = 0.0_f64;
    while s.balls[0].on == AIR || s.tick < 10 {
        s.advance(s.tick + 1);
        fall = fall.max(-s.balls[0].vel.y);
    }
    let secs = f64::from(s.tick) * DT;
    assert!((1.6..2.8).contains(&secs) && fall < 4.0, "{secs} 秒，最快 {fall}");
    settle(&mut s);
    let far = 20.0 - s.balls[0].pos.z;
    assert!((8.0..17.0).contains(&far) && s.settled(0), "{far}");
    hit(&mut s, 0, 0.0, 0.5);
    settle(&mut s);
    assert!(20.0 - s.balls[0].pos.z > far + 2.0);
}

/// 漲潮：停在海底的球會被沖走，回到上次停在岸上的地方；那裡不會再被淹
#[test]
fn the_tide_washes_balls_back_to_dry_land() {
    let mut hole = yard(|y| y.floor(-30.0, 30.0, -30.0, 30.0, TURF)).hole(v3(0.0, 0.0, 12.0));
    hole.cup = FAR;
    // 每 20 秒，前 8 秒淹水
    hole.zones.push(Zone::gravity(ZoneKind::Kill, V3::ZERO, 6.0, V3::ZERO, 1.0).every(20.0, 0.4));
    let mut s = Sim::new(Arc::new(hole), 1, true);
    hit(&mut s, 0, 0.0, 0.1);
    s.advance(9 * HZ);
    let dry = s.balls[0].pos;
    assert!(dry.z > 6.5 && s.balls[0].still(), "{dry:?}");
    s.add(Shot { tick: s.tick, seat: 0, yaw: 0.0, power: 0.42 });
    s.advance(19 * HZ);
    let wet = s.balls[0].pos;
    assert!(wet.len() < 6.0 && s.balls[0].still() && !s.settled(0), "{wet:?}");
    s.advance(26 * HZ);
    assert!((s.balls[0].pos - dry).len() < 0.05, "{:?}", s.balls[0]);
    let count = |w: What| s.events.iter().filter(|e| e.what == w).count();
    assert_eq!((count(What::Splash), count(What::Out), count(What::Back)), (1, 0, 1));
}

/// 引力井：經過的球會轉彎，靠得太近的會被拉進去；邊上停好的球留在原地
#[test]
fn a_gravity_well_bends_the_way_and_lets_far_balls_rest() {
    let well = || Zone::gravity(ZoneKind::Well, v3(0.0, RADIUS, 0.0), 6.0, V3::ZERO, 24.0);
    // 從右邊三公尺的地方經過，往左彎
    let mut s = pulled(well(), v3(3.0, 0.0, 12.0));
    hit(&mut s, 0, 0.0, 0.7);
    while s.balls[0].pos.z > -4.0 {
        s.advance(s.tick + 1);
    }
    let v = s.balls[0].vel;
    let bend = (-v.x / -v.z).atan().to_degrees();
    assert!((10.0..70.0).contains(&bend), "彎了 {bend} 度");
    // 邊上拉不動、近的會被拉到中心附近
    for (x, stays) in [(5.6, true), (4.9, true), (2.0, false)] {
        let mut s = pulled(well(), v3(0.0, 0.0, 20.0));
        s.balls[0] = Ball { phase: Phase::Live, rest: 0, ..Ball::at(v3(x, RADIUS, 0.0)) };
        settle(&mut s);
        assert_eq!((s.balls[0].pos.x - x).abs() < 0.05, stays, "{x} → {:?}", s.balls[0].pos);
        assert!(s.settled(0));
    }
}

/// 忽上忽下的重力：球被壓在天花板上等多久都不算停好，重力一變馬上掉下來
#[test]
fn a_ball_held_to_the_ceiling_drops_as_soon_as_gravity_turns_back() {
    let room = |y: &mut Yard| {
        y.floor(-3.0, 3.0, -3.0, 3.0, TURF);
        y.quad(v3(-3.0, 2.0, -3.0), v3(3.0, 2.0, -3.0), v3(3.0, 2.0, 3.0), v3(-3.0, 2.0, 3.0), TURF);
    };
    let mut hole = yard(room).hole(v3(0.0, 0.0, 0.0));
    hole.cup = FAR;
    hole.zones.push(Zone::gravity(ZoneKind::Field, V3::ZERO, 20.0, v3(0.0, GRAVITY * 2.0, 0.0), 0.0).every(8.0, 0.5));
    let mut s = Sim::new(Arc::new(hole), 1, true);
    s.balls[0].phase = Phase::Live;
    s.balls[0].rest = 0;
    let at = |t: f64| (t * f64::from(HZ)) as u32;
    s.advance(at(3.9));
    assert!(s.balls[0].pos.y > 1.85 && !s.balls[0].still(), "{:?}", s.balls[0]);
    assert!(s.pull(0).y > 0.0);
    s.advance(at(4.9));
    assert!(s.balls[0].pos.y < 0.4, "{:?}", s.balls[0]);
    assert!(s.pull(0).y < 0.0);
}

/// 在天花板上慢慢滾了很久也不能打：要等它自己掉下來
#[test]
fn a_ball_creeping_along_the_ceiling_cannot_be_played() {
    let slope = |x: f64| 2.0 + (x + 30.0) * 0.05;
    let room = |y: &mut Yard| {
        y.quad(
            v3(-30.0, slope(-30.0), -2.0),
            v3(30.0, slope(30.0), -2.0),
            v3(30.0, slope(30.0), 2.0),
            v3(-30.0, slope(-30.0), 2.0),
            TURF,
        )
    };
    let mut hole = yard(room).hole(v3(-29.0, 1.8, 0.0));
    hole.cup = FAR;
    hole.zones.push(Zone::gravity(ZoneKind::Field, V3::ZERO, 60.0, v3(0.0, GRAVITY * 2.0, 0.0), 0.0));
    let mut s = Sim::new(Arc::new(hole), 1, true);
    s.balls[0].phase = Phase::Live;
    s.balls[0].rest = 0;
    for t in 1..=14 {
        s.advance(t * HZ);
        let b = s.balls[0];
        assert!(b.on == TURF && b.up.y < -0.9 && b.vel.len() < 1.6 && !b.ready(), "{t}: {b:?}");
    }
}

/// 轉過去停一下、轉回來停一下
#[test]
fn a_gate_waits_at_both_ends() {
    let arm = || yard(|y| y.block(v3(1.0, 0.0, -0.1), v3(2.0, 0.5, 0.1), WOOD));
    let mesh = |y: Yard| Mesh::new(&y.points, &y.faces, &y.mats);
    let gate = Mover::turning(TAU / 4.0, 8.0, 0.2, mesh(arm()));
    let tip = |t: f64| gate.pose(t, &Scene::default()).apply(v3(2.0, 0.0, 0.0));
    for t in [0.1, 1.5] {
        assert!((tip(t) - v3(2.0, 0.0, 0.0)).len() < 1e-6, "{t}: {:?}", tip(t));
    }
    for t in [4.1, 5.5] {
        assert!((tip(t) - v3(0.0, 0.0, -2.0)).len() < 1e-6, "{t}: {:?}", tip(t));
    }
    assert!(tip(2.8).x > 0.5 && tip(2.8).z < -0.5);
}

/// 摩天輪：車廂一直是正的，坐在裡面的球跟著上去
#[test]
fn a_wheel_carries_the_ball_up_without_tipping_it() {
    let car = v3(0.0, -3.0, 0.0);
    let floor = yard(|y| {
        y.floor(-0.6, 0.6, -0.6, 0.6, DEEP);
        for p in &mut y.points {
            *p += car;
        }
    });
    let mut hole = yard(|y| y.floor(-1.0, 1.0, 8.0, 10.0, TURF)).hole(v3(0.0, 0.0, 9.0));
    hole.cup = FAR;
    hole.movers.push(Mover::circling(car, 16.0, Mesh::new(&floor.points, &floor.faces, &floor.mats)));
    let mut s = Sim::new(Arc::new(hole), 1, true);
    s.balls[0] = Ball { phase: Phase::Live, rest: 0, ..Ball::at(car + v3(0.0, RADIUS, 0.0)) };
    for (t, x, y) in [(4, 3.0, 0.0), (8, 0.0, 3.0), (16, 0.0, -3.0)] {
        s.advance(t * HZ);
        let want = v3(x, y + RADIUS, 0.0);
        assert!((s.balls[0].pos - want).len() < 0.25, "第 {t} 秒在 {:?}，應該在 {want:?}", s.balls[0].pos);
    }
}

/// 球一靠近就升起來的踏板：前面 8 公尺是草地，接著是水，水上一片會升起來的荷葉
fn pond(stay: f64, power: f64) -> Sim {
    let mut hole = yard(|y| {
        y.floor(-3.0, 3.0, -8.0, 4.0, TURF);
        y.floor(-3.0, 3.0, -30.0, -8.0, OUT);
        y.quad(v3(-3.0, -0.3, -8.0), v3(3.0, -0.3, -8.0), v3(3.0, -0.3, -20.0), v3(-3.0, -0.3, -20.0), WATER);
    })
    .hole(V3::ZERO);
    // 把會被蓋住的那片地拿掉，換成水面上的踏板
    let mut y = Yard::default();
    y.floor(-3.0, 3.0, -8.0, 4.0, TURF);
    y.floor(-3.0, 3.0, -40.0, -12.0, TURF);
    y.quad(v3(-3.0, -0.3, -8.0), v3(3.0, -0.3, -8.0), v3(3.0, -0.3, -12.0), v3(-3.0, -0.3, -12.0), WATER);
    hole.mesh = Mesh::new(&y.points, &y.faces, &y.mats);
    let mut pad = Yard::default();
    pad.block(v3(-3.0, -0.95, -12.0), v3(3.0, -0.75, -8.0), WOOD);
    let pad = Mesh::new(&pad.points, &pad.faces, &pad.mats);
    hole.movers.push(Mover::rising(v3(0.0, 0.75, 0.0), 0.3, stay, pad));
    hole.cues.push(Cue::test(Area::ball(v3(0.0, 0.0, -4.0), 1.0), false, 0.3 + stay, 0.6 + stay));
    hole.cup = FAR;
    let mut s = Sim::new(Arc::new(hole), 1, true);
    hit(&mut s, 0, 0.0, power);
    s
}

#[test]
fn a_path_rises_in_front_of_the_ball_and_sinks_again() {
    let mut s = pond(3.0, 0.75);
    settle(&mut s);
    let far = -s.balls[0].pos.z;
    assert!(far > 13.0 && s.balls[0].pos.y > 0.0, "過去了：{:?}", s.balls[0]);
    assert_eq!(s.scene.lit[0].count, 1);
    assert!(s.events.iter().any(|e| e.what == What::Cue && e.other == 0 && e.force > 2.0));
    // 停得太短：球還沒到就沉下去了
    let mut s = pond(0.1, 0.42);
    s.advance(3 * HZ);
    assert!(s.events.iter().any(|e| e.what == What::Splash), "{:?}", s.balls[0]);
    // 掉下去以後回到原位，再打一次還會再升起來
    settle(&mut s);
    assert!((s.balls[0].pos - v3(0.0, RADIUS, 0.0)).len() < 0.01);
    hit(&mut s, 0, 0.0, 0.42);
    s.advance(s.tick + 3 * HZ);
    assert_eq!(s.scene.lit[0].count, 2);
}

/// 有球待在上面就一直開著，走了以後才回去
#[test]
fn a_kept_cue_stays_on_while_the_ball_is_there() {
    let mut pad = Yard::default();
    pad.block(v3(-3.0, -0.95, -12.0), v3(3.0, -0.75, -4.0), WOOD);
    let pad = Mesh::new(&pad.points, &pad.faces, &pad.mats);
    let mut hole = yard(|y| {
        y.floor(-3.0, 3.0, -4.0, 4.0, TURF);
        y.floor(-3.0, 3.0, -40.0, -12.0, TURF);
    })
    .hole(V3::ZERO);
    hole.movers.push(Mover::rising(v3(0.0, 0.75, 0.0), 0.3, 1.0, pad));
    hole.cues.push(Cue::test(Area::ball(v3(0.0, 0.0, -7.0), 5.0), true, 1.3, 1.6));
    hole.cup = FAR;
    let mut s = Sim::new(Arc::new(hole), 1, true);
    hit(&mut s, 0, 0.0, 0.36);
    settle(&mut s);
    let at = s.balls[0].pos;
    assert!((-12.0..-4.0).contains(&at.z), "停在踏板上：{at:?}");
    s.advance(s.tick + 20 * HZ);
    assert!((s.balls[0].pos - at).len() < 0.01 && s.scene.lit[0].count == 1, "等了 20 秒還在：{:?}", s.balls[0]);
    hit(&mut s, 0, 0.0, 0.6);
    s.advance(s.tick + 4 * HZ);
    assert!(s.balls[0].pos.z < -12.0);
    let m = &s.hole.movers[0];
    assert!(m.pose(f64::from(s.tick) * DT, &s.scene).shift.y < 0.01, "球走了就沉回去");
}

#[test]
fn a_flat_fast_ball_skips_over_the_lake_and_a_slow_one_sinks() {
    let lake = |power: f64| {
        let mut s = open(
            |y| {
                y.floor(-3.0, 3.0, -4.0, 4.0, STONE);
                y.quad(v3(-9.0, -0.4, -4.0), v3(9.0, -0.4, -4.0), v3(9.0, -0.4, -54.0), v3(-9.0, -0.4, -54.0), LAKE);
                y.floor(-9.0, 9.0, -58.0, -54.0, TURF);
            },
            V3::ZERO,
            1,
        );
        hit(&mut s, 0, 0.0, power);
        s.advance(2);
        while s.balls[0].phase == Phase::Live && !s.balls[0].still() {
            s.advance(s.tick + 1);
        }
        let skips = s.events.iter().filter(|e| e.what == What::Kick && e.other == LAKE).count();
        (-s.balls[0].pos.z, skips, s.balls[0].phase)
    };
    let mut last = 0.0;
    for power in [0.45, 0.6, 0.75, 0.9, 1.0] {
        let (far, skips, phase) = lake(power);
        println!("力道 {power}：跳 {skips} 下，{far:.1} 公尺，{phase:?}");
        assert!(far > last && skips >= 2 && phase == Phase::Sunk);
        last = far;
    }
    assert!((30.0..45.0).contains(&last), "全力 {last} 公尺");
    // 太慢：第一下就沉了
    assert_eq!(lake(0.22).1, 0);
}

#[test]
fn a_launch_throws_everyone_on_the_pad_once() {
    let mut hole = yard(|y| y.floor(-20.0, 20.0, -40.0, 10.0, TURF)).hole(V3::ZERO);
    hole.zones.push(Zone::launch(v3(0.0, 0.0, -5.0), 1.5, v3(0.0, 8.0, -4.0), 1.5, 1.6));
    hole.cues.push(Cue::test(Area::ball(v3(0.0, 0.0, -5.0), 1.5), false, 1.6, 3.0));
    hole.cup = FAR;
    let mut s = Sim::new(Arc::new(hole), 2, false);
    put(&mut s, 1, v3(3.0, RADIUS, -5.0));
    hit(&mut s, 0, 0.0, 0.29);
    let mut high = [0.0_f64; 2];
    for _ in 0..6 * HZ {
        s.advance(s.tick + 1);
        for (h, b) in high.iter_mut().zip(&s.balls) {
            *h = h.max(b.pos.y);
        }
    }
    assert!(high[0] > 2.5, "飛了 {:.2} 公尺高", high[0]);
    assert!(high[1] < 0.2, "不在上面的沒事");
    assert_eq!(s.events.iter().filter(|e| e.what == What::Leave).count(), 1);
}

/// 大的引線還在燒的時候，小的點不著；燒完就可以了
#[test]
fn a_hushed_cue_waits_for_the_other_one() {
    let mut hole = yard(|y| y.floor(-20.0, 20.0, -40.0, 10.0, TURF)).hole(V3::ZERO);
    hole.cues.push(Cue::test(Area::ball(v3(0.0, 0.0, -2.0), 0.6), false, 3.0, 3.0));
    hole.cues.push(Cue::test(Area::ball(v3(0.0, 0.0, -5.0), 1.5), false, 1.0, 1.0).hushed(3.0));
    hole.cup = FAR;
    let mut s = Sim::new(Arc::new(hole), 1, false);
    hit(&mut s, 0, 0.0, 0.29);
    s.advance(3 * HZ);
    assert_eq!((s.scene.lit[0].count, s.scene.lit[1].count), (1, 0), "{:?}", s.balls[0].pos);
    // 停在上面不算，要再動一下
    s.add(Shot { tick: s.tick + HZ, seat: 0, yaw: 0.0, power: 0.05 });
    s.advance(6 * HZ);
    assert_eq!(s.scene.lit[1].count, 1);
}

/// 第一顆球割出來的路，第二顆球滾得比較遠
#[test]
fn a_mown_path_is_faster() {
    let mut hole = yard(|y| y.floor(-10.0, 10.0, -10.0, 10.0, RICE)).hole(v3(0.0, 0.0, 9.0));
    hole.crop = Some(Crop::test(10.0, 1.0));
    hole.cup = FAR;
    let mut s = Sim::new(Arc::new(hole), 2, false);
    let far = [0, 1].map(|seat| {
        hit(&mut s, seat, 0.0, 0.6);
        settle(&mut s);
        9.0 - s.balls[usize::from(seat)].pos.z
    });
    println!("割稻子 {:.1} 公尺，走割過的 {:.1} 公尺", far[0], far[1]);
    assert!(far[0] > 3.0 && far[1] > far[0] * 1.5);
    let cut: u32 = s.scene.mown.iter().map(|w| w.count_ones()).sum();
    assert!(cut > 20);
}

/// 手氣：大約一半會中，電腦看不到
#[test]
fn luck_is_even_and_hidden_from_bots() {
    let block = |lo: V3, hi: V3| {
        let mut y = Yard::default();
        y.block(lo, hi, WOOD);
        Mesh::new(&y.points, &y.faces, &y.mats)
    };
    let door = Mover::rising(v3(0.0, 3.0, 0.0), 0.3, 1.0, block(v3(-1.0, 0.0, -6.2), v3(1.0, 1.0, -6.0))).lucky(0b0110);
    let mut hole = yard(|y| y.floor(-3.0, 3.0, -8.0, 4.0, TURF)).hole(V3::ZERO);
    hole.movers.push(door);
    hole.cues.push(Cue::test(Area::ball(v3(0.0, 0.0, -2.0), 0.6), false, 1.3, 1.6));
    let hole = Arc::new(hole);
    let mut open = 0;
    for tick in 0..2000 {
        let mut s = Sim::new(Arc::clone(&hole), 1, false);
        s.scene.touch(&hole, tick + 1, &[(0, v3(0.0, 0.1, -2.0), 2.0)]);
        let t = f64::from(tick + 1) * DT + 0.8;
        let up = |s: &Sim| s.hole.movers[0].pose(t, &s.scene).shift.y > 2.9;
        open += u32::from(up(&s));
        // 之後才碰到的看不到，已經碰到的看得到
        s.scene.blind = tick + 2;
        assert_eq!(up(&s), s.scene.lit[0].luck() == 1 || s.scene.lit[0].luck() == 2);
        s.scene.blind = tick + 1;
        assert!(!up(&s));
    }
    assert!((900..1100).contains(&open), "2000 次開了 {open} 次");
}

/// 擲到聖筊：有球在就一直開著；沒擲到：很快就能再擲一次
#[test]
fn a_lucky_toss_holds_and_an_unlucky_one_can_be_tried_again() {
    let mut y = Yard::default();
    y.block(v3(-1.0, 0.0, -6.2), v3(1.0, 1.0, -6.0), WOOD);
    let door = Mover::rising(v3(0.0, 3.0, 0.0), 0.5, 4.0, Mesh::new(&y.points, &y.faces, &y.mats)).lucky(0b0110);
    let mut cue = Cue::test(Area::ball(V3::ZERO, 2.0), true, 4.5, 5.0).only(0b0110);
    cue.after(0b1001, 1.0);
    let mut hole = yard(|y| y.floor(-3.0, 3.0, -8.0, 4.0, TURF)).hole(V3::ZERO);
    hole.movers.push(door);
    hole.cues.push(cue);
    let (mut good, mut bad) = (0, 0);
    for seed in 0..60 {
        let mut scene = crate::course::Scene::new(&hole);
        let here = [(0, V3::ZERO, 1.0)];
        let from = 1000 + seed * 7;
        for tick in from..from + 20 * HZ {
            scene.touch(&hole, tick, &here);
        }
        // 一直有球在：擲到的那一次會撐到最後，沒擲到的一秒後就重擲
        let lit = scene.lit[0];
        assert!(lit.count >= 1 && lit.count <= 20);
        if matches!(lit.luck(), 1 | 2) {
            assert_eq!(lit.last, from + 20 * HZ - 1);
            good += 1;
        } else {
            bad += 1;
        }
    }
    assert!(good > 55 && bad < 5, "二十秒內幾乎都擲得到：{good}/{bad}");
}

/// 碰到開關、割過稻子之後，拿舊的狀態重算還是一樣
#[test]
fn the_scene_is_rewound_with_the_balls() {
    let mut s = pond(3.0, 0.75);
    let mut old = s.clone();
    s.advance(5 * HZ);
    for tick in (0..5 * HZ).step_by(37) {
        old.advance(tick);
        let mut again = old.clone();
        again.advance(5 * HZ);
        assert_eq!((again.balls[0], &again.scene), (s.balls[0], &s.scene));
    }
}

/// 風平常照時間吹，碰到開關也會吹；逆風剛好反過來
#[test]
fn a_cue_can_call_the_wind() {
    let gale =
        |with| Zone::gravity(ZoneKind::Field, V3::ZERO, 5.0, v3(0.0, 0.0, -3.0), 0.0).every(10.0, 0.2).also(4.0, with);
    let (tail, head) = (gale(true), gale(false));
    let mut hole = yard(|y| y.floor(-3.0, 3.0, -8.0, 4.0, TURF)).hole(V3::ZERO);
    hole.cues.push(Cue::test(Area::ball(V3::ZERO, 1.0), false, 4.0, 4.0));
    let mut scene = crate::course::Scene::new(&hole);
    assert!(tail.on(1.0, &scene) && !head.on(1.0, &scene));
    assert!(!tail.on(5.0, &scene) && head.on(5.0, &scene));
    scene.touch(&hole, 5 * HZ, &[(0, V3::ZERO, 1.0)]);
    assert!(tail.on(6.0, &scene) && !head.on(6.0, &scene));
    assert!(!tail.on(9.5, &scene) && head.on(9.5, &scene));
}
