//! 台灣麻將的牌：編號、胡牌的拆法、聽哪幾張、算台、離胡牌還差幾張。牌局流程在上一層的 `mahjong.rs`。

use std::collections::HashMap;

/// 牌的種類：0–8 萬、9–17 筒、18–26 索、27–30 東南西北、31 中、32 發、33 白、34–37 春夏秋冬、38–41 梅蘭竹菊
pub type Kind = u8;
/// 花牌以外有幾種
pub const KINDS: usize = 34;
pub type Counts = [u8; KINDS];
/// 胡牌是五組加一對
pub const SETS: usize = 5;
pub const EAST: Kind = 27;
pub const RED: Kind = 31;
pub const SPRING: Kind = 34;

pub fn is_flower(k: Kind) -> bool {
    k >= SPRING
}

pub fn is_honor(k: Kind) -> bool {
    (EAST..SPRING).contains(&k)
}

pub fn count(hand: &Counts) -> usize {
    hand.iter().map(|&n| n as usize).sum()
}

/// 攤成一張一張的（由小到大）
pub fn list(hand: &Counts) -> Vec<Kind> {
    (0..KINDS).flat_map(|k| std::iter::repeat_n(k as Kind, hand[k] as usize)).collect()
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum MeldKind {
    Chow,
    Pong,
    /// 別人打的第四張
    Kong,
    /// 暗槓：四張都是自己摸的，別人看不到是什麼
    Hidden,
    /// 碰了之後自己又摸到第四張
    Added,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Meld {
    pub kind: MeldKind,
    /// 順子是最小的那張
    pub tile: Kind,
    /// 拿的是哪一張、向誰拿的（暗槓沒有）
    pub taken: Option<(Kind, usize)>,
}

impl Meld {
    pub fn tiles(&self) -> Vec<Kind> {
        match self.kind {
            MeldKind::Chow => vec![self.tile, self.tile + 1, self.tile + 2],
            MeldKind::Pong => vec![self.tile; 3],
            _ => vec![self.tile; 4],
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Set {
    Run(Kind),
    Triple(Kind),
}

/// 手牌的一種拆法
#[derive(Clone, Debug)]
pub struct Split {
    pub pair: Kind,
    pub sets: Vec<Set>,
}

/// 從 `k` 開始能不能組成順子
fn starts_run(hand: &Counts, k: usize) -> bool {
    k < EAST as usize && k % 9 < 7 && hand[k] > 0 && hand[k + 1] > 0 && hand[k + 2] > 0
}

/// 手牌拆成 `sets` 組加一對的所有拆法（順序不同的可能重複）
pub fn splits(hand: &Counts, sets: usize) -> Vec<Split> {
    fn peel(rest: &mut Counts, from: usize, picked: &mut Vec<Set>, pair: Kind, out: &mut Vec<Split>) {
        let Some(k) = (from..KINDS).find(|&k| rest[k] > 0) else {
            out.push(Split { pair, sets: picked.clone() });
            return;
        };
        if rest[k] >= 3 {
            rest[k] -= 3;
            picked.push(Set::Triple(k as Kind));
            peel(rest, k, picked, pair, out);
            picked.pop();
            rest[k] += 3;
        }
        if starts_run(rest, k) {
            (k..k + 3).for_each(|i| rest[i] -= 1);
            picked.push(Set::Run(k as Kind));
            peel(rest, k, picked, pair, out);
            picked.pop();
            (k..k + 3).for_each(|i| rest[i] += 1);
        }
    }
    let mut out = Vec::new();
    if count(hand) != sets * 3 + 2 {
        return out;
    }
    for pair in 0..KINDS {
        if hand[pair] >= 2 {
            let mut rest = *hand;
            rest[pair] -= 2;
            peel(&mut rest, 0, &mut Vec::new(), pair as Kind, &mut out);
        }
    }
    out
}

/// 是不是 `sets` 組加一對
pub fn wins(hand: &Counts, sets: usize) -> bool {
    fn clear(rest: &mut Counts, from: usize) -> bool {
        let Some(k) = (from..KINDS).find(|&k| rest[k] > 0) else { return true };
        if rest[k] >= 3 {
            rest[k] -= 3;
            let ok = clear(rest, k);
            rest[k] += 3;
            if ok {
                return true;
            }
        }
        if !starts_run(rest, k) {
            return false;
        }
        (k..k + 3).for_each(|i| rest[i] -= 1);
        let ok = clear(rest, k);
        (k..k + 3).for_each(|i| rest[i] += 1);
        ok
    }
    if count(hand) != sets * 3 + 2 {
        return false;
    }
    (0..KINDS).any(|pair| {
        hand[pair] >= 2 && {
            let mut rest = *hand;
            rest[pair] -= 2;
            clear(&mut rest, 0)
        }
    })
}

/// 聽哪幾張；自己已經拿了四張的不算
pub fn waits(hand: &Counts, melds: &[Meld]) -> Vec<Kind> {
    let sets = SETS - melds.len();
    let mut hand = *hand;
    if count(&hand) != sets * 3 + 1 {
        return Vec::new();
    }
    let mut held = hand;
    melds.iter().flat_map(Meld::tiles).for_each(|k| held[k as usize] += 1);
    (0..KINDS)
        .filter(|&k| {
            // 旁邊都沒有牌的不可能是聽的牌
            let near = hand[k] > 0
                || (k < EAST as usize && ((k % 9 > 0 && hand[k - 1] > 0) || (k % 9 < 8 && hand[k + 1] > 0)));
            if held[k] >= 4 || !near {
                return false;
            }
            hand[k] += 1;
            let ok = wins(&hand, sets);
            hand[k] -= 1;
            ok
        })
        .map(|k| k as Kind)
        .collect()
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum First {
    /// 莊家一開始就胡
    Heaven,
    /// 閒家第一次摸牌就胡
    Earth,
    /// 閒家還沒摸過牌就胡別人打的
    Human,
}

/// 胡牌的那一刻，算台要用的東西
#[derive(Clone, Copy)]
pub struct Win<'a> {
    /// 手牌，含胡的那張
    pub hand: Counts,
    pub melds: &'a [Meld],
    pub flowers: &'a [Kind],
    pub tile: Kind,
    pub selfdraw: bool,
    /// 門風、圈風：0 東、1 南、2 西、3 北
    pub seat_wind: u8,
    pub round_wind: u8,
    pub robbed: bool,
    pub after_kong: bool,
    /// 牌牆的最後一張
    pub last: bool,
    pub first: Option<First>,
}

pub type Tai = Vec<(&'static str, u32)>;

pub fn total(tai: &Tai) -> u32 {
    tai.iter().map(|t| t.1).sum()
}

/// 算台，拆法不只一種時取最多台的。莊家的台不在這裡（要看是誰付錢）
pub fn score(win: &Win) -> Option<Tai> {
    splits(&win.hand, SETS - win.melds.len()).iter().map(|s| breakdown(win, s)).max_by_key(total)
}

fn breakdown(win: &Win, split: &Split) -> Tai {
    let mut tai = Tai::new();
    let tile = win.tile;
    let open = win.melds.iter().filter(|m| m.kind != MeldKind::Hidden).count();
    let mut runs: Vec<Kind> = win.melds.iter().filter(|m| m.kind == MeldKind::Chow).map(|m| m.tile).collect();
    let mut triples: Vec<Kind> = win.melds.iter().filter(|m| m.kind != MeldKind::Chow).map(|m| m.tile).collect();
    let mut hidden = win.melds.iter().filter(|m| m.kind == MeldKind::Hidden).count();
    for set in &split.sets {
        match *set {
            Set::Run(k) => runs.push(k),
            Set::Triple(k) => {
                triples.push(k);
                // 胡別人的牌才湊成的刻子不算暗刻；手上本來就有三張、第四張拿去湊順子的還是算
                if win.selfdraw || k != tile || win.hand[k as usize] > 3 {
                    hidden += 1;
                }
            }
        }
    }

    match win.first {
        Some(First::Heaven) => tai.push(("天胡", 24)),
        Some(First::Earth) => tai.push(("地胡", 16)),
        Some(First::Human) => tai.push(("人胡", 8)),
        None => {
            match (open == 0, win.selfdraw) {
                (true, true) => tai.push(("門清自摸", 3)),
                (true, false) => tai.push(("門清", 1)),
                (false, true) => tai.push(("自摸", 1)),
                _ => {}
            }
            if open == SETS {
                tai.push(if win.selfdraw { ("半求人", 1) } else { ("全求人", 2) });
            } else {
                let mut before = win.hand;
                before[tile as usize] -= 1;
                if waits(&before, win.melds).len() == 1 {
                    tai.push(("獨聽", 1));
                }
            }
        }
    }
    if win.robbed {
        tai.push(("搶槓", 1));
    }
    if win.after_kong && win.selfdraw {
        tai.push(("槓上開花", 1));
    }
    if win.last {
        tai.push(if win.selfdraw { ("海底撈月", 1) } else { ("河底撈魚", 1) });
    }

    // 整副牌的樣子
    let kinds = || runs.iter().chain(&triples).chain([&split.pair]).copied();
    let honors = kinds().any(is_honor);
    let mut suits: Vec<u8> = kinds().filter(|&k| !is_honor(k)).map(|k| k / 9).collect();
    suits.sort_unstable();
    suits.dedup();
    match (suits.len(), honors) {
        (0, _) => tai.push(("字一色", 16)),
        (1, false) => tai.push(("清一色", 8)),
        (1, true) => tai.push(("混一色", 4)),
        _ => {}
    }
    if runs.is_empty() && !suits.is_empty() {
        tai.push(("碰碰胡", 4));
    }
    // 兩面聽：胡的牌接在搭子的頭或尾，而且另一頭也能接
    let both_ends = split.sets.iter().any(|s| match *s {
        Set::Run(k) => (tile == k && k % 9 != 6) || (tile == k + 2 && k % 9 != 0),
        Set::Triple(_) => false,
    });
    if triples.is_empty() && !honors && win.flowers.is_empty() && !win.selfdraw && both_ends {
        tai.push(("平胡", 2));
    }
    match hidden {
        3 => tai.push(("三暗刻", 2)),
        4 => tai.push(("四暗刻", 5)),
        5 => tai.push(("五暗刻", 8)),
        _ => {}
    }

    // 字牌的刻子
    let has = |k: Kind| triples.contains(&k);
    let dragons = (RED..RED + 3).filter(|&k| has(k)).count();
    if dragons == 3 {
        tai.push(("大三元", 8));
    } else if dragons == 2 && (RED..RED + 3).contains(&split.pair) {
        tai.push(("小三元", 4));
    } else {
        for (i, name) in ["紅中", "青發", "白板"].into_iter().enumerate() {
            if has(RED + i as Kind) {
                tai.push((name, 1));
            }
        }
    }
    let winds = (EAST..EAST + 4).filter(|&k| has(k)).count();
    if winds == 4 {
        tai.push(("大四喜", 16));
    } else if winds == 3 && (EAST..EAST + 4).contains(&split.pair) {
        tai.push(("小四喜", 8));
    } else {
        if has(EAST + win.round_wind) {
            tai.push(("圈風", 1));
        }
        if has(EAST + win.seat_wind) {
            tai.push(("門風", 1));
        }
    }

    for first in [SPRING, SPRING + 4] {
        let have = win.flowers.iter().filter(|&&f| (first..first + 4).contains(&f)).count();
        if have == 4 {
            tai.push(("花槓", 2));
        } else if win.flowers.contains(&(first + win.seat_wind)) {
            tai.push(("正花", 1));
        }
    }
    tai
}

/// 一門花色湊出 m 組、j 對，最少要補幾張：`[m][j]`
type Need = [[u8; 2]; SETS + 1];
const FAR: u8 = 60;

/// 離胡牌還差幾張。每門花色的結果記起來，一直換一張牌試的時候才快
#[derive(Default)]
pub struct Memo {
    suits: HashMap<u32, Need>,
}

impl Memo {
    /// 還要補幾張才湊得出 `sets` 組加一對：0 是胡了，1 是聽牌
    pub fn distance(&mut self, hand: &Counts, sets: usize) -> u8 {
        let mut all = [[FAR; 2]; SETS + 1];
        all[0][0] = 0;
        for suit in 0..4 {
            let need = if suit < 3 { self.suit(&hand[suit * 9..suit * 9 + 9]) } else { honors(&hand[27..]) };
            let mut next = [[FAR; 2]; SETS + 1];
            for m in 0..=sets {
                for j in 0..2 {
                    if all[m][j] >= FAR {
                        continue;
                    }
                    for m2 in 0..=sets - m {
                        for j2 in 0..2 - j {
                            let slot = &mut next[m + m2][j + j2];
                            *slot = (*slot).min(all[m][j] + need[m2][j2]);
                        }
                    }
                }
            }
            all = next;
        }
        all[sets][1]
    }

    fn suit(&mut self, tiles: &[u8]) -> Need {
        let key = tiles.iter().fold(0u32, |k, &n| k * 5 + n as u32);
        if let Some(need) = self.suits.get(&key) {
            return *need;
        }
        if self.suits.len() > 60_000 {
            self.suits.clear();
        }
        let need = suit_need(tiles);
        self.suits.insert(key, need);
        need
    }
}

/// 一格一格往右決定：這一格開始幾個順子、有沒有刻子、有沒有對子，超過手上張數的就是要補的
fn suit_need(tiles: &[u8]) -> Need {
    // [組數][對子][上一格開始的順子][上上格開始的順子]
    type Row = [[[[u8; 5]; 5]; 2]; SETS + 1];
    let empty: Row = [[[[FAR; 5]; 5]; 2]; SETS + 1];
    let mut row = empty;
    row[0][0][0][0] = 0;
    for (i, &have) in tiles.iter().enumerate() {
        let mut next = empty;
        for m in 0..=SETS {
            for j in 0..2 {
                for a in 0..5 {
                    for b in 0..5 - a {
                        let cost = row[m][j][a][b];
                        if cost >= FAR {
                            continue;
                        }
                        for r in 0..=if i < 7 { (SETS - m).min(4 - a - b) } else { 0 } {
                            for t in 0..=(SETS - m - r).min(1) {
                                for p in 0..2 - j {
                                    let used = a + b + r + 3 * t + 2 * p;
                                    if used > 4 {
                                        continue;
                                    }
                                    let slot = &mut next[m + r + t][j + p][r][a];
                                    *slot = (*slot).min(cost + (used as u8).saturating_sub(have));
                                }
                            }
                        }
                    }
                }
            }
        }
        row = next;
    }
    let mut need = [[FAR; 2]; SETS + 1];
    for (m, out) in need.iter_mut().enumerate() {
        for (j, slot) in out.iter_mut().enumerate() {
            *slot = row[m][j][0][0];
        }
    }
    need
}

fn honors(tiles: &[u8]) -> Need {
    let mut need = [[FAR; 2]; SETS + 1];
    need[0][0] = 0;
    for &have in tiles {
        for m in (0..=SETS).rev() {
            for j in (0..2).rev() {
                let mut best = need[m][j];
                if m > 0 {
                    best = best.min(need[m - 1][j] + 3u8.saturating_sub(have));
                }
                if j > 0 {
                    best = best.min(need[m][j - 1] + 2u8.saturating_sub(have));
                }
                need[m][j] = best;
            }
        }
    }
    need
}

/// 測試用的寫法：`123m55p` = 一二三萬、兩張五筒；m 萬、p 筒、s 索、z 字（1–7 = 東南西北中發白）
#[cfg(test)]
pub fn tiles(text: &str) -> Vec<Kind> {
    let mut out = Vec::new();
    let mut digits = Vec::new();
    for c in text.chars() {
        match c.to_digit(10) {
            Some(d) => digits.push(d as Kind - 1),
            None => {
                let base = match c {
                    'm' => 0,
                    'p' => 9,
                    's' => 18,
                    'z' => EAST,
                    _ => continue,
                };
                out.extend(digits.drain(..).map(|d| base + d));
            }
        }
    }
    out
}

#[cfg(test)]
pub fn counts(text: &str) -> Counts {
    let mut hand = [0; KINDS];
    tiles(text).iter().for_each(|&k| hand[k as usize] += 1);
    hand
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::party::Rng;

    fn open(kind: MeldKind, text: &str) -> Meld {
        let tile = tiles(text)[0];
        Meld { kind, tile, taken: (kind != MeldKind::Hidden).then_some((tile, 0)) }
    }

    /// 胡 `tile`（手牌不含它），閒家、門風南、圈風東
    fn tai(hand: &str, tile: &str, melds: &[Meld], change: impl Fn(&mut Win)) -> Vec<(&'static str, u32)> {
        let tile = tiles(tile)[0];
        let mut all = counts(hand);
        all[tile as usize] += 1;
        let mut win = Win {
            hand: all,
            melds,
            flowers: &[],
            tile,
            selfdraw: false,
            seat_wind: 1,
            round_wind: 0,
            robbed: false,
            after_kong: false,
            last: false,
            first: None,
        };
        change(&mut win);
        let mut list = score(&win).expect("要能胡");
        list.sort();
        list
    }

    fn sorted(list: &[(&'static str, u32)]) -> Vec<(&'static str, u32)> {
        let mut list = list.to_vec();
        list.sort();
        list
    }

    #[test]
    fn winning_shapes() {
        assert!(wins(&counts("123456789m123p55s123s"), 5));
        assert!(wins(&counts("111222333m444555p66p"), 5));
        assert!(!wins(&counts("123456789m123p5s6s123s"), 5));
        // 只差一組的手牌，組數不對就不是
        assert!(wins(&counts("123m55p"), 1));
        assert!(!wins(&counts("123m55p"), 2));
        assert_eq!(splits(&counts("111222333m444555p66p"), 5).len(), 2, "三個刻子也可以是三個順子");
    }

    #[test]
    fn waits_cover_every_tile() {
        let w = |text: &str| waits(&counts(text), &[]);
        assert_eq!(w("123456789m123p5s123s"), tiles("5s"));
        assert_eq!(w("123456789m12355p23s"), tiles("14s"));
        assert_eq!(w("123456m345p11z67s333z"), tiles("58s"));
        // 三面聽
        assert_eq!(w("123m123p11z34567s111p"), tiles("258s"));
        assert_eq!(w("123m123p11z23456s333z"), tiles("147s"));
        // 自己拿光的不算
        assert_eq!(
            waits(
                &counts("4m"),
                &[
                    open(MeldKind::Pong, "1p"),
                    open(MeldKind::Pong, "2p"),
                    open(MeldKind::Pong, "3p"),
                    open(MeldKind::Pong, "5p"),
                    open(MeldKind::Pong, "4m"),
                ]
            ),
            Vec::<Kind>::new()
        );
    }

    #[test]
    fn plain_and_two_sided_hands() {
        // 門清平胡
        assert_eq!(tai("123456789m12355p23s", "4s", &[], |_| ()), sorted(&[("門清", 1), ("平胡", 2)]));
        // 自摸就不是平胡
        assert_eq!(tai("123456789m12355p23s", "4s", &[], |w| w.selfdraw = true), sorted(&[("門清自摸", 3)]));
        // 有花、有字、聽一張都不是平胡
        assert_eq!(tai("123456789m12355p23s", "4s", &[], |w| w.flowers = &[SPRING]), sorted(&[("門清", 1)]));
        assert_eq!(tai("123456789m12355p12s", "3s", &[], |_| ()), sorted(&[("門清", 1), ("獨聽", 1)]));
        assert_eq!(tai("123456789m12355p24s", "3s", &[], |_| ()), sorted(&[("門清", 1), ("獨聽", 1)]));
        // 正花照門風：南家是夏和蘭
        assert_eq!(
            tai("123456789m12355p23s", "4s", &[], |w| w.flowers = &[SPRING + 1, SPRING + 5]),
            sorted(&[("門清", 1), ("正花", 1), ("正花", 1)])
        );
        assert_eq!(
            tai("123456789m12355p23s", "4s", &[], |w| w.flowers = &[34, 35, 36, 37]),
            sorted(&[("門清", 1), ("花槓", 2)])
        );
    }

    #[test]
    fn triplets_and_who_completed_them() {
        // 聽兩個對子，胡別人的：那一組不算暗刻，剩三組暗刻加一組順子
        assert_eq!(tai("111m222p333s55m66p789s", "5m", &[], |_| ()), sorted(&[("門清", 1), ("三暗刻", 2)]));
        // 自己摸到就是四暗刻
        assert_eq!(
            tai("111m222p333s55m66p789s", "5m", &[], |w| w.selfdraw = true),
            sorted(&[("門清自摸", 3), ("四暗刻", 5)])
        );
        // 五組都是刻子
        assert_eq!(
            tai("111m222p333s55m66p777s", "5m", &[], |w| w.selfdraw = true),
            sorted(&[("門清自摸", 3), ("五暗刻", 8), ("碰碰胡", 4)])
        );
        // 暗槓算暗刻，也還是門清
        let hidden = [open(MeldKind::Hidden, "9p")];
        assert_eq!(tai("111m222p34567s55m", "2s", &hidden, |_| ()), sorted(&[("門清", 1), ("三暗刻", 2)]));
        // 手上三張一樣的，第四張拿去湊順子：三張還是暗刻
        assert_eq!(tai("111m222p44456s99m789s", "4s", &[], |_| ()), sorted(&[("門清", 1), ("三暗刻", 2)]));
    }

    #[test]
    fn calls_change_the_tai() {
        let four = [
            open(MeldKind::Chow, "1m"),
            open(MeldKind::Pong, "9s"),
            open(MeldKind::Chow, "4p"),
            open(MeldKind::Pong, "7z"),
        ];
        assert_eq!(tai("55m45m", "6m", &four, |_| ()), sorted(&[("白板", 1)]));
        let five = [four[0], four[1], four[2], four[3], open(MeldKind::Pong, "1z")];
        assert_eq!(tai("5m", "5m", &five, |_| ()), sorted(&[("全求人", 2), ("白板", 1), ("圈風", 1)]));
        assert_eq!(
            tai("5m", "5m", &five, |w| w.selfdraw = true),
            sorted(&[("自摸", 1), ("半求人", 1), ("白板", 1), ("圈風", 1)])
        );
    }

    #[test]
    fn suits_and_honors() {
        assert_eq!(tai("123456789m12355m23m", "4m", &[], |_| ()), sorted(&[("門清", 1), ("清一色", 8), ("平胡", 2)]));
        assert_eq!(tai("123456789m111z22z55m", "5m", &[], |_| ()), sorted(&[("門清", 1), ("混一色", 4), ("圈風", 1)]));
        assert_eq!(
            tai("1112223335556677z", "7z", &[], |w| w.selfdraw = true),
            sorted(&[("門清自摸", 3), ("字一色", 16), ("五暗刻", 8), ("小三元", 4), ("圈風", 1), ("門風", 1)])
        );
        assert_eq!(tai("123m456p55566677z99p", "7z", &[], |_| ()), sorted(&[("門清", 1), ("大三元", 8)]));
        assert_eq!(
            tai("111222333z44z567p3s4s", "5s", &[], |_| ()),
            sorted(&[("門清", 1), ("小四喜", 8), ("三暗刻", 2)])
        );
        assert_eq!(
            tai("111222333444z56p99s", "7p", &[], |_| ()),
            sorted(&[("門清", 1), ("大四喜", 16), ("四暗刻", 5)])
        );
    }

    #[test]
    fn special_moments() {
        let base = "123456789m12355p24s";
        assert_eq!(
            tai(base, "3s", &[], |w| (w.selfdraw, w.after_kong) = (true, true)),
            sorted(&[("門清自摸", 3), ("獨聽", 1), ("槓上開花", 1)])
        );
        assert_eq!(tai(base, "3s", &[], |w| w.robbed = true), sorted(&[("門清", 1), ("獨聽", 1), ("搶槓", 1)]));
        assert_eq!(tai(base, "3s", &[], |w| w.last = true), sorted(&[("門清", 1), ("獨聽", 1), ("河底撈魚", 1)]));
        assert_eq!(
            tai(base, "3s", &[], |w| (w.selfdraw, w.first) = (true, Some(First::Heaven))),
            sorted(&[("天胡", 24)])
        );
        assert_eq!(tai(base, "3s", &[], |w| w.first = Some(First::Human)), sorted(&[("人胡", 8)]));
    }

    #[test]
    fn the_best_split_wins() {
        // 三個連號的刻子也能拆成三個順子：要選台多的（刻子）
        let list = tai("222333444p55m66677p", "7p", &[], |w| w.selfdraw = true);
        assert_eq!(list, sorted(&[("門清自摸", 3), ("五暗刻", 8), ("碰碰胡", 4)]));
    }

    #[test]
    fn distance_matches_wins_and_waits() {
        let mut memo = Memo::default();
        assert_eq!(memo.distance(&counts("123456789m12355p234s"), 5), 0);
        assert_eq!(memo.distance(&counts("123456789m12355p23s"), 5), 1);
        assert_eq!(memo.distance(&counts("123456789m12355p2s8s"), 5), 2);
        assert_eq!(memo.distance(&counts("147m258p369s1234567z"), 5), 11);
        let mut rng = Rng::new();
        let mut near = 0;
        for round in 0..4000 {
            // 從能胡的牌換掉幾張，才會常常遇到快胡的
            let mut hand: Counts = [0; KINDS];
            while count(&hand) < 15 {
                let k = rng.below(KINDS);
                let ks = if k < 27 && k % 9 < 7 && rng.chance(0.6) { [k, k + 1, k + 2] } else { [k; 3] };
                ks.iter().for_each(|&k| hand[k] += 1);
                if hand.iter().any(|&n| n > 4) {
                    ks.iter().for_each(|&k| hand[k] -= 1);
                }
            }
            let pair = (0..KINDS).cycle().skip(rng.below(KINDS)).find(|&k| hand[k] <= 2).unwrap();
            hand[pair] += 2;
            assert_eq!(memo.distance(&hand, 5), 0);
            for _ in 0..round % 4 {
                let out = *list(&hand).get(rng.below(17)).unwrap() as usize;
                let inn = (0..KINDS).cycle().skip(rng.below(KINDS)).find(|&k| hand[k] < 4).unwrap();
                hand[out] -= 1;
                hand[inn] += 1;
            }
            let d = memo.distance(&hand, 5);
            assert_eq!(d == 0, wins(&hand, 5));
            assert!(d <= (round % 4) as u8, "換掉 n 張最多差 n 張");
            let drop = list(&hand)[rng.below(17)] as usize;
            hand[drop] -= 1;
            let ready = waits(&hand, &[]);
            assert_eq!(memo.distance(&hand, 5) == 1, !ready.is_empty(), "{:?}", list(&hand));
            near += usize::from(!ready.is_empty());
        }
        assert!(near > 500, "要真的測到聽牌的手牌：{near}");
    }
}
