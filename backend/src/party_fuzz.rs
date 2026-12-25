//! 亂來的玩家：隨便送動作（包含離譜的數字）、忽然斷線重連、時間偶爾卡一下，每款都要撐得住、打得完。
//!
//! 房間鎖在 Mutex 裡（party.rs），遊戲在裡面 panic 的話那間房和管理頁都會跟著壞掉，所以先在這裡撞撞看。
//! 新增派對遊戲時在最下面加一個測試：`rampage::<遊戲>(真人數, 電腦數, 要改的選項, 亂送什麼動作)`。

use serde_json::{Value, json};
use tokio::time::Instant;

use crate::party::{Outbox, PartyGame, Rng, SeatInfo, test_ctx};

/// 一局最多模擬幾步，超過就是卡住了
const MAX_STEPS: usize = 60_000;

/// 平常是範圍裡的數字，偶爾離譜
fn number(rng: &mut Rng, lo: f64, hi: f64) -> Value {
    const WEIRD: [f64; 9] = [0.0, -0.0, -1.0, 1e308, -1e308, 1e-308, 1e15, -1e15, 4_294_967_296.0];
    if rng.chance(0.1) { json!(WEIRD[rng.below(WEIRD.len())]) } else { json!(rng.range(lo, hi)) }
}

/// 同上，整數；`hi` 也算在範圍裡
fn integer(rng: &mut Rng, lo: i64, hi: i64) -> Value {
    const WEIRD: [i64; 8] = [0, -1, 255, 256, 65_535, 4_294_967_295, i64::MAX, i64::MIN];
    if rng.chance(0.1) {
        json!(WEIRD[rng.below(WEIRD.len())])
    } else {
        json!(lo + rng.below((hi - lo + 1) as usize) as i64)
    }
}

/// 清單（例如自己的手牌）裡隨便一個；沒有清單就亂猜一個
fn one_of(list: &Value, rng: &mut Rng, hi: i64) -> Value {
    match list.as_array() {
        Some(list) if !list.is_empty() && rng.chance(0.9) => list[rng.below(list.len())].clone(),
        _ => integer(rng, 0, hi),
    }
}

fn rampage<G: PartyGame>(humans: usize, bots: usize, change: Value, action: impl Fn(&Value, &mut Rng) -> Value) {
    let mut options = serde_json::to_value(G::Options::default()).unwrap();
    for (key, value) in change.as_object().unwrap() {
        assert!(options.get(key).is_some(), "{} 沒有 {key} 這個選項", G::ID);
        options[key] = value.clone();
    }
    let options = G::check_options(serde_json::from_value(options).unwrap()).unwrap();
    G::can_start(&options, humans + bots).unwrap();

    let mut rng = Rng::new();
    let mut now = Instant::now();
    let mut seats: Vec<SeatInfo> = (0..humans + bots)
        .map(|i| SeatInfo { pid: i as u32 + 1, name: format!("P{i}"), bot: i >= humans, online: true })
        .collect();
    let mut previous: Option<G> = None;
    // 第二局接著第一局的結果開
    for round in 1..=2 {
        let mut out = Outbox::default();
        let mut game = G::start(&options, previous.as_ref(), &mut test_ctx(now, &mut rng, &seats, &mut out));
        let mut steps = 0;
        while !game.finished() {
            steps += 1;
            assert!(steps < MAX_STEPS, "{} 第 {round} 局打不完", G::ID);
            now += if rng.chance(0.005) { G::TICK * 100 } else { G::TICK };
            let seat = rng.below(humans);
            let action = serde_json::from_value(action(&game.view(Some(seat), now), &mut rng));
            let flip = rng.chance(0.005);
            if flip {
                seats[seat].online = !seats[seat].online;
            }
            let mut out = Outbox::default();
            let mut ctx = test_ctx(now, &mut rng, &seats, &mut out);
            if flip {
                game.presence(seat, seats[seat].online, &mut ctx);
            }
            if let Ok(action) = action {
                let _ = game.act(seat, action, &mut ctx);
            }
            // 結束之後房間就不再推進了
            if !game.finished() {
                game.tick(&mut ctx);
            }
            if steps % 20 == 0 {
                game.view(None, now);
            }
        }
        for seat in 0..seats.len() {
            assert!(game.view(Some(seat), now).is_object(), "{} 第 {round} 局的結算畫面", G::ID);
        }
        previous = Some(game);
    }
}

#[test]
fn buffet() {
    rampage::<crate::buffet::Buffet>(2, 2, json!({ "deals": 1 }), |view, rng| match rng.below(4) {
        0 | 1 => json!({ "type": "pick", "dish": one_of(&view["hand"], rng, 110) }),
        2 => json!({ "type": "take", "row": integer(rng, 0, 3) }),
        _ => json!({ "type": "ready" }),
    });
}

#[test]
fn haunted() {
    rampage::<crate::haunted::Haunted>(2, 2, json!({ "houses": 3 }), |_, rng| match rng.below(20) {
        0 => json!({ "type": "ready" }),
        n => json!({ "type": "decide", "go": n < 15 }),
    });
}

#[test]
fn telepathy() {
    const CLUES: [&str; 5] = ["冰箱", "", "   ", "🐧🐧🐧", "\u{202e}\u{0}倒過來"];
    rampage::<crate::telepathy::Telepathy>(3, 0, json!({ "rounds": 1 }), |_, rng| match rng.below(12) {
        0 => json!({ "type": "clue", "card": integer(rng, 0, 1), "text": CLUES[rng.below(CLUES.len())] }),
        1 => json!({ "type": "clue", "card": 1, "text": "好".repeat(rng.below(300)) }),
        2 => json!({ "type": "swap" }),
        3 => json!({ "type": "ready" }),
        _ => json!({ "type": "guess", "at": integer(rng, 0, 100), "lock": rng.chance(0.2) }),
    });
}

#[test]
fn tenseconds() {
    rampage::<crate::tenseconds::TenSeconds>(2, 2, json!({ "rounds": 15 }), |_, rng| match rng.below(12) {
        0 => json!({ "type": "done", "value": integer(rng, 0, 9000), "wrong": integer(rng, 0, 4) }),
        1 => json!({ "type": "fail" }),
        _ => json!({ "type": "progress", "at": integer(rng, 0, 100) }),
    });
}

#[test]
fn penguins() {
    rampage::<crate::penguins::Penguins>(
        3,
        2,
        json!({ "goal": 1 }),
        |_, rng| json!({ "type": "aim", "angle": number(rng, -7.0, 7.0), "power": number(rng, 0.0, 1.0), "lock": rng.chance(0.1) }),
    );
}

#[test]
fn cowcannon() {
    let shoot = |_: &Value, rng: &mut Rng| {
        json!({
            "type": "plan",
            "walk": number(rng, -80.0, 80.0),
            "angle": number(rng, -1.0, 4.0),
            "power": number(rng, 0.0, 1.0),
            "weapon": integer(rng, 0, 9),
            "lock": rng.chance(0.1),
        })
    };
    rampage::<crate::cowcannon::CowCannon>(3, 1, json!({ "hp": 60 }), shoot);
    rampage::<crate::cowcannon::CowCannon>(2, 2, json!({ "hp": 60, "teams": true, "map": 4 }), shoot);
}

#[test]
fn minigolf() {
    rampage::<crate::minigolf::MiniGolf>(3, 1, json!({ "holes": 9, "secs": 60 }), |view, rng| {
        let now = (view["clock"].as_f64().unwrap() - view["holeAt"].as_f64().unwrap()) * 0.24;
        let tick = if rng.chance(0.8) { json!(now) } else { number(rng, 0.0, 60_000.0) };
        match rng.below(10) {
            0 => json!({ "type": "ready" }),
            1 => json!({ "type": "ping", "t": number(rng, 0.0, 1e6) }),
            _ => {
                json!({ "type": "shoot", "id": integer(rng, 0, 9999), "tick": tick, "yaw": number(rng, -7.0, 7.0), "power": number(rng, 0.0, 1.0) })
            }
        }
    });
}

#[test]
fn trails() {
    rampage::<crate::trails::Trails>(3, 2, json!({ "rounds": 3 }), |_, rng| match rng.below(4) {
        0 => json!({ "type": "ping", "t": number(rng, 0.0, 1e6) }),
        _ => json!({ "type": "turn", "dir": integer(rng, -1, 1) }),
    });
}

#[test]
fn waterballs() {
    let play = |_: &Value, rng: &mut Rng| match rng.below(8) {
        0 => json!({ "type": "ping", "t": number(rng, 0.0, 1e6) }),
        1 | 2 => json!({ "type": "drop" }),
        _ => json!({ "type": "move", "dir": integer(rng, 0, 4) }),
    };
    rampage::<crate::waterballs::WaterBalls>(3, 2, json!({ "goal": 2 }), play);
    rampage::<crate::waterballs::WaterBalls>(2, 2, json!({ "goal": 2, "teams": true }), play);
}

#[test]
fn mahjong() {
    // 亂打的人幾乎每把都流局、莊家一直連莊，所以只打一把、多打幾次
    for multi in [true, false, true] {
        rampage::<crate::mahjong::Mahjong>(3, 1, json!({ "rounds": 0, "multi": multi }), |view, rng| {
            match rng.below(12) {
                0 => json!({ "type": "hu" }),
                1 => json!({ "type": "kong", "tile": one_of(&view["hand"], rng, 41) }),
                2 => json!({ "type": "kong" }),
                3 => json!({ "type": "pon" }),
                4 => json!({ "type": "chi", "low": integer(rng, 0, 26) }),
                5 => json!({ "type": "pass" }),
                6 => json!({ "type": "ready" }),
                7 => json!({ "type": "back" }),
                _ => json!({ "type": "discard", "tile": one_of(&view["hand"], rng, 41) }),
            }
        });
    }
}
