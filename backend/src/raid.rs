//! 星穹討伐：1～4 人合作打一隻巨大的 boss（派對房間的遊戲，房間本身見 `party.rs`；
//! 畫面、動畫、特效在 `frontend/src/games/raid/`）。
//!
//! boss 有兩隻，開房時選（`Options::boss`）：「渾天巨像」的招式寫在這個檔案，「參商」的在 `raid/twins.rs`。
//! 玩家的法術、危險區、韌性、救人、電腦隊友兩隻共用。
//!
//! 和機甲對戰一樣，每個人的角色在自己的瀏覽器裡跑（移動、跳、衝刺），每秒送 20 次狀態；
//! 但 boss 是伺服器的：什麼時候出哪一招、打在哪裡、誰被打到、扣多少血，全部在這裡算，
//! 所以每個人看到的是同一場戰鬥，重新整理也接得回來。
//!
//! - 時間：對局裡的時間一律是「開打後幾毫秒」（`clock`，開打前是負的），送給用戶端的也是這個，
//!   用戶端靠 `Action::Ping` 對時。
//! - boss 的招式（`Kind`）拆成一塊一塊「預告區」（`Zone`）：圓、扇形、往外擴的環、掃過去的光束、轉動的光柱、全場新星
//!   （參商另外有長條、追著人跑的光點、會走的光柱、貼地的劍、燒著的地、一盞燈）。
//!   每一塊有出現的時間 `t0`、打下去的時間 `t1`（持續型的到 `t2`），整份放在 view 裡，用戶端照時間畫預告和特效。
//!   打下去的那一刻用每個人最後回報的位置判定（範圍縮一點點，網路慢的人不吃虧）；衝刺有短暫的無敵
//!   （衝刺次數伺服器自己數，`DASHES` 次、慢慢補），環要跳過去，新星要躲進結界。
//! - 玩家的法術（`Class::spell`，四種流派各四招）：每一招都很重、各有各的冷卻，第四招（大招）冷卻最久；
//!   開打時四招都可以放。
//!   - 飛出去的（炎彈、冰稜、電弧、光矢、冰槍）由施法的人的瀏覽器判斷打中哪裡（頭、核心、手、星屑），
//!     打中了送 `Action::Hit`。伺服器檢查這一發有沒有放過（冷卻照 `Spell::cd` 數，過了九成就收）、有沒有過期、打了幾下，傷害照表算。
//!     核心只有露出來的時候（癱瘓、蓄光束）才算弱點。
//!   - 放在地上或掛在身上的（隕火、炎龍捲、焚天、霜壁、永冬、雷印、萬雷、癒光陣、聖盾、聖裁…）伺服器自己算（`Field`）。
//!     四個大招都是照時間演的：焚天的法陣疊完火柱才砸下來、永冬最後兩秒是一把接一把的冰劍、
//!     萬雷收掉的那一刻劈最後一道、聖裁的光槍過一下才貫穿，用戶端照同一份時間畫。
//!   - 元素反應：火、霜、雷打中會在 boss 身上留幾秒的印記，另一種元素打上去就觸發（融解、蒸發、超載、碎冰、超導），
//!     混著打傷害比較高；光打在有印記的 boss 上會替全隊回一點血。
//!   - 補血（光矢、癒光陣、共鳴）補到施法的人自己身上的只有 `SELF_HEAL`，補隊友是原本的量。
//! - 韌性：打滿（`Boss::stagger`）boss 會癱瘓幾秒，核心露出來、受到的傷害變多。
//! - 階段：血量掉到 66%、33% 時放一次全場新星（躲進結界才不會被打），之後換下一階段：招式變多、變快。
//! - 倒下：血歸零就倒下，隊友站在旁邊按住救人鍵幾秒可以拉起來；每個人另外有幾次「魂火」自己爬起來
//!   （單人比較多）。所有人都倒下就輸了。
//! - 電腦隊友完全在伺服器上跑（`Bot`）：自己走位、躲預告區、跳環、救人、放技能，
//!   狀態和真人的一起放在 `tick` 事件裡，用戶端分不出來。
//! - 木樁模式（`Options::dummy`）：拿來試招式的。boss 醒著但不出招、不轉階段，血打完馬上補滿、沒有時間上限，
//!   所以這一局不會自己結束（房主中止才回大廳）。打癱照樣會癱（看得到弱點的倍率）。開打後還可以換流派
//!   （`Action::Class`）、把四招的冷卻歸零（`Action::Reset`），兩個都是最快 `TOOL_EVERY` 一次；同一個人同一種放在場上的東西
//!   只留最新的一個（`place`），換流派時自己放的全部收掉。補血的數字血滿了也照樣跳，看得出一招補多少。

use std::{
    collections::{HashMap, VecDeque},
    f64::consts::{PI, TAU},
    sync::Arc,
    time::Duration,
};

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tokio::time::Instant;

use crate::{
    AppState,
    party::{Ctx, Parties, PartyGame, Rng, To},
};

mod twins;
use twins::{Parry, Twins};

/// 選流派的時間
const SELECT: Duration = Duration::from_secs(25);
/// 選完到開打的倒數（boss 甦醒的過場）
const COUNTDOWN: Duration = Duration::from_secs(6);
/// 時間上限（毫秒）：到了還沒打倒就輸
const LIMIT: f64 = 12.0 * 60_000.0;
const MAX_SEATS: usize = 4;
/// 場地半徑（玩家走得到的範圍，用戶端 `spec.ts` 的 `ARENA`）
const ARENA: f64 = 48.0;
/// boss 身體的半徑：地上的法術圈碰到這個範圍就算打到
const BOSS_R: f64 = 6.0;
/// 核心、頭離地多高（和前端 `spec.ts` 的 `CORE_Y`、`HEAD_Y` 一樣；隊友瞄準用）
const CORE_Y: f64 = 11.4;
const HEAD_Y: f64 = 18.35;
/// boss 的招式打得到多遠（跟著場地的大小走；每一塊危險區自己的大小寫在 `begin`、`steps` 裡，和場地大小無關）：
/// 掌擊的手伸得到離中心多近到多遠、橫掃的半徑、光束和光柱的長度、環震擴到多遠、
/// 流星雨、星屑、蝕的結界、星露離中心多近到多遠
const SLAM_REACH: (f64, f64) = (9.0, 41.0);
const SWEEP_R: f64 = 30.0;
const BEAM_LEN: f64 = 50.0;
const RINGS_MAX: f64 = 53.0;
const METEORS_REACH: (f64, f64) = (8.0, 46.0);
const ADDS_REACH: (f64, f64) = (22.0, 36.0);
const NOVA_REACH: (f64, f64) = (17.0, 30.0);
const DEW_REACH: (f64, f64) = (13.0, 41.0);
/// 蝕的預告多久（簡單難度再照 `Difficulty::pace` 放慢）。要讓最遠的人也來得及躲進結界：人在場地邊緣
/// （離中心 47.4 公尺）、唯一的結界在正對面最遠的地方時，繞過 boss 走進結界大約要走 72.5 公尺；
/// 用戶端每秒跑 7.6 公尺、三次衝刺各多衝 4.8 公尺，8 秒走得到 75 公尺
const NOVA_WARN: f64 = 8000.0;
/// boss 的血量（單人、普通）；多人照 `PARTY_HP` 放大
const BOSS_HP: f64 = 51_000.0;
const PARTY_HP: [f64; MAX_SEATS] = [1.0, 2.1, 3.3, 4.6];
/// 韌性打滿要多少（單人）；多人照 `PARTY_STAGGER` 放大
const STAGGER: f64 = 300.0;
const PARTY_STAGGER: [f64; MAX_SEATS] = [1.0, 1.7, 2.4, 3.0];
/// 癱瘓多久、之後多久不會再累積韌性
const STAGGER_TIME: f64 = 6500.0;
const STAGGER_LOCK: f64 = 6000.0;
/// 衝刺：最多存幾次、多久補一次（用戶端 2.2 秒，寬鬆一點）、無敵多久
const DASHES: f64 = 3.0;
const DASH_RECHARGE: f64 = 2000.0;
const DASH_IFRAME: f64 = 350.0;
/** 放大招的那一下無敵多久：和衝刺一樣躲得掉地上的招式（`iframe_until`），「蝕」照樣躲不掉 */
const ULT_IFRAME: f64 = 1000.0;
/// 救人：離多近、按住多久
const REVIVE_REACH: f64 = 3.2;
const REVIVE_TIME: f64 = 3000.0;
/// 魂火：倒下後多久自己爬起來
const SOUL_TIME: f64 = 5000.0;
/// 跳：重力、起跳和二段跳的速度（用戶端 `spec.ts` 的 `MOVE`，電腦隊友照這個跳）；離地多高震波才掃不到
const GRAVITY: f64 = 27.0;
const JUMP: f64 = 12.4;
const JUMP2: f64 = 11.0;
const RING_CLEAR: f64 = 0.9;
/// 星露（地上的補血）：補多少、場上最多幾顆
const DEW_HEAL: f64 = 30.0;
const DEW_MAX: usize = 3;
/// 一則打中通知最多幾發
const MAX_HITS: usize = 12;
/// 狀態裡的數字最大多少（亂送的直接丟掉）
const MAX_VALUE: f64 = 1.0e6;

/// 角色狀態的數字個數：[時間（毫秒）, x, y, z, vx, vy, vz, 身體的方向, 瞄準的水平角, 瞄準的仰角, 旗標]，
/// 伺服器只看位置和旗標，其他原封不動轉送（用戶端的編碼在 `online.ts`）
pub const STATE_LEN: usize = 11;
const X: usize = 1;
const Y: usize = 2;
const Z: usize = 3;
const FLAGS: usize = 10;
/// 旗標：正在衝刺、按著救人鍵
const F_DASH: u32 = 2;
const F_REVIVE: u32 = 4;

/// 打中的部位
const PART_BODY: u8 = 0;
const PART_HEAD: u8 = 1;
const PART_CORE: u8 = 2;
const PART_HAND_L: u8 = 3;
const PART_HAND_R: u8 = 4;
/// 參商才有的部位：參環上的三顆星（5、6、7）。`PART_CORE` 在參商是商的胸口（同輝時是兩張臉中間那隻眼）
const PART_STAR: u8 = 5;

/// 傷害數字的記號（用戶端照這個換顏色、加字）
const MARK_NORMAL: u8 = 0;
const MARK_CRIT: u8 = 1;
const MARK_WEAK: u8 = 2;
const MARK_DOT: u8 = 3;
const MARK_MELT: u8 = 10;
const MARK_VAPOR: u8 = 11;
const MARK_OVERLOAD: u8 = 12;
const MARK_SHATTER: u8 = 13;
const MARK_CONDUCT: u8 = 14;
const MARK_RESONATE: u8 = 15;
const MARK_DETONATE: u8 = 16;

fn r1(v: f64) -> f64 {
    (v * 10.0).round() / 10.0
}

fn r2(v: f64) -> f64 {
    (v * 100.0).round() / 100.0
}

fn r3(v: f64) -> f64 {
    (v * 1000.0).round() / 1000.0
}

/// 角度收到 -π～π
fn wrap(a: f64) -> f64 {
    let a = (a + PI).rem_euclid(TAU) - PI;
    if a == -PI { PI } else { a }
}

/// 從 (x, z) 看 (px, pz) 的方向：0 是 +z、π/2 是 +x（和 three.js 的 rotation.y 一樣）
fn angle_to(x: f64, z: f64, px: f64, pz: f64) -> f64 {
    (px - x).atan2(pz - z)
}

/// 點到「從 (x, z) 往 yaw 方向、長 len 的線段」的距離
fn seg_dist(px: f64, pz: f64, x: f64, z: f64, yaw: f64, len: f64) -> f64 {
    let (dx, dz) = (yaw.sin(), yaw.cos());
    let t = ((px - x) * dx + (pz - z) * dz).clamp(0.0, len);
    ((px - x - dx * t).powi(2) + (pz - z - dz * t).powi(2)).sqrt()
}

fn finite3(v: &[f64; 3]) -> bool {
    v.iter().all(|n| n.is_finite() && n.abs() < MAX_VALUE)
}

/// 開局站的位置：在 boss 正面排成一小段弧（用戶端 `spec.ts` 的 `spawnOf` 一樣）
fn spawn(seat: usize, n: usize) -> (f64, f64) {
    let a = (seat as f64 - (n as f64 - 1.0) / 2.0) * 0.22;
    (32.0 * a.sin(), 32.0 * a.cos())
}

#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Debug, Default)]
#[serde(rename_all = "lowercase")]
pub enum Difficulty {
    Easy,
    #[default]
    Normal,
    Hard,
}

impl Difficulty {
    /// boss 打人的傷害
    fn damage(self) -> f64 {
        match self {
            Self::Easy => 0.6,
            Self::Normal => 1.0,
            Self::Hard => 1.35,
        }
    }

    fn hp(self) -> f64 {
        match self {
            Self::Easy => 0.8,
            Self::Normal => 1.0,
            Self::Hard => 1.25,
        }
    }

    /// 招式的前搖放慢（大於 1）或加快
    fn pace(self) -> f64 {
        match self {
            Self::Easy => 1.2,
            Self::Normal => 1.0,
            Self::Hard => 0.85,
        }
    }

    /// 兩招之間停多久
    fn gap(self) -> f64 {
        match self {
            Self::Easy => 1.35,
            Self::Normal => 1.0,
            Self::Hard => 0.7,
        }
    }

    /// 每個人有幾次魂火
    fn souls(self, solo: bool) -> u32 {
        match (self, solo) {
            (Self::Easy, true) => 3,
            (Self::Easy, false) | (Self::Normal, true) => 2,
            (Self::Normal, false) | (Self::Hard, true) => 1,
            (Self::Hard, false) => 0,
        }
    }
}

/// 打哪一隻
#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Debug, Default, Hash)]
#[serde(rename_all = "lowercase")]
pub enum Foe {
    /// 渾天巨像
    #[default]
    Colossus,
    /// 參商
    Twins,
}

impl Foe {
    fn name(self) -> &'static str {
        match self {
            Self::Colossus => "渾天巨像",
            Self::Twins => "參商",
        }
    }

    /// 血量（單人、普通）；多人照 `PARTY_HP` 放大
    fn hp(self) -> f64 {
        match self {
            Self::Colossus => BOSS_HP,
            Self::Twins => twins::HP,
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Options {
    pub boss: Foe,
    pub difficulty: Difficulty,
    /// 木樁模式：boss 不出招也打不死，拿來試招式（說明見檔頭）
    pub dummy: bool,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Element {
    Fire = 0,
    Frost = 1,
    Storm = 2,
    Light = 3,
}

/// 流派：炎術士、霜語者、雷行者、聖詠者
#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "lowercase")]
pub enum Class {
    Pyro,
    Cryo,
    Storm,
    Lumen,
}

/// 一招的數值（`frontend/src/games/raid/spec.ts` 的 `CLASSES.*.spells` 要一樣）
struct Spell {
    /// 冷卻（毫秒），和用戶端一樣；伺服器收施法的時候放寬到九成（`LENIENCY`）
    cd: f64,
    /// 打中一下的傷害、累積的韌性；伺服器自己算的招式是 0
    dmg: f64,
    stagger: f64,
    /// 一次施法最多打中幾下
    hits: u32,
    /// 放出去後多久內打中才算
    life: f64,
}

const fn spell(cd: f64, dmg: f64, stagger: f64, hits: u32, life: f64) -> Spell {
    Spell { cd, dmg, stagger, hits, life }
}

/// 冷卻過了幾成伺服器就收這次施法（用戶端自己照十成數；放寬一點，網路忽快忽慢時不會誤判）
const LENIENCY: f64 = 0.9;

impl Class {
    const ALL: [Self; 4] = [Self::Pyro, Self::Cryo, Self::Storm, Self::Lumen];

    fn max_hp(self) -> f64 {
        if self == Self::Cryo { 120.0 } else { 100.0 }
    }

    fn element(self) -> Element {
        match self {
            Self::Pyro => Element::Fire,
            Self::Cryo => Element::Frost,
            Self::Storm => Element::Storm,
            Self::Lumen => Element::Light,
        }
    }

    /// 四招：0 是普通攻擊（每一發都很重，不是連發）、1 和 2 是技能、3 是大招（冷卻最久）
    fn spell(self, slot: usize) -> Spell {
        match (self, slot) {
            // 炎彈：一發很重的火球
            (Self::Pyro, 0) => spell(1000.0, 115.0, 9.0, 1, 2500.0),
            // 隕火：1.1 秒後砸下來，留一片火海
            (Self::Pyro, 1) => spell(9000.0, 0.0, 0.0, 0, 0.0),
            // 炎龍捲：在瞄準的地方捲幾秒，自己接下來幾秒傷害變高
            (Self::Pyro, 2) => spell(12_000.0, 0.0, 0.0, 0, 0.0),
            // 焚天：法陣疊上去、火柱砸下來、火圍著 boss 燒（伺服器照時間算）
            (Self::Pyro, _) => spell(30_000.0, 0.0, 0.0, 0, 0.0),
            // 冰稜
            (Self::Cryo, 0) => spell(900.0, 126.0, 4.5, 1, 2000.0),
            // 冰槍
            (Self::Cryo, 1) => spell(7000.0, 360.0, 34.0, 1, 2500.0),
            // 霜壁結界
            (Self::Cryo, 2) => spell(16_000.0, 0.0, 0.0, 0, 0.0),
            // 永冬
            (Self::Cryo, _) => spell(32_000.0, 0.0, 0.0, 0, 0.0),
            // 電弧：瞬間命中，每兩下一次落雷（爆擊）
            (Self::Storm, 0) => spell(800.0, 88.0, 6.0, 1, 900.0),
            // 雷躍
            (Self::Storm, 1) => spell(6000.0, 0.0, 0.0, 0, 0.0),
            // 雷印
            (Self::Storm, 2) => spell(12_000.0, 0.0, 0.0, 0, 0.0),
            // 萬雷
            (Self::Storm, _) => spell(30_000.0, 0.0, 0.0, 0, 0.0),
            // 光矢：打中替血最少的隊友補血，每兩發一次聖光（爆擊）
            (Self::Lumen, 0) => spell(900.0, 100.0, 6.75, 1, 2500.0),
            // 癒光陣
            (Self::Lumen, 1) => spell(10_000.0, 0.0, 0.0, 0, 0.0),
            // 聖盾
            (Self::Lumen, 2) => spell(14_000.0, 0.0, 0.0, 0, 0.0),
            // 聖裁：一把光槍從天上貫穿 boss（伺服器照時間算），順便把倒下的人拉起來
            (Self::Lumen, _) => spell(40_000.0, 0.0, 0.0, 0, 0.0),
        }
    }
}

/// 隕火：多久後砸下來、半徑、傷害、韌性；火海燒多久、每半秒的傷害
const METEOR_DELAY: f64 = 1100.0;
const METEOR_R: f64 = 7.0;
const METEOR_DMG: f64 = 340.0;
const METEOR_STAGGER: f64 = 22.0;
const FIRE_TIME: f64 = 4000.0;
const FIRE_DMG: f64 = 30.0;
/// 炎龍捲：半徑、捲多久、每半秒的傷害和韌性（和火海不一樣，每一下都算一次火屬性的攻擊，會觸發元素反應）
const TORNADO_R: f64 = 5.5;
const TORNADO_TIME: f64 = 6000.0;
const TORNADO_DMG: f64 = 36.0;
const TORNADO_STAGGER: f64 = 1.0;
/// 熾熱（放炎龍捲之後）：多久、傷害倍率
const HEAT_TIME: f64 = 6000.0;
const HEAT: f64 = 1.25;
/// 焚天：法陣疊多久之後火柱砸下來、那一下的傷害和韌性；之後火圍著 boss 燒多久、每半秒的傷害和韌性；半徑
const INFERNO_DELAY: f64 = 2200.0;
const INFERNO_DMG: f64 = 620.0;
const INFERNO_STAGGER: f64 = 24.0;
const INFERNO_TIME: f64 = 5000.0;
const INFERNO_BURN: f64 = 120.0;
const INFERNO_BURN_STAGGER: f64 = 4.0;
const INFERNO_R: f64 = 13.0;
/// 霜壁結界：半徑、多久、裡面的人受到的傷害剩多少
const DOME_R: f64 = 6.0;
const DOME_TIME: f64 = 6000.0;
const DOME_GUARD: f64 = 0.4;
/// 永冬：多久、每半秒的傷害；boss 的動作慢多少
const BLIZZARD_TIME: f64 = 8000.0;
const BLIZZARD_DMG: f64 = 60.0;
const SLOW: f64 = 1.3;
/// 永冬的最後：這段時間改成一把接一把的冰劍插進 boss，多久一把、一把的傷害；最後一把最大
const SWORDS_TIME: f64 = 2000.0;
const SWORD_EVERY: f64 = 100.0;
const SWORD_DMG: f64 = 40.0;
const SWORD_LAST: f64 = 80.0;
/// 暴風雪、冰劍每一下累積的韌性
const BLIZZARD_STAGGER: f64 = 0.5;
/// 雷躍之後幾下電弧必定爆擊、多久內；電弧每幾下一次落雷；爆擊倍率
const SURGE_HITS: u32 = 2;
const SURGE_TIME: f64 = 5000.0;
const ARC_EVERY: u32 = 2;
const CRIT: f64 = 2.5;
/// 雷印：多久、期間全隊傷害加成、結束時引爆這段時間傷害的幾成（有上限）、韌性
const MARK_TIME: f64 = 6000.0;
const MARK_BONUS: f64 = 1.15;
const MARK_SHARE: f64 = 0.25;
const MARK_CAP: f64 = 900.0;
const MARK_STAGGER: f64 = 15.0;
/// 萬雷：多久、每 0.25 秒一道的傷害和韌性；最後半秒先停一下，收掉的那一刻劈最大的一道
const TEMPEST_TIME: f64 = 3000.0;
const TEMPEST_DMG: f64 = 130.0;
const TEMPEST_STAGGER: f64 = 4.0;
const TEMPEST_HUSH: f64 = 500.0;
const TEMPEST_LAST: f64 = 350.0;
const TEMPEST_LAST_STAGGER: f64 = 15.0;
/// 光矢打中補多少；癒光陣：半徑、多久、每半秒補多少
const ARROW_HEAL: f64 = 8.0;
const HEAL_R: f64 = 7.0;
const HEAL_TIME: f64 = 7000.0;
const HEAL_TICK: f64 = 8.0;
/// 補到自己身上的只有幾成（光矢、癒光陣、共鳴都算）：不然一個人打的時候血永遠是滿的
const SELF_HEAL: f64 = 0.25;
/// 聖盾：多遠以內的隊友、擋多少、多久
const SHIELD_REACH: f64 = 14.0;
const SHIELD: f64 = 60.0;
const SHIELD_TIME: f64 = 7000.0;
/// 聖裁：光槍多久後貫穿 boss、傷害、韌性；倒下的人拉起來剩幾成血
const VERDICT_DELAY: f64 = 1200.0;
const VERDICT_DMG: f64 = 1800.0;
const VERDICT_STAGGER: f64 = 40.0;
const VERDICT_REVIVE: f64 = 0.5;
/// 光矢每幾發一次聖光
const HOLY_EVERY: u32 = 2;
/// 木樁模式的「冷卻歸零」「換流派」最快多久一次（毫秒）：不然連按就等於沒有冷卻、整個房間都是招式
const TOOL_EVERY: f64 = 300.0;
/// 元素印記留多久；兩次反應最少隔多久
const AURA_TIME: f64 = 4500.0;
const REACT_EVERY: f64 = 1200.0;
/// 灼燒：每半秒的傷害
const BURN_DMG: f64 = 6.0;
/// 超導：boss 受到的傷害變多、多久
const VULN: f64 = 1.15;
const VULN_TIME: f64 = 5000.0;

#[derive(Deserialize, Debug)]
#[serde(tag = "type", rename_all = "lowercase")]
pub enum Action {
    /// 自己角色現在的狀態，格式見 `STATE_LEN`
    State {
        #[serde(default)]
        d: Option<[f64; STATE_LEN]>,
    },
    /// 施法：`slot` 是第幾招、`id` 是施法的人自己編的號碼（打中時用來對）、`o` 是法杖的位置、`dir` 是方向、
    /// `p` 是瞄準的那一點（放在地上的法術用：隕火、炎龍捲）
    Cast {
        slot: usize,
        id: u32,
        o: [f64; 3],
        dir: [f64; 3],
        #[serde(default)]
        p: Option<[f64; 3]>,
    },
    /// 打中了（同一段時間的合成一則）
    Hit { hits: Vec<HitReport> },
    /// 對時：伺服器只回給送的人 `{type:"pong", t, clock}`
    Ping { t: f64 },
    /// 選流派（開打前；木樁模式開打後也可以換）
    Class { class: Class },
    /// 選好了
    Ready,
    /// 木樁模式：自己四招的冷卻歸零
    Reset,
}

#[derive(Deserialize, Debug)]
pub struct HitReport {
    /// 哪一次施法
    id: u32,
    /// 打中 boss 的哪裡（`PART_*`）
    #[serde(default)]
    part: u8,
    /// 打中的是星屑（它的 id）
    #[serde(default)]
    add: Option<u32>,
}

/// 放出去、還沒打完的一次施法
struct CastRec {
    id: u32,
    slot: usize,
    at: f64,
    hits: u32,
}

/// 電腦隊友（說明見檔頭）
struct Bot {
    x: f64,
    z: f64,
    y: f64,
    vx: f64,
    vy: f64,
    vz: f64,
    yaw: f64,
    /// 繞著 boss 走的方向（1 或 -1）、下次換方向的時間
    orbit: f64,
    turn_at: f64,
    /// 發現腳下危險的時間（過一下才反應，不然像作弊）
    noticed: Option<f64>,
    /// 下一次普通攻擊、下一次考慮放技能的時間
    next_primary: f64,
    next_skill: f64,
    /// 大招冷卻好的時間（等太久就直接放）
    ult_since: Option<f64>,
    dash_until: f64,
    reviving: bool,
    /// 決定過要不要迎上去的那一塊（參商的破勢）：(哪一塊, 敢不敢)
    dare: Option<(u32, bool)>,
    /// 已經決定過要不要跳的環
    rings: Vec<u32>,
    /// 這次離地後還能不能二段跳
    air_jump: bool,
    /// 這一下瞄的是哪個部位
    aim: u8,
    /// 走位、瞄準有多準（0～1）
    skill: f64,
    next_cast: u32,
}

struct Hero {
    class: Class,
    hp: f64,
    max_hp: f64,
    shield: f64,
    shield_until: f64,
    down: bool,
    /// 還剩幾次魂火；倒下後幾時自己爬起來
    souls: u32,
    rise_at: Option<f64>,
    /// 被隊友救的進度（0～1）
    revive: f64,
    invuln_until: f64,
    iframe_until: f64,
    dashes: f64,
    dash_flag: bool,
    /// 上一次衝刺是什麼時候開始的、從哪裡、往哪個方向；最後一次在空中是什麼時候（參商的判定要看）
    dash_at: f64,
    dash_from: (f64, f64),
    dash_dir: (f64, f64),
    air_at: f64,
    state: [f64; STATE_LEN],
    fresh: bool,
    /// 四招各自上次是什麼時候放的（比賽時間；還沒放過是負無限大，所以一開始都可以放）
    cast_at: [f64; 4],
    casts: VecDeque<CastRec>,
    heat_until: f64,
    surge: u32,
    surge_until: f64,
    arcs: u32,
    /// 最近打了多少（boss 照這個挑人）
    threat: f64,
    damage: f64,
    healing: f64,
    taken: f64,
    downs: u32,
    revives: u32,
    reactions: u32,
    /// 木樁模式：上次把冷卻歸零或換流派是什麼時候
    tool_at: f64,
    bot: Option<Bot>,
}

impl Hero {
    fn new(class: Class, souls: u32, at: (f64, f64)) -> Self {
        let mut state = [0.0; STATE_LEN];
        state[X] = at.0;
        state[Z] = at.1;
        state[7] = PI;
        state[8] = PI;
        Self {
            class,
            hp: class.max_hp(),
            max_hp: class.max_hp(),
            shield: 0.0,
            shield_until: 0.0,
            down: false,
            souls,
            rise_at: None,
            revive: 0.0,
            invuln_until: 0.0,
            iframe_until: 0.0,
            dashes: DASHES,
            dash_flag: false,
            dash_at: f64::NEG_INFINITY,
            dash_from: at,
            dash_dir: (0.0, 0.0),
            air_at: f64::NEG_INFINITY,
            state,
            fresh: true,
            cast_at: [f64::NEG_INFINITY; 4],
            casts: VecDeque::new(),
            heat_until: 0.0,
            surge: 0,
            surge_until: 0.0,
            arcs: 0,
            threat: 0.0,
            damage: 0.0,
            healing: 0.0,
            taken: 0.0,
            downs: 0,
            revives: 0,
            reactions: 0,
            tool_at: f64::NEG_INFINITY,
            bot: None,
        }
    }

    fn pos(&self) -> (f64, f64) {
        (self.state[X], self.state[Z])
    }

    fn set_class(&mut self, class: Class) {
        self.class = class;
        self.max_hp = class.max_hp();
        self.hp = self.max_hp;
    }

    /// 木樁模式開打後換流派：血、冷卻重來，還在飛的招式（照舊流派的表算的）、身上的加成和護盾都清掉
    fn swap_class(&mut self, class: Class) {
        self.set_class(class);
        self.cast_at = [f64::NEG_INFINITY; 4];
        self.casts.clear();
        (self.heat_until, self.surge, self.surge_until, self.arcs) = (0.0, 0, 0.0, 0);
        (self.shield, self.shield_until) = (0.0, 0.0);
    }

    /// 這一招伺服器收不收：冷卻過了九成就收
    fn castable(&self, slot: usize, clock: f64) -> bool {
        clock - self.cast_at[slot] >= self.class.spell(slot).cd * LENIENCY
    }

    /// 這一招照用戶端的冷卻還要等幾毫秒（0 就是好了）
    fn cooling(&self, slot: usize, clock: f64) -> f64 {
        let cd = self.class.spell(slot).cd;
        (self.cast_at[slot] + cd - clock).clamp(0.0, cd)
    }

    /// 大招準備好幾成：用戶端的冷卻過了百分之幾（0～100 的整數，無條件捨去），100 就是用戶端也可以放了
    /// （伺服器從九成就收，見 `LENIENCY`）
    fn ult(&self, clock: f64) -> f64 {
        let cd = self.class.spell(3).cd;
        (100.0 * (1.0 - self.cooling(3, clock) / cd)).floor()
    }
}

/// boss 的招式
#[derive(Serialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    /// 掌擊：一隻手砸在一個人的位置，震波往外擴（要跳）
    Slam,
    /// 橫掃：正面一大片扇形（後期接著掃背面）
    Sweep,
    /// 星矢：每個人腳下連續幾發
    Bolts,
    /// 天光：核心蓄力（露出弱點）後一道光束掃過去
    Beam,
    /// 環震：雙手砸地，幾圈震波從中心往外擴（要跳）
    Rings,
    /// 流星雨：場上到處落下
    Meteors,
    /// 星環：幾道光柱繞著 boss 轉
    Spokes,
    /// 召喚星屑：時間到沒打掉會爆炸、替 boss 補血
    Adds,
    /// 蝕：轉階段的全場新星，要躲進結界
    Nova,
    // ── 參商（說明在 `raid/twins.rs`） ──
    /// 流火：一排一排的火雨掃過去
    Rain,
    /// 曳光：一道光追著一個人拖，拖過的地方會燒
    Drag,
    /// 墜星：頭下腳上砸下來，再一圈往外推的火
    Fall,
    /// 此起彼落：商倒下、參起來
    Swap,
    /// 交掌：左右各一掌，再兩掌一起
    Palms,
    /// 星脈：地上裂開六道，長出水晶
    Ridges,
    /// 伐：劍貼著地橫掃，再直劈下來
    Blade,
    /// 三星在天：三道會走的光柱
    Stars,
    /// 日尋干戈：兩尊撲向同一個人
    Clash,
    /// 今夕何夕：四盞燈只有一盞亮的
    Night,
    /// 同輝：最後那一段，時間到之前打完
    Dawn,
}

#[derive(Clone, Debug)]
enum Shape {
    Circle {
        x: f64,
        z: f64,
        r: f64,
    },
    Sector {
        x: f64,
        z: f64,
        yaw: f64,
        half: f64,
        r0: f64,
        r1: f64,
    },
    /// `t1` 起從中心往外擴，每秒 `v` 公尺，寬 `w`，擴到 `max`
    Ring {
        x: f64,
        z: f64,
        v: f64,
        w: f64,
        max: f64,
    },
    /// `t1`～`t2` 從 `yaw0` 掃到 `yaw1`
    Beam {
        x: f64,
        z: f64,
        yaw0: f64,
        yaw1: f64,
        len: f64,
        w: f64,
    },
    /// `t1`～`t2` 有 `n` 道光柱從 `yaw0` 開始每秒轉 `av` 弧度
    Spokes {
        x: f64,
        z: f64,
        n: u32,
        yaw0: f64,
        av: f64,
        len: f64,
        w: f64,
    },
    /// `t1` 時不在任何一個結界 [x, z, r] 裡的人都被打
    Nova {
        safe: Vec<[f64; 3]>,
    },
    /// 長條：從 (x, z) 往 `yaw` 伸 `len` 公尺、寬 `w`，`t1` 打一次。`wall` 是打完留下水晶當牆，到 `t2` 才碎
    Strip {
        x: f64,
        z: f64,
        yaw: f64,
        len: f64,
        w: f64,
        wall: bool,
    },
    /// 貼著地的劍：`t1`～`t2` 從 `yaw0` 掃到 `yaw1`，離中心 `r0`～`r1` 的人每個最多被掃一次，跳起來就過得去
    Blade {
        yaw0: f64,
        yaw1: f64,
        r0: f64,
        r1: f64,
    },
    /// 追著 `seat` 跑的光點：`t1`～`t2` 每秒最多走 `v` 公尺（位置每個 tick 送）
    Spot {
        x: f64,
        z: f64,
        r: f64,
        v: f64,
        seat: usize,
    },
    /// 燒著的地：`t1`～`t2` 站在裡面一直受傷
    Pool {
        x: f64,
        z: f64,
        r: f64,
    },
    /// 會走的光柱：`t1` 落下來，`go` 毫秒後照 (vx, vz) 走到 `t2`。`star` 是哪一顆星照下來的
    Pillar {
        x: f64,
        z: f64,
        r: f64,
        vx: f64,
        vz: f64,
        go: f64,
        star: u8,
    },
    /// 一盞燈：`t1` 時不在燈下的人都被打；燈下的人越齊，擋掉的越多。`dark` 是另外三盞沒亮的
    Lamp {
        x: f64,
        z: f64,
        r: f64,
        dark: Vec<[f64; 2]>,
    },
}

struct Zone {
    id: u32,
    /// 哪一招放的
    atk: u32,
    shape: Shape,
    /// 出現、打下去、結束的時間（瞬間的招式 `t2` 等於 `t1`）
    t0: f64,
    t1: f64,
    t2: f64,
    dmg: f64,
    /// 瞬間的招式打過了沒；環打過的座位（位元）
    done: bool,
    hit: u32,
    /// 持續型的招式：每個座位下一次可以再被打的時間
    next: [f64; MAX_SEATS],
    /// 環上一個 tick 的半徑、劍上一個 tick 掃到哪裡（0～1）
    last_r: f64,
    /// 金環縮到底的那一刻迎上去衝刺有好處（破勢、讓祂們撞在一起）
    parry: Option<Parry>,
}

/// 長條裡的位置：(離起點多遠, 離中線多遠；右邊是正的)
fn along(px: f64, pz: f64, x: f64, z: f64, yaw: f64) -> (f64, f64) {
    let (dx, dz) = (px - x, pz - z);
    (dx * yaw.sin() + dz * yaw.cos(), dx * yaw.cos() - dz * yaw.sin())
}

impl Zone {
    fn json(&self) -> Value {
        let mut v = json!({ "id": self.id, "a": self.atk, "t0": self.t0.round(), "t1": self.t1.round(), "t2": self.t2.round() });
        let o = v.as_object_mut().unwrap();
        if let Some(p) = self.parry {
            // 1 是往掌心衝、2 是被鎖定的人閃開
            o.insert("p".to_owned(), json!(if p == Parry::Palm { 1 } else { 2 }));
        }
        let mut put = |k: &str, value: Value| {
            o.insert(k.to_owned(), value);
        };
        match &self.shape {
            Shape::Circle { x, z, r } => {
                put("k", json!("circle"));
                put("x", json!(r2(*x)));
                put("z", json!(r2(*z)));
                put("r", json!(*r));
            }
            Shape::Sector { x, z, yaw, half, r0, r1 } => {
                put("k", json!("sector"));
                put("x", json!(r2(*x)));
                put("z", json!(r2(*z)));
                put("yaw", json!(r3(*yaw)));
                put("half", json!(r3(*half)));
                put("r0", json!(*r0));
                put("r1", json!(*r1));
            }
            Shape::Ring { x, z, v, w, max } => {
                put("k", json!("ring"));
                put("x", json!(r2(*x)));
                put("z", json!(r2(*z)));
                put("v", json!(*v));
                put("w", json!(*w));
                put("max", json!(*max));
            }
            Shape::Beam { x, z, yaw0, yaw1, len, w } => {
                put("k", json!("beam"));
                put("x", json!(r2(*x)));
                put("z", json!(r2(*z)));
                put("yaw0", json!(r3(*yaw0)));
                put("yaw1", json!(r3(*yaw1)));
                put("len", json!(*len));
                put("w", json!(*w));
            }
            Shape::Spokes { x, z, n, yaw0, av, len, w } => {
                put("k", json!("spokes"));
                put("x", json!(r2(*x)));
                put("z", json!(r2(*z)));
                put("n", json!(*n));
                put("yaw0", json!(r3(*yaw0)));
                put("av", json!(r3(*av)));
                put("len", json!(*len));
                put("w", json!(*w));
            }
            Shape::Nova { safe } => {
                put("k", json!("nova"));
                put("safe", json!(safe.iter().map(|s| [r2(s[0]), r2(s[1]), s[2]]).collect::<Vec<_>>()));
            }
            Shape::Strip { x, z, yaw, len, w, wall } => {
                put("k", json!("strip"));
                put("x", json!(r2(*x)));
                put("z", json!(r2(*z)));
                put("yaw", json!(r3(*yaw)));
                put("len", json!(*len));
                put("w", json!(*w));
                put("wall", json!(*wall));
            }
            Shape::Blade { yaw0, yaw1, r0, r1 } => {
                put("k", json!("blade"));
                put("yaw0", json!(r3(*yaw0)));
                put("yaw1", json!(r3(*yaw1)));
                put("r0", json!(*r0));
                put("r1", json!(*r1));
            }
            Shape::Spot { x, z, r, v, seat } => {
                put("k", json!("spot"));
                put("x", json!(r2(*x)));
                put("z", json!(r2(*z)));
                put("r", json!(*r));
                put("v", json!(*v));
                put("seat", json!(*seat));
            }
            Shape::Pool { x, z, r } => {
                put("k", json!("pool"));
                put("x", json!(r2(*x)));
                put("z", json!(r2(*z)));
                put("r", json!(*r));
            }
            Shape::Pillar { x, z, r, vx, vz, go, star } => {
                put("k", json!("pillar"));
                put("x", json!(r2(*x)));
                put("z", json!(r2(*z)));
                put("r", json!(*r));
                put("vx", json!(r3(*vx)));
                put("vz", json!(r3(*vz)));
                put("go", json!(*go));
                put("star", json!(*star));
            }
            Shape::Lamp { x, z, r, dark } => {
                put("k", json!("lamp"));
                put("x", json!(r2(*x)));
                put("z", json!(r2(*z)));
                put("r", json!(*r));
                put("dark", json!(dark.iter().map(|d| d.map(r2)).collect::<Vec<_>>()));
            }
        }
        v
    }

    /// 瞬間的招式：(px, pz) 在不在範圍裡（縮一點點，貼著邊的不算）
    fn covers(&self, px: f64, pz: f64) -> bool {
        const GRACE: f64 = 0.35;
        match &self.shape {
            Shape::Circle { x, z, r } => (px - x).hypot(pz - z) <= r - GRACE,
            Shape::Sector { x, z, yaw, half, r0, r1 } => {
                let d = (px - x).hypot(pz - z);
                d >= r0 + GRACE && d <= r1 - GRACE && wrap(angle_to(*x, *z, px, pz) - yaw).abs() <= half - 0.03
            }
            Shape::Nova { safe } => !safe.iter().any(|s| (px - s[0]).hypot(pz - s[1]) <= s[2] + GRACE),
            Shape::Strip { x, z, yaw, len, w, .. } => {
                let (far, off) = along(px, pz, *x, *z, *yaw);
                far >= 0.0 && far <= len - GRACE && off.abs() <= w / 2.0 - GRACE
            }
            Shape::Lamp { x, z, r, .. } => (px - x).hypot(pz - z) > r + GRACE,
            _ => false,
        }
    }

    /// 會走的光柱在 `clock` 時在哪裡
    fn pillar_at(&self, clock: f64) -> Option<(f64, f64)> {
        let Shape::Pillar { x, z, vx, vz, go, .. } = &self.shape else { return None };
        let s = (clock.min(self.t2) - self.t1 - go).max(0.0) / 1000.0;
        Some((x + vx * s, z + vz * s))
    }

    /// 現在是一道牆嗎（星脈長出來的水晶）：(x, z, yaw, len)
    fn wall(&self, clock: f64) -> Option<(f64, f64, f64, f64)> {
        match &self.shape {
            Shape::Strip { x, z, yaw, len, wall: true, .. } if clock >= self.t1 && clock < self.t2 => {
                Some((*x, *z, *yaw, *len))
            }
            _ => None,
        }
    }

    /// 電腦隊友看：站在 (x, z) 接下來會不會被這一塊打到（瞬間的招式看打下去的那一刻，
    /// 光束、光柱看接下來一小段時間掃過的範圍；要跳過去的環和劍不算）
    fn threatens(&self, x: f64, z: f64, clock: f64) -> bool {
        match &self.shape {
            Shape::Circle { x: cx, z: cz, r } => {
                !self.done && self.t1 - clock < 1500.0 && (x - cx).hypot(z - cz) <= r + 0.9
            }
            Shape::Sector { x: cx, z: cz, yaw, half, r0, r1 } => {
                let d = (x - cx).hypot(z - cz);
                !self.done
                    && self.t1 - clock < 1800.0
                    && d >= r0 - 1.0
                    && d <= r1 + 1.0
                    && wrap(angle_to(*cx, *cz, x, z) - yaw).abs() <= half + 0.12
            }
            Shape::Nova { safe } => !self.done && !safe.iter().any(|s| (x - s[0]).hypot(z - s[1]) <= s[2] - 1.2),
            Shape::Lamp { x: cx, z: cz, r, .. } => !self.done && (x - cx).hypot(z - cz) > r - 1.2,
            Shape::Beam { x: cx, z: cz, len, w, .. } | Shape::Spokes { x: cx, z: cz, len, w, .. } => {
                // 現在到 0.7 秒後掃過的地方
                clock >= self.t1 - 700.0
                    && clock <= self.t2
                    && (0..=4).any(|k| {
                        let t = (clock + 175.0 * f64::from(k)).max(self.t1);
                        self.rays(t).iter().any(|&yaw| seg_dist(x, z, *cx, *cz, yaw, *len) <= w + 1.4)
                    })
            }
            Shape::Strip { x: cx, z: cz, yaw, len, w, .. } => {
                let (far, off) = along(x, z, *cx, *cz, *yaw);
                !self.done && self.t1 - clock < 1500.0 && far >= -1.0 && far <= len + 1.0 && off.abs() <= w / 2.0 + 0.8
            }
            Shape::Spot { x: cx, z: cz, r, .. } => clock < self.t2 && (x - cx).hypot(z - cz) <= r + 1.6,
            Shape::Pool { x: cx, z: cz, r } => clock < self.t2 && (x - cx).hypot(z - cz) <= r + 0.5,
            Shape::Pillar { r, .. } => {
                // 落下來之前看落點，之後看接下來一秒多走過的路
                clock < self.t2
                    && self.t1 - clock < 1500.0
                    && (0..=4).any(|k| {
                        self.pillar_at(clock + 300.0 * f64::from(k))
                            .is_some_and(|(px, pz)| (x - px).hypot(z - pz) <= r + 1.0)
                    })
            }
            Shape::Ring { .. } | Shape::Blade { .. } => false,
        }
    }

    /// 光束、光柱在 `clock` 時的角度（還沒開始、已經結束是空的）
    fn rays(&self, clock: f64) -> Vec<f64> {
        if clock < self.t1 || clock > self.t2 {
            return Vec::new();
        }
        match &self.shape {
            Shape::Beam { yaw0, yaw1, .. } => {
                let k = ((clock - self.t1) / (self.t2 - self.t1).max(1.0)).clamp(0.0, 1.0);
                vec![yaw0 + (yaw1 - yaw0) * k]
            }
            Shape::Spokes { n, yaw0, av, .. } => {
                let base = yaw0 + av * (clock - self.t1) / 1000.0;
                (0..*n).map(|i| base + TAU * f64::from(i) / f64::from(*n)).collect()
            }
            _ => Vec::new(),
        }
    }
}

/// boss 正在出的一招
struct Attack {
    id: u32,
    kind: Kind,
    t0: f64,
    t1: f64,
    /// 這一招放慢（大於 1）或加快了多少：用戶端照這個播動畫
    w: f64,
    target: Option<usize>,
    yaw: f64,
    /// 這招對著的那一點（掌擊砸的位置）
    x: f64,
    z: f64,
    /// 用哪一隻手：0 左、1 右
    hand: u8,
    /// 招式裡排好的下一步（星矢的第幾發、流星的第幾顆…）
    step: u32,
    /// 核心露出來的時間
    expose: Option<(f64, f64)>,
    /// 日尋干戈有沒有讓祂們撞在一起（還沒見分曉是 None）
    ok: Option<bool>,
    /// 參商用：流火從哪一側開始掃、總共幾排；日尋干戈撲幾次
    from: f64,
    n: u32,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Mode {
    /// 開場甦醒
    Intro,
    Idle,
    Attack,
    Stagger,
    Dead,
}

struct Mark {
    until: f64,
    by: usize,
    acc: f64,
}

struct Boss {
    hp: f64,
    max_hp: f64,
    yaw: f64,
    phase: u8,
    mode: Mode,
    /// 發呆、癱瘓到什麼時候
    until: f64,
    atk: Option<Attack>,
    stagger: f64,
    stagger_max: f64,
    stagger_lock: f64,
    exposed: bool,
    immune_until: f64,
    target: Option<usize>,
    last: Option<Kind>,
    /// 該轉階段了（血量過了門檻，等這一招出完）
    shift: bool,
    adds_at: f64,
    hand: u8,
    burn_until: f64,
    burn_by: usize,
    burn_next: f64,
    chill_until: f64,
    shock_until: f64,
    vuln_until: f64,
    slow_until: f64,
    react_at: f64,
    resonate_at: f64,
    mark: Option<Mark>,
}

/// 星屑：boss 召喚的水晶
struct Add {
    id: u32,
    x: f64,
    z: f64,
    hp: f64,
    max_hp: f64,
    t0: f64,
    boom: f64,
}

#[derive(Serialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "lowercase")]
enum FieldKind {
    /// 隕火還在天上
    Meteor,
    Fire,
    /// 炎龍捲
    Tornado,
    /// 焚天：法陣還在疊（`INFERNO_DELAY`），之後火柱砸下來、圍著 boss 燒
    Inferno,
    Dome,
    Blizzard,
    Tempest,
    Heal,
    /// 聖裁的光槍出手了、還沒貫穿 boss
    Verdict,
    Dew,
}

/// 玩家放在場上的東西（和地上的星露）
struct Field {
    id: u32,
    kind: FieldKind,
    seat: usize,
    x: f64,
    z: f64,
    r: f64,
    t0: f64,
    t1: f64,
    next: f64,
}

/// 電腦隊友還在飛的一發
struct BotHit {
    at: f64,
    seat: usize,
    id: u32,
    part: u8,
    add: Option<u32>,
}

/// 打在 boss 身上的一下
struct Blow {
    seat: usize,
    amount: f64,
    stagger: f64,
    element: Element,
    part: u8,
    /// 持續傷害：不觸發反應、不留印記以外的效果，數字畫小一點
    dot: bool,
    crit: bool,
}

pub struct Raid {
    /// 這個房間的第幾局
    game: u32,
    options: Options,
    heroes: Vec<Hero>,
    pids: Vec<u32>,
    select_until: Option<Instant>,
    ready: Vec<bool>,
    go: Instant,
    /// 結算時的比賽時間（毫秒）；None 表示還在打
    ended: Option<f64>,
    won: bool,
    boss: Boss,
    /// 打參商才有：祂們自己的狀態
    twins: Option<Twins>,
    zones: Vec<Zone>,
    adds: Vec<Add>,
    fields: Vec<Field>,
    next_id: u32,
    next_dew: f64,
    bot_hits: Vec<BotHit>,
    /// 這個房間累計打倒幾次（pid → 次）、最快的一次（毫秒）
    clears: HashMap<u32, u32>,
    best: HashMap<Foe, f64>,
    /// 這一局打癱 boss 幾次
    staggers: u32,
    last_tick: f64,
    /// 上次放進 `tick` 事件的每個人的 [血, 護盾, 大招準備好幾成]：有變才再送
    hp_sent: Vec<[f64; 3]>,
    /// 這個 tick 打在 boss、星屑上的傷害：[座位, 目標（0 是 boss，其他是星屑的 id）, 傷害, 元素, 記號, 部位]
    dealt: Vec<[f64; 6]>,
    /// 這個 tick 玩家受到的傷害 [座位, 傷害]、補的血 [座位, 血量]
    hurts: Vec<[f64; 2]>,
    heals: Vec<[f64; 2]>,
}

impl Raid {
    fn clock(&self, now: Instant) -> f64 {
        if now >= self.go {
            now.duration_since(self.go).as_secs_f64() * 1000.0
        } else {
            -(self.go.duration_since(now).as_secs_f64() * 1000.0)
        }
    }

    fn running(&self, now: Instant) -> bool {
        self.ended.is_none() && self.select_until.is_none() && now >= self.go
    }

    fn id(&mut self) -> u32 {
        self.next_id += 1;
        self.next_id
    }

    fn difficulty(&self) -> Difficulty {
        self.options.difficulty
    }

    /// boss 現在打不打得到（開場、轉階段、倒下時不行）
    fn vulnerable(&self, clock: f64) -> bool {
        self.ended.is_none() && clock >= 0.0 && clock >= self.boss.immune_until && self.boss.mode != Mode::Dead
    }

    fn staggered(&self) -> bool {
        self.boss.mode == Mode::Stagger
    }

    /// 記下一個人的狀態；亂送的數字、倒下時的直接丟掉。順便數衝刺
    fn store(&mut self, seat: usize, d: [f64; STATE_LEN], clock: f64) {
        if d.iter().any(|v| !v.is_finite() || v.abs() > MAX_VALUE) {
            return;
        }
        let h = &mut self.heroes[seat];
        if h.down {
            return;
        }
        let dashing = d[FLAGS] as u32 & F_DASH != 0;
        if dashing && !h.dash_flag && h.dashes >= 1.0 {
            h.dashes -= 1.0;
            h.iframe_until = h.iframe_until.max(clock + DASH_IFRAME);
            let v = d[4].hypot(d[6]).max(0.001);
            (h.dash_at, h.dash_from, h.dash_dir) = (clock, h.pos(), (d[4] / v, d[6] / v));
        }
        if d[Y] >= RING_CLEAR {
            h.air_at = clock;
        }
        h.dash_flag = dashing;
        h.state = d;
        h.fresh = true;
    }

    fn check_select(&mut self, ctx: &mut Ctx) {
        let Some(until) = self.select_until else { return };
        let all_ready = (0..self.ready.len()).all(|s| self.ready[s] || !ctx.seats[s].online);
        if !all_ready && ctx.now < until {
            return;
        }
        self.select_until = None;
        self.go = ctx.now + COUNTDOWN;
        self.pick_bot_classes(ctx.rng);
        ctx.system(
            To::All,
            match (self.options.boss, self.options.dummy) {
                (Foe::Colossus, true) => {
                    "木樁模式：渾天巨像不會出招也打不死，放心試招式。選單裡可以換流派、把冷卻歸零。"
                }
                (Foe::Twins, true) => "木樁模式：參商不會出招也打不死，放心試招式。選單裡可以換流派、把冷卻歸零。",
                (Foe::Colossus, false) => {
                    "渾天巨像甦醒了！躲開地上的預告、打滿韌性讓它癱瘓，倒下的隊友靠近按住救人鍵拉起來。"
                }
                (Foe::Twins, false) => {
                    "參商相見！一尊在天上出招、一尊倒在井邊，打哪一尊都算；參環上的三顆星、商的胸口是弱點。"
                }
            },
        );
        ctx.changed();
    }

    /// 電腦挑真人沒選的流派（先補會補血的）
    fn pick_bot_classes(&mut self, rng: &mut Rng) {
        let mut taken: Vec<Class> = self.heroes.iter().filter(|h| h.bot.is_none()).map(|h| h.class).collect();
        for h in self.heroes.iter_mut().filter(|h| h.bot.is_some()) {
            let order = [Class::Lumen, Class::Pyro, Class::Cryo, Class::Storm];
            let class = order
                .into_iter()
                .find(|c| !taken.contains(c))
                .unwrap_or_else(|| Class::ALL[rng.below(Class::ALL.len())]);
            taken.push(class);
            h.set_class(class);
        }
    }

    fn end(&mut self, won: bool, clock: f64, ctx: &mut Ctx) {
        self.ended = Some(clock.max(0.0));
        self.won = won;
        self.zones.clear();
        if won {
            self.boss.mode = Mode::Dead;
            self.boss.hp = 0.0;
            self.boss.atk = None;
            for pid in &self.pids {
                *self.clears.entry(*pid).or_default() += 1;
            }
            let last = self.best.get(&self.options.boss).copied();
            let record = last.is_none_or(|b| clock < b);
            if record {
                self.best.insert(self.options.boss, clock);
            }
            let secs = (clock / 1000.0).round() as u64;
            ctx.announce(
                To::All,
                format!(
                    "討伐成功！用了 {} 分 {:02} 秒{}",
                    secs / 60,
                    secs % 60,
                    if record && last.is_some() { "，刷新這個房間的紀錄！" } else { "" }
                ),
                "accent",
            );
        } else {
            let left = (self.boss.hp / self.boss.max_hp * 100.0).ceil();
            let name = self.options.boss.name();
            ctx.announce(To::All, format!("討伐失敗…{name}還剩 {left:.0}% 的血量"), "danger");
        }
        ctx.changed();
    }

    // ───────────────────────── 打 boss ─────────────────────────

    /// 打在 boss 身上：算倍率、元素反應、韌性，回傳實際的傷害
    fn strike(&mut self, blow: Blow, clock: f64, ctx: &mut Ctx) -> f64 {
        if !self.vulnerable(clock) {
            return 0.0;
        }
        let Blow { seat, amount, element, dot, crit, .. } = blow;
        let mut part = blow.part;
        let mut stagger = blow.stagger;
        let mut mult = 1.0;
        let mut flat = 0.0;
        let mut mark = if dot { MARK_DOT } else { MARK_NORMAL };
        // 參商：打中的是第幾顆還亮著的星
        let mut star = None;
        if let Some(tw) = &self.twins {
            let (chest, gem) = self.weak(clock);
            let open = match part {
                PART_CORE => chest,
                PART_STAR.. if tw.stars[usize::from(part - PART_STAR).min(2)] > 0.0 => {
                    star = (gem > 1.0).then(|| usize::from(part - PART_STAR).min(2));
                    gem
                }
                _ => 1.0,
            };
            if open > 1.0 {
                mult *= open;
                mark = MARK_WEAK;
            } else if part == PART_CORE || part >= PART_STAR {
                part = PART_BODY;
            }
        } else if part == PART_CORE {
            if self.boss.exposed {
                mult *= 2.0;
                mark = MARK_WEAK;
            } else {
                part = PART_BODY;
            }
        }
        match part {
            PART_HEAD => mult *= 1.3,
            PART_HAND_L | PART_HAND_R => stagger *= 1.6,
            _ => {}
        }
        if crit {
            mult *= CRIT;
            mark = MARK_CRIT;
        }
        if self.staggered() {
            mult *= 1.5;
        }
        if clock < self.boss.vuln_until {
            mult *= VULN;
        }
        if self.boss.mark.is_some() {
            mult *= MARK_BONUS;
        }
        if clock < self.heroes[seat].heat_until {
            mult *= HEAT;
        }
        // 元素反應
        let b = &mut self.boss;
        if !dot && clock >= b.react_at {
            let (burn, chill, shock) = (clock < b.burn_until, clock < b.chill_until, clock < b.shock_until);
            let reaction = match element {
                Element::Fire if chill => {
                    mult *= 1.5;
                    b.chill_until = 0.0;
                    Some(MARK_MELT)
                }
                Element::Fire if shock => {
                    flat += 90.0;
                    stagger += 10.0;
                    b.shock_until = 0.0;
                    Some(MARK_OVERLOAD)
                }
                Element::Frost if burn => {
                    mult *= 1.4;
                    b.burn_until = 0.0;
                    Some(MARK_VAPOR)
                }
                Element::Frost if shock => {
                    b.vuln_until = clock + VULN_TIME;
                    b.shock_until = 0.0;
                    Some(MARK_CONDUCT)
                }
                Element::Storm if burn => {
                    flat += 90.0;
                    stagger += 10.0;
                    b.burn_until = 0.0;
                    Some(MARK_OVERLOAD)
                }
                Element::Storm if chill => {
                    flat += 50.0;
                    stagger += 18.0;
                    b.chill_until = 0.0;
                    Some(MARK_SHATTER)
                }
                _ => None,
            };
            if let Some(code) = reaction {
                mark = code;
                b.react_at = clock + REACT_EVERY;
                self.heroes[seat].reactions += 1;
            }
        }
        let b = &mut self.boss;
        match element {
            Element::Fire => {
                if clock >= b.burn_until {
                    b.burn_next = clock + 500.0;
                }
                b.burn_until = clock + AURA_TIME;
                b.burn_by = seat;
            }
            Element::Frost => b.chill_until = clock + AURA_TIME,
            Element::Storm => b.shock_until = clock + AURA_TIME,
            Element::Light => {}
        }
        // 光打在有印記的 boss 上：全隊回一點血
        let resonate = element == Element::Light
            && !dot
            && clock >= b.resonate_at
            && (clock < b.burn_until || clock < b.chill_until || clock < b.shock_until);
        if resonate {
            b.resonate_at = clock + 2500.0;
            mark = MARK_RESONATE;
        }
        let amount = (amount * mult + flat).round();
        let floor = self.floor();
        let b = &mut self.boss;
        b.hp = (b.hp - amount).max(floor);
        if let Some(m) = &mut b.mark {
            m.acc += amount;
        }
        let h = &mut self.heroes[seat];
        h.damage += amount;
        h.threat += amount;
        self.dealt.push([seat as f64, 0.0, amount, f64::from(element as u8), f64::from(mark), f64::from(part)]);
        if resonate {
            for s in 0..self.heroes.len() {
                self.heal(s, 6.0, Some(seat));
            }
        }
        if self.boss.hp <= 0.0 {
            if !self.options.dummy {
                self.end(true, clock, ctx);
                return amount;
            }
            // 木樁打不死：血打完馬上補滿
            self.boss.hp = self.boss.max_hp;
            ctx.emit(To::All, json!({ "type": "refill" }));
            ctx.changed();
        }
        if let Some(i) = star {
            self.chip(i, amount, seat, clock, ctx);
        }
        // 韌性
        if self.can_stagger(clock) {
            self.boss.stagger += stagger;
            if self.boss.stagger >= self.boss.stagger_max {
                self.begin_stagger(clock, ctx);
            }
        }
        if self.twins.is_some() {
            self.watch(clock);
            return amount;
        }
        let ratio = self.boss.hp / self.boss.max_hp;
        if !self.options.dummy && ((self.boss.phase == 1 && ratio <= 0.66) || (self.boss.phase == 2 && ratio <= 0.33)) {
            self.boss.shift = true;
        }
        amount
    }

    /// 現在打得動韌性嗎（癱瘓中、剛癱瘓完不行；參商換階段、同輝的時候也不行）
    fn can_stagger(&self, clock: f64) -> bool {
        self.boss.mode != Mode::Stagger
            && clock >= self.boss.stagger_lock
            && self.twins.as_ref().is_none_or(|t| !self.boss.shift && t.dawn.is_none())
    }

    fn begin_stagger(&mut self, clock: f64, ctx: &mut Ctx) {
        if self.twins.is_some() {
            self.drop_moves(clock);
        }
        let b = &mut self.boss;
        b.mode = Mode::Stagger;
        b.until = clock + STAGGER_TIME;
        b.stagger = b.stagger_max;
        b.exposed = true;
        self.staggers += 1;
        // 還沒打下去的招式取消（已經在擴的環照樣擴）
        if let Some(atk) = b.atk.take() {
            self.zones.retain(|z| z.atk != atk.id || clock >= z.t1);
            for z in &mut self.zones {
                if z.atk == atk.id && z.t2 > clock && !matches!(z.shape, Shape::Ring { .. }) {
                    z.t2 = clock;
                }
            }
        }
        for s in 0..self.heroes.len() {
            if !self.heroes[s].down {
                self.heal(s, 20.0, None);
            }
        }
        ctx.emit(To::All, json!({ "type": "stagger" }));
        ctx.announce(To::All, self.stagger_text(), "ok");
        ctx.changed();
    }

    /// 打在星屑上
    fn strike_add(&mut self, seat: usize, id: u32, amount: f64, element: Element, ctx: &mut Ctx) {
        let Some(i) = self.adds.iter().position(|a| a.id == id) else { return };
        let mult = if self.last_tick < self.heroes[seat].heat_until { HEAT } else { 1.0 };
        let amount = (amount * mult).round().min(self.adds[i].hp);
        self.adds[i].hp -= amount;
        self.heroes[seat].damage += amount;
        self.dealt.push([seat as f64, f64::from(id), amount, f64::from(element as u8), 0.0, 0.0]);
        if self.adds[i].hp <= 0.0 {
            self.adds.remove(i);
            ctx.emit(To::All, json!({ "type": "add", "id": id, "by": seat }));
            ctx.changed();
        }
    }

    /// 打中通知：檢查這一發有沒有放過、過期了沒、打了幾下，再照表算傷害
    fn hit(&mut self, seat: usize, hit: &HitReport, clock: f64, ctx: &mut Ctx) {
        let h = &mut self.heroes[seat];
        if h.down {
            return;
        }
        let class = h.class;
        let Some(rec) = h.casts.iter_mut().find(|c| c.id == hit.id) else { return };
        let spec = class.spell(rec.slot);
        if rec.hits == 0 || clock - rec.at > spec.life {
            return;
        }
        rec.hits -= 1;
        let slot = rec.slot;
        let (amount, stagger) = (spec.dmg, spec.stagger);
        let mut crit = false;
        match (class, slot) {
            (Class::Storm, 0) => {
                h.arcs += 1;
                if h.surge > 0 && clock < h.surge_until {
                    h.surge -= 1;
                    crit = true;
                } else if h.arcs.is_multiple_of(ARC_EVERY) {
                    crit = true;
                }
            }
            (Class::Lumen, 0) => {
                h.arcs += 1;
                crit = h.arcs.is_multiple_of(HOLY_EVERY);
            }
            _ => {}
        }
        let element = class.element();
        if let Some(id) = hit.add {
            self.strike_add(seat, id, if crit { amount * CRIT } else { amount }, element, ctx);
            return;
        }
        let most = if self.twins.is_some() { PART_STAR + 2 } else { PART_HAND_R };
        let part = if hit.part <= most { hit.part } else { PART_BODY };
        let done = self.strike(Blow { seat, amount, stagger, element, part, dot: false, crit }, clock, ctx);
        // 光矢：打中就替血最少的人補血（一樣少的話先補自己；木樁模式大家血都是滿的，數字照樣跳在自己身上）
        if done > 0.0 && class == Class::Lumen && slot == 0 {
            let dummy = self.options.dummy;
            let lowest = std::iter::once(seat)
                .chain((0..self.heroes.len()).filter(|&s| s != seat))
                .filter(|&s| !self.heroes[s].down && (dummy || self.heroes[s].hp < self.heroes[s].max_hp))
                .min_by(|&a, &b| {
                    let ratio = |s: usize| self.heroes[s].hp / self.heroes[s].max_hp;
                    ratio(a).total_cmp(&ratio(b))
                });
            if let Some(s) = lowest {
                self.heal(s, ARROW_HEAL, Some(seat));
            }
        }
    }

    // ───────────────────────── 玩家的血 ─────────────────────────

    fn heal(&mut self, seat: usize, amount: f64, by: Option<usize>) {
        let dummy = self.options.dummy;
        let h = &mut self.heroes[seat];
        if h.down {
            return;
        }
        let amount = if by == Some(seat) { amount * SELF_HEAL } else { amount };
        // 木樁模式沒有東西會打人：血滿了數字也照樣跳，才看得出這一招補多少
        let amount = if dummy { amount } else { amount.min(h.max_hp - h.hp) };
        if amount <= 0.0 {
            return;
        }
        h.hp = (h.hp + amount).min(h.max_hp);
        self.heals.push([seat as f64, amount.round()]);
        if let Some(by) = by {
            self.heroes[by].healing += amount;
        }
    }

    /// boss 打到人：結界減傷、護盾先擋，血歸零就倒下
    fn hurt(&mut self, seat: usize, amount: f64, clock: f64, ctx: &mut Ctx) {
        let (x, z) = self.heroes[seat].pos();
        let guarded = self.fields.iter().any(|f| f.kind == FieldKind::Dome && (x - f.x).hypot(z - f.z) <= f.r);
        let h = &mut self.heroes[seat];
        if h.down || clock < h.invuln_until {
            return;
        }
        let mut amount = amount * self.options.difficulty.damage();
        if guarded {
            amount *= DOME_GUARD;
        }
        if clock >= h.shield_until {
            h.shield = 0.0;
        }
        let blocked = amount.min(h.shield);
        h.shield -= blocked;
        let amount = (amount - blocked).round();
        h.hp -= amount;
        h.taken += amount;
        self.hurts.push([seat as f64, (amount + blocked).round()]);
        if h.hp <= 0.0 {
            h.hp = 0.0;
            h.down = true;
            h.downs += 1;
            h.revive = 0.0;
            h.shield = 0.0;
            h.casts.clear();
            h.rise_at = (h.souls > 0).then_some(clock + SOUL_TIME);
            ctx.emit(To::All, json!({ "type": "down", "seat": seat }));
            ctx.changed();
        }
    }

    /// 把倒下的人拉起來：`ratio` 是剩幾成血；`by` 是救他的人，`soul` 是用魂火自己爬起來
    fn raise(&mut self, seat: usize, ratio: f64, by: Option<usize>, soul: bool, clock: f64, ctx: &mut Ctx) {
        let h = &mut self.heroes[seat];
        if !h.down {
            return;
        }
        h.down = false;
        h.hp = (h.max_hp * ratio).round();
        h.revive = 0.0;
        h.rise_at = None;
        h.invuln_until = clock + 2000.0;
        h.dash_flag = false;
        if soul {
            h.souls = h.souls.saturating_sub(1);
        }
        if let Some(by) = by {
            self.heroes[by].revives += 1;
        }
        ctx.emit(To::All, json!({ "type": "rise", "seat": seat, "by": by, "soul": soul }));
        ctx.changed();
    }

    // ───────────────────────── 施法 ─────────────────────────

    /// 在場上放一個東西（隕火、結界、癒光陣…），`time` 毫秒後消失
    #[allow(clippy::too_many_arguments)]
    fn place(&mut self, kind: FieldKind, seat: usize, at: (f64, f64), r: f64, clock: f64, time: f64, ctx: &mut Ctx) {
        // 木樁模式可以把冷卻歸零：同一個人同一種東西只留最新的一個（平常冷卻都比持續的時間長，不會疊在一起）
        if self.options.dummy {
            self.fields.retain(|f| f.seat != seat || f.kind != kind);
        }
        let id = self.id();
        self.fields.push(Field {
            id,
            kind,
            seat,
            x: at.0,
            z: at.1,
            r,
            t0: clock,
            t1: clock + time,
            next: clock + 500.0,
        });
        ctx.changed();
    }

    /// 施法：檢查冷卻，伺服器自己算的招式在這裡生效，再告訴其他人畫出來
    #[allow(clippy::too_many_arguments)]
    fn cast(
        &mut self,
        seat: usize,
        slot: usize,
        id: u32,
        o: [f64; 3],
        dir: [f64; 3],
        p: Option<[f64; 3]>,
        clock: f64,
        ctx: &mut Ctx,
    ) -> bool {
        if slot > 3 || !finite3(&o) || !finite3(&dir) || p.as_ref().is_some_and(|p| !finite3(p)) {
            return false;
        }
        let bot = self.heroes[seat].bot.is_some();
        let h = &mut self.heroes[seat];
        if h.down || !h.castable(slot, clock) {
            return false;
        }
        let class = h.class;
        let spec = class.spell(slot);
        h.cast_at[slot] = clock;
        if slot == 3 {
            h.iframe_until = h.iframe_until.max(clock + ULT_IFRAME);
        }
        if spec.hits > 0 {
            h.casts.push_back(CastRec { id, slot, at: clock, hits: spec.hits });
            while h.casts.len() > 40 {
                h.casts.pop_front();
            }
        }
        let (x, z) = h.pos();
        // 瞄準的那一點：夾在場地裡
        let aim = p.map_or((x, z), |p| {
            let d = p[0].hypot(p[2]);
            if d > ARENA + 4.0 { (p[0] / d * (ARENA + 4.0), p[2] / d * (ARENA + 4.0)) } else { (p[0], p[2]) }
        });
        match (class, slot) {
            (Class::Pyro, 1) => self.place(FieldKind::Meteor, seat, (aim.0, aim.1), METEOR_R, clock, METEOR_DELAY, ctx),
            (Class::Pyro, 2) => {
                self.heroes[seat].heat_until = clock + HEAT_TIME;
                self.place(FieldKind::Tornado, seat, (aim.0, aim.1), TORNADO_R, clock, TORNADO_TIME, ctx);
            }
            (Class::Pyro, 3) => {
                // 焚天：第一下是火柱砸下來，在那之前只有法陣（`run_fields`）
                self.place(FieldKind::Inferno, seat, (0.0, 0.0), INFERNO_R, clock, INFERNO_DELAY + INFERNO_TIME, ctx);
                if let Some(f) = self.fields.last_mut() {
                    f.next = clock + INFERNO_DELAY;
                }
            }
            (Class::Cryo, 2) => self.place(FieldKind::Dome, seat, (x, z), DOME_R, clock, DOME_TIME, ctx),
            (Class::Cryo, 3) => {
                self.boss.slow_until = clock + BLIZZARD_TIME;
                self.place(FieldKind::Blizzard, seat, (0.0, 0.0), 14.0, clock, BLIZZARD_TIME, ctx);
            }
            (Class::Storm, 1) => {
                let h = &mut self.heroes[seat];
                h.surge = SURGE_HITS;
                h.surge_until = clock + SURGE_TIME;
                h.iframe_until = h.iframe_until.max(clock + 250.0);
            }
            (Class::Storm, 2) => {
                if self.vulnerable(clock) {
                    self.boss.mark = Some(Mark { until: clock + MARK_TIME, by: seat, acc: 0.0 });
                    ctx.changed();
                }
            }
            (Class::Storm, 3) => {
                self.place(FieldKind::Tempest, seat, (0.0, 0.0), 12.0, clock, TEMPEST_TIME, ctx);
                if let Some(f) = self.fields.last_mut() {
                    f.next = clock + 250.0;
                }
            }
            (Class::Lumen, 1) => self.place(FieldKind::Heal, seat, (x, z), HEAL_R, clock, HEAL_TIME, ctx),
            (Class::Lumen, 2) => {
                for s in 0..self.heroes.len() {
                    let (ax, az) = self.heroes[s].pos();
                    let a = &mut self.heroes[s];
                    if !a.down && (ax - x).hypot(az - z) <= SHIELD_REACH {
                        a.shield = SHIELD;
                        a.shield_until = clock + SHIELD_TIME;
                    }
                }
            }
            (Class::Lumen, 3) => {
                // 聖裁：倒下的人馬上拉起來，光槍過一下才貫穿 boss（`run_fields`）
                for s in 0..self.heroes.len() {
                    if self.heroes[s].down {
                        self.raise(s, VERDICT_REVIVE, Some(seat), false, clock, ctx);
                    }
                }
                self.place(FieldKind::Verdict, seat, (0.0, 0.0), 12.0, clock, VERDICT_DELAY, ctx);
                if let Some(f) = self.fields.last_mut() {
                    f.next = f64::MAX;
                }
            }
            _ => {}
        }
        let mut event = json!({
            "type": "cast", "seat": seat, "slot": slot, "id": id,
            "o": o.map(r2), "dir": dir.map(r3), "p": p.map(|p| p.map(r2)),
        });
        // 參商會飛來飛去，伺服器只知道大概在哪裡：電腦瞄的是哪個部位告訴用戶端，方向由畫面自己對
        if let Some(b) = self.heroes[seat].bot.as_ref().filter(|_| self.twins.is_some()) {
            event["part"] = json!(b.aim);
        }
        ctx.emit(if bot { To::All } else { To::Except(seat) }, event);
        true
    }

    // ───────────────────────── boss ─────────────────────────

    /// 這一招的時間要乘多少：難度、被冰住時變慢、最後階段快一點
    fn pace(&self, clock: f64) -> f64 {
        // 永冬期間明顯變慢；只是被冰到的話慢一點點
        let slow = if clock < self.boss.slow_until {
            SLOW
        } else if clock < self.boss.chill_until {
            1.08
        } else {
            1.0
        };
        let phase = if self.boss.phase >= 3 { 0.9 } else { 1.0 };
        self.difficulty().pace() * slow * phase
    }

    /// 挑一個還站著的人：最近打得兇的機率高
    fn pick_target(&self, ctx: &mut Ctx) -> Option<usize> {
        let alive: Vec<usize> = (0..self.heroes.len()).filter(|&s| !self.heroes[s].down).collect();
        let top = alive.iter().map(|&s| self.heroes[s].threat).fold(1.0, f64::max);
        let weights: Vec<f64> = alive.iter().map(|&s| 1.0 + 2.0 * self.heroes[s].threat / top).collect();
        let mut roll = ctx.rng.range(0.0, weights.iter().sum::<f64>().max(1.0e-9));
        for (i, w) in weights.iter().enumerate() {
            roll -= w;
            if roll <= 0.0 {
                return Some(alive[i]);
            }
        }
        alive.last().copied()
    }

    fn zone(&mut self, atk: u32, shape: Shape, t0: f64, t1: f64, t2: f64, dmg: f64) {
        let id = self.id();
        self.zones.push(Zone {
            id,
            atk,
            shape,
            t0,
            t1,
            t2,
            dmg,
            done: false,
            hit: 0,
            next: [0.0; MAX_SEATS],
            last_r: 0.0,
            parry: None,
        });
    }

    /// 這個階段挑下一招
    fn choose(&self, clock: f64, ctx: &mut Ctx) -> Kind {
        if self.boss.last.is_none() {
            return Kind::Slam;
        }
        let phase = self.boss.phase;
        let hard = self.difficulty() == Difficulty::Hard;
        let mut pool: Vec<(Kind, f64)> =
            vec![(Kind::Slam, 3.0), (Kind::Sweep, 3.0), (Kind::Bolts, 2.0), (Kind::Rings, 2.0), (Kind::Beam, 1.6)];
        if phase >= 2 {
            pool.push((Kind::Meteors, 2.2));
            pool.push((Kind::Beam, 0.6));
            if clock >= self.boss.adds_at && self.adds.is_empty() {
                pool.push((Kind::Adds, 2.4));
            }
        }
        if phase >= 3 || (hard && phase >= 2) {
            pool.push((Kind::Spokes, 2.4));
        }
        pool.retain(|(k, _)| Some(*k) != self.boss.last);
        let mut roll = ctx.rng.range(0.0, pool.iter().map(|p| p.1).sum());
        for (kind, w) in &pool {
            roll -= w;
            if roll <= 0.0 {
                return *kind;
            }
        }
        Kind::Slam
    }

    /// 開始出一招：排好預告區
    fn begin(&mut self, kind: Kind, clock: f64, ctx: &mut Ctx) {
        let w = if kind == Kind::Nova { self.difficulty().pace().max(1.0) } else { self.pace(clock) };
        let phase = self.boss.phase;
        let hard = self.difficulty() == Difficulty::Hard;
        let target = self.pick_target(ctx);
        let (tx, tz) = target.map_or((0.0, 20.0), |s| self.heroes[s].pos());
        let yaw = angle_to(0.0, 0.0, tx, tz);
        let id = self.id();
        self.boss.hand ^= 1;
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
            hand: self.boss.hand,
            step: 0,
            expose: None,
            ok: None,
            from: 0.0,
            n: 0,
        };
        match kind {
            Kind::Slam => {
                // 手伸得到的範圍：離中心 9～41 公尺
                let d = tx.hypot(tz).max(0.001);
                let k = d.clamp(SLAM_REACH.0, SLAM_REACH.1) / d;
                (atk.x, atk.z) = (tx * k, tz * k);
                let t1 = clock + 1300.0 * w;
                self.zone(id, Shape::Circle { x: atk.x, z: atk.z, r: 6.5 }, clock, t1, t1, 34.0);
                self.zone(
                    id,
                    Shape::Ring { x: atk.x, z: atk.z, v: 13.0, w: 1.6, max: 16.0 },
                    clock,
                    t1,
                    t1 + 16.0 / 13.0 * 1000.0,
                    16.0,
                );
                atk.t1 = clock + (if phase >= 2 || hard { 3700.0 } else { 2900.0 }) * w;
            }
            Kind::Sweep => {
                let t1 = clock + 1500.0 * w;
                self.zone(
                    id,
                    Shape::Sector { x: 0.0, z: 0.0, yaw, half: 1.22, r0: 0.0, r1: SWEEP_R },
                    clock,
                    t1,
                    t1,
                    30.0,
                );
                atk.t1 = clock + 2600.0 * w;
                if phase >= 3 || (hard && phase >= 2) {
                    let t1 = clock + 2800.0 * w;
                    self.zone(
                        id,
                        Shape::Sector { x: 0.0, z: 0.0, yaw: wrap(yaw + PI), half: 1.75, r0: 0.0, r1: SWEEP_R },
                        clock + 1500.0 * w,
                        t1,
                        t1,
                        30.0,
                    );
                    atk.t1 = clock + 3900.0 * w;
                }
            }
            Kind::Bolts => {
                let shots = 2 + u32::from(phase);
                atk.t1 = clock + (400.0 + 500.0 * f64::from(shots - 1) + 850.0 + 500.0) * w;
            }
            Kind::Beam => {
                let dir = if ctx.rng.chance(0.5) { 1.0 } else { -1.0 };
                let half = if phase >= 3 { 1.9 } else { 1.15 };
                let t1 = clock + 1500.0 * w;
                let t2 = t1 + (if phase >= 3 { 3300.0 } else { 2600.0 }) * w;
                self.zone(
                    id,
                    Shape::Beam {
                        x: 0.0,
                        z: 0.0,
                        yaw0: yaw - dir * half,
                        yaw1: yaw + dir * half,
                        len: BEAM_LEN,
                        w: 1.7,
                    },
                    clock,
                    t1,
                    t2,
                    13.0,
                );
                atk.expose = Some((clock + 300.0 * w, t1));
                atk.t1 = t2 + 500.0;
            }
            Kind::Rings => {
                let count = 1 + u32::from(phase);
                for i in 0..count {
                    let t1 = clock + (1200.0 + 900.0 * f64::from(i)) * w;
                    self.zone(
                        id,
                        Shape::Ring { x: 0.0, z: 0.0, v: 12.0, w: 1.8, max: RINGS_MAX },
                        t1 - 1200.0 * w,
                        t1,
                        t1 + RINGS_MAX / 12.0 * 1000.0,
                        22.0,
                    );
                }
                atk.t1 = clock + (1200.0 + 900.0 * f64::from(count - 1)) * w + 900.0;
            }
            Kind::Meteors => {
                let alive = (0..self.heroes.len()).filter(|&s| !self.heroes[s].down).count() as u32;
                let count = 7 + 2 * alive + if phase >= 3 { 4 } else { 0 };
                atk.t1 = clock + (500.0 + 300.0 * f64::from(count) + 1500.0) * w;
            }
            Kind::Spokes => {
                let n = if hard { 4 } else { 3 };
                let dir = if ctx.rng.chance(0.5) { 1.0 } else { -1.0 };
                let av = dir * (if phase >= 3 { 0.5 } else { 0.42 }) * (if hard { 1.15 } else { 1.0 });
                let t1 = clock + 1600.0 * w;
                let t2 = t1 + 7000.0;
                self.zone(
                    id,
                    Shape::Spokes { x: 0.0, z: 0.0, n, yaw0: ctx.rng.range(0.0, TAU), av, len: BEAM_LEN, w: 1.3 },
                    clock,
                    t1,
                    t2,
                    16.0,
                );
                atk.t1 = t2;
            }
            Kind::Adds => {
                let n = self.heroes.len();
                let count = (2 + n).min(6);
                let hp = (380.0 * PARTY_HP[n - 1].sqrt() * self.difficulty().hp()).round();
                let base = ctx.rng.range(0.0, TAU);
                let boom = clock + (if hard { 12_000.0 } else { 14_000.0 });
                for i in 0..count {
                    let a = base + TAU * i as f64 / count as f64 + ctx.rng.range(-0.25, 0.25);
                    let d = ctx.rng.range(ADDS_REACH.0, ADDS_REACH.1);
                    let aid = self.id();
                    self.adds.push(Add { id: aid, x: d * a.sin(), z: d * a.cos(), hp, max_hp: hp, t0: clock, boom });
                }
                self.boss.adds_at = clock + 45_000.0;
                atk.t1 = clock + 1800.0 * w;
                ctx.announce(To::All, "渾天巨像召喚了星屑：時間到之前把它們打掉，不然會爆炸、替它補血！", "danger");
            }
            Kind::Nova => {
                let n = self.heroes.len();
                let domes = if hard || n == 1 { 1 } else { 2 };
                let base = ctx.rng.range(0.0, TAU);
                let safe: Vec<[f64; 3]> = (0..domes)
                    .map(|i| {
                        let a = base + PI * f64::from(i) + ctx.rng.range(-0.4, 0.4);
                        let d = ctx.rng.range(NOVA_REACH.0, NOVA_REACH.1);
                        [d * a.sin(), d * a.cos(), 6.5]
                    })
                    .collect();
                let t1 = clock + NOVA_WARN * w;
                self.zone(id, Shape::Nova { safe }, clock, t1, t1, 75.0);
                self.boss.immune_until = t1 + 1500.0;
                atk.t1 = t1 + 1500.0;
                atk.yaw = self.boss.yaw;
                // 轉階段時身上的印記、雷印都清掉
                let b = &mut self.boss;
                (b.burn_until, b.chill_until, b.shock_until, b.mark) = (0.0, 0.0, 0.0, None);
                ctx.announce(To::All, "渾天巨像開始詠唱「蝕」！快躲進發光的結界！", "danger");
            }
            // 其他的是參商的招式（`twins.rs`）
            _ => {}
        }
        self.boss.last = Some(kind);
        self.boss.target = target;
        self.boss.mode = Mode::Attack;
        self.boss.atk = Some(atk);
        ctx.changed();
    }

    /// 招式進行中才決定的預告區：星矢、流星照當下每個人的位置落下
    fn steps(&mut self, clock: f64, ctx: &mut Ctx) {
        let Some(atk) = &self.boss.atk else { return };
        let (id, kind, t0, w, step) = (atk.id, atk.kind, atk.t0, atk.w, atk.step);
        let phase = self.boss.phase;
        let alive: Vec<(f64, f64, f64, f64)> =
            self.heroes.iter().filter(|h| !h.down).map(|h| (h.state[X], h.state[Z], h.state[4], h.state[6])).collect();
        let mut advance = false;
        match kind {
            Kind::Slam if (phase >= 2 || self.difficulty() == Difficulty::Hard) && step == 0 => {
                // 第二下：另一隻手砸另一個人
                if clock >= t0 + 800.0 * w {
                    advance = true;
                    if let Some(s) = self.pick_target(ctx) {
                        let (tx, tz) = self.heroes[s].pos();
                        let d = tx.hypot(tz).max(0.001);
                        let k = d.clamp(SLAM_REACH.0, SLAM_REACH.1) / d;
                        let t1 = t0 + 2100.0 * w;
                        self.zone(id, Shape::Circle { x: tx * k, z: tz * k, r: 6.5 }, clock, t1, t1, 34.0);
                        self.zone(
                            id,
                            Shape::Ring { x: tx * k, z: tz * k, v: 13.0, w: 1.6, max: 16.0 },
                            clock,
                            t1,
                            t1 + 16.0 / 13.0 * 1000.0,
                            16.0,
                        );
                    }
                }
            }
            Kind::Bolts => {
                let shots = 2 + u32::from(phase);
                if step < shots && clock >= t0 + (400.0 + 500.0 * f64::from(step)) * w {
                    advance = true;
                    for (x, z, vx, vz) in &alive {
                        let (px, pz) = (x + vx * 0.3, z + vz * 0.3);
                        let t1 = clock + 850.0 * w;
                        self.zone(id, Shape::Circle { x: px, z: pz, r: 2.8 }, clock, t1, t1, 16.0);
                    }
                }
            }
            Kind::Meteors => {
                let count = 7 + 2 * alive.len() as u32 + if phase >= 3 { 4 } else { 0 };
                if step < count && clock >= t0 + (500.0 + 300.0 * f64::from(step)) * w {
                    advance = true;
                    let (x, z) = if !alive.is_empty() && ctx.rng.chance(0.5) {
                        let (x, z, ..) = alive[ctx.rng.below(alive.len())];
                        (x + ctx.rng.range(-5.0, 5.0), z + ctx.rng.range(-5.0, 5.0))
                    } else {
                        let (near, far) = METEORS_REACH;
                        let (a, d) = (ctx.rng.range(0.0, TAU), near + ctx.rng.range(0.0, 1.0f64).sqrt() * (far - near));
                        (d * a.sin(), d * a.cos())
                    };
                    let t1 = clock + 1500.0 * w;
                    self.zone(id, Shape::Circle { x, z, r: 4.2 }, clock, t1, t1, 28.0);
                }
            }
            // 光柱轉的時候每隔一陣子補幾發星矢
            Kind::Spokes
                if clock >= t0 + 1600.0 * w + 2200.0 * f64::from(step + 1) && clock < t0 + 1600.0 * w + 6400.0 =>
            {
                advance = true;
                for (x, z, vx, vz) in &alive {
                    let t1 = clock + 950.0;
                    self.zone(id, Shape::Circle { x: x + vx * 0.3, z: z + vz * 0.3, r: 2.8 }, clock, t1, t1, 16.0);
                }
            }
            _ => {}
        }
        if advance {
            if let Some(atk) = &mut self.boss.atk {
                atk.step += 1;
            }
            ctx.changed();
        }
    }

    fn advance_boss(&mut self, clock: f64, dt: f64, ctx: &mut Ctx) {
        if self.twins.is_some() {
            return self.advance_twins(clock, dt, ctx);
        }
        match self.boss.mode {
            Mode::Intro => {
                if clock >= 1500.0 {
                    self.boss.mode = Mode::Idle;
                    self.boss.until = clock;
                }
            }
            // 木樁：醒著，但是不盯人、不出招
            Mode::Idle if self.options.dummy => {}
            Mode::Idle => {
                // 慢慢轉向盯上的人
                if self.boss.target.is_none_or(|s| self.heroes[s].down) {
                    self.boss.target = self.pick_target(ctx);
                }
                if let Some(s) = self.boss.target {
                    let (x, z) = self.heroes[s].pos();
                    let turn = wrap(angle_to(0.0, 0.0, x, z) - self.boss.yaw);
                    self.boss.yaw = wrap(self.boss.yaw + turn.clamp(-1.8 * dt / 1000.0, 1.8 * dt / 1000.0));
                }
                if clock >= self.boss.until {
                    let kind = if self.boss.shift { Kind::Nova } else { self.choose(clock, ctx) };
                    self.begin(kind, clock, ctx);
                }
            }
            Mode::Attack => {
                self.steps(clock, ctx);
                let Some(atk) = &self.boss.atk else {
                    self.boss.mode = Mode::Idle;
                    return;
                };
                // 出招時身體轉向這一招的方向
                let turn = wrap(atk.yaw - self.boss.yaw);
                self.boss.yaw = wrap(self.boss.yaw + turn.clamp(-3.0 * dt / 1000.0, 3.0 * dt / 1000.0));
                if clock >= atk.t1 {
                    let kind = atk.kind;
                    self.boss.atk = None;
                    self.boss.mode = Mode::Idle;
                    let gaps = [1700.0, 1200.0, 800.0];
                    let slow = if clock < self.boss.slow_until { SLOW } else { 1.0 };
                    self.boss.until =
                        clock + gaps[usize::from(self.boss.phase - 1).min(2)] * self.difficulty().gap() * slow;
                    if kind == Kind::Nova {
                        self.boss.shift = false;
                        self.boss.phase = (self.boss.phase + 1).min(3);
                        self.boss.stagger = 0.0;
                        ctx.emit(To::All, json!({ "type": "phase", "phase": self.boss.phase }));
                        ctx.announce(
                            To::All,
                            if self.boss.phase == 2 {
                                "第二階段：星夜降臨，流星和星屑來了。"
                            } else {
                                "最終階段：蝕！星環開始轉動。"
                            },
                            "accent",
                        );
                    }
                    ctx.changed();
                }
            }
            Mode::Stagger => {
                if clock >= self.boss.until {
                    self.boss.mode = Mode::Idle;
                    self.boss.until = clock + 700.0;
                    self.boss.stagger = 0.0;
                    self.boss.stagger_lock = clock + STAGGER_LOCK;
                    ctx.changed();
                }
            }
            Mode::Dead => {}
        }
        // 核心露出來了沒
        let exposed = self.boss.mode == Mode::Stagger
            || self.boss.atk.as_ref().and_then(|a| a.expose).is_some_and(|(from, to)| clock >= from && clock < to);
        if exposed != self.boss.exposed {
            self.boss.exposed = exposed;
            ctx.changed();
        }
    }

    /// 預告區打下去：瞬間的在 `t1` 判定一次，環、光束持續判定
    fn resolve_zones(&mut self, clock: f64, ctx: &mut Ctx) {
        let n = self.heroes.len();
        let mut hits: Vec<(usize, f64)> = Vec::new();
        // 大塊的砸下來會把水晶壓碎
        let mut pressed: Vec<(f64, f64, f64)> = Vec::new();
        if self.twins.is_some() {
            self.settle_parry(clock, ctx);
            self.lamp_closes(clock, ctx);
        }
        for z in &mut self.zones {
            if clock < z.t1 || z.parry.is_some() {
                continue;
            }
            match &z.shape {
                Shape::Circle { .. } | Shape::Sector { .. } | Shape::Nova { .. } | Shape::Strip { .. } => {
                    if z.done {
                        continue;
                    }
                    z.done = true;
                    if let Shape::Circle { x, z, r } = &z.shape
                        && *r >= 5.0
                    {
                        pressed.push((*x, *z, *r));
                    }
                    // 新星躲不掉（一定要進結界），其他的衝刺可以閃
                    let nova = matches!(z.shape, Shape::Nova { .. });
                    for (s, h) in self.heroes.iter().enumerate() {
                        let (px, pz) = h.pos();
                        if !h.down && (nova || clock >= h.iframe_until) && z.covers(px, pz) {
                            hits.push((s, z.dmg));
                        }
                    }
                }
                Shape::Ring { x, z: cz, v, w, max } => {
                    let r = (v * (clock - z.t1) / 1000.0).min(*max);
                    let last = z.last_r;
                    z.last_r = r;
                    if clock > z.t2 + 100.0 {
                        continue;
                    }
                    for (s, h) in self.heroes.iter().enumerate() {
                        if h.down || z.hit & (1 << s) != 0 {
                            continue;
                        }
                        let (px, pz) = h.pos();
                        let d = (px - x).hypot(pz - cz);
                        // 這個 tick 環掃過他的位置：站在地上（沒跳起來）、沒在衝刺就被打
                        if d >= last - w / 2.0 && d <= r + w / 2.0 && d <= *max {
                            if h.state[Y] < RING_CLEAR && clock >= h.iframe_until {
                                z.hit |= 1 << s;
                                hits.push((s, z.dmg));
                            } else if d < r - w / 2.0 {
                                // 跳過去了
                                z.hit |= 1 << s;
                            }
                        }
                    }
                }
                Shape::Beam { x, z: cz, len, w, .. } | Shape::Spokes { x, z: cz, len, w, .. } => {
                    let every = if matches!(z.shape, Shape::Beam { .. }) { 250.0 } else { 300.0 };
                    let rays = z.rays(clock);
                    for (s, h) in self.heroes.iter().enumerate().take(n) {
                        if h.down || clock < z.next[s] || clock < h.iframe_until {
                            continue;
                        }
                        let (px, pz) = h.pos();
                        if rays.iter().any(|&yaw| seg_dist(px, pz, *x, *cz, yaw, *len) <= w - 0.2) {
                            z.next[s] = clock + every;
                            hits.push((s, z.dmg));
                        }
                    }
                }
                Shape::Blade { .. } => {
                    if clock <= z.t2 + 200.0 {
                        let dmg = z.dmg;
                        hits.extend(twins::blade_hits(z, &self.heroes, clock).into_iter().map(|s| (s, dmg)));
                    }
                }
                // 曳光的光點、燒著的地：站在裡面每隔一下挨一次
                Shape::Spot { x, z: cz, r, .. } | Shape::Pool { x, z: cz, r } => {
                    let every = if matches!(z.shape, Shape::Spot { .. }) { 250.0 } else { 500.0 };
                    for (s, h) in self.heroes.iter().enumerate() {
                        let (px, pz) = h.pos();
                        let inside = (px - x).hypot(pz - cz) <= r - 0.2;
                        if inside && !h.down && clock < z.t2 && clock >= z.next[s] && clock >= h.iframe_until {
                            z.next[s] = clock + every;
                            hits.push((s, z.dmg));
                        }
                    }
                }
                // 光柱：落下來打一下重的，之後站在裡面每隔一下挨一次
                Shape::Pillar { r, .. } => {
                    let Some((x, cz)) = z.pillar_at(clock).filter(|_| clock < z.t2) else { continue };
                    let first = !z.done;
                    z.done = true;
                    for (s, h) in self.heroes.iter().enumerate() {
                        let (px, pz) = h.pos();
                        let inside = (px - x).hypot(pz - cz) <= r - 0.3;
                        if inside && !h.down && clock >= z.next[s] && clock >= h.iframe_until {
                            z.next[s] = clock + if first { 600.0 } else { 250.0 };
                            hits.push((s, if first { z.dmg } else { twins::PILLAR_TICK }));
                        }
                    }
                }
                // 今夕何夕的燈在 `lamp_closes` 算
                Shape::Lamp { .. } => {}
            }
        }
        for (seat, dmg) in hits {
            self.hurt(seat, dmg, clock, ctx);
        }
        for (x, z, r) in pressed {
            self.crush(x, z, r, clock, ctx);
        }
        // 結束一陣子之後才拿掉（用戶端自己照時間畫，不用另外通知）
        self.zones.retain(|z| clock < z.t2 + 600.0);
    }

    /// 場上的東西：隕火砸下來、火海、炎龍捲、暴風雪、雷暴、癒光陣、星露
    fn run_fields(&mut self, clock: f64, ctx: &mut Ctx) {
        let mut i = 0;
        while i < self.fields.len() {
            let (kind, seat, x, z, r) = {
                let f = &self.fields[i];
                (f.kind, f.seat, f.x, f.z, f.r)
            };
            let on_boss = x.hypot(z) <= r + if self.twins.is_some() { twins::REACH } else { BOSS_R };
            if kind == FieldKind::Meteor {
                if clock >= self.fields[i].t1 {
                    // 砸下來，換成火海
                    let f = &mut self.fields[i];
                    (f.kind, f.t0, f.t1, f.next) = (FieldKind::Fire, clock, clock + FIRE_TIME, clock + 500.0);
                    if on_boss {
                        self.strike(
                            Blow {
                                seat,
                                amount: METEOR_DMG,
                                stagger: METEOR_STAGGER,
                                element: Element::Fire,
                                part: PART_BODY,
                                dot: false,
                                crit: false,
                            },
                            clock,
                            ctx,
                        );
                    }
                    for id in self.adds_within(x, z, r) {
                        self.strike_add(seat, id, METEOR_DMG, Element::Fire, ctx);
                    }
                    ctx.changed();
                }
                i += 1;
                continue;
            }
            if clock >= self.fields[i].t1 {
                self.fields.remove(i);
                ctx.changed();
                // 收掉的那一刻才打的：聖裁的光槍貫穿 boss、萬雷最大的那一道
                let last = match kind {
                    FieldKind::Verdict => Some((VERDICT_DMG, VERDICT_STAGGER, Element::Light)),
                    FieldKind::Tempest => Some((TEMPEST_LAST, TEMPEST_LAST_STAGGER, Element::Storm)),
                    _ => None,
                };
                if let Some((amount, stagger, element)) = last {
                    let blow = Blow { seat, amount, stagger, element, part: PART_BODY, dot: false, crit: false };
                    self.strike(blow, clock, ctx);
                    if self.ended.is_some() {
                        return;
                    }
                }
                continue;
            }
            if kind == FieldKind::Dew {
                // 第一個碰到、血沒滿的人吃掉
                let taker = (0..self.heroes.len()).find(|&s| {
                    let h = &self.heroes[s];
                    let (px, pz) = h.pos();
                    !h.down && h.hp < h.max_hp && (px - x).hypot(pz - z) <= 1.8
                });
                if let Some(s) = taker {
                    let id = self.fields[i].id;
                    self.fields.remove(i);
                    self.heal(s, DEW_HEAL, None);
                    ctx.emit(To::All, json!({ "type": "dew", "seat": s, "id": id }));
                    ctx.changed();
                    continue;
                }
            }
            if clock >= self.fields[i].next {
                // 這一下本來排在什麼時候（伺服器每 50 毫秒才看一次）、那時候離收掉還有多久
                let (due, t0, t1) = {
                    let f = &self.fields[i];
                    (f.next, f.t0, f.t1)
                };
                let left = t1 - due;
                let swords = kind == FieldKind::Blizzard && left <= SWORDS_TIME;
                self.fields[i].next += match kind {
                    FieldKind::Tempest => 250.0,
                    FieldKind::Blizzard if swords => SWORD_EVERY,
                    _ => 500.0,
                };
                let blow = |amount: f64, stagger: f64, element: Element, dot: bool| Blow {
                    seat,
                    amount,
                    stagger,
                    element,
                    part: PART_BODY,
                    dot,
                    crit: false,
                };
                match kind {
                    FieldKind::Fire | FieldKind::Tornado => {
                        // 火海是持續傷害；炎龍捲每一下都是一次火屬性的攻擊（會觸發元素反應、累積韌性）
                        let (amount, stagger, dot) = if kind == FieldKind::Fire {
                            (FIRE_DMG, 0.0, true)
                        } else {
                            (TORNADO_DMG, TORNADO_STAGGER, false)
                        };
                        if on_boss {
                            self.strike(blow(amount, stagger, Element::Fire, dot), clock, ctx);
                        }
                        for id in self.adds_within(x, z, r) {
                            self.strike_add(seat, id, amount, Element::Fire, ctx);
                        }
                    }
                    FieldKind::Inferno => {
                        // 第一下是火柱砸下來，之後每半秒燒一下；圈裡的星屑一起燒
                        let (amount, stagger) = if due <= t0 + INFERNO_DELAY {
                            (INFERNO_DMG, INFERNO_STAGGER)
                        } else {
                            (INFERNO_BURN, INFERNO_BURN_STAGGER)
                        };
                        self.strike(blow(amount, stagger, Element::Fire, false), clock, ctx);
                        for id in self.adds_within(x, z, r) {
                            self.strike_add(seat, id, amount, Element::Fire, ctx);
                        }
                    }
                    FieldKind::Blizzard => {
                        // 前面是暴風雪；最後 `SWORDS_TIME` 是冰劍，最後一把最大
                        let amount = if !swords {
                            BLIZZARD_DMG
                        } else if left <= SWORD_EVERY {
                            SWORD_LAST
                        } else {
                            SWORD_DMG
                        };
                        self.strike(blow(amount, BLIZZARD_STAGGER, Element::Frost, false), clock, ctx);
                    }
                    FieldKind::Tempest => {
                        // 最後半秒不劈：停一下，收掉的那一刻才是最大的那一道（上面）
                        if left >= TEMPEST_HUSH {
                            self.strike(blow(TEMPEST_DMG, TEMPEST_STAGGER, Element::Storm, false), clock, ctx);
                        }
                    }
                    FieldKind::Heal => {
                        for s in 0..self.heroes.len() {
                            let (px, pz) = self.heroes[s].pos();
                            if (px - x).hypot(pz - z) <= r {
                                self.heal(s, HEAL_TICK, Some(seat));
                            }
                        }
                    }
                    _ => {}
                }
                if self.ended.is_some() {
                    return;
                }
            }
            i += 1;
        }
        // 星露：每隔一陣子在場上隨機長一顆（木樁模式沒有人會受傷，不長）
        if clock >= self.next_dew && !self.options.dummy {
            let n = self.heroes.len() as f64;
            self.next_dew = clock + 22_000.0 / n.sqrt();
            if self.fields.iter().filter(|f| f.kind == FieldKind::Dew).count() < DEW_MAX {
                let (a, d) = (ctx.rng.range(0.0, TAU), ctx.rng.range(DEW_REACH.0, DEW_REACH.1));
                let id = self.id();
                self.fields.push(Field {
                    id,
                    kind: FieldKind::Dew,
                    seat: 0,
                    x: d * a.sin(),
                    z: d * a.cos(),
                    r: 1.2,
                    t0: clock,
                    t1: clock + 40_000.0,
                    next: f64::MAX,
                });
                ctx.changed();
            }
        }
    }

    fn adds_within(&self, x: f64, z: f64, r: f64) -> Vec<u32> {
        self.adds.iter().filter(|a| (a.x - x).hypot(a.z - z) <= r + 1.2).map(|a| a.id).collect()
    }

    /// 星屑時間到：爆炸打所有人、替 boss 補血
    fn run_adds(&mut self, clock: f64, ctx: &mut Ctx) {
        let due: Vec<u32> = self.adds.iter().filter(|a| clock >= a.boom).map(|a| a.id).collect();
        if due.is_empty() {
            return;
        }
        self.adds.retain(|a| clock < a.boom);
        let count = due.len() as f64;
        self.boss.hp = (self.boss.hp + self.boss.max_hp * 0.012 * count).min(self.boss.max_hp);
        for s in 0..self.heroes.len() {
            self.hurt(s, 20.0 * count, clock, ctx);
        }
        ctx.emit(To::All, json!({ "type": "boom", "ids": due }));
        ctx.changed();
    }

    /// 灼燒、雷印引爆、救人、魂火、衝刺慢慢補
    fn upkeep(&mut self, clock: f64, dt: f64, ctx: &mut Ctx) {
        if clock < self.boss.burn_until && clock >= self.boss.burn_next {
            self.boss.burn_next += 500.0;
            let seat = self.boss.burn_by;
            self.strike(
                Blow {
                    seat,
                    amount: BURN_DMG,
                    stagger: 0.0,
                    element: Element::Fire,
                    part: PART_BODY,
                    dot: true,
                    crit: false,
                },
                clock,
                ctx,
            );
        }
        if self.boss.mark.as_ref().is_some_and(|m| clock >= m.until) {
            let m = self.boss.mark.take().unwrap();
            let amount = (m.acc * MARK_SHARE).min(MARK_CAP);
            let before = self.dealt.len();
            self.strike(
                Blow {
                    seat: m.by,
                    amount,
                    stagger: MARK_STAGGER,
                    element: Element::Storm,
                    part: PART_BODY,
                    dot: false,
                    crit: false,
                },
                clock,
                ctx,
            );
            if let Some(d) = self.dealt.get_mut(before) {
                d[4] = f64::from(MARK_DETONATE);
            }
            ctx.changed();
        }
        let n = self.heroes.len();
        for s in 0..n {
            let h = &mut self.heroes[s];
            h.dashes = (h.dashes + dt / DASH_RECHARGE).min(DASHES);
            h.threat *= 0.995;
            if !h.down {
                continue;
            }
            if h.rise_at.is_some_and(|at| clock >= at) {
                self.raise(s, 0.5, None, true, clock, ctx);
                continue;
            }
            // 有人站在旁邊按著救人鍵
            let (x, z) = h.pos();
            let helper = (0..n).find(|&o| {
                let a = &self.heroes[o];
                let (ax, az) = a.pos();
                o != s && !a.down && a.state[FLAGS] as u32 & F_REVIVE != 0 && (ax - x).hypot(az - z) <= REVIVE_REACH
            });
            let h = &mut self.heroes[s];
            match helper {
                Some(by) => {
                    h.revive += dt / REVIVE_TIME;
                    if h.revive >= 1.0 {
                        self.raise(s, 0.4, Some(by), false, clock, ctx);
                    }
                }
                None => h.revive = (h.revive - dt / 1500.0).max(0.0),
            }
        }
    }

    // ───────────────────────── 電腦隊友 ─────────────────────────

    /// (x, z) 接下來會不會被打
    fn danger(&self, x: f64, z: f64, clock: f64) -> bool {
        self.zones.iter().any(|zone| zone.threatens(x, z, clock))
    }

    /// 電腦跳過震波。和玩家一樣的重力和起跳速度：落地後才能再跳，空中可以再跳一次。
    /// 站在地上的等波快到了才跳；人還在空中、下一圈又快到了，來得及就落地再跳，來不及就二段跳
    fn hop(&self, bot: &mut Bot, hurt: bool, clock: f64, secs: f64, rng: &mut Rng) {
        /// 波的前緣還有幾秒到的時候起跳；要比震波高出多少才算過得去
        const LEAD: f64 = 0.2;
        const MARGIN: f64 = 0.1;
        /// 跳得過的機會打幾折：從身邊擴出來的波（掌擊的震波）來得急；兩道波差不多同時到、自己血少的時候會手忙腳亂。
        /// 這三個數字是照改版前電腦被震波打中的比例調的（以前是起跳的時機算不準才被打中，現在算得準、跳得又比較高，
        /// 不打折的話電腦幾乎不會被震波打到，困難的單人會變得太簡單）
        const NEAR: f64 = 0.85;
        const CROWD: f64 = 0.35;
        const HURT: f64 = 0.8;
        /// 兩道波的前緣相隔不到幾秒算差不多同時到
        const SQUEEZE: f64 = 0.5;
        bot.y = (bot.y + bot.vy * secs - 0.5 * GRAVITY * secs * secs).max(0.0);
        bot.vy -= GRAVITY * secs;
        if bot.y <= 0.0 {
            bot.vy = 0.0;
            bot.air_jump = true;
        }
        self.leap(bot, hurt, clock, rng);
        // 還沒處理的波：(id, 前緣還有幾秒掃到腳下, 後緣還有幾秒（多留一點）, 是不是從身邊擴出來的：
        // 圓心離自己不到 16.5 公尺，掌擊的震波最遠擴到 16 公尺)
        let mut waves: Vec<(u32, f64, f64, bool)> = Vec::new();
        for zone in &self.zones {
            let Shape::Ring { x, z, v, w, max } = &zone.shape else { continue };
            if clock < zone.t1 || bot.rings.contains(&zone.id) {
                continue;
            }
            let (ox, oz) = (bot.x - x, bot.z - z);
            let d = ox.hypot(oz);
            let r = v * (clock - zone.t1) / 1000.0;
            if d < r - w / 2.0 - 1.0 {
                // 已經掃過去了
                bot.rings.push(zone.id);
                continue;
            }
            // 波靠近的速度（自己也在動）；擴不到這裡、追不上的先不管
            let closing = v - (ox * bot.vx + oz * bot.vz) / d.max(0.001);
            if d > *max || closing < 1.0 {
                continue;
            }
            let front = ((d - r - w / 2.0) / closing).max(0.0);
            let back = (d - r + w / 2.0) / closing + 0.1;
            waves.push((zone.id, front, back, d < 16.5));
        }
        for &(id, front, back, near) in &waves {
            // 從現在的高度用 vy 的速度往上，整圈掃過去的這段時間都夠高嗎
            let y = bot.y;
            let clears = |vy: f64| {
                let height = |t: f64| y + vy * t - 0.5 * GRAVITY * t * t;
                height(front) >= RING_CLEAR + MARGIN && height(back) >= RING_CLEAR + MARGIN
            };
            let vy = if y <= 0.0 {
                if front > LEAD {
                    continue;
                }
                JUMP
            } else if clears(bot.vy) {
                // 照現在的弧線就過得去
                bot.rings.push(id);
                continue;
            } else {
                // 來得及落地再跳，或是現在二段跳還過不去：晚一點再看
                let land = (bot.vy + (bot.vy * bot.vy + 2.0 * GRAVITY * y).sqrt()) / GRAVITY;
                if front >= land + LEAD || !bot.air_jump || !clears(JUMP2) {
                    continue;
                }
                JUMP2
            };
            bot.rings.push(id);
            // 偶爾會漏掉；來得急的、半秒內還有另一道波要到的、自己血少的時候更常漏
            let crowd = waves.iter().any(|o| !bot.rings.contains(&o.0) && (o.1 - front).abs() < SQUEEZE);
            let chance = (0.55 + 0.4 * bot.skill)
                * if near { NEAR } else { 1.0 }
                * if crowd { CROWD } else { 1.0 }
                * if hurt { HURT } else { 1.0 };
            if rng.chance(chance) {
                if y <= 0.0 {
                    bot.y = 0.01;
                } else {
                    bot.air_jump = false;
                }
                bot.vy = vy;
            }
        }
    }

    /// 電腦走位、出手；回傳想放的招式（第幾招）
    fn steer(&self, seat: usize, bot: &mut Bot, clock: f64, dt: f64, rng: &mut Rng) -> Vec<usize> {
        let me = &self.heroes[seat];
        let secs = dt / 1000.0;
        let dist = bot.x.hypot(bot.z).max(0.001);
        let mut casts: Vec<usize> = Vec::new();
        self.hop(bot, me.hp < me.max_hp * 0.6, clock, secs, rng);
        // 要去哪裡
        let orbit_r = match me.class {
            Class::Pyro => 25.0,
            Class::Cryo => 20.5,
            Class::Storm => 18.0,
            Class::Lumen => 29.0,
        };
        let mut goal: Option<(f64, f64)> = None;
        let mut hurry = false;
        bot.reviving = false;
        let in_danger = self.danger(bot.x, bot.z, clock);
        let dance = self.dance(seat, bot, clock, rng);
        if let Some((to, dash)) = dance {
            // 參商才有的：被光追著跑、站到兩尊中間、迎著掌心衝
            goal = Some(to);
            hurry = true;
            bot.noticed = None;
            if dash && me.dashes >= 1.0 {
                bot.dash_until = clock + 260.0;
            }
        } else if in_danger {
            let noticed = *bot.noticed.get_or_insert(clock);
            // 反應要一點時間
            if clock - noticed >= 420.0 - 260.0 * bot.skill {
                hurry = true;
                let mut best: Option<(f64, f64, f64)> = None;
                let consider = |px: f64, pz: f64, best: &mut Option<(f64, f64, f64)>| {
                    let d = px.hypot(pz);
                    if !(9.0..=ARENA - 2.0).contains(&d)
                        || self.danger(px, pz, clock)
                        || self.walled(bot.x, bot.z, px, pz, clock)
                    {
                        return;
                    }
                    let cost = (px - bot.x).hypot(pz - bot.z);
                    if best.is_none_or(|b| cost < b.2) {
                        *best = Some((px, pz, cost));
                    }
                };
                for zone in &self.zones {
                    match &zone.shape {
                        Shape::Nova { safe } => {
                            for s in safe {
                                consider(s[0], s[1], &mut best);
                            }
                        }
                        // 燈在哪裡就往哪裡去（場上還燒著別的東西也一樣，沒躲進去更痛）
                        Shape::Lamp { x, z, .. } if !zone.done => {
                            best = Some((*x, *z, (x - bot.x).hypot(z - bot.z)));
                            break;
                        }
                        _ => {}
                    }
                }
                for k in 0..16 {
                    let a = TAU * f64::from(k) / 16.0;
                    for step in [3.0, 6.0, 10.0, 15.0, 22.0] {
                        consider(bot.x + step * a.sin(), bot.z + step * a.cos(), &mut best);
                    }
                }
                goal = Some(best.map_or((bot.x / dist * 36.0, bot.z / dist * 36.0), |b| (b.0, b.1)));
            }
        } else {
            bot.noticed = None;
        }
        if goal.is_none() && !in_danger {
            // 救人：離他最近的那個電腦去
            let fallen = (0..self.heroes.len())
                .filter(|&s| {
                    s != seat && self.heroes[s].down && self.heroes[s].rise_at.is_none_or(|at| at - clock > 2500.0)
                })
                .min_by(|&a, &b| {
                    let d = |s: usize| (self.heroes[s].state[X] - bot.x).hypot(self.heroes[s].state[Z] - bot.z);
                    d(a).total_cmp(&d(b))
                });
            if let Some(s) = fallen {
                let (fx, fz) = self.heroes[s].pos();
                if !self.danger(fx, fz, clock) {
                    if (fx - bot.x).hypot(fz - bot.z) <= REVIVE_REACH - 0.8 {
                        bot.reviving = true;
                        goal = Some((bot.x, bot.z));
                    } else {
                        goal = Some((fx, fz));
                        hurry = true;
                    }
                }
            }
        }
        if goal.is_none() && !in_danger && me.hp < me.max_hp * 0.6 {
            // 血少了去撿星露
            goal = self
                .fields
                .iter()
                .filter(|f| f.kind == FieldKind::Dew && !self.danger(f.x, f.z, clock))
                .min_by(|a, b| (a.x - bot.x).hypot(a.z - bot.z).total_cmp(&(b.x - bot.x).hypot(b.z - bot.z)))
                .map(|f| (f.x, f.z));
        }
        if goal.is_none() && !in_danger {
            // 繞著 boss 走，保持自己流派習慣的距離
            if clock >= bot.turn_at {
                bot.turn_at = clock + rng.range(2500.0, 7000.0);
                if rng.chance(0.5) {
                    bot.orbit = -bot.orbit;
                }
            }
            let a = bot.x.atan2(bot.z) + bot.orbit * 0.18;
            let (gx, gz) = (orbit_r * a.sin(), orbit_r * a.cos());
            if !self.danger(gx, gz, clock) && !self.walled(bot.x, bot.z, gx, gz, clock) {
                goal = Some((gx, gz));
            } else {
                bot.orbit = -bot.orbit;
            }
        }
        // 走過去
        let (gx, gz) = goal.unwrap_or((bot.x, bot.z));
        let (dx, dz) = (gx - bot.x, gz - bot.z);
        let far = dx.hypot(dz);
        let dashing = clock < bot.dash_until;
        let speed = if dashing {
            24.0
        } else if hurry {
            7.4
        } else {
            3.6
        };
        if far > 0.25 && !bot.reviving {
            (bot.vx, bot.vz) = (dx / far * speed, dz / far * speed);
            bot.yaw = dx.atan2(dz);
        } else {
            (bot.vx, bot.vz) = (0.0, 0.0);
            bot.yaw = (-bot.x).atan2(-bot.z);
        }
        // 來不及走出去就衝刺
        if hurry
            && in_danger
            && dance.is_none()
            && !dashing
            && far > 3.5
            && me.dashes >= 1.0
            && rng.chance(0.25 + 0.5 * bot.skill)
        {
            let soon = self.zones.iter().any(|z| !z.done && z.t1 - clock < 700.0 && z.t1 > clock)
                || self
                    .zones
                    .iter()
                    .any(|z| matches!(z.shape, Shape::Beam { .. } | Shape::Spokes { .. }) && clock >= z.t1 - 300.0);
            if soon {
                bot.dash_until = clock + 260.0;
            }
        }
        bot.x += bot.vx * secs;
        bot.z += bot.vz * secs;
        // 不要走進 boss 身體裡、不要走出場地
        if self.twins.is_some() {
            (bot.x, bot.z) = self.shove(bot.x, bot.z, clock);
        }
        let d = bot.x.hypot(bot.z).max(0.001);
        let k = d.clamp(8.5, ARENA - 1.0) / d;
        (bot.x, bot.z) = (bot.x * k, bot.z * k);
        // 出手
        if !self.vulnerable(clock) || bot.reviving {
            return casts;
        }
        if clock >= bot.next_primary && !dashing {
            let cd = me.class.spell(0).cd;
            bot.next_primary = clock + cd * rng.range(1.15, 1.6);
            casts.push(0);
        }
        if clock >= bot.next_skill {
            bot.next_skill = clock + rng.range(500.0, 1100.0);
            // 技能：伺服器肯收就放（冷卻過了九成）；大招等冷卻整個過完（隊伍列表上那一條滿了）才放
            let ready = |slot: usize| if slot == 3 { me.cooling(3, clock) <= 0.0 } else { me.castable(slot, clock) };
            let hurt = self.heroes.iter().filter(|h| !h.down && h.hp < h.max_hp * 0.65).count();
            let fallen =
                self.heroes.iter().filter(|h| h.down && h.rise_at.is_none_or(|at| at - clock > 2000.0)).count();
            let threatened = self
                .zones
                .iter()
                .any(|z| !z.done && matches!(z.shape, Shape::Nova { .. } | Shape::Sector { .. } | Shape::Lamp { .. }));
            let pick = match me.class {
                // 隕火、炎龍捲好了就丟在 boss 身上
                Class::Pyro => [1, 2].into_iter().find(|&s| ready(s)),
                Class::Cryo => {
                    if ready(2) && (me.hp < me.max_hp * 0.6 || threatened) {
                        Some(2)
                    } else {
                        ready(1).then_some(1)
                    }
                }
                Class::Storm => [2, 1].into_iter().find(|&s| ready(s)),
                Class::Lumen => {
                    if ready(1) && hurt > 0 {
                        Some(1)
                    } else if ready(2) && (hurt > 1 || threatened) {
                        Some(2)
                    } else {
                        None
                    }
                }
            };
            if let Some(slot) = pick {
                casts.push(slot);
            }
            // 大招冷卻好了：等 boss 癱瘓（等太久就直接放）；聖裁會把倒下的人拉起來，有人倒下就馬上放
            if ready(3) {
                let since = *bot.ult_since.get_or_insert(clock);
                let now = self.staggered()
                    || self.boss.exposed
                    || clock - since > 9000.0
                    || (me.class == Class::Lumen && fallen > 0);
                if now {
                    bot.ult_since = None;
                    casts.push(3);
                }
            }
        }
        casts
    }

    fn drive_bots(&mut self, clock: f64, dt: f64, ctx: &mut Ctx) {
        for seat in 0..self.heroes.len() {
            let Some(mut bot) = self.heroes[seat].bot.take() else { continue };
            let casts = if self.heroes[seat].down || clock < 0.0 {
                (bot.vx, bot.vz, bot.reviving, bot.noticed) = (0.0, 0.0, false, None);
                Vec::new()
            } else {
                self.steer(seat, &mut bot, clock, dt, ctx.rng)
            };
            let dashing = clock < bot.dash_until && !self.heroes[seat].down;
            let aim_yaw = (-bot.x).atan2(-bot.z);
            let aim_pitch = (CORE_Y - 1.5).atan2(bot.x.hypot(bot.z));
            let flags =
                u32::from(bot.y <= 0.0) | if dashing { F_DASH } else { 0 } | if bot.reviving { F_REVIVE } else { 0 };
            let state =
                [clock, bot.x, bot.y, bot.z, bot.vx, bot.vy, bot.vz, bot.yaw, aim_yaw, aim_pitch, f64::from(flags)];
            let skill = bot.skill;
            let (x, z) = (bot.x, bot.z);
            let mut next_cast = bot.next_cast;
            self.heroes[seat].bot = Some(bot);
            if !self.heroes[seat].down {
                self.store(seat, state.map(r3), clock);
            }
            for slot in casts {
                next_cast += 1;
                let id = next_cast;
                // 瞄 boss：露出核心時瞄核心，不然大多打身體，偶爾打頭、打手
                let roll = ctx.rng.range(0.0, 1.0);
                let part = if self.twins.is_some() {
                    self.bot_aim(skill, clock, ctx.rng)
                } else if self.boss.exposed && roll < 0.35 + 0.4 * skill {
                    PART_CORE
                } else if roll < 0.15 {
                    PART_HEAD
                } else if roll < 0.27 {
                    PART_HAND_L + self.boss.hand
                } else {
                    PART_BODY
                };
                // 有星屑的話普通攻擊、隕火、冰槍先打最近的那顆，其他的（炎龍捲、大招…）照樣對著 boss
                let add = self
                    .adds
                    .iter()
                    .min_by(|a, b| (a.x - x).hypot(a.z - z).total_cmp(&(b.x - x).hypot(b.z - z)))
                    .filter(|_| slot == 0 || (slot == 1 && self.heroes[seat].class != Class::Lumen))
                    .map(|a| (a.id, a.x, a.z));
                let (tx, ty, tz) = match (add, part) {
                    (Some((_, ax, az)), _) => (ax, 1.6, az),
                    (None, PART_HEAD) => (0.0, HEAD_Y, 0.0),
                    _ => (0.0, CORE_Y, 0.0),
                };
                let o = [x, 1.7, z];
                let len = (tx - x).hypot(tz - z).hypot(ty - 1.7).max(0.001);
                let dir = [(tx - x) / len, (ty - 1.7) / len, (tz - z) / len];
                let p = Some([tx, 0.0, tz]);
                if let Some(bot) = &mut self.heroes[seat].bot {
                    bot.aim = part;
                }
                if !self.cast(seat, slot, id, o, dir, p, clock, ctx) {
                    continue;
                }
                let spec = self.heroes[seat].class.spell(slot);
                // 飛過去要一點時間；偶爾打歪
                if spec.hits == 1 && ctx.rng.chance(0.7 + 0.25 * skill) {
                    self.bot_hits.push(BotHit {
                        at: clock + len / 60.0 * 1000.0,
                        seat,
                        id,
                        part,
                        add: add.map(|a| a.0),
                    });
                }
            }
            if let Some(bot) = &mut self.heroes[seat].bot {
                bot.next_cast = next_cast;
            }
        }
    }
}

impl PartyGame for Raid {
    const ID: &'static str = "raid";
    const MIN_PLAYERS: usize = 1;
    const MAX_PLAYERS: usize = MAX_SEATS;
    const MAX_BOTS: usize = MAX_SEATS - 1;
    /// boss 推進、合併轉送狀態的間隔
    const TICK: Duration = Duration::from_millis(50);
    /// 狀態每秒 20 則，加上施法（最快的普通攻擊一秒一發多）、打中、對時、聊天
    const MSGS_PER_SEC: u32 = 60;
    const MAX_FRAME_BYTES: usize = 4 * 1024;

    type Options = Options;
    type Action = Action;

    fn rooms(state: &AppState) -> &Arc<Parties<Self>> {
        &state.raid
    }

    fn start(options: &Options, previous: Option<&Self>, ctx: &mut Ctx) -> Self {
        let n = ctx.seats.len();
        let select_until = ctx.now + SELECT;
        let souls = options.difficulty.souls(n == 1);
        let heroes: Vec<Hero> = ctx
            .seats
            .iter()
            .enumerate()
            .map(|(s, info)| {
                // 流派沿用上一局選的
                let last = previous.and_then(|p| p.pids.iter().position(|&q| q == info.pid).map(|i| p.heroes[i].class));
                let mut hero = Hero::new(last.unwrap_or(Class::Pyro), souls, spawn(s, n));
                if info.bot {
                    let (x, z) = spawn(s, n);
                    hero.bot = Some(Bot {
                        x,
                        z,
                        y: 0.0,
                        vx: 0.0,
                        vy: 0.0,
                        vz: 0.0,
                        yaw: PI,
                        orbit: if ctx.rng.chance(0.5) { 1.0 } else { -1.0 },
                        turn_at: 0.0,
                        noticed: None,
                        next_primary: ctx.rng.range(1200.0, 2400.0),
                        next_skill: ctx.rng.range(3000.0, 6000.0),
                        ult_since: None,
                        dash_until: 0.0,
                        reviving: false,
                        dare: None,
                        rings: Vec::new(),
                        air_jump: true,
                        aim: PART_BODY,
                        skill: ctx.rng.range(0.55, 0.9),
                        next_cast: 0,
                    });
                }
                hero
            })
            .collect();
        let max_hp = (options.boss.hp() * PARTY_HP[n - 1] * options.difficulty.hp()).round();
        ctx.system(
            To::All,
            format!(
                "{}：{} 秒內選好流派，大家都準備好就開始！",
                if options.dummy { "木樁模式" } else { "新的討伐" },
                SELECT.as_secs()
            ),
        );
        ctx.changed();
        Self {
            game: previous.map_or(1, |p| p.game + 1),
            options: options.clone(),
            pids: ctx.seats.iter().map(|s| s.pid).collect(),
            ready: ctx.seats.iter().map(|s| s.bot).collect(),
            heroes,
            select_until: Some(select_until),
            go: select_until + COUNTDOWN,
            ended: None,
            won: false,
            boss: Boss {
                hp: max_hp,
                max_hp,
                yaw: 0.0,
                phase: 1,
                mode: Mode::Intro,
                until: 0.0,
                atk: None,
                stagger: 0.0,
                stagger_max: STAGGER * PARTY_STAGGER[n - 1],
                stagger_lock: 0.0,
                exposed: false,
                immune_until: 0.0,
                target: None,
                last: None,
                shift: false,
                adds_at: 0.0,
                hand: 0,
                burn_until: 0.0,
                burn_by: 0,
                burn_next: 0.0,
                chill_until: 0.0,
                shock_until: 0.0,
                vuln_until: 0.0,
                slow_until: 0.0,
                react_at: 0.0,
                resonate_at: 0.0,
                mark: None,
            },
            twins: (options.boss == Foe::Twins).then(|| Twins::new(max_hp)),
            zones: Vec::new(),
            adds: Vec::new(),
            fields: Vec::new(),
            next_id: 0,
            next_dew: 15_000.0,
            bot_hits: Vec::new(),
            clears: previous.map(|p| p.clears.clone()).unwrap_or_default(),
            best: previous.map(|p| p.best.clone()).unwrap_or_default(),
            staggers: 0,
            last_tick: 0.0,
            hp_sent: Vec::new(),
            dealt: Vec::new(),
            hurts: Vec::new(),
            heals: Vec::new(),
        }
    }

    fn act(&mut self, seat: usize, action: Action, ctx: &mut Ctx) -> Result<(), String> {
        if self.ended.is_some() {
            ctx.quiet();
            return Ok(());
        }
        let selecting = self.select_until.is_some();
        let clock = self.clock(ctx.now);
        match action {
            Action::Class { class } => {
                if !selecting {
                    if !self.options.dummy {
                        return Err("已經開打了，這局不能換流派".into());
                    }
                    // 木樁模式開打後也能換：舊流派放在場上的東西一起收掉
                    let h = &mut self.heroes[seat];
                    if h.class != class && !h.down && clock - h.tool_at >= TOOL_EVERY {
                        h.tool_at = clock;
                        h.swap_class(class);
                        self.fields.retain(|f| f.seat != seat || f.kind == FieldKind::Dew);
                        ctx.changed();
                    } else {
                        ctx.quiet();
                    }
                    return Ok(());
                }
                if self.ready[seat] {
                    return Err("已經按了準備好，不能再換".into());
                }
                self.heroes[seat].set_class(class);
                ctx.changed();
                Ok(())
            }
            Action::Reset => {
                if !self.options.dummy {
                    return Err("只有木樁模式可以把冷卻歸零".into());
                }
                // 還在飛的招式不動，只是四招都可以再放；大招那一條（`tick` 的 hp）下一個 tick 自己會更新
                ctx.quiet();
                let h = &mut self.heroes[seat];
                if !selecting && clock - h.tool_at >= TOOL_EVERY {
                    h.tool_at = clock;
                    h.cast_at = [f64::NEG_INFINITY; 4];
                }
                Ok(())
            }
            Action::Ready => {
                if selecting && !self.ready[seat] {
                    self.ready[seat] = true;
                    ctx.changed();
                    self.check_select(ctx);
                } else {
                    ctx.quiet();
                }
                Ok(())
            }
            Action::Ping { t } => {
                ctx.quiet();
                ctx.emit(To::Seat(seat), json!({ "type": "pong", "t": t, "clock": clock.round() }));
                Ok(())
            }
            Action::State { d } => {
                ctx.quiet();
                if !selecting && let Some(d) = d {
                    self.store(seat, d, clock);
                }
                Ok(())
            }
            Action::Cast { slot, id, o, dir, p } => {
                ctx.quiet();
                if self.running(ctx.now) {
                    self.cast(seat, slot, id, o, dir, p, clock, ctx);
                }
                Ok(())
            }
            Action::Hit { hits } => {
                ctx.quiet();
                if self.running(ctx.now) {
                    for hit in hits.iter().take(MAX_HITS) {
                        self.hit(seat, hit, clock, ctx);
                        if self.ended.is_some() {
                            break;
                        }
                    }
                }
                Ok(())
            }
        }
    }

    fn tick(&mut self, ctx: &mut Ctx) {
        if self.ended.is_some() {
            return;
        }
        if self.select_until.is_some() {
            self.check_select(ctx);
            return;
        }
        let clock = self.clock(ctx.now);
        let dt = (clock - self.last_tick).clamp(0.0, 250.0);
        self.last_tick = clock;
        self.drive_bots(clock, dt, ctx);
        if clock >= 0.0 {
            // 電腦放出去的招式飛到了
            let mut i = 0;
            while i < self.bot_hits.len() && self.ended.is_none() {
                if clock >= self.bot_hits[i].at {
                    let h = self.bot_hits.swap_remove(i);
                    self.hit(h.seat, &HitReport { id: h.id, part: h.part, add: h.add }, clock, ctx);
                } else {
                    i += 1;
                }
            }
            if self.ended.is_none() {
                self.advance_boss(clock, dt, ctx);
                self.resolve_zones(clock, ctx);
                self.run_fields(clock, ctx);
            }
            if self.ended.is_none() {
                self.run_adds(clock, ctx);
                self.upkeep(clock, dt, ctx);
            }
            if self.ended.is_none() {
                // 所有人都倒下、也沒有人等著自己爬起來：輸了
                let hope = self.heroes.iter().any(|h| !h.down || h.rise_at.is_some());
                if !hope {
                    self.end(false, clock, ctx);
                } else if clock >= LIMIT && !self.options.dummy {
                    ctx.system(To::All, "時間到，星穹崩落了…");
                    self.end(false, clock, ctx);
                }
            }
        }
        // 這段時間有更新的角色、boss 的血和這段時間的傷害合併成一則
        let rows: Vec<Value> = self
            .heroes
            .iter_mut()
            .enumerate()
            .filter(|(_, h)| h.fresh)
            .map(|(seat, h)| {
                h.fresh = false;
                let mut row = Vec::with_capacity(STATE_LEN + 1);
                row.push(json!(seat));
                row.extend(h.state.iter().map(|v| json!(v)));
                Value::Array(row)
            })
            .collect();
        let mut event = json!({
            "type": "tick",
            "c": clock.round(),
            "m": rows,
            "b": [self.boss.hp.round(), r1(self.boss.stagger), r3(self.boss.yaw)],
        });
        // 每個人的 [血, 護盾, 大招準備好幾成]：和上次送的有不一樣才放進去
        let hp: Vec<[f64; 3]> = self
            .heroes
            .iter()
            .map(|h| [h.hp.round(), if clock < h.shield_until { h.shield.round() } else { 0.0 }, h.ult(clock)])
            .collect();
        if hp != self.hp_sent {
            event["hp"] = json!(hp);
            self.hp_sent = hp;
        }
        if !self.dealt.is_empty() {
            event["d"] = json!(std::mem::take(&mut self.dealt));
        }
        if !self.hurts.is_empty() {
            event["h"] = json!(std::mem::take(&mut self.hurts));
        }
        if !self.heals.is_empty() {
            event["heal"] = json!(std::mem::take(&mut self.heals));
        }
        let reviving: Vec<Value> = self
            .heroes
            .iter()
            .enumerate()
            .filter(|(_, h)| h.down && h.revive > 0.0)
            .map(|(s, h)| json!([s, r2(h.revive)]))
            .collect();
        if !reviving.is_empty() {
            event["rv"] = json!(reviving);
        }
        // 追著人跑的光點現在在哪裡：[危險區的 id, x, z]
        let spots: Vec<Value> = self
            .zones
            .iter()
            .filter(|z| clock < z.t2)
            .filter_map(|zone| match zone.shape {
                Shape::Spot { x, z, .. } => Some(json!([zone.id, r2(x), r2(z)])),
                _ => None,
            })
            .collect();
        if !spots.is_empty() {
            event["s"] = json!(spots);
        }
        ctx.emit(To::All, event);
    }

    fn presence(&mut self, _seat: usize, online: bool, ctx: &mut Ctx) {
        if self.select_until.is_some() && !online {
            self.check_select(ctx);
        }
        ctx.changed();
    }

    fn view(&self, seat: Option<usize>, now: Instant) -> Value {
        let clock = self.ended.unwrap_or_else(|| self.clock(now));
        let players: Vec<Value> = self
            .heroes
            .iter()
            .enumerate()
            .map(|(s, h)| {
                let mut row = json!({
                    "cls": h.class,
                    "hp": h.hp.round(),
                    "maxHp": h.max_hp,
                    "shield": if clock < h.shield_until { h.shield.round() } else { 0.0 },
                    "down": h.down,
                    "souls": h.souls,
                    // 還有幾毫秒用魂火爬起來（沒有魂火是 null）
                    "riseIn": h.rise_at.map(|at| (at - clock).max(0.0).round()),
                    // 大招準備好幾成（0～100）：照用戶端的冷卻算，100 是用戶端也可以放了
                    "ult": h.ult(clock),
                    "bot": h.bot.is_some(),
                    "damage": h.damage.round(),
                    "healing": h.healing.round(),
                    "taken": h.taken.round(),
                    "downs": h.downs,
                    "revives": h.revives,
                    "reactions": h.reactions,
                    "clears": self.clears.get(&self.pids[s]).copied().unwrap_or(0),
                });
                // 只給自己：四招照用戶端的冷卻各還要等幾毫秒（0 是好了），重新整理頁面後從這裡接回冷卻
                if seat == Some(s) {
                    row["cd"] = json!([0, 1, 2, 3].map(|slot| h.cooling(slot, clock).round()));
                }
                row
            })
            .collect();
        let b = &self.boss;
        // 倒數時的比賽時間是負的，「從來沒有」（0）不能算成還剩幾秒
        let left = |until: f64| if until > clock.max(0.0) { json!((until - clock).round()) } else { Value::Null };
        let attack = |a: &Attack| {
            json!({
                "id": a.id, "kind": a.kind, "t0": a.t0.round(), "t1": a.t1.round(), "w": r3(a.w),
                "target": a.target, "yaw": r3(a.yaw), "x": r2(a.x), "z": r2(a.z), "hand": a.hand, "ok": a.ok,
            })
        };
        json!({
            "game": self.game,
            // 打的是哪一隻
            "foe": self.options.boss,
            "difficulty": self.options.difficulty,
            "dummy": self.options.dummy,
            "startsIn": self.go.saturating_duration_since(now).as_millis() as u64,
            // 伺服器現在的比賽時間（毫秒，開打前是負的）；結算後停在結算的時間
            "clock": clock.round(),
            "limit": LIMIT,
            "ended": self.ended.is_some(),
            "won": self.won,
            // 這個房間打這一隻最快的一次
            "best": self.best.get(&self.options.boss).map(|b| b.round()),
            "staggers": self.staggers,
            "you": seat,
            // 自己最後送出的狀態：重新整理頁面後從這裡接著打
            "resume": seat.map(|s| self.heroes[s].state),
            "players": players,
            "select": self.select_until.map(|until| json!({
                "endsIn": until.saturating_duration_since(now).as_millis() as u64,
                "ready": self.ready,
            })),
            "boss": {
                "hp": b.hp.round(),
                "maxHp": b.max_hp,
                "phase": b.phase,
                "stagger": r1(b.stagger),
                "staggerMax": b.stagger_max,
                // 癱瘓到什麼時候（比賽時間）；沒癱瘓是 null
                "staggerUntil": (b.mode == Mode::Stagger).then_some(b.until.round()),
                "exposed": b.exposed,
                "immune": clock < b.immune_until || clock < 0.0,
                "target": b.target,
                "atk": b.atk.as_ref().map(attack),
                // 參商才有：另一尊同時在出的那一招、祂們自己的狀態
                "side": self.twins.as_ref().and_then(|t| t.side.as_ref()).map(attack),
                "twins": self.twins.as_ref().map(|t| {
                    let (chest, star) = self.weak(clock);
                    t.json(chest, star)
                }),
                // 身上的元素印記、狀態還剩幾毫秒
                "burn": left(b.burn_until),
                "chill": left(b.chill_until),
                "shock": left(b.shock_until),
                "vuln": left(b.vuln_until),
                "slow": left(b.slow_until),
                "mark": b.mark.as_ref().map(|m| (m.until - clock).max(0.0).round()),
            },
            "zones": self.zones.iter().map(Zone::json).collect::<Vec<_>>(),
            "adds": self.adds.iter().map(|a| json!({
                "id": a.id, "x": r2(a.x), "z": r2(a.z), "hp": a.hp, "maxHp": a.max_hp, "t0": a.t0.round(), "boom": a.boom.round(),
            })).collect::<Vec<_>>(),
            "fields": self.fields.iter().map(|f| json!({
                "id": f.id, "k": f.kind, "seat": f.seat, "x": r2(f.x), "z": r2(f.z), "r": f.r,
                "t0": f.t0.round(), "t1": f.t1.round(),
            })).collect::<Vec<_>>(),
        })
    }

    fn finished(&self) -> bool {
        self.ended.is_some()
    }

    fn bot_name(n: usize) -> String {
        const NAMES: [&str; 8] = ["星見", "夜鶯", "松雪", "流螢", "朔月", "青嵐", "赤羽", "白露"];
        NAMES[n.saturating_sub(1) % NAMES.len()].to_owned()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::party::{Outbox, SeatInfo, test_ctx};

    /// 前面 `humans` 個真人，後面 `bots` 個電腦
    pub(super) fn mixed(humans: usize, bots: usize) -> Vec<SeatInfo> {
        (0..humans + bots)
            .map(|i| SeatInfo { pid: i as u32 + 1, name: format!("P{i}"), bot: i >= humans, online: true })
            .collect()
    }

    /// 開一局、跳過選流派，現在就是開打的時間；boss 先發呆不出招（要它出招的測試自己把 `until` 調回來）
    fn game(seats: Vec<SeatInfo>, difficulty: Difficulty) -> (Raid, Vec<SeatInfo>, Rng) {
        begin(seats, &Options { difficulty, ..Options::default() })
    }

    pub(super) fn begin(seats: Vec<SeatInfo>, options: &Options) -> (Raid, Vec<SeatInfo>, Rng) {
        let mut rng = Rng::new();
        let mut out = Outbox::default();
        let now = Instant::now();
        let mut g = {
            let mut ctx = test_ctx(now, &mut rng, &seats, &mut out);
            Raid::start(options, None, &mut ctx)
        };
        g.select_until = None;
        g.go = now;
        g.boss.mode = Mode::Idle;
        g.boss.until = f64::MAX;
        g.next_dew = f64::MAX;
        (g, seats, rng)
    }

    pub(super) fn at(g: &Raid, ms: f64) -> Instant {
        g.go + Duration::from_secs_f64(ms / 1000.0)
    }

    pub(super) fn act(g: &mut Raid, seats: &[SeatInfo], rng: &mut Rng, seat: usize, ms: f64, action: Action) -> Outbox {
        let mut out = Outbox::default();
        let mut ctx = test_ctx(at(g, ms), rng, seats, &mut out);
        let _ = g.act(seat, action, &mut ctx);
        out
    }

    pub(super) fn tick(g: &mut Raid, seats: &[SeatInfo], rng: &mut Rng, ms: f64) -> Outbox {
        let mut out = Outbox::default();
        let mut ctx = test_ctx(at(g, ms), rng, seats, &mut out);
        g.tick(&mut ctx);
        out
    }

    /// 站在 (x, z)，旗標 `flags`、離地 `y`
    pub(super) fn state(x: f64, z: f64, y: f64, flags: u32) -> Action {
        let mut d = [0.0; STATE_LEN];
        d[X] = x;
        d[Y] = y;
        d[Z] = z;
        d[FLAGS] = f64::from(flags);
        Action::State { d: Some(d) }
    }

    pub(super) fn cast(slot: usize, id: u32) -> Action {
        Action::Cast { slot, id, o: [0.0, 1.7, 27.0], dir: [0.0, 0.3, -1.0], p: Some([0.0, 0.0, 0.0]) }
    }

    pub(super) fn hit(id: u32, part: u8) -> Action {
        Action::Hit { hits: vec![HitReport { id, part, add: None }] }
    }

    fn circle(g: &mut Raid, x: f64, z: f64, r: f64, t1: f64, dmg: f64) {
        g.zone(0, Shape::Circle { x, z, r }, 0.0, t1, t1, dmg);
    }

    /// 這個流派的普通攻擊打在身體上、沒有任何加成時的傷害
    pub(super) fn primary(class: Class) -> f64 {
        class.spell(0).dmg
    }

    /// 這次送出去的東西裡有沒有施法事件（放成功了才有）
    fn was_cast(out: &Outbox) -> bool {
        out.events().iter().any(|(_, e)| e["type"] == "cast")
    }

    /// 這個 tick 的事件
    pub(super) fn tick_event(out: &Outbox) -> &Value {
        &out.events().iter().rfind(|(_, e)| e["type"] == "tick").unwrap().1
    }

    #[test]
    fn the_spell_table_matches_the_client() {
        // 用戶端 `spec.ts` 的冷卻（毫秒）；四招開打時都可以放
        let cooldowns = [
            (Class::Pyro, [1000.0, 9000.0, 12_000.0, 30_000.0]),
            (Class::Cryo, [900.0, 7000.0, 16_000.0, 32_000.0]),
            (Class::Storm, [800.0, 6000.0, 12_000.0, 30_000.0]),
            (Class::Lumen, [900.0, 10_000.0, 14_000.0, 40_000.0]),
        ];
        for (class, cds) in cooldowns {
            for (slot, cd) in cds.into_iter().enumerate() {
                assert_eq!(class.spell(slot).cd, cd, "{class:?} {slot}");
            }
            // 普通攻擊是一發一發很重的，不是連發
            let shot = class.spell(0);
            assert!(shot.hits == 1 && shot.dmg >= 80.0 && shot.cd >= 700.0, "{class:?}");
        }
        let (mut g, seats, mut rng) = game(mixed(1, 0), Difficulty::Normal);
        for slot in 0..4 {
            assert!(was_cast(&act(&mut g, &seats, &mut rng, 0, 0.0, cast(slot, slot as u32 + 1))), "第 {slot} 招");
        }
        // 飛得最慢的炎彈（每秒 55 公尺）也來得及從場地這一頭飛到另一頭
        assert!(Class::Pyro.spell(0).life / 1000.0 * 55.0 > 2.0 * ARENA);
        assert!(Class::Cryo.spell(0).life / 1000.0 * 75.0 > 2.0 * ARENA);
        assert!(Class::Cryo.spell(1).life / 1000.0 * 62.0 > 2.0 * ARENA);
        assert!(Class::Lumen.spell(0).life / 1000.0 * 60.0 > 2.0 * ARENA);
    }

    #[test]
    fn bolts_need_a_cast_and_respect_the_cooldown() {
        let (mut g, seats, mut rng) = game(mixed(1, 0), Difficulty::Normal);
        let (full, bolt) = (g.boss.hp, primary(Class::Pyro));
        // 沒放過的招式打中不算
        act(&mut g, &seats, &mut rng, 0, 100.0, hit(9, PART_BODY));
        assert_eq!(g.boss.hp, full);
        assert!(was_cast(&act(&mut g, &seats, &mut rng, 0, 100.0, cast(0, 1))));
        // 冷卻還沒好的那一發不算（炎彈一秒一發）
        assert!(!was_cast(&act(&mut g, &seats, &mut rng, 0, 900.0, cast(0, 2))));
        act(&mut g, &seats, &mut rng, 0, 950.0, hit(1, PART_BODY));
        act(&mut g, &seats, &mut rng, 0, 950.0, hit(2, PART_BODY));
        assert_eq!(g.boss.hp, full - bolt);
        // 同一發只能打中一次
        act(&mut g, &seats, &mut rng, 0, 990.0, hit(1, PART_BODY));
        assert_eq!(g.boss.hp, full - bolt);
        // 冷卻過了九成伺服器就收（用戶端自己數滿一秒才放得出來），可是太久以前放的打中也不算
        assert!(was_cast(&act(&mut g, &seats, &mut rng, 0, 1050.0, cast(0, 3))));
        act(&mut g, &seats, &mut rng, 0, 9000.0, hit(3, PART_BODY));
        assert_eq!(g.boss.hp, full - bolt);
        assert_eq!(g.heroes[0].damage, bolt);
    }

    #[test]
    fn head_and_core_take_more() {
        let (mut g, seats, mut rng) = game(mixed(1, 0), Difficulty::Normal);
        g.heroes[0].set_class(Class::Cryo);
        let (full, shard) = (g.boss.hp, primary(Class::Cryo));
        act(&mut g, &seats, &mut rng, 0, 0.0, cast(0, 1));
        act(&mut g, &seats, &mut rng, 0, 100.0, hit(1, PART_HEAD));
        assert_eq!(g.boss.hp, full - (shard * 1.3).round());
        // 核心沒露出來時當作身體
        let before = g.boss.hp;
        act(&mut g, &seats, &mut rng, 0, 1000.0, cast(0, 2));
        act(&mut g, &seats, &mut rng, 0, 1100.0, hit(2, PART_CORE));
        assert_eq!(g.boss.hp, before - shard);
        // 露出來了是兩倍
        g.boss.exposed = true;
        let before = g.boss.hp;
        act(&mut g, &seats, &mut rng, 0, 2000.0, cast(0, 3));
        let out = act(&mut g, &seats, &mut rng, 0, 2100.0, hit(3, PART_CORE));
        assert_eq!(g.boss.hp, before - shard * 2.0);
        drop(out);
        assert_eq!(g.dealt.last().unwrap()[4], f64::from(MARK_WEAK));
    }

    #[test]
    fn primaries_are_not_charged_any_more() {
        let (mut g, seats, mut rng) = game(mixed(2, 0), Difficulty::Normal);
        let (full, bolt) = (g.boss.hp, primary(Class::Pyro));
        // 舊的用戶端多送一個 charged：多的欄位不理它，打中還是同一個傷害
        let old: Action = serde_json::from_value(json!({
            "type": "cast", "slot": 0, "id": 1, "o": [0, 1.7, 27], "dir": [0, 0.3, -1], "charged": true,
        }))
        .unwrap();
        let out = act(&mut g, &seats, &mut rng, 0, 1000.0, old);
        // 轉給隊友的施法事件也沒有 charged 了
        let (to, event) = &out.events()[0];
        assert!(matches!(to, To::Except(0)));
        assert_eq!(event["type"], "cast");
        assert_eq!((event["seat"].as_u64(), event["slot"].as_u64(), event["id"].as_u64()), (Some(0), Some(0), Some(1)));
        assert!(event.get("charged").is_none());
        act(&mut g, &seats, &mut rng, 0, 1100.0, hit(1, PART_BODY));
        assert_eq!(g.boss.hp, full - bolt);
        // 按著不放也只是照冷卻一發一發打：隔得再久傷害都一樣
        act(&mut g, &seats, &mut rng, 0, 5000.0, cast(0, 2));
        act(&mut g, &seats, &mut rng, 0, 5100.0, hit(2, PART_BODY));
        assert_eq!(g.boss.hp, full - bolt * 2.0);
    }

    #[test]
    fn every_second_arrow_and_arc_is_a_crit() {
        let (mut g, seats, mut rng) = game(mixed(2, 0), Difficulty::Normal);
        g.heroes[0].set_class(Class::Lumen);
        g.heroes[1].set_class(Class::Storm);
        g.heroes[1].hp = 40.0;
        let (arrow, arc) = (primary(Class::Lumen), primary(Class::Storm));
        // 放一發、打中身體，回傳扣了 boss 多少血
        let shoot = |g: &mut Raid, rng: &mut Rng, seat: usize, ms: f64, id: u32| {
            let before = g.boss.hp;
            act(g, &seats, rng, seat, ms, cast(0, id));
            act(g, &seats, rng, seat, ms + 50.0, hit(id, PART_BODY));
            before - g.boss.hp
        };
        // 光矢：每兩發一次聖光，打中都替血最少的隊友補血
        assert_eq!(shoot(&mut g, &mut rng, 0, 0.0, 1), arrow);
        assert_eq!(g.heroes[1].hp, 40.0 + ARROW_HEAL);
        assert_eq!(shoot(&mut g, &mut rng, 0, 1000.0, 2), (arrow * CRIT).round());
        assert_eq!(g.dealt.last().unwrap()[4], f64::from(MARK_CRIT));
        assert_eq!(g.heroes[1].hp, 40.0 + ARROW_HEAL * 2.0);
        assert_eq!(g.heroes[0].healing, ARROW_HEAL * 2.0);
        assert_eq!(shoot(&mut g, &mut rng, 0, 2000.0, 3), arrow);
        // 電弧：每兩下一次落雷
        assert_eq!(shoot(&mut g, &mut rng, 1, 0.0, 1), arc);
        assert_eq!(shoot(&mut g, &mut rng, 1, 1000.0, 2), (arc * CRIT).round());
        // 雷躍之後的兩下必定爆擊，之後照原來的節奏
        assert!(was_cast(&act(&mut g, &seats, &mut rng, 1, 1500.0, cast(1, 3))));
        assert_eq!(shoot(&mut g, &mut rng, 1, 2000.0, 4), (arc * CRIT).round());
        assert_eq!(shoot(&mut g, &mut rng, 1, 3000.0, 5), (arc * CRIT).round());
        assert_eq!(shoot(&mut g, &mut rng, 1, 4000.0, 6), arc);
        assert_eq!(shoot(&mut g, &mut rng, 1, 5000.0, 7), (arc * CRIT).round());
    }

    #[test]
    fn elements_react() {
        let (mut g, seats, mut rng) = game(mixed(2, 0), Difficulty::Normal);
        g.heroes[1].set_class(Class::Cryo);
        let (full, bolt, shard) = (g.boss.hp, primary(Class::Pyro), primary(Class::Cryo));
        act(&mut g, &seats, &mut rng, 0, 0.0, cast(0, 1));
        act(&mut g, &seats, &mut rng, 0, 100.0, hit(1, PART_BODY));
        assert!(g.boss.burn_until > 100.0);
        // 霜打在灼燒的 boss 上：蒸發（1.4 倍），灼燒被消掉、留下霜的印記
        act(&mut g, &seats, &mut rng, 1, 200.0, cast(0, 1));
        act(&mut g, &seats, &mut rng, 1, 300.0, hit(1, PART_BODY));
        assert_eq!(g.boss.hp, full - bolt - (shard * 1.4).round());
        assert_eq!(g.dealt.last().unwrap()[4], f64::from(MARK_VAPOR));
        assert_eq!(g.boss.burn_until, 0.0);
        assert!(g.boss.chill_until > 300.0);
        assert_eq!(g.heroes[1].reactions, 1);
        // 反應有間隔：緊接著的下一發炎彈不會融解
        let before = g.boss.hp;
        act(&mut g, &seats, &mut rng, 0, 1000.0, cast(0, 2));
        act(&mut g, &seats, &mut rng, 0, 1100.0, hit(2, PART_BODY));
        assert_eq!(g.boss.hp, before - bolt);
        // 再下一發就過了間隔：火打在結霜的 boss 上是融解（1.5 倍）
        act(&mut g, &seats, &mut rng, 0, 2000.0, cast(0, 3));
        act(&mut g, &seats, &mut rng, 0, 2100.0, hit(3, PART_BODY));
        assert_eq!(g.boss.hp, before - bolt - (bolt * 1.5).round());
        assert_eq!(g.dealt.last().unwrap()[4], f64::from(MARK_MELT));
        assert_eq!(g.boss.chill_until, 0.0);
        assert_eq!(g.heroes[0].reactions, 1);
    }

    #[test]
    fn zones_hit_whoever_stands_in_them() {
        let (mut g, seats, mut rng) = game(mixed(2, 0), Difficulty::Normal);
        act(&mut g, &seats, &mut rng, 0, 0.0, state(10.0, 10.0, 0.0, 1));
        act(&mut g, &seats, &mut rng, 1, 0.0, state(-20.0, 10.0, 0.0, 1));
        circle(&mut g, 10.0, 10.0, 5.0, 1000.0, 30.0);
        tick(&mut g, &seats, &mut rng, 900.0);
        assert_eq!(g.heroes[0].hp, 100.0);
        let out = tick(&mut g, &seats, &mut rng, 1000.0);
        assert_eq!(g.heroes[0].hp, 70.0);
        assert_eq!(g.heroes[1].hp, 100.0);
        assert_eq!(g.heroes[0].taken, 30.0);
        let event = &out.events().last().unwrap().1;
        assert_eq!(event["type"], "tick");
        assert_eq!(event["h"], json!([[0.0, 30.0]]));
        assert_eq!(event["hp"][0][0], 70.0);
        // 只打一次
        tick(&mut g, &seats, &mut rng, 1050.0);
        assert_eq!(g.heroes[0].hp, 70.0);
    }

    #[test]
    fn dashing_avoids_a_hit_but_only_a_few_times() {
        let (mut g, seats, mut rng) = game(mixed(1, 0), Difficulty::Normal);
        let mut t = 0.0;
        for k in 0..4 {
            act(&mut g, &seats, &mut rng, 0, t, state(10.0, 10.0, 0.0, 1));
            circle(&mut g, 10.0, 10.0, 5.0, t + 200.0, 10.0);
            act(&mut g, &seats, &mut rng, 0, t + 100.0, state(10.0, 10.0, 0.0, 1 | F_DASH));
            tick(&mut g, &seats, &mut rng, t + 200.0);
            // 前三次閃得掉，第四次沒有衝刺次數了
            assert_eq!(g.heroes[0].hp, if k < 3 { 100.0 } else { 90.0 }, "dash {k}");
            t += 400.0;
        }
    }

    #[test]
    fn the_ultimate_dodges_hits_for_a_moment() {
        let (mut g, seats, mut rng) = game(mixed(1, 0), Difficulty::Normal);
        act(&mut g, &seats, &mut rng, 0, 0.0, state(10.0, 10.0, 0.0, 1));
        assert!(was_cast(&act(&mut g, &seats, &mut rng, 0, 100.0, cast(3, 1))));
        // 放下去之後一秒內打不到
        circle(&mut g, 10.0, 10.0, 5.0, 1000.0, 10.0);
        tick(&mut g, &seats, &mut rng, 1000.0);
        assert_eq!(g.heroes[0].hp, 100.0);
        // 過了就打得到
        circle(&mut g, 10.0, 10.0, 5.0, 1200.0, 10.0);
        tick(&mut g, &seats, &mut rng, 1200.0);
        assert_eq!(g.heroes[0].hp, 90.0);
    }

    #[test]
    fn rings_are_jumped_over() {
        let (mut g, seats, mut rng) = game(mixed(2, 0), Difficulty::Normal);
        // 環每秒 10 公尺：1 秒後到 10 公尺的地方
        g.zone(0, Shape::Ring { x: 0.0, z: 0.0, v: 10.0, w: 1.6, max: 30.0 }, 0.0, 0.0, 3000.0, 20.0);
        let mut t = 0.0;
        while t <= 2000.0 {
            // 0 號站著，1 號在環到的時候跳起來
            act(&mut g, &seats, &mut rng, 0, t, state(0.0, 10.0, 0.0, 1));
            let y = if (800.0..=1300.0).contains(&t) { 1.4 } else { 0.0 };
            act(&mut g, &seats, &mut rng, 1, t, state(10.0, 0.0, y, 0));
            tick(&mut g, &seats, &mut rng, t);
            t += 50.0;
        }
        assert_eq!(g.heroes[0].hp, 80.0);
        assert_eq!(g.heroes[1].hp, 100.0);
    }

    #[test]
    fn beams_hit_repeatedly() {
        let (mut g, seats, mut rng) = game(mixed(1, 0), Difficulty::Normal);
        act(&mut g, &seats, &mut rng, 0, 0.0, state(0.0, 15.0, 0.0, 1));
        // 一直對著 +z 的光束（不轉）
        g.zone(0, Shape::Beam { x: 0.0, z: 0.0, yaw0: 0.0, yaw1: 0.0, len: 40.0, w: 1.7 }, 0.0, 100.0, 1000.0, 10.0);
        let mut t = 0.0;
        while t <= 1500.0 {
            tick(&mut g, &seats, &mut rng, t);
            t += 50.0;
        }
        // 0.1～1.0 秒，每 0.25 秒一下
        assert_eq!(g.heroes[0].hp, 60.0);
    }

    #[test]
    fn nova_only_spares_the_sanctuary() {
        let (mut g, seats, mut rng) = game(mixed(2, 0), Difficulty::Normal);
        act(&mut g, &seats, &mut rng, 0, 0.0, state(20.0, 0.0, 0.0, 1));
        // 衝刺也躲不掉
        act(&mut g, &seats, &mut rng, 1, 0.0, state(-20.0, 0.0, 0.0, 1));
        act(&mut g, &seats, &mut rng, 1, 50.0, state(-20.0, 0.0, 0.0, 1 | F_DASH));
        g.zone(0, Shape::Nova { safe: vec![[20.0, 0.0, 6.5]] }, 0.0, 100.0, 100.0, 75.0);
        tick(&mut g, &seats, &mut rng, 100.0);
        assert_eq!(g.heroes[0].hp, 100.0);
        assert_eq!(g.heroes[1].hp, 25.0);
    }

    #[test]
    fn fallen_players_are_revived_or_rise_by_themselves() {
        // 困難、兩個人：沒有魂火
        let (mut g, seats, mut rng) = game(mixed(2, 0), Difficulty::Hard);
        assert_eq!(g.heroes[0].souls, 0);
        act(&mut g, &seats, &mut rng, 0, 0.0, state(10.0, 10.0, 0.0, 1));
        act(&mut g, &seats, &mut rng, 1, 0.0, state(11.0, 10.0, 0.0, 1));
        g.heroes[0].hp = 5.0;
        circle(&mut g, 10.0, 10.0, 0.8, 100.0, 30.0);
        let out = tick(&mut g, &seats, &mut rng, 100.0);
        assert!(g.heroes[0].down);
        assert!(out.events().iter().any(|(_, e)| e["type"] == "down" && e["seat"] == 0));
        assert!(g.ended.is_none());
        // 隊友站在旁邊按住救人鍵 3 秒
        let mut t = 150.0;
        while g.heroes[0].down && t < 5000.0 {
            act(&mut g, &seats, &mut rng, 1, t, state(11.0, 10.0, 0.0, 1 | F_REVIVE));
            tick(&mut g, &seats, &mut rng, t);
            t += 50.0;
        }
        assert!(!g.heroes[0].down);
        assert!((3000.0..3400.0).contains(&t), "{t}");
        assert_eq!(g.heroes[0].hp, 40.0);
        assert_eq!(g.heroes[1].revives, 1);

        // 單人、普通：兩次魂火，5 秒後自己爬起來
        let (mut g, seats, mut rng) = game(mixed(1, 0), Difficulty::Normal);
        assert_eq!(g.heroes[0].souls, 2);
        g.hurt_for_test(0, 500.0, 0.0, &seats, &mut rng);
        assert!(g.heroes[0].down);
        tick(&mut g, &seats, &mut rng, 4900.0);
        assert!(g.heroes[0].down && g.ended.is_none());
        tick(&mut g, &seats, &mut rng, 5000.0);
        assert!(!g.heroes[0].down);
        assert_eq!((g.heroes[0].hp, g.heroes[0].souls), (50.0, 1));
        // 剛爬起來有短暫的無敵
        g.hurt_for_test(0, 500.0, 5500.0, &seats, &mut rng);
        assert!(!g.heroes[0].down);
    }

    impl Raid {
        fn hurt_for_test(&mut self, seat: usize, amount: f64, clock: f64, seats: &[SeatInfo], rng: &mut Rng) {
            let mut out = Outbox::default();
            let mut ctx = test_ctx(at(self, clock), rng, seats, &mut out);
            self.hurt(seat, amount, clock, &mut ctx);
        }
    }

    #[test]
    fn everyone_down_is_a_defeat() {
        let (mut g, seats, mut rng) = game(mixed(2, 0), Difficulty::Hard);
        g.hurt_for_test(0, 500.0, 0.0, &seats, &mut rng);
        tick(&mut g, &seats, &mut rng, 50.0);
        assert!(g.ended.is_none());
        g.hurt_for_test(1, 500.0, 100.0, &seats, &mut rng);
        tick(&mut g, &seats, &mut rng, 150.0);
        assert!(g.finished());
        assert!(!g.won);
    }

    #[test]
    fn filling_the_gauge_staggers_the_boss() {
        let (mut g, seats, mut rng) = game(mixed(1, 0), Difficulty::Normal);
        g.heroes[0].set_class(Class::Cryo);
        g.heroes[0].hp = 50.0;
        g.boss.stagger_max = 100.0;
        let mut t = 0.0;
        let mut id = 0;
        // 冰槍一發 34 韌性：三發就滿了（這裡把上限調成 100）
        while !g.staggered() && id < 5 {
            id += 1;
            g.heroes[0].cast_at[1] = f64::NEG_INFINITY;
            act(&mut g, &seats, &mut rng, 0, t, cast(1, id));
            act(&mut g, &seats, &mut rng, 0, t + 100.0, hit(id, PART_BODY));
            t += 200.0;
        }
        assert_eq!(id, 3);
        assert!(g.boss.exposed);
        // 癱瘓時大家回一點血
        assert_eq!(g.heroes[0].hp, 70.0);
        // 癱瘓時傷害變多（1.5 倍）、核心是弱點（再兩倍）
        let before = g.boss.hp;
        act(&mut g, &seats, &mut rng, 0, t, cast(0, 99));
        act(&mut g, &seats, &mut rng, 0, t + 50.0, hit(99, PART_CORE));
        assert_eq!(g.boss.hp, before - primary(Class::Cryo) * 3.0);
        // 時間到就恢復，之後一陣子不會再累積
        tick(&mut g, &seats, &mut rng, t + STAGGER_TIME + 100.0);
        assert!(!g.staggered());
        assert_eq!(g.boss.stagger, 0.0);
    }

    #[test]
    fn low_health_triggers_the_nova_and_the_next_phase() {
        let (mut g, seats, mut rng) = game(mixed(1, 0), Difficulty::Normal);
        g.boss.hp = g.boss.max_hp * 0.66 + 10.0;
        act(&mut g, &seats, &mut rng, 0, 0.0, cast(0, 1));
        act(&mut g, &seats, &mut rng, 0, 100.0, hit(1, PART_BODY));
        assert!(g.boss.shift);
        g.boss.until = 0.0;
        tick(&mut g, &seats, &mut rng, 200.0);
        let atk = g.boss.atk.as_ref().unwrap();
        assert_eq!(atk.kind, Kind::Nova);
        let end = atk.t1;
        // 詠唱時打不動
        let before = g.boss.hp;
        act(&mut g, &seats, &mut rng, 0, 1000.0, cast(0, 2));
        act(&mut g, &seats, &mut rng, 0, 1100.0, hit(2, PART_BODY));
        assert_eq!(g.boss.hp, before);
        // 站進結界裡等它放完
        let Shape::Nova { safe } = &g.zones[0].shape else { panic!() };
        let (x, z) = (safe[0][0], safe[0][1]);
        act(&mut g, &seats, &mut rng, 0, 1200.0, state(x, z, 0.0, 1));
        let mut t = 1250.0;
        while t <= end + 100.0 {
            tick(&mut g, &seats, &mut rng, t);
            t += 50.0;
        }
        assert_eq!(g.boss.phase, 2);
        assert_eq!(g.heroes[0].hp, 100.0);
        assert!(!g.boss.shift);
    }

    #[test]
    fn support_spells_work() {
        let (mut g, seats, mut rng) = game(mixed(3, 0), Difficulty::Hard);
        g.heroes[0].set_class(Class::Lumen);
        g.heroes[1].set_class(Class::Cryo);
        for s in 0..3 {
            act(&mut g, &seats, &mut rng, s, 0.0, state(10.0 + s as f64, 10.0, 0.0, 1));
        }
        // 聖盾擋掉一部分
        act(&mut g, &seats, &mut rng, 0, 0.0, cast(2, 1));
        assert_eq!(g.heroes[2].shield, SHIELD);
        g.hurt_for_test(2, 60.0, 100.0, &seats, &mut rng);
        // 困難的傷害是 1.35 倍：81 - 60 = 21
        assert_eq!(g.heroes[2].hp, 79.0);
        // 霜壁結界裡只受四成傷害
        act(&mut g, &seats, &mut rng, 1, 200.0, cast(2, 1));
        assert_eq!(g.fields.len(), 1);
        g.heroes[2].shield = 0.0;
        g.hurt_for_test(2, 50.0, 300.0, &seats, &mut rng);
        assert_eq!(g.heroes[2].hp, 79.0 - (50.0f64 * 1.35 * 0.4).round());
        // 癒光陣每半秒補一次
        act(&mut g, &seats, &mut rng, 0, 400.0, cast(1, 2));
        let before = g.heroes[2].hp;
        tick(&mut g, &seats, &mut rng, 950.0);
        assert_eq!(g.heroes[2].hp, before + HEAL_TICK);
        assert!(g.heroes[0].healing >= HEAL_TICK);
        // 聖裁把倒下的人拉起來（大招不用存，冷卻好了就能放）；站著的人不補血、也不會變無敵
        g.hurt_for_test(1, 999.0, 1000.0, &seats, &mut rng);
        assert!(g.heroes[1].down);
        let before = g.heroes[2].hp;
        act(&mut g, &seats, &mut rng, 0, 1100.0, cast(3, 3));
        assert!(!g.heroes[1].down);
        assert_eq!(g.heroes[1].hp, 60.0);
        assert_eq!(g.heroes[2].hp, before);
        g.hurt_for_test(2, 10.0, 1150.0, &seats, &mut rng);
        assert_eq!(g.heroes[2].hp, before - (10.0f64 * 1.35 * 0.4).round());
        assert_eq!(g.heroes[0].ult(1100.0), 0.0);
        // 冷卻中放不出來
        let out = act(&mut g, &seats, &mut rng, 0, 1200.0, cast(3, 4));
        assert!(out.events().is_empty());
    }

    #[test]
    fn the_verdict_lands_after_a_delay() {
        let (mut g, seats, mut rng) = game(mixed(1, 0), Difficulty::Normal);
        g.heroes[0].set_class(Class::Lumen);
        let full = g.boss.hp;
        assert!(was_cast(&act(&mut g, &seats, &mut rng, 0, 1000.0, cast(3, 1))));
        // 光槍還在天上：場上有一個「聖裁」，boss 還沒扣血
        assert_eq!(g.view(Some(0), at(&g, 1000.0))["fields"][0]["k"], "verdict");
        tick(&mut g, &seats, &mut rng, 1000.0 + VERDICT_DELAY - 100.0);
        assert_eq!(g.boss.hp, full);
        // 貫穿：一下很重的光屬性傷害、一大截韌性，只打一次
        let out = tick(&mut g, &seats, &mut rng, 1000.0 + VERDICT_DELAY);
        assert_eq!(g.boss.hp, full - VERDICT_DMG);
        assert_eq!(tick_event(&out)["d"], json!([[0.0, 0.0, VERDICT_DMG, 3.0, 0.0, 0.0]]));
        assert_eq!(g.boss.stagger, VERDICT_STAGGER);
        assert!(g.fields.is_empty());
        tick(&mut g, &seats, &mut rng, 1000.0 + VERDICT_DELAY + 600.0);
        assert_eq!(g.boss.hp, full - VERDICT_DMG);
        assert_eq!(g.heroes[0].damage, VERDICT_DMG);
    }

    /// 從 `from` 到 `to`（毫秒）每 50 毫秒推一格，回傳這段時間打在 boss 身上的每一下：(時間, 傷害)。灼燒那種持續傷害不算
    fn blows(g: &mut Raid, seats: &[SeatInfo], rng: &mut Rng, from: f64, to: f64) -> Vec<(f64, f64)> {
        let mut rows = Vec::new();
        let mut t = from;
        while t <= to {
            let out = tick(g, seats, rng, t);
            for row in tick_event(&out)["d"].as_array().into_iter().flatten() {
                if row[4] != f64::from(MARK_DOT) {
                    rows.push((t, row[2].as_f64().unwrap()));
                }
            }
            t += 50.0;
        }
        rows
    }

    #[test]
    fn the_inferno_slams_after_the_circles_then_burns() {
        let (mut g, seats, mut rng) = game(mixed(1, 0), Difficulty::Normal);
        g.heroes[0].set_class(Class::Pyro);
        assert!(was_cast(&act(&mut g, &seats, &mut rng, 0, 1000.0, cast(3, 1))));
        assert_eq!(g.view(Some(0), at(&g, 1000.0))["fields"][0]["k"], "inferno");
        // 法陣還在疊：boss 還沒扣血
        let slam = 1000.0 + INFERNO_DELAY;
        assert!(blows(&mut g, &seats, &mut rng, 1000.0, slam - 50.0).is_empty());
        // 火柱砸下來的那一下，之後每半秒燒一下，燒到收掉；不用瞄準、不用回報打中
        let rows = blows(&mut g, &seats, &mut rng, slam, slam + INFERNO_TIME + 500.0);
        assert_eq!(rows[0], (slam, INFERNO_DMG));
        let burns = &rows[1..];
        assert_eq!(burns.len(), 9);
        assert!(burns.iter().enumerate().all(|(i, &(t, d))| t == slam + 500.0 * (i + 1) as f64 && d == INFERNO_BURN));
        assert_eq!(rows.iter().map(|r| r.1).sum::<f64>(), 1700.0);
        assert!(g.fields.is_empty());
        // 圈裡的星屑一起燒
        g.adds.push(add(900, 9.0, 0.0));
        g.adds.push(add(901, 30.0, 0.0));
        let hp = g.adds[0].hp;
        g.heroes[0].cast_at[3] = f64::NEG_INFINITY;
        assert!(was_cast(&act(&mut g, &seats, &mut rng, 0, 20_000.0, cast(3, 2))));
        tick(&mut g, &seats, &mut rng, 20_000.0 + INFERNO_DELAY);
        assert!(g.adds.iter().all(|a| a.id != 900 || a.hp < hp));
        assert!(g.adds.iter().any(|a| a.id == 901 && a.hp == hp));
    }

    #[test]
    fn the_blizzard_ends_with_a_volley_of_swords() {
        let (mut g, seats, mut rng) = game(mixed(1, 0), Difficulty::Normal);
        g.heroes[0].set_class(Class::Cryo);
        assert!(was_cast(&act(&mut g, &seats, &mut rng, 0, 1000.0, cast(3, 1))));
        let rows = blows(&mut g, &seats, &mut rng, 1000.0, 1000.0 + BLIZZARD_TIME + 500.0);
        let start = 1000.0 + BLIZZARD_TIME - SWORDS_TIME;
        let wind: Vec<_> = rows.iter().filter(|r| r.0 < start).collect();
        let swords: Vec<_> = rows.iter().filter(|r| r.0 >= start).collect();
        // 前六秒是暴風雪，每半秒一下
        assert_eq!(wind.len(), 11);
        assert!(wind.iter().all(|r| r.1 == BLIZZARD_DMG));
        // 最後兩秒每 0.1 秒一把冰劍，最後一把最大
        assert_eq!(swords.len(), 20);
        assert!(swords.iter().enumerate().all(|(i, r)| r.0 == start + SWORD_EVERY * i as f64));
        assert!(swords[..19].iter().all(|r| r.1 == SWORD_DMG));
        assert_eq!(swords[19].1, SWORD_LAST);
        // 整招和以前一樣是 1500
        assert_eq!(rows.iter().map(|r| r.1).sum::<f64>(), 1500.0);
        assert!(g.fields.is_empty());
    }

    #[test]
    fn the_tempest_saves_its_biggest_bolt_for_last() {
        let (mut g, seats, mut rng) = game(mixed(1, 0), Difficulty::Normal);
        g.heroes[0].set_class(Class::Storm);
        assert!(was_cast(&act(&mut g, &seats, &mut rng, 0, 1000.0, cast(3, 1))));
        let rows = blows(&mut g, &seats, &mut rng, 1000.0, 1000.0 + TEMPEST_TIME + 500.0);
        // 每 0.25 秒一道，最後半秒停一下，收掉的那一刻劈最大的一道：一共十一道、1650
        assert_eq!(rows.len(), 11);
        assert!(
            rows[..10].iter().enumerate().all(|(i, r)| r.0 == 1000.0 + 250.0 * (i + 1) as f64 && r.1 == TEMPEST_DMG)
        );
        assert_eq!(rows[10], (1000.0 + TEMPEST_TIME, TEMPEST_LAST));
        assert_eq!(rows.iter().map(|r| r.1).sum::<f64>(), 1650.0);
        assert!(g.fields.is_empty());
    }

    /// 木樁模式的一局（單人、已經開打）
    fn dummy_game() -> (Raid, Vec<SeatInfo>, Rng) {
        let (mut g, seats, rng) = game(mixed(1, 0), Difficulty::Normal);
        g.options.dummy = true;
        (g, seats, rng)
    }

    #[test]
    fn the_dummy_never_attacks_and_never_dies() {
        let (mut g, seats, mut rng) = dummy_game();
        (g.boss.until, g.next_dew) = (0.0, 0.0);
        assert_eq!(g.view(Some(0), at(&g, 0.0))["dummy"], true);
        // 過了時間上限還在：不出招、沒有危險區、沒有星露、沒有人受傷
        let mut t = 0.0;
        while t <= LIMIT + 5000.0 {
            tick(&mut g, &seats, &mut rng, t);
            assert!(g.boss.atk.is_none() && g.zones.is_empty() && g.fields.is_empty(), "{t}");
            t += 500.0;
        }
        assert!(!g.finished());
        assert_eq!(g.heroes[0].hp, 100.0);
        assert_eq!(g.boss.phase, 1);
        // 血打完馬上補滿，不轉階段、不結算
        g.boss.hp = 50.0;
        assert!(was_cast(&act(&mut g, &seats, &mut rng, 0, t, cast(0, 1))));
        let out = act(&mut g, &seats, &mut rng, 0, t + 50.0, hit(1, PART_BODY));
        assert!(out.events().iter().any(|(_, e)| e["type"] == "refill"));
        assert_eq!(g.boss.hp, g.boss.max_hp);
        assert!(!g.finished() && !g.boss.shift);
        assert_eq!(g.heroes[0].damage, primary(Class::Pyro));
        // 打癱照樣會癱
        g.boss.stagger = g.boss.stagger_max - 1.0;
        act(&mut g, &seats, &mut rng, 0, t + 2000.0, cast(0, 2));
        act(&mut g, &seats, &mut rng, 0, t + 2050.0, hit(2, PART_BODY));
        assert!(g.staggered());
    }

    #[test]
    fn the_dummy_lets_you_swap_class_and_reset_cooldowns() {
        let (mut g, seats, mut rng) = dummy_game();
        let meteors = |g: &Raid| g.fields.iter().filter(|f| f.kind == FieldKind::Meteor).count();
        // 放了天隕：冷卻中
        assert!(was_cast(&act(&mut g, &seats, &mut rng, 0, 1000.0, cast(1, 1))));
        assert!(!was_cast(&act(&mut g, &seats, &mut rng, 0, 1100.0, cast(1, 2))));
        // 冷卻歸零：馬上可以再放；同一個人同一種東西只留最新的那一個
        act(&mut g, &seats, &mut rng, 0, 1200.0, Action::Reset);
        assert_eq!(g.view(Some(0), at(&g, 1200.0))["players"][0]["cd"], json!([0.0, 0.0, 0.0, 0.0]));
        assert!(was_cast(&act(&mut g, &seats, &mut rng, 0, 1250.0, cast(1, 3))));
        assert_eq!(meteors(&g), 1);
        // 連按沒有用：太快的那一次不算
        act(&mut g, &seats, &mut rng, 0, 1200.0 + TOOL_EVERY - 50.0, Action::Reset);
        assert!(!was_cast(&act(&mut g, &seats, &mut rng, 0, 1460.0, cast(1, 4))));
        act(&mut g, &seats, &mut rng, 0, 1200.0 + TOOL_EVERY, Action::Reset);
        assert!(was_cast(&act(&mut g, &seats, &mut rng, 0, 1510.0, cast(1, 5))));
        assert_eq!(meteors(&g), 1);
        // 開打後換流派：血和冷卻照新的流派重來，舊流派還在飛的、放在場上的都收掉
        act(&mut g, &seats, &mut rng, 0, 2000.0, Action::Class { class: Class::Cryo });
        assert_eq!(g.heroes[0].class, Class::Cryo);
        assert_eq!((g.heroes[0].hp, g.heroes[0].max_hp), (120.0, 120.0));
        assert!(g.heroes[0].casts.is_empty() && g.fields.is_empty());
        assert!(was_cast(&act(&mut g, &seats, &mut rng, 0, 2100.0, cast(3, 6))));
        // 換得太快的那一次也不算
        act(&mut g, &seats, &mut rng, 0, 2100.0, Action::Class { class: Class::Storm });
        assert_eq!(g.heroes[0].class, Class::Cryo);
        // 補血的數字血滿了也照樣跳（看得出一招補多少），血不會超過上限
        act(&mut g, &seats, &mut rng, 0, 2500.0, Action::Class { class: Class::Lumen });
        assert!(g.fields.is_empty());
        act(&mut g, &seats, &mut rng, 0, 2600.0, cast(0, 7));
        act(&mut g, &seats, &mut rng, 0, 2650.0, hit(7, PART_BODY));
        assert_eq!(g.heals, vec![[0.0, ARROW_HEAL * SELF_HEAL]]);
        assert_eq!(g.heroes[0].hp, 100.0);
    }

    #[test]
    fn healing_yourself_is_much_weaker() {
        let (mut g, seats, mut rng) = game(mixed(2, 0), Difficulty::Normal);
        g.heroes[0].set_class(Class::Lumen);
        for s in 0..2 {
            act(&mut g, &seats, &mut rng, s, 0.0, state(10.0 + s as f64, 10.0, 0.0, 1));
        }
        // 只有自己受傷：光矢補在自己身上，只有四分之一
        g.heroes[0].hp = 50.0;
        act(&mut g, &seats, &mut rng, 0, 0.0, cast(0, 1));
        act(&mut g, &seats, &mut rng, 0, 50.0, hit(1, PART_BODY));
        assert_eq!(g.heroes[0].hp, 50.0 + ARROW_HEAL * SELF_HEAL);
        // 癒光陣：站在裡面的隊友照原本的量補，自己還是四分之一
        g.heroes[1].hp = 50.0;
        act(&mut g, &seats, &mut rng, 0, 100.0, cast(1, 2));
        tick(&mut g, &seats, &mut rng, 650.0);
        assert_eq!(g.heroes[1].hp, 50.0 + HEAL_TICK);
        assert_eq!(g.heroes[0].hp, 50.0 + (ARROW_HEAL + HEAL_TICK) * SELF_HEAL);
        assert_eq!(g.heroes[0].healing, ARROW_HEAL * SELF_HEAL + HEAL_TICK + HEAL_TICK * SELF_HEAL);
    }

    #[test]
    fn only_the_dummy_mode_allows_swapping_and_resetting() {
        let (mut g, seats, mut rng) = game(mixed(1, 0), Difficulty::Normal);
        act(&mut g, &seats, &mut rng, 0, 1000.0, cast(3, 1));
        let mut out = Outbox::default();
        let mut ctx = test_ctx(at(&g, 1500.0), &mut rng, &seats, &mut out);
        assert!(g.act(0, Action::Reset, &mut ctx).is_err());
        assert!(g.act(0, Action::Class { class: Class::Cryo }, &mut ctx).is_err());
        assert_eq!(g.heroes[0].class, Class::Pyro);
        assert!(!was_cast(&act(&mut g, &seats, &mut rng, 0, 2000.0, cast(3, 2))));
    }

    #[test]
    fn the_ultimate_is_on_a_cooldown() {
        let (mut g, seats, mut rng) = game(mixed(2, 0), Difficulty::Normal);
        g.heroes[0].set_class(Class::Lumen);
        // 聖裁的冷卻 40 秒，和用戶端一樣
        let cd = Class::Lumen.spell(3).cd;
        assert_eq!(cd, 40_000.0);
        let shown = |g: &Raid, now: Instant| g.view(Some(0), now)["players"][0]["ult"].as_f64().unwrap();
        // 開打前、一開打都是準備好的（100）
        assert_eq!(shown(&g, g.go - Duration::from_secs(5)), 100.0);
        assert_eq!(shown(&g, at(&g, 0.0)), 100.0);
        // 第一個 tick 帶著每個人的 [血, 護盾, 大招準備好幾成]，之後沒變就不再送
        let out = tick(&mut g, &seats, &mut rng, 0.0);
        assert_eq!(tick_event(&out)["hp"], json!([[100.0, 0.0, 100.0], [100.0, 0.0, 100.0]]));
        let out = tick(&mut g, &seats, &mut rng, 50.0);
        assert!(tick_event(&out).get("hp").is_none());
        // 不用存能量，直接放；放了歸零，冷卻中放不出來
        assert!(was_cast(&act(&mut g, &seats, &mut rng, 0, 1000.0, cast(3, 1))));
        assert_eq!(shown(&g, at(&g, 1000.0)), 0.0);
        let out = tick(&mut g, &seats, &mut rng, 1000.0);
        assert_eq!(tick_event(&out)["hp"], json!([[100.0, 0.0, 0.0], [100.0, 0.0, 100.0]]));
        assert!(!was_cast(&act(&mut g, &seats, &mut rng, 0, 2000.0, cast(3, 2))));
        // 冷卻每過百分之一（400 毫秒）數字才變、才再送一次
        let out = tick(&mut g, &seats, &mut rng, 1350.0);
        assert!(tick_event(&out).get("hp").is_none());
        let out = tick(&mut g, &seats, &mut rng, 1450.0);
        assert_eq!(tick_event(&out)["hp"][0][2], 1.0);
        let out = tick(&mut g, &seats, &mut rng, 1500.0);
        assert!(tick_event(&out).get("hp").is_none());
        // 照用戶端的冷卻算：過一半是 50，還差一點是 99，整個過完才是 100
        assert_eq!(shown(&g, at(&g, 1000.0 + cd / 2.0 + 10.0)), 50.0);
        assert_eq!(shown(&g, at(&g, 1000.0 + cd - 100.0)), 99.0);
        assert_eq!(shown(&g, at(&g, 1000.0 + cd + 100.0)), 100.0);
        // 伺服器放寬一成：不到九成不收，過了九成（這時候顯示 90）就收
        let nearly = 1000.0 + cd * LENIENCY;
        assert!(!was_cast(&act(&mut g, &seats, &mut rng, 0, nearly - 100.0, cast(3, 3))));
        assert_eq!(g.heroes[0].ult(nearly + 100.0), 90.0);
        assert!(was_cast(&act(&mut g, &seats, &mut rng, 0, nearly + 100.0, cast(3, 4))));
        assert_eq!(g.heroes[0].ult(nearly + 100.0), 0.0);
        // 每個流派的大招冷卻不一樣，百分比照自己的算（炎術士 30 秒）
        assert!(was_cast(&act(&mut g, &seats, &mut rng, 1, 1000.0, cast(3, 1))));
        assert_eq!(g.heroes[1].ult(1000.0 + 15_000.0 + 10.0), 50.0);
    }

    #[test]
    fn the_view_gives_back_my_own_cooldowns() {
        let (mut g, seats, mut rng) = game(mixed(2, 0), Difficulty::Normal);
        // 還沒放過：四招都是 0
        let view = g.view(Some(0), at(&g, 0.0));
        assert_eq!(view["players"][0]["cd"], json!([0.0, 0.0, 0.0, 0.0]));
        assert!(view["players"][1].get("cd").is_none());
        // 炎術士：炎彈 1 秒、隕火 9 秒、炎龍捲 12 秒、焚天 30 秒
        assert!(was_cast(&act(&mut g, &seats, &mut rng, 0, 1000.0, cast(1, 1))));
        assert!(was_cast(&act(&mut g, &seats, &mut rng, 0, 2000.0, cast(3, 2))));
        assert!(was_cast(&act(&mut g, &seats, &mut rng, 0, 3000.0, cast(0, 3))));
        // 四招照用戶端的冷卻各還要等幾毫秒（伺服器九成就收，這裡給的是用戶端自己數的十成）
        let view = g.view(Some(0), at(&g, 3650.0));
        assert_eq!(view["players"][0]["cd"], json!([350.0, 6350.0, 0.0, 28_350.0]));
        assert_eq!(view["players"][0]["ult"], 5.0);
        // 只給自己的：隊友的那一格沒有，觀戰的人整份都沒有
        let view = g.view(Some(1), at(&g, 3650.0));
        assert!(view["players"][0].get("cd").is_none());
        assert_eq!(view["players"][1]["cd"], json!([0.0, 0.0, 0.0, 0.0]));
        let view = g.view(None, at(&g, 3650.0));
        assert!(view["players"].as_array().unwrap().iter().all(|p| p.get("cd").is_none()));
        // 冷卻過完就是 0
        let view = g.view(Some(0), at(&g, 40_000.0));
        assert_eq!(view["players"][0]["cd"], json!([0.0, 0.0, 0.0, 0.0]));
        // tick 事件裡沒有這個（只有 view 有）
        let out = tick(&mut g, &seats, &mut rng, 3650.0);
        assert!(tick_event(&out).get("cd").is_none());
    }

    #[test]
    fn meteor_lands_and_burns() {
        let (mut g, seats, mut rng) = game(mixed(1, 0), Difficulty::Normal);
        let full = g.boss.hp;
        act(&mut g, &seats, &mut rng, 0, 0.0, cast(1, 1));
        tick(&mut g, &seats, &mut rng, 1000.0);
        assert_eq!(g.boss.hp, full);
        tick(&mut g, &seats, &mut rng, 1100.0);
        assert_eq!(g.boss.hp, full - METEOR_DMG);
        assert_eq!(g.fields[0].kind, FieldKind::Fire);
        // 火海和灼燒繼續燒
        tick(&mut g, &seats, &mut rng, 1600.0);
        assert!(g.boss.hp <= full - METEOR_DMG - FIRE_DMG);
        tick(&mut g, &seats, &mut rng, 1100.0 + FIRE_TIME + 50.0);
        assert!(g.fields.is_empty());
    }

    /// 炎龍捲放在 `p`
    fn tornado(id: u32, p: [f64; 3]) -> Action {
        Action::Cast { slot: 2, id, o: [0.0, 1.7, 27.0], dir: [0.0, 0.0, -1.0], p: Some(p) }
    }

    fn add(id: u32, x: f64, z: f64) -> Add {
        Add { id, x, z, hp: 5000.0, max_hp: 5000.0, t0: 0.0, boom: f64::MAX }
    }

    #[test]
    fn the_fire_tornado_burns_what_it_touches() {
        let (mut g, seats, mut rng) = game(mixed(2, 0), Difficulty::Normal);
        let full = g.boss.hp;
        // 一顆星屑在龍捲裡、一顆在外面
        g.adds.push(add(900, 12.0, 3.0));
        g.adds.push(add(901, 30.0, 0.0));
        // 放在 boss 腳邊：圈碰得到 boss 的身體就燒得到
        let out = act(&mut g, &seats, &mut rng, 0, 1000.0, tornado(1, [9.0, 0.0, 0.0]));
        assert!(was_cast(&out));
        let f = &g.fields[0];
        assert_eq!((f.kind, f.seat, f.x, f.z, f.r), (FieldKind::Tornado, 0, 9.0, 0.0, 5.5));
        assert_eq!((f.t0, f.t1), (1000.0, 7000.0));
        let view = g.view(Some(1), at(&g, 1000.0));
        let shown =
            json!({ "id": f.id, "k": "tornado", "seat": 0, "x": 9.0, "z": 0.0, "r": 5.5, "t0": 1000.0, "t1": 7000.0 });
        assert_eq!(view["fields"], json!([shown]));
        // 放的人進入熾熱，可是沒有以前突進的無敵
        assert_eq!(g.heroes[0].heat_until, 1000.0 + HEAT_TIME);
        assert_eq!(g.heroes[0].iframe_until, 0.0);
        // 每半秒一下：火屬性的攻擊（不是持續傷害），帶著熾熱的加成，留下灼燒、累積韌性
        let dealt = (TORNADO_DMG * HEAT).round();
        tick(&mut g, &seats, &mut rng, 1450.0);
        assert_eq!(g.boss.hp, full);
        let out = tick(&mut g, &seats, &mut rng, 1500.0);
        assert_eq!(g.boss.hp, full - dealt);
        // 傷害數字：[誰, 打誰（0 是 boss，其他是星屑的 id）, 多少, 元素, 標記, 部位]
        let rows = json!([[0.0, 0.0, dealt, 0.0, 0.0, 0.0], [0.0, 900.0, dealt, 0.0, 0.0, 0.0]]);
        assert_eq!(tick_event(&out)["d"], rows);
        assert!(g.boss.burn_until > 1500.0);
        assert_eq!(g.boss.stagger, TORNADO_STAGGER);
        assert_eq!((g.adds[0].hp, g.adds[1].hp), (5000.0 - dealt, 5000.0));
        // 捲 6 秒，一共 11 下，然後消失
        let (mut t, mut hits, mut total) = (1550.0, 1, dealt);
        while t <= 7100.0 {
            let out = tick(&mut g, &seats, &mut rng, t);
            for row in tick_event(&out)["d"].as_array().into_iter().flatten() {
                // 打在 boss 上、不是灼燒的那幾筆
                if row[1] == 0.0 && row[4] != f64::from(MARK_DOT) {
                    hits += 1;
                    total += row[2].as_f64().unwrap();
                }
            }
            t += 50.0;
        }
        assert_eq!((hits, total), (11, dealt * 11.0));
        // 整道燒下來大約是四、五發炎彈
        let shots = total / primary(Class::Pyro);
        assert!((3.5..=5.5).contains(&shots), "{total}");
        assert!(g.fields.is_empty());
        assert_eq!(g.adds[0].hp, 5000.0 - dealt * 11.0);
        assert_eq!(g.heroes[0].damage, full - g.boss.hp + dealt * 11.0);

        // 會觸發元素反應：boss 身上有霜的時候第一下是融解
        let (mut g, seats, mut rng) = game(mixed(2, 0), Difficulty::Normal);
        let full = g.boss.hp;
        g.boss.chill_until = 9000.0;
        act(&mut g, &seats, &mut rng, 0, 1000.0, tornado(1, [0.0, 0.0, 0.0]));
        tick(&mut g, &seats, &mut rng, 1500.0);
        assert_eq!(g.boss.hp, full - (TORNADO_DMG * HEAT * 1.5).round());
        assert_eq!(g.heroes[0].reactions, 1);
        assert_eq!(g.boss.chill_until, 0.0);

        // 離 boss 太遠就只燒得到裡面的星屑；瞄到場地外面會被拉回來
        let (mut g, seats, mut rng) = game(mixed(1, 0), Difficulty::Normal);
        let full = g.boss.hp;
        g.adds.push(add(900, 30.0, 0.0));
        act(&mut g, &seats, &mut rng, 0, 1000.0, tornado(1, [30.0, 0.0, 4.0]));
        tick(&mut g, &seats, &mut rng, 1500.0);
        assert_eq!(g.boss.hp, full);
        assert_eq!(g.adds[0].hp, 5000.0 - dealt);
        // 冷卻 12 秒（過了九成伺服器就收）
        assert!(!was_cast(&act(&mut g, &seats, &mut rng, 0, 11_000.0, tornado(2, [0.0, 0.0, 0.0]))));
        assert!(was_cast(&act(&mut g, &seats, &mut rng, 0, 12_000.0, tornado(3, [900.0, 0.0, 0.0]))));
        let f = g.fields.last().unwrap();
        assert_eq!((f.kind, f.x, f.z), (FieldKind::Tornado, ARENA + 4.0, 0.0));
    }

    #[test]
    fn bots_use_the_tornado_and_their_ultimate() {
        // 電腦炎術士：開打幾秒內隕火、炎龍捲都丟在 boss 身上，大招冷卻好了等不到癱瘓也會放
        let (mut g, seats, mut rng) = game(mixed(0, 1), Difficulty::Normal);
        g.heroes[0].set_class(Class::Pyro);
        let (mut t, mut tornado, mut ult_at) = (0.0, None, None);
        while t <= 100_000.0 {
            // 30 秒後核心一直露著：電腦一覺得大招好了就會放，不會再等
            if t >= 30_000.0 {
                g.boss.exposed = true;
            }
            let before = g.heroes[0].ult(t);
            tick(&mut g, &seats, &mut rng, t);
            if let Some(f) = g.fields.iter().find(|f| f.kind == FieldKind::Tornado) {
                tornado.get_or_insert((f.x, f.z, f.t0));
            }
            if g.heroes[0].ult(t) < before {
                // 這一格放了大招：一定是冷卻整個過完（隊伍列表上那一條滿了）才放的，不會九成就放
                assert_eq!(before, 100.0, "{t}");
                ult_at.get_or_insert(t);
            }
            t += 50.0;
        }
        let (x, z, t0) = tornado.expect("電腦沒有放炎龍捲");
        assert!(x.hypot(z) <= TORNADO_R + BOSS_R && t0 < 9000.0, "{x} {z} {t0}");
        assert!(ult_at.is_some_and(|at| at < 20_000.0), "{ult_at:?}");
        assert!(g.heroes[0].damage > 0.0);
    }

    #[test]
    fn bots_jump_trains_of_rings_like_players() {
        // 震波一圈接一圈：間隔比跳一次在空中的時間（0.92 秒）短的、差不多的、長的都要過得去
        for gap in [700.0, 800.0, 900.0, 1100.0] {
            let (mut g, seats, mut rng) = game(mixed(0, 1), Difficulty::Normal);
            // 這個電腦一定會跳、不會漏
            g.heroes[0].bot.as_mut().unwrap().skill = 2.0;
            for i in 0..4 {
                let t1 = 500.0 + gap * f64::from(i);
                let shape = Shape::Ring { x: 0.0, z: 0.0, v: 12.0, w: 1.8, max: RINGS_MAX };
                g.zone(0, shape, 0.0, t1, t1 + RINGS_MAX / 12.0 * 1000.0, 22.0);
            }
            let (mut t, mut last, mut top) = (0.0, 0.0f64, 0.0f64);
            while t <= 9000.0 {
                tick(&mut g, &seats, &mut rng, t);
                let y = g.heroes[0].state[Y];
                // 和玩家一樣的跳法：不會在半空中突然回到地上（一格 50 毫秒最多掉不到 1 公尺）
                assert!(y >= last - 1.0, "間隔 {gap}：{t} 毫秒時從 {last} 掉到 {y}");
                (last, top) = (y, top.max(y));
                t += 50.0;
            }
            assert_eq!(g.heroes[0].hp, 100.0, "間隔 {gap}");
            // 跳得和玩家一樣高（單跳 2.8 公尺，二段跳不超過 6 公尺）
            assert!((2.6..6.0).contains(&top), "間隔 {gap}：最高 {top}");
        }
    }

    #[test]
    fn the_boss_dies_and_the_room_remembers() {
        let (mut g, seats, mut rng) = game(mixed(1, 0), Difficulty::Normal);
        g.boss.hp = 30.0;
        act(&mut g, &seats, &mut rng, 0, 60_000.0, cast(0, 1));
        act(&mut g, &seats, &mut rng, 0, 61_000.0, hit(1, PART_BODY));
        assert!(g.finished() && g.won);
        assert_eq!(g.best.get(&Foe::Colossus), Some(&61_000.0));
        assert_eq!(g.clears[&1], 1);
        let view = g.view(Some(0), at(&g, 99_000.0));
        assert_eq!(view["won"], true);
        assert_eq!(view["clock"], 61_000.0);
        assert_eq!(view["players"][0]["clears"], 1);
    }

    #[test]
    fn classes_are_picked_before_the_fight() {
        let seats = mixed(1, 2);
        let mut rng = Rng::new();
        let mut out = Outbox::default();
        let now = Instant::now();
        let mut g = {
            let mut ctx = test_ctx(now, &mut rng, &seats, &mut out);
            Raid::start(&Options::default(), None, &mut ctx)
        };
        assert_eq!(g.ready, [false, true, true]);
        let mut out = Outbox::default();
        let mut ctx = test_ctx(now, &mut rng, &seats, &mut out);
        g.act(0, Action::Class { class: Class::Lumen }, &mut ctx).unwrap();
        g.act(0, Action::Ready, &mut ctx).unwrap();
        assert!(g.act(0, Action::Class { class: Class::Pyro }, &mut ctx).is_err());
        // 大家都好了就開始倒數；電腦挑真人沒選的
        assert!(g.select_until.is_none());
        assert_eq!(g.heroes[0].class, Class::Lumen);
        assert_eq!([g.heroes[1].class, g.heroes[2].class], [Class::Pyro, Class::Cryo]);
        assert_eq!(g.boss.max_hp, (BOSS_HP * PARTY_HP[2]).round());
        // 下一局沿用
        let mut out = Outbox::default();
        let mut ctx = test_ctx(now, &mut rng, &seats, &mut out);
        let next = Raid::start(&Options::default(), Some(&g), &mut ctx);
        assert_eq!(next.heroes[0].class, Class::Lumen);
        assert_eq!(next.game, 2);
    }

    /// 一場全部是電腦的戰鬥打完的結果
    pub(super) struct Run {
        pub won: bool,
        pub secs: f64,
        pub downs: u32,
        pub phase: u8,
        pub damage: Vec<f64>,
        pub staggers: u32,
        /// 參商：每一次「同輝」打了幾秒、有沒有打碎
        pub dawns: Vec<(f64, bool)>,
    }

    /// 全部都是電腦，從頭打到結束
    pub(super) fn simulate(boss: Foe, classes: &[Class], difficulty: Difficulty) -> Run {
        let seats = mixed(0, classes.len());
        let mut rng = Rng::new();
        let mut out = Outbox::default();
        let now = Instant::now();
        let mut g = {
            let mut ctx = test_ctx(now, &mut rng, &seats, &mut out);
            Raid::start(&Options { boss, difficulty, dummy: false }, None, &mut ctx)
        };
        g.select_until = None;
        g.go = now;
        for (h, class) in g.heroes.iter_mut().zip(classes) {
            h.set_class(*class);
        }
        let mut t = 0.0;
        let mut dawns = Vec::new();
        while !g.finished() && t < LIMIT + 1000.0 {
            let from = g.twins.as_ref().and_then(|tw| tw.dawn).map(|d| d.0);
            tick(&mut g, &seats, &mut rng, t);
            if let Some(from) = from
                && (g.finished() || g.twins.as_ref().is_some_and(|tw| tw.dawn.is_none()))
            {
                dawns.push(((t - from) / 1000.0, g.won));
            }
            t += 50.0;
        }
        Run {
            won: g.won,
            secs: g.ended.unwrap_or(t) / 1000.0,
            downs: g.heroes.iter().map(|h| h.downs).sum(),
            phase: g.boss.phase,
            damage: g.heroes.iter().map(|h| h.damage).collect(),
            staggers: g.staggers,
            dawns,
        }
    }

    #[test]
    fn bots_can_fight_a_whole_battle() {
        let Run { secs, phase, damage, .. } = simulate(Foe::Colossus, &Class::ALL, Difficulty::Easy);
        assert!(secs > 30.0, "{secs}");
        assert!(phase >= 2, "只打到第 {phase} 階段");
        assert!(damage.iter().all(|&d| d > 0.0), "{damage:?}");
    }

    /// 調數值用：`cargo test --release raid::tests::balance -- --ignored --nocapture`
    /// （每種組合預設打 8 場；要準一點就設環境變數 `RAID_RUNS=200`，`RAID_FOE=twins` 是參商，
    /// `RAID_LEVEL=easy`／`normal`／`hard` 只跑一種難度，可以同時開好幾個一起跑）
    #[test]
    #[ignore]
    fn balance() {
        let env = |name: &str| std::env::var(name).ok();
        let count: usize = env("RAID_RUNS").and_then(|v| v.parse().ok()).unwrap_or(8);
        let foe = if env("RAID_FOE").as_deref() == Some("twins") { Foe::Twins } else { Foe::Colossus };
        let level = env("RAID_LEVEL").unwrap_or_default();
        let parties: [&[Class]; 6] = [
            &[Class::Pyro],
            &[Class::Cryo],
            &[Class::Storm],
            &[Class::Lumen],
            &[Class::Pyro, Class::Lumen],
            &Class::ALL,
        ];
        for difficulty in [Difficulty::Easy, Difficulty::Normal, Difficulty::Hard] {
            if !level.is_empty() && format!("{difficulty:?}").to_lowercase() != level {
                continue;
            }
            for party in parties {
                let runs: Vec<_> = (0..count).map(|_| simulate(foe, party, difficulty)).collect();
                let mean = |of: &dyn Fn(&Run) -> f64| runs.iter().map(of).sum::<f64>() / runs.len() as f64;
                let wins = runs.iter().filter(|r| r.won).count();
                let secs = mean(&|r| r.secs);
                let downs = mean(&|r| f64::from(r.downs));
                let phase = mean(&|r| f64::from(r.phase));
                let staggers = mean(&|r| f64::from(r.staggers));
                let dps: Vec<String> =
                    (0..party.len()).map(|s| format!("{:.0}", mean(&|r| r.damage[s] / r.secs))).collect();
                // 參商：同輝幾秒打碎（平均、最慢的一成）、幾次沒打碎
                let dawns = |ok: bool| runs.iter().flat_map(|r| &r.dawns).filter(move |d| d.1 == ok).map(|d| d.0);
                let mut broke: Vec<f64> = dawns(true).collect();
                broke.sort_by(f64::total_cmp);
                let dawn = if broke.is_empty() {
                    String::new()
                } else {
                    let missed = dawns(false).count();
                    let avg = broke.iter().sum::<f64>() / broke.len() as f64;
                    format!("，同輝 {avg:.1} 秒打碎（慢的 {:.1}）、沒打碎 {missed} 次", broke[broke.len() * 9 / 10])
                };
                println!(
                    "{difficulty:?} {party:?}: 贏 {wins}/{}，平均 {secs:.0} 秒，倒下 {downs:.1} 次，階段 {phase:.1}，癱瘓 {staggers:.1} 次，每秒傷害 {dps:?}{dawn}",
                    runs.len()
                );
            }
        }
    }
}
