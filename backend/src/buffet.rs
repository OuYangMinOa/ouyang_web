//! 吃不下了（派對房間，房間本身見 `party.rs`）。2～10 人，人不夠可以加電腦。
//!
//! 104 道菜，編號 1～104，每道有熱量（`calories`）。桌上四個桌子各先放一盤，每人手上 10 盤。
//! - 每一輪大家同時選一盤蓋著，都選好（或時間到）一起掀開，從編號小的開始上桌。
//! - 上桌：放到「最後一盤比自己小、而且最接近」的那一桌。那一桌已經有五盤的話，上第六盤的人要把前面五盤吃光，
//!   自己這盤變成那一桌的第一盤。
//! - 比四桌的最後一盤都小：自己選一桌吃光，再把這盤放上去。
//! - 十輪上完是一「攤」，吃進去的熱量累計。打固定攤數，或打到有人滿 66（`FULL`）為止，熱量最少的人贏（一樣少就一起贏）。
//! - 選菜有時限（預設 30 秒，可以不限），時間到或斷線由服務生代選（跟電腦一樣的算法）；選桌一律 15 秒。
//!
//! 隱藏資訊：每個人的 view 只有自己的手牌；還沒掀開之前，別人選了什麼看不到，只看得到選好了沒。
//! 電腦玩家只用看得到的牌（桌上的、這攤上過的、自己手上的）：對每一盤模擬幾十次「其他人隨便出」，挑平均吃最少的。

use std::{collections::HashMap, sync::Arc, time::Duration};

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tokio::time::Instant;

use crate::{
    AppState,
    party::{Ctx, Parties, PartyGame, Rng, To, shuffle},
};

/// 菜有幾道
pub const DISHES: u8 = 104;
pub const ROWS: usize = 4;
/// 每人幾盤
pub const HAND: usize = 10;
/// 一桌最多幾盤，再上一盤就要吃光
pub const ROW_MAX: usize = 5;
/// 「打到吃飽」的門檻
pub const FULL: u32 = 66;

/// 掀開之後停一下，讓大家看清楚誰出了什麼
const FLIP_TIME: Duration = Duration::from_millis(1500);
/// 一盤一盤上桌的間隔；吃光一桌的那盤停久一點
const PLACE_TIME: Duration = Duration::from_millis(850);
const EAT_TIME: Duration = Duration::from_millis(2100);
/// 選要吃哪一桌的時限
const TAKE_TIME: Duration = Duration::from_secs(15);
/// 一攤結束看成績的時間（真人都按「下一攤」就提早）
const DEAL_END_TIME: Duration = Duration::from_secs(12);
/// 斷線的人等這麼久就由服務生代選
const OFFLINE_WAIT: Duration = Duration::from_secs(4);
/// 電腦選一盤時模擬幾次
const SAMPLES: usize = 48;

pub const THINK_CHOICES: [u16; 4] = [0, 15, 30, 60];
pub const DEAL_CHOICES: [u8; 5] = [0, 1, 2, 3, 5];

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Options {
    /// 打幾攤；0 是打到有人滿 `FULL`
    pub deals: u8,
    /// 只用 1～（人數 × 10 + 4）號：每一盤都在場上，算得到
    pub tight: bool,
    /// 選菜的秒數，0 是不限
    pub think_secs: u16,
}

impl Default for Options {
    fn default() -> Self {
        Self { deals: 2, tight: false, think_secs: 30 }
    }
}

/// 一盤的熱量
pub fn calories(dish: u8) -> u32 {
    match dish {
        55 => 7,
        n if n % 11 == 0 => 5,
        n if n % 10 == 0 => 3,
        n if n % 5 == 0 => 2,
        _ => 1,
    }
}

pub fn row_calories(row: &[u8]) -> u32 {
    row.iter().map(|&d| calories(d)).sum()
}

/// 這盤該放哪一桌：最後一盤比它小、而且最接近的；都比它大就是 None（要自己選一桌吃）
pub fn row_for(rows: &[Vec<u8>], dish: u8) -> Option<usize> {
    (0..rows.len())
        .filter_map(|r| rows[r].last().filter(|&&last| last < dish).map(|&last| (last, r)))
        .max()
        .map(|(_, r)| r)
}

/// 熱量最少的那一桌（一樣少就盤數多的，免得等一下又被塞滿）
fn lightest_row(rows: &[Vec<u8>]) -> usize {
    (0..rows.len()).min_by_key(|&r| (row_calories(&rows[r]), std::cmp::Reverse(rows[r].len()))).unwrap_or(0)
}

/// 電腦的個性：`noise` 是判斷的隨機量，`greedy` 大的寧可現在吃一點、把難出的牌先丟掉
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Persona {
    Careful,
    Big,
    Counter,
    Whatever,
}

const BOT_PERSONAS: [(Persona, &str); 4] = [
    (Persona::Careful, "小鳥胃"),
    (Persona::Big, "大胃王"),
    (Persona::Counter, "熱量警察"),
    (Persona::Whatever, "隨便都好"),
];

impl Persona {
    fn noise(self) -> f64 {
        match self {
            Persona::Careful => 0.4,
            Persona::Big => 1.2,
            Persona::Counter => 0.1,
            Persona::Whatever => 2.6,
        }
    }

    fn of_bot(name: &str, pid: u32) -> Self {
        BOT_PERSONAS
            .iter()
            .find(|(_, n)| name.starts_with(*n))
            .map_or(BOT_PERSONAS[pid as usize % BOT_PERSONAS.len()].0, |(p, _)| *p)
    }

    /// 吃光一桌時偶爾說一句
    fn eats(self) -> &'static [&'static str] {
        match self {
            Persona::Careful => &["我真的吃不下了……", "可以打包嗎？"],
            Persona::Big => &["來來來，再加一份！", "這才前菜而已。"],
            Persona::Counter => &["這樣要跑操場二十圈。", "失算了，失算了。"],
            Persona::Whatever => &["喔，好啊，吃就吃。", "蛤？輪到我了？"],
        }
    }
}

#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
enum Stage {
    /// 大家同時選菜
    Choose,
    /// 掀開了，一盤一盤上桌
    Serve,
    /// 有人的菜比四桌都小，等他選一桌吃
    Take,
    /// 一攤結束，看成績
    DealEnd,
    End,
}

/// 剛上桌的那一盤，給用戶端播動畫
#[derive(Clone, Debug, Serialize)]
struct Placed {
    seat: usize,
    dish: u8,
    row: usize,
    /// 吃掉的那幾盤（沒吃是空的）
    eaten: Vec<u8>,
    calories: u32,
}

#[derive(Clone, Copy, Default, Debug)]
struct Totals {
    wins: u32,
}

pub struct Buffet {
    options: Options,
    pids: Vec<u32>,
    names: Vec<String>,
    bots: Vec<bool>,
    online: Vec<bool>,
    personas: Vec<Persona>,
    stage: Stage,
    /// 第幾攤、這攤第幾輪（從 1 開始）
    deal: u8,
    turn: u8,
    rows: Vec<Vec<u8>>,
    hands: Vec<Vec<u8>>,
    /// 這輪選的
    picks: Vec<Option<u8>>,
    /// 這攤已經亮過的菜（給電腦算還有哪些沒出現）
    seen: Vec<bool>,
    /// 掀開之後照編號排好的（座位, 菜），`step` 是下一盤要上的
    served: Vec<(usize, u8)>,
    step: usize,
    last: Option<Placed>,
    /// 這攤、整局吃進去的熱量
    deal_cal: Vec<u32>,
    total_cal: Vec<u32>,
    /// 每一攤的熱量，結算時列表
    history: Vec<Vec<u32>>,
    /// 上桌、看成績的下一步什麼時候
    next_at: Option<Instant>,
    deadline: Option<Instant>,
    /// 電腦（或代選）什麼時候選
    bot_at: Vec<Option<Instant>>,
    offline_since: Vec<Option<Instant>>,
    ready: Vec<bool>,
    winners: Vec<usize>,
    totals: HashMap<u32, Totals>,
    game: u32,
}

impl Buffet {
    fn n(&self) -> usize {
        self.pids.len()
    }

    /// 這局用到幾號
    fn top_dish(&self) -> u8 {
        if self.options.tight { (self.n() * HAND + ROWS) as u8 } else { DISHES }
    }

    fn start_deal(&mut self, ctx: &mut Ctx) {
        self.deal += 1;
        self.turn = 0;
        self.seen = vec![false; usize::from(DISHES) + 1];
        let mut deck: Vec<u8> = (1..=self.top_dish()).collect();
        shuffle(ctx.rng, &mut deck);
        let mut deck = deck.into_iter();
        self.rows = (0..ROWS).map(|_| deck.by_ref().take(1).collect()).collect();
        for row in &self.rows {
            self.seen[usize::from(row[0])] = true;
        }
        for hand in &mut self.hands {
            *hand = deck.by_ref().take(HAND).collect();
            hand.sort_unstable();
        }
        self.deal_cal.fill(0);
        self.last = None;
        self.start_turn(ctx);
    }

    fn start_turn(&mut self, ctx: &mut Ctx) {
        self.turn += 1;
        self.stage = Stage::Choose;
        self.picks.fill(None);
        self.served.clear();
        self.step = 0;
        self.next_at = None;
        self.deadline =
            (self.options.think_secs > 0).then(|| ctx.now + Duration::from_secs(u64::from(self.options.think_secs)));
        for s in 0..self.n() {
            self.bot_at[s] = self.bots[s].then(|| ctx.now + Duration::from_secs_f64(ctx.rng.range(0.8, 3.2)));
            if !self.online[s] {
                self.offline_since[s] = Some(ctx.now);
            }
        }
        ctx.changed();
    }

    fn pick(&mut self, seat: usize, dish: u8, ctx: &mut Ctx) {
        self.picks[seat] = Some(dish);
        self.bot_at[seat] = None;
        ctx.changed();
        if self.picks.iter().all(Option::is_some) {
            self.reveal(ctx);
        }
    }

    /// 都選好了：掀開，照編號排
    fn reveal(&mut self, ctx: &mut Ctx) {
        self.served = self.picks.iter().enumerate().filter_map(|(s, p)| p.map(|d| (s, d))).collect();
        self.served.sort_by_key(|&(_, d)| d);
        for &(s, d) in &self.served {
            self.hands[s].retain(|&h| h != d);
            self.seen[usize::from(d)] = true;
        }
        self.step = 0;
        self.last = None;
        self.stage = Stage::Serve;
        self.deadline = None;
        self.next_at = Some(ctx.now + FLIP_TIME);
        ctx.changed();
    }

    /// 上下一盤；全部上完就換下一輪
    fn serve_next(&mut self, ctx: &mut Ctx) {
        let Some(&(seat, dish)) = self.served.get(self.step) else {
            if usize::from(self.turn) >= HAND {
                self.end_deal(ctx)
            } else {
                self.start_turn(ctx)
            }
            return;
        };
        match row_for(&self.rows, dish) {
            Some(row) if self.rows[row].len() < ROW_MAX => {
                self.rows[row].push(dish);
                self.place(Placed { seat, dish, row, eaten: Vec::new(), calories: 0 }, ctx);
            }
            Some(row) => self.eat(seat, dish, row, ctx),
            None => {
                self.stage = Stage::Take;
                self.next_at = None;
                self.deadline = Some(ctx.now + TAKE_TIME);
                self.bot_at[seat] = self.bots[seat].then(|| ctx.now + Duration::from_secs_f64(ctx.rng.range(0.9, 1.7)));
                if !self.online[seat] {
                    self.offline_since[seat] = Some(ctx.now);
                }
                ctx.changed();
            }
        }
    }

    /// `seat` 吃光 `row`，自己那盤變成第一盤
    fn eat(&mut self, seat: usize, dish: u8, row: usize, ctx: &mut Ctx) {
        let eaten = std::mem::replace(&mut self.rows[row], vec![dish]);
        let cal = row_calories(&eaten);
        self.deal_cal[seat] += cal;
        self.total_cal[seat] += cal;
        if self.bots[seat] && ctx.rng.chance(0.35) {
            let lines = self.personas[seat].eats();
            let line = lines[ctx.rng.below(lines.len())];
            ctx.say(To::All, seat, line);
        }
        self.place(Placed { seat, dish, row, eaten, calories: cal }, ctx);
    }

    fn place(&mut self, placed: Placed, ctx: &mut Ctx) {
        let wait = if placed.eaten.is_empty() { PLACE_TIME } else { EAT_TIME };
        self.last = Some(placed);
        self.step += 1;
        self.stage = Stage::Serve;
        self.deadline = None;
        self.next_at = Some(ctx.now + wait);
        ctx.changed();
    }

    /// 選要吃哪一桌的人
    fn taker(&self) -> Option<usize> {
        (self.stage == Stage::Take).then(|| self.served.get(self.step).map(|&(s, _)| s)).flatten()
    }

    fn end_deal(&mut self, ctx: &mut Ctx) {
        self.history.push(self.deal_cal.clone());
        let most = self.total_cal.iter().copied().max().unwrap_or(0);
        let over = if self.options.deals == 0 { most >= FULL } else { self.deal >= self.options.deals };
        self.served.clear();
        self.step = 0;
        self.last = None;
        self.next_at = None;
        self.deadline = None;
        if over {
            self.finish(ctx);
            return;
        }
        self.stage = Stage::DealEnd;
        self.ready.fill(false);
        self.next_at = Some(ctx.now + DEAL_END_TIME);
        ctx.changed();
    }

    fn finish(&mut self, ctx: &mut Ctx) {
        self.stage = Stage::End;
        let least = self.total_cal.iter().copied().min().unwrap_or(0);
        self.winners = (0..self.n()).filter(|&s| self.total_cal[s] == least).collect();
        for &w in &self.winners {
            self.totals.entry(self.pids[w]).or_default().wins += 1;
        }
        let who = self.winners.iter().map(|&w| self.names[w].as_str()).collect::<Vec<_>>().join("、");
        ctx.announce(To::All, format!("{who} 只吃了 {least} 份熱量，贏了這局！"), "ok");
        ctx.changed();
    }

    fn everyone_ready(&self) -> bool {
        let humans: Vec<usize> = (0..self.n()).filter(|&s| !self.bots[s] && self.online[s]).collect();
        !humans.is_empty() && humans.iter().all(|&s| self.ready[s])
    }

    /// 選哪一盤平均吃最少：其他人各從沒看過的菜裡隨便出一盤，模擬 `SAMPLES` 次。只用 `seat` 看得到的東西
    fn best_dish(&self, seat: usize, noise: f64, rng: &mut Rng) -> u8 {
        let hand = &self.hands[seat];
        let mut unseen: Vec<u8> =
            (1..=self.top_dish()).filter(|&d| !self.seen[usize::from(d)] && !hand.contains(&d)).collect();
        let others = (self.n() - 1).min(unseen.len());
        let mut costs = vec![0.0; hand.len()];
        for _ in 0..SAMPLES {
            // 洗前面幾張就夠了
            for i in 0..others {
                let j = i + rng.below(unseen.len() - i);
                unseen.swap(i, j);
            }
            for (k, &mine) in hand.iter().enumerate() {
                let mut plays: Vec<u8> = unseen[..others].to_vec();
                plays.push(mine);
                plays.sort_unstable();
                let mut rows = self.rows.clone();
                for dish in plays {
                    let (row, eats) = match row_for(&rows, dish) {
                        Some(row) => (row, rows[row].len() >= ROW_MAX),
                        None => (lightest_row(&rows), true),
                    };
                    if eats {
                        let eaten = std::mem::replace(&mut rows[row], vec![dish]);
                        if dish == mine {
                            costs[k] += f64::from(row_calories(&eaten));
                        }
                    } else {
                        rows[row].push(dish);
                    }
                    if dish == mine {
                        break;
                    }
                }
            }
        }
        let mut best = (f64::INFINITY, hand[0]);
        for (k, &dish) in hand.iter().enumerate() {
            let score = costs[k] / SAMPLES as f64 + rng.range(0.0, noise.max(0.01));
            if score < best.0 {
                best = (score, dish);
            }
        }
        best.1
    }

    /// 替沒選的人選（電腦、斷線、時間到）
    fn auto_pick(&mut self, seat: usize, ctx: &mut Ctx) {
        let noise = if self.bots[seat] { self.personas[seat].noise() } else { 0.3 };
        let dish = self.best_dish(seat, noise, ctx.rng);
        self.pick(seat, dish, ctx);
    }

    fn auto_take(&mut self, ctx: &mut Ctx) {
        if let Some(&(seat, dish)) = self.served.get(self.step) {
            self.bot_at[seat] = None;
            self.eat(seat, dish, lightest_row(&self.rows), ctx);
        }
    }

    fn offline_too_long(&self, seat: usize, now: Instant) -> bool {
        !self.bots[seat]
            && !self.online[seat]
            && self.offline_since[seat].is_some_and(|t| now.duration_since(t) >= OFFLINE_WAIT)
    }
}

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Action {
    /// 選（或改選）這輪要出的菜
    Pick { dish: u8 },
    /// 菜比四桌都小時，選一桌吃光
    Take { row: usize },
    /// 看完這攤的成績了
    Ready,
}

impl PartyGame for Buffet {
    const ID: &'static str = "buffet";
    const MIN_PLAYERS: usize = 2;
    const MAX_PLAYERS: usize = 10;
    const MAX_BOTS: usize = 9;
    const TICK: Duration = Duration::from_millis(100);

    type Options = Options;
    type Action = Action;

    fn rooms(state: &AppState) -> &Arc<Parties<Self>> {
        &state.buffet
    }

    fn check_options(options: Options) -> Result<Options, String> {
        if !THINK_CHOICES.contains(&options.think_secs) {
            return Err("選菜時間只能選不限、15、30 或 60 秒".into());
        }
        if !DEAL_CHOICES.contains(&options.deals) {
            return Err("只能選打 1、2、3、5 攤，或打到有人吃飽".into());
        }
        Ok(options)
    }

    fn start(options: &Options, previous: Option<&Self>, ctx: &mut Ctx) -> Self {
        let n = ctx.seats.len();
        let mut game = Self {
            options: options.clone(),
            pids: ctx.seats.iter().map(|s| s.pid).collect(),
            names: ctx.seats.iter().map(|s| s.name.clone()).collect(),
            bots: ctx.seats.iter().map(|s| s.bot).collect(),
            online: ctx.seats.iter().map(|s| s.online).collect(),
            personas: ctx.seats.iter().map(|s| Persona::of_bot(&s.name, s.pid)).collect(),
            stage: Stage::Choose,
            deal: 0,
            turn: 0,
            rows: Vec::new(),
            hands: vec![Vec::new(); n],
            picks: vec![None; n],
            seen: Vec::new(),
            served: Vec::new(),
            step: 0,
            last: None,
            deal_cal: vec![0; n],
            total_cal: vec![0; n],
            history: Vec::new(),
            next_at: None,
            deadline: None,
            bot_at: vec![None; n],
            offline_since: vec![None; n],
            ready: vec![false; n],
            winners: Vec::new(),
            totals: previous.map(|p| p.totals.clone()).unwrap_or_default(),
            game: previous.map_or(1, |p| p.game + 1),
        };
        let ending = match options.deals {
            0 => format!("打到有人吃滿 {FULL} 份熱量"),
            d => format!("打 {d} 攤"),
        };
        ctx.system(To::All, format!("第 {} 局開始：{ending}，吃最少的人贏", game.game));
        game.start_deal(ctx);
        game
    }

    fn act(&mut self, seat: usize, action: Action, ctx: &mut Ctx) -> Result<(), String> {
        match action {
            Action::Pick { dish } => {
                if self.stage != Stage::Choose {
                    return Err("現在不能選菜".into());
                }
                if !self.hands[seat].contains(&dish) {
                    return Err("你手上沒有這盤菜".into());
                }
                self.pick(seat, dish, ctx);
            }
            Action::Take { row } => {
                if self.taker() != Some(seat) {
                    return Err("現在不是你選桌".into());
                }
                if row >= ROWS {
                    return Err("沒有這一桌".into());
                }
                let dish = self.served[self.step].1;
                self.eat(seat, dish, row, ctx);
            }
            Action::Ready => {
                if self.stage != Stage::DealEnd {
                    return Err("現在還不用按".into());
                }
                self.ready[seat] = true;
                if self.everyone_ready() {
                    self.start_deal(ctx);
                }
            }
        }
        Ok(())
    }

    fn tick(&mut self, ctx: &mut Ctx) {
        match self.stage {
            Stage::Choose => {
                let expired = self.deadline.is_some_and(|d| ctx.now >= d);
                for s in 0..self.n() {
                    if self.stage != Stage::Choose {
                        break;
                    }
                    if self.picks[s].is_some() {
                        continue;
                    }
                    if self.bot_at[s].is_some_and(|t| ctx.now >= t) || expired || self.offline_too_long(s, ctx.now) {
                        self.auto_pick(s, ctx);
                    }
                }
            }
            Stage::Serve => {
                if self.next_at.is_some_and(|t| ctx.now >= t) {
                    self.serve_next(ctx);
                }
            }
            Stage::Take => {
                let Some(s) = self.taker() else { return };
                if self.bot_at[s].is_some_and(|t| ctx.now >= t)
                    || self.deadline.is_some_and(|d| ctx.now >= d)
                    || self.offline_too_long(s, ctx.now)
                {
                    self.auto_take(ctx);
                }
            }
            Stage::DealEnd => {
                if self.next_at.is_some_and(|t| ctx.now >= t) || self.everyone_ready() {
                    self.start_deal(ctx);
                }
            }
            Stage::End => {}
        }
    }

    fn presence(&mut self, seat: usize, online: bool, ctx: &mut Ctx) {
        self.online[seat] = online;
        self.offline_since[seat] = (!online).then_some(ctx.now);
        ctx.changed();
    }

    fn view(&self, seat: Option<usize>, now: Instant) -> Value {
        let ms = |t: Instant| t.saturating_duration_since(now).as_millis() as u64;
        let seats: Vec<Value> = (0..self.n())
            .map(|s| {
                json!({
                    "online": self.online[s],
                    "chosen": self.picks[s].is_some(),
                    "deal": self.deal_cal[s],
                    "total": self.total_cal[s],
                    "ready": self.ready[s],
                    "wins": self.totals.get(&self.pids[s]).map_or(0, |t| t.wins),
                })
            })
            .collect();
        json!({
            "stage": self.stage,
            "game": self.game,
            "deal": self.deal,
            "turn": self.turn,
            "options": self.options,
            "you": seat,
            "rows": self.rows,
            "hand": seat.map(|s| &self.hands[s]),
            "picked": seat.and_then(|s| self.picks[s]).filter(|_| self.stage == Stage::Choose),
            "seats": seats,
            // 掀開之後才放：照編號排好的，step 是下一盤要上的
            "served": self.served.iter().map(|&(s, d)| json!({ "seat": s, "dish": d })).collect::<Vec<_>>(),
            "step": self.step,
            "last": self.last,
            "taker": self.taker(),
            "endsIn": self.deadline.map(ms),
            "nextIn": self.next_at.filter(|_| self.stage == Stage::DealEnd).map(ms),
            "history": self.history,
            "winners": self.winners,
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

    fn seats(n: usize, bots: usize) -> Vec<SeatInfo> {
        (0..n)
            .map(|i| {
                let bot = i >= n - bots;
                let name = if bot { Buffet::bot_name(i + 1) } else { format!("P{i}") };
                SeatInfo { pid: i as u32 + 1, name, bot, online: true }
            })
            .collect()
    }

    struct Table {
        g: Buffet,
        seats: Vec<SeatInfo>,
        rng: Rng,
        now: Instant,
    }

    impl Table {
        fn new(n: usize, bots: usize, options: Options) -> Self {
            let seats = seats(n, bots);
            let mut rng = Rng::new();
            let now = Instant::now();
            let mut out = Outbox::default();
            let g = Buffet::start(&options, None, &mut test_ctx(now, &mut rng, &seats, &mut out));
            Self { g, seats, rng, now }
        }

        fn with<R>(&mut self, f: impl FnOnce(&mut Buffet, &mut Ctx) -> R) -> R {
            let mut out = Outbox::default();
            let mut ctx = test_ctx(self.now, &mut self.rng, &self.seats, &mut out);
            f(&mut self.g, &mut ctx)
        }

        fn act(&mut self, seat: usize, action: Action) -> Result<(), String> {
            self.with(|g, ctx| g.act(seat, action, ctx))
        }

        fn wait(&mut self, d: Duration) {
            self.now += d;
            self.with(|g, ctx| g.tick(ctx));
        }

        /// 擺好桌面和手牌，直接從選菜開始
        fn rig(&mut self, rows: [&[u8]; ROWS], hands: &[&[u8]]) {
            self.g.rows = rows.iter().map(|r| r.to_vec()).collect();
            self.g.hands = hands.iter().map(|h| h.to_vec()).collect();
        }
    }

    fn opts() -> Options {
        Options { think_secs: 0, deals: 1, ..Options::default() }
    }

    #[test]
    fn calories_add_up() {
        assert_eq!([1, 5, 10, 11, 55, 100, 104].map(calories), [1, 2, 3, 5, 7, 3, 1]);
        // 104 盤的熱量總和是固定的
        assert_eq!((1..=DISHES).map(calories).sum::<u32>(), 171);
    }

    #[test]
    fn dishes_go_to_the_closest_smaller_row() {
        let rows = vec![vec![12], vec![37], vec![43, 50], vec![58]];
        assert_eq!(row_for(&rows, 14), Some(0));
        assert_eq!(row_for(&rows, 45), Some(1));
        assert_eq!(row_for(&rows, 51), Some(2));
        assert_eq!(row_for(&rows, 104), Some(3));
        assert_eq!(row_for(&rows, 3), None);
    }

    #[test]
    fn deals_ten_dishes_and_four_rows() {
        let t = Table::new(10, 0, opts());
        let mut all: Vec<u8> = t.g.hands.iter().chain(&t.g.rows).flatten().copied().collect();
        all.sort_unstable();
        assert_eq!(all, (1..=DISHES).collect::<Vec<_>>(), "10 人剛好用完 104 盤");
        let t = Table::new(3, 0, Options { tight: true, ..opts() });
        assert!(t.g.hands.iter().chain(&t.g.rows).flatten().all(|&d| d <= 34), "只用 1～34 號");
    }

    #[test]
    fn plays_a_turn_in_order_and_the_sixth_dish_eats_the_row() {
        let mut t = Table::new(3, 0, opts());
        t.rig([&[1, 2, 3, 4, 5], &[20], &[40], &[60]], &[&[6, 90], &[21, 91], &[7, 92]]);
        assert_eq!(t.act(0, Action::Pick { dish: 21 }).unwrap_err(), "你手上沒有這盤菜");
        t.act(0, Action::Pick { dish: 90 }).unwrap();
        t.act(0, Action::Pick { dish: 6 }).unwrap();
        t.act(1, Action::Pick { dish: 21 }).unwrap();
        assert_eq!(t.g.stage, Stage::Choose, "還有人沒選");
        t.act(2, Action::Pick { dish: 7 }).unwrap();
        assert_eq!(t.g.stage, Stage::Serve);
        assert_eq!(t.g.served, vec![(0, 6), (2, 7), (1, 21)]);
        assert!(t.act(0, Action::Pick { dish: 90 }).is_err(), "掀開之後不能改");
        t.wait(FLIP_TIME);
        // 6 是第一桌的第六盤：吃光 1～5（1+1+1+1+2）
        assert_eq!(t.g.total_cal, vec![6, 0, 0]);
        assert_eq!(t.g.rows[0], vec![6]);
        t.wait(PLACE_TIME);
        assert_eq!(t.g.step, 1, "吃光的那盤停久一點");
        t.wait(EAT_TIME - PLACE_TIME);
        assert_eq!(t.g.rows[0], vec![6, 7]);
        t.wait(PLACE_TIME);
        assert_eq!(t.g.rows[1], vec![20, 21]);
        t.wait(PLACE_TIME);
        assert_eq!((t.g.stage, t.g.turn), (Stage::Choose, 2));
        assert_eq!(t.g.hands, vec![vec![90], vec![91], vec![92]]);
    }

    #[test]
    fn too_small_dish_takes_a_row_of_choice() {
        let mut t = Table::new(2, 0, opts());
        t.rig([&[10, 11], &[20], &[55], &[60]], &[&[3, 90], &[70, 91]]);
        t.act(0, Action::Pick { dish: 3 }).unwrap();
        t.act(1, Action::Pick { dish: 70 }).unwrap();
        t.wait(FLIP_TIME);
        assert_eq!((t.g.stage, t.g.taker()), (Stage::Take, Some(0)));
        assert_eq!(t.act(1, Action::Take { row: 0 }).unwrap_err(), "現在不是你選桌");
        assert_eq!(t.act(0, Action::Take { row: 4 }).unwrap_err(), "沒有這一桌");
        t.act(0, Action::Take { row: 2 }).unwrap();
        assert_eq!(t.g.total_cal, vec![7, 0]);
        assert_eq!(t.g.rows[2], vec![3]);

        // 時間到：自動吃熱量最少的那一桌
        let mut t = Table::new(2, 0, opts());
        t.rig([&[10, 11], &[21], &[55], &[60]], &[&[3, 90], &[70, 91]]);
        t.act(0, Action::Pick { dish: 3 }).unwrap();
        t.act(1, Action::Pick { dish: 70 }).unwrap();
        t.wait(FLIP_TIME);
        t.wait(TAKE_TIME);
        assert_eq!(t.g.rows[1], vec![3]);
        assert_eq!(t.g.total_cal, vec![1, 0]);
    }

    #[test]
    fn views_hide_other_hands_and_picks() {
        let mut t = Table::new(3, 0, opts());
        t.rig([&[1], &[20], &[40], &[60]], &[&[77, 90], &[88, 91], &[99, 92]]);
        t.act(1, Action::Pick { dish: 88 }).unwrap();
        for seat in [Some(0), Some(2), None] {
            let v = t.g.view(seat, t.now);
            assert_eq!(v["seats"][1]["chosen"], true);
            assert!(v["picked"].is_null());
            assert!(v["served"].as_array().unwrap().is_empty());
            assert!(!v.to_string().contains("88"), "{v}");
        }
        assert_eq!(t.g.view(Some(1), t.now)["picked"], 88);
        assert!(t.g.view(None, t.now)["hand"].is_null());
        t.act(0, Action::Pick { dish: 77 }).unwrap();
        t.act(2, Action::Pick { dish: 99 }).unwrap();
        let v = t.g.view(None, t.now);
        assert_eq!(v["served"][1]["dish"], 88);
        assert!(!v.to_string().contains("91"));
    }

    #[test]
    fn timeouts_and_disconnects_pick_for_you() {
        let mut t = Table::new(2, 0, Options { think_secs: 15, ..opts() });
        t.act(0, Action::Pick { dish: t.g.hands[0][0] }).unwrap();
        t.with(|g, ctx| g.presence(1, false, ctx));
        t.wait(Duration::from_secs(3));
        assert_eq!(t.g.stage, Stage::Choose);
        t.wait(Duration::from_secs(1));
        assert_eq!(t.g.stage, Stage::Serve, "斷線 4 秒由服務生代選");

        let mut t = Table::new(2, 0, Options { think_secs: 15, ..opts() });
        t.wait(Duration::from_secs(14));
        assert_eq!(t.g.stage, Stage::Choose);
        t.wait(Duration::from_secs(1));
        assert_eq!(t.g.stage, Stage::Serve);
    }

    /// 只有電腦，跑到結束
    fn run(t: &mut Table) {
        for _ in 0..200_000 {
            if t.g.finished() {
                return;
            }
            t.wait(Duration::from_millis(500));
        }
        panic!("打不完：{:?} 第 {} 攤第 {} 輪", t.g.stage, t.g.deal, t.g.turn);
    }

    #[test]
    fn bots_finish_every_format() {
        for (n, deals) in [(2, 1), (5, 2), (10, 1), (4, 0)] {
            let mut t = Table::new(n, n, Options { deals, ..Options::default() });
            run(&mut t);
            assert!(!t.g.winners.is_empty());
            let least = t.g.total_cal.iter().min().unwrap();
            assert!(t.g.winners.iter().all(|&w| t.g.total_cal[w] == *least));
            for s in 0..n {
                assert_eq!(t.g.history.iter().map(|d| d[s]).sum::<u32>(), t.g.total_cal[s]);
            }
            if deals == 0 {
                assert!(*t.g.total_cal.iter().max().unwrap() >= FULL);
            } else {
                assert_eq!(t.g.history.len(), usize::from(deals));
            }
        }
    }

    #[test]
    fn careful_bots_eat_less_than_random_ones() {
        // 算得準的（noise 小）和幾乎亂出的（noise 很大）同桌，前者吃得少
        let (mut smart, mut random) = (0, 0);
        for _ in 0..12 {
            let mut t = Table::new(4, 4, Options { deals: 1, ..Options::default() });
            for s in 0..4 {
                t.g.personas[s] = if s % 2 == 0 { Persona::Counter } else { Persona::Whatever };
            }
            for _ in 0..200_000 {
                if t.g.finished() {
                    break;
                }
                // 亂出的人：隨便挑一張
                for s in [1, 3] {
                    if t.g.stage == Stage::Choose && t.g.picks[s].is_none() {
                        let dish = t.g.hands[s][t.rng.below(t.g.hands[s].len())];
                        t.act(s, Action::Pick { dish }).unwrap();
                    }
                }
                t.wait(Duration::from_millis(500));
            }
            smart += t.g.total_cal[0] + t.g.total_cal[2];
            random += t.g.total_cal[1] + t.g.total_cal[3];
        }
        assert!(smart < random, "會算的吃了 {smart}，亂出的吃了 {random}");
    }

    #[test]
    fn wins_carry_over() {
        let mut t = Table::new(2, 2, Options { deals: 1, ..Options::default() });
        run(&mut t);
        let winner = t.g.winners[0];
        let mut out = Outbox::default();
        let next = Buffet::start(&opts(), Some(&t.g), &mut test_ctx(t.now, &mut t.rng, &t.seats, &mut out));
        assert_eq!(next.game, 2);
        assert_eq!(next.view(None, t.now)["seats"][winner]["wins"], 1);
        assert_eq!(next.total_cal, vec![0, 0]);
    }
}
