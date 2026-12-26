use golf::{Ball, sim::PACKED};

use super::*;
use crate::party::{Outbox, Rng, SeatInfo, test_ctx};

struct Table {
    g: MiniGolf,
    seats: Vec<SeatInfo>,
    rng: Rng,
    now: Instant,
    out: Outbox,
    next: u32,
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
        Self { g, seats, rng, now, out, next: 1 }
    }

    fn with<R>(&mut self, f: impl FnOnce(&mut MiniGolf, &mut Ctx) -> R) -> R {
        self.out = Outbox::default();
        let mut ctx = test_ctx(self.now, &mut self.rng, &self.seats, &mut self.out);
        f(&mut self.g, &mut ctx)
    }

    fn wait(&mut self, ms: u64) {
        for _ in 0..ms.div_ceil(50) {
            self.now += Duration::from_millis(50);
            self.with(|g, ctx| g.tick(ctx));
        }
    }

    /// 只打第 `hole` 洞
    fn at_hole(&mut self, hole: usize) {
        self.g.list = vec![hole];
        self.g.hole = 0;
        self.with(|g, ctx| g.start_hole(ctx));
        self.wait(INTRO_TIME.as_millis() as u64);
        assert_eq!(self.g.stage, Stage::Play);
    }

    /// `late`：這一桿在路上走了幾毫秒
    fn shoot(&mut self, seat: usize, yaw: f64, power: f64, late: u64) {
        let tick = f64::from(self.g.tick_at(self.now - Duration::from_millis(late)));
        let id = self.next;
        self.next += 1;
        self.with(|g, ctx| g.act(seat, Action::Shoot { id, tick, yaw, power }, ctx)).unwrap();
        assert_eq!(self.g.seats[seat].ack, id);
    }

    fn rest(&mut self) {
        for _ in 0..700 {
            self.wait(50);
            if !self.g.moving() {
                return;
            }
        }
        panic!("球停不下來");
    }
}

fn solo() -> Options {
    Options { holes: 3, ..Options::default() }
}

#[test]
fn a_putt_counts_once() {
    let mut t = Table::new(2, 0, solo());
    t.at_hole(0);
    t.wait(500);
    let tee = t.g.sim.balls[0].pos;
    let yaw = t.g.sim.hole.yaw;
    t.shoot(0, yaw, 0.3, 80);
    assert_eq!(t.g.strokes(0), 1);
    // 球還在滾，再打一次不算
    t.wait(200);
    t.shoot(0, yaw, 0.9, 0);
    assert_eq!(t.g.strokes(0), 1);
    t.rest();
    assert_eq!((t.g.seats[0].strokes, t.g.seats[1].strokes), (1, 0));
    assert!((t.g.sim.balls[0].pos - tee).flat() > 1.0);
    assert_eq!(t.g.sim.balls[1].phase, Phase::Tee);
    t.shoot(0, yaw, 0.1, 0);
    t.rest();
    assert_eq!(t.g.seats[0].strokes, 2);
}

/// 瀏覽器拿到的 view 自己往前算，會跟伺服器算到一樣的地方
#[test]
fn the_browser_gets_to_the_same_place() {
    let mut t = Table::new(3, 0, solo());
    t.at_hole(0);
    let yaw = t.g.sim.hole.yaw;
    for round in 0..4 {
        for s in 0..3 {
            t.wait(130);
            t.shoot(s, yaw + 0.13 * s as f64 - 0.2 * f64::from(round), 0.25 + 0.2 * s as f64, 90);
        }
        // 送出去再讀回來
        let v: Value = serde_json::from_str(&t.g.view(Some(0), t.now).to_string()).unwrap();
        let mut sim = Sim::new(Arc::clone(&t.g.sim.hole), 3, true);
        sim.tick = v["base"]["tick"].as_u64().unwrap() as u32;
        for (ball, pack) in sim.balls.iter_mut().zip(v["base"]["balls"].as_array().unwrap()) {
            let n: [f64; PACKED] = std::array::from_fn(|i| pack[i].as_f64().unwrap());
            *ball = Ball::unpack(&n);
        }
        for s in v["shots"].as_array().unwrap() {
            let n = |i: usize| s[i].as_f64().unwrap();
            assert!(sim.add(Shot { tick: n(0) as u32, seat: n(1) as u8, yaw: n(2), power: n(3) }));
        }
        t.rest();
        sim.advance(t.g.sim.tick);
        for s in 0..3 {
            let off = (sim.balls[s].pos - t.g.sim.balls[s].pos).len();
            assert!(off < 1e-6, "座位 {s} 差了 {off} 公尺");
        }
    }
}

#[test]
fn late_shots_go_back_only_so_far() {
    let mut t = Table::new(1, 0, solo());
    t.at_hole(0);
    t.wait(1000);
    let now = t.g.tick_at(t.now);
    t.shoot(0, 0.0, 0.2, 200);
    assert_eq!(t.g.sim.pending()[0].tick, now - 48);
    let mut t = Table::new(1, 0, solo());
    t.at_hole(0);
    t.wait(1000);
    t.shoot(0, 0.0, 0.2, 5000);
    assert_eq!(t.g.sim.pending()[0].tick, t.g.sim.tick);
    assert!(t.g.sim.tick >= t.g.tick_at(t.now) - LAG - 12);
    // 時鐘快太多也不行
    let mut t = Table::new(1, 0, solo());
    t.at_hole(0);
    let far = f64::from(t.g.tick_at(t.now) + 9999);
    t.with(|g, ctx| g.act(0, Action::Shoot { id: 7, tick: far, yaw: 0.0, power: 0.2 }, ctx)).unwrap();
    assert_eq!(t.g.sim.pending()[0].tick, t.g.tick_at(t.now) + AHEAD);
}

/// 飛出球道、掉進水裡都是放回原位，只算打出去的那一桿
#[test]
fn a_lost_ball_costs_only_the_shot() {
    for (map, hole, lost) in [(MapId::Toys, 3, Phase::Out), (MapId::Pirate, 0, Phase::Sunk)] {
        let mut t = Table::new(1, 0, Options { map, ..solo() });
        t.at_hole(hole);
        let mut times = 0;
        for n in 1..=5 {
            let from = t.g.sim.balls[0].pos;
            t.shoot(0, t.g.sim.hole.yaw + 1.1 * f64::from(n), 1.0, 0);
            let mut gone = false;
            while t.g.moving() {
                t.wait(50);
                gone |= t.g.sim.balls[0].phase == lost;
            }
            assert_eq!(t.g.strokes(0), n);
            if gone {
                times += 1;
                assert!((t.g.sim.balls[0].pos - from).len() < 0.05, "沒有放回原位");
            }
        }
        assert!(times > 0, "這幾桿應該會有飛出去的");
    }
}

#[test]
fn running_out_of_strokes_or_time_scores_the_maximum() {
    let mut t = Table::new(2, 0, solo());
    t.at_hole(0);
    t.g.list = vec![0, 0];
    for _ in 0..MAX_STROKES {
        t.shoot(0, t.g.sim.hole.yaw + 3.0, 0.02, 0);
        t.rest();
    }
    assert!(t.g.seats[0].done && !t.g.seats[0].holed);
    assert_eq!(t.g.sim.balls[0].phase, Phase::Gone);
    let before = t.g.strokes(0);
    t.shoot(0, 0.0, 0.5, 0);
    assert_eq!(t.g.strokes(0), before);
    // 另一個人什麼都沒做，等到時間到
    let left = t.g.deadline.unwrap() - t.now;
    t.wait(left.as_millis() as u64 + 200);
    assert_eq!(t.g.stage, Stage::Hole);
    assert_eq!((t.g.seats[0].card[0], t.g.seats[1].card[0]), (FAILED, FAILED));
    // 都按了繼續就不用等
    for s in 0..2 {
        t.with(|g, ctx| g.act(s, Action::Ready, ctx)).unwrap();
    }
    assert_eq!((t.g.stage, t.g.hole), (Stage::Intro, 1));
}

/// 時間到的時候球還在滾：等它停，進了就算
#[test]
fn a_ball_still_rolling_at_the_buzzer_counts() {
    let mut t = Table::new(1, 0, solo());
    t.at_hole(0);
    let left = t.g.deadline.unwrap() - t.now;
    t.wait(left.as_millis() as u64 - 200);
    t.shoot(0, t.g.sim.hole.yaw, 0.5, 0);
    t.wait(400);
    assert_eq!(t.g.stage, Stage::Play);
    // 不能再打新的
    let n = t.g.strokes(0);
    t.rest();
    t.shoot(0, 0.0, 0.5, 0);
    assert_eq!(t.g.strokes(0), n);
    t.wait(300);
    assert_eq!(t.g.stage, Stage::End);
}

/// 選了幾洞就照哪些洞打
#[test]
fn the_list_follows_the_options() {
    let list = |holes| Table::new(1, 0, Options { holes, ..solo() }).g.list;
    assert_eq!(list(14), (0..14).collect::<Vec<_>>());
    assert_eq!(list(5), (9..14).collect::<Vec<_>>());
    assert_eq!(list(9), (0..9).collect::<Vec<_>>());
    for n in [3, 6] {
        let some = list(n);
        assert!(some.len() == usize::from(n) && some.is_sorted() && some.iter().all(|&h| h < FRONT), "{some:?}");
    }
    for holes in [3, 5, 6, 9, 14] {
        assert!(MiniGolf::check_options(Options { holes, ..solo() }).is_ok());
    }
    assert!(MiniGolf::check_options(Options { holes: 18, ..solo() }).is_err());
}

/// 走進後半場的第一洞：瀏覽器要換地圖檔（指紋也不一樣），開場多等一下
#[test]
fn the_back_half_is_another_place() {
    let mut t = Table::new(1, 0, Options { holes: 14, ..solo() });
    let wait = |t: &Table| t.g.next_at.unwrap() - t.g.stage_at;
    assert_eq!(wait(&t), INTRO_TIME);
    let version = t.with(|g, ctx| g.view(Some(0), ctx.now)["version"].clone());
    for (hole, same, long) in [(8, true, INTRO_TIME), (9, false, INTRO_TIME + MOVE_TIME), (10, false, INTRO_TIME)] {
        t.g.hole = hole;
        t.with(|g, ctx| g.start_hole(ctx));
        assert_eq!(wait(&t), long, "第 {} 洞", hole + 1);
        let now = t.with(|g, ctx| g.view(Some(0), ctx.now)["version"].clone());
        assert_eq!(now == version, same, "第 {} 洞", hole + 1);
        assert_eq!(t.g.sim.hole.name, t.g.map.holes[hole].name);
    }
    // 只打後半場的一開始就在那裡，不用多等
    let t = Table::new(1, 0, Options { holes: 5, ..solo() });
    assert_eq!(wait(&t), INTRO_TIME);
}

#[test]
fn someone_who_leaves_gets_a_stand_in() {
    let mut t = Table::new(2, 0, solo());
    t.at_hole(0);
    t.with(|g, ctx| g.presence(1, false, ctx));
    t.wait(12_000);
    assert!(t.g.strokes(1) > 0 && t.g.strokes(0) == 0);
}

/// 剩幾毫秒
fn left(t: &Table) -> u128 {
    t.g.deadline.unwrap().saturating_duration_since(t.now).as_millis()
}

/// 自己一個人（加電腦）打，手機切出去一下再回來：跟離開的時候一樣，時間沒少、沒有人替他打
#[test]
fn the_clock_stops_while_everyone_is_away() {
    for bots in [0, 2] {
        let mut t = Table::new(1, bots, solo());
        t.at_hole(1);
        t.shoot(0, 0.0, 0.2, 0);
        t.wait(1000);
        let (time, clock, ball) = (left(&t), t.g.clock(t.now), t.g.sim.balls[0].pos);
        t.with(|g, ctx| g.presence(0, false, ctx));
        t.wait(60_000);
        assert_eq!((t.g.stage, t.g.strokes(0), t.g.sim.balls[0].pos), (Stage::Play, 1, ball));
        t.with(|g, ctx| g.presence(0, true, ctx));
        assert_eq!((left(&t), t.g.clock(t.now)), (time, clock));
        t.wait(8000);
        assert!((t.g.sim.balls[0].pos - ball).len() > 0.0, "球繼續滾");
        assert!(left(&t) <= time - 8000);
    }
    // 一直沒回來：由電腦打完
    let mut t = Table::new(1, 0, solo());
    t.at_hole(1);
    t.with(|g, ctx| g.presence(0, false, ctx));
    t.wait(PAUSE.as_millis() as u64 - 100);
    assert_eq!((t.g.stage, t.g.strokes(0)), (Stage::Play, 0));
    t.wait(40_000);
    assert!(t.g.hole > 0 || t.g.stage != Stage::Play || t.g.strokes(0) > 0);
}

/// 大家都打完了，只剩斷線的人：時間縮短；他一回來就把時間還給他
#[test]
fn someone_who_comes_back_gets_the_time_back() {
    let mut t = Table::new(2, 0, solo());
    t.at_hole(1);
    (t.g.seats[0].strokes, t.g.seats[0].holed, t.g.seats[0].done) = (1, true, true);
    t.g.sim.balls[0].phase = Phase::Gone;
    let time = left(&t);
    t.with(|g, ctx| g.presence(1, false, ctx));
    t.wait(1000);
    assert!(left(&t) < 15_000, "打完的人不用等");
    t.with(|g, ctx| g.presence(1, true, ctx));
    t.wait(50);
    assert_eq!(left(&t), time - 1050);
}

#[test]
fn a_whole_match_ends_with_the_lowest_score() {
    let mut t = Table::new(0, 4, solo());
    for _ in 0..40_000 {
        t.wait(50);
        if t.g.finished() {
            break;
        }
    }
    assert!(t.g.finished());
    let best = t.g.seats.iter().map(Seat::total).min().unwrap();
    assert!(t.g.winners.iter().all(|&w| t.g.seats[w].total() == best));
    assert!(t.g.seats.iter().all(|s| s.card.len() == t.g.list.len()));
    // 下一局記得贏過幾次
    let again = MiniGolf::start(&solo(), Some(&t.g), &mut test_ctx(t.now, &mut t.rng, &t.seats, &mut t.out));
    assert_eq!((again.game, again.wins[&t.g.seats[t.g.winners[0]].pid]), (2, 1));
}

/// 人打完了就不等電腦：還在等纜車的電腦照剩下的路補桿數，不是記沒打完
#[test]
fn bots_cut_short_get_a_likely_score() {
    let mut t = Table::new(1, 3, solo());
    t.at_hole(7);
    (t.g.seats[0].strokes, t.g.seats[0].holed, t.g.seats[0].done) = (1, true, true);
    t.g.sim.balls[0].phase = Phase::Gone;
    let from = t.now;
    while t.g.stage == Stage::Play {
        t.wait(50);
    }
    assert!(t.now - from < BOTS_LEFT + GRACE + CLOSE_TIME);
    assert_eq!(t.g.seats[0].card, [1]);
    let par = t.g.par();
    for s in &t.g.seats[1..] {
        let n = s.card[0];
        assert!(if s.holed { n == s.strokes } else { n > s.strokes && n <= s.strokes + par }, "{} {n}", s.strokes);
    }
    assert!(t.g.seats[1..].iter().any(|s| !s.holed), "這一洞要等纜車，十幾秒打不完");
}

/// 小火車正在過的時候，不會把球放回鐵軌上又被撞走
#[test]
fn a_ball_waits_for_the_train_before_it_is_put_back() {
    let hole = &MapId::Toys.map().holes[3];
    let track = golf::v3(14.726, 0.36, -27.083);
    let round = hole.movers.iter().map(|m| m.period()).fold(0.0, f64::max);
    let mut waited = 0;
    for k in 0..40 {
        let mut sim = Sim::new(Arc::clone(hole), 1, true);
        sim.tick = (round * f64::from(k) / 40.0 * f64::from(HZ)) as u32;
        sim.balls[0] = Ball::at(track);
        sim.balls[0].phase = Phase::Out;
        let from = sim.tick;
        while sim.balls[0].phase != Phase::Live {
            sim.advance(sim.tick + 1);
            assert!(sim.tick < from + 8 * HZ, "一直沒放回來");
        }
        waited += u32::from(sim.tick > from + HZ);
        sim.advance(sim.tick + HZ);
        let b = &sim.balls[0];
        assert!(b.ready() && (b.pos - track).len() < 0.01, "放回去又被撞走：{b:?}");
    }
    assert!(waited > 0, "火車應該有剛好在過的時候");
}

/// 電腦玩家量遠近：在茶杯底下、跟洞口隔著杯壁的，不算快到了
#[test]
fn a_ball_behind_a_wall_is_not_close_to_the_cup() {
    let hole = &MapId::Lantern.map().holes[1];
    let under = hole.ahead(golf::v3(-23.8, 4.4, 0.9));
    assert!(under.astray && under.left > hole.ahead(hole.tee).left, "{under:?}");
    for map in MapId::ALL {
        for h in &map.map().holes {
            let near = h.ahead(h.cup + golf::v3(0.0, 0.1, 0.0));
            assert!(!h.ahead(h.tee).astray && !near.astray && near.left < 1.0, "{}", h.name);
        }
    }
}

/// 停在手足球小人的腳邊，每次剛停好又被踢走再滾回來：不用等它停，人和電腦都打得到
#[test]
fn a_ball_that_keeps_getting_kicked_can_be_hit() {
    let spot = golf::v3(-14.180910418124594, 0.7200000047683716, -18.12321655823498);
    let mut kicked = Ball::at(spot);
    kicked.phase = Phase::Live;

    let mut sim = Sim::new(Arc::clone(&MapId::Toys.map().holes[7]), 1, false);
    sim.heard = u32::MAX;
    sim.balls[0] = kicked;
    let mut ready = 0;
    for tick in 1..=25 * HZ {
        sim.advance(tick);
        ready += u32::from(tick > 13 * HZ && sim.balls[0].ready());
    }
    assert!(ready > 6 * HZ, "後面 12 秒只有 {} 秒可以打", ready / HZ);

    for _ in 0..4 {
        let mut t = Table::new(0, 1, Options { map: MapId::Toys, secs: 180, ..solo() });
        t.at_hole(7);
        t.g.sim.balls[0] = kicked;
        for _ in 0..500 {
            t.wait(50);
        }
        assert!(t.g.seats[0].strokes > 0, "25 秒都沒有出手：{:?}", t.g.sim.balls[0]);
    }
}

/// 每一洞電腦都打得進去，開著互撞也不會有球停不下來；`--nocapture` 看平均幾桿，調整標準桿用。
/// `GOLF=海盜灣7` 只打那一洞
#[test]
fn bots_can_finish_every_hole() {
    let only = std::env::var("GOLF").ok();
    let jobs: Vec<(MapId, usize)> = MapId::ALL
        .iter()
        .flat_map(|&m| (0..m.map().holes.len()).map(move |h| (m, h)))
        .filter(|(m, h)| only.as_ref().is_none_or(|o| format!("{}{}", m.map().name, h + 1).starts_with(o)))
        .collect();
    let late = std::sync::Mutex::new(Vec::new());
    std::thread::scope(|scope| {
        for (map, hole) in jobs {
            let late = &late;
            scope.spawn(move || {
                let began = std::time::Instant::now();
                let mut t = Table::new(0, 6, Options { map, collide: true, secs: 180, ..solo() });
                t.at_hole(hole);
                while t.g.stage == Stage::Play {
                    t.wait(50);
                }
                let cards: Vec<u8> = t.g.seats.iter().map(|s| s.card[0]).collect();
                let h = &t.g.map.holes[hole];
                println!(
                    "{} {} {}：標準桿 {}，{cards:?}，{:.0} 秒",
                    t.g.map.name,
                    hole + 1,
                    h.name,
                    h.par,
                    began.elapsed().as_secs_f32()
                );
                assert!(cards.iter().filter(|&&n| n < FAILED).count() >= 3, "{} 太難了：{cards:?}", h.name);
                for (s, b) in t.g.seats.iter().zip(&t.g.sim.balls) {
                    if !(s.holed || s.strokes >= MAX_STROKES) {
                        late.lock().unwrap().push(format!("{} {} 桿 {b:?}", h.name, s.strokes));
                    }
                }
            });
        }
    });
    // 三百多人裡面偶爾有一個一直被撞開，正常；多了就是有球停不下來
    let late = late.into_inner().unwrap();
    assert!(late.len() <= 4, "時間到了還沒打完：{late:#?}");
}
