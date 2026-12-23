//! 參商：星穹討伐的第二隻 boss（法術、危險區、韌性、救人、電腦隊友的底子都在 `raid.rs`，這裡只有祂們自己的規則）。
//!
//! 兩尊手足神共用一條血，打哪一尊都算。一尊在天上出招，另一尊倒在井邊給人打；
//! 高度、姿勢、秒數照 `frontend/scripts/raid-twins/moves.py` 的分鏡，用戶端照同一份時間演。
//!
//! - 階段（血量）：
//!   1. 商在天：流火、曳光、墜星；參倒在井邊，環上三顆星一直打得到。
//!   2. 剩 `SWAP_AT`：「此起彼落」，商倒下、參起來，變成交掌、星脈、伐、三星在天。
//!   3. 剩 `NIGHT_AT`：「今夕何夕」（躲到亮著的那盞燈下）之後兩尊都在天上，
//!      參出完一招商接著出（`Twins::next`、`Twins::side`），再加上一起撲過來的日尋干戈。
//!
//!   剩 `DAWN_AT`：「同輝」，時間到之前打碎中間那隻眼，不然全隊倒下、血補回 `DAWN_BACK`。
//!   換階段是馬上換：出到一半的招式收掉（跪著的話等祂站起來），所以血量不會一次跳過兩個階段。
//! - 弱點（`Raid::weak`）：商的胸口（`PART_CORE`）、參環上三顆星（`PART_STAR` 起三個）。
//!   天上那一尊的打開時兩倍，倒在井邊那一尊的一直開著、一倍半。
//!   星打得壞：每壞一顆韌性多 `STAR_STAGGER`，參在天的時候三顆都壞就跪下；三星在天只落還亮著的那幾顆。
//! - 迎上去（`Parry`）：交掌的掌心、日尋干戈的那一圈，打下來前後那一瞬間衝刺有好處。
//!   交掌要往掌心衝，日尋干戈要先站到兩尊中間、最後一刻閃開，祂們就打到彼此。
//!   為了等晚一點才送到的衝刺，這幾塊晚 `PARRY_LATE` 毫秒才判定。
//! - 星脈的水晶是牆：人走不過去；曳光被擋住 `WALL_HOLD` 毫秒才燒得穿；掌和墜星壓到就碎。

use super::*;

/// 血量（單人、普通）
pub const HP: f64 = 69_000.0;
/// 剩幾成血換階段；同輝沒打破的話補回幾成
const SWAP_AT: f64 = 0.60;
const NIGHT_AT: f64 = 0.25;
pub const DAWN_AT: f64 = 0.05;
const DAWN_BACK: f64 = 0.10;
/// 同輝有多久（照人數）：電腦隊伍打碎它的時間量過（`dawn_time`），普通難度九成五以上來得及、困難九成；
/// 兩張臉靠在一起要多久，這段時間打不到
const DAWN_TIME: [f64; MAX_SEATS] = [22_000.0, 20_000.0, 19_000.0, 18_000.0];
const DAWN_LEAD: f64 = 1200.0;
/// 此起彼落演多久（毫秒，不照難度變）
const SWAP_TIME: f64 = 5600.0;
/// 今夕何夕多久收攏、燈多大、離中心多近到多遠；最終階段隔多久可以再來一次
const NIGHT_WARN: f64 = 8000.0;
const LAMP_R: f64 = 6.5;
const LAMP_REACH: (f64, f64) = (17.0, 26.0);
const NIGHT_EVERY: f64 = 50_000.0;
/// 一顆星有幾成血；打壞一顆韌性多幾成
const STAR_HP: f64 = 0.05;
const STAR_STAGGER: f64 = 0.15;
/// 破勢、讓祂們撞在一起，韌性多幾成
const PALM_STAGGER: f64 = 0.20;
const CLASH_STAGGER: f64 = 0.35;
/// 撞在一起之後弱點開多久
const CLASH_OPEN: f64 = 2500.0;
/// 迎上去的時間：打下來之前多久開始衝都算、之後多久還收（網路慢的人衝刺晚一點才到）
const PARRY_EARLY: f64 = 260.0;
pub const PARRY_LATE: f64 = 120.0;
/// 水晶擋曳光多久、留多久、當牆的時候多寬
const WALL_HOLD: f64 = 1500.0;
const WALL_TIME: f64 = 6000.0;
pub const WALL_W: f64 = 2.4;
/// 曳光追人多快（最快也要比跑步的 7.6 慢）、追多久
const DRAG_SPEED: f64 = 7.0;
const DRAG_FAST: f64 = 7.3;
const DRAG_TIME: f64 = 3100.0;
/// 曳光燒過的地：多大、燒多久
const POOL_R: f64 = 2.0;
const POOL_TIME: f64 = 3400.0;
/// 流火：兩排隔多遠、同一排兩顆隔多遠、兩排隔多久、離人多近的才真的落下
const RAIN_ROW: f64 = 8.2;
const RAIN_GAP: f64 = 8.6;
const RAIN_EVERY: f64 = 420.0;
const RAIN_NEAR: f64 = 14.0;
/// 墜星、交掌打得到離中心多近到多遠
const FALL_REACH: (f64, f64) = (13.0, 30.0);
const PALM_REACH: (f64, f64) = (10.0, 30.0);
/// 伐：半邊多寬（弧度）、劍從多近掃到多遠
const BLADE_HALF: f64 = 1.72;
const BLADE_REACH: (f64, f64) = (9.6, 30.0);
/// 困難掃回來的那一下晚多久
const BLADE_BACK: f64 = 1150.0;
/// 橫掃的判定晚多久：跳起來的狀態要一點時間才送到；多久以前還在空中就算跳過了
const BLADE_LATE: f64 = 80.0;
const BLADE_AIR: f64 = 170.0;
/// 三星在天：光柱多大、走多快、隔多遠
/// 光柱走過的時候每一下多痛
pub const PILLAR_TICK: f64 = 13.0;
const PILLAR_R: f64 = 3.4;
const PILLAR_SPEED: f64 = 5.6;
const PILLAR_GAP: f64 = 9.6;
/// 日尋干戈：兩尊離中心多遠、離正中間多少弧度；夾角多大算站在中間；那一圈多大
const CLASH_AT: (f64, f64) = (17.0, 0.85);
const CLASH_BETWEEN: f64 = 100.0 * PI / 180.0;
const CLASH_R: f64 = 6.5;
/// 地上的法術圈離中心多近算打到（兩尊都在井邊，比巨像寬）
pub const REACH: f64 = 8.0;
/// 倒在井邊那一尊擋住的地方：離中心多遠、多大（用戶端 `spec.ts` 的 `LYING` 一樣）
pub const LYING: (f64, f64) = (7.0, 6.0);

/// 迎上去的方法（金環縮到底的那一刻衝刺）
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Parry {
    /// 往掌心衝
    Palm,
    /// 被鎖定的這個人從圈裡閃開，讓兩尊打到彼此
    Clash(usize),
}

/// 參商自己的狀態
pub struct Twins {
    /// 倒在井邊那一尊朝哪裡（倒下之後就不轉了）
    pub lay: f64,
    /// 參環上三顆星還剩多少血（0 是壞了）、滿的是多少
    pub stars: [f64; 3],
    pub star_hp: f64,
    /// 木樁模式：星全壞了之後幾時再亮起來
    relight: f64,
    /// 兩尊撞在一起，弱點全開到什麼時候
    open_until: f64,
    /// 最終階段：另一尊同時在出的那一招、排好還沒出的（哪一招, 幾時出）
    pub side: Option<Attack>,
    next: Option<(Kind, f64)>,
    night_at: f64,
    /// 同輝：幾時開始打得到、幾時到
    pub dawn: Option<(f64, f64)>,
}

impl Twins {
    pub fn new(max_hp: f64) -> Self {
        let star_hp = (max_hp * STAR_HP).round();
        Self {
            lay: 0.0,
            stars: [star_hp; 3],
            star_hp,
            relight: 0.0,
            open_until: 0.0,
            side: None,
            next: None,
            night_at: 0.0,
            dawn: None,
        }
    }

    fn broken(&self) -> bool {
        self.stars.iter().all(|&s| s <= 0.0)
    }

    pub fn json(&self, chest: f64, star: f64) -> Value {
        json!({
            "lay": r3(self.lay),
            "stars": self.stars.map(|s| r2((s / self.star_hp).max(0.0))),
            // 現在打胸口、打星星各是幾倍（1 是沒開）
            "chest": chest,
            "star": star,
            "dawn": self.dawn.map(|(from, to)| [from.round(), to.round()]),
        })
    }
}

/// 交掌的第 `i` 掌（總共 `n` 掌）打下來是第幾毫秒：最後一次兩掌一起，舉得比較久
fn palm_at(i: u32, n: u32) -> f64 {
    1150.0 + 900.0 * f64::from(i) + if i + 1 == n { 400.0 } else { 0.0 }
}

/// (x, z) 的方向上，離中心夾在 `reach` 裡的那一點
fn reachable(x: f64, z: f64, reach: (f64, f64)) -> (f64, f64) {
    let d = x.hypot(z).max(0.001);
    let k = d.clamp(reach.0, reach.1) / d;
    (x * k, z * k)
}

/// 從中心往 yaw 方向走 `far`、往右邊（跟著 yaw 轉 90 度）走 `side`
fn out(yaw: f64, far: f64, side: f64) -> (f64, f64) {
    (yaw.sin() * far + yaw.cos() * side, yaw.cos() * far - yaw.sin() * side)
}

/// 日尋干戈的時候兩尊各停在哪裡：商、參
fn flank(yaw: f64) -> [(f64, f64); 2] {
    [-1.0, 1.0].map(|s| out(yaw + s * CLASH_AT.1, CLASH_AT.0, 0.0))
}

/// 站在 (x, z) 看過去，兩尊夾成幾度
fn between(yaw: f64, x: f64, z: f64) -> f64 {
    let [a, b] = flank(yaw);
    wrap(angle_to(x, z, a.0, a.1) - angle_to(x, z, b.0, b.1)).abs()
}

impl Raid {
    fn alive(&self) -> Vec<usize> {
        (0..self.heroes.len()).filter(|&s| !self.heroes[s].down).collect()
    }

    // ───────────────────────── 弱點、星、換階段 ─────────────────────────

    /// 打在商的胸口、參的星上各是幾倍（1 是沒開，跟打身體一樣）
    pub(super) fn weak(&self, clock: f64) -> (f64, f64) {
        let Some(tw) = &self.twins else { return (1.0, 1.0) };
        let open = self.boss.exposed || clock < tw.open_until;
        let casting = |kind: Kind| [self.boss.atk.as_ref(), tw.side.as_ref()].iter().flatten().any(|a| a.kind == kind);
        let chest = if open {
            2.0
        } else if self.boss.phase == 2 && !casting(Kind::Swap) {
            1.5
        } else {
            1.0
        };
        let star = match self.boss.phase {
            _ if tw.dawn.is_some() || casting(Kind::Swap) => 1.0,
            _ if self.staggered() || clock < tw.open_until => 2.0,
            1 => 1.5,
            2 => 2.0,
            _ if casting(Kind::Stars) => 2.0,
            _ => 1.0,
        };
        (chest, star)
    }

    /// 血量最多先掉到哪裡（一次只換一個階段；同輝開始之前留著最後那一段）
    pub(super) fn floor(&self) -> f64 {
        let Some(tw) = &self.twins else { return 0.0 };
        if self.options.dummy {
            return 0.0;
        }
        self.boss.max_hp
            * match self.boss.phase {
                1 => NIGHT_AT,
                _ if tw.dawn.is_none() => DAWN_AT,
                _ => 0.0,
            }
    }

    /// 打在第 `i` 顆星上 `amount`：打壞了韌性多一截，參在天的時候三顆都壞就跪下
    pub(super) fn chip(&mut self, i: usize, amount: f64, seat: usize, clock: f64, ctx: &mut Ctx) {
        let (ready, max, phase) = (self.can_stagger(clock), self.boss.stagger_max, self.boss.phase);
        let changing = self.boss.shift || self.staggered();
        let Some(tw) = &mut self.twins else { return };
        if tw.stars[i] <= 0.0 {
            return;
        }
        tw.stars[i] = (tw.stars[i] - amount).max(0.0);
        if tw.stars[i] > 0.0 {
            return;
        }
        let all = tw.broken();
        tw.relight = clock + 8000.0;
        ctx.emit(To::All, json!({ "type": "star", "i": i, "seat": seat }));
        ctx.changed();
        if ready {
            self.boss.stagger += max * STAR_STAGGER;
        }
        // 三顆都壞：不管韌性鎖著沒，直接跪下
        if !changing && (self.boss.stagger >= max || (all && phase >= 2)) {
            self.begin_stagger(clock, ctx);
        }
    }

    /// 血量過了門檻：出到一半的招式馬上收掉，下一個 tick 換階段（跪著的等祂站起來，同輝不等）
    pub(super) fn watch(&mut self, clock: f64) {
        let Some(tw) = &self.twins else { return };
        if self.options.dummy || self.boss.shift || self.ended.is_some() || tw.dawn.is_some() {
            return;
        }
        let at = [SWAP_AT, NIGHT_AT, DAWN_AT][usize::from(self.boss.phase - 1).min(2)];
        if self.boss.hp > self.boss.max_hp * at {
            return;
        }
        self.boss.shift = true;
        if self.boss.mode == Mode::Attack || (self.staggered() && self.boss.phase >= 3) {
            self.drop_moves(clock);
            self.boss.mode = Mode::Idle;
        }
        if self.boss.mode == Mode::Idle {
            self.boss.until = clock;
        }
    }

    /// 兩尊正在出的都收掉：還沒打下去的取消，正在打的到此為止（已經在擴的環照樣擴）
    pub(super) fn drop_moves(&mut self, clock: f64) {
        let mut gone = Vec::new();
        gone.extend(self.boss.atk.take().map(|a| a.id));
        if let Some(tw) = &mut self.twins {
            gone.extend(tw.side.take().map(|a| a.id));
            tw.next = None;
        }
        self.zones.retain(|z| !gone.contains(&z.atk) || clock >= z.t1);
        for z in &mut self.zones {
            let stays = matches!(z.shape, Shape::Ring { .. } | Shape::Pool { .. } | Shape::Strip { .. });
            if gone.contains(&z.atk) && z.t2 > clock && !stays {
                z.t2 = clock;
            }
        }
    }

    /// 跪下時公告什麼
    pub(super) fn stagger_text(&self) -> &'static str {
        if self.twins.is_none() {
            return "渾天巨像癱瘓了！核心露出來了，快打！";
        }
        match self.boss.phase {
            1 => "商從天上跌下來了！胸口開著，快打！",
            2 => "參跪下了！弱點全開，快打！",
            _ => "兩尊都跪下了！弱點全開，快打！",
        }
    }

    // ───────────────────────── 出招 ─────────────────────────

    /// 這個階段挑下一招
    fn pick_move(&self, clock: f64, ctx: &mut Ctx) -> Kind {
        let tw = self.twins.as_ref().expect("打參商才有");
        let mut pool: Vec<(Kind, f64)> = match self.boss.phase {
            1 => vec![(Kind::Rain, 3.0), (Kind::Drag, 3.0), (Kind::Fall, 2.6)],
            2 => vec![(Kind::Palms, 3.0), (Kind::Ridges, 2.4), (Kind::Blade, 2.6), (Kind::Stars, 2.2)],
            _ => vec![
                (Kind::Clash, 3.0),
                (Kind::Palms, 2.0),
                (Kind::Ridges, 2.4),
                (Kind::Blade, 2.0),
                (Kind::Stars, 1.6),
                (Kind::Rain, 1.6),
                (Kind::Fall, 1.4),
            ],
        };
        // 換階段後的第一招固定：讓人先認識這個階段
        let first = [Kind::Rain, Kind::Palms, Kind::Clash][usize::from(self.boss.phase - 1).min(2)];
        if matches!(self.boss.last, None | Some(Kind::Swap))
            || (self.boss.last == Some(Kind::Night) && tw.night_at < 0.0)
        {
            return first;
        }
        if self.boss.phase >= 3 && tw.night_at >= 0.0 && clock >= tw.night_at {
            pool.push((Kind::Night, 3.0));
        }
        pool.retain(|(k, _)| Some(*k) != self.boss.last && (*k != Kind::Stars || !tw.broken()));
        let mut roll = ctx.rng.range(0.0, pool.iter().map(|p| p.1).sum());
        for (kind, w) in &pool {
            roll -= w;
            if roll <= 0.0 {
                return *kind;
            }
        }
        first
    }

    /// 開始出一招（換階段的也算）；最終階段參出完商接著出
    fn begin_move(&mut self, kind: Kind, clock: f64, ctx: &mut Ctx) {
        let whole = matches!(kind, Kind::Swap | Kind::Night | Kind::Dawn);
        let w = match kind {
            Kind::Swap | Kind::Dawn => 1.0,
            Kind::Night => self.difficulty().pace().max(1.0),
            _ => self.pace(clock),
        };
        let turning = self.boss.shift;
        let atk = self.open_move(kind, clock, w, ctx);
        if whole && turning {
            // 換階段：打不到、身上的印記和雷印都清掉
            self.boss.immune_until = if kind == Kind::Dawn { clock + DAWN_LEAD } else { atk.t1 };
            let b = &mut self.boss;
            (b.burn_until, b.chill_until, b.shock_until, b.mark) = (0.0, 0.0, 0.0, None);
            b.stagger = 0.0;
        }
        let after = match kind {
            Kind::Ridges => Some((Kind::Drag, 2300.0)),
            Kind::Stars => Some((Kind::Fall, 2600.0)),
            Kind::Blade => Some((Kind::Rain, 3400.0 + BLADE_BACK * f64::from(atk.n - 1))),
            Kind::Palms => Some((Kind::Drag, palm_at(atk.n - 1, atk.n) - 350.0)),
            _ => None,
        };
        let easy = self.difficulty() == Difficulty::Easy;
        let follow = self.boss.phase >= 3 && (!easy || ctx.rng.chance(0.35));
        if let Some(tw) = &mut self.twins
            && tw.night_at < 0.0
            && kind != Kind::Night
        {
            // 最終階段的第一招出了：從這裡開始算下一次今夕何夕
            tw.night_at = clock + NIGHT_EVERY;
        }
        self.boss.last = Some(kind);
        self.boss.target = atk.target;
        self.boss.mode = Mode::Attack;
        self.boss.atk = Some(atk);
        if let Some(tw) = &mut self.twins {
            tw.next = after.filter(|_| follow).map(|(k, ms)| (k, clock + ms * w));
        }
        ctx.changed();
    }

    /// 排好一招一開始就定下來的預告區，剩下的在 `move_steps`
    fn open_move(&mut self, kind: Kind, clock: f64, w: f64, ctx: &mut Ctx) -> Attack {
        let hard = self.difficulty() == Difficulty::Hard;
        let target = self.pick_target(ctx);
        let (tx, tz) = target.map_or((0.0, 20.0), |s| self.heroes[s].pos());
        let yaw = angle_to(0.0, 0.0, tx, tz);
        let id = self.id();
        let flip = ctx.rng.chance(0.5);
        let mut atk = Attack {
            id,
            kind,
            t0: clock,
            t1: clock,
            w,
            target,
            yaw,
            x: tx,
            z: tz,
            hand: u8::from(flip),
            step: 0,
            expose: None,
            ok: None,
            from: 0.0,
            n: 0,
        };
        let ms = |t: f64| clock + t * w;
        match kind {
            Kind::Rain => {
                // 從人最旁邊的那一側開始掃，掃過最後一個人為止
                let s = if flip { 1.0 } else { -1.0 };
                let off = |p: (f64, f64)| s * (p.0 * yaw.cos() - p.1 * yaw.sin());
                let at: Vec<f64> = self.alive().into_iter().map(|h| off(self.heroes[h].pos())).collect();
                let hi = (at.iter().copied().fold(f64::MIN, f64::max) + 13.0).clamp(-30.0, 41.0);
                let lo = (at.iter().copied().fold(f64::MAX, f64::min) - 13.0).clamp(-41.0, 30.0);
                atk.from = hi;
                atk.n = (((hi - lo) / RAIN_ROW).ceil() as u32 + 1).clamp(5, 11);
                atk.t1 = ms(1350.0 + RAIN_EVERY * f64::from(atk.n - 1) + 550.0);
            }
            Kind::Drag => {
                atk.expose = Some((ms(650.0), ms(1250.0) + DRAG_TIME));
                atk.t1 = ms(1250.0) + DRAG_TIME + 350.0;
            }
            Kind::Fall => {
                atk.expose = Some((ms(2900.0), ms(5200.0)));
                atk.t1 = ms(5200.0);
            }
            Kind::Swap => {
                // 商就倒在祂現在面對的方向，參從原本躺的地方站起來
                let tw = self.twins.as_mut().expect("打參商才有");
                std::mem::swap(&mut tw.lay, &mut self.boss.yaw);
                tw.stars = [tw.star_hp; 3];
                atk.yaw = self.boss.yaw;
                atk.t1 = clock + SWAP_TIME;
                ctx.announce(To::All, "此起彼落：商的心火滅了，參從井邊站起來。", "accent");
            }
            Kind::Palms => {
                // 困難：左右多各拍一下
                atk.n = if hard { 5 } else { 3 };
                atk.t1 = ms(palm_at(atk.n - 1, atk.n) + 1150.0);
            }
            Kind::Ridges => {
                let mut angles: Vec<f64> = vec![-58.0, -34.0, -11.0, 13.0, 36.0, 59.0];
                if hard || self.boss.phase >= 3 {
                    angles.extend([-82.0, 83.0]);
                }
                for a in angles {
                    let yaw = wrap(yaw + a.to_radians());
                    let (x, z) = out(yaw, 9.5, 0.0);
                    self.zone(
                        id,
                        Shape::Strip { x, z, yaw, len: 27.0, w: 3.2, wall: true },
                        ms(1000.0),
                        ms(2100.0),
                        ms(2100.0) + WALL_TIME,
                        30.0,
                    );
                }
                atk.t1 = ms(3900.0);
            }
            Kind::Blade => {
                // 困難：掃過去再掃回來，才劈下來
                atk.n = if hard { 2 } else { 1 };
                for k in 0..atk.n {
                    let s = if flip == (k == 0) { 1.0 } else { -1.0 };
                    let from = BLADE_BACK * f64::from(k);
                    self.zone(
                        id,
                        Shape::Blade {
                            yaw0: yaw - s * BLADE_HALF,
                            yaw1: yaw + s * BLADE_HALF,
                            r0: BLADE_REACH.0,
                            r1: BLADE_REACH.1,
                        },
                        ms(750.0 + from),
                        ms(1950.0 + from),
                        ms(2420.0 + from),
                        30.0,
                    );
                }
                atk.t1 = ms(5100.0 + BLADE_BACK * f64::from(atk.n - 1));
            }
            Kind::Stars => {
                let s = if flip { 1.0 } else { -1.0 };
                let v = PILLAR_SPEED / w;
                let lit = self.twins.as_ref().expect("打參商才有").stars;
                for (i, _) in lit.iter().enumerate().filter(|(_, hp)| **hp > 0.0) {
                    let k = i as f64 - 1.0;
                    let (x, z) = out(yaw, 16.6 + 3.0 * k * s, PILLAR_GAP * k);
                    // 走到場地外面為止
                    let (far, side) = (16.6 + 3.0 * k * s, PILLAR_GAP * k);
                    let run = (ARENA * ARENA - side * side).sqrt() - far;
                    self.zone(
                        id,
                        Shape::Pillar {
                            x,
                            z,
                            r: PILLAR_R,
                            vx: yaw.sin() * v,
                            vz: yaw.cos() * v,
                            go: 400.0,
                            star: i as u8,
                        },
                        ms(750.0),
                        ms(1750.0),
                        ms(1750.0) + 400.0 + run / v * 1000.0,
                        28.0,
                    );
                }
                atk.t1 = ms(4400.0);
            }
            Kind::Clash => {
                atk.t1 = ms(7200.0);
                if let Some(s) = target {
                    ctx.announce(
                        To::All,
                        format!("日尋干戈！{} 被兩尊同時鎖定：站到祂們中間，最後一刻閃開。", ctx.seats[s].name),
                        "danger",
                    );
                }
            }
            Kind::Night => {
                let (x, z, dark) = self.lamps(ctx);
                self.zone(id, Shape::Lamp { x, z, r: LAMP_R, dark }, ms(600.0), ms(NIGHT_WARN), ms(NIGHT_WARN), 75.0);
                (atk.x, atk.z) = (x, z);
                atk.yaw = self.boss.yaw;
                atk.t1 = ms(NIGHT_WARN) + 1900.0;
                ctx.announce(To::All, "今夕何夕：四盞燈只有一盞亮著，全隊擠進同一圈燈光裡！", "danger");
            }
            Kind::Dawn => {
                let limit = DAWN_TIME[self.heroes.len() - 1];
                let from = clock + DAWN_LEAD;
                if let Some(tw) = &mut self.twins {
                    tw.dawn = Some((from, from + limit));
                }
                atk.yaw = self.boss.yaw;
                atk.expose = Some((from, from + limit));
                atk.t1 = from + limit;
                ctx.announce(
                    To::All,
                    format!("同輝！{:.0} 秒內打碎祂們中間那隻眼睛，不然全隊都會倒下！", limit / 1000.0),
                    "danger",
                );
            }
            _ => {}
        }
        atk
    }

    /// 四盞燈各在哪裡、哪一盞是亮的：挑最遠的人也跑得到的那幾盞裡的一盞
    fn lamps(&self, ctx: &mut Ctx) -> (f64, f64, Vec<[f64; 2]>) {
        let base = ctx.rng.range(0.0, TAU);
        let all: Vec<[f64; 2]> = (0..4)
            .map(|i| {
                let a = base + TAU * f64::from(i) / 4.0 + ctx.rng.range(-0.25, 0.25);
                let d = ctx.rng.range(LAMP_REACH.0, LAMP_REACH.1);
                [d * a.sin(), d * a.cos()]
            })
            .collect();
        let far = |l: &[f64; 2]| {
            let reach = |s: usize| {
                let (x, z) = self.heroes[s].pos();
                (x - l[0]).hypot(z - l[1])
            };
            self.alive().into_iter().map(reach).fold(0.0, f64::max)
        };
        let fit: Vec<usize> = (0..4).filter(|&i| far(&all[i]) <= 40.0).collect();
        let lit = if fit.is_empty() {
            (0..4).min_by(|&a, &b| far(&all[a]).total_cmp(&far(&all[b]))).unwrap_or(0)
        } else {
            fit[ctx.rng.below(fit.len())]
        };
        let dark = (0..4).filter(|&i| i != lit).map(|i| all[i]).collect();
        (all[lit][0], all[lit][1], dark)
    }

    /// 招式進行中才決定的預告區：照當下每個人的位置
    fn move_steps(&mut self, atk: &mut Attack, clock: f64, ctx: &mut Ctx) {
        let (id, w, step) = (atk.id, atk.w, atk.step);
        let t0 = atk.t0;
        let ms = |t: f64| t0 + t * w;
        let mut advance = false;
        // 盯著的人倒下了就換一個
        if atk.target.is_none_or(|s| self.heroes[s].down) {
            atk.target = self.pick_target(ctx);
        }
        let aim = atk.target.map(|s| self.heroes[s].pos());
        match atk.kind {
            Kind::Rain if step < atk.n && clock >= ms(300.0 + RAIN_EVERY * f64::from(step)) => {
                advance = true;
                self.rain_row(atk, clock, ctx);
            }
            Kind::Drag => {
                if step == 0 {
                    if clock >= ms(350.0) {
                        advance = true;
                        let (x, z) = aim.unwrap_or((atk.x, atk.z));
                        (atk.x, atk.z) = (x, z);
                        let v = (DRAG_SPEED / w).min(DRAG_FAST);
                        let t1 = ms(1250.0);
                        let seat = atk.target.unwrap_or(0);
                        self.zone(id, Shape::Spot { x, z, r: 2.6, v, seat }, clock, t1, t1 + DRAG_TIME, 13.0);
                    }
                } else if clock >= ms(1250.0) + 300.0 * f64::from(step) && clock < ms(1250.0) + DRAG_TIME {
                    // 燒過的地
                    advance = true;
                    let at = self.zones.iter().find_map(|z| match z.shape {
                        Shape::Spot { x, z: sz, .. } if z.atk == id => Some((x, sz)),
                        _ => None,
                    });
                    if let Some((x, z)) = at {
                        (atk.x, atk.z) = (x, z);
                        let from = clock + 200.0;
                        self.zone(id, Shape::Pool { x, z, r: POOL_R }, clock, from, clock + POOL_TIME, 6.0);
                    }
                }
            }
            Kind::Fall if step == 0 && clock >= ms(450.0) => {
                advance = true;
                let (x, z) = aim.unwrap_or((atk.x, atk.z));
                (atk.x, atk.z) = reachable(x, z, FALL_REACH);
                atk.yaw = angle_to(0.0, 0.0, atk.x, atk.z);
                let t1 = ms(2000.0);
                self.zone(id, Shape::Circle { x: atk.x, z: atk.z, r: 7.0 }, clock, t1, t1, 36.0);
                // 往外推的火；困難有兩圈
                for k in 0..if self.difficulty() == Difficulty::Hard { 2 } else { 1 } {
                    let t1 = t1 + 700.0 * f64::from(k);
                    self.zone(
                        id,
                        Shape::Ring { x: atk.x, z: atk.z, v: 14.0, w: 1.6, max: 30.0 },
                        clock,
                        t1,
                        t1 + 30.0 / 14.0 * 1000.0,
                        16.0,
                    );
                }
            }
            // 每一掌打下來之前一秒多才看準（最後兩掌一起，圈比較大）
            Kind::Palms if step < atk.n && clock >= ms(palm_at(step, atk.n) - 1075.0) => {
                advance = true;
                let last = step + 1 == atk.n;
                // 左右輪流，中間那幾掌換別人
                let others: Vec<usize> = self.alive().into_iter().filter(|&s| Some(s) != atk.target).collect();
                let at = if step > 0 && !last && !others.is_empty() {
                    Some(self.heroes[others[ctx.rng.below(others.len())]].pos())
                } else {
                    aim
                };
                let (x, z) = at.unwrap_or((atk.x, atk.z));
                (atk.x, atk.z) = reachable(x, z, PALM_REACH);
                atk.yaw = angle_to(0.0, 0.0, atk.x, atk.z);
                let t1 = ms(palm_at(step, atk.n));
                let (r, dmg) = if last { (7.0, 38.0) } else { (5.5, 34.0) };
                self.zone(id, Shape::Circle { x: atk.x, z: atk.z, r }, clock, t1, t1, dmg);
                if let Some(z) = self.zones.last_mut() {
                    z.parry = Some(Parry::Palm);
                }
                if last {
                    self.zone(
                        id,
                        Shape::Ring { x: atk.x, z: atk.z, v: 14.0, w: 1.6, max: 26.0 },
                        clock,
                        t1,
                        t1 + 26.0 / 14.0 * 1000.0,
                        16.0,
                    );
                }
            }
            Kind::Blade if step == 0 && clock >= ms(2800.0 + BLADE_BACK * f64::from(atk.n - 1)) => {
                advance = true;
                let (x, z) = aim.unwrap_or((atk.x, atk.z));
                atk.yaw = angle_to(0.0, 0.0, x, z);
                (atk.x, atk.z) = out(atk.yaw, 9.8, 0.0);
                let t1 = ms(3950.0 + BLADE_BACK * f64::from(atk.n - 1));
                let shape = Shape::Strip { x: atk.x, z: atk.z, yaw: atk.yaw, len: 27.0, w: 4.4, wall: false };
                self.zone(id, shape, clock, t1, t1, 40.0);
            }
            Kind::Clash if step == 0 && clock >= ms(3000.0) => {
                advance = true;
                let (x, z) = aim.unwrap_or((atk.x, atk.z));
                (atk.x, atk.z) = (x, z);
                let t1 = ms(4400.0);
                let mid = atk.target.is_some() && between(atk.yaw, x, z) >= CLASH_BETWEEN;
                self.zone(id, Shape::Circle { x, z, r: CLASH_R }, clock, t1, t1, if mid { 46.0 } else { 30.0 });
                if mid {
                    if let (Some(z), Some(s)) = (self.zones.last_mut(), atk.target) {
                        z.parry = Some(Parry::Clash(s));
                    }
                } else {
                    atk.ok = Some(false);
                    atk.t1 = ms(6600.0);
                }
                atk.n = if mid { 1 } else { 2 };
            }
            // 沒站在中間：一尊先撲、第二尊跟著再撲一次
            Kind::Clash if step == 1 && atk.n == 2 && clock >= ms(3800.0) => {
                advance = true;
                let (x, z) = aim.unwrap_or((atk.x, atk.z));
                (atk.x, atk.z) = (x, z);
                let t1 = ms(5200.0);
                self.zone(id, Shape::Circle { x, z, r: CLASH_R }, clock, t1, t1, 30.0);
            }
            _ => {}
        }
        if advance {
            atk.step += 1;
            ctx.changed();
        }
    }

    /// 流火的一排：只有離人近的才真的落下（遠的打不到人，用戶端自己畫幾顆湊數）
    fn rain_row(&mut self, atk: &Attack, clock: f64, ctx: &mut Ctx) {
        let i = f64::from(atk.step);
        let s = if atk.hand == 1 { 1.0 } else { -1.0 };
        let side = s * (atk.from - RAIN_ROW * i);
        let people: Vec<(f64, f64)> = self
            .heroes
            .iter()
            .filter(|h| !h.down)
            .map(|h| (h.state[X] + h.state[4] * 0.5, h.state[Z] + h.state[6] * 0.5))
            .collect();
        let mut row: Vec<(f64, f64, f64)> = Vec::new();
        for j in -6..=6 {
            let far = f64::from(j) * RAIN_GAP + if atk.step % 2 == 1 { RAIN_GAP / 2.0 } else { 0.0 };
            let (x, z) = out(atk.yaw, far + ctx.rng.range(-0.4, 0.4), side + ctx.rng.range(-0.4, 0.4));
            if !(9.5..=ARENA - 0.5).contains(&x.hypot(z)) {
                continue;
            }
            let near = people.iter().map(|p| (p.0 - x).hypot(p.1 - z)).fold(f64::MAX, f64::min);
            row.push((near, x, z));
        }
        row.sort_by(|a, b| a.0.total_cmp(&b.0));
        let keep = row.iter().filter(|p| p.0 <= RAIN_NEAR).count().clamp(2, 8);
        let t1 = atk.t0 + (1350.0 + RAIN_EVERY * i) * atk.w;
        for (k, (_, x, z)) in row.into_iter().take(keep).enumerate() {
            let t1 = t1 + 60.0 * (k % 3) as f64 * atk.w;
            self.zone(atk.id, Shape::Circle { x, z, r: 4.2 }, clock, t1, t1, 28.0);
        }
    }

    /// 曳光追著人走；被水晶擋住就停在那裡燒，燒穿了才繼續
    fn chase(&mut self, clock: f64, dt: f64, ctx: &mut Ctx) {
        let people: Vec<Option<(f64, f64)>> = self.heroes.iter().map(|h| (!h.down).then(|| h.pos())).collect();
        let walls: Vec<(usize, (f64, f64, f64, f64))> =
            self.zones.iter().enumerate().filter_map(|(i, z)| z.wall(clock).map(|w| (i, w))).collect();
        let mut burnt: Vec<usize> = Vec::new();
        for zone in &mut self.zones {
            if clock < zone.t1 || clock >= zone.t2 {
                continue;
            }
            let Shape::Spot { x, z, v, seat, .. } = &mut zone.shape else { continue };
            if people[*seat].is_none() {
                // 追的人倒下了：換最近的
                let near = |s: &usize| people[*s].map_or(f64::MAX, |p| (p.0 - *x).hypot(p.1 - *z));
                let next =
                    (0..people.len()).filter(|&s| people[s].is_some()).min_by(|a, b| near(a).total_cmp(&near(b)));
                let Some(next) = next else { continue };
                *seat = next;
            }
            let Some((px, pz)) = people[*seat] else { continue };
            let d = (px - *x).hypot(pz - *z);
            let step = (*v * dt / 1000.0).min(d);
            if d < 0.01 {
                continue;
            }
            let (nx, nz) = (*x + (px - *x) / d * step, *z + (pz - *z) / d * step);
            // 走進牆裡才擋（已經在牆裡、正要離開的不擋）
            let wall = walls.iter().find(|(_, w)| {
                let to = seg_dist(nx, nz, w.0, w.1, w.2, w.3);
                to < WALL_W / 2.0 + 0.9 && to < seg_dist(*x, *z, w.0, w.1, w.2, w.3)
            });
            match wall {
                Some((i, _)) => burnt.push(*i),
                None => (*x, *z) = (nx, nz),
            }
        }
        for i in burnt {
            let z = &mut self.zones[i];
            z.last_r += dt;
            if z.last_r >= WALL_HOLD {
                z.t2 = clock;
                ctx.changed();
            }
        }
    }

    /// 掌、墜星、直劈壓到的水晶馬上碎掉
    pub(super) fn crush(&mut self, x: f64, z: f64, r: f64, clock: f64, ctx: &mut Ctx) {
        for zone in &mut self.zones {
            if let Some((wx, wz, yaw, len)) = zone.wall(clock)
                && clock > zone.t1 + 100.0
                && seg_dist(x, z, wx, wz, yaw, len) <= r
            {
                zone.t2 = clock;
                ctx.changed();
            }
        }
    }

    /// 參商的 `advance_boss`
    pub(super) fn advance_twins(&mut self, clock: f64, dt: f64, ctx: &mut Ctx) {
        // 另一尊接著出的那一招
        if let Some((kind, _)) = self.twins.as_ref().and_then(|t| t.next).filter(|n| clock >= n.1) {
            let w = self.pace(clock);
            let side = self.open_move(kind, clock, w, ctx);
            if let Some(atk) = &mut self.boss.atk {
                atk.t1 = atk.t1.max(side.t1);
            }
            let tw = self.twins.as_mut().expect("打參商才有");
            tw.next = None;
            tw.side = Some(side);
            ctx.changed();
        }
        if let Some(mut side) = self.twins.as_mut().and_then(|t| t.side.take()) {
            self.move_steps(&mut side, clock, ctx);
            if clock < side.t1 {
                self.twins.as_mut().expect("打參商才有").side = Some(side);
            } else {
                ctx.changed();
            }
        }
        self.chase(clock, dt, ctx);
        let turn =
            |yaw: f64, to: f64, speed: f64| wrap(yaw + wrap(to - yaw).clamp(-speed * dt / 1000.0, speed * dt / 1000.0));
        match self.boss.mode {
            Mode::Intro => {
                if clock >= 1500.0 {
                    self.boss.mode = Mode::Idle;
                    self.boss.until = clock;
                }
            }
            Mode::Idle if self.options.dummy => {
                // 木樁：星全壞了過一陣子再亮起來
                let tw = self.twins.as_mut().expect("打參商才有");
                if tw.broken() && clock >= tw.relight {
                    tw.stars = [tw.star_hp; 3];
                    ctx.changed();
                }
            }
            Mode::Idle => {
                if self.boss.target.is_none_or(|s| self.heroes[s].down) {
                    self.boss.target = self.pick_target(ctx);
                }
                if let Some(s) = self.boss.target {
                    let (x, z) = self.heroes[s].pos();
                    self.boss.yaw = turn(self.boss.yaw, angle_to(0.0, 0.0, x, z), 1.8);
                }
                if clock >= self.boss.until {
                    let kind = if self.boss.shift {
                        [Kind::Swap, Kind::Night, Kind::Dawn][usize::from(self.boss.phase - 1).min(2)]
                    } else {
                        self.pick_move(clock, ctx)
                    };
                    self.begin_move(kind, clock, ctx);
                }
            }
            Mode::Attack => {
                let Some(mut atk) = self.boss.atk.take() else {
                    self.boss.mode = Mode::Idle;
                    return;
                };
                self.move_steps(&mut atk, clock, ctx);
                self.boss.yaw = turn(self.boss.yaw, atk.yaw, 3.0);
                if clock >= atk.t1 {
                    self.finish_move(atk.kind, clock, ctx);
                } else {
                    self.boss.atk = Some(atk);
                }
            }
            Mode::Stagger => {
                if clock >= self.boss.until {
                    self.boss.mode = Mode::Idle;
                    self.boss.until = clock + 700.0;
                    self.boss.stagger = 0.0;
                    self.boss.stagger_lock = clock + STAGGER_LOCK;
                    let phase = self.boss.phase;
                    if let Some(tw) = &mut self.twins
                        && (phase >= 2 || tw.broken())
                    {
                        tw.stars = [tw.star_hp; 3];
                    }
                    ctx.changed();
                }
            }
            Mode::Dead => {}
        }
        let tw = self.twins.as_ref().expect("打參商才有");
        let exposed = self.boss.mode == Mode::Stagger
            || clock < tw.open_until
            || [self.boss.atk.as_ref(), tw.side.as_ref()]
                .into_iter()
                .flatten()
                .filter_map(|a| a.expose)
                .any(|(from, to)| clock >= from && clock < to);
        if exposed != self.boss.exposed {
            self.boss.exposed = exposed;
            ctx.changed();
        }
    }

    /// 一招出完：排下一招的時間；換階段的換過去
    fn finish_move(&mut self, kind: Kind, clock: f64, ctx: &mut Ctx) {
        self.boss.mode = Mode::Idle;
        let gaps = [1000.0, 700.0, 900.0];
        let slow = if clock < self.boss.slow_until { SLOW } else { 1.0 };
        self.boss.until = clock + gaps[usize::from(self.boss.phase - 1).min(2)] * self.difficulty().gap() * slow;
        ctx.changed();
        let turning = self.boss.shift;
        match kind {
            Kind::Swap => {
                self.boss.shift = false;
                self.boss.phase = 2;
                self.boss.stagger = 0.0;
                ctx.emit(To::All, json!({ "type": "phase", "phase": 2 }));
                ctx.announce(To::All, "第二階段：參在天。祂比商快、離得更近，商的胸口開著打得到。", "accent");
            }
            Kind::Night => {
                let tw = self.twins.as_mut().expect("打參商才有");
                // 第一次放完接著固定出日尋干戈（`pick_move` 看 `night_at` 是不是負的），出完才開始算下一次
                tw.night_at = if turning { -1.0 } else { clock + NIGHT_EVERY };
                if turning && self.boss.phase < 3 {
                    self.boss.shift = false;
                    self.boss.phase = 3;
                    self.boss.stagger = 0.0;
                    ctx.emit(To::All, json!({ "type": "phase", "phase": 3 }));
                    ctx.announce(To::All, "最終階段：參商同在天上，一尊出完另一尊接著出。", "accent");
                }
            }
            Kind::Dawn => self.dawn_breaks(clock, ctx),
            _ => {}
        }
    }

    /// 同輝時間到：站著的人全部倒下，血補回一截再來一次（還有魂火的人爬得起來）
    fn dawn_breaks(&mut self, clock: f64, ctx: &mut Ctx) {
        self.boss.shift = false;
        self.boss.hp = self.boss.hp.max(self.boss.max_hp * DAWN_BACK).round();
        self.boss.until = clock + 6500.0;
        if let Some(tw) = &mut self.twins {
            tw.dawn = None;
        }
        ctx.emit(To::All, json!({ "type": "dawn" }));
        ctx.announce(To::All, "同輝沒有被打斷，整座祭壇一起亮掉了…", "danger");
        for s in 0..self.heroes.len() {
            let h = &mut self.heroes[s];
            h.shield = 0.0;
            // 結算的「承受傷害」只算他剩下的血
            let taken = h.taken + h.hp;
            self.hurt(s, 9999.0, clock, ctx);
            if self.heroes[s].down {
                self.heroes[s].taken = self.heroes[s].taken.min(taken);
            }
        }
    }

    // ───────────────────────── 判定 ─────────────────────────

    /// 要迎上去的那幾塊：先看有沒有人在對的時間衝刺，再算誰被打到
    pub(super) fn settle_parry(&mut self, clock: f64, ctx: &mut Ctx) {
        let due: Vec<usize> = (0..self.zones.len())
            .filter(|&i| {
                let z = &self.zones[i];
                z.parry.is_some() && !z.done && clock >= z.t1 + PARRY_LATE
            })
            .collect();
        let mut hits: Vec<(usize, f64)> = Vec::new();
        for i in due {
            self.zones[i].done = true;
            let (t1, dmg, parry) = (self.zones[i].t1, self.zones[i].dmg, self.zones[i].parry);
            let Shape::Circle { x, z, r } = self.zones[i].shape else { continue };
            // 在對的時間衝了沒、從哪裡往哪裡衝
            let dashed = |h: &Hero| h.dash_at >= t1 - PARRY_EARLY && h.dash_at <= t1 + PARRY_LATE;
            let into = |h: &Hero| {
                let (dx, dz) = (x - h.dash_from.0, z - h.dash_from.1);
                let d = dx.hypot(dz);
                d <= 2.0 || (d <= r + 3.6 && (dx * h.dash_dir.0 + dz * h.dash_dir.1) / d >= 0.35)
            };
            let brave = match parry {
                Some(Parry::Palm) => (0..self.heroes.len())
                    .find(|&s| !self.heroes[s].down && dashed(&self.heroes[s]) && into(&self.heroes[s])),
                Some(Parry::Clash(s)) => {
                    let h = &self.heroes[s];
                    let near = (h.dash_from.0 - x).hypot(h.dash_from.1 - z) <= r;
                    (!h.down && dashed(h) && near).then_some(s)
                }
                None => None,
            };
            for (s, h) in self.heroes.iter().enumerate() {
                // 打下來的那一刻（`t1`）還在閃、或是在對的時間衝了，都不算打到
                let (px, pz) = h.pos();
                let safe = h.iframe_until > t1 || dashed(h) || Some(s) == brave;
                if !h.down && !safe && self.zones[i].covers(px, pz) {
                    hits.push((s, dmg));
                }
            }
            self.crush(x, z, r, clock, ctx);
            let clash = matches!(parry, Some(Parry::Clash(_)));
            if clash && let Some(atk) = &mut self.boss.atk {
                atk.ok = Some(brave.is_some());
                atk.t1 = if brave.is_some() { clock + CLASH_OPEN + 300.0 } else { clock + 1500.0 };
                ctx.changed();
            }
            let Some(s) = brave else { continue };
            let share = if clash { CLASH_STAGGER } else { PALM_STAGGER };
            let kind = if clash { "clash" } else { "parry" };
            ctx.emit(To::All, json!({ "type": kind, "seat": s, "x": r2(x), "z": r2(z) }));
            if clash {
                if let Some(tw) = &mut self.twins {
                    tw.open_until = clock + CLASH_OPEN;
                }
                ctx.announce(To::All, format!("{} 閃開了，參商打到了彼此！弱點全開！", ctx.seats[s].name), "ok");
            }
            if self.can_stagger(clock) {
                self.boss.stagger += self.boss.stagger_max * share;
                if self.boss.stagger >= self.boss.stagger_max {
                    self.begin_stagger(clock, ctx);
                }
            }
        }
        for (seat, dmg) in hits {
            self.hurt(seat, dmg, clock, ctx);
        }
    }

    /// 今夕何夕收攏：燈外的人全挨；燈下的人越齊，擋掉的越多（活著的全到齊才完全沒事）
    pub(super) fn lamp_closes(&mut self, clock: f64, ctx: &mut Ctx) {
        let Some(i) = self.zones.iter().position(|z| matches!(z.shape, Shape::Lamp { .. }) && !z.done && clock >= z.t1)
        else {
            return;
        };
        self.zones[i].done = true;
        let dmg = self.zones[i].dmg;
        let alive = self.alive();
        let (outside, inside): (Vec<usize>, Vec<usize>) = alive.iter().copied().partition(|&s| {
            let (x, z) = self.heroes[s].pos();
            self.zones[i].covers(x, z)
        });
        ctx.emit(To::All, json!({ "type": "lamp", "in": inside.len(), "of": alive.len() }));
        let leak = dmg * (1.0 - inside.len() as f64 / alive.len().max(1) as f64);
        for s in outside {
            self.hurt(s, dmg, clock, ctx);
        }
        if leak >= 1.0 {
            for s in inside {
                self.hurt(s, leak, clock, ctx);
            }
        }
    }

    // ───────────────────────── 電腦隊友 ─────────────────────────

    /// 不能站的地方：水晶牆、倒在井邊那一尊的身體；回傳推出去之後的位置
    pub(super) fn shove(&self, x: f64, z: f64, clock: f64) -> (f64, f64) {
        let (mut x, mut z) = (x, z);
        for (wx, wz, yaw, len) in self.zones.iter().filter_map(|z| z.wall(clock)) {
            let (far, off) = along(x, z, wx, wz, yaw);
            let half = WALL_W / 2.0 + 0.45;
            if far > 0.0 && far < len && off.abs() < half {
                let push = if off >= 0.0 { half - off } else { -half - off };
                (x, z) = (x + yaw.cos() * push, z - yaw.sin() * push);
            }
        }
        if let Some(tw) = &self.twins
            && self.boss.phase < 3
        {
            let (cx, cz) = out(tw.lay, LYING.0, 0.0);
            let d = (x - cx).hypot(z - cz).max(0.001);
            if d < LYING.1 {
                (x, z) = (cx + (x - cx) / d * LYING.1, cz + (z - cz) / d * LYING.1);
            }
        }
        (x, z)
    }

    /// 走到 (gx, gz) 會不會撞上水晶牆
    pub(super) fn walled(&self, x: f64, z: f64, gx: f64, gz: f64, clock: f64) -> bool {
        self.zones.iter().filter_map(|z| z.wall(clock)).any(|(wx, wz, yaw, len)| {
            (1..=4).any(|k| {
                let t = f64::from(k) / 4.0;
                seg_dist(x + (gx - x) * t, z + (gz - z) * t, wx, wz, yaw, len) < WALL_W / 2.0 + 0.4
            })
        })
    }

    /// 電腦跳過貼地的劍：掃到身邊之前一點點起跳，偶爾會漏掉
    pub(super) fn leap(&self, bot: &mut Bot, hurt: bool, clock: f64, rng: &mut Rng) {
        for zone in &self.zones {
            let Shape::Blade { yaw0, yaw1, r0, r1 } = zone.shape else { continue };
            let d = bot.x.hypot(bot.z);
            if bot.rings.contains(&zone.id) || clock > zone.t2 || d < r0 - 0.5 || d > r1 + 0.5 {
                continue;
            }
            let Some(k) = sweep_at(yaw0, yaw1, bot.x, bot.z) else { continue };
            if zone.t1 + (zone.t2 - zone.t1) * k - clock > 330.0 || bot.y > 0.0 {
                continue;
            }
            bot.rings.push(zone.id);
            if rng.chance((0.6 + 0.38 * bot.skill) * if hurt { 0.85 } else { 1.0 }) {
                bot.y = 0.01;
                bot.vy = JUMP;
            }
        }
    }

    /// 參商才有的走位：被光追著跑、站到兩尊中間、迎著掌心衝。回傳（要去哪裡, 要不要現在衝刺）
    pub(super) fn dance(&self, seat: usize, bot: &mut Bot, clock: f64, rng: &mut Rng) -> Option<((f64, f64), bool)> {
        self.twins.as_ref()?;
        let (x, z) = (bot.x, bot.z);
        for zone in &self.zones {
            match (&zone.shape, zone.parry) {
                // 曳光追過來了：背著它跑，快到場邊就沿著場邊繞
                (Shape::Spot { x: sx, z: sz, seat: who, .. }, _) if clock < zone.t2 => {
                    let d = (x - sx).hypot(z - sz);
                    if *who != seat && d > 6.0 {
                        continue;
                    }
                    let away = if d < 0.4 { bot.yaw } else { angle_to(*sx, *sz, x, z) };
                    let around = angle_to(0.0, 0.0, x, z) + bot.orbit * PI / 2.0;
                    let mut best: Option<(f64, (f64, f64))> = None;
                    for k in 0..16 {
                        let a = TAU * f64::from(k) / 16.0;
                        let (gx, gz) = (x + 7.0 * a.sin(), z + 7.0 * a.cos());
                        if !(11.0..=44.0).contains(&gx.hypot(gz)) || self.walled(x, z, gx, gz, clock) {
                            continue;
                        }
                        // 前面那一段有沒有別的東西會打到（追過來的光本身不算）
                        let risky = self.zones.iter().any(|o| {
                            !matches!(o.shape, Shape::Spot { .. })
                                && (o.threatens((x + gx) / 2.0, (z + gz) / 2.0, clock) || o.threatens(gx, gz, clock))
                        });
                        let cost = wrap(a - away).abs() + 0.4 * wrap(a - around).abs() + if risky { 1.6 } else { 0.0 };
                        if best.is_none_or(|b| cost < b.0) {
                            best = Some((cost, (gx, gz)));
                        }
                    }
                    let goal = best.map_or((x + 7.0 * away.sin(), z + 7.0 * away.cos()), |b| b.1);
                    // 快被追上就衝一下
                    let close = clock > zone.t1 && d < 3.6 && clock >= bot.dash_until;
                    return Some((goal, close && rng.chance(0.2 + 0.4 * bot.skill)));
                }
                // 掌心：敢的人站在圈外等，最後一刻往裡面衝
                (Shape::Circle { x: cx, z: cz, r }, Some(Parry::Palm)) if !zone.done && clock < zone.t1 => {
                    let d = (x - cx).hypot(z - cz).max(0.001);
                    if d > r + 6.0 || self.heroes[seat].dashes < 1.0 {
                        continue;
                    }
                    if bot.dare.is_none_or(|(id, _)| id != zone.id) {
                        bot.dare = Some((zone.id, rng.chance(0.10 + 0.28 * bot.skill)));
                    }
                    if !matches!(bot.dare, Some((_, true))) {
                        continue;
                    }
                    if clock >= zone.t1 - 150.0 && d <= r + 3.0 {
                        return Some(((*cx, *cz), true));
                    }
                    let k = (r + 1.6) / d;
                    return Some(((cx + (x - cx) * k, cz + (z - cz) * k), false));
                }
                // 日尋干戈鎖定的是自己：站著等，最後一刻往外閃
                (Shape::Circle { x: cx, z: cz, .. }, Some(Parry::Clash(who))) if who == seat && !zone.done => {
                    if !matches!(bot.dare, Some((_, true))) {
                        continue;
                    }
                    if clock >= zone.t1 - 150.0 {
                        let d = cx.hypot(*cz).max(0.001);
                        return Some(((cx + cx / d * 9.0, cz + cz / d * 9.0), clock >= bot.dash_until));
                    }
                    return Some(((*cx, *cz), false));
                }
                _ => {}
            }
        }
        // 被兩尊鎖定、圈還沒定下來：走到祂們中間
        let atk = self.boss.atk.as_ref().filter(|a| a.kind == Kind::Clash && a.step == 0 && a.target == Some(seat))?;
        if bot.dare.is_none_or(|(id, _)| id != atk.id) {
            bot.dare = Some((atk.id, rng.chance(0.3 + 0.5 * bot.skill)));
        }
        matches!(bot.dare, Some((_, true))).then(|| (out(atk.yaw, 12.5, 0.0), false))
    }

    /// 電腦這一下打哪裡
    pub(super) fn bot_aim(&self, skill: f64, clock: f64, rng: &mut Rng) -> u8 {
        let roll = rng.range(0.0, 1.0);
        let (chest, star) = self.weak(clock);
        let tw = self.twins.as_ref().expect("打參商才有");
        if chest >= 2.0 && roll < 0.35 + 0.4 * skill {
            return PART_CORE;
        }
        let lit: Vec<u8> = (0..3u8).filter(|&i| tw.stars[usize::from(i)] > 0.0).collect();
        // 天上的星會轉、比較難打；倒在井邊的好打
        let easy = self.boss.phase == 1 || self.staggered();
        let at_star = if easy { 0.25 + 0.35 * skill } else { 0.1 + 0.25 * skill };
        if star > 1.0 && !lit.is_empty() && roll < at_star {
            return PART_STAR + lit[rng.below(lit.len())];
        }
        if chest > 1.0 && roll < 0.35 + 0.35 * skill {
            return PART_CORE;
        }
        match rng.range(0.0, 1.0) {
            r if r < 0.12 => PART_HEAD,
            r if r < 0.24 => PART_HAND_L + self.boss.atk.as_ref().map_or(0, |a| a.hand),
            _ => PART_BODY,
        }
    }
}

/// 橫掃的劍掃到 (x, z) 的方向是全程的幾成；不在掃的範圍裡是 None
pub fn sweep_at(yaw0: f64, yaw1: f64, x: f64, z: f64) -> Option<f64> {
    let total = (yaw1 - yaw0).abs();
    let a = (angle_to(0.0, 0.0, x, z) - yaw0) * (yaw1 - yaw0).signum();
    let k = a.rem_euclid(TAU) / total;
    (k <= 1.0).then_some(k)
}

/// 貼地的劍這個 tick 掃過了誰；回傳被打到的座位
pub fn blade_hits(zone: &mut Zone, heroes: &[Hero], clock: f64) -> Vec<usize> {
    let Shape::Blade { yaw0, yaw1, r0, r1 } = zone.shape else { return Vec::new() };
    let now = ((clock - BLADE_LATE - zone.t1) / (zone.t2 - zone.t1).max(1.0)).clamp(0.0, 1.0);
    let last = zone.last_r;
    zone.last_r = now;
    let mut hits = Vec::new();
    for (s, h) in heroes.iter().enumerate() {
        if h.down || zone.hit & (1 << s) != 0 {
            continue;
        }
        let (x, z) = h.pos();
        if !sweep_at(yaw0, yaw1, x, z).is_some_and(|k| k <= now && k >= last - 0.05) {
            continue;
        }
        zone.hit |= 1 << s;
        let d = x.hypot(z);
        let jumped = h.state[Y] >= RING_CLEAR || clock - h.air_at < BLADE_AIR;
        if d >= r0 + 0.3 && d <= r1 - 0.3 && !jumped && clock >= h.iframe_until {
            hits.push(s);
        }
    }
    hits
}

#[cfg(test)]
mod tests {
    use super::super::tests::{act, at, begin, cast, hit, mixed, primary, simulate, state, tick, tick_event};
    use super::*;
    use crate::party::{Outbox, SeatInfo, test_ctx};

    /// 開一局參商（祂們先發呆不出招）
    fn twins(humans: usize, bots: usize) -> (Raid, Vec<SeatInfo>, Rng) {
        begin(mixed(humans, bots), &Options { boss: Foe::Twins, ..Options::default() })
    }

    /// 馬上開始出 `kind`
    fn order(g: &mut Raid, seats: &[SeatInfo], rng: &mut Rng, ms: f64, kind: Kind) {
        let mut out = Outbox::default();
        let mut ctx = test_ctx(at(g, ms), rng, seats, &mut out);
        g.begin_move(kind, ms, &mut ctx);
    }

    /// 從 `from` 跑到 `to`（毫秒），每個 tick 之前先做 `each`；回傳期間所有的事件
    fn run(
        g: &mut Raid,
        seats: &[SeatInfo],
        rng: &mut Rng,
        from: f64,
        to: f64,
        mut each: impl FnMut(&mut Raid, &mut Rng, f64),
    ) -> Vec<Value> {
        let mut events = Vec::new();
        let mut t = from;
        while t <= to {
            each(g, rng, t);
            let out = tick(g, seats, rng, t);
            events.extend(out.events().iter().map(|(_, e)| e.clone()));
            t += 50.0;
        }
        events
    }

    fn stand(g: &mut Raid, seats: &[SeatInfo], rng: &mut Rng, seat: usize, ms: f64, x: f64, z: f64) {
        act(g, seats, rng, seat, ms, state(x, z, 0.0, 0));
    }

    /// 從 (x, z) 往 (dx, dz) 衝刺（真的用戶端衝刺的時候會送速度）
    fn dash(g: &mut Raid, seats: &[SeatInfo], rng: &mut Rng, seat: usize, ms: f64, at: [f64; 2], dir: [f64; 2]) {
        let mut d = [0.0; STATE_LEN];
        (d[X], d[Z], d[4], d[6]) = (at[0], at[1], dir[0] * 26.0, dir[1] * 26.0);
        d[FLAGS] = f64::from(F_DASH);
        act(g, seats, rng, seat, ms, Action::State { d: Some(d) });
    }

    fn named<'a>(events: &'a [Value], kind: &str) -> Vec<&'a Value> {
        events.iter().filter(|e| e["type"] == kind).collect()
    }

    /// 放一發普通攻擊打在 `part`，回傳扣了多少血
    fn shoot(g: &mut Raid, seats: &[SeatInfo], rng: &mut Rng, ms: f64, id: u32, part: u8) -> f64 {
        let before = g.boss.hp;
        act(g, seats, rng, 0, ms, cast(0, id));
        act(g, seats, rng, 0, ms, hit(id, part));
        before - g.boss.hp
    }

    #[test]
    fn weak_points_follow_whoever_is_lying_down() {
        let (mut g, seats, mut rng) = twins(1, 0);
        let d = primary(Class::Pyro);
        assert_eq!(g.boss.max_hp, HP);
        // 商在天：胸口關著，參倒在井邊、三顆星一倍半
        assert_eq!(shoot(&mut g, &seats, &mut rng, 0.0, 1, PART_CORE), d);
        assert_eq!(shoot(&mut g, &seats, &mut rng, 1000.0, 2, PART_STAR), (d * 1.5).round());
        // 參在天：星兩倍，倒下的商胸口一倍半
        g.boss.phase = 2;
        assert_eq!(shoot(&mut g, &seats, &mut rng, 2000.0, 3, PART_STAR + 1), d * 2.0);
        assert_eq!(shoot(&mut g, &seats, &mut rng, 3000.0, 4, PART_CORE), (d * 1.5).round());
        // 兩尊都在天上：平常關著
        g.boss.phase = 3;
        assert_eq!(shoot(&mut g, &seats, &mut rng, 4000.0, 5, PART_STAR + 1), d);
        assert_eq!(shoot(&mut g, &seats, &mut rng, 5000.0, 6, PART_CORE), d);
        // 壞掉的星跟打身體一樣；亂送的部位也是
        g.boss.phase = 1;
        g.twins.as_mut().unwrap().stars[2] = 0.0;
        assert_eq!(shoot(&mut g, &seats, &mut rng, 6000.0, 7, PART_STAR + 2), d);
        assert_eq!(shoot(&mut g, &seats, &mut rng, 7000.0, 8, 200), d);
        // 巨像沒有這些部位
        let (mut g, seats, mut rng) = begin(mixed(1, 0), &Options::default());
        assert_eq!(shoot(&mut g, &seats, &mut rng, 0.0, 1, PART_STAR), d);
    }

    #[test]
    fn broken_stars_bring_shen_to_its_knees() {
        let (mut g, seats, mut rng) = twins(1, 0);
        let left = |g: &Raid| g.twins.as_ref().unwrap().stars;
        // 商在天的時候：每壞一顆韌性多一截，壞光了也不會跪
        for i in 0..3u8 {
            g.twins.as_mut().unwrap().stars[usize::from(i)] = 10.0;
            shoot(&mut g, &seats, &mut rng, 1000.0 * f64::from(i), u32::from(i) + 1, PART_STAR + i);
        }
        assert_eq!(left(&g), [0.0; 3]);
        assert!(!g.staggered());
        let kick = STAGGER * STAR_STAGGER + Class::Pyro.spell(0).stagger;
        assert!((g.boss.stagger - 3.0 * kick).abs() < 0.01, "{}", g.boss.stagger);
        // 參在天：最後一顆壞掉就跪下，不管韌性鎖著沒
        g.boss.phase = 2;
        g.boss.stagger = 0.0;
        g.boss.stagger_lock = f64::MAX;
        let full = g.twins.as_ref().unwrap().star_hp;
        g.twins.as_mut().unwrap().stars = [0.0, 10.0, 0.0];
        shoot(&mut g, &seats, &mut rng, 5000.0, 9, PART_STAR + 1);
        assert!(g.staggered());
        // 站起來之後星又亮了
        run(&mut g, &seats, &mut rng, 5050.0, 5000.0 + STAGGER_TIME + 100.0, |_, _, _| {});
        assert!(!g.staggered());
        assert_eq!(left(&g), [full; 3]);
    }

    #[test]
    fn the_phase_changes_at_once_and_never_skips_one() {
        let (mut g, seats, mut rng) = twins(1, 0);
        stand(&mut g, &seats, &mut rng, 0, 0.0, 20.0, 5.0);
        order(&mut g, &seats, &mut rng, 0.0, Kind::Fall);
        run(&mut g, &seats, &mut rng, 0.0, 600.0, |_, _, _| {});
        assert!(!g.zones.is_empty());
        let facing = g.boss.yaw;
        // 打過 60%：墜星收掉，下一個 tick 換成此起彼落
        g.boss.hp = g.boss.max_hp * 0.6 + 10.0;
        shoot(&mut g, &seats, &mut rng, 610.0, 1, PART_BODY);
        assert!(g.zones.is_empty(), "還沒砸下來的墜星沒有收掉");
        run(&mut g, &seats, &mut rng, 650.0, 650.0, |_, _, _| {});
        let atk = g.boss.atk.as_ref().unwrap();
        assert_eq!(atk.kind, Kind::Swap);
        assert_eq!(g.twins.as_ref().unwrap().lay, facing, "商倒在祂面對的方向");
        assert_eq!(shoot(&mut g, &seats, &mut rng, 2000.0, 2, PART_BODY), 0.0, "換階段的時候打不到");
        let events = run(&mut g, &seats, &mut rng, 2050.0, 6300.0, |_, _, _| {});
        assert_eq!(named(&events, "phase")[0]["phase"], 2);
        assert_eq!(g.boss.phase, 2);
        // 一下打太多也只換一個階段
        let (mut g, seats, mut rng) = twins(1, 0);
        g.boss.hp = 50.0 + g.boss.max_hp * 0.25;
        shoot(&mut g, &seats, &mut rng, 0.0, 1, PART_BODY);
        assert_eq!(g.boss.hp, g.boss.max_hp * 0.25);
        // 跪著的時候打過門檻：等祂站起來才換
        let (mut g, seats, mut rng) = twins(1, 0);
        g.boss.stagger = g.boss.stagger_max - 1.0;
        shoot(&mut g, &seats, &mut rng, 0.0, 1, PART_BODY);
        assert!(g.staggered());
        g.boss.hp = g.boss.max_hp * 0.6 + 10.0;
        shoot(&mut g, &seats, &mut rng, 1000.0, 2, PART_BODY);
        assert!(g.staggered() && g.boss.shift);
        run(&mut g, &seats, &mut rng, 1050.0, STAGGER_TIME + 900.0, |_, _, _| {});
        assert_eq!(g.boss.atk.as_ref().unwrap().kind, Kind::Swap);
    }

    /// 出一招交掌，第一掌打下來前後在 `when`（相對打下來的那一刻）從圈外往 `dir` 衝；回傳（還剩多少血, 韌性）
    fn palm(when: Option<f64>, inward: bool) -> (f64, f64, usize) {
        let (mut g, seats, mut rng) = twins(1, 0);
        g.boss.phase = 2;
        stand(&mut g, &seats, &mut rng, 0, 0.0, 0.0, 20.0);
        order(&mut g, &seats, &mut rng, 0.0, Kind::Palms);
        let events = run(&mut g, &seats, &mut rng, 0.0, 1400.0, |g, rng, t| {
            let Some(when) = when else { return };
            if t == 600.0 {
                stand(g, &seats, rng, 0, t, 0.0, 24.5);
            }
            if (t - 1150.0 - when).abs() < 1.0 {
                dash(g, &seats, rng, 0, t, [0.0, 24.5], [0.0, if inward { -1.0 } else { 1.0 }]);
            }
            if (t - 1200.0 - when).abs() < 1.0 {
                stand(g, &seats, rng, 0, t, 0.0, if inward { 22.0 } else { 27.0 });
            }
        });
        (g.heroes[0].hp, g.boss.stagger, named(&events, "parry").len())
    }

    #[test]
    fn dashing_into_a_palm_breaks_it() {
        // 站著不動：挨一掌
        assert_eq!(palm(None, true), (66.0, 0.0, 0));
        // 對的時間往掌心衝：沒受傷、韌性多一截
        for when in [-200.0, -100.0, 0.0, 100.0] {
            assert_eq!(palm(Some(when), true), (100.0, STAGGER * PALM_STAGGER, 1), "{when}");
        }
        // 往外衝只是躲開
        assert_eq!(palm(Some(-100.0), false), (100.0, 0.0, 0));
        // 太早衝：不算
        assert_eq!(palm(Some(-450.0), true).2, 0);
    }

    #[test]
    fn standing_between_them_makes_them_hit_each_other() {
        // 站在中間、最後一刻閃開
        let (mut g, seats, mut rng) = twins(1, 0);
        g.boss.phase = 3;
        stand(&mut g, &seats, &mut rng, 0, 0.0, 0.0, 12.0);
        order(&mut g, &seats, &mut rng, 0.0, Kind::Clash);
        let events = run(&mut g, &seats, &mut rng, 0.0, 4600.0, |g, rng, t| {
            if t == 3950.0 {
                dash(g, &seats, rng, 0, t, [0.0, 12.0], [0.0, 1.0]);
            }
            if t == 4000.0 {
                stand(g, &seats, rng, 0, t, 0.0, 18.0);
            }
        });
        let w = g.boss.atk.as_ref().unwrap().w;
        assert!((w - 0.9).abs() < 1.0e-9, "最終階段快一成，上面的時間照這個排");
        assert_eq!(named(&events, "clash").len(), 1);
        assert_eq!(g.boss.atk.as_ref().unwrap().ok, Some(true));
        assert_eq!(g.heroes[0].hp, 100.0);
        assert!((g.boss.stagger - STAGGER * CLASH_STAGGER).abs() < 0.01);
        assert_eq!(g.weak(4600.0), (2.0, 2.0));
        run(&mut g, &seats, &mut rng, 4650.0, 7000.0, |_, _, _| {});
        assert_eq!(g.weak(7000.0), (1.0, 1.0));
        // 站在外面：一尊撲完另一尊再撲，沒有好處
        let (mut g, seats, mut rng) = twins(1, 0);
        g.boss.phase = 3;
        stand(&mut g, &seats, &mut rng, 0, 0.0, 0.0, 35.0);
        order(&mut g, &seats, &mut rng, 0.0, Kind::Clash);
        let events = run(&mut g, &seats, &mut rng, 0.0, 4900.0, |_, _, _| {});
        assert_eq!(g.heroes[0].hp, 40.0, "站著不動挨兩下");
        assert!(named(&events, "clash").is_empty());
        assert_eq!(g.boss.atk.as_ref().unwrap().ok, Some(false));
    }

    #[test]
    fn the_lamp_counts_heads() {
        // 四個人（真人）：`inside` 個在燈下
        let night = |inside: usize| {
            let (mut g, seats, mut rng) = twins(4, 0);
            g.boss.phase = 3;
            order(&mut g, &seats, &mut rng, 0.0, Kind::Night);
            let Shape::Lamp { x, z, dark, .. } = &g.zones[0].shape else { panic!() };
            let (x, z, dark) = (*x, *z, dark.clone());
            assert_eq!(dark.len(), 3);
            for s in 0..4 {
                let at = if s < inside { [x, z] } else { dark[s - 1] };
                stand(&mut g, &seats, &mut rng, s, 0.0, at[0], at[1]);
            }
            let events = run(&mut g, &seats, &mut rng, 0.0, NIGHT_WARN + 100.0, |_, _, _| {});
            assert_eq!(named(&events, "lamp")[0]["in"], inside);
            (g.heroes[0].hp, g.heroes[3].hp)
        };
        assert_eq!(night(4), (100.0, 100.0), "全部到齊完全沒事");
        assert_eq!(night(3), (81.0, 25.0), "少一個：燈下的人分掉四分之一");
        assert_eq!(night(1), (44.0, 25.0));
        // 倒下的人不算
        let (mut g, seats, mut rng) = twins(2, 0);
        g.boss.phase = 3;
        g.heroes[1].down = true;
        g.heroes[1].rise_at = Some(f64::MAX);
        order(&mut g, &seats, &mut rng, 0.0, Kind::Night);
        let Shape::Lamp { x, z, .. } = g.zones[0].shape else { panic!() };
        stand(&mut g, &seats, &mut rng, 0, 0.0, x, z);
        run(&mut g, &seats, &mut rng, 0.0, NIGHT_WARN + 100.0, |_, _, _| {});
        assert_eq!(g.heroes[0].hp, 100.0);
    }

    #[test]
    fn the_beam_chases_slower_than_you_run() {
        let (mut g, seats, mut rng) = twins(1, 0);
        // 沿著半徑 24 的圓一直跑（每秒 7.6 公尺）：追不到
        let ring = |t: f64| (24.0 * (t * 7.6 / 24.0e3).sin(), 24.0 * (t * 7.6 / 24.0e3).cos());
        order(&mut g, &seats, &mut rng, 0.0, Kind::Drag);
        let events = run(&mut g, &seats, &mut rng, 0.0, 4400.0, |g, rng, t| {
            let (x, z) = ring(t);
            stand(g, &seats, rng, 0, t, x, z);
        });
        assert_eq!(g.heroes[0].hp, 100.0);
        assert!(g.zones.iter().filter(|z| matches!(z.shape, Shape::Pool { .. })).count() >= 8);
        // 每個 tick 都送光點在哪裡
        let spots = events.iter().filter(|e| e["type"] == "tick" && e["s"].is_array()).count();
        assert!(spots >= 60, "{spots}");
        // 站著不動：一直挨
        let (mut g, seats, mut rng) = twins(1, 0);
        stand(&mut g, &seats, &mut rng, 0, 0.0, 0.0, 24.0);
        order(&mut g, &seats, &mut rng, 0.0, Kind::Drag);
        run(&mut g, &seats, &mut rng, 0.0, 2300.0, |_, _, _| {});
        assert!(g.heroes[0].hp < 50.0, "{}", g.heroes[0].hp);
        // 水晶擋得住一下子，燒穿了才過得來
        let (mut g, seats, mut rng) = twins(1, 0);
        let spot = |g: &Raid| {
            g.zones.iter().find_map(|z| if let Shape::Spot { x, .. } = z.shape { Some(x) } else { None }).unwrap()
        };
        g.zone(0, Shape::Strip { x: 0.0, z: 9.5, yaw: 0.0, len: 27.0, w: 3.2, wall: true }, 0.0, 0.0, 9000.0, 0.0);
        g.zone(0, Shape::Spot { x: -6.0, z: 20.0, r: 2.6, v: 7.0, seat: 0 }, 0.0, 0.0, 9000.0, 13.0);
        stand(&mut g, &seats, &mut rng, 0, 0.0, 9.0, 20.0);
        run(&mut g, &seats, &mut rng, 0.0, 1500.0, |_, _, _| {});
        assert!(spot(&g) < -1.5, "還沒燒穿就過來了：{}", spot(&g));
        run(&mut g, &seats, &mut rng, 1550.0, 3600.0, |_, _, _| {});
        assert!(spot(&g) > 3.0, "燒穿了還不過來：{}", spot(&g));
        assert!(g.zones.iter().all(|z| z.wall(3600.0).is_none()));
    }

    #[test]
    fn the_blade_is_jumped_over() {
        // `y` 是劍掃過去那一刻離地多高
        let sweep = |y: f64, r: f64| {
            let (mut g, seats, mut rng) = twins(1, 0);
            g.boss.phase = 2;
            stand(&mut g, &seats, &mut rng, 0, 0.0, 0.0, r);
            order(&mut g, &seats, &mut rng, 0.0, Kind::Blade);
            run(&mut g, &seats, &mut rng, 0.0, 2700.0, |g, rng, t| {
                act(g, &seats, rng, 0, t, state(0.0, r, if (1950.0..2350.0).contains(&t) { y } else { 0.0 }, 0));
            });
            g.heroes[0].hp
        };
        assert_eq!(sweep(0.0, 20.0), 70.0);
        assert_eq!(sweep(1.5, 20.0), 100.0);
        assert_eq!(sweep(0.0, 34.0), 100.0, "劍掃不到那麼遠");
        // 掃過去的順序照方向來
        assert_eq!(sweep_at(-1.0, 1.0, 0.0, 10.0), Some(0.5));
        assert_eq!(sweep_at(1.0, -1.0, 0.0, 10.0), Some(0.5));
        assert_eq!(sweep_at(-1.0, 1.0, 0.0, -10.0), None);
        assert!(sweep_at(PI - 1.72, PI + 1.72, -0.1, -10.0).unwrap() > 0.5);
    }

    #[test]
    fn broken_stars_do_not_drop_a_pillar() {
        let (mut g, seats, mut rng) = twins(1, 0);
        g.boss.phase = 2;
        g.twins.as_mut().unwrap().stars[1] = 0.0;
        stand(&mut g, &seats, &mut rng, 0, 0.0, 0.0, 20.0);
        order(&mut g, &seats, &mut rng, 0.0, Kind::Stars);
        assert_eq!(g.zones.len(), 2, "中間那顆壞了");
        // 站在一道光柱的落點：挨一下重的，跟著它走就一直挨
        let (x, z) = g.zones[0].pillar_at(0.0).unwrap();
        stand(&mut g, &seats, &mut rng, 0, 0.0, x, z);
        run(&mut g, &seats, &mut rng, 0.0, 1800.0, |_, _, _| {});
        assert_eq!(g.heroes[0].hp, 72.0);
        run(&mut g, &seats, &mut rng, 1850.0, 4000.0, |_, _, _| {});
        assert!(g.heroes[0].hp >= 72.0 - 3.0 * PILLAR_TICK, "光柱走掉了還在挨：{}", g.heroes[0].hp);
        // 往外走，最後走到場地外面
        let (_, zone) = (0, &g.zones[0]);
        let (ex, ez) = zone.pillar_at(zone.t2).unwrap();
        assert!((ex.hypot(ez) - ARENA).abs() < 0.5, "{}", ex.hypot(ez));
    }

    #[test]
    fn the_eye_must_break_in_time() {
        let (mut g, seats, mut rng) = twins(1, 0);
        g.boss.phase = 3;
        g.boss.hp = g.boss.max_hp * DAWN_AT + 20.0;
        // 最後那一段先留著，馬上接同輝
        shoot(&mut g, &seats, &mut rng, 0.0, 1, PART_BODY);
        assert_eq!(g.boss.hp, g.boss.max_hp * DAWN_AT);
        run(&mut g, &seats, &mut rng, 50.0, 1400.0, |_, _, _| {});
        assert_eq!(g.boss.atk.as_ref().unwrap().kind, Kind::Dawn);
        assert_eq!(shoot(&mut g, &seats, &mut rng, 1400.0, 2, PART_CORE), primary(Class::Pyro) * 2.0);
        // 沒打破：全部倒下、血補回去；有魂火的爬起來再來一次
        let end = 1250.0 + DAWN_TIME[0];
        let events = run(&mut g, &seats, &mut rng, 1450.0, end - 50.0, |_, _, _| {});
        assert!(named(&events, "dawn").is_empty() && !g.heroes[0].down);
        let events = run(&mut g, &seats, &mut rng, end, end + 100.0, |_, _, _| {});
        assert_eq!(named(&events, "dawn").len(), 1);
        assert!(g.heroes[0].down && !g.finished());
        assert_eq!(g.heroes[0].taken, 100.0);
        // （火還在燒，差一兩下持續傷害）
        assert!((g.boss.max_hp * DAWN_BACK - g.boss.hp).abs() < 20.0, "{}", g.boss.hp);
        run(&mut g, &seats, &mut rng, end + 150.0, end + 5500.0, |_, _, _| {});
        assert!(!g.heroes[0].down);
        // 打破了就贏
        g.boss.hp = 50.0;
        g.twins.as_mut().unwrap().dawn = Some((0.0, f64::MAX));
        g.boss.immune_until = 0.0;
        shoot(&mut g, &seats, &mut rng, 40_000.0, 3, PART_BODY);
        assert!(g.finished() && g.won);
        assert_eq!(g.best.get(&Foe::Twins), Some(&40_000.0));
        assert_eq!(g.best.get(&Foe::Colossus), None);
    }

    #[test]
    fn the_last_phase_plays_two_moves_at_once() {
        let (mut g, seats, mut rng) = twins(1, 0);
        g.boss.phase = 3;
        stand(&mut g, &seats, &mut rng, 0, 0.0, 0.0, 44.0);
        order(&mut g, &seats, &mut rng, 0.0, Kind::Ridges);
        run(&mut g, &seats, &mut rng, 0.0, 2500.0, |_, _, _| {});
        let view = g.view(Some(0), at(&g, 2500.0));
        assert_eq!(view["foe"], "twins");
        assert_eq!(view["boss"]["atk"]["kind"], "ridges");
        assert_eq!(view["boss"]["side"]["kind"], "drag");
        assert_eq!(view["boss"]["twins"]["stars"], json!([1.0, 1.0, 1.0]));
        assert!(view["zones"].as_array().unwrap().iter().any(|z| z["k"] == "strip" && z["wall"] == true));
        // 接著的那一招出完才換下一招
        let end = g.twins.as_ref().unwrap().side.as_ref().unwrap().t1;
        assert_eq!(g.boss.atk.as_ref().unwrap().t1, end);
        // 被打跪了：兩招都收掉
        g.boss.stagger = g.boss.stagger_max - 1.0;
        shoot(&mut g, &seats, &mut rng, 2600.0, 1, PART_BODY);
        assert!(g.staggered() && g.twins.as_ref().unwrap().side.is_none());
    }

    #[test]
    fn the_dummy_twins_do_nothing() {
        let options = Options { boss: Foe::Twins, dummy: true, ..Options::default() };
        let (mut g, seats, mut rng) = begin(mixed(1, 0), &options);
        g.boss.until = 0.0;
        g.boss.hp = 20.0;
        shoot(&mut g, &seats, &mut rng, 0.0, 1, PART_BODY);
        assert_eq!(g.boss.hp, g.boss.max_hp);
        g.twins.as_mut().unwrap().stars = [0.0, 0.0, 5.0];
        shoot(&mut g, &seats, &mut rng, 1000.0, 2, PART_STAR + 2);
        run(&mut g, &seats, &mut rng, 1050.0, 9100.0, |_, _, _| {});
        assert!(g.zones.is_empty() && g.boss.atk.is_none() && g.boss.phase == 1);
        assert!(!g.twins.as_ref().unwrap().broken(), "壞掉的星過一陣子又亮了");
    }

    /// 每一招都從頭到尾出一次（有真人站在各種地方），不會卡住、危險區最後都收得乾淨
    #[test]
    fn every_move_ends() {
        for phase in 1..=3u8 {
            for kind in [
                Kind::Rain,
                Kind::Drag,
                Kind::Fall,
                Kind::Palms,
                Kind::Ridges,
                Kind::Blade,
                Kind::Stars,
                Kind::Clash,
                Kind::Night,
            ] {
                let (mut g, seats, mut rng) = twins(2, 2);
                g.boss.phase = phase;
                stand(&mut g, &seats, &mut rng, 0, 0.0, -30.0, 8.0);
                stand(&mut g, &seats, &mut rng, 1, 0.0, 9.0, -40.0);
                order(&mut g, &seats, &mut rng, 0.0, kind);
                let mut most = 0;
                let events = run(&mut g, &seats, &mut rng, 0.0, 16_000.0, |g, _, t| {
                    g.boss.until = f64::MAX;
                    most = most.max(g.zones.len());
                    let view = g.view(None, at(g, t));
                    assert!(view["zones"].is_array());
                });
                assert!(g.boss.atk.is_none(), "{kind:?} 第 {phase} 階段沒有出完");
                assert!(g.zones.is_empty(), "{kind:?} 留下 {} 塊", g.zones.len());
                assert!(most > 0 && most <= 40, "{kind:?} 同時有 {most} 塊");
                assert!(tick_events(&events) > 300);
            }
        }
    }

    /// 調數值用：打碎同輝那隻眼要幾秒（不設時間上限）、中間掉多少血
    /// （`cargo test --release raid::twins::tests::dawn_time -- --ignored --nocapture`）
    #[test]
    #[ignore]
    fn dawn_time() {
        let parties: [&[Class]; 7] = [
            &[Class::Pyro],
            &[Class::Cryo],
            &[Class::Storm],
            &[Class::Lumen],
            &[Class::Pyro, Class::Lumen],
            &[Class::Pyro, Class::Cryo, Class::Lumen],
            &Class::ALL,
        ];
        for difficulty in [Difficulty::Easy, Difficulty::Normal, Difficulty::Hard] {
            for party in parties {
                let mut secs: Vec<f64> = (0..200)
                    .map(|_| {
                        let options = Options { boss: Foe::Twins, difficulty, dummy: false };
                        let (mut g, seats, mut rng) = begin(mixed(0, party.len()), &options);
                        for (h, class) in g.heroes.iter_mut().zip(party) {
                            h.set_class(*class);
                        }
                        g.boss.phase = 3;
                        g.twins.as_mut().unwrap().night_at = f64::MAX;
                        g.boss.until = 0.0;
                        // 先打一陣子：四招的冷卻隨機錯開，再進同輝
                        let from = rng.range(20_000.0, 40_000.0);
                        run(&mut g, &seats, &mut rng, 0.0, from, |g, _, _| g.boss.hp = g.boss.max_hp * 0.2);
                        g.boss.hp = g.boss.max_hp * DAWN_AT;
                        g.watch(from);
                        let mut t = from + 50.0;
                        let mut start = None;
                        while !g.finished() && t < from + 120_000.0 {
                            tick(&mut g, &seats, &mut rng, t);
                            if let Some(d) = &mut g.twins.as_mut().unwrap().dawn {
                                start.get_or_insert(d.0);
                                d.1 = f64::MAX;
                            }
                            if let Some(a) = &mut g.boss.atk {
                                a.t1 = if a.kind == Kind::Dawn { f64::MAX } else { a.t1 };
                                if a.kind == Kind::Dawn {
                                    a.expose = Some((a.t0, f64::MAX));
                                }
                            }
                            t += 50.0;
                        }
                        (t - start.unwrap_or(t)) / 1000.0
                    })
                    .collect();
                secs.sort_by(f64::total_cmp);
                let p = |k: usize| secs[secs.len() * k / 100];
                println!("{difficulty:?} {party:?}: 中位 {:.1} 秒，八成 {:.1}，九成五 {:.1}", p(50), p(80), p(95));
            }
        }
    }

    /// 調數值用：每一招平均打掉電腦多少血、一分鐘總共多少（`RAID_FOE` 沒設是巨像）
    /// （`cargo test --release raid::twins::tests::pain -- --ignored --nocapture`）
    #[test]
    #[ignore]
    fn pain() {
        let foe = if std::env::var("RAID_FOE").as_deref() == Ok("twins") { Foe::Twins } else { Foe::Colossus };
        for difficulty in [Difficulty::Normal, Difficulty::Hard] {
            for party in [&[Class::Storm][..], &Class::ALL] {
                let mut by: std::collections::BTreeMap<String, (u32, f64)> = Default::default();
                let (mut minutes, mut total) = (0.0, 0.0);
                for _ in 0..60 {
                    let (mut g, seats, mut rng) =
                        begin(mixed(0, party.len()), &Options { boss: foe, difficulty, dummy: false });
                    for (h, class) in g.heroes.iter_mut().zip(party) {
                        h.set_class(*class);
                    }
                    g.boss.until = 0.0;
                    g.next_dew = 15_000.0;
                    let (mut t, mut taken, mut last) = (0.0, 0.0, (0u32, String::new()));
                    while !g.finished() && t < 400_000.0 {
                        tick(&mut g, &seats, &mut rng, t);
                        if let Some(a) = &g.boss.atk
                            && a.id != last.0
                        {
                            last = (a.id, format!("{} {:?}", g.boss.phase, a.kind));
                            by.entry(last.1.clone()).or_default().0 += 1;
                        }
                        let now: f64 = g.heroes.iter().map(|h| h.taken).sum();
                        if now > taken && !last.1.is_empty() {
                            by.entry(last.1.clone()).or_default().1 += now - taken;
                        }
                        taken = now;
                        t += 50.0;
                    }
                    minutes += t / 60_000.0;
                    total += taken;
                }
                let n = party.len() as f64;
                println!("{foe:?} {difficulty:?} {} 人：每人每分鐘掉 {:.0} 血", party.len(), total / minutes / n);
                for (kind, (count, sum)) in by {
                    println!("    {kind}: {count} 次，每次每人 {:.1}", sum / f64::from(count) / n);
                }
            }
        }
    }

    fn tick_events(events: &[Value]) -> usize {
        events.iter().filter(|e| e["type"] == "tick").count()
    }

    #[test]
    fn bots_can_fight_the_twins() {
        let (_, secs, _, phase, damage, _) = simulate(Foe::Twins, &Class::ALL, Difficulty::Easy);
        assert!(secs > 30.0, "{secs}");
        assert!(phase >= 2, "只打到第 {phase} 階段");
        assert!(damage.iter().all(|&d| d > 0.0), "{damage:?}");
        // 電腦放的招式會說瞄的是哪個部位
        let (mut g, seats, mut rng) = twins(0, 1);
        let mut parts = Vec::new();
        let events = run(&mut g, &seats, &mut rng, 0.0, 20_000.0, |g, _, _| g.boss.until = f64::MAX);
        parts.extend(named(&events, "cast").iter().filter_map(|e| e["part"].as_u64()));
        assert!(parts.len() > 5);
        let out = tick(&mut g, &seats, &mut rng, 20_050.0);
        assert!(tick_event(&out)["b"].is_array());
    }
}
