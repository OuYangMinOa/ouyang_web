//! 鬼屋試膽（派對房間，房間本身見 `party.rs`）。2～10 人，人不夠可以加電腦。
//!
//! 一群人一起闖幾間鬼屋（預設 5 間），每走一步翻一張牌，翻完大家同時決定「再走一步」還是「回家」：
//! - 元寶：還在屋裡的人平分，分不完的留在走廊上。
//! - 鬼：五種鬼，每種三張。第一次遇到沒事，**第二次遇到同一種**，還在屋裡的人嚇到把這間撿的全部丟掉，這間結束，
//!   那張鬼牌也從此拿掉（之後這種鬼比較少）。
//! - 傳家寶：每間會混進一件，留在走廊上，只有「剛好一個人」回家時才帶得走。第一到三件值 5、第四件起值 10。
//! - 回家的人平分走廊上剩的元寶（分不完的繼續留著），把這間撿的存起來，之後不會再丟。
//! - 所有人都回家、或被嚇跑，就去下一間。全部走完元寶最多的贏，一樣多比傳家寶，再一樣就一起贏。
//!
//! 決定是同時的：還沒公布之前，別人選了什麼看不到，只看得到決定好了沒。牌堆的順序不會送出去，
//! 「下一張出事的機率」是照公開的牌算的。電腦玩家也只用公開資訊：比較「再走一步的期望值」和「現在回家」，個性不同膽量不同。

use std::{collections::HashMap, sync::Arc, time::Duration};

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tokio::time::Instant;

use crate::{
    AppState,
    party::{Ctx, Parties, PartyGame, Rng, To, shuffle},
};

/// 每間鬼屋的元寶牌
pub const GOLD: [u32; 15] = [1, 2, 3, 4, 5, 5, 7, 7, 9, 11, 11, 13, 14, 15, 17];
pub const GHOSTS: usize = 5;
/// 每種鬼幾張
pub const GHOST_COPIES: usize = 3;
pub const RELICS: usize = 5;

const GHOST_NAMES: [&str; GHOSTS] = ["紅衣小女孩", "殭屍", "虎姑婆", "水鬼", "魔神仔"];
const HOUSE_NAMES: [&str; 5] = ["廢棄古厝", "山中旅社", "停業戲院", "海邊別墅", "深夜學校"];

const ENTER_TIME: Duration = Duration::from_millis(2400);
/// 翻一張牌之後看多久才問要不要走
const CARD_TIME: Duration = Duration::from_millis(1500);
/// 公布誰回家
const CHOICE_TIME: Duration = Duration::from_millis(1900);
const BUST_TIME: Duration = Duration::from_millis(3600);
const HOUSE_END_TIME: Duration = Duration::from_secs(10);
const OFFLINE_WAIT: Duration = Duration::from_secs(4);

pub const THINK_CHOICES: [u16; 4] = [8, 12, 20, 40];
pub const HOUSE_CHOICES: [u8; 3] = [3, 4, 5];

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Options {
    /// 走幾間
    pub houses: u8,
    /// 每一步想多久
    pub think_secs: u16,
    /// 顯示下一張出事的機率
    pub show_odds: bool,
}

impl Default for Options {
    fn default() -> Self {
        Self { houses: 5, think_secs: 12, show_odds: true }
    }
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Card {
    Gold(u32),
    Ghost(usize),
    Relic(usize),
}

/// 走廊上的一張牌；`left` 是還留在上面的元寶（傳家寶是 1：還在，0：被帶走了）
#[derive(Clone, Copy, Debug)]
struct Laid {
    card: Card,
    left: u32,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
enum Stage {
    /// 走進新的一間
    Enter,
    /// 剛翻開一張牌
    Card,
    /// 大家同時決定
    Decide,
    /// 公布誰走誰留
    Choices,
    /// 第二次遇到同一種鬼
    Bust,
    HouseEnd,
    End,
}

/// 電腦的膽量：`fear` 大的把「可能丟掉的」看得比較重，`noise` 是隨機量
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Persona {
    Coward,
    Brave,
    Greedy,
    Monk,
}

const BOT_PERSONAS: [(Persona, &str); 4] =
    [(Persona::Coward, "膽小鬼"), (Persona::Brave, "不信邪"), (Persona::Greedy, "財迷"), (Persona::Monk, "廟公")];

impl Persona {
    /// （怕的程度, 隨機量）
    fn nerve(self) -> (f64, f64) {
        match self {
            Persona::Coward => (1.7, 0.6),
            Persona::Brave => (0.72, 1.2),
            Persona::Greedy => (0.9, 0.8),
            Persona::Monk => (1.12, 0.3),
        }
    }

    fn of_bot(name: &str, pid: u32) -> Self {
        BOT_PERSONAS
            .iter()
            .find(|(_, n)| name.starts_with(*n))
            .map_or(BOT_PERSONAS[pid as usize % BOT_PERSONAS.len()].0, |(p, _)| *p)
    }

    fn leaves(self) -> &'static [&'static str] {
        match self {
            Persona::Coward => &["我媽叫我回家吃飯！", "我、我先去外面等你們。"],
            Persona::Brave => &["無聊，走了。", "世界上沒有鬼啦，掰。"],
            Persona::Greedy => &["夠我買雞排了。", "見好就收！"],
            Persona::Monk => &["此地不宜久留。", "我感應到了，先走。"],
        }
    }

    fn screams(self) -> &'static [&'static str] {
        match self {
            Persona::Coward => &["啊啊啊啊啊！", "我就說不要來嘛！"],
            Persona::Brave => &["……剛剛那個是人扮的吧？", "我沒有怕，我只是腳滑。"],
            Persona::Greedy => &["我的元寶！", "等一下，錢掉了！"],
            Persona::Monk => &["符咒沒帶夠……", "失算，失算。"],
        }
    }
}

#[derive(Clone, Copy, Default, Debug)]
struct Totals {
    wins: u32,
}

pub struct Haunted {
    options: Options,
    pids: Vec<u32>,
    names: Vec<String>,
    bots: Vec<bool>,
    online: Vec<bool>,
    personas: Vec<Persona>,
    stage: Stage,
    next_at: Option<Instant>,
    deadline: Option<Instant>,
    /// 第幾間（從 1 開始）
    house: u8,
    /// 這局每間鬼屋的名字順序
    houses: Vec<usize>,
    /// 還沒翻的，最後面的先翻
    deck: Vec<Card>,
    path: Vec<Laid>,
    /// 每種鬼還剩幾張在用（嚇到人的那張會拿掉）
    ghosts_left: [usize; GHOSTS],
    /// 已經出現過的傳家寶（沒人帶走的就跟著那間鬼屋不見了）
    relic_order: Vec<usize>,
    /// 還在屋裡
    inside: Vec<bool>,
    /// 這一步的決定：true 是再走、false 是回家
    choices: Vec<Option<bool>>,
    /// 這間撿的（回家才算數）
    carry: Vec<u32>,
    /// 存起來的
    bank: Vec<u32>,
    relics: Vec<Vec<usize>>,
    /// 上一步每個人多拿的（翻到元寶、回家分到的），給用戶端飄數字
    gains: Vec<u32>,
    /// 這間鬼屋最後每個人帶走多少（被嚇跑是 0），公布成績用
    took: Vec<u32>,
    /// 被哪一種鬼嚇跑
    bust: Option<usize>,
    bot_at: Vec<Option<Instant>>,
    offline_since: Vec<Option<Instant>>,
    ready: Vec<bool>,
    winners: Vec<usize>,
    totals: HashMap<u32, Totals>,
    game: u32,
}

/// 第 `k` 件（從 0 算）傳家寶值多少
fn relic_value(k: usize) -> u32 {
    if k < 3 { 5 } else { 10 }
}

impl Haunted {
    fn n(&self) -> usize {
        self.pids.len()
    }

    fn insiders(&self) -> usize {
        self.inside.iter().filter(|&&i| i).count()
    }

    fn score(&self, seat: usize) -> u32 {
        self.bank[seat] + (0..self.relics[seat].len()).map(relic_value).sum::<u32>()
    }

    fn enter_house(&mut self, ctx: &mut Ctx) {
        self.house += 1;
        let mut deck: Vec<Card> = GOLD.iter().map(|&v| Card::Gold(v)).collect();
        for (g, &left) in self.ghosts_left.iter().enumerate() {
            deck.extend(std::iter::repeat_n(Card::Ghost(g), left));
        }
        deck.push(Card::Relic(self.relic_order[usize::from(self.house) - 1]));
        shuffle(ctx.rng, &mut deck);
        self.deck = deck;
        self.path.clear();
        self.inside.fill(true);
        self.choices.fill(None);
        self.carry.fill(0);
        self.gains.fill(0);
        self.took.fill(0);
        self.bust = None;
        self.stage = Stage::Enter;
        self.deadline = None;
        self.next_at = Some(ctx.now + ENTER_TIME);
        ctx.changed();
    }

    /// 往前走一步：翻一張牌
    fn step(&mut self, ctx: &mut Ctx) {
        let Some(card) = self.deck.pop() else {
            self.end_house(ctx);
            return;
        };
        self.choices.fill(None);
        self.gains.fill(0);
        self.deadline = None;
        self.stage = Stage::Card;
        self.next_at = Some(ctx.now + CARD_TIME);
        let left = match card {
            Card::Gold(v) => {
                let k = self.insiders() as u32;
                for s in 0..self.n() {
                    if self.inside[s] {
                        self.carry[s] += v / k;
                        self.gains[s] = v / k;
                    }
                }
                v % k
            }
            Card::Relic(_) => 1,
            Card::Ghost(g) => {
                if self.path.iter().any(|l| l.card == card) {
                    self.scare(g, ctx);
                }
                0
            }
        };
        self.path.push(Laid { card, left });
        ctx.changed();
    }

    /// 第二次遇到同一種鬼：還在屋裡的人這間全部丟掉
    fn scare(&mut self, ghost: usize, ctx: &mut Ctx) {
        self.stage = Stage::Bust;
        self.next_at = Some(ctx.now + BUST_TIME);
        self.bust = Some(ghost);
        self.ghosts_left[ghost] -= 1;
        let victims: Vec<usize> = (0..self.n()).filter(|&s| self.inside[s]).collect();
        let lost: u32 = victims.iter().map(|&s| self.carry[s]).sum();
        if let Some(&s) = victims.iter().find(|&&s| self.bots[s])
            && ctx.rng.chance(0.6)
        {
            let lines = self.personas[s].screams();
            let line = lines[ctx.rng.below(lines.len())];
            ctx.say(To::All, s, line);
        }
        let who = victims.iter().map(|&s| self.names[s].as_str()).collect::<Vec<_>>().join("、");
        ctx.announce(To::All, format!("又遇到{}！{who} 嚇得把 {lost} 個元寶全丟了", GHOST_NAMES[ghost]), "danger");
    }

    fn ask(&mut self, ctx: &mut Ctx) {
        self.stage = Stage::Decide;
        self.next_at = None;
        self.gains.fill(0);
        self.deadline = Some(ctx.now + Duration::from_secs(u64::from(self.options.think_secs)));
        for s in 0..self.n() {
            let waits = self.inside[s] && self.bots[s];
            self.bot_at[s] = waits.then(|| ctx.now + Duration::from_secs_f64(ctx.rng.range(0.7, 2.6)));
            if !self.online[s] {
                self.offline_since[s] = Some(ctx.now);
            }
        }
        ctx.changed();
    }

    fn decide(&mut self, seat: usize, go: bool, ctx: &mut Ctx) {
        self.choices[seat] = Some(go);
        self.bot_at[seat] = None;
        ctx.changed();
        if (0..self.n()).all(|s| !self.inside[s] || self.choices[s].is_some()) {
            self.show_choices(ctx);
        }
    }

    /// 都決定好了：回家的人平分走廊上剩的，一個人走的話傳家寶也帶走
    fn show_choices(&mut self, ctx: &mut Ctx) {
        self.stage = Stage::Choices;
        self.deadline = None;
        self.next_at = Some(ctx.now + CHOICE_TIME);
        self.gains.fill(0);
        let leaving: Vec<usize> = (0..self.n()).filter(|&s| self.inside[s] && self.choices[s] == Some(false)).collect();
        if leaving.is_empty() {
            return;
        }
        let k = leaving.len() as u32;
        let mut share = 0;
        for laid in self.path.iter_mut().filter(|l| matches!(l.card, Card::Gold(_))) {
            share += laid.left / k;
            laid.left %= k;
        }
        for &s in &leaving {
            self.inside[s] = false;
            self.gains[s] = share;
            self.bank[s] += self.carry[s] + share;
            self.took[s] = self.carry[s] + share;
            self.carry[s] = 0;
        }
        if let [only] = leaving[..] {
            for laid in &mut self.path {
                if let Card::Relic(r) = laid.card
                    && laid.left > 0
                {
                    laid.left = 0;
                    self.relics[only].push(r);
                    ctx.announce(To::All, format!("{} 一個人溜走，把傳家寶也帶走了！", self.names[only]), "accent");
                }
            }
        }
        if let Some(&s) = leaving.iter().find(|&&s| self.bots[s])
            && ctx.rng.chance(0.3)
        {
            let lines = self.personas[s].leaves();
            let line = lines[ctx.rng.below(lines.len())];
            ctx.say(To::All, s, line);
        }
        ctx.changed();
    }

    fn end_house(&mut self, ctx: &mut Ctx) {
        self.inside.fill(false);
        self.carry.fill(0);
        self.gains.fill(0);
        self.deadline = None;
        if self.house >= self.options.houses {
            self.finish(ctx);
            return;
        }
        self.stage = Stage::HouseEnd;
        self.ready.fill(false);
        self.next_at = Some(ctx.now + HOUSE_END_TIME);
        ctx.changed();
    }

    fn finish(&mut self, ctx: &mut Ctx) {
        self.stage = Stage::End;
        self.next_at = None;
        let key = |s: usize| (self.score(s), self.relics[s].len());
        let best = (0..self.n()).map(key).max().unwrap_or_default();
        self.winners = (0..self.n()).filter(|&s| key(s) == best).collect();
        for &w in &self.winners {
            self.totals.entry(self.pids[w]).or_default().wins += 1;
        }
        let who = self.winners.iter().map(|&w| self.names[w].as_str()).collect::<Vec<_>>().join("、");
        ctx.announce(To::All, format!("天亮了！{who} 帶著 {} 個元寶活著回家，贏了這局", best.0), "ok");
        ctx.changed();
    }

    /// （牌堆剩幾張, 其中幾張是「再遇到就出事」的鬼），都是看公開的牌就算得出來的
    fn danger(&self) -> (usize, usize) {
        let met = |g: usize| self.path.iter().any(|l| l.card == Card::Ghost(g));
        let bad = self.deck.iter().filter(|c| matches!(c, Card::Ghost(g) if met(*g))).count();
        (self.deck.len(), bad)
    }

    /// 再走一步划不划算：比較「多拿的期望值」和「可能丟掉的」，`fear` 大的比較膽小。
    /// 只用公開資訊（還有哪些牌沒翻、走廊上剩多少、屋裡幾個人）
    fn worth_going(&self, seat: usize, fear: f64, noise: f64, rng: &mut Rng) -> bool {
        let (cards, bad) = self.danger();
        if cards == 0 {
            return false;
        }
        let k = self.insiders().max(1) as f64;
        let p = bad as f64 / cards as f64;
        let gold: u32 = self.deck.iter().map(|c| if let Card::Gold(v) = c { *v } else { 0 }).sum();
        let gain = f64::from(gold) / cards as f64 / k;
        let floor: u32 = self.path.iter().filter(|l| matches!(l.card, Card::Gold(_))).map(|l| l.left).sum();
        let relics = self.path.iter().filter(|l| matches!(l.card, Card::Relic(_)) && l.left > 0).count();
        // 現在回家大概分得到走廊上的多少：猜屋裡三分之一的人會跟著走
        let leavers = (k / 3.0).max(1.0);
        let relic = if k <= 1.0 { 6.0 } else { 6.0 / (leavers * 2.0) };
        let pickup = f64::from(floor) / leavers + relics as f64 * relic;
        let lose = f64::from(self.carry[seat]) + pickup;
        // 之後還能再走好幾步，出事的機率低的時候往前走的價值不只一步
        let future = gain * (1.0 - p) * (1.0 + 1.6 * (1.0 - p).powi(3));
        future + rng.range(-noise, noise) > p * lose * fear + pickup * 0.25
    }

    fn auto_decide(&mut self, seat: usize, ctx: &mut Ctx) {
        let (fear, noise) = if self.bots[seat] { self.personas[seat].nerve() } else { (1.1, 0.0) };
        let go = self.worth_going(seat, fear, noise, ctx.rng);
        self.decide(seat, go, ctx);
    }

    fn everyone_ready(&self) -> bool {
        let humans: Vec<usize> = (0..self.n()).filter(|&s| !self.bots[s] && self.online[s]).collect();
        !humans.is_empty() && humans.iter().all(|&s| self.ready[s])
    }
}

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Action {
    /// 再走一步（true）或回家（false）；公布之前可以改
    Decide {
        go: bool,
    },
    Ready,
}

impl PartyGame for Haunted {
    const ID: &'static str = "haunted";
    const MIN_PLAYERS: usize = 2;
    const MAX_PLAYERS: usize = 10;
    const MAX_BOTS: usize = 9;
    const TICK: Duration = Duration::from_millis(100);

    type Options = Options;
    type Action = Action;

    fn rooms(state: &AppState) -> &Arc<Parties<Self>> {
        &state.haunted
    }

    fn check_options(options: Options) -> Result<Options, String> {
        if !THINK_CHOICES.contains(&options.think_secs) {
            return Err("思考時間只能選 8、12、20 或 40 秒".into());
        }
        if !HOUSE_CHOICES.contains(&options.houses) {
            return Err("只能走 3、4 或 5 間鬼屋".into());
        }
        Ok(options)
    }

    fn start(options: &Options, previous: Option<&Self>, ctx: &mut Ctx) -> Self {
        let n = ctx.seats.len();
        let mut houses: Vec<usize> = (0..HOUSE_NAMES.len()).collect();
        shuffle(ctx.rng, &mut houses);
        let mut relic_order: Vec<usize> = (0..RELICS).collect();
        shuffle(ctx.rng, &mut relic_order);
        let mut game = Self {
            options: options.clone(),
            pids: ctx.seats.iter().map(|s| s.pid).collect(),
            names: ctx.seats.iter().map(|s| s.name.clone()).collect(),
            bots: ctx.seats.iter().map(|s| s.bot).collect(),
            online: ctx.seats.iter().map(|s| s.online).collect(),
            personas: ctx.seats.iter().map(|s| Persona::of_bot(&s.name, s.pid)).collect(),
            stage: Stage::Enter,
            next_at: None,
            deadline: None,
            house: 0,
            houses,
            deck: Vec::new(),
            path: Vec::new(),
            ghosts_left: [GHOST_COPIES; GHOSTS],
            relic_order,
            inside: vec![true; n],
            choices: vec![None; n],
            carry: vec![0; n],
            bank: vec![0; n],
            relics: vec![Vec::new(); n],
            gains: vec![0; n],
            took: vec![0; n],
            bust: None,
            bot_at: vec![None; n],
            offline_since: vec![None; n],
            ready: vec![false; n],
            winners: Vec::new(),
            totals: previous.map(|p| p.totals.clone()).unwrap_or_default(),
            game: previous.map_or(1, |p| p.game + 1),
        };
        ctx.system(To::All, format!("第 {} 局開始：今晚要闖 {} 間鬼屋", game.game, options.houses));
        game.enter_house(ctx);
        game
    }

    fn act(&mut self, seat: usize, action: Action, ctx: &mut Ctx) -> Result<(), String> {
        match action {
            Action::Decide { go } => {
                if self.stage != Stage::Decide {
                    return Err("現在不用決定".into());
                }
                if !self.inside[seat] {
                    return Err("你已經回家了".into());
                }
                self.decide(seat, go, ctx);
            }
            Action::Ready => {
                if self.stage != Stage::HouseEnd {
                    return Err("現在還不用按".into());
                }
                self.ready[seat] = true;
                if self.everyone_ready() {
                    self.enter_house(ctx);
                }
            }
        }
        Ok(())
    }

    fn tick(&mut self, ctx: &mut Ctx) {
        let due = self.next_at.is_some_and(|t| ctx.now >= t);
        match self.stage {
            Stage::Enter if due => self.step(ctx),
            Stage::Card if due => self.ask(ctx),
            Stage::Choices if due => {
                if self.insiders() == 0 {
                    self.end_house(ctx);
                } else {
                    self.step(ctx);
                }
            }
            Stage::Bust if due => self.end_house(ctx),
            Stage::HouseEnd if due || self.everyone_ready() => self.enter_house(ctx),
            Stage::Decide => {
                let expired = self.deadline.is_some_and(|d| ctx.now >= d);
                for s in 0..self.n() {
                    if self.stage != Stage::Decide {
                        break;
                    }
                    if !self.inside[s] || self.choices[s].is_some() {
                        continue;
                    }
                    let gone = !self.bots[s]
                        && !self.online[s]
                        && self.offline_since[s].is_some_and(|t| ctx.now.duration_since(t) >= OFFLINE_WAIT);
                    if expired || gone || self.bot_at[s].is_some_and(|t| ctx.now >= t) {
                        self.auto_decide(s, ctx);
                    }
                }
            }
            _ => {}
        }
    }

    fn presence(&mut self, seat: usize, online: bool, ctx: &mut Ctx) {
        self.online[seat] = online;
        self.offline_since[seat] = (!online).then_some(ctx.now);
        ctx.changed();
    }

    fn view(&self, seat: Option<usize>, now: Instant) -> Value {
        let ms = |t: Instant| t.saturating_duration_since(now).as_millis() as u64;
        let shown = self.stage == Stage::Choices;
        let seats: Vec<Value> = (0..self.n())
            .map(|s| {
                json!({
                    "online": self.online[s],
                    "inside": self.inside[s],
                    "decided": self.stage == Stage::Decide && self.choices[s].is_some(),
                    // 公布之後才看得到
                    "choice": self.choices[s].filter(|_| shown),
                    "carry": self.carry[s],
                    "bank": self.bank[s],
                    "relics": self.relics[s],
                    "score": self.score(s),
                    "gain": self.gains[s],
                    "took": self.took[s],
                    "ready": self.ready[s],
                    "wins": self.totals.get(&self.pids[s]).map_or(0, |t| t.wins),
                })
            })
            .collect();
        let path: Vec<Value> = self
            .path
            .iter()
            .map(|l| match l.card {
                Card::Gold(v) => json!({ "kind": "gold", "value": v, "left": l.left }),
                Card::Ghost(g) => json!({ "kind": "ghost", "value": g, "left": 0 }),
                Card::Relic(r) => json!({ "kind": "relic", "value": r, "left": l.left }),
            })
            .collect();
        let (cards, bad) = self.danger();
        json!({
            "stage": self.stage,
            "game": self.game,
            "house": self.house,
            "houseName": HOUSE_NAMES[self.houses[usize::from(self.house) - 1]],
            "options": self.options,
            "you": seat,
            "path": path,
            "seats": seats,
            "myChoice": seat.and_then(|s| self.choices[s]).filter(|_| self.stage == Stage::Decide),
            "cards": cards,
            "danger": self.options.show_odds.then_some(bad),
            "ghostsLeft": self.ghosts_left,
            "bust": self.bust,
            "endsIn": self.deadline.map(ms),
            "nextIn": self.next_at.filter(|_| self.stage == Stage::HouseEnd).map(ms),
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

    struct Table {
        g: Haunted,
        seats: Vec<SeatInfo>,
        rng: Rng,
        now: Instant,
    }

    impl Table {
        fn new(n: usize, bots: usize, options: Options) -> Self {
            let seats: Vec<SeatInfo> = (0..n)
                .map(|i| {
                    let bot = i >= n - bots;
                    let name = if bot { Haunted::bot_name(i + 1) } else { format!("P{i}") };
                    SeatInfo { pid: i as u32 + 1, name, bot, online: true }
                })
                .collect();
            let mut rng = Rng::new();
            let now = Instant::now();
            let mut out = Outbox::default();
            let g = Haunted::start(&options, None, &mut test_ctx(now, &mut rng, &seats, &mut out));
            Self { g, seats, rng, now }
        }

        fn with<R>(&mut self, f: impl FnOnce(&mut Haunted, &mut Ctx) -> R) -> R {
            let mut out = Outbox::default();
            let mut ctx = test_ctx(self.now, &mut self.rng, &self.seats, &mut out);
            f(&mut self.g, &mut ctx)
        }

        fn wait(&mut self, d: Duration) {
            self.now += d;
            self.with(|g, ctx| g.tick(ctx));
        }

        fn go(&mut self, seat: usize, go: bool) {
            self.with(|g, ctx| g.act(seat, Action::Decide { go }, ctx)).unwrap();
        }

        /// 指定接下來要翻的牌（照順序）
        fn rig(&mut self, cards: &[Card]) {
            self.g.deck.extend(cards.iter().rev().copied());
        }
    }

    #[test]
    fn gold_is_shared_and_the_rest_stays_on_the_floor() {
        let mut t = Table::new(3, 0, Options::default());
        t.rig(&[Card::Gold(11), Card::Gold(7), Card::Ghost(0)]);
        t.wait(ENTER_TIME);
        assert_eq!(t.g.stage, Stage::Card);
        assert_eq!((t.g.carry.clone(), t.g.path[0].left), (vec![3, 3, 3], 2));
        t.wait(CARD_TIME);
        assert_eq!(t.g.stage, Stage::Decide);
        t.go(0, false);
        t.go(1, true);
        assert_eq!(t.g.stage, Stage::Decide);
        t.go(2, true);
        // 一個人回家：走廊上剩的 2 個都給他
        assert_eq!(t.g.stage, Stage::Choices);
        assert_eq!((t.g.bank[0], t.g.took[0], t.g.path[0].left), (5, 5, 0));
        t.wait(CHOICE_TIME);
        assert_eq!(t.g.carry, vec![0, 6, 6], "剩兩個人分 7 個，留 1 個");
        assert_eq!(t.g.path[1].left, 1);
        assert!(t.with(|g, ctx| g.act(0, Action::Decide { go: true }, ctx)).is_err());
    }

    #[test]
    fn second_ghost_of_a_kind_scares_everyone_inside() {
        let mut t = Table::new(3, 0, Options::default());
        t.rig(&[Card::Ghost(2), Card::Gold(9), Card::Ghost(1), Card::Ghost(2)]);
        t.wait(ENTER_TIME);
        t.wait(CARD_TIME);
        // 第一次遇到虎姑婆沒事，大家都再走
        (0..3).for_each(|s| t.go(s, true));
        t.wait(CHOICE_TIME);
        assert_eq!(t.g.carry, vec![3, 3, 3]);
        t.wait(CARD_TIME);
        t.go(0, false);
        t.go(1, true);
        t.go(2, true);
        t.wait(CHOICE_TIME);
        t.wait(CARD_TIME);
        assert_eq!(t.g.stage, Stage::Decide, "另一種鬼沒事");
        t.go(1, true);
        t.go(2, true);
        t.wait(CHOICE_TIME);
        assert_eq!(t.g.stage, Stage::Bust);
        assert_eq!(t.g.bust, Some(2));
        assert_eq!(t.g.bank[0], 3);
        assert_eq!(t.g.ghosts_left[2], GHOST_COPIES - 1, "嚇到人的那張拿掉");
        t.wait(BUST_TIME);
        assert_eq!(t.g.stage, Stage::HouseEnd);
        assert_eq!((t.g.bank.clone(), t.g.carry.clone()), (vec![3, 0, 0], vec![0, 0, 0]));
    }

    #[test]
    fn relics_need_a_lone_leaver() {
        for lone in [true, false] {
            let mut t = Table::new(3, 0, Options::default());
            t.rig(&[Card::Relic(4), Card::Gold(6)]);
            t.wait(ENTER_TIME);
            t.wait(CARD_TIME);
            t.go(0, false);
            t.go(1, lone);
            t.go(2, true);
            assert_eq!(t.g.relics[0].len(), usize::from(lone));
            assert_eq!(t.g.score(0), if lone { 5 } else { 0 });
        }
        assert_eq!((0..5).map(relic_value).sum::<u32>(), 35);
    }

    #[test]
    fn choices_and_the_deck_stay_secret() {
        let mut t = Table::new(3, 0, Options::default());
        t.rig(&[Card::Gold(9)]);
        t.wait(ENTER_TIME);
        t.wait(CARD_TIME);
        t.go(1, false);
        for seat in [Some(0), None] {
            let v = t.g.view(seat, t.now);
            assert_eq!(v["seats"][1]["decided"], true);
            assert!(v["seats"][1]["choice"].is_null());
            assert!(v["myChoice"].is_null());
            assert!(v.get("deck").is_none());
        }
        assert_eq!(t.g.view(Some(1), t.now)["myChoice"], false);
        // 改變心意
        t.go(1, true);
        t.go(0, true);
        t.go(2, false);
        let v = t.g.view(None, t.now);
        assert_eq!((v["seats"][1]["choice"].clone(), v["seats"][2]["choice"].clone()), (json!(true), json!(false)));
    }

    #[test]
    fn odds_count_only_ghosts_already_met() {
        let mut t = Table::new(2, 0, Options::default());
        t.g.deck = vec![Card::Ghost(0), Card::Ghost(1), Card::Gold(5), Card::Ghost(0)];
        t.g.path = vec![Laid { card: Card::Ghost(0), left: 0 }];
        assert_eq!(t.g.danger(), (4, 2));
        assert_eq!(t.g.view(None, t.now)["danger"], 2);
        t.g.options.show_odds = false;
        assert!(t.g.view(None, t.now)["danger"].is_null());
    }

    #[test]
    fn timeout_decides_for_you() {
        let mut t = Table::new(2, 0, Options::default());
        t.rig(&[Card::Gold(8)]);
        t.wait(ENTER_TIME);
        t.wait(CARD_TIME);
        t.go(0, true);
        t.wait(Duration::from_secs(11));
        assert_eq!(t.g.stage, Stage::Decide);
        t.wait(Duration::from_secs(1));
        assert_eq!(t.g.stage, Stage::Choices);
    }

    #[test]
    fn bots_finish_whole_games_and_make_money() {
        let mut banked = 0;
        for n in [2, 4, 10] {
            let mut t = Table::new(n, n, Options::default());
            for _ in 0..100_000 {
                if t.g.finished() {
                    break;
                }
                t.wait(Duration::from_millis(500));
                let on_path: u32 = t.g.path.iter().map(|l| l.left).sum();
                assert!(on_path < 200);
            }
            assert!(t.g.finished(), "{n} 個電腦走不完：{:?}", t.g.stage);
            assert_eq!(t.g.house, 5);
            let best = (0..n).map(|s| t.g.score(s)).max().unwrap();
            assert!(t.g.winners.iter().all(|&w| t.g.score(w) == best));
            banked += t.g.bank.iter().sum::<u32>();
        }
        assert!(banked > 60, "電腦總共只帶回 {banked}");
    }
}
