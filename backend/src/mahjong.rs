//! 台灣十六張麻將（派對房間，房間本身見 `party.rs`）。4 人，人不夠可以加電腦。
//!
//! 牌和算台在 `mahjong/hand.rs`，電腦怎麼打在 `mahjong/bot.rs`，這裡是牌局流程。
//!
//! - 一把：發牌補花（`Stage::Deal`）→ 摸牌打牌（`Turn`）→ 有人可以吃碰槓胡就等他們決定（`Claim`）→ …
//!   有人胡，或摸到剩 16 張（流局）→ 看結果（`Result`）→ 下一把。
//!   莊家胡或流局就連莊，不然換下一家當莊；四家都當過莊是一圈。
//! - 優先順序：胡 > 碰、槓 > 吃。「一炮多響」開著時，同一張牌可以好幾個人一起胡；關著時只有輪到順序最前面的人能胡。
//! - 過水：放過一張能胡的牌之後，到自己下次摸牌或吃碰之前，都不能胡別人打的牌。
//! - 花牌自動補，從牌尾拿。八仙過海（八張花）和七搶一直接算胡。
//! - 逾時：能胡就幫他胡，不然吃碰算過；輪到他就照電腦的想法打一張。連續兩次就由電腦代打，做任何動作就拿回來；斷線的也由電腦代打。
//! - 別人的手牌、暗槓是什麼、牌牆都不會送出去，一把結束才攤開。

use std::{collections::VecDeque, sync::Arc, time::Duration};

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tokio::time::Instant;

use crate::{
    AppState,
    party::{Ctx, Parties, PartyGame, To, shuffle},
};

mod bot;
mod hand;

use bot::{Look, Rival, Style, Take};
use hand::{Counts, EAST, First, KINDS, Kind, Meld, MeldKind, Memo, SETS, SPRING, Tai, Win};

const SEATS: usize = 4;
/// 一開始幾張
const HAND: usize = 16;
/// 牌牆剩這麼多張就流局
const RESERVE: usize = 16;

/// 底和一台多少
pub const STAKES: [(i32, i32); 4] = [(50, 20), (100, 20), (100, 50), (300, 100)];
/// 打幾圈；0 是只打一把
pub const ROUND_CHOICES: [u8; 4] = [0, 1, 2, 4];

const DEAL_TIME: Duration = Duration::from_millis(2200);
/// 沒有人能吃碰胡的牌，停一下再換下一家
const PAUSE: Duration = Duration::from_millis(480);
const RESULT_TIME: Duration = Duration::from_secs(25);
const OFFLINE_WAIT: Duration = Duration::from_secs(3);

const BOT_PERSONAS: [(Style, &str); 4] =
    [(Style::Careful, "隔壁阿嬤"), (Style::Pong, "碰碰狂"), (Style::Flush, "一條龍叔"), (Style::Quick, "急驚風")];

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum Pace {
    Fast,
    Normal,
    Slow,
}

impl Pace {
    /// 打牌、決定要不要吃碰胡各有幾秒
    fn times(self) -> (Duration, Duration) {
        let (think, claim) = match self {
            Pace::Fast => (10, 5),
            Pace::Normal => (20, 8),
            Pace::Slow => (45, 15),
        };
        (Duration::from_secs(think), Duration::from_secs(claim))
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Options {
    /// 打幾圈，0 是只打一把
    pub rounds: u8,
    /// 第幾種底和台（`STAKES`）
    pub stake: u8,
    pub pace: Pace,
    /// 一炮多響
    pub multi: bool,
}

impl Default for Options {
    fn default() -> Self {
        Self { rounds: 1, stake: 1, pace: Pace::Normal, multi: true }
    }
}

#[derive(Deserialize, Debug)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Action {
    Discard {
        tile: Kind,
    },
    Hu,
    /// 槓別人打的牌不用給 `tile`；輪到自己時是暗槓或加槓哪一種
    Kong {
        tile: Option<Kind>,
    },
    Pon,
    /// `low` 是順子最小的那張
    Chi {
        low: Kind,
    },
    Pass,
    /// 看完結果，可以開下一把了
    Ready,
    /// 電腦代打時拿回來自己打
    Back,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Stage {
    Deal,
    Turn,
    Claim,
    Pause,
    Result,
    End,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Answer {
    Hu,
    Take(Take),
    Pass,
}

/// 別人打了一張（或加槓）之後，這個座位可以做什麼
#[derive(Clone, Debug, Default)]
struct Offer {
    hu: bool,
    takes: Vec<Take>,
}

/// 聽哪幾張、別人放槍時有幾台
type Waits = Vec<(Kind, u32)>;

struct Seat {
    hand: Counts,
    melds: Vec<Meld>,
    flowers: Vec<Kind>,
    discards: Vec<Kind>,
    /// 這把摸過幾次牌（補花不算）
    draws: u32,
    /// 過水：放過能胡的牌，下次摸牌前不能胡別人的
    skipped: bool,
    ready: bool,
    /// 連續逾時幾次；`away` 是電腦在代打
    misses: u8,
    away: bool,
    waits: Waits,
    /// 輪到自己時：打哪一張可以聽牌、聽什麼
    options: Vec<(Kind, Waits)>,
}

impl Seat {
    fn new() -> Self {
        Self {
            hand: [0; KINDS],
            melds: Vec::new(),
            flowers: Vec::new(),
            discards: Vec::new(),
            draws: 0,
            skipped: false,
            ready: false,
            misses: 0,
            away: false,
            waits: Vec::new(),
            options: Vec::new(),
        }
    }

    fn sets(&self) -> usize {
        SETS - self.melds.len()
    }

    fn with(&self, tile: Kind) -> Counts {
        let mut hand = self.hand;
        hand[tile as usize] += 1;
        hand
    }
}

struct Winner {
    seat: usize,
    /// 胡的那張；花胡沒有
    tile: Option<Kind>,
    tai: Vec<(String, u32)>,
    total: u32,
    gain: i32,
}

struct Outcome {
    /// 空的是流局
    winners: Vec<Winner>,
    /// 放槍的人；自摸是 None
    from: Option<usize>,
    delta: [i32; SEATS],
}

pub struct Mahjong {
    options: Options,
    pids: Vec<u32>,
    names: Vec<String>,
    bots: Vec<bool>,
    styles: Vec<Style>,
    online: Vec<bool>,
    wins: Vec<u32>,
    chips: [i32; SEATS],
    /// 第一個當莊的人；莊家輪回他就是新的一圈
    first: usize,
    dealer: usize,
    /// 第幾圈（從 0 開始）、連幾莊、第幾把
    round: u8,
    streak: u32,
    deals: u32,
    seats: Vec<Seat>,
    wall: VecDeque<Kind>,
    stage: Stage,
    since: Instant,
    until: Instant,
    turn: usize,
    /// 剛摸進來的牌（吃碰之後沒有）
    drawn: Option<Kind>,
    after_kong: bool,
    /// 剛打出來的牌，或正要加槓的牌：誰的、哪一張
    last: Option<(usize, Kind)>,
    /// 等大家決定要不要搶槓
    robbing: bool,
    /// 這把吃碰槓過幾次
    calls: u32,
    offers: Vec<Option<Offer>>,
    answers: Vec<Option<Answer>>,
    bot_at: Vec<Option<Instant>>,
    result: Option<Outcome>,
    winners: Vec<usize>,
    /// 每一把的結果，給側欄看
    log: Vec<Value>,
    memo: Memo,
}

fn next(seat: usize) -> usize {
    (seat + 1) % SEATS
}

fn tile_name(k: Kind) -> String {
    const DIGITS: [&str; 9] = ["一", "二", "三", "四", "五", "六", "七", "八", "九"];
    const REST: [&str; 15] =
        ["東風", "南風", "西風", "北風", "紅中", "青發", "白板", "春", "夏", "秋", "冬", "梅", "蘭", "竹", "菊"];
    match k {
        0..27 => format!("{}{}", DIGITS[k as usize % 9], ["萬", "筒", "條"][k as usize / 9]),
        _ => REST.get(k as usize - 27).copied().unwrap_or("？").to_owned(),
    }
}

impl Mahjong {
    /// 牌牆還能摸幾張
    fn left(&self) -> usize {
        self.wall.len().saturating_sub(RESERVE)
    }

    fn auto(&self, seat: usize) -> bool {
        self.bots[seat] || !self.online[seat] || self.seats[seat].away
    }

    fn seat_wind(&self, seat: usize) -> u8 {
        ((seat + SEATS - self.dealer) % SEATS) as u8
    }

    fn set(&mut self, stage: Stage, time: Duration, ctx: &mut Ctx) {
        self.stage = stage;
        self.since = ctx.now;
        self.until = ctx.now + time;
        ctx.changed();
    }

    /// 電腦（或代打）什麼時候動手
    fn schedule(&mut self, seat: usize, ctx: &mut Ctx) {
        let (lo, hi) = match (self.bots[seat], self.stage) {
            (true, Stage::Turn) => (650.0, 1450.0),
            (true, _) => (450.0, 950.0),
            _ => (1300.0, 1900.0),
        };
        let wait = Duration::from_millis(ctx.rng.range(lo, hi) as u64);
        self.bot_at[seat] = self.auto(seat).then_some(ctx.now + wait);
    }

    // ---- 發牌、摸牌 ----

    fn deal(&mut self, ctx: &mut Ctx) {
        let mut wall: Vec<Kind> = (0..SPRING).flat_map(|k| [k; 4]).chain(SPRING..SPRING + 8).collect();
        shuffle(ctx.rng, &mut wall);
        self.deal_from(wall, ctx);
    }

    fn deal_from(&mut self, wall: Vec<Kind>, ctx: &mut Ctx) {
        self.wall = wall.into();
        self.deals += 1;
        self.calls = 0;
        self.last = None;
        self.drawn = None;
        self.after_kong = false;
        self.robbing = false;
        self.result = None;
        self.offers = vec![None; SEATS];
        self.answers = vec![None; SEATS];
        self.bot_at = vec![None; SEATS];
        self.turn = self.dealer;
        for seat in &mut self.seats {
            *seat = Seat { misses: seat.misses, away: seat.away, ..Seat::new() };
        }
        let order = [0, 1, 2, 3].map(|i| (self.dealer + i) % SEATS);
        for seat in order {
            for _ in 0..HAND {
                let tile = self.wall.pop_front().expect("一開始牌一定夠");
                self.give(seat, tile);
            }
        }
        // 補花：從莊家開始，補到沒有花
        for seat in order {
            while hand::count(&self.seats[seat].hand) < HAND {
                let tile = self.wall.pop_back().expect("一開始牌一定夠");
                self.give(seat, tile);
            }
        }
        (0..SEATS).for_each(|seat| self.hint(seat));
        ctx.emit(To::All, json!({ "type": "deal" }));
        self.set(Stage::Deal, DEAL_TIME, ctx);
    }

    fn give(&mut self, seat: usize, tile: Kind) {
        if hand::is_flower(tile) {
            self.seats[seat].flowers.push(tile);
        } else {
            self.seats[seat].hand[tile as usize] += 1;
        }
    }

    /// 八仙過海、七搶一：誰胡、誰付（None 是大家付）
    fn flower_win(&self) -> Option<(usize, Option<usize>)> {
        let have = |seat: usize| self.seats[seat].flowers.len();
        let seat = (0..SEATS).find(|&s| have(s) >= 7)?;
        if have(seat) == 8 {
            return Some((seat, None));
        }
        (0..SEATS).find(|&s| s != seat && have(s) == 1).map(|s| (seat, Some(s)))
    }

    /// `kong`：槓完補牌，從牌尾拿
    fn draw(&mut self, seat: usize, kong: bool, ctx: &mut Ctx) {
        self.turn = seat;
        self.drawn = None;
        self.after_kong = kong;
        if let Some((winner, from)) = self.flower_win() {
            return self.win_by_flowers(winner, from, ctx);
        }
        let mut tail = kong;
        let tile = loop {
            if self.left() == 0 {
                return self.finish(Vec::new(), None, ctx);
            }
            let tile = if tail { self.wall.pop_back() } else { self.wall.pop_front() }.expect("牌牆還有牌");
            if !hand::is_flower(tile) {
                break tile;
            }
            self.seats[seat].flowers.push(tile);
            ctx.emit(To::All, json!({ "type": "call", "seat": seat, "what": "flower", "tile": tile }));
            if let Some((winner, from)) = self.flower_win() {
                return self.win_by_flowers(winner, from, ctx);
            }
            tail = true;
        };
        let s = &mut self.seats[seat];
        s.hand[tile as usize] += 1;
        s.draws += 1;
        s.skipped = false;
        self.drawn = Some(tile);
        ctx.emit(To::All, json!({ "type": "draw", "seat": seat }));
        self.begin_turn(ctx);
    }

    fn begin_turn(&mut self, ctx: &mut Ctx) {
        self.offers = vec![None; SEATS];
        self.answers = vec![None; SEATS];
        self.bot_at = vec![None; SEATS];
        self.hint(self.turn);
        self.set(Stage::Turn, self.options.pace.times().0, ctx);
        self.schedule(self.turn, ctx);
    }

    // ---- 輪到自己 ----

    fn can_hu(&self) -> bool {
        let s = &self.seats[self.turn];
        self.drawn.is_some() && hand::wins(&s.hand, s.sets())
    }

    /// 現在可以槓哪些牌：暗槓四張，或把碰過的加上去（true）
    fn kongs(&self) -> Vec<(Kind, bool)> {
        let s = &self.seats[self.turn];
        if self.stage != Stage::Turn || self.drawn.is_none() || self.left() == 0 {
            return Vec::new();
        }
        let hidden = (0..KINDS as Kind).filter(|&k| s.hand[k as usize] == 4).map(|k| (k, false));
        let added = s.melds.iter().filter(|m| m.kind == MeldKind::Pong && s.hand[m.tile as usize] > 0);
        hidden.chain(added.map(|m| (m.tile, true))).collect()
    }

    fn own_kong(&mut self, tile: Kind, added: bool, ctx: &mut Ctx) {
        let seat = self.turn;
        self.calls += 1;
        self.drawn = None;
        let s = &mut self.seats[seat];
        if added {
            s.hand[tile as usize] -= 1;
            let meld = s.melds.iter_mut().find(|m| m.kind == MeldKind::Pong && m.tile == tile);
            meld.expect("碰過才能加槓").kind = MeldKind::Added;
        } else {
            s.hand[tile as usize] = 0;
            s.melds.push(Meld { kind: MeldKind::Hidden, tile, taken: None });
        }
        self.hint(seat);
        let shown = added.then_some(tile);
        ctx.emit(To::All, json!({ "type": "call", "seat": seat, "what": "kong", "tile": shown }));
        if added {
            self.last = Some((seat, tile));
            self.ask(true, ctx);
        } else {
            self.last = None;
            self.draw(seat, true, ctx);
        }
    }

    fn discard(&mut self, seat: usize, tile: Kind, ctx: &mut Ctx) {
        let s = &mut self.seats[seat];
        s.hand[tile as usize] -= 1;
        s.discards.push(tile);
        self.drawn = None;
        self.after_kong = false;
        self.last = Some((seat, tile));
        self.hint(seat);
        ctx.emit(To::All, json!({ "type": "discard", "seat": seat, "tile": tile }));
        self.ask(false, ctx);
    }

    // ---- 吃、碰、槓、胡別人的 ----

    /// 剛打出（或加槓）的牌，看誰可以做什麼；沒有人就停一下換下一家
    fn ask(&mut self, robbing: bool, ctx: &mut Ctx) {
        let (from, tile) = self.last.expect("要先有人打牌");
        self.robbing = robbing;
        self.answers = vec![None; SEATS];
        self.bot_at = vec![None; SEATS];
        for seat in 0..SEATS {
            self.offers[seat] = None;
            if seat != from {
                let offer = self.offer(seat, from, tile);
                if offer.hu || !offer.takes.is_empty() {
                    self.offers[seat] = Some(offer);
                }
            }
        }
        if self.offers.iter().any(Option::is_some) {
            self.set(Stage::Claim, self.options.pace.times().1, ctx);
            for seat in 0..SEATS {
                if self.offers[seat].is_some() {
                    self.schedule(seat, ctx);
                }
            }
        } else if robbing {
            self.draw(from, true, ctx);
        } else {
            self.set(Stage::Pause, PAUSE, ctx);
        }
    }

    fn offer(&self, seat: usize, from: usize, tile: Kind) -> Offer {
        let s = &self.seats[seat];
        let hu = !s.skipped && hand::wins(&s.with(tile), s.sets());
        let mut takes = Vec::new();
        // 搶槓只能胡；最後一張打出來也只能胡
        if !self.robbing && self.left() > 0 {
            let has = |k: Kind| s.hand[k as usize] > 0;
            if s.hand[tile as usize] >= 3 {
                takes.push(Take::Kong);
            }
            if s.hand[tile as usize] >= 2 {
                takes.push(Take::Pong);
            }
            if seat == next(from) && tile < EAST {
                for low in tile.saturating_sub(2)..=tile {
                    if low / 9 == tile / 9 && low % 9 < 7 && (low..low + 3).all(|k| k == tile || has(k)) {
                        takes.push(Take::Chow(low));
                    }
                }
            }
        }
        Offer { hu, takes }
    }

    fn answer(&mut self, seat: usize, answer: Answer, ctx: &mut Ctx) {
        self.answers[seat] = Some(answer);
        self.bot_at[seat] = None;
        if answer != Answer::Hu && self.offers[seat].as_ref().is_some_and(|o| o.hu) {
            self.seats[seat].skipped = true;
        }
        ctx.changed();
        self.settle(ctx);
    }

    /// 照順序看大家的決定：前面還有人沒決定、而且他可能蓋過去的話就先等
    fn settle(&mut self, ctx: &mut Ctx) {
        let (from, _) = self.last.expect("要先有人打牌");
        let order: Vec<usize> = (1..SEATS).map(|i| (from + i) % SEATS).collect();
        let mut winners = Vec::new();
        for &seat in &order {
            if !self.offers[seat].as_ref().is_some_and(|o| o.hu) {
                continue;
            }
            match self.answers[seat] {
                None => return,
                Some(Answer::Hu) => {
                    winners.push(seat);
                    if !self.options.multi {
                        break;
                    }
                }
                _ => {}
            }
        }
        if !winners.is_empty() {
            return self.win(winners, Some(from), ctx);
        }
        // 同一張牌只會有一家能碰、槓，先問他，再問吃的
        for chow in [false, true] {
            for &seat in &order {
                let Some(offer) = &self.offers[seat] else { continue };
                if !offer.takes.iter().any(|t| matches!(t, Take::Chow(_)) == chow) {
                    continue;
                }
                match self.answers[seat] {
                    None => return,
                    Some(Answer::Take(take)) if matches!(take, Take::Chow(_)) == chow => {
                        return self.take(seat, take, ctx);
                    }
                    _ => {}
                }
            }
        }
        if self.robbing {
            self.robbing = false;
            self.draw(from, true, ctx);
        } else {
            self.draw(next(from), false, ctx);
        }
    }

    fn take(&mut self, seat: usize, take: Take, ctx: &mut Ctx) {
        let (from, tile) = self.last.take().expect("要先有人打牌");
        self.seats[from].discards.pop();
        self.calls += 1;
        self.turn = seat;
        let s = &mut self.seats[seat];
        s.skipped = false;
        let taken = Some((tile, from));
        let (meld, what) = match take {
            Take::Chow(low) => {
                (low..low + 3).filter(|&k| k != tile).for_each(|k| s.hand[k as usize] -= 1);
                (Meld { kind: MeldKind::Chow, tile: low, taken }, "chi")
            }
            Take::Pong => {
                s.hand[tile as usize] -= 2;
                (Meld { kind: MeldKind::Pong, tile, taken }, "pon")
            }
            Take::Kong => {
                s.hand[tile as usize] -= 3;
                (Meld { kind: MeldKind::Kong, tile, taken }, "kong")
            }
        };
        s.melds.push(meld);
        ctx.emit(To::All, json!({ "type": "call", "seat": seat, "what": what, "tile": tile }));
        if take == Take::Kong {
            self.hint(seat);
            self.draw(seat, true, ctx);
        } else {
            self.drawn = None;
            self.after_kong = false;
            self.begin_turn(ctx);
        }
    }

    // ---- 胡牌、結算 ----

    fn moment(&self, seat: usize, hand: Counts, tile: Kind, selfdraw: bool) -> Win<'_> {
        let s = &self.seats[seat];
        let first = match (self.calls, s.draws, selfdraw) {
            (0, 1, true) if seat == self.dealer => Some(First::Heaven),
            (0, 1, true) => Some(First::Earth),
            (0, 0, false) => Some(First::Human),
            _ => None,
        };
        Win {
            hand,
            melds: &s.melds,
            flowers: &s.flowers,
            tile,
            selfdraw,
            seat_wind: self.seat_wind(seat),
            round_wind: self.round % 4,
            robbed: self.robbing && !selfdraw,
            after_kong: self.after_kong && selfdraw,
            last: self.left() == 0,
            first,
        }
    }

    fn win(&mut self, winners: Vec<usize>, from: Option<usize>, ctx: &mut Ctx) {
        let tile = match from {
            Some(_) => self.last.map(|l| l.1),
            None => self.drawn,
        };
        let tile = tile.expect("胡牌一定有那張牌");
        if let (true, Some(seat)) = (self.robbing, from) {
            // 被搶走的那張不算槓
            let meld = self.seats[seat].melds.iter_mut().find(|m| m.kind == MeldKind::Added && m.tile == tile);
            meld.expect("正在加槓").kind = MeldKind::Pong;
        }
        let list = winners
            .into_iter()
            .map(|seat| {
                let s = &self.seats[seat];
                let hand = if from.is_some() { s.with(tile) } else { s.hand };
                let tai = hand::score(&self.moment(seat, hand, tile, from.is_none()));
                (seat, Some(tile), tai.unwrap_or_default())
            })
            .collect();
        self.finish(list, from, ctx);
    }

    fn win_by_flowers(&mut self, seat: usize, from: Option<usize>, ctx: &mut Ctx) {
        let name = if from.is_some() { "七搶一" } else { "八仙過海" };
        self.finish(vec![(seat, None, vec![(name, 8)])], from, ctx);
    }

    /// `wins` 空的是流局
    fn finish(&mut self, wins: Vec<(usize, Option<Kind>, Tai)>, from: Option<usize>, ctx: &mut Ctx) {
        let (base, unit) = STAKES[self.options.stake as usize];
        // 莊家的台：贏的或付錢的是莊家才算
        let extra = 1 + 2 * self.streak;
        let mut delta = [0; SEATS];
        let mut winners = Vec::new();
        for (seat, tile, tai) in wins {
            let mut total = hand::total(&tai);
            let mut lines: Vec<(String, u32)> = tai.into_iter().map(|(name, n)| (name.to_owned(), n)).collect();
            let dealer = seat == self.dealer || from == Some(self.dealer);
            if dealer {
                lines.push(("莊家".into(), 1));
                if self.streak > 0 {
                    lines.push((format!("連{0}拉{0}", self.streak), 2 * self.streak));
                }
                total += extra;
            }
            let mut gain = 0;
            for (payer, change) in delta.iter_mut().enumerate() {
                if payer == seat || from.is_some_and(|f| f != payer) {
                    continue;
                }
                // 閒家自摸：莊家要多付莊家的台
                let tai = total + if !dealer && payer == self.dealer { extra } else { 0 };
                let pay = base + unit * tai as i32;
                *change -= pay;
                gain += pay;
            }
            delta[seat] += gain;
            winners.push(Winner { seat, tile, tai: lines, total, gain });
        }
        for (chips, change) in self.chips.iter_mut().zip(delta) {
            *chips += change;
        }
        for w in &winners {
            let how = match (from, w.tile) {
                (Some(f), Some(tile)) => format!("胡了{}的{}", self.names[f], tile_name(tile)),
                (_, Some(tile)) => format!("自摸{}", tile_name(tile)),
                _ => w.tai[0].0.clone(),
            };
            let what = if from.is_some() { "hu" } else { "zimo" };
            ctx.emit(To::All, json!({ "type": "call", "seat": w.seat, "what": what, "tile": w.tile }));
            ctx.announce(To::All, format!("{} {how}，{} 台，+{}", self.names[w.seat], w.total, w.gain), "accent");
        }
        if winners.is_empty() {
            ctx.emit(To::All, json!({ "type": "washout" }));
            ctx.system(To::All, "流局，莊家連莊");
        }
        self.log.push(json!({
            "place": self.place(),
            "winners": winners.iter().map(|w| json!({ "seat": w.seat, "total": w.total })).collect::<Vec<_>>(),
            "from": from,
            "delta": delta,
        }));
        self.result = Some(Outcome { winners, from, delta });
        self.robbing = false;
        self.offers = vec![None; SEATS];
        self.bot_at = vec![None; SEATS];
        if self.is_last_deal() {
            let best = self.chips.iter().max().copied().unwrap_or(0);
            self.winners = (0..SEATS).filter(|&s| self.chips[s] == best).collect();
            // 只打一把又流局：四家都一樣，沒有人贏
            if self.winners.len() == SEATS {
                self.winners.clear();
            }
            for &s in &self.winners {
                self.wins[s] += 1;
            }
            self.set(Stage::End, Duration::ZERO, ctx);
        } else {
            self.set(Stage::Result, RESULT_TIME, ctx);
        }
    }

    /// [圈風, 第幾局, 連幾莊]
    fn place(&self) -> [u32; 3] {
        [self.round as u32 % 4, ((self.dealer + SEATS - self.first) % SEATS) as u32, self.streak]
    }

    /// 莊家胡或流局就連莊
    fn stays(&self) -> bool {
        self.result.as_ref().is_some_and(|r| r.winners.is_empty() || r.winners.iter().any(|w| w.seat == self.dealer))
    }

    fn is_last_deal(&self) -> bool {
        let rounds = self.options.rounds;
        rounds == 0 || (!self.stays() && next(self.dealer) == self.first && self.round + 1 >= rounds)
    }

    fn next_deal(&mut self, ctx: &mut Ctx) {
        if self.stays() {
            self.streak += 1;
        } else {
            self.streak = 0;
            self.dealer = next(self.dealer);
            if self.dealer == self.first {
                self.round += 1;
            }
        }
        self.deal(ctx);
    }

    // ---- 提示和電腦 ----

    /// 算這個座位聽哪幾張（電腦自己會算，不用）
    fn hint(&mut self, seat: usize) {
        if self.bots[seat] {
            return;
        }
        let s = &self.seats[seat];
        let look = |hand: &Counts| -> Waits {
            hand::waits(hand, &s.melds)
                .into_iter()
                .map(|k| {
                    let mut all = *hand;
                    all[k as usize] += 1;
                    let win = Win {
                        robbed: false,
                        after_kong: false,
                        last: false,
                        first: None,
                        ..self.moment(seat, all, k, false)
                    };
                    (k, hand::score(&win).map_or(0, |t| hand::total(&t)))
                })
                .collect()
        };
        let (mut waits, mut options) = (Vec::new(), Vec::new());
        if hand::count(&s.hand) % 3 == 1 {
            waits = look(&s.hand);
        } else {
            for k in 0..KINDS {
                if s.hand[k] > 0 {
                    let mut rest = s.hand;
                    rest[k] -= 1;
                    let found = look(&rest);
                    if !found.is_empty() {
                        options.push((k as Kind, found));
                    }
                }
            }
        }
        let s = &mut self.seats[seat];
        (s.waits, s.options) = (waits, options);
    }

    /// 每種牌這個座位看得到幾張：自己的手牌、大家打出來的和亮出來的
    fn seen(&self, seat: usize) -> Counts {
        let mut seen = self.seats[seat].hand;
        for (other, s) in self.seats.iter().enumerate() {
            s.discards.iter().for_each(|&k| seen[k as usize] += 1);
            for m in s.melds.iter().filter(|m| other == seat || m.kind != MeldKind::Hidden) {
                m.tiles().iter().for_each(|&k| seen[k as usize] += 1);
            }
        }
        seen
    }

    fn look(&self, seat: usize) -> Look {
        let s = &self.seats[seat];
        let late = ((52.0 - self.left() as f64) / 52.0).clamp(0.0, 1.0) * 0.6;
        let rivals = (0..SEATS)
            .filter(|&r| r != seat)
            .map(|r| {
                let r = &self.seats[r];
                let open = [0.0, 0.1, 0.3, 0.55, 0.85, 1.0][r.melds.len().min(SETS)];
                let mut thrown = [0; KINDS];
                r.discards.iter().for_each(|&k| thrown[k as usize] += 1);
                let shown = r.melds.iter().filter(|m| m.kind != MeldKind::Hidden && m.tile < EAST);
                let suits: Vec<u8> = shown.map(|m| m.tile / 9).collect();
                let suit = (suits.len() >= 2 && suits.iter().all(|&x| x == suits[0])).then(|| suits[0]);
                Rival { threat: (open + late).min(1.0), thrown, suit }
            })
            .collect();
        Look {
            hand: s.hand,
            sets: s.sets(),
            seen: self.seen(seat),
            melds: s.melds.iter().flat_map(Meld::tiles).collect(),
            valued: bot::valued(self.seat_wind(seat), self.round % 4),
            rivals,
            style: self.styles[seat],
        }
    }

    fn bot_move(&mut self, seat: usize, ctx: &mut Ctx) {
        self.bot_at[seat] = None;
        let look = self.look(seat);
        match self.stage {
            Stage::Turn if seat == self.turn => {
                if self.can_hu() {
                    return self.win(vec![seat], None, ctx);
                }
                let kongs = self.kongs();
                let kong = kongs.into_iter().find(|&(k, added)| bot::kong(&look, k, added, &mut self.memo));
                if let Some((tile, added)) = kong {
                    return self.own_kong(tile, added, ctx);
                }
                let tile = bot::discard(&look, &mut self.memo);
                self.discard(seat, tile, ctx);
            }
            Stage::Claim if self.answers[seat].is_none() => {
                let (Some(offer), Some((_, tile))) = (&self.offers[seat], self.last) else { return };
                let answer = if offer.hu {
                    Answer::Hu
                } else {
                    bot::claim(&look, tile, &offer.takes, &mut self.memo).map_or(Answer::Pass, Answer::Take)
                };
                self.answer(seat, answer, ctx);
            }
            _ => {}
        }
    }

    fn timeout(&mut self, ctx: &mut Ctx) {
        match self.stage {
            Stage::Deal => self.draw(self.dealer, false, ctx),
            Stage::Pause => {
                let from = self.last.map_or(self.dealer, |l| l.0);
                self.draw(next(from), false, ctx);
            }
            Stage::Result => self.next_deal(ctx),
            Stage::Turn => {
                let s = &mut self.seats[self.turn];
                s.misses = s.misses.saturating_add(1);
                s.away |= s.misses >= 2;
                self.bot_move(self.turn, ctx);
            }
            Stage::Claim => {
                let deals = self.deals;
                for seat in 0..SEATS {
                    if self.stage != Stage::Claim || self.deals != deals {
                        break;
                    }
                    let Some(offer) = &self.offers[seat] else { continue };
                    if self.answers[seat].is_none() {
                        let answer = if offer.hu { Answer::Hu } else { Answer::Pass };
                        self.answer(seat, answer, ctx);
                    }
                }
            }
            Stage::End => {}
        }
    }

    // ---- 送出去的 ----

    fn waits_json(waits: &Waits, seen: &Counts) -> Value {
        waits.iter().map(|&(k, tai)| json!([k, 4u8.saturating_sub(seen[k as usize]), tai])).collect()
    }

    fn meld_json(meld: &Meld, show: bool) -> Value {
        let kind = match meld.kind {
            MeldKind::Chow => "chow",
            MeldKind::Pong => "pong",
            MeldKind::Kong => "kong",
            MeldKind::Hidden => "hidden",
            MeldKind::Added => "added",
        };
        json!({
            "kind": kind,
            // 別人的暗槓只看得到牌背
            "tiles": (show || meld.kind != MeldKind::Hidden).then(|| meld.tiles()),
            "taken": meld.taken.map(|t| t.0),
            "from": meld.taken.map(|t| t.1),
        })
    }
}

impl PartyGame for Mahjong {
    const ID: &'static str = "mahjong";
    const MIN_PLAYERS: usize = SEATS;
    const MAX_PLAYERS: usize = SEATS;
    const MAX_BOTS: usize = SEATS - 1;
    const TICK: Duration = Duration::from_millis(100);

    type Options = Options;
    type Action = Action;

    fn rooms(state: &AppState) -> &Arc<Parties<Self>> {
        &state.mahjong
    }

    fn check_options(options: Options) -> Result<Options, String> {
        if !ROUND_CHOICES.contains(&options.rounds) || options.stake as usize >= STAKES.len() {
            return Err("沒有這個選項".into());
        }
        Ok(options)
    }

    fn start(options: &Options, previous: Option<&Self>, ctx: &mut Ctx) -> Self {
        let n = ctx.seats.len();
        let wins = ctx
            .seats
            .iter()
            .map(|s| previous.and_then(|p| p.pids.iter().position(|&pid| pid == s.pid).map(|i| p.wins[i])).unwrap_or(0))
            .collect();
        let first = ctx.rng.below(n);
        let mut game = Self {
            options: options.clone(),
            pids: ctx.seats.iter().map(|s| s.pid).collect(),
            names: ctx.seats.iter().map(|s| s.name.clone()).collect(),
            bots: ctx.seats.iter().map(|s| s.bot).collect(),
            styles: ctx
                .seats
                .iter()
                .map(|s| BOT_PERSONAS.iter().find(|p| s.name.starts_with(p.1)).map_or(Style::Careful, |p| p.0))
                .collect(),
            online: ctx.seats.iter().map(|s| s.online).collect(),
            wins,
            chips: [0; SEATS],
            first,
            dealer: first,
            round: 0,
            streak: 0,
            deals: 0,
            seats: (0..n).map(|_| Seat::new()).collect(),
            wall: VecDeque::new(),
            stage: Stage::Deal,
            since: ctx.now,
            until: ctx.now,
            turn: first,
            drawn: None,
            after_kong: false,
            last: None,
            robbing: false,
            calls: 0,
            offers: vec![None; n],
            answers: vec![None; n],
            bot_at: vec![None; n],
            result: None,
            winners: Vec::new(),
            log: Vec::new(),
            memo: Memo::default(),
        };
        game.deal(ctx);
        game
    }

    fn act(&mut self, seat: usize, action: Action, ctx: &mut Ctx) -> Result<(), String> {
        let s = &mut self.seats[seat];
        s.misses = 0;
        if std::mem::take(&mut s.away) {
            self.bot_at[seat] = None;
            ctx.changed();
        }
        match (action, self.stage) {
            (Action::Back, _) => {}
            (Action::Ready, Stage::Result) => {
                self.seats[seat].ready = true;
                ctx.changed();
                if (0..SEATS).all(|s| self.auto(s) || self.seats[s].ready) {
                    self.next_deal(ctx);
                }
            }
            (Action::Ready, _) => {}
            (Action::Discard { tile }, Stage::Turn) if seat == self.turn => {
                if self.seats[seat].hand.get(tile as usize).is_none_or(|&n| n == 0) {
                    return Err("手上沒有這張牌".into());
                }
                self.discard(seat, tile, ctx);
            }
            (Action::Hu, Stage::Turn) if seat == self.turn => {
                if !self.can_hu() {
                    return Err("還不能胡".into());
                }
                self.win(vec![seat], None, ctx);
            }
            (Action::Kong { tile: Some(tile) }, Stage::Turn) if seat == self.turn => {
                let Some((tile, added)) = self.kongs().into_iter().find(|k| k.0 == tile) else {
                    return Err("現在不能槓這張".into());
                };
                self.own_kong(tile, added, ctx);
            }
            (action, Stage::Claim) if self.offers[seat].is_some() && self.answers[seat].is_none() => {
                let answer = match action {
                    Action::Hu => Answer::Hu,
                    Action::Pass => Answer::Pass,
                    Action::Pon => Answer::Take(Take::Pong),
                    Action::Kong { .. } => Answer::Take(Take::Kong),
                    Action::Chi { low } => Answer::Take(Take::Chow(low)),
                    _ => return Err("還沒輪到你".into()),
                };
                let offer = self.offers[seat].as_ref().expect("上面檢查過了");
                let ok = match answer {
                    Answer::Hu => offer.hu,
                    Answer::Take(take) => offer.takes.contains(&take),
                    Answer::Pass => true,
                };
                if !ok {
                    return Err("現在不能這樣".into());
                }
                self.answer(seat, answer, ctx);
            }
            // 慢了一步：已經被別人拿走，或輪到別人了
            _ => return Err("慢了一步".into()),
        }
        Ok(())
    }

    fn tick(&mut self, ctx: &mut Ctx) {
        for seat in 0..SEATS {
            if self.bot_at[seat].is_some_and(|at| ctx.now >= at) {
                self.bot_move(seat, ctx);
            }
        }
        if self.stage != Stage::End && ctx.now >= self.until {
            self.timeout(ctx);
        }
    }

    fn presence(&mut self, seat: usize, online: bool, ctx: &mut Ctx) {
        self.online[seat] = online;
        ctx.changed();
        if online {
            self.seats[seat].away = false;
            self.seats[seat].misses = 0;
            if !self.bots[seat] {
                self.bot_at[seat] = None;
            }
        } else if (self.stage == Stage::Turn && seat == self.turn)
            || (self.stage == Stage::Claim && self.offers[seat].is_some() && self.answers[seat].is_none())
        {
            self.bot_at[seat] = Some(ctx.now + OFFLINE_WAIT);
        }
    }

    fn view(&self, seat: Option<usize>, now: Instant) -> Value {
        let ms = |at: Instant| at.saturating_duration_since(now).as_millis() as u64;
        let over = matches!(self.stage, Stage::Result | Stage::End);
        let seats: Vec<Value> = self
            .seats
            .iter()
            .enumerate()
            .map(|(i, s)| {
                json!({
                    "wind": self.seat_wind(i),
                    "chips": self.chips[i],
                    "count": hand::count(&s.hand),
                    "hand": over.then(|| hand::list(&s.hand)),
                    "melds": s.melds.iter().map(|m| Self::meld_json(m, over || seat == Some(i))).collect::<Vec<_>>(),
                    "flowers": s.flowers,
                    "discards": s.discards,
                    "online": self.online[i],
                    "away": s.away,
                    "ready": s.ready,
                    "wins": self.wins[i],
                })
            })
            .collect();
        let mut view = json!({
            "deal": self.deals,
            "place": self.place(),
            "dealer": self.dealer,
            "left": self.left(),
            "stage": match self.stage {
                Stage::Deal => "deal",
                Stage::Turn => "turn",
                Stage::Claim => "claim",
                Stage::Pause => "pause",
                Stage::Result => "result",
                Stage::End => "end",
            },
            "endsIn": matches!(self.stage, Stage::Turn | Stage::Claim | Stage::Result).then(|| ms(self.until)),
            "time": (self.until - self.since).as_millis() as u64,
            "turn": self.turn,
            "last": self.last.map(|(seat, tile)| json!({ "seat": seat, "tile": tile })),
            "options": self.options,
            "seats": seats,
            "you": seat,
            "log": self.log,
            "winners": self.winners,
            "result": self.result.as_ref().map(|r| json!({
                "winners": r.winners.iter().map(|w| json!({
                    "seat": w.seat, "tile": w.tile, "tai": w.tai, "total": w.total, "gain": w.gain,
                })).collect::<Vec<_>>(),
                "from": r.from,
                "delta": r.delta,
            })),
        });
        // 只有自己看得到的
        if let Some(me) = seat {
            let s = &self.seats[me];
            let seen = self.seen(me);
            let my_turn = self.stage == Stage::Turn && self.turn == me;
            view["hand"] = json!(hand::list(&s.hand));
            view["drawn"] = json!(self.drawn.filter(|_| self.turn == me && !over));
            view["waits"] = Self::waits_json(&s.waits, &seen);
            view["skipped"] = json!(s.skipped);
            if my_turn {
                view["own"] = json!({
                    "hu": self.can_hu(),
                    "kongs": self.kongs().into_iter().map(|k| k.0).collect::<Vec<_>>(),
                    "ready": s.options.iter()
                        .map(|(k, waits)| json!([k, Self::waits_json(waits, &seen)])).collect::<Vec<_>>(),
                });
            }
            if let (Stage::Claim, Some(offer), None) = (self.stage, &self.offers[me], self.answers[me]) {
                view["offer"] = json!({
                    "hu": offer.hu,
                    "kong": offer.takes.contains(&Take::Kong),
                    "pon": offer.takes.contains(&Take::Pong),
                    "chi": offer.takes.iter().filter_map(|t| match t {
                        Take::Chow(low) => Some(*low),
                        _ => None,
                    }).collect::<Vec<_>>(),
                });
            }
        }
        view
    }

    fn finished(&self) -> bool {
        self.stage == Stage::End
    }

    fn bot_name(n: usize) -> String {
        BOT_PERSONAS[(n - 1) % BOT_PERSONAS.len()].1.to_owned()
    }
}

#[cfg(test)]
mod tests;
