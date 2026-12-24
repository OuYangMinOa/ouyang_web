// 星穹討伐的數值和名稱。伺服器（`backend/src/raid.rs`）有一份一樣的數值：傷害、冷卻以伺服器的為準，
// 這裡的拿來決定「什麼時候可以再放」和畫面上的說明，改的時候兩邊要一起改。

/** 場地半徑（玩家走得到的範圍） */
export const ARENA = 48
/** boss 身體擋住的範圍：走不進去 */
export const BOSS_BLOCK = 8.5
/** boss 核心、頭的高度 */
export const CORE_Y = 11.4
export const HEAD_Y = 18.35

export type ClassId = 'pyro' | 'cryo' | 'storm' | 'lumen'
export const CLASS_IDS: ClassId[] = ['pyro', 'cryo', 'storm', 'lumen']

/** 一招怎麼放、長什麼樣子 */
export type SpellKind =
  /** 飛出去的彈 */
  | 'bolt'
  /** 瞬間命中 */
  | 'zap'
  /** 放在瞄準的那一點 */
  | 'ground'
  /** 放在自己腳下或掛在自己身上 */
  | 'self'
  /** 落在 boss 身上 */
  | 'boss'

/**
 * 一招打得到哪裡（選流派時畫成從上往下看的示意圖）：
 * - line：從法杖直直出去，打中第一個碰到的；`range` 是最遠幾公尺，沒寫就是一路飛到場地外
 * - spot：放在準星對著的地上，離自己最遠 `range` 公尺、半徑 `r`
 * - self：以自己為中心、半徑 `r`
 * - blink：往前閃 `range` 公尺
 * - boss：直接落在首領身上，站在哪裡都放得到；`r` 是場上那一圈的半徑
 */
export type Reach =
  | { shape: 'line'; range?: number }
  | { shape: 'spot'; range: number; r: number }
  | { shape: 'self'; r: number }
  | { shape: 'blink'; range: number }
  | { shape: 'boss'; r: number }

export type SpellDef = {
  name: string
  icon: string
  /** 冷卻（秒）：每一招都有，沒有另外要存的能量 */
  cd: number
  kind: SpellKind
  /** 飛行速度（公尺／秒） */
  speed?: number
  /** 施法動作：刺、連發、高舉、橫掃、懸浮、長槍 */
  pose: 'thrust' | 'rapid' | 'raise' | 'sweep' | 'float' | 'lance'
  blurb: string
  /** 一下打多少、補多少（給人看的一句話；數字是 raid.rs 的，沒算難度和各種加成） */
  power: string
  reach: Reach
}

/** 放在地上的招式（天隕、炎龍捲）離自己最遠幾公尺；落雷最遠到哪；雷躍閃多遠 */
export const SPOT_REACH = 45
export const ZAP_REACH = 76
export const BLINK = 13

export type ClassDef = {
  name: string
  role: string
  icon: string
  hp: number
  /** 元素的顏色（法術、介面）、比較亮的那一階、袍子、滾邊 */
  color: number
  glow: number
  robe: number
  trim: number
  /** 介面用的 CSS 變數名字 */
  css: string
  blurb: string
  spells: [SpellDef, SpellDef, SpellDef, SpellDef]
}

export const CLASSES: Record<ClassId, ClassDef> = {
  pyro: {
    name: '炎術士',
    role: '爆發',
    icon: '🔥',
    hp: 100,
    color: 0xff6a1f,
    glow: 0xffc46b,
    robe: 0x8a2a1c,
    trim: 0xf2b84b,
    css: '--raid-fire',
    blurb: '傷害最高。爆炎彈一發就是一顆大火球，天隕砸出蕈狀雲、留一片火海，炎龍捲捲住首領一直燒。',
    spells: [
      { name: '爆炎彈', icon: '🔥', cd: 1, kind: 'bolt', speed: 55, pose: 'thrust', blurb: '按住連發：一顆拖著火尾的大火球，打中就炸開。', power: '傷害 115', reach: { shape: 'line' } },
      { name: '天隕', icon: '☄️', cd: 9, kind: 'ground', pose: 'raise', blurb: '對準的地方 1 秒後砸下一顆隕石，炸出蕈狀雲，留下燒 4 秒的火海。', power: '傷害 340，火海每秒 60', reach: { shape: 'spot', range: SPOT_REACH, r: 7 } },
      { name: '炎龍捲', icon: '🌪️', cd: 12, kind: 'ground', pose: 'sweep', blurb: '在對準的地方捲起 6 秒的火龍捲，捲到首領就一直燒；自己 6 秒內傷害提高 25%。', power: '每秒傷害 72', reach: { shape: 'spot', range: SPOT_REACH, r: 5.5 } },
      { name: '焚天', icon: '🌋', cd: 30, kind: 'boss', pose: 'float', blurb: '首領頭上的法陣一層一層疊上去，一道火柱砸下來，再把牠圍在火海裡燒 5 秒。', power: '火柱 620，再燒 120 × 9 下', reach: { shape: 'boss', r: 13 } },
    ],
  },
  cryo: {
    name: '霜語者',
    role: '控場',
    icon: '❄️',
    hp: 120,
    color: 0x58cfff,
    glow: 0xc9f4ff,
    robe: 0x1f4477,
    trim: 0xbfe9ff,
    css: '--raid-frost',
    blurb: '血比較厚。貫星冰槍累積韌性最快，霜壁結界替大家擋傷害，永冬讓首領變慢。',
    spells: [
      { name: '冰河槍', icon: '❄️', cd: 0.9, kind: 'bolt', speed: 75, pose: 'thrust', blurb: '按住連發：一根冰槍，打中的地方竄出一叢冰晶。', power: '傷害 126', reach: { shape: 'line' } },
      { name: '貫星冰槍', icon: '🧊', cd: 7, kind: 'bolt', speed: 62, pose: 'lance', blurb: '一根巨大的冰槍，打中炸出一座冰山，累積很多韌性。', power: '傷害 360', reach: { shape: 'line' } },
      { name: '霜壁結界', icon: '🛡️', cd: 16, kind: 'self', pose: 'raise', blurb: '腳下升起一圈冰牆，張開 6 秒的結界，裡面的人受到的傷害只剩四成。', power: '擋掉六成傷害', reach: { shape: 'self', r: 6 } },
      { name: '永冬', icon: '🌨️', cd: 32, kind: 'boss', pose: 'float', blurb: '首領被暴風雪包住 8 秒：持續受傷、動作變慢；最後兩秒冰劍一把接一把插進牠身上，最後一把巨劍從頭頂插下去。', power: '風雪 60 × 11 下，冰劍共 840', reach: { shape: 'boss', r: 14 } },
    ],
  },
  storm: {
    name: '雷行者',
    role: '機動',
    icon: '⚡',
    hp: 100,
    color: 0xa78bff,
    glow: 0xfff07a,
    robe: 0x35275f,
    trim: 0xffe066,
    css: '--raid-storm',
    blurb: '落雷瞬間命中、每兩下一次爆擊。雷躍閃到別處，雷印讓全隊的傷害都變高。',
    spells: [
      { name: '落雷', icon: '⚡', cd: 0.8, kind: 'zap', pose: 'thrust', blurb: '按住連發：準星對著的地方立刻劈下一道雷；每兩下一次爆擊。', power: '傷害 88，爆擊 220', reach: { shape: 'line', range: ZAP_REACH } },
      { name: '雷躍', icon: '🌀', cd: 6, kind: 'self', pose: 'thrust', blurb: '化成一道雷閃到前面 13 公尺，之後 5 秒內兩下落雷必定爆擊。', power: '不造成傷害', reach: { shape: 'blink', range: BLINK } },
      { name: '雷印', icon: '🎯', cd: 12, kind: 'boss', pose: 'sweep', blurb: '一道天雷在首領身上烙 6 秒的印：全隊傷害提高 15%，結束時引爆。', power: '引爆最多 900', reach: { shape: 'boss', r: 6 } },
      { name: '萬雷', icon: '⛈️', cd: 30, kind: 'boss', pose: 'float', blurb: '3 秒內落下十一道雷，最後一道最大。', power: '傷害 130 × 10 道，最後一道 350', reach: { shape: 'boss', r: 12 } },
    ],
  },
  lumen: {
    name: '聖詠者',
    role: '治療',
    icon: '✨',
    hp: 100,
    color: 0xffdc8a,
    glow: 0xfff7dc,
    robe: 0xefe6d2,
    trim: 0xd9a441,
    css: '--raid-light',
    blurb: '聖光槍打中就替血最少的隊友補血，癒光陣、聖盾保住大家（補在自己身上的只有四分之一）。聖裁召來一根巨大的光槍貫穿首領，順便把倒下的人全部拉起來。',
    spells: [
      { name: '聖光槍', icon: '✨', cd: 0.9, kind: 'bolt', speed: 60, pose: 'thrust', blurb: '按住連發：打中降下一道聖光，替血最少的隊友補一點血；每兩發一次爆擊。', power: '傷害 100，爆擊 250；補 8', reach: { shape: 'line' } },
      { name: '癒光陣', icon: '💚', cd: 10, kind: 'self', pose: 'raise', blurb: '在腳下放 7 秒的光陣，站在裡面的人持續回血。', power: '每秒補 16', reach: { shape: 'self', r: 7 } },
      { name: '聖盾', icon: '🔰', cd: 14, kind: 'self', pose: 'sweep', blurb: '附近的隊友得到擋 60 點傷害的護盾，持續 7 秒。', power: '護盾 60', reach: { shape: 'self', r: 14 } },
      { name: '聖裁', icon: '🔱', cd: 40, kind: 'boss', pose: 'float', blurb: '天上的法陣門射出一根巨大的光槍，貫穿首領：全隊最重的一擊，累積很多韌性；倒下的隊友全部站起來。', power: '傷害 1800', reach: { shape: 'boss', r: 12 } },
    ],
  },
}

export function classOf(value: unknown): ClassId {
  return CLASS_IDS.includes(value as ClassId) ? (value as ClassId) : 'pyro'
}

/**
 * 四個大招演到哪一步（毫秒，和 raid.rs 一樣；用戶端照這個畫，伺服器照這個扣血）：
 * 焚天的法陣疊多久火柱才砸下來、之後每半秒燒一下；永冬最後多久是冰劍、多久一把；萬雷多久一道、最後停多久才劈最大的那一道
 */
export const INFERNO_DELAY = 2200
/** 雷印在首領身上多久（毫秒） */
export const MARK_TIME = 6000
export const INFERNO_EVERY = 500
export const SWORDS_TIME = 2000
export const SWORD_EVERY = 100
export const TEMPEST_EVERY = 250
export const TEMPEST_HUSH = 500
/** 伺服器給的「大招好了幾成」：滿了是這個數字（隊友的那一條、重新整理後接著算冷卻用） */
export const ULT_READY = 100

/** 移動 */
export const MOVE = {
  speed: 7.6,
  accel: 60,
  airAccel: 22,
  gravity: 27,
  jump: 12.4,
  jump2: 11,
  /** 衝刺的速度（公尺／秒）和時間 */
  dash: 26,
  dashTime: 0.26,
  dashes: 3,
  dashRecharge: 2.2,
}

/** 救人：離多近、按住幾秒 */
export const REVIVE_REACH = 3
export const REVIVE_TIME = 3

/** 打中的部位（和 raid.rs 的 `PART_*` 一樣）；`star` 起三個是參環上的三顆星 */
export const PART = { body: 0, head: 1, core: 2, handL: 3, handR: 4, star: 5 } as const

/** 傷害數字的記號（和 raid.rs 的 `MARK_*` 一樣） */
export const MARK = {
  normal: 0,
  crit: 1,
  weak: 2,
  dot: 3,
  melt: 10,
  vapor: 11,
  overload: 12,
  shatter: 13,
  conduct: 14,
  resonate: 15,
  detonate: 16,
} as const

export const REACTIONS: Record<number, string> = {
  [MARK.melt]: '融解',
  [MARK.vapor]: '蒸發',
  [MARK.overload]: '超載',
  [MARK.shatter]: '碎冰',
  [MARK.conduct]: '超導',
  [MARK.resonate]: '共鳴',
  [MARK.detonate]: '雷印引爆',
}

/** 元素的顏色（傷害數字、印記）：火、霜、雷、光 */
export const ELEMENT_COLOR = [0xff7a2a, 0x6fd8ff, 0xc3a6ff, 0xffe08a]
export const ELEMENT_CSS = ['--raid-fire', '--raid-frost', '--raid-storm', '--raid-light']

/** 倒在井邊那一尊擋住的地方：離中心多遠（往 `lay` 的方向）、多大（和 `raid/twins.rs` 的 `LYING` 一樣） */
export const LYING = { far: 7, r: 6 }
/** 星脈的水晶當牆的時候多寬（和 `raid/twins.rs` 的 `WALL_W` 一樣） */
export const WALL_W = 2.4

export type ColossusMove = 'slam' | 'sweep' | 'bolts' | 'beam' | 'rings' | 'meteors' | 'spokes' | 'adds' | 'nova'
export type TwinMove = 'rain' | 'drag' | 'fall' | 'swap' | 'palms' | 'ridges' | 'blade' | 'stars' | 'clash' | 'night' | 'dawn'
export type AttackKind = ColossusMove | TwinMove

/** boss 招式的名字和怎麼躲 */
export const ATTACKS: Record<AttackKind, { name: string; hint: string }> = {
  slam: { name: '天掌', hint: '離開紅圈，震波來了跳過去' },
  sweep: { name: '橫掃', hint: '繞到背後或跑遠' },
  bolts: { name: '星矢', hint: '一直走，不要停在原地' },
  beam: { name: '天光', hint: '核心露出來了！光束掃過來時衝刺穿過去' },
  rings: { name: '環震', hint: '震波到腳邊時跳起來' },
  meteors: { name: '流星雨', hint: '找沒有紅圈的地方站' },
  spokes: { name: '星環', hint: '跟著光柱轉的方向走，或衝刺穿過去' },
  adds: { name: '召喚星屑', hint: '時間到之前把水晶打掉' },
  nova: { name: '蝕', hint: '快躲進發光的結界！' },

  rain: { name: '流火', hint: '火雨一排一排掃過來，跟著空檔走' },
  drag: { name: '曳光', hint: '胸口打開了！被追的人一直跑，別停' },
  fall: { name: '墜星', hint: '離開大圈，火環來了跳過去，再回頭打胸口' },
  swap: { name: '此起彼落', hint: '商落下、參升起，先站好位置' },
  palms: { name: '交掌', hint: '離開圈；或是金環縮到底的那一刻往掌心衝' },
  ridges: { name: '星脈', hint: '站到兩道裂縫中間' },
  blade: { name: '伐', hint: '貼地的劍掃過來要跳，直劈往旁邊閃' },
  stars: { name: '三星在天', hint: '光柱走過來了，從中間鑽過去' },
  clash: { name: '日尋干戈', hint: '被鎖定的人站到祂們中間，最後一刻衝出圈' },
  night: { name: '今夕何夕', hint: '全隊擠進亮著的那盞燈下！' },
  dawn: { name: '同輝', hint: '時間到之前打碎祂們中間那隻眼睛！' },
}

/** 打哪一隻首領 */
export type Foe = 'colossus' | 'twins'
export type FoeDef = {
  name: string
  /** 選首領時的一句話 */
  blurb: string
  icon: string
  /** 三個階段的名字、換階段在血條的哪裡（剩幾成） */
  phases: readonly [string, string, string]
  ticks: readonly number[]
  /** 癱瘓的時候：大字、大字底下那一行、韌性條上寫的 */
  stagger: readonly [title: string, note: string, bar: string]
  /** 換到第二、第三階段時大字底下那一行 */
  shift: readonly [string, string]
  /** 開打前名字底下那一行 */
  intro: string
  /** 弱點在哪、特別的招怎麼對付 */
  tips: string
  /** 打贏、全滅的大字 */
  won: string
  lost: string
}
export const FOES: Record<Foe, FoeDef> = {
  colossus: {
    name: '渾天巨像',
    blurb: '守著祭壇的石巨像。兩隻大手和掃過全場的光束，第一次打從這裡開始。',
    icon: '🗿',
    phases: ['黃昏', '星夜', '蝕'],
    ticks: [0.33, 0.66],
    stagger: ['癱瘓！', '巨像動不了，全力輸出', '癱瘓中'],
    shift: ['巨像的攻勢變強了', '巨像陷入狂暴'],
    intro: '即將甦醒',
    tips: '放「天光」的時候胸口的核心會露出來，打核心和頭的傷害比較高。放「蝕」的時候全場都會被打到，要躲進發光的結界。',
    won: '渾天巨像倒下了',
    lost: '渾天巨像依然聳立',
  },
  twins: {
    name: '參商',
    blurb: '永遠見不到面的兩尊星君，共用一條血。一尊倒下、另一尊就升起來，最後一起上。招式比巨像多，也比較難。',
    icon: '🌗',
    phases: ['商在天', '參在天', '今夕何夕'],
    ticks: [0.05, 0.25, 0.6],
    stagger: ['破勢！', '弱點全開，全力輸出', '破勢'],
    shift: ['商落下，參升起', '兩尊一起出手'],
    intro: '一升一落，永不相見',
    tips: '兩尊共用一條血。商的弱點是胸口的心，放「曳光」和「墜星」的時候會打開；參的弱點是背後那圈環上的三顆星，三顆都打碎就會破勢。參的手掌拍下來時會有一圈金環，縮到底的那一刻往掌心衝，可以把祂震開。「今夕何夕」要全隊擠進亮著的那盞燈下。血剩最後一點時祂們會放「同輝」，時間內打碎中間那隻眼睛才算打贏。',
    won: '參商相見',
    lost: '參商依然不相見',
  },
}
export const FOE_IDS: Foe[] = ['colossus', 'twins']

export type Difficulty = 'easy' | 'normal' | 'hard'
export const DIFFICULTIES: { value: Difficulty; label: string }[] = [
  { value: 'easy', label: '簡單' },
  { value: 'normal', label: '普通' },
  { value: 'hard', label: '困難' },
]

/** 開局站的位置（和 raid.rs 的 `spawn` 一樣） */
export function spawnOf(seat: number, n: number): [number, number] {
  const a = (seat - (n - 1) / 2) * 0.22
  return [32 * Math.sin(a), 32 * Math.cos(a)]
}

export type Quality = 'low' | 'medium' | 'high'
export const QUALITIES: { value: Quality | 'auto'; label: string }[] = [
  { value: 'auto', label: '自動' },
  { value: 'low', label: '低' },
  { value: 'medium', label: '中' },
  { value: 'high', label: '高' },
]

export function formatTime(ms: number): string {
  const secs = Math.max(0, Math.round(ms / 1000))
  return `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`
}
