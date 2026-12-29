import type { PartyTypes } from '../shared/useParty'

export type MapId = 'frost' | 'lantern' | 'pirate' | 'toys' | 'park' | 'moon' | 'taiwan'
/** 場景（`maps/` 底下的資料夾）：每張地圖有前後半場兩個 */
export type WorldId = MapId | 'aurora' | 'terrace' | 'volcano' | 'kitchen' | 'manor' | 'abyss' | 'islets'

/** 前半場幾洞，第 10 洞開始是後半場（後端 `minigolf/maps.rs` 的 FRONT） */
export const FRONT = 9
/** 後半場幾洞；選項的洞數選這個就是只打後半場 */
export const BACK = 5

export interface GolfOptions {
  map: MapId
  /** 打幾洞；`BACK` 是只打後半場 */
  holes: number
  /** 一洞最多幾秒 */
  secs: number
  /** 球會不會互撞 */
  collide: boolean
}

export interface GolfSeat {
  online: boolean
  strokes: number
  holed: boolean
  done: boolean
  /** 打完的每一洞幾桿 */
  card: number[]
  total: number
  ready: boolean
  wins: number
  /** 這個座位最後處理到第幾個「打」的動作（收下或拒絕） */
  ack: number
}

/** 已經定案的狀態：第幾步、每一顆球、每一個開關（從第幾步、到第幾步、第幾次）、割過的稻子 */
export interface Base {
  tick: number
  balls: number[][]
  lit: number[][]
  mown: number[]
}

/** [第幾步, 座位, 方向, 力道] */
export type GolfShot = [number, number, number, number]

export interface GolfView {
  stage: 'intro' | 'play' | 'hole' | 'end'
  /** 這一局開始後幾毫秒；`holeAt` 是這一洞開始的時間（同一個時鐘） */
  clock: number
  holeAt: number
  stageMs: number
  game: number
  /** 第幾個；`list` 是每一個對到地圖的第幾洞 */
  hole: number
  list: number[]
  pars: number[]
  options: GolfOptions
  you: number | null
  base: Base
  /** 那之後的每一桿 */
  shots: GolfShot[]
  seats: GolfSeat[]
  maxStrokes: number
  winners: number[]
  endsIn: number | null
  nextIn: number | null
  /** 物理和地圖檔的版本 */
  version: number
}

export interface GolfParty extends PartyTypes {
  view: GolfView
  options: GolfOptions
  action:
    | { type: 'shoot'; id: number; tick: number; yaw: number; power: number }
    | { type: 'ping'; t: number }
    | { type: 'ready' }
  event: { type: 'pong'; t: number; clock: number }
}

/** 沒進洞記幾桿 */
export const FAILED = 14

/** 這一洞打得怎樣 */
export function verdict(strokes: number, par: number): string {
  if (strokes >= FAILED) return '沒進洞'
  if (strokes === 1) return '一桿進洞'
  const names: Record<number, string> = { [-3]: '信天翁', [-2]: '老鷹', [-1]: '小鳥', 0: '平標準桿', 1: '柏忌', 2: '雙柏忌' }
  return names[strokes - par] ?? (strokes < par ? `低於標準桿 ${par - strokes} 桿` : `高於標準桿 ${strokes - par} 桿`)
}
