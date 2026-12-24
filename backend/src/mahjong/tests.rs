use super::hand::{counts, tiles};
use super::*;
use crate::party::{Outbox, Rng, SeatInfo, test_ctx};

struct Table {
    g: Mahjong,
    seats: Vec<SeatInfo>,
    rng: Rng,
    now: Instant,
    events: Vec<Value>,
}

impl Table {
    fn new(humans: usize, options: Options) -> Self {
        let seats: Vec<SeatInfo> = (0..SEATS)
            .map(|i| {
                let bot = i >= humans;
                let name = if bot { Mahjong::bot_name(i - humans + 1) } else { format!("P{i}") };
                SeatInfo { pid: i as u32 + 1, name, bot, online: true }
            })
            .collect();
        let mut rng = Rng::new();
        let now = Instant::now();
        let mut out = Outbox::default();
        let g = Mahjong::start(&options, None, &mut test_ctx(now, &mut rng, &seats, &mut out));
        Self { g, seats, rng, now, events: Vec::new() }
    }

    fn with<R>(&mut self, f: impl FnOnce(&mut Mahjong, &mut Ctx) -> R) -> R {
        let mut out = Outbox::default();
        let result = f(&mut self.g, &mut test_ctx(self.now, &mut self.rng, &self.seats, &mut out));
        self.events.extend(out.events().iter().map(|e| e.1.clone()));
        result
    }

    fn act(&mut self, seat: usize, action: Action) -> Result<(), String> {
        self.with(|g, ctx| g.act(seat, action, ctx))
    }

    fn wait(&mut self, ms: u64) {
        self.now += Duration::from_millis(ms);
        self.with(|g, ctx| g.tick(ctx));
    }

    /// 四個真人，0 號當莊；擺好手牌，`wall` 是接下來依序摸到的牌，後面自動補到剩 `RESERVE` 張以上
    fn rig(hands: [&str; 4], wall: &str, change: impl FnOnce(&mut Options)) -> Self {
        let mut options = Options::default();
        change(&mut options);
        let mut t = Self::new(4, options);
        (t.g.first, t.g.dealer, t.g.turn) = (0, 0, 0);
        for (seat, text) in t.g.seats.iter_mut().zip(hands) {
            *seat = Seat { hand: counts(text), ..Seat::new() };
            assert_eq!(hand::count(&seat.hand), HAND, "{text}");
        }
        t.g.wall = tiles(wall).into_iter().chain([EAST + 3; 40]).collect();
        t.now += DEAL_TIME;
        t.with(|g, ctx| g.tick(ctx));
        assert_eq!((t.g.stage, t.g.turn), (Stage::Turn, 0));
        t
    }

    fn discard(&mut self, seat: usize, tile: &str) {
        self.act(seat, Action::Discard { tile: tiles(tile)[0] }).unwrap();
    }

    fn next(&mut self) {
        assert_eq!(self.g.stage, Stage::Pause);
        self.wait(PAUSE.as_millis() as u64);
    }

    fn tai(&self, winner: usize) -> Vec<(String, u32)> {
        let mut list = self.g.result.as_ref().unwrap().winners[winner].tai.clone();
        list.sort();
        list
    }

    fn delta(&self) -> [i32; 4] {
        self.g.result.as_ref().unwrap().delta
    }
}

/// 桌上所有的牌加起來（含牌牆）
fn all_tiles(g: &Mahjong) -> Vec<Kind> {
    let mut all: Vec<Kind> = g.wall.iter().copied().collect();
    for s in &g.seats {
        all.extend(hand::list(&s.hand));
        all.extend(s.melds.iter().flat_map(Meld::tiles));
        all.extend(&s.flowers);
        all.extend(&s.discards);
    }
    all.sort_unstable();
    all
}

/// 沒有人能吃碰的散牌
const JUNK: &str = "147m258p369s1234567z";

#[test]
fn deals_sixteen_tiles_and_replaces_flowers() {
    for _ in 0..30 {
        let mut t = Table::new(4, Options::default());
        let full: Vec<Kind> = {
            let mut all: Vec<Kind> = (0..SPRING).flat_map(|k| [k; 4]).chain(SPRING..SPRING + 8).collect();
            all.sort_unstable();
            all
        };
        assert_eq!(all_tiles(&t.g), full);
        assert!(t.g.seats.iter().all(|s| hand::count(&s.hand) == HAND));
        t.wait(DEAL_TIME.as_millis() as u64);
        if t.g.stage == Stage::Turn {
            assert_eq!(hand::count(&t.g.seats[t.g.dealer].hand), HAND + 1);
            assert_eq!(all_tiles(&t.g), full);
        }
    }
}

#[test]
fn views_hide_what_you_should_not_know() {
    let mut t = Table::rig([JUNK, "1111m258p369s123456z", JUNK, JUNK], "9m8m7m", |_| ());
    t.discard(0, "9m");
    t.next();
    // 1 號摸到牌，暗槓一萬
    t.act(1, Action::Kong { tile: Some(tiles("1m")[0]) }).unwrap();
    for seat in [Some(0), Some(2), None] {
        let v = t.g.view(seat, t.now);
        let text = v.to_string();
        assert!(!text.contains("wall") && !text.contains("memo"));
        for s in 0..SEATS {
            assert_eq!(v["seats"][s]["hand"], Value::Null, "還沒攤牌不能看別人的手牌");
            assert_eq!(v["seats"][s]["discards"].as_array().unwrap().len(), t.g.seats[s].discards.len());
        }
        assert_eq!(v["seats"][1]["melds"][0]["tiles"], Value::Null, "別人的暗槓只看得到牌背");
        assert_eq!(v["seats"][1]["count"], 14);
        assert_eq!(v["drawn"], Value::Null);
    }
    assert!(t.g.view(None, t.now).get("hand").is_none());
    let mine = t.g.view(Some(1), t.now);
    assert_eq!(mine["seats"][1]["melds"][0]["tiles"], json!([0, 0, 0, 0]));
    assert!(mine["drawn"].is_number() && mine["own"].is_object());
    // 事件是大家都收得到的，也不能說是哪張
    let kong = t.events.iter().find(|e| e["what"] == "kong").unwrap();
    assert_eq!(kong["tile"], Value::Null);
    assert!(t.events.iter().filter(|e| e["type"] == "draw").all(|e| e.get("tile").is_none()));
}

#[test]
fn claims_follow_the_priority() {
    // 0 打五萬：1 可以吃、2 可以碰、3 可以胡
    let hands = [JUNK, "46m147p258s11223344z", "55m147p258s11223344z", "46m123p456p789p11122s"];
    let mut t = Table::rig(hands, "5m", |_| ());
    t.discard(0, "5m");
    assert_eq!(t.g.stage, Stage::Claim);
    assert_eq!(t.g.view(Some(1), t.now)["offer"], json!({ "hu": false, "kong": false, "pon": false, "chi": [3] }));
    assert_eq!(t.g.view(Some(2), t.now)["offer"]["pon"], true);
    assert_eq!(t.g.view(Some(3), t.now)["offer"]["hu"], true);
    // 看不到別人有什麼可以選
    assert!(t.g.view(Some(0), t.now).get("offer").is_none());
    t.act(1, Action::Chi { low: 3 }).unwrap();
    assert_eq!(t.g.stage, Stage::Claim, "要等碰的和胡的");
    t.act(2, Action::Pon).unwrap();
    assert_eq!(t.g.stage, Stage::Claim, "要等胡的");
    t.act(3, Action::Pass).unwrap();
    assert_eq!((t.g.stage, t.g.turn), (Stage::Turn, 2), "碰比吃優先");
    assert_eq!(t.g.seats[2].melds[0], Meld { kind: MeldKind::Pong, tile: 4, taken: Some((4, 0)) });
    assert!(t.g.seats[0].discards.is_empty(), "被碰走的牌不留在河裡");
    // 碰完要打一張，不能槓也不能自摸
    assert!(t.g.kongs().is_empty() && !t.g.can_hu());
    t.discard(2, "1z");
    assert_eq!(hand::count(&t.g.seats[2].hand), 13);
    // 1 號有兩張東，可以碰；過了就輪到 3
    t.act(1, Action::Pass).unwrap();
    assert_eq!(t.g.turn, 3);
    // 放過三號之後不能再說要吃
    assert!(t.act(1, Action::Chi { low: 3 }).is_err());
}

#[test]
fn only_the_next_player_can_chow() {
    let hands = [JUNK, JUNK, "46m147p258s11223344z", JUNK];
    let mut t = Table::rig(hands, "5m", |_| ());
    t.discard(0, "5m");
    assert_eq!(t.g.stage, Stage::Pause);
    // 頭尾不能接：八九萬不能配一筒
    let hands = [JUNK, "89m47p258s112233445z", JUNK, JUNK];
    let mut t = Table::rig(hands, "1p", |_| ());
    t.discard(0, "1p");
    assert_eq!(t.g.stage, Stage::Pause);
}

const READY: &str = "46m123p456p789p11122s";

#[test]
fn one_discard_can_pay_several_winners() {
    let hands = [JUNK, READY, JUNK, READY];
    let mut t = Table::rig(hands, "5m", |_| ());
    // 不讓「人胡」蓋過平常的台
    t.g.calls = 1;
    t.discard(0, "5m");
    t.act(3, Action::Hu).unwrap();
    assert_eq!(t.g.stage, Stage::Claim, "一炮多響要等另一家");
    t.act(1, Action::Hu).unwrap();
    assert_eq!(t.g.stage, Stage::Result);
    // 門清 1、獨聽 1、莊家放槍 1：底 100 + 3 台 × 20
    let expected: Vec<(String, u32)> = [("獨聽", 1), ("莊家", 1), ("門清", 1)].map(|(a, b)| (a.to_owned(), b)).into();
    assert_eq!(t.tai(0), expected);
    assert_eq!(t.delta(), [-320, 160, 0, 160]);

    // 關掉一炮多響：順序在前面的人胡
    let mut t = Table::rig(hands, "5m", |o| o.multi = false);
    t.g.calls = 1;
    t.discard(0, "5m");
    t.act(3, Action::Hu).unwrap();
    assert_eq!(t.g.stage, Stage::Claim, "前面的人還沒決定");
    t.act(1, Action::Hu).unwrap();
    assert_eq!(t.delta(), [-160, 160, 0, 0]);
    let mut t = Table::rig(hands, "5m", |o| o.multi = false);
    t.g.calls = 1;
    t.discard(0, "5m");
    t.act(1, Action::Hu).unwrap();
    assert_eq!(t.g.stage, Stage::Result, "最前面的人胡了就不用等");
}

#[test]
fn passing_a_win_blocks_you_until_your_next_draw() {
    // 0 打五萬，1 放過，摸牌之後恢復；2 又打五萬，1 再放過；3 緊接著也打五萬，1 還沒摸牌就不能胡
    let hands = [JUNK, READY, "5m147p258s11223344z6z", JUNK];
    let mut t = Table::rig(hands, "5m9s9s9s9s8s5m", |_| ());
    t.g.calls = 1;
    t.discard(0, "5m");
    t.act(1, Action::Pass).unwrap();
    assert_eq!(t.g.turn, 1);
    assert!(!t.g.seats[1].skipped, "輪到自己摸牌就恢復");
    t.discard(1, "9s");
    t.next();
    t.discard(2, "5m");
    assert!(t.g.view(Some(1), t.now)["offer"]["hu"] == true);
    t.act(1, Action::Pass).unwrap();
    assert_eq!(t.g.turn, 3);
    assert!(t.g.seats[1].skipped);
    t.g.seats[3].hand[4] += 1;
    t.discard(3, "5m");
    assert_eq!(t.g.stage, Stage::Pause, "剛放過，還沒摸牌不能胡");
}

#[test]
fn an_added_kong_can_be_robbed() {
    let hands = ["55m147p258s11223344z", READY, JUNK, JUNK];
    let mut t = Table::rig(hands, "9s5m", |_| ());
    t.g.seats[0].melds.push(Meld { kind: MeldKind::Pong, tile: 4, taken: Some((4, 3)) });
    t.g.seats[0].hand = counts("5m147p258s112233z");
    t.g.drawn = Some(4);
    t.g.calls = 1;
    t.act(0, Action::Kong { tile: Some(4) }).unwrap();
    assert_eq!(t.g.stage, Stage::Claim);
    let offer = t.g.view(Some(1), t.now)["offer"].clone();
    assert_eq!(offer, json!({ "hu": true, "kong": false, "pon": false, "chi": [] }));
    t.act(1, Action::Hu).unwrap();
    assert!(t.tai(0).contains(&("搶槓".into(), 1)));
    assert_eq!(t.g.seats[0].melds[0].kind, MeldKind::Pong, "被搶走就不算槓");
    assert_eq!(t.g.result.as_ref().unwrap().from, Some(0));

    // 沒有人搶就從牌尾補一張
    let mut t = Table::rig([hands[0], JUNK, JUNK, JUNK], "9s5m", |_| ());
    t.g.seats[0].melds.push(Meld { kind: MeldKind::Pong, tile: 4, taken: Some((4, 3)) });
    t.g.seats[0].hand = counts("5m147p258s112233z");
    let (front, len) = (t.g.wall[0], t.g.wall.len());
    t.act(0, Action::Kong { tile: Some(4) }).unwrap();
    assert_eq!((t.g.stage, t.g.turn, t.g.drawn), (Stage::Turn, 0, Some(EAST + 3)));
    assert_eq!((t.g.wall[0], t.g.wall.len()), (front, len - 1));
}

#[test]
fn a_win_after_a_kong() {
    // 莊家摸到第四張一筒，槓完從牌尾補到五萬
    let mut t = Table::rig(["46m111p456p789p11s222s", JUNK, JUNK, JUNK], "1p", |_| ());
    *t.g.wall.back_mut().unwrap() = 4;
    assert!(!t.g.can_hu());
    t.act(0, Action::Kong { tile: Some(9) }).unwrap();
    t.act(0, Action::Hu).unwrap();
    let list = t.tai(0);
    for name in ["門清自摸", "槓上開花", "獨聽", "莊家"] {
        assert!(list.iter().any(|x| x.0 == name), "{name} {list:?}");
    }
    // 四家裡三家都付，莊家的台每家都算
    let total: u32 = list.iter().map(|x| x.1).sum();
    let pay = 100 + 20 * total as i32;
    assert_eq!(t.delta(), [pay * 3, -pay, -pay, -pay]);
}

#[test]
fn dealer_pays_more_when_someone_else_draws_it() {
    let mut t = Table::rig([JUNK, READY, JUNK, JUNK], "9s5m", |_| ());
    t.g.calls = 1;
    t.g.streak = 2;
    t.discard(0, "9s");
    t.next();
    assert_eq!(t.g.view(Some(1), t.now)["own"]["hu"], true);
    t.act(1, Action::Hu).unwrap();
    // 門清自摸 3、獨聽 1：閒家付 100+80；莊家連二拉二多 5 台
    assert_eq!(t.delta(), [-280, 180 * 2 + 280, -180, -180]);
    // 閒家胡，換 1 號當莊
    for seat in 0..4 {
        t.act(seat, Action::Ready).unwrap();
    }
    assert_eq!((t.g.dealer, t.g.streak, t.g.deals), (1, 0, 2));
    assert_eq!(t.g.chips.iter().sum::<i32>(), 0);
}

#[test]
fn heaven_earth_and_human_wins() {
    let mut t = Table::rig([READY, JUNK, JUNK, JUNK], "5m", |_| ());
    t.act(0, Action::Hu).unwrap();
    assert!(t.tai(0).contains(&("天胡".into(), 24)));
    let mut t = Table::rig([JUNK, READY, JUNK, JUNK], "9s5m", |_| ());
    t.discard(0, "9s");
    t.next();
    t.act(1, Action::Hu).unwrap();
    assert!(t.tai(0).contains(&("地胡".into(), 16)));
    let mut t = Table::rig([JUNK, JUNK, READY, JUNK], "5m", |_| ());
    t.discard(0, "5m");
    t.act(2, Action::Hu).unwrap();
    assert!(t.tai(0).contains(&("人胡".into(), 8)));
}

#[test]
fn washout_keeps_the_dealer() {
    let mut t = Table::rig([JUNK, JUNK, JUNK, JUNK], "9s", |_| ());
    t.g.wall.truncate(RESERVE);
    t.discard(0, "9s");
    t.next();
    assert_eq!(t.g.stage, Stage::Result);
    assert_eq!(t.delta(), [0; 4]);
    t.wait(RESULT_TIME.as_millis() as u64);
    assert_eq!((t.g.dealer, t.g.streak, t.g.stage), (0, 1, Stage::Deal));
}

#[test]
fn a_single_washed_out_hand_has_no_winner() {
    let mut t = Table::rig([JUNK, JUNK, JUNK, JUNK], "9s", |o| o.rounds = 0);
    t.g.wall.truncate(RESERVE);
    t.discard(0, "9s");
    t.next();
    assert_eq!(t.g.stage, Stage::End);
    assert!(t.g.winners.is_empty());
}

#[test]
fn the_last_tile() {
    // 摸到最後一張胡是海底，胡最後一張打出來的是河底，而且最後一張不能吃碰
    let mut t = Table::rig([JUNK, READY, "55m147p258s11223344z", JUNK], "5m", |_| ());
    t.g.calls = 1;
    t.g.wall.truncate(RESERVE);
    t.discard(0, "5m");
    assert!(t.g.offers[2].is_none(), "最後一張不能碰");
    t.act(1, Action::Hu).unwrap();
    assert!(t.tai(0).contains(&("河底撈魚".into(), 1)));
}

#[test]
fn eight_flowers_win_at_once() {
    let mut t = Table::rig([JUNK, JUNK, JUNK, JUNK], "9s1m", |_| ());
    t.g.seats[1].flowers = (SPRING..SPRING + 7).collect();
    t.discard(0, "9s");
    t.g.wall[0] = SPRING + 7;
    t.next();
    let r = t.g.result.as_ref().unwrap();
    assert_eq!((r.winners[0].seat, r.from), (1, None));
    assert_eq!(r.winners[0].tai[0], ("八仙過海".into(), 8));
    // 別人摸到第八張：七搶一，由他付
    let mut t = Table::rig([JUNK, JUNK, JUNK, JUNK], "9s1m", |_| ());
    t.g.seats[3].flowers = (SPRING..SPRING + 7).collect();
    t.discard(0, "9s");
    t.g.wall[0] = SPRING + 7;
    t.next();
    let r = t.g.result.as_ref().unwrap();
    assert_eq!((r.winners[0].seat, r.from), (3, Some(1)));
    assert_eq!(r.delta, [0, -260, 0, 260]);
}

#[test]
fn hints_tell_what_you_are_waiting_for() {
    let mut t = Table::rig([READY, JUNK, JUNK, JUNK], "9z9s".replace("9z", "7z").as_str(), |_| ());
    let v = t.g.view(Some(0), t.now);
    // 打掉白板聽五萬：手上沒有、桌上沒有，還有 4 張；門清 + 獨聽
    let ready = v["own"]["ready"].as_array().unwrap();
    assert!(ready.contains(&json!([33, [[4, 4, 2]]])), "{ready:?}");
    t.discard(0, "7z");
    assert_eq!(t.g.view(Some(0), t.now)["waits"], json!([[4, 4, 2]]));
    // 別人打出一張五萬就少一張
    t.g.seats[2].discards.push(4);
    assert_eq!(t.g.view(Some(0), t.now)["waits"], json!([[4, 3, 2]]));
    assert_eq!(t.g.view(Some(1), t.now)["waits"], json!([]));
}

#[test]
fn slow_players_get_help() {
    let mut t = Table::rig([JUNK, READY, JUNK, JUNK], "9s9s9s9s9s9s", |_| ());
    t.g.calls = 1;
    t.wait(20_000);
    assert_eq!(t.g.seats[0].discards.len(), 1);
    assert!(!t.g.seats[0].away);
    // 能胡的時候逾時，幫他胡
    let mut t = Table::rig([JUNK, READY, JUNK, JUNK], "5m", |_| ());
    t.discard(0, "5m");
    t.wait(8_000);
    assert_eq!(t.g.result.as_ref().unwrap().winners[0].seat, 1);
    // 連續兩次逾時就代打，做任何動作拿回來
    let mut t = Table::rig([JUNK, JUNK, JUNK, JUNK], "", |_| ());
    for _ in 0..400 {
        t.wait(1000);
        if t.g.seats[0].away || t.g.stage == Stage::Result {
            break;
        }
    }
    assert!(t.g.seats[0].away);
    t.act(0, Action::Back).unwrap();
    assert!(!t.g.seats[0].away);
    // 斷線的由電腦代打，回來就停
    let mut t = Table::rig([JUNK, JUNK, JUNK, JUNK], "", |_| ());
    t.with(|g, ctx| g.presence(0, false, ctx));
    t.wait(1000);
    assert!(t.g.seats[0].discards.is_empty(), "先等他一下");
    t.wait(2100);
    assert_eq!(t.g.seats[0].discards.len(), 1);
}

#[test]
fn bad_actions_are_refused() {
    let mut t = Table::rig([JUNK, JUNK, JUNK, JUNK], "9s", |_| ());
    assert!(t.act(1, Action::Discard { tile: 0 }).is_err(), "還沒輪到");
    assert!(t.act(0, Action::Discard { tile: 200 }).is_err());
    assert!(t.act(0, Action::Discard { tile: 8 }).is_err(), "手上沒有九萬");
    assert!(t.act(0, Action::Hu).is_err());
    assert!(t.act(0, Action::Kong { tile: Some(0) }).is_err());
    assert!(t.act(0, Action::Kong { tile: None }).is_err());
    assert!(t.act(0, Action::Pon).is_err());
    assert_eq!(hand::count(&t.g.seats[0].hand), 17, "被拒絕的動作不能動到牌");
    assert!(Mahjong::check_options(Options { stake: 9, ..Options::default() }).is_err());
    assert!(Mahjong::check_options(Options { rounds: 3, ..Options::default() }).is_err());
}

/// 讓電腦打完一整局，回傳每一把的摘要
fn play_out(options: Options) -> (Mahjong, u32) {
    let mut t = Table::new(0, options);
    let full = all_tiles(&t.g);
    assert_eq!(full.len(), 144);
    let mut steps = 0;
    while !t.g.finished() {
        // 直接跳到下一個有事發生的時間
        let next = t.g.bot_at.iter().flatten().copied().chain([t.g.until]).min().unwrap();
        t.now = next.max(t.now);
        t.with(|g, ctx| g.tick(ctx));
        steps += 1;
        assert!(steps < 100_000, "打不完");
        if steps % 7 == 0 || t.g.result.is_some() {
            let robbed = t.g.result.as_ref().is_some_and(|r| r.from.is_some()) && all_tiles(&t.g).len() == 143;
            assert!(robbed || all_tiles(&t.g) == full, "牌不能變多變少");
        }
        assert_eq!(t.g.chips.iter().sum::<i32>(), 0);
    }
    (t.g, steps)
}

#[test]
fn bots_play_whole_games() {
    let mut deals = 0;
    let (mut draws, mut selfdraw, mut tai, mut wins) = (0, 0, 0, 0);
    for options in [
        Options { rounds: 1, multi: false, ..Options::default() },
        Options { rounds: 2, stake: 3, ..Options::default() },
        Options { rounds: 0, ..Options::default() },
    ] {
        let rounds = options.rounds;
        let (g, _) = play_out(options);
        if rounds > 0 {
            assert!(g.log.len() >= rounds as usize * 4);
            assert_eq!((next(g.dealer), g.round + 1), (g.first, rounds));
        } else {
            assert_eq!(g.log.len(), 1);
        }
        deals += g.log.len();
        for hand in &g.log {
            let winners = hand["winners"].as_array().unwrap();
            draws += usize::from(winners.is_empty());
            selfdraw += usize::from(!winners.is_empty() && hand["from"].is_null());
            tai += winners.iter().map(|w| w["total"].as_u64().unwrap()).sum::<u64>();
            wins += winners.len();
        }
    }
    println!("{deals} 把：流局 {draws}、自摸 {selfdraw}、平均 {:.1} 台", tai as f64 / wins.max(1) as f64);
    assert!(draws * 2 < deals, "大部分的把要有人胡");
}
