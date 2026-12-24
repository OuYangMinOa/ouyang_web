/** 隔山打牛：伺服器送的格式，見 backend/src/cowcannon.rs */

export type CowOptions = { hp: number; planSecs: number; teams: boolean; map: number }

export type Plan = { walk: number; angle: number; power: number; weapon: number }

export type CowSeat = {
  online: boolean
  team: number
  x: number
  y: number
  hp: number
  alive: boolean
  locked: boolean
  kills: number
  dealt: number
  wins: number
}

export type Crate = { id: number; x: number; y: number; item: number }

export type Replay = {
  frameMs: number
  plans: (Plan | null)[]
  /** 每格依座位放 [x, y, x, y…] */
  cows: number[][]
  shells: { seat: number; weapon: number; at: number; path: number[] }[]
  blasts: { at: number; x: number; y: number; r: number; weapon: number; seat: number }[]
  /** [毫秒, 座位, 血的變化, 之後剩多少] */
  hurts: [ms: number, seat: number, change: number, left: number][]
  /** [毫秒, 座位, 是不是落水, 誰幹的] */
  deaths: [ms: number, seat: number, wet: boolean, by: number | null][]
  /** [毫秒, 座位, 補給箱, 裡面是什麼] */
  picks: [ms: number, seat: number, crate: number, item: number][]
}

export type CowView = {
  stage: 'drop' | 'plan' | 'fire' | 'rest' | 'end'
  stageMs: number
  game: number
  round: number
  options: CowOptions
  you: number | null
  /** 負的往左吹 */
  wind: number
  water: number
  tideIn: number
  ground: number[]
  crates: Crate[]
  seats: CowSeat[]
  /** 自己每種砲彈剩幾發（255 是用不完） */
  ammo: number[] | null
  plan: Plan | null
  replay: Replay | null
  winners: number[]
  endsIn: number | null
}

export type CowAction = { type: 'plan'; lock: boolean } & Plan

export type CowParty = { view: CowView; action: CowAction; options: CowOptions; event: never }

export const WEAPONS = [
  { name: '牛糞彈', icon: '💩', about: '普通的一發，用不完' },
  { name: '三連發', icon: '🎯', about: '一次三顆，散得開一點' },
  { name: '大西瓜', icon: '🍉', about: '超大爆炸，離遠一點再丟' },
  { name: '彈跳球', icon: '🏀', about: '落地會彈，最多四下，碰到牛就炸' },
  { name: '鑽地蘿蔔', icon: '🥕', about: '鑽進山裡直直前進，從另一邊飛出來' },
  { name: '花灑', icon: '🌧️', about: '飛到最高點散成五顆' },
  { name: '土堆', icon: '⛰️', about: '落地變成一座小山，可以擋砲彈、墊高自己' },
  { name: '瞬間移動', icon: '🌀', about: '砲彈落在哪，你就到哪（小心別落海）' },
  { name: '鮮奶', icon: '🥛', about: '這回合不開砲，補 35 血' },
] as const

export const MILK = 8
export const WARP = 7
export const MOUND = 6
export const DRILL = 4
/** 補給箱裡的急救牛奶（補 30 血） */
export const CRATE_MILK = 100

export const itemName = (item: number) => (item === CRATE_MILK ? '急救牛奶' : `${WEAPONS[item].name} +1`)
export const itemIcon = (item: number) => (item === CRATE_MILK ? '🥛' : WEAPONS[item].icon)

export const TEAMS = ['紅隊', '藍隊'] as const
