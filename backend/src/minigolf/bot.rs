//! 電腦玩家：真的用物理試打很多種方向和力道，挑剩下的路最短、打歪一點也還行的那一種，再照個性打歪一點。
//!
//! 試打要花幾十毫秒，不能卡住房間：排給一條專用的執行緒慢慢算（`ask`），算好了房間再來拿。

use std::sync::{
    Arc, OnceLock,
    mpsc::{Sender, channel},
};

use golf::{Ball, Hole, Phase, Scene, Shot, Sim, V3, course::Way, sim::HZ};

use crate::party::Rng;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Persona {
    Master,
    Rookie,
    Strong,
    Steady,
}

pub const PERSONAS: [(Persona, &str); 4] = [
    (Persona::Steady, "穩穩推"),
    (Persona::Rookie, "推桿新手"),
    (Persona::Master, "果嶺大師"),
    (Persona::Strong, "蠻力王"),
];

/// 多會打
struct Skill {
    /// 方向偏幾弧度、力道偏幾成（標準差）
    aim: f64,
    push: f64,
    /// 試幾種打法、最好的幾種再細調、有機關的時候拿幾條路線去配時機
    tries: usize,
    polish: usize,
    timed: usize,
    /// 最好的幾種各多試幾次「打歪了會怎樣」：越多越不會選險招
    sure: usize,
    /// 力道再乘幾倍
    heavy: f64,
}

impl Persona {
    pub fn of_bot(name: &str, pid: u32) -> Self {
        PERSONAS
            .iter()
            .find(|(_, n)| name.starts_with(*n))
            .map_or(PERSONAS[pid as usize % PERSONAS.len()].0, |(p, _)| *p)
    }

    fn skill(self) -> Skill {
        let s = |aim, push, tries, polish, timed, sure, heavy| Skill { aim, push, tries, polish, timed, sure, heavy };
        match self {
            Persona::Master => s(0.007, 0.022, 56, 3, 4, 6, 1.0),
            Persona::Steady => s(0.018, 0.05, 40, 2, 3, 8, 1.0),
            Persona::Strong => s(0.022, 0.06, 36, 1, 2, 4, 1.12),
            Persona::Rookie => s(0.05, 0.12, 18, 0, 1, 3, 1.0),
        }
    }
}

/// 請電腦想一桿
pub struct Job {
    pub hole: Arc<Hole>,
    /// 第 `at` 步的球，和那時候的開關、稻田
    pub ball: Ball,
    pub scene: Scene,
    pub at: u32,
    /// 最早在第幾步打出去
    pub tick: u32,
    pub persona: Persona,
}

#[derive(Clone, Copy, Debug)]
pub struct Plan {
    pub tick: u32,
    pub yaw: f64,
    pub power: f64,
    /// 打的時候球應該在這裡；不在的話是被撞走了，要重想
    pub from: V3,
}

/// 打歪的情況各試幾次
const AGAIN: usize = 4;
/// 滾這麼久還沒停就不等了
const LONG: u32 = 13 * HZ;
/// 掉水裡、出界：白打一桿；算得比停在原地還糟，才不會老是選險招
const LOST: f64 = 9.0;
/// 怎麼打都還剩這麼多成：看看是不是要先去叫醒什麼
const NOWHERE: f64 = 0.6;
/// 機關動一輪分成幾個時機來試，一輪最多看幾秒
const MOMENTS: u32 = 12;
const ROUND: f64 = 12.0;

fn wait_until(hole: &Arc<Hole>, ball: Ball, scene: &Scene, at: u32, tick: u32) -> Sim {
    let mut sim = Sim::new(Arc::clone(hole), 1, false);
    sim.heard = u32::MAX;
    sim.tick = at;
    sim.balls[0] = ball;
    sim.scene.clone_from(scene);
    // 之後才擲的筊看不到結果
    sim.scene.blind = at + 1;
    sim.advance(tick);
    sim
}

/// 停著的球到第 `tick` 步會在哪裡：坐在車上的會跟著走
pub fn later(now: &Sim, ball: Ball, tick: u32) -> V3 {
    wait_until(&now.hole, ball, &now.scene, now.tick, tick).balls[0].pos
}

fn at_rest(job: &Job, tick: u32) -> Sim {
    wait_until(&job.hole, job.ball, &job.scene, job.at, tick)
}

/// 第 `tick` 步這樣打，最後離洞口還有多遠（沿著路線走）。停在車上的話，看車開到的地方裡最近的
pub fn try_shot(job: &Job, tick: u32, yaw: f64, power: f64) -> f64 {
    attempt(job, tick, yaw, power, false)
}

/// `bare`：當作沒有會動的機關
fn attempt(job: &Job, tick: u32, yaw: f64, power: f64, bare: bool) -> f64 {
    let mut sim = at_rest(job, tick);
    sim.bare = bare;
    let here = job.hole.ahead(sim.balls[0].pos).left;
    // 那時候剛好被機關碰著，打不出去：留在原地不能算比打歪好
    if !sim.balls[0].ready() {
        return here + LOST;
    }
    sim.add(Shot { tick, seat: 0, yaw, power });
    sim.advance(tick + 1);
    let mut best = f64::MAX;
    while sim.tick < tick + LONG {
        sim.advance(sim.tick + 20);
        let b = &sim.balls[0];
        match b.phase {
            Phase::Cup => return 0.0,
            Phase::Sunk | Phase::Out => return best.min(here + LOST),
            Phase::Live if b.still() => {
                best = best.min(2.0 + job.hole.ahead(b.pos).left);
                if bare || sim.settled(0) {
                    return best;
                }
            }
            _ => {}
        }
    }
    // 還在滾：看滾到哪裡了
    best.min(4.0 + job.hole.ahead(sim.balls[0].pos).left)
}

/// 這樣打會不會碰到第 `cue` 個開關；會的話，停下來離洞口還有多遠
fn wakes(job: &Job, cue: usize, yaw: f64, power: f64) -> Option<f64> {
    let mut sim = at_rest(job, job.tick);
    let count = sim.scene.lit[cue].count;
    sim.add(Shot { tick: job.tick, seat: 0, yaw, power });
    while sim.tick < job.tick + LONG && matches!(sim.balls[0].phase, Phase::Tee | Phase::Live) {
        sim.advance(sim.tick + 20);
        if sim.balls[0].still() {
            break;
        }
    }
    let b = &sim.balls[0];
    (sim.scene.lit[cue].count > count && b.phase == Phase::Live).then(|| job.hole.ahead(b.pos).left)
}

fn yaw_to(from: V3, to: V3) -> f64 {
    let d = to - from;
    f64::atan2(-d.x, -d.z)
}

/// 平地滾 `d` 公尺大概要多大力
fn power_for(d: f64) -> f64 {
    ((2.0 * 3.0 * d).sqrt() / 13.4).clamp(0.04, 1.0)
}

/// 常態分布的亂數
fn normal(rng: &mut Rng) -> f64 {
    let sum: f64 = (0..6).map(|_| rng.range(-1.0, 1.0)).sum();
    sum / std::f64::consts::SQRT_2
}

/// 試過的一種打法
#[derive(Clone, Copy)]
struct Try {
    /// 剩多遠，等越久越吃虧
    score: f64,
    yaw: f64,
    power: f64,
    tick: u32,
}

/// 想一桿：先粗略試，最好的幾種再細調
pub fn think(job: &Job, rng: &mut Rng) -> Plan {
    let hole = &job.hole;
    let skill = job.persona.skill();
    let test = |yaw: f64, power: f64, tick: u32| {
        let left = try_shot(job, tick, yaw, power);
        Try { score: left + f64::from(tick - job.tick) / f64::from(HZ) * 0.2, yaw, power, tick }
    };
    // 可以挑的時機：有會動的東西才需要等
    let round = hole.movers.iter().map(|m| m.period()).fold(0.0, f64::max).min(ROUND);
    let moment = |k: u32| job.tick + (round * f64::from(k) / f64::from(MOMENTS) * f64::from(HZ)) as u32;
    // 那個時候球在哪、可以瞄哪裡：路線上接下來的幾個點、洞口
    let look = |tick: u32| {
        let at = at_rest(job, tick).balls[0].pos;
        let way = hole.ahead(at);
        let start = hole.guide.iter().position(|g| (*g - way.next).len() < 1e-9).unwrap_or(hole.guide.len() - 1);
        (at, way, hole.guide[start..].iter().take(4).copied().collect::<Vec<V3>>())
    };
    let now = look(job.tick);
    // 停在車上：每個時機都在不一樣的地方
    let riding = round > 0.0 && (look(moment(1)).0 - now.0).len() > 0.02;
    let mut tries: Vec<Try> = Vec::new();
    if now.1.left < 14.0 {
        for off in [0.0, 0.025, -0.025] {
            tries.push(test(yaw_to(now.0, hole.cup) + off, power_for((hole.cup - now.0).flat() + 0.5), job.tick));
        }
    }
    // 跟路線隔著牆：不能對著洞口打，要四面八方找一條出去的路
    let astray = now.1.astray;
    let powers = [0.14, 0.22, 0.31, 0.4, 0.5, 0.62, 0.76, 0.92];
    let aim = |(at, _, marks): &(V3, Way, Vec<V3>), i: usize, rng: &mut Rng| {
        let mark = marks[if rng.chance(0.62) { 0 } else { rng.below(marks.len()) }];
        let spread = match i % 3 {
            _ if astray => 3.0,
            0 => 0.5,
            _ => 0.14,
        };
        let near = power_for((mark - *at).flat() + 0.6);
        let power = if i.is_multiple_of(4) && !astray {
            near * rng.range(0.8, 1.35)
        } else {
            powers[i % powers.len()] * rng.range(0.88, 1.12)
        };
        (yaw_to(*at, mark) + normal(rng) * spread, power.clamp(0.05, 1.0))
    };
    if round > 0.0 && !riding {
        // 先當作機關不存在，找出好的路線，再挑過得去的時機
        let mut lines: Vec<(f64, f64, f64)> = (0..skill.tries)
            .map(|i| {
                let (yaw, power) = aim(&now, i, rng);
                (attempt(job, job.tick, yaw, power, true), yaw, power)
            })
            .collect();
        lines.sort_by(|a, b| a.0.total_cmp(&b.0));
        for &(_, yaw, power) in lines.iter().take(skill.timed) {
            tries.extend((0..MOMENTS).map(|k| test(yaw, power, moment(k))));
        }
    }
    for i in 0..skill.tries {
        let wait = if round > 0.0 { moment(rng.below(MOMENTS as usize) as u32) } else { job.tick };
        let (yaw, power) = if riding { aim(&look(wait), i, rng) } else { aim(&now, i, rng) };
        tries.push(test(yaw, power, wait));
        if tries.last().is_some_and(|t| t.score < 1e-9) && i > skill.tries / 2 {
            break;
        }
    }
    let by_score = |a: &Try, b: &Try| a.score.total_cmp(&b.score);
    tries.sort_by(by_score);
    for k in 0..skill.polish.min(tries.len()) {
        let Try { score, yaw, power, tick } = tries[k];
        if score < 1e-9 {
            break;
        }
        for (dy, dp) in [
            (0.02, 1.0),
            (-0.02, 1.0),
            (0.05, 1.0),
            (-0.05, 1.0),
            (0.0, 1.07),
            (0.0, 0.93),
            (0.01, 1.15),
            (-0.01, 0.86),
        ] {
            tries.push(test(yaw + dy, (power * dp).clamp(0.03, 1.0), tick));
        }
    }
    // 只看最準的時候會選到「剛剛好才會進」的險招：最好的幾種照自己的準度多打幾次，比平均
    tries.sort_by(by_score);
    let miss = |t: &Try, rng: &mut Rng| {
        (t.yaw + normal(rng) * skill.aim, (t.power * skill.heavy * (1.0 + normal(rng) * skill.push)).clamp(0.03, 1.0))
    };
    let mut good: Vec<Try> = Vec::new();
    for t in tries {
        if good.len() == skill.sure {
            break;
        }
        if good.iter().all(|g| g.tick != t.tick || (g.yaw - t.yaw).abs() > 0.012 || (g.power - t.power).abs() > 0.02) {
            good.push(t);
        }
    }
    let best = good
        .iter()
        .map(|t| {
            let more: f64 = (0..AGAIN)
                .map(|_| {
                    let (yaw, power) = miss(t, rng);
                    test(yaw, power, t.tick).score
                })
                .sum();
            (more + t.score, t)
        })
        .min_by(|a, b| a.0.total_cmp(&b.0))
        .map_or(Try { score: 0.0, yaw: hole.yaw, power: 0.4, tick: job.tick }, |(_, t)| *t);
    // 逆風過不去的海：先把起風的開關敲醒
    let woken = (best.score > now.1.left * NOWHERE).then(|| {
        let from = now.0;
        let aims = hole.winds().flat_map(|(cue, at)| {
            [0.36, 0.5, 0.66]
                .into_iter()
                .flat_map(move |power| [0.0, 0.05, -0.05].map(|dy| (cue, yaw_to(from, at) + dy, power)))
        });
        aims.filter_map(|(cue, yaw, power)| {
            wakes(job, cue, yaw, power).map(|score| Try { score, yaw, power, tick: job.tick })
        })
        .min_by(by_score)
    });
    let best = woken.flatten().unwrap_or(best);
    let (yaw, power) = miss(&best, rng);
    Plan { from: at_rest(job, best.tick).balls[0].pos, tick: best.tick, yaw, power }
}

pub type Answer = Arc<OnceLock<Plan>>;

/// 排給專用的執行緒去想；測試裡直接算好，才不會跟假的時間打架
pub fn ask(job: Job) -> Answer {
    static QUEUE: OnceLock<Sender<(Job, Answer)>> = OnceLock::new();
    let slot = Answer::default();
    if cfg!(test) {
        let _ = slot.set(think(&job, &mut Rng::new()));
        return slot;
    }
    let queue = QUEUE.get_or_init(|| {
        let (tx, rx) = channel::<(Job, Answer)>();
        let spawned = std::thread::Builder::new().name("golf-bots".into()).spawn(move || {
            let mut rng = Rng::new();
            for (job, slot) in rx {
                // 房間已經不要了就不用算
                if Arc::strong_count(&slot) > 1 {
                    let _ = slot.set(think(&job, &mut rng));
                }
            }
        });
        if let Err(err) = spawned {
            tracing::error!(%err, "開不了高爾夫電腦玩家的執行緒");
        }
        tx
    });
    let _ = queue.send((job, Arc::clone(&slot)));
    slot
}
