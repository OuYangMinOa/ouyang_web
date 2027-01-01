/**
 * 多人拼圖跟伺服器之間的訊息（後端見 `backend/src/jigsaw.rs`）。座標的單位都是千分之一片。
 * 「手」是一次拿著的東西：每一組各記一片，第一片是滑鼠抓著的。
 */

import type { Shape } from './cut'

/** 訊息的格式改到舊的看不懂時，跟後端的 `PROTOCOL` 一起加一 */
export const PROTOCOL = 2

export type Info = {
  id: string
  title: string
  cols: number
  rows: number
  /** 拼片切成哪一種形狀 */
  shape: Shape
  /** 每一片的凸耳照它產生（`cut.ts`），每個人看到的都一樣 */
  seed: number
  width: number
  height: number
  created_at: string
}

export type Done = {
  at: string
  /** 實際有人在動手的秒數 */
  secs: number
  /** 一共幾個人接過；`by` 只列前幾名 */
  people: number
  by: [name: string, pieces: number][]
}

export type StateMessage = Info & {
  type: 'state'
  /** 桌面的範圍 [x0, y0, x1, y1]，底板在 (0, 0) 到 (cols, rows) */
  table: [number, number, number, number]
  /** 固定在底板上的片 */
  locked: number[]
  /** 每組是 [位移 x, 位移 y, 片, 片, …]，後面的疊在上面 */
  groups: number[][]
  joined: number
  people: [id: number, name: string, color: number, snaps: number, x: number, y: number][]
  /** 誰拿著什麼：[id, x, y, 片, 片, …]，x、y 是滑鼠減掉第一組的位移，後面是手 */
  held: number[][]
  done: Done | null
}

/** 放下的時候吸過去、接起來的一組 */
export type Hit = {
  /** 手上的哪一片（它那一組） */
  p: number
  x: number
  y: number
  /** 接上了哪幾組（每組編號最小的那片） */
  j: number[]
  /** 接完這組有幾片 */
  n: number
  /** 固定在底板上了 */
  lock: boolean
}

export type DropEvent = {
  e: 'drop'
  id: number
  /** 手上的第一片、這一手有幾組 */
  p: number
  k: number
  /** 第一組移到哪裡（吸過去之前），其他的移動一樣多 */
  x: number
  y: number
  hits: Hit[]
  /** 整張接上幾片、這個人接上幾片 */
  c: number
  s: number
}

export type TableEvent =
  | { e: 'join'; p: [id: number, name: string, color: number, snaps: number] }
  | { e: 'leave'; id: number }
  | { e: 'name'; id: number; name: string }
  /** 真的拿起來的這一手；x、y 是滑鼠減掉第一組的位移 */
  | { e: 'grab'; id: number; p: number[]; x: number; y: number }
  | DropEvent
  | { e: 'done'; done: Done }
  | { e: 'again'; id: number }
  /** 點了一個「？」；位置跟滑鼠一樣壓成 0～65534 */
  | { e: 'ping'; id: number; x: number; y: number }

/** 聊天的一句話 */
export type Line = {
  /** 誰說的；只有剛說的那幾句有意義，存過再載入的是 0 */
  id: number
  name: string
  color: number
  text: string
  /** Unix 秒 */
  at: number
}

export type ServerMessage =
  | { type: 'welcome'; you: number; owner: boolean }
  | StateMessage
  | { type: 'ev'; e: TableEvent[] }
  /** `all`：這是全部（剛連上、被清掉了），換掉手上的 */
  | { type: 'chat'; all?: boolean; lines: Line[] }
  /** 手上的第一片在別人手上，這一手都沒拿到 */
  | { type: 'deny'; p: number }
  | { type: 'notice'; message: string }
  | { type: 'error'; code: string; message: string }

export type ClientMessage =
  | { type: 'grab'; p: number[]; x: number; y: number }
  /** 第一組放在 (x, y) */
  | { type: 'drop'; x: number; y: number; r: number }
  | { type: 'name'; name: string }
  | { type: 'sync' }
  | { type: 'again'; key?: string }
  | { type: 'say'; text: string }
  | { type: 'wipe'; key?: string }
  | { type: 'ping'; x: number; y: number }

/** 列表上的一張（`GET /api/games/jigsaw?ids=`） */
export type Summary = Omit<Info, 'seed'> & {
  joined: number
  updated_at: string
  finished_at: string | null
  mine: boolean
  online: number
}
