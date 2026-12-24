//! 十秒大亂鬥（派對房間，房間本身見 `party.rs`）。1～10 人，可以加電腦。
//!
//! 一連串十秒左右的小遊戲（`Kind`，15 種），每一局抽幾種不重複的。每一關：說明（`INTRO_TIME`）→ 大家同時玩 → 看名次。
//! - 每一關照名次給分（`RANK_POINTS`），一樣好的同名次，沒完成的 0 分，最後一關加倍。總分最高的贏。
//! - 一個人玩沒有名次，改成照成績拿金、銀、銅牌（`medal`）。
//!
//! 反應快慢差的是毫秒，不能讓網路快的人佔便宜：題目開始時才整份送出去，成績由用戶端自己量、玩完再回報。
//! 伺服器只檢查合不合理（`check`）：不能比「開始到現在」還久、不能快到不像人、連打不能超過人的極限。
//! 答案跟著題目一起送（按下去馬上要知道對錯），所以擋不住存心改程式的人，這款是給朋友鬧著玩的。
//! 變色就按的「變色」是伺服器到時候才發事件，沒辦法先知道什麼時候變。
//!
//! 電腦玩家每一關開始時就先抽好成績（`plan_bots`），照著成績的時間「完成」。

use std::{
    collections::HashMap,
    sync::{Arc, LazyLock},
    time::Duration,
};

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tokio::time::Instant;

use crate::{
    AppState,
    party::{Ctx, Parties, PartyGame, Rng, To, shuffle},
};

const INTRO_TIME: Duration = Duration::from_millis(3200);
const RESULT_TIME: Duration = Duration::from_millis(5000);
/// 全部的人都玩完，再等一下才公布（最後一個人才看得到自己的成績）
const SETTLE_TIME: Duration = Duration::from_millis(700);
/// 時間到之後多等一下，網路慢的人成績才送得到
const GRACE: Duration = Duration::from_millis(1200);
/// 用戶端量的時間最多可以比伺服器看到的少多少（題目送過去、成績送回來的時間）
const MAX_LAG_MS: u32 = 2500;

/// 第一名、第二名…的分數；第八名以後都是 1 分
pub const RANK_POINTS: [u32; 8] = [10, 8, 6, 5, 4, 3, 2, 1];
pub const ROUND_CHOICES: [u8; 4] = [5, 8, 10, 15];

/// 找不一樣的：很像的兩個（前面簡單、後面難）
const LOOKALIKES: [(&str, &str); 16] = [
    ("😀", "😆"),
    ("🐭", "🐹"),
    ("🍎", "🍅"),
    ("🌳", "🌲"),
    ("🙂", "🙃"),
    ("🔒", "🔓"),
    ("🚗", "🚙"),
    ("🐶", "🐻"),
    ("日", "曰"),
    ("未", "末"),
    ("己", "已"),
    ("土", "士"),
    ("大", "太"),
    ("人", "入"),
    ("午", "牛"),
    ("晴", "睛"),
];
/// 數數看：要數的和混在裡面的
const COUNTED: [(&str, &str); 6] = [("🐔", "🦆"), ("🍓", "🍒"), ("🐟", "🐠"), ("⭐", "🌙"), ("🍙", "🍘"), ("🐝", "🦋")];

/// （填空的成語, 答案, 三個錯的）
static IDIOMS: LazyLock<Vec<(&'static str, &'static str, Vec<String>)>> = LazyLock::new(|| {
    include_str!("tenseconds_idioms.txt")
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty() && !l.starts_with('#'))
        .filter_map(|l| {
            let mut parts = l.split('|');
            Some((parts.next()?, parts.next()?, parts.next()?.chars().map(String::from).collect()))
        })
        .collect()
});

#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Kind {
    Reaction,
    Mash,
    Math,
    Odd,
    Count,
    Stroop,
    Clock,
    Order,
    Memory,
    Arrows,
    Targets,
    More,
    Idiom,
    Rps,
    Needle,
}

pub const KINDS: [Kind; 15] = [
    Kind::Reaction,
    Kind::Mash,
    Kind::Math,
    Kind::Odd,
    Kind::Count,
    Kind::Stroop,
    Kind::Clock,
    Kind::Order,
    Kind::Memory,
    Kind::Arrows,
    Kind::Targets,
    Kind::More,
    Kind::Idiom,
    Kind::Rps,
    Kind::Needle,
];

/// 成績是什麼
#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
enum Unit {
    /// 花了幾毫秒，越少越好；答錯一次加 `penalty`
    Time,
    /// 按了幾下，越多越好
    Count,
    /// 差幾毫秒，越少越好
    Diff,
    /// 差千分之幾，越少越好
    Miss,
}

struct Spec {
    name: &'static str,
    how: &'static str,
    unit: Unit,
    /// 限時（毫秒）
    limit: u32,
    /// 答錯一次（記憶順序是少記一個）加幾毫秒
    penalty: u32,
    /// 快到不像人的界線；連打是最多幾下
    bound: u32,
    /// 厲害的人、慢慢來的人大概的成績：電腦玩家抽成績、一個人玩的獎牌都照這個
    good: f64,
    poor: f64,
}

impl Kind {
    fn spec(self) -> Spec {
        let s = |name, how, unit, limit, penalty, bound, good, poor| Spec {
            name,
            how,
            unit,
            limit,
            penalty,
            bound,
            good,
            poor,
        };
        use Unit::{Count, Diff, Miss, Time};
        match self {
            Kind::Reaction => s("變色就按", "變成綠色的瞬間按下去，太早按就出局", Time, 9000, 0, 90, 210.0, 470.0),
            Kind::Mash => s("手指暴走", "六秒內狂按，按越多下越好", Count, 6000, 0, 130, 54.0, 26.0),
            Kind::Math => s("快速心算", "選對的答案，答錯多算 1.5 秒", Time, 11000, 1500, 900, 4300.0, 9800.0),
            Kind::Odd => s("找不一樣的", "點出長得不一樣的那一個，連找三次", Time, 11000, 1000, 700, 3300.0, 9500.0),
            Kind::Count => s("數數看", "看清楚要數什麼，選對的數量", Time, 12000, 2000, 800, 4500.0, 11000.0),
            Kind::Stroop => {
                s("什麼顏色", "選字「看起來」的顏色，不是字寫的顏色", Time, 11000, 1000, 1000, 4600.0, 9500.0)
            }
            Kind::Clock => s("心裡的碼錶", "碼錶走到一半會不見，照指定的秒數按停", Diff, 10000, 0, 0, 60.0, 800.0),
            Kind::Order => s("照順序按", "從 1 開始照順序按到 12", Time, 12000, 500, 1500, 5600.0, 11000.0),
            Kind::Memory => s("記憶順序", "記住亮起來的順序，再照著按一次", Time, 13000, 4000, 500, 1900.0, 5200.0),
            Kind::Arrows => {
                s("方向感", "一般的箭頭照著按，打叉的箭頭按相反方向", Time, 11000, 700, 900, 4500.0, 9500.0)
            }
            Kind::Targets => s("打氣球", "氣球一個接一個冒出來，全部點破", Time, 11000, 0, 1200, 5200.0, 10000.0),
            Kind::More => s("哪邊比較多", "選星星比較多的那一邊", Time, 11000, 1500, 600, 3800.0, 9000.0),
            Kind::Idiom => s("成語填空", "選對的字把成語補完", Time, 11000, 1500, 800, 4300.0, 9800.0),
            Kind::Rps => s("故意輸給它", "看清楚是要贏還是要輸，再出拳", Time, 11000, 1000, 900, 5000.0, 10000.0),
            Kind::Needle => s("停在正中間", "指針來回跑，盡量停在正中間", Miss, 8000, 0, 0, 10.0, 170.0),
        }
    }
}

/// 出題：答案跟著題目一起送。`Value` 的格式見前端的 `tenseconds/types.ts`
fn make(kind: Kind, rng: &mut Rng) -> Value {
    let quiz = |questions: Vec<Value>| json!({ "questions": questions });
    match kind {
        Kind::Reaction => json!({}),
        Kind::Mash => json!({ "ms": 6000 }),
        Kind::Math => quiz((0..4).map(|level| math(level, rng)).collect()),
        Kind::Odd => {
            // 一關比一關大；前兩次從表情符號抽，最後一次是很像的字
            let rounds: Vec<Value> = [(4, 0, 8), (5, 0, 8), (6, 8, 16)]
                .into_iter()
                .map(|(size, lo, hi)| {
                    let (a, b) = LOOKALIKES[lo + rng.below(hi - lo)];
                    let (base, odd) = if rng.chance(0.5) { (a, b) } else { (b, a) };
                    json!({ "size": size, "base": base, "odd": odd, "at": rng.below(size * size) })
                })
                .collect();
            json!({ "rounds": rounds })
        }
        Kind::Count => {
            let mut icons: Vec<usize> = (0..COUNTED.len()).collect();
            shuffle(rng, &mut icons);
            quiz(
                (0..2)
                    .map(|q| {
                        let n = 6 + q * 3 + rng.below(5);
                        let (icon, other) = COUNTED[icons[q]];
                        let (options, answer) = near(n as i32, rng);
                        json!({
                            "icon": icon, "other": other, "n": n, "others": 5 + rng.below(6),
                            "seed": rng.below(100_000), "options": options, "answer": answer,
                        })
                    })
                    .collect(),
            )
        }
        Kind::Stroop => {
            let mut last = 9;
            quiz(
                (0..6)
                    .map(|_| {
                        // 連續兩題的答案不一樣，字和顏色也不一樣
                        let ink = (0..).map(|_| rng.below(4)).find(|&c| c != last).unwrap();
                        last = ink;
                        let word = (ink + 1 + rng.below(3)) % 4;
                        json!({ "word": word, "ink": ink, "answer": ink })
                    })
                    .collect(),
            )
        }
        Kind::Clock => json!({ "target": 4000 + 1000 * rng.below(4), "hideAt": 1800 }),
        Kind::Order => {
            let mut cells: Vec<u8> = (1..=12).collect();
            shuffle(rng, &mut cells);
            json!({ "cells": cells })
        }
        Kind::Memory => {
            let mut last = 9;
            let seq: Vec<usize> = (0..5)
                .map(|_| {
                    last = (0..).map(|_| rng.below(9)).find(|&c| c != last).unwrap();
                    last
                })
                .collect();
            json!({ "seq": seq, "stepMs": 520 })
        }
        Kind::Arrows => {
            let arrows: Vec<Value> =
                (0..8).map(|i| json!({ "dir": rng.below(4), "flip": i > 1 && rng.chance(0.45) })).collect();
            json!({ "arrows": arrows })
        }
        Kind::Targets => {
            let mut spots: Vec<[f64; 2]> = Vec::new();
            while spots.len() < 12 {
                let p = [rng.range(0.08, 0.92), rng.range(0.1, 0.9)];
                // 不要跟上一個黏在一起，不然連點兩下就好
                if spots.last().is_none_or(|q| (p[0] - q[0]).hypot(p[1] - q[1]) > 0.28) {
                    spots.push([(p[0] * 1000.0).round() / 1000.0, (p[1] * 1000.0).round() / 1000.0]);
                }
            }
            json!({ "spots": spots })
        }
        Kind::More => quiz(
            (0..5)
                .map(|i| {
                    let small = 5 + i * 2 + rng.below(4);
                    let big = small + 1 + rng.below(3);
                    let left_more = rng.chance(0.5);
                    let (left, right) = if left_more { (big, small) } else { (small, big) };
                    json!({
                        "left": left, "right": right, "seed": rng.below(100_000),
                        "answer": usize::from(!left_more),
                    })
                })
                .collect(),
        ),
        Kind::Idiom => {
            let mut order: Vec<usize> = (0..IDIOMS.len()).collect();
            shuffle(rng, &mut order);
            quiz(
                order[..4]
                    .iter()
                    .map(|&i| {
                        let (text, right, wrong) = &IDIOMS[i];
                        let mut options = wrong.clone();
                        options.push((*right).to_owned());
                        shuffle(rng, &mut options);
                        let answer = options.iter().position(|o| o == right);
                        json!({ "text": text, "options": options, "answer": answer })
                    })
                    .collect(),
            )
        }
        Kind::Rps => quiz(
            (0..6)
                .map(|_| {
                    // 0 石頭、1 剪刀、2 布：石頭贏剪刀、剪刀贏布、布贏石頭
                    let hand = rng.below(3);
                    let win = rng.chance(0.5);
                    let answer = if win { (hand + 2) % 3 } else { (hand + 1) % 3 };
                    json!({ "hand": hand, "win": win, "answer": answer })
                })
                .collect(),
        ),
        Kind::Needle => json!({ "period": 1100 + rng.below(500) }),
    }
}

/// 一個數字和三個很接近的錯答案，回傳（選項, 對的是第幾個）
fn near(n: i32, rng: &mut Rng) -> (Vec<i32>, usize) {
    let mut wrong: Vec<i32> = [-3, -2, -1, 1, 2, 3].into_iter().map(|d| n + d).filter(|&v| v >= 0).collect();
    shuffle(rng, &mut wrong);
    let mut options = wrong[..3].to_vec();
    options.push(n);
    shuffle(rng, &mut options);
    let answer = options.iter().position(|&o| o == n).unwrap_or(0);
    (options, answer)
}

fn math(level: usize, rng: &mut Rng) -> Value {
    let pick = |rng: &mut Rng, lo: i32, hi: i32| lo + rng.below((hi - lo + 1) as usize) as i32;
    let (text, n) = match level {
        0 => {
            let (a, b) = (pick(rng, 12, 39), pick(rng, 5, 29));
            (format!("{a} + {b}"), a + b)
        }
        1 => {
            let (a, b) = (pick(rng, 3, 9), pick(rng, 4, 9));
            (format!("{a} × {b}"), a * b)
        }
        2 => {
            let b = pick(rng, 13, 38);
            let a = b + pick(rng, 7, 45);
            (format!("{a} − {b}"), a - b)
        }
        _ => {
            let (a, b, c) = (pick(rng, 3, 9), pick(rng, 3, 8), pick(rng, 2, 15));
            (format!("{a} × {b} + {c}"), a * b + c)
        }
    };
    let (options, answer) = near(n, rng);
    json!({ "text": text, "options": options, "answer": answer })
}

/// 一關的成績；`total` 是排名用的（越小越好），None 是沒完成
#[derive(Clone, Copy, PartialEq, Debug)]
struct Outcome {
    value: u32,
    wrong: u32,
    total: Option<u32>,
}

const FAILED: Outcome = Outcome { value: 0, wrong: 0, total: None };

fn outcome(spec: &Spec, value: u32, wrong: u32) -> Outcome {
    let total = match spec.unit {
        Unit::Time => value + wrong * spec.penalty,
        Unit::Count => 10_000 - value.min(10_000),
        Unit::Diff | Unit::Miss => value,
    };
    Outcome { value, wrong, total: Some(total) }
}

/// 一個人玩：金牌、銀牌、銅牌的分數
fn medal(spec: &Spec, o: &Outcome) -> u32 {
    let Some(total) = o.total else { return 0 };
    let (good, poor) = match spec.unit {
        Unit::Count => (10_000.0 - spec.good, 10_000.0 - spec.poor),
        _ => (spec.good, spec.poor),
    };
    let at = (f64::from(total) - good) / (poor - good);
    match at {
        t if t <= 0.22 => 10,
        t if t <= 0.6 => 6,
        _ => 3,
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Options {
    /// 玩幾關
    pub rounds: u8,
}

impl Default for Options {
    fn default() -> Self {
        Self { rounds: 8 }
    }
}

#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
enum Stage {
    Intro,
    Play,
    Result,
    End,
}

const BOTS: [(&str, f64); 5] =
    [("手速怪", 0.88), ("慢半拍", 0.3), ("平常心", 0.6), ("臨時抱佛腳", 0.45), ("天選之人", 0.75)];

fn bot_skill(name: &str, pid: u32) -> f64 {
    BOTS.iter().find(|(n, _)| name.starts_with(n)).map_or(BOTS[pid as usize % BOTS.len()].1, |b| b.1)
}

#[derive(Clone, Copy, Default, Debug)]
struct Totals {
    wins: u32,
}

/// 電腦這一關的成績和什麼時候完成
#[derive(Clone, Copy, Debug)]
struct Plan {
    from: Instant,
    at: Instant,
    outcome: Outcome,
}

pub struct TenSeconds {
    options: Options,
    pids: Vec<u32>,
    names: Vec<String>,
    bots: Vec<bool>,
    online: Vec<bool>,
    skills: Vec<f64>,
    stage: Stage,
    kinds: Vec<Kind>,
    /// 第幾關（從 0 開始）
    round: usize,
    content: Value,
    play_at: Instant,
    /// 變色就按：什麼時候變色，`gone` 是發出去了
    go_at: Option<Instant>,
    gone: bool,
    deadline: Option<Instant>,
    next_at: Option<Instant>,
    results: Vec<Option<Outcome>>,
    plans: Vec<Option<Plan>>,
    /// 送出去的進度（0～100）
    progress: Vec<u8>,
    gained: Vec<u32>,
    scores: Vec<u32>,
    /// 每一關每個人的得分
    history: Vec<Vec<u32>>,
    winners: Vec<usize>,
    totals: HashMap<u32, Totals>,
    game: u32,
}

impl TenSeconds {
    fn n(&self) -> usize {
        self.pids.len()
    }

    fn kind(&self) -> Kind {
        self.kinds[self.round]
    }

    fn last_round(&self) -> bool {
        self.round + 1 == self.kinds.len()
    }

    fn intro(&mut self, ctx: &mut Ctx) {
        self.stage = Stage::Intro;
        self.content = Value::Null;
        self.results.fill(None);
        self.plans.fill(None);
        self.progress.fill(0);
        self.gained.fill(0);
        self.go_at = None;
        self.gone = false;
        self.deadline = None;
        self.next_at = Some(ctx.now + INTRO_TIME);
        ctx.changed();
    }

    fn play(&mut self, ctx: &mut Ctx) {
        let kind = self.kind();
        let spec = kind.spec();
        self.stage = Stage::Play;
        self.content = make(kind, ctx.rng);
        self.play_at = ctx.now;
        self.next_at = None;
        self.deadline = Some(ctx.now + Duration::from_millis(u64::from(spec.limit)) + GRACE);
        if kind == Kind::Reaction {
            self.go_at = Some(ctx.now + Duration::from_secs_f64(ctx.rng.range(1.6, 5.2)));
        }
        self.plan_bots(ctx);
        ctx.changed();
    }

    /// 電腦這一關的成績先抽好：照本事落在 `good`～`poor` 之間，再加一點運氣
    fn plan_bots(&mut self, ctx: &mut Ctx) {
        let kind = self.kind();
        let spec = kind.spec();
        let ms = |v: f64| Duration::from_millis(v.max(0.0) as u64);
        for s in 0..self.n() {
            if !self.bots[s] {
                continue;
            }
            let t = (1.0 - self.skills[s] + ctx.rng.range(-0.28, 0.28)).clamp(-0.1, 1.05);
            let raw = spec.good + (spec.poor - spec.good) * t;
            let wrong = if spec.penalty > 0 && ctx.rng.chance(0.12 + 0.25 * t.max(0.0)) { 1 } else { 0 };
            let failed = match kind {
                Kind::Reaction => ctx.rng.chance(0.07),
                _ => raw > f64::from(spec.limit),
            };
            // 從什麼時候開始算、什麼時候完成
            let (from, took) = match kind {
                Kind::Reaction => (self.go_at.unwrap_or(ctx.now), raw),
                Kind::Memory => (ctx.now + ms(5.0 * 520.0 + 600.0), raw),
                Kind::Mash => (ctx.now, f64::from(spec.limit)),
                Kind::Clock => (ctx.now, self.content["target"].as_f64().unwrap_or(5000.0) + raw),
                Kind::Needle => (ctx.now, ctx.rng.range(1200.0, 5200.0)),
                _ => (ctx.now, raw),
            };
            let result = if failed { FAILED } else { outcome(&spec, raw.round().max(1.0) as u32, wrong) };
            let at = if failed && kind == Kind::Reaction { from - ms(300.0) } else { from + ms(took) };
            self.plans[s] = Some(Plan { from, at, outcome: result });
        }
    }

    /// 用戶端回報的成績合不合理；太久、太快的時間會調回來或拒絕
    fn check(&self, value: u32, wrong: u32, now: Instant) -> Result<Outcome, String> {
        let kind = self.kind();
        let spec = kind.spec();
        let wrong = wrong.min(20);
        let elapsed = now.saturating_duration_since(self.play_at).as_millis() as u32;
        let value = match spec.unit {
            Unit::Count => {
                // 一秒按超過 22 下就不是人了
                if value > spec.bound || value > 22 + elapsed * 22 / 1000 {
                    return Err("這個手速不太像人類，不算".into());
                }
                value
            }
            Unit::Time => {
                let since = match (kind, self.go_at) {
                    (Kind::Reaction, _) if !self.gone => return Err("還沒變色，太早按了".into()),
                    (Kind::Reaction, Some(go)) => now.duration_since(go).as_millis() as u32,
                    _ => elapsed,
                };
                if value < spec.bound {
                    return Err("這個速度不太像人類，不算".into());
                }
                // 記憶順序是從輸入開始量，會比開始到現在少；其他的最多少一趟網路來回
                let least = if kind == Kind::Memory { 0 } else { since.saturating_sub(MAX_LAG_MS) };
                value.clamp(least.min(since), since)
            }
            Unit::Diff => value.min(spec.limit),
            Unit::Miss => value.min(1000),
        };
        Ok(outcome(&spec, value, wrong))
    }

    fn finish_seat(&mut self, seat: usize, result: Outcome, ctx: &mut Ctx) {
        self.results[seat] = Some(result);
        self.plans[seat] = None;
        self.show_progress(seat, 100, ctx);
        let done = (0..self.n()).all(|s| self.results[s].is_some() || (!self.bots[s] && !self.online[s]));
        if done && self.next_at.is_none() {
            self.next_at = Some(ctx.now + SETTLE_TIME);
        }
        ctx.changed();
    }

    /// 進度用事件送，不用每次重送 view
    fn show_progress(&mut self, seat: usize, at: u8, ctx: &mut Ctx) {
        if at > self.progress[seat] {
            self.progress[seat] = at;
            ctx.emit(To::All, json!({ "type": "progress", "seat": seat, "at": at }));
        }
    }

    fn show_results(&mut self, ctx: &mut Ctx) {
        let spec = self.kind().spec();
        let double = if self.last_round() { 2 } else { 1 };
        for s in 0..self.n() {
            let mine = self.results[s].get_or_insert(FAILED);
            let mine = *mine;
            self.gained[s] = if self.n() == 1 { medal(&spec, &mine) } else { 0 };
        }
        if self.n() > 1 {
            for s in 0..self.n() {
                let Some(total) = self.results[s].and_then(|r| r.total) else { continue };
                let ahead = self.results.iter().filter(|r| r.and_then(|r| r.total).is_some_and(|t| t < total)).count();
                self.gained[s] = RANK_POINTS[ahead.min(RANK_POINTS.len() - 1)];
            }
        }
        for s in 0..self.n() {
            self.gained[s] *= double;
            self.scores[s] += self.gained[s];
        }
        self.history.push(self.gained.clone());
        self.plans.fill(None);
        self.stage = Stage::Result;
        self.content = Value::Null;
        self.deadline = None;
        self.next_at = Some(ctx.now + RESULT_TIME);
        ctx.changed();
    }

    fn next(&mut self, ctx: &mut Ctx) {
        if !self.last_round() {
            self.round += 1;
            self.intro(ctx);
            return;
        }
        self.stage = Stage::End;
        self.next_at = None;
        let best = self.scores.iter().copied().max().unwrap_or(0);
        self.winners = (0..self.n()).filter(|&s| self.scores[s] == best).collect();
        if self.n() > 1 {
            for &w in &self.winners {
                self.totals.entry(self.pids[w]).or_default().wins += 1;
            }
            let who = self.winners.iter().map(|&w| self.names[w].as_str()).collect::<Vec<_>>().join("、");
            ctx.announce(To::All, format!("{who} 拿到 {best} 分，贏了這局！"), "ok");
        } else {
            ctx.announce(To::All, format!("{} 關玩完，拿到 {best} 分", self.kinds.len()), "ok");
        }
        ctx.changed();
    }
}

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Action {
    /// 玩完了：`value` 是時間、次數或誤差，`wrong` 是錯幾次
    Done { value: u32, wrong: u32 },
    /// 出局（變色就按太早按）
    Fail,
    /// 做到哪裡（0～100），給別人看
    Progress { at: u8 },
}

impl PartyGame for TenSeconds {
    const ID: &'static str = "tenseconds";
    const MIN_PLAYERS: usize = 1;
    const MAX_PLAYERS: usize = 10;
    const MAX_BOTS: usize = 9;
    const TICK: Duration = Duration::from_millis(50);
    const MSGS_PER_SEC: u32 = 30;

    type Options = Options;
    type Action = Action;

    fn rooms(state: &AppState) -> &Arc<Parties<Self>> {
        &state.tenseconds
    }

    fn check_options(options: Options) -> Result<Options, String> {
        if !ROUND_CHOICES.contains(&options.rounds) {
            return Err("只能玩 5、8、10 或 15 關".into());
        }
        Ok(options)
    }

    fn start(options: &Options, previous: Option<&Self>, ctx: &mut Ctx) -> Self {
        let n = ctx.seats.len();
        let mut kinds = KINDS.to_vec();
        shuffle(ctx.rng, &mut kinds);
        // 上一局最後玩的那幾種先往後放，連著玩比較不會重複
        if let Some(p) = previous {
            let recent = &p.kinds;
            kinds.sort_by_key(|k| recent.contains(k));
        }
        kinds.truncate(usize::from(options.rounds));
        shuffle(ctx.rng, &mut kinds);
        let mut game = Self {
            options: options.clone(),
            pids: ctx.seats.iter().map(|s| s.pid).collect(),
            names: ctx.seats.iter().map(|s| s.name.clone()).collect(),
            bots: ctx.seats.iter().map(|s| s.bot).collect(),
            online: ctx.seats.iter().map(|s| s.online).collect(),
            skills: ctx.seats.iter().map(|s| bot_skill(&s.name, s.pid)).collect(),
            stage: Stage::Intro,
            kinds,
            round: 0,
            content: Value::Null,
            play_at: ctx.now,
            go_at: None,
            gone: false,
            deadline: None,
            next_at: None,
            results: vec![None; n],
            plans: vec![None; n],
            progress: vec![0; n],
            gained: vec![0; n],
            scores: vec![0; n],
            history: Vec::new(),
            winners: Vec::new(),
            totals: previous.map(|p| p.totals.clone()).unwrap_or_default(),
            game: previous.map_or(1, |p| p.game + 1),
        };
        ctx.system(To::All, format!("第 {} 局開始：{} 關，最後一關分數加倍", game.game, options.rounds));
        game.intro(ctx);
        game
    }

    fn act(&mut self, seat: usize, action: Action, ctx: &mut Ctx) -> Result<(), String> {
        if self.stage != Stage::Play || self.results[seat].is_some() {
            // 時間到的同時送來的，不用跟玩家講
            ctx.quiet();
            return Ok(());
        }
        match action {
            Action::Done { value, wrong } => {
                let result = self.check(value, wrong, ctx.now)?;
                self.finish_seat(seat, result, ctx);
            }
            Action::Fail => self.finish_seat(seat, FAILED, ctx),
            Action::Progress { at } => {
                self.show_progress(seat, at.min(99), ctx);
                ctx.quiet();
            }
        }
        Ok(())
    }

    fn tick(&mut self, ctx: &mut Ctx) {
        let due = self.next_at.is_some_and(|t| ctx.now >= t);
        match self.stage {
            Stage::Intro if due => self.play(ctx),
            Stage::Play => {
                if !self.gone && self.go_at.is_some_and(|t| ctx.now >= t) {
                    self.gone = true;
                    // 從真的送出去的這一刻開始算，成績才不會比變色到現在還久
                    self.go_at = Some(ctx.now);
                    // 觀戰和還沒按的人一起變色；重連的人看 view 的 gone
                    ctx.emit(To::All, json!({ "type": "go" }));
                }
                for s in 0..self.n() {
                    let Some(plan) = self.plans[s] else { continue };
                    if ctx.now >= plan.at {
                        self.finish_seat(s, plan.outcome, ctx);
                    } else if plan.outcome.total.is_some() && ctx.now > plan.from {
                        let part = ctx.now.duration_since(plan.from).as_secs_f64()
                            / plan.at.duration_since(plan.from).as_secs_f64().max(0.001);
                        // 每 20% 送一次
                        self.show_progress(s, (part * 5.0) as u8 * 20, ctx);
                    }
                }
                if due || self.deadline.is_some_and(|d| ctx.now >= d) {
                    self.show_results(ctx);
                }
            }
            Stage::Result if due => self.next(ctx),
            _ => {}
        }
    }

    fn presence(&mut self, seat: usize, online: bool, ctx: &mut Ctx) {
        self.online[seat] = online;
        ctx.changed();
    }

    fn view(&self, seat: Option<usize>, now: Instant) -> Value {
        let ms = |t: Instant| t.saturating_duration_since(now).as_millis() as u64;
        let kind = self.kind();
        let spec = kind.spec();
        let shown = matches!(self.stage, Stage::Result | Stage::End);
        let seats: Vec<Value> = (0..self.n())
            .map(|s| {
                // 別人的成績公布時才看得到，自己的完成就看得到
                let result = self.results[s].filter(|_| shown || seat == Some(s)).map(
                    |r| json!({ "value": r.value, "wrong": r.wrong, "total": r.total, "failed": r.total.is_none() }),
                );
                json!({
                    "online": self.online[s],
                    "done": self.results[s].is_some(),
                    "progress": self.progress[s],
                    "result": result,
                    "gained": self.gained[s],
                    "score": self.scores[s],
                    "wins": self.totals.get(&self.pids[s]).map_or(0, |t| t.wins),
                })
            })
            .collect();
        json!({
            "stage": self.stage,
            "game": self.game,
            "round": self.round + 1,
            "rounds": self.kinds.len(),
            "options": self.options,
            "you": seat,
            "task": {
                "kind": kind,
                "name": spec.name,
                "how": spec.how,
                "unit": spec.unit,
                "limit": spec.limit,
                "penalty": spec.penalty,
                "double": self.last_round(),
            },
            "content": self.content,
            "gone": self.gone,
            "seats": seats,
            // 說明、公布各剩多久；玩的時候倒數由用戶端照 limit 自己算（從收到題目開始）
            "nextIn": self.next_at.filter(|_| self.stage != Stage::Play).map(ms),
            "playedMs": (self.stage == Stage::Play).then(|| now.saturating_duration_since(self.play_at).as_millis() as u64),
            "history": if self.stage == Stage::End { Some(&self.history) } else { None },
            "played": self.kinds[..=self.round].iter().map(|k| k.spec().name).collect::<Vec<_>>(),
            "winners": self.winners,
        })
    }

    fn finished(&self) -> bool {
        self.stage == Stage::End
    }

    fn bot_name(n: usize) -> String {
        BOTS[(n - 1) % BOTS.len()].0.to_owned()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::party::{Outbox, SeatInfo, test_ctx};

    struct Table {
        g: TenSeconds,
        seats: Vec<SeatInfo>,
        rng: Rng,
        now: Instant,
    }

    impl Table {
        fn new(humans: usize, bots: usize, rounds: u8) -> Self {
            let seats: Vec<SeatInfo> = (0..humans + bots)
                .map(|i| {
                    let bot = i >= humans;
                    let name = if bot { TenSeconds::bot_name(i - humans + 1) } else { format!("P{i}") };
                    SeatInfo { pid: i as u32 + 1, name, bot, online: true }
                })
                .collect();
            let mut rng = Rng::new();
            let now = Instant::now();
            let mut out = Outbox::default();
            let g = TenSeconds::start(&Options { rounds }, None, &mut test_ctx(now, &mut rng, &seats, &mut out));
            Self { g, seats, rng, now }
        }

        fn with<R>(&mut self, f: impl FnOnce(&mut TenSeconds, &mut Ctx) -> R) -> (R, Vec<Value>) {
            let mut out = Outbox::default();
            let mut ctx = test_ctx(self.now, &mut self.rng, &self.seats, &mut out);
            let r = f(&mut self.g, &mut ctx);
            (r, out.events().iter().map(|e| e.1.clone()).collect())
        }

        fn wait(&mut self, ms: u64) -> Vec<Value> {
            self.now += Duration::from_millis(ms);
            self.with(|g, ctx| g.tick(ctx)).1
        }

        fn act(&mut self, seat: usize, action: Action) -> Result<(), String> {
            self.with(|g, ctx| g.act(seat, action, ctx)).0
        }

        /// 跳到第一關開始玩，指定玩哪一種
        fn play(&mut self, kind: Kind) {
            self.g.kinds[0] = kind;
            self.wait(INTRO_TIME.as_millis() as u64);
            assert_eq!(self.g.stage, Stage::Play);
        }
    }

    #[test]
    fn idioms_are_well_formed() {
        assert!(IDIOMS.len() >= 60, "{}", IDIOMS.len());
        for (text, right, wrong) in IDIOMS.iter() {
            assert_eq!(text.chars().count(), 4, "{text}");
            assert_eq!(text.matches('_').count(), 1, "{text}");
            assert_eq!((right.chars().count(), wrong.len()), (1, 3), "{text}");
            assert!(!wrong.iter().any(|w| w == right), "{text}");
        }
    }

    #[test]
    fn questions_have_exactly_one_right_answer() {
        let mut rng = Rng::new();
        for _ in 0..200 {
            for kind in KINDS {
                let c = make(kind, &mut rng);
                for q in c["questions"].as_array().into_iter().flatten() {
                    let answer = q["answer"].as_u64().unwrap() as usize;
                    if let Some(options) = q["options"].as_array() {
                        assert_eq!(options.len(), 4, "{kind:?}");
                        assert_eq!(options.iter().filter(|o| **o == options[answer]).count(), 1, "{q}");
                    }
                    match kind {
                        Kind::Count => assert_eq!(q["options"][answer], q["n"]),
                        Kind::More => assert_eq!(answer == 0, q["left"].as_u64() > q["right"].as_u64()),
                        Kind::Stroop => assert_ne!(q["word"], q["ink"]),
                        _ => {}
                    }
                }
                if kind == Kind::Odd {
                    for r in c["rounds"].as_array().unwrap() {
                        let size = r["size"].as_u64().unwrap();
                        assert!(r["at"].as_u64().unwrap() < size * size && r["base"] != r["odd"]);
                    }
                }
            }
        }
        // 出拳：0 石頭贏 1 剪刀、1 剪刀贏 2 布、2 布贏 0 石頭
        for q in make(Kind::Rps, &mut rng)["questions"].as_array().unwrap() {
            let (hand, answer) = (q["hand"].as_u64().unwrap(), q["answer"].as_u64().unwrap());
            let beats = (answer + 1) % 3 == hand;
            assert_eq!(beats, q["win"].as_bool().unwrap());
            assert_ne!(hand, answer);
        }
    }

    #[test]
    fn ranks_give_points_and_ties_share() {
        let mut t = Table::new(4, 0, 5);
        t.play(Kind::Math);
        t.wait(5000);
        t.act(0, Action::Done { value: 4000, wrong: 0 }).unwrap();
        t.act(1, Action::Done { value: 4000, wrong: 0 }).unwrap();
        // 比較快，但錯一題加 1.5 秒
        t.act(2, Action::Done { value: 3500, wrong: 1 }).unwrap();
        // 座位 3 沒完成
        assert_eq!(t.g.stage, Stage::Play);
        t.wait(20_000);
        assert_eq!(t.g.stage, Stage::Result);
        assert_eq!(t.g.gained, vec![10, 10, 6, 0]);
        // 最後一關加倍
        t.g.round = 4;
        t.g.results = vec![Some(FAILED); 4];
        t.g.results[3] = Some(outcome(&Kind::Math.spec(), 1000, 0));
        t.with(|g, ctx| g.show_results(ctx));
        assert_eq!(t.g.gained, vec![0, 0, 0, 20]);
        assert_eq!(t.g.scores, vec![10, 10, 6, 20]);
    }

    #[test]
    fn reaction_waits_for_green() {
        let mut t = Table::new(2, 0, 5);
        t.play(Kind::Reaction);
        assert!(t.act(0, Action::Done { value: 200, wrong: 0 }).is_err(), "還沒變色");
        assert!(!t.g.view(Some(0), t.now)["gone"].as_bool().unwrap());
        let mut events = Vec::new();
        for _ in 0..120 {
            events = t.wait(50);
            if !events.is_empty() {
                break;
            }
        }
        assert_eq!(events[0]["type"], "go");
        t.now += Duration::from_millis(260);
        assert!(t.act(0, Action::Done { value: 40, wrong: 0 }).is_err(), "40 毫秒不是人");
        // 說自己花的時間比變色到現在還久：照伺服器看到的算
        t.act(0, Action::Done { value: 900, wrong: 0 }).unwrap();
        assert_eq!(t.g.results[0].unwrap().value, 260);
        t.act(1, Action::Fail).unwrap();
        t.wait(SETTLE_TIME.as_millis() as u64);
        assert_eq!(t.g.gained, vec![10, 0]);
    }

    #[test]
    fn impossible_results_are_refused() {
        let mut t = Table::new(2, 0, 5);
        t.play(Kind::Mash);
        t.wait(3000);
        assert!(t.act(0, Action::Done { value: 100, wrong: 0 }).is_err(), "三秒按一百下");
        t.act(0, Action::Done { value: 40, wrong: 0 }).unwrap();
        let mut t = Table::new(2, 0, 5);
        t.play(Kind::Order);
        t.wait(9000);
        assert!(t.act(0, Action::Done { value: 300, wrong: 0 }).is_err());
        // 開始 9 秒後才說只花 2 秒：最多只扣網路延遲
        t.act(0, Action::Done { value: 2000, wrong: 0 }).unwrap();
        assert_eq!(t.g.results[0].unwrap().value, 9000 - MAX_LAG_MS);
    }

    #[test]
    fn results_stay_hidden_until_everyone_is_done() {
        let mut t = Table::new(3, 0, 5);
        assert!(t.g.view(None, t.now)["content"].is_null(), "說明的時候還看不到題目");
        t.play(Kind::Idiom);
        assert!(t.g.view(None, t.now)["content"]["questions"].is_array());
        t.wait(4000);
        t.act(1, Action::Done { value: 3777, wrong: 0 }).unwrap();
        assert_eq!(t.g.view(Some(1), t.now)["seats"][1]["result"]["value"], 3777);
        let v = t.g.view(Some(0), t.now);
        assert_eq!(v["seats"][1]["done"], true);
        assert!(!v.to_string().contains("3777"));
    }

    #[test]
    fn offline_players_do_not_hold_up_the_round() {
        let mut t = Table::new(2, 0, 5);
        t.play(Kind::Needle);
        t.with(|g, ctx| g.presence(1, false, ctx));
        t.wait(2000);
        t.act(0, Action::Done { value: 12, wrong: 0 }).unwrap();
        t.wait(SETTLE_TIME.as_millis() as u64);
        assert_eq!(t.g.stage, Stage::Result);
    }

    #[test]
    fn solo_gets_medals() {
        let spec = Kind::Math.spec();
        assert_eq!([4300, 7000, 11000].map(|v| medal(&spec, &outcome(&spec, v, 0))), [10, 6, 3]);
        let spec = Kind::Mash.spec();
        assert_eq!([60, 40, 10].map(|v| medal(&spec, &outcome(&spec, v, 0))), [10, 6, 3]);
        assert_eq!(medal(&spec, &FAILED), 0);
        let mut t = Table::new(1, 0, 5);
        t.play(Kind::Mash);
        t.wait(6000);
        t.act(0, Action::Done { value: 60, wrong: 0 }).unwrap();
        t.wait(SETTLE_TIME.as_millis() as u64);
        assert_eq!(t.g.scores, vec![10]);
    }

    #[test]
    fn bots_play_every_kind_and_skill_matters() {
        let (mut fast, mut slow) = (0, 0);
        for _ in 0..12 {
            let mut t = Table::new(0, 5, 15);
            for _ in 0..20_000 {
                if t.g.finished() {
                    break;
                }
                t.wait(100);
            }
            assert!(t.g.finished(), "{:?} 第 {} 關", t.g.stage, t.g.round);
            assert_eq!(t.g.history.len(), 15);
            // 每一關至少有人拿到第一名
            assert!(t.g.history.iter().all(|h| h.contains(&10) || h.contains(&20)), "{:?}", t.g.history);
            fast += t.g.scores[0];
            slow += t.g.scores[1];
        }
        assert!(fast > slow * 3 / 2, "手速怪 {fast}，慢半拍 {slow}");
    }

    #[test]
    fn next_game_prefers_new_kinds() {
        let mut t = Table::new(1, 1, 5);
        let old = t.g.kinds.clone();
        t.g.stage = Stage::End;
        let mut out = Outbox::default();
        let next = TenSeconds::start(
            &Options { rounds: 10 },
            Some(&t.g),
            &mut test_ctx(t.now, &mut t.rng, &t.seats, &mut out),
        );
        assert_eq!(next.kinds.len(), 10);
        assert!(!next.kinds.iter().any(|k| old.contains(k)), "還有沒玩過的就先玩沒玩過的");
    }
}
