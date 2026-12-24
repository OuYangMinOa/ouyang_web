//! 電腦怎麼打麻將：打哪張離胡牌最近、還有最多張牌可以進；有人快胡的時候挑安全的打。
//! 只用自己的手牌和桌上看得到的牌。

use super::hand::{Counts, EAST, KINDS, Kind, Memo, RED, is_honor};

/// 四種個性
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Style {
    /// 有人快聽牌就不冒險
    Careful,
    /// 看到就碰，愛做碰碰胡
    Pong,
    /// 想做清一色、混一色
    Flush,
    /// 只求快，什麼都吃
    Quick,
}

/// 別人看起來多危險
#[derive(Clone, Debug)]
pub struct Rival {
    /// 0 沒事～1 幾乎確定聽牌了
    pub threat: f64,
    /// 他自己打過的牌
    pub thrown: Counts,
    /// 吃碰的全是同一門花色
    pub suit: Option<u8>,
}

/// 輪到電腦時看得到的東西
pub struct Look {
    /// 手牌（不含吃碰的）
    pub hand: Counts,
    /// 還要湊幾組
    pub sets: usize,
    /// 每種牌看得到幾張：自己的手牌、大家打出來的、亮出來的
    pub seen: Counts,
    /// 自己吃碰的牌（看是不是在做一門花色）
    pub melds: Vec<Kind>,
    /// 刻子有台的字牌：三元牌、圈風、門風
    pub valued: Vec<Kind>,
    pub rivals: Vec<Rival>,
    pub style: Style,
}

/// 能不能吃、碰、槓；`low` 是順子最小的那張
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Take {
    Chow(Kind),
    Pong,
    Kong,
}

impl Look {
    fn left(&self, k: usize) -> u32 {
        4u32.saturating_sub(self.seen[k] as u32)
    }

    /// 最多的那門花色和它的張數（字牌兩邊都算得上）
    fn lean(&self) -> (u8, usize) {
        let mut have = [0usize; 3];
        for k in 0..EAST as usize {
            have[k / 9] += self.hand[k] as usize;
        }
        for &k in self.melds.iter().filter(|&&k| !is_honor(k)) {
            have[k as usize / 9] += 1;
        }
        let honors = (EAST as usize..KINDS).map(|k| self.hand[k] as usize).sum::<usize>()
            + self.melds.iter().filter(|&&k| is_honor(k)).count();
        let suit = (0..3).max_by_key(|&s| have[s]).unwrap_or(0);
        (suit as u8, have[suit] + honors)
    }

    /// 打這張會不會放槍，0～1
    fn danger(&self, k: usize) -> f64 {
        let base = if is_honor(k as Kind) {
            // 字牌只能拿去當對子或刻子
            [0.75, 0.6, 0.35, 0.08, 0.0][self.seen[k].min(4) as usize]
        } else {
            let edge = [0.55, 0.75, 0.95, 1.0, 1.0, 1.0, 0.95, 0.75, 0.55][k % 9];
            edge * (1.0 - 0.13 * self.seen[k].min(4) as f64)
        };
        let mut worst = 0.0f64;
        for rival in &self.rivals {
            let mut risk = base * rival.threat;
            if rival.thrown[k] > 0 {
                risk *= 0.25;
            }
            match rival.suit {
                Some(suit) if is_honor(k as Kind) || k / 9 == suit as usize => risk *= 1.35,
                Some(_) => risk *= 0.35,
                None => {}
            }
            worst = worst.max(risk);
        }
        worst.min(1.0)
    }
}

/// 摸到哪些牌會更近，總共還剩幾張
fn accepts(look: &Look, hand: &mut Counts, sets: usize, distance: u8, memo: &mut Memo) -> u32 {
    let mut sum = 0;
    for k in 0..KINDS {
        let left = look.left(k);
        if left == 0 || hand[k] >= 4 {
            continue;
        }
        let near =
            hand[k] > 0 || (k < EAST as usize && (k / 9 * 9..k / 9 * 9 + 9).any(|n| n.abs_diff(k) <= 2 && hand[n] > 0));
        // 手上完全沒關係的牌，只有缺的組數比搭子多時才有用，差別不大就不算
        if !near {
            continue;
        }
        hand[k] += 1;
        if memo.distance(hand, sets) < distance {
            sum += left;
        }
        hand[k] -= 1;
    }
    sum
}

/// 打哪一張
pub fn discard(look: &Look, memo: &mut Memo) -> Kind {
    let mut hand = look.hand;
    let mut options: Vec<(usize, u8)> = Vec::new();
    for k in 0..KINDS {
        if hand[k] > 0 {
            hand[k] -= 1;
            options.push((k, memo.distance(&hand, look.sets)));
            hand[k] += 1;
        }
    }
    let min = options.iter().map(|o| o.1).min().unwrap_or(0);
    let threat = look.rivals.iter().map(|r| r.threat).fold(0.0, f64::max);
    // 自己離胡牌越遠，越不值得冒險
    let fear = match min {
        0 | 1 => 14.0,
        2 => 34.0,
        3 => 70.0,
        _ => 110.0,
    } * if look.style == Style::Careful { 1.4 } else { 1.0 };
    let (suit, same) = look.lean();
    let flush = match look.style {
        Style::Flush if same >= 8 => 9.0,
        _ if same >= 12 => 7.0,
        _ => 0.0,
    };
    let mut best = (f64::MIN, options[0].0);
    for (k, distance) in options {
        // 差兩張以上又沒有人在威脅的，不用細算
        if distance > min + 1 || (distance > min && threat < 0.3 && flush == 0.0) {
            continue;
        }
        hand[k] -= 1;
        let mut value = -36.0 * distance as f64 + accepts(look, &mut hand, look.sets, distance, memo) as f64 * 0.55;
        hand[k] += 1;
        value -= look.danger(k) * fear;
        let kind = k as Kind;
        if flush > 0.0 && !is_honor(kind) && kind / 9 != suit {
            value += flush;
        }
        if hand[k] >= 2 {
            value -= if look.style == Style::Pong { 7.0 } else { 0.0 };
            value -= if look.valued.contains(&kind) { 9.0 } else { 0.0 };
        } else if look.valued.contains(&kind) && look.left(k) >= 2 {
            value -= 1.5;
        }
        // 一樣好的時候，字牌和邊張先打
        value += if is_honor(kind) { 1.0 } else { [0.8, 0.4, 0.0, 0.0, 0.0, 0.0, 0.0, 0.4, 0.8][k % 9] };
        if value > best.0 {
            best = (value, k);
        }
    }
    best.1 as Kind
}

/// 別人打的 `tile` 要不要吃碰槓；`options` 是規則允許的
pub fn claim(look: &Look, tile: Kind, options: &[Take], memo: &mut Memo) -> Option<Take> {
    let now = memo.distance(&look.hand, look.sets);
    let (suit, same) = look.lean();
    let going_flush = look.style == Style::Flush && same >= 10;
    let mut best: Option<(f64, Take)> = None;
    for &take in options {
        let mut hand = look.hand;
        let used: Vec<Kind> = match take {
            Take::Chow(low) => (low..low + 3).filter(|&k| k != tile).collect(),
            Take::Pong => vec![tile; 2],
            Take::Kong => vec![tile; 3],
        };
        used.iter().for_each(|&k| hand[k as usize] -= 1);
        let after = memo.distance(&hand, look.sets - 1);
        let valued = look.valued.contains(&tile);
        let ok = match take {
            // 槓可以多摸一張，沒有變遠就槓
            Take::Kong => after <= now,
            Take::Pong => after < now || (after == now && (valued || (look.style == Style::Pong && now >= 2))),
            Take::Chow(_) => after < now,
        };
        // 想做一門花色的不吃別門
        if !ok || (going_flush && !is_honor(tile) && tile / 9 != suit) {
            continue;
        }
        // 還早、又沒有台的牌，穩的人先不急著亮
        if look.style == Style::Careful && after >= 4 && !valued {
            continue;
        }
        let mut value = -10.0 * after as f64;
        value += match take {
            Take::Kong => 3.0,
            Take::Pong => 2.0 + if look.style == Style::Pong { 4.0 } else { 0.0 },
            Take::Chow(_) => accepts(look, &mut hand, look.sets - 1, after, memo) as f64 * 0.1,
        };
        if best.is_none_or(|b| value > b.0) {
            best = Some((value, take));
        }
    }
    best.map(|b| b.1)
}

/// 輪到自己時要不要槓 `tile`；`added` 是把碰過的加成槓（手上只有一張）
pub fn kong(look: &Look, tile: Kind, added: bool, memo: &mut Memo) -> bool {
    let now = memo.distance(&look.hand, look.sets);
    let mut hand = look.hand;
    let sets = if added {
        hand[tile as usize] -= 1;
        look.sets
    } else {
        hand[tile as usize] = 0;
        look.sets - 1
    };
    // 加槓會被搶：有人快胡時中間的牌先留著
    let risky = added && look.danger(tile as usize) > 0.55;
    memo.distance(&hand, sets) <= now && !risky
}

/// 三元牌、圈風、門風
pub fn valued(seat_wind: u8, round_wind: u8) -> Vec<Kind> {
    vec![RED, RED + 1, RED + 2, EAST + seat_wind, EAST + round_wind]
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::mahjong::hand::{SETS, counts, tiles};

    fn look(hand: &str, style: Style) -> Look {
        let hand = counts(hand);
        Look { hand, sets: SETS, seen: hand, melds: Vec::new(), valued: valued(1, 0), rivals: Vec::new(), style }
    }

    #[test]
    fn throws_the_useless_tile_first() {
        let mut memo = Memo::default();
        // 差一張就聽牌，西風沒用
        assert_eq!(discard(&look("123456789m1235p23s3z", Style::Quick), &mut memo), tiles("3z")[0]);
        // 聽牌要留兩面的
        let k = discard(&look("123456789m12355p239s", Style::Quick), &mut memo);
        assert_eq!(k, tiles("9s")[0]);
    }

    #[test]
    fn plays_safe_when_someone_is_ready() {
        let mut memo = Memo::default();
        let mut l = look("147m258p369s1122345z", Style::Careful);
        l.hand[tiles("5s")[0] as usize] += 1;
        l.hand[tiles("4z")[0] as usize] -= 1;
        l.seen = l.hand;
        l.seen[tiles("5z")[0] as usize] = 3;
        l.rivals = vec![Rival { threat: 1.0, thrown: counts("9s"), suit: None }];
        let k = discard(&l, &mut memo);
        assert!([tiles("5z")[0], tiles("9s")[0]].contains(&k), "要打安全牌，不是 {k}");
    }

    #[test]
    fn claims_only_what_helps() {
        let mut memo = Memo::default();
        let l = look("123456789m1235p23s2z", Style::Quick);
        assert_eq!(
            claim(&l, tiles("4s")[0], &[Take::Chow(tiles("2s")[0])], &mut memo),
            Some(Take::Chow(tiles("2s")[0]))
        );
        // 拆掉現成的順子去碰沒有比較近
        let l = look("123456789m12355p24s", Style::Quick);
        assert_eq!(claim(&l, tiles("5p")[0], &[Take::Pong], &mut memo), None);
        // 三元牌的對子要碰
        let l = look("1289m1468p2479s55z36s", Style::Careful);
        assert_eq!(claim(&l, tiles("5z")[0], &[Take::Pong], &mut memo), Some(Take::Pong));
    }

    #[test]
    fn kongs_unless_it_breaks_the_hand() {
        let mut memo = Memo::default();
        assert!(kong(&look("123456789m1111z234p7s", Style::Quick), tiles("1z")[0], false, &mut memo));
        // 四萬拿去湊三組順子，槓掉會變遠
        assert!(!kong(&look("444456m23s55p123789s", Style::Quick), tiles("4m")[0], false, &mut memo));
    }
}
