//! 心電感應（派對房間，房間本身見 `party.rs`）。2～10 人，不能加電腦（電腦看不懂提示）。
//!
//! 每一題是一條光譜，兩頭是相反的東西（冷 ↔ 熱），上面藏著一個目標（0～100）。只有發送者看得到目標，他用一句話提示，
//! 其他人把指針轉到自己覺得的位置，越接近分數越高。
//! - 出題：大家同時出，不用輪流等。每個人拿到一個目標和兩條光譜，挑一條、寫一句提示；兩條都不好寫可以換一次。
//!   提示不能有數字，也不能直接寫光譜兩頭的字。時間到還沒寫的這一輪就沒有他的題目。
//! - 感應：一題一題來，出題的人以外大家同時轉指針，都鎖定（或時間到）就公布。沒動過指針的算沒猜。
//! - 計分（`points`）：差 4 以內 4 分、10 以內 3 分、17 以內 2 分。出題的人拿大家的平均（四捨五入），提示寫得好自己也有分。
//! - 打幾輪由房主選，每一輪每個人都出一題。結束時分數最高的贏，另外算一個全體的默契指數。
//!
//! 隱藏資訊：目標只給出題的人看（觀戰的人也看不到，不然開第二個分頁就知道了），公布之後才放進 view；
//! 別人的指針公布之前也看不到。題目進行中，出題的人在聊天室說話會被擋下來。
//! 光譜在 `telepathy_spectra.txt`，同一個房間用過的盡量不重複。

use std::{
    collections::{HashMap, HashSet},
    sync::{Arc, LazyLock},
    time::Duration,
};

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tokio::time::Instant;

use crate::{
    AppState,
    party::{Chat, Ctx, Parties, PartyGame, Rng, To, clean, shuffle},
};

/// 光譜的兩頭
pub static SPECTRA: LazyLock<Vec<(&'static str, &'static str)>> = LazyLock::new(|| {
    include_str!("telepathy_spectra.txt")
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty() && !l.starts_with('#'))
        .filter_map(|l| l.split_once('|'))
        .collect()
});

pub const MAX_CLUE: usize = 20;
/// 目標不會太靠邊，計分的扇形才畫得完整
const TARGET_MIN: usize = 6;
const TARGET_MAX: usize = 94;
const REVEAL_TIME: Duration = Duration::from_secs(12);
/// 公布時大家都按「下一題」也至少看這麼久，動畫才播得完
const REVEAL_MIN: Duration = Duration::from_secs(3);

pub const WRITE_CHOICES: [u16; 4] = [60, 90, 120, 0];
pub const GUESS_CHOICES: [u16; 4] = [30, 45, 60, 0];

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Options {
    /// 每個人出幾題
    pub rounds: u8,
    /// 出題、感應的秒數，0 是不限
    pub write_secs: u16,
    pub guess_secs: u16,
}

impl Default for Options {
    fn default() -> Self {
        Self { rounds: 2, write_secs: 90, guess_secs: 45 }
    }
}

/// 差多少得幾分
pub fn points(target: u8, guess: u8) -> u32 {
    match target.abs_diff(guess) {
        0..=4 => 4,
        5..=10 => 3,
        11..=17 => 2,
        _ => 0,
    }
}

/// 比對用：去空白、英文轉小寫
fn plain(text: &str) -> String {
    text.chars().filter(|c| !c.is_whitespace()).flat_map(char::to_lowercase).collect()
}

/// 直接講出刻度：阿拉伯數字、百分比、「七成」。「三明治」「一個人」這種詞裡的中文數字沒關係
fn tells_position(clue: &str) -> bool {
    let chars: Vec<char> = clue.chars().collect();
    clue.chars().any(|c| c.is_numeric() || c == '%' || c == '％')
        || clue.contains("分之")
        || chars.windows(2).any(|w| "一二兩三四五六七八九十".contains(w[0]) && w[1] == '成')
}

/// 提示能不能用；`Err` 是給寫的人看的原因
fn check_clue(clue: &str, (left, right): (&str, &str)) -> Result<(), String> {
    if clue.is_empty() {
        return Err("先寫一句提示".into());
    }
    let clue = plain(clue);
    if tells_position(&clue) {
        return Err("提示不能講數字，不然就太簡單了".into());
    }
    for end in [left, right] {
        if clue.contains(&plain(end)) {
            return Err(format!("提示不能直接寫「{end}」"));
        }
    }
    Ok(())
}

#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize)]
#[serde(rename_all = "lowercase")]
enum Stage {
    /// 大家同時出題
    Write,
    /// 轉指針
    Guess,
    Reveal,
    End,
}

/// 一個人這一輪出的題
#[derive(Clone, Debug)]
struct Draft {
    /// 兩條光譜（`SPECTRA` 的索引）選一條
    cards: [usize; 2],
    pick: usize,
    target: u8,
    clue: Option<String>,
    /// 換過光譜了
    swapped: bool,
}

/// 公布完的題目，結算時列出來
#[derive(Clone, Debug, Serialize)]
struct Record {
    sender: usize,
    left: &'static str,
    right: &'static str,
    clue: String,
    target: u8,
    /// （座位, 指針, 分數）
    guesses: Vec<(usize, u8, u32)>,
}

#[derive(Clone, Copy, Default, Debug)]
struct Totals {
    wins: u32,
}

pub struct Telepathy {
    options: Options,
    pids: Vec<u32>,
    names: Vec<String>,
    online: Vec<bool>,
    stage: Stage,
    round: u8,
    drafts: Vec<Draft>,
    /// 這一輪還沒猜的題目（出題的人），最後面的先猜
    queue: Vec<usize>,
    /// 這一輪有幾題
    queued: usize,
    sender: usize,
    guesses: Vec<Option<u8>>,
    locked: Vec<bool>,
    ready: Vec<bool>,
    scores: Vec<u32>,
    gained: Vec<u32>,
    deadline: Option<Instant>,
    next_at: Option<Instant>,
    reveal_at: Instant,
    records: Vec<Record>,
    winners: Vec<usize>,
    /// 房間用過的光譜
    used: HashSet<usize>,
    totals: HashMap<u32, Totals>,
    game: u32,
}

fn after(now: Instant, secs: u16) -> Option<Instant> {
    (secs > 0).then(|| now + Duration::from_secs(u64::from(secs)))
}

impl Telepathy {
    fn n(&self) -> usize {
        self.pids.len()
    }

    /// 抽兩條沒用過的光譜；快用完就從頭來
    fn draw_cards(&mut self, rng: &mut Rng) -> [usize; 2] {
        let mut fresh: Vec<usize> = (0..SPECTRA.len()).filter(|i| !self.used.contains(i)).collect();
        if fresh.len() < 2 {
            self.used.clear();
            fresh = (0..SPECTRA.len()).collect();
        }
        shuffle(rng, &mut fresh);
        self.used.extend(&fresh[..2]);
        [fresh[0], fresh[1]]
    }

    fn start_round(&mut self, ctx: &mut Ctx) {
        self.round += 1;
        self.stage = Stage::Write;
        self.drafts = (0..self.n())
            .map(|_| Draft {
                cards: self.draw_cards(ctx.rng),
                pick: 0,
                target: (TARGET_MIN + ctx.rng.below(TARGET_MAX - TARGET_MIN + 1)) as u8,
                clue: None,
                swapped: false,
            })
            .collect();
        self.gained.fill(0);
        self.next_at = None;
        self.deadline = after(ctx.now, self.options.write_secs);
        ctx.changed();
    }

    /// 連著線的人都寫好了
    fn all_written(&self) -> bool {
        (0..self.n()).all(|s| self.drafts[s].clue.is_some() || !self.online[s])
            && self.drafts.iter().any(|d| d.clue.is_some())
    }

    fn begin_guessing(&mut self, ctx: &mut Ctx) {
        self.queue = (0..self.n()).filter(|&s| self.drafts[s].clue.is_some()).collect();
        self.queued = self.queue.len();
        shuffle(ctx.rng, &mut self.queue);
        if self.queue.is_empty() {
            ctx.system(To::All, "這一輪沒有人出題");
        }
        self.next_question(ctx);
    }

    fn next_question(&mut self, ctx: &mut Ctx) {
        let Some(sender) = self.queue.pop() else {
            if self.round >= self.options.rounds {
                self.finish(ctx)
            } else {
                self.start_round(ctx)
            }
            return;
        };
        self.sender = sender;
        self.stage = Stage::Guess;
        self.guesses.fill(None);
        self.locked.fill(false);
        self.gained.fill(0);
        self.next_at = None;
        self.deadline = after(ctx.now, self.options.guess_secs);
        ctx.changed();
    }

    fn guessers(&self) -> impl Iterator<Item = usize> {
        (0..self.n()).filter(|&s| s != self.sender)
    }

    /// 連著線的人都鎖定了（至少有一個人）
    fn all_locked(&self) -> bool {
        self.guessers().all(|s| self.locked[s] || !self.online[s]) && self.guessers().any(|s| self.locked[s])
    }

    fn reveal(&mut self, ctx: &mut Ctx) {
        let draft = &self.drafts[self.sender];
        let target = draft.target;
        let (left, right) = SPECTRA[draft.cards[draft.pick]];
        let guesses: Vec<(usize, u8, u32)> =
            self.guessers().filter_map(|s| self.guesses[s].map(|g| (s, g, points(target, g)))).collect();
        self.gained.fill(0);
        for &(s, _, p) in &guesses {
            self.gained[s] = p;
        }
        if !guesses.is_empty() {
            // 平均四捨五入；沒猜的不算進去
            let sum: u32 = guesses.iter().map(|g| g.2).sum();
            let n = guesses.len() as u32;
            self.gained[self.sender] = (2 * sum + n) / (2 * n);
        }
        for s in 0..self.n() {
            self.scores[s] += self.gained[s];
        }
        let bulls: Vec<&str> = guesses.iter().filter(|g| g.2 == 4).map(|g| self.names[g.0].as_str()).collect();
        if !bulls.is_empty() {
            ctx.announce(To::All, format!("{} 完全感應到了！", bulls.join("、")), "ok");
        }
        let clue = draft.clue.clone().unwrap_or_default();
        self.records.push(Record { sender: self.sender, left, right, clue, target, guesses });
        self.stage = Stage::Reveal;
        self.ready.fill(false);
        self.deadline = None;
        self.reveal_at = ctx.now;
        self.next_at = Some(ctx.now + REVEAL_TIME);
        ctx.changed();
    }

    fn everyone_ready(&self) -> bool {
        let online: Vec<usize> = (0..self.n()).filter(|&s| self.online[s]).collect();
        !online.is_empty() && online.iter().all(|&s| self.ready[s])
    }

    /// 全體的默契指數：所有人猜的分數佔滿分的百分比；沒人猜過是 None
    fn harmony(&self) -> Option<u32> {
        let all: Vec<u32> = self.records.iter().flat_map(|r| r.guesses.iter().map(|g| g.2)).collect();
        (!all.is_empty()).then(|| (all.iter().sum::<u32>() * 100 + all.len() as u32 * 2) / (all.len() as u32 * 4))
    }

    fn finish(&mut self, ctx: &mut Ctx) {
        self.stage = Stage::End;
        self.next_at = None;
        self.deadline = None;
        let best = self.scores.iter().copied().max().unwrap_or(0);
        self.winners = (0..self.n()).filter(|&s| best > 0 && self.scores[s] == best).collect();
        for &w in &self.winners {
            self.totals.entry(self.pids[w]).or_default().wins += 1;
        }
        let harmony = self.harmony().unwrap_or(0);
        if self.winners.is_empty() {
            ctx.announce(To::All, "這局完全沒有人感應到……", "accent");
        } else {
            let who = self.winners.iter().map(|&w| self.names[w].as_str()).collect::<Vec<_>>().join("、");
            ctx.announce(To::All, format!("{who} 拿到 {best} 分，贏了這局！全體默契 {harmony}%"), "ok");
        }
        ctx.changed();
    }
}

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Action {
    /// 送出（或修改）提示，`card` 是選第幾條光譜
    Clue { card: usize, text: String },
    /// 換兩條光譜（一輪一次），寫好的提示會清掉
    Swap,
    /// 指針轉到哪裡；`lock` 是鎖定，都鎖定就公布
    Guess { at: u8, lock: bool },
    /// 看完公布了
    Ready,
}

impl PartyGame for Telepathy {
    const ID: &'static str = "telepathy";
    const MIN_PLAYERS: usize = 2;
    const MAX_PLAYERS: usize = 10;

    type Options = Options;
    type Action = Action;

    fn rooms(state: &AppState) -> &Arc<Parties<Self>> {
        &state.telepathy
    }

    fn check_options(options: Options) -> Result<Options, String> {
        if !(1..=4).contains(&options.rounds) {
            return Err("每個人只能出 1～4 題".into());
        }
        if !WRITE_CHOICES.contains(&options.write_secs) || !GUESS_CHOICES.contains(&options.guess_secs) {
            return Err("沒有這個時間可以選".into());
        }
        Ok(options)
    }

    fn start(options: &Options, previous: Option<&Self>, ctx: &mut Ctx) -> Self {
        let n = ctx.seats.len();
        let mut game = Self {
            options: options.clone(),
            pids: ctx.seats.iter().map(|s| s.pid).collect(),
            names: ctx.seats.iter().map(|s| s.name.clone()).collect(),
            online: ctx.seats.iter().map(|s| s.online).collect(),
            stage: Stage::Write,
            round: 0,
            drafts: Vec::new(),
            queue: Vec::new(),
            queued: 0,
            sender: 0,
            guesses: vec![None; n],
            locked: vec![false; n],
            ready: vec![false; n],
            scores: vec![0; n],
            gained: vec![0; n],
            deadline: None,
            next_at: None,
            reveal_at: ctx.now,
            records: Vec::new(),
            winners: Vec::new(),
            used: previous.map(|p| p.used.clone()).unwrap_or_default(),
            totals: previous.map(|p| p.totals.clone()).unwrap_or_default(),
            game: previous.map_or(1, |p| p.game + 1),
        };
        ctx.system(To::All, format!("第 {} 局開始：每個人出 {} 題", game.game, options.rounds));
        game.start_round(ctx);
        game
    }

    fn act(&mut self, seat: usize, action: Action, ctx: &mut Ctx) -> Result<(), String> {
        match action {
            Action::Clue { card, text } => {
                if self.stage != Stage::Write {
                    return Err("出題時間已經過了".into());
                }
                let draft = &mut self.drafts[seat];
                let Some(&spectrum) = draft.cards.get(card) else { return Err("沒有這條光譜".into()) };
                let clue = clean(&text, MAX_CLUE);
                check_clue(&clue, SPECTRA[spectrum])?;
                draft.pick = card;
                draft.clue = Some(clue);
                if self.all_written() {
                    self.begin_guessing(ctx);
                }
            }
            Action::Swap => {
                if self.stage != Stage::Write {
                    return Err("出題時間已經過了".into());
                }
                if self.drafts[seat].swapped {
                    return Err("一輪只能換一次光譜".into());
                }
                let cards = self.draw_cards(ctx.rng);
                let draft = &mut self.drafts[seat];
                draft.cards = cards;
                draft.pick = 0;
                draft.clue = None;
                draft.swapped = true;
            }
            Action::Guess { at, lock } => {
                if self.stage != Stage::Guess {
                    return Err("現在不能轉指針".into());
                }
                if seat == self.sender {
                    return Err("這題是你出的，看大家感應就好".into());
                }
                self.guesses[seat] = Some(at.min(100));
                if self.locked[seat] == lock {
                    // 只是轉到一半，別人看不到，不用重送
                    ctx.quiet();
                    return Ok(());
                }
                self.locked[seat] = lock;
                if self.all_locked() {
                    self.reveal(ctx);
                }
            }
            Action::Ready => {
                if self.stage != Stage::Reveal {
                    return Err("現在還不用按".into());
                }
                self.ready[seat] = true;
            }
        }
        Ok(())
    }

    fn tick(&mut self, ctx: &mut Ctx) {
        let expired = self.deadline.is_some_and(|d| ctx.now >= d);
        match self.stage {
            Stage::Write if expired || self.all_written() => self.begin_guessing(ctx),
            Stage::Guess if expired || self.all_locked() => self.reveal(ctx),
            Stage::Reveal => {
                let seen = self.everyone_ready() && ctx.now.duration_since(self.reveal_at) >= REVEAL_MIN;
                if seen || self.next_at.is_some_and(|t| ctx.now >= t) {
                    self.next_question(ctx);
                }
            }
            _ => {}
        }
    }

    fn chat(&mut self, seat: Option<usize>, _text: &str, ctx: &mut Ctx) -> Chat {
        if self.stage == Stage::Guess && seat == Some(self.sender) {
            ctx.system(To::Seat(self.sender), "這題是你出的，公布之前不能說話");
            return Chat::Drop;
        }
        Chat::Show
    }

    fn presence(&mut self, seat: usize, online: bool, ctx: &mut Ctx) {
        self.online[seat] = online;
        ctx.changed();
    }

    fn view(&self, seat: Option<usize>, now: Instant) -> Value {
        let ms = |t: Instant| t.saturating_duration_since(now).as_millis() as u64;
        let spectrum = |i: usize| json!({ "left": SPECTRA[i].0, "right": SPECTRA[i].1 });
        let seats: Vec<Value> = (0..self.n())
            .map(|s| {
                json!({
                    "online": self.online[s],
                    "score": self.scores[s],
                    "gained": self.gained[s],
                    "wrote": self.stage == Stage::Write && self.drafts[s].clue.is_some(),
                    "locked": self.stage == Stage::Guess && self.locked[s],
                    "ready": self.ready[s],
                    "wins": self.totals.get(&self.pids[s]).map_or(0, |t| t.wins),
                })
            })
            .collect();
        let draft = seat.filter(|_| self.stage == Stage::Write).map(|s| {
            let d = &self.drafts[s];
            json!({
                "cards": d.cards.map(spectrum),
                "pick": d.pick,
                "target": d.target,
                "clue": d.clue,
                "swapped": d.swapped,
            })
        });
        let question = matches!(self.stage, Stage::Guess | Stage::Reveal).then(|| {
            let d = &self.drafts[self.sender];
            let shown = self.stage == Stage::Reveal || seat == Some(self.sender);
            json!({
                "sender": self.sender,
                "left": SPECTRA[d.cards[d.pick]].0,
                "right": SPECTRA[d.cards[d.pick]].1,
                "clue": d.clue,
                "no": self.queued - self.queue.len(),
                "of": self.queued,
                // 目標只有出題的人看得到，公布之後大家才看得到
                "target": shown.then_some(d.target),
            })
        });
        let revealed = self.stage == Stage::Reveal;
        json!({
            "stage": self.stage,
            "game": self.game,
            "round": self.round,
            "options": self.options,
            "you": seat,
            "seats": seats,
            "draft": draft,
            "question": question,
            "myGuess": seat.and_then(|s| self.guesses[s]).filter(|_| self.stage == Stage::Guess),
            "guesses": self.records.last().filter(|_| revealed).map(|r| &r.guesses),
            "endsIn": self.deadline.map(ms),
            "nextIn": self.next_at.map(ms),
            "winners": self.winners,
            "harmony": (self.stage == Stage::End).then(|| self.harmony()).flatten(),
            "records": if self.stage == Stage::End { Some(&self.records) } else { None },
        })
    }

    fn finished(&self) -> bool {
        self.stage == Stage::End
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::party::{Outbox, SeatInfo, test_ctx};

    struct Table {
        g: Telepathy,
        seats: Vec<SeatInfo>,
        rng: Rng,
        now: Instant,
    }

    impl Table {
        fn new(n: usize, options: Options) -> Self {
            let seats: Vec<SeatInfo> = (0..n)
                .map(|i| SeatInfo { pid: i as u32 + 1, name: format!("P{i}"), bot: false, online: true })
                .collect();
            let mut rng = Rng::new();
            let now = Instant::now();
            let mut out = Outbox::default();
            let g = Telepathy::start(&options, None, &mut test_ctx(now, &mut rng, &seats, &mut out));
            Self { g, seats, rng, now }
        }

        fn with<R>(&mut self, f: impl FnOnce(&mut Telepathy, &mut Ctx) -> R) -> R {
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

        fn write_all(&mut self) {
            for s in 0..self.g.n() {
                self.act(s, Action::Clue { card: 0, text: "珍珠奶茶店員".into() }).unwrap();
            }
        }
    }

    fn opts() -> Options {
        Options { rounds: 1, ..Options::default() }
    }

    #[test]
    fn spectra_are_well_formed() {
        assert!(SPECTRA.len() >= 100, "{}", SPECTRA.len());
        let mut seen = HashSet::new();
        for (l, r) in SPECTRA.iter() {
            assert!(!l.is_empty() && !r.is_empty() && l != r);
            assert!(l.chars().count() <= 10 && r.chars().count() <= 10, "{l}|{r} 太長");
            assert!(seen.insert((l, r)), "{l}|{r} 重複");
        }
    }

    #[test]
    fn scoring_bands() {
        assert_eq!([50, 54, 46, 55, 40, 61, 67, 68, 0].map(|g| points(50, g)), [4, 4, 4, 3, 3, 2, 2, 0, 0]);
    }

    #[test]
    fn clues_cannot_give_it_away() {
        assert!(check_clue("冰塊", ("冷", "熱")).is_ok());
        assert!(check_clue("", ("冷", "熱")).is_err());
        assert!(check_clue("大概 73", ("冷", "熱")).is_err());
        assert!(check_clue("很 熱 的地方", ("冷", "熱")).is_err());
        for clue in ["七成", "大概 八 成", "百分之七十", "７０"] {
            assert!(check_clue(clue, ("冷", "熱")).is_err(), "{clue}");
        }
        for clue in ["三明治", "一個人的火鍋", "七夕"] {
            assert!(check_clue(clue, ("冷", "熱")).is_ok(), "{clue}");
        }
    }

    #[test]
    fn everyone_writes_then_guesses_each_question() {
        let mut t = Table::new(3, opts());
        assert_eq!(t.g.stage, Stage::Write);
        assert!(t.act(0, Action::Clue { card: 2, text: "嗨".into() }).is_err());
        t.write_all();
        assert_eq!(t.g.stage, Stage::Guess);
        for k in 0..3 {
            let sender = t.g.sender;
            let target = t.g.drafts[sender].target;
            let others: Vec<usize> = (0..3).filter(|&s| s != sender).collect();
            assert!(t.act(sender, Action::Guess { at: 1, lock: true }).is_err());
            t.act(others[0], Action::Guess { at: target, lock: false }).unwrap();
            assert_eq!(t.g.stage, Stage::Guess);
            t.act(others[0], Action::Guess { at: target, lock: true }).unwrap();
            // 差很多的
            let far = if target > 50 { 0 } else { 100 };
            t.act(others[1], Action::Guess { at: far, lock: true }).unwrap();
            assert_eq!(t.g.stage, Stage::Reveal);
            assert_eq!(t.g.gained[others[0]], 4);
            assert_eq!(t.g.gained[others[1]], 0);
            assert_eq!(t.g.gained[sender], 2, "出題的人拿平均");
            for s in 0..3 {
                t.act(s, Action::Ready).unwrap();
            }
            t.wait(Duration::from_secs(1));
            assert_eq!(t.g.stage, Stage::Reveal, "至少看完動畫");
            t.wait(REVEAL_MIN);
            assert_eq!(t.g.records.len(), k + 1);
        }
        assert!(t.g.finished());
        assert_eq!(t.g.harmony(), Some(50));
        assert_eq!(t.g.scores.iter().sum::<u32>(), 18);
        let v = t.g.view(None, t.now);
        assert_eq!(v["records"].as_array().unwrap().len(), 3);
    }

    #[test]
    fn target_stays_hidden_until_the_reveal() {
        let mut t = Table::new(3, opts());
        // 還在出題：只看得到自己的目標
        for d in &mut t.g.drafts {
            d.target = 77;
        }
        assert_eq!(t.g.view(Some(1), t.now)["draft"]["target"], 77);
        assert!(t.g.view(None, t.now)["draft"].is_null());
        assert!(!t.g.view(None, t.now).to_string().contains("77"));
        t.write_all();
        let sender = t.g.sender;
        let other = (sender + 1) % 3;
        t.act(other, Action::Guess { at: 33, lock: true }).unwrap();
        assert_eq!(t.g.view(Some(sender), t.now)["question"]["target"], 77);
        for seat in [Some((sender + 2) % 3), None] {
            let v = t.g.view(seat, t.now);
            assert!(v["question"]["target"].is_null());
            assert!(v["guesses"].is_null());
            assert_eq!(v["seats"][other]["locked"], true);
            assert!(!v.to_string().contains("33"), "別人的指針公布前看不到");
        }
        assert_eq!(t.g.view(Some(other), t.now)["myGuess"], 33);
    }

    #[test]
    fn time_runs_out_and_missing_people_are_skipped() {
        let mut t = Table::new(3, opts());
        t.act(1, Action::Clue { card: 1, text: "阿嬤的菜櫥".into() }).unwrap();
        t.wait(Duration::from_secs(90));
        assert_eq!((t.g.stage, t.g.sender, t.g.queued), (Stage::Guess, 1, 1));
        t.act(0, Action::Guess { at: 10, lock: false }).unwrap();
        t.wait(Duration::from_secs(45));
        assert_eq!(t.g.stage, Stage::Reveal);
        // 座位 0 只轉了沒鎖定也算；座位 2 沒動過就沒猜
        assert_eq!(t.g.records[0].guesses.len(), 1);
        t.wait(REVEAL_TIME);
        assert!(t.g.finished());

        // 都沒人寫：直接下一輪或結束
        let mut t = Table::new(2, opts());
        t.wait(Duration::from_secs(90));
        assert!(t.g.finished());
        assert!(t.g.winners.is_empty() && t.g.harmony().is_none());
    }

    #[test]
    fn swap_once_and_the_sender_cannot_talk() {
        let mut t = Table::new(2, opts());
        let before = t.g.drafts[0].cards;
        t.act(0, Action::Swap).unwrap();
        assert_ne!(t.g.drafts[0].cards, before);
        assert!(t.act(0, Action::Swap).is_err());
        t.write_all();
        let sender = t.g.sender;
        assert!(matches!(t.with(|g, ctx| g.chat(Some(sender), "右邊一點", ctx)), Chat::Drop));
        assert!(matches!(t.with(|g, ctx| g.chat(Some(1 - sender), "右邊？", ctx)), Chat::Show));
    }

    #[test]
    fn offline_people_do_not_block() {
        let mut t = Table::new(3, opts());
        t.with(|g, ctx| g.presence(2, false, ctx));
        t.act(0, Action::Clue { card: 0, text: "珍珠奶茶店員".into() }).unwrap();
        t.act(1, Action::Clue { card: 0, text: "珍珠奶茶店員".into() }).unwrap();
        assert_eq!(t.g.stage, Stage::Guess);
        let other = 1 - t.g.sender;
        t.act(other, Action::Guess { at: 50, lock: true }).unwrap();
        assert_eq!(t.g.stage, Stage::Reveal);
    }
}
