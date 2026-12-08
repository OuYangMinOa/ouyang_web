// 星穹討伐的數值和名稱。伺服器（`backend/src/raid.rs`）有一份一樣的數值：傷害、冷卻以伺服器的為準，
// 這裡的拿來決定「什麼時候可以再放」和畫面上的說明，改的時候兩邊要一起改。

/** 場地半徑（玩家走得到的範圍） */
export const ARENA = 40
/** boss 身體擋住的範圍：走不進去 */
export const BOSS_BLOCK = 8.5
/** boss 核心、頭的高度 */
export const CORE_Y = 9
export const HEAD_Y = 14.2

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
  /** 持續照著瞄準的方向（焚天） */
  | 'beam'
  /** 落在 boss 身上 */
  | 'boss'

export type SpellDef = {
  name: string
  icon: string
  /** 冷卻（秒）；大招是 0（要存滿能量） */
  cd: number
  kind: SpellKind
  /** 飛行速度（公尺／秒） */
  speed?: number
  /** 施法動作：刺、連發、高舉、橫掃、懸浮 */
  pose: 'thrust' | 'rapid' | 'raise' | 'sweep' | 'float' | 'lance'
  blurb: string
}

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
    blurb: '傷害最高。按住攻擊鍵蓄成爆炎彈，隕火砸下去留一片火海。',
    spells: [
      { name: '炎彈', icon: '🔥', cd: 0.42, kind: 'bolt', speed: 55, pose: 'thrust', blurb: '點一下丟一顆；按住 0.8 秒蓄成爆炎彈，傷害和韌性都高很多。' },
      { name: '隕火', icon: '☄️', cd: 9, kind: 'ground', pose: 'raise', blurb: '對準的地方 1 秒後砸下一顆隕石，留下燒 4 秒的火海。' },
      { name: '烈焰突進', icon: '💨', cd: 11, kind: 'self', pose: 'thrust', blurb: '往前衝一大段（衝的時候打不到），之後 6 秒傷害提高 25%。' },
      { name: '焚天', icon: '🌋', cd: 0, kind: 'beam', pose: 'lance', blurb: '持續 3 秒的烈焰光束，照著準星燒。' },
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
    blurb: '血比較厚。冰槍累積韌性最快，霜壁結界替大家擋傷害，永冬讓巨像變慢。',
    spells: [
      { name: '冰稜', icon: '❄️', cd: 0.2, kind: 'bolt', speed: 75, pose: 'rapid', blurb: '按住連發。' },
      { name: '冰槍', icon: '🧊', cd: 7, kind: 'bolt', speed: 62, pose: 'lance', blurb: '一發很痛的冰槍，累積很多韌性。' },
      { name: '霜壁結界', icon: '🛡️', cd: 16, kind: 'self', pose: 'raise', blurb: '在腳下張開 6 秒的結界，裡面的人受到的傷害只剩四成。' },
      { name: '永冬', icon: '🌨️', cd: 0, kind: 'boss', pose: 'float', blurb: '巨像被暴風雪包住 8 秒：持續受傷、動作變慢。' },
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
    blurb: '電弧瞬間命中、每四下一次落雷。雷躍閃到別處，雷印讓全隊的傷害都變高。',
    spells: [
      { name: '電弧', icon: '⚡', cd: 0.34, kind: 'zap', pose: 'rapid', blurb: '按住連發，瞬間命中；每四下一次落雷（爆擊）。' },
      { name: '雷躍', icon: '🌀', cd: 6, kind: 'self', pose: 'thrust', blurb: '瞬間閃到前面 11 公尺，之後 5 秒內四下電弧必定爆擊。' },
      { name: '雷印', icon: '🎯', cd: 12, kind: 'boss', pose: 'sweep', blurb: '在巨像身上烙 6 秒的印：全隊傷害提高 15%，結束時引爆。' },
      { name: '萬雷', icon: '⛈️', cd: 0, kind: 'boss', pose: 'float', blurb: '3 秒內落下十二道雷。' },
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
    blurb: '光矢打中就替血最少的隊友補血。癒光陣、聖盾保住大家，復甦聖歌把倒下的人全部拉起來。',
    spells: [
      { name: '光矢', icon: '✨', cd: 0.4, kind: 'bolt', speed: 60, pose: 'rapid', blurb: '按住連發，打中替血最少的隊友補血；每三發一次聖光（爆擊）。' },
      { name: '癒光陣', icon: '💚', cd: 10, kind: 'self', pose: 'raise', blurb: '在腳下放 7 秒的光陣，站在裡面的人持續回血。' },
      { name: '聖盾', icon: '🔰', cd: 14, kind: 'self', pose: 'sweep', blurb: '附近的隊友得到擋 60 點傷害的護盾，持續 7 秒。' },
      { name: '復甦聖歌', icon: '🎶', cd: 0, kind: 'self', pose: 'float', blurb: '倒下的人全部站起來、全隊大量回血，並短暫無敵。' },
    ],
  },
}

export function classOf(value: unknown): ClassId {
  return CLASS_IDS.includes(value as ClassId) ? (value as ClassId) : 'pyro'
}

/** 蓄滿爆炎彈要按住多久（秒） */
export const CHARGE_TIME = 0.8
/** 焚天持續多久、多久打一下 */
export const BEAM_TIME = 3.2
export const BEAM_EVERY = 0.2
/** 雷躍的距離、烈焰突進的距離和時間 */
export const BLINK = 11
export const FLAME_DASH = 15
export const FLAME_DASH_TIME = 0.34
/** 大招要存多少 */
export const ULT = 100

/** 移動 */
export const MOVE = {
  speed: 7.2,
  /** 施法、蓄力時走多快 */
  castSpeed: 5,
  accel: 60,
  airAccel: 22,
  gravity: 27,
  jump: 9.8,
  jump2: 8.8,
  /** 衝刺的速度（公尺／秒）和時間 */
  dash: 26,
  dashTime: 0.26,
  dashes: 3,
  dashRecharge: 2.2,
}

/** 救人：離多近、按住幾秒 */
export const REVIVE_REACH = 3
export const REVIVE_TIME = 3

/** 打中的部位（和 raid.rs 的 `PART_*` 一樣） */
export const PART = { body: 0, head: 1, core: 2, handL: 3, handR: 4 } as const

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

export type AttackKind = 'slam' | 'sweep' | 'bolts' | 'beam' | 'rings' | 'meteors' | 'spokes' | 'adds' | 'nova'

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
}

export const BOSS_NAME = '渾天巨像'
export const PHASE_NAMES = ['黃昏', '星夜', '蝕']

export type Difficulty = 'easy' | 'normal' | 'hard'
export const DIFFICULTIES: { value: Difficulty; label: string }[] = [
  { value: 'easy', label: '簡單' },
  { value: 'normal', label: '普通' },
  { value: 'hard', label: '困難' },
]

/** 開局站的位置（和 raid.rs 的 `spawn` 一樣） */
export function spawnOf(seat: number, n: number): [number, number] {
  const a = (seat - (n - 1) / 2) * 0.26
  return [27 * Math.sin(a), 27 * Math.cos(a)]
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
