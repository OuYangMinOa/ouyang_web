/** 企鵝相撲：伺服器送的格式，見 backend/src/penguins.rs */

/** 冰面一秒減多少速度、全力衝的初速（六角形邊長／秒）；和伺服器一樣，用來預估會停在哪 */
export const DRAG = 4.0
export const MAX_SPEED = 8.4

export type Hex = [q: number, r: number]
export type Aim = { angle: number; power: number }

export type PenguinsOptions = { goal: number; aimSecs: number; fish: boolean }

export type PenguinSeat = {
  online: boolean
  alive: boolean
  x: number
  y: number
  /** 0～2，吃魚變胖 */
  fat: number
  locked: boolean
  /** 贏了幾盤 */
  points: number
  /** 這個房間贏過幾局 */
  wins: number
}

export type Replay = {
  frameMs: number
  /** 先亮箭頭這麼久才出發 */
  leadMs: number
  fish: (Hex | null)[]
  fat: number[]
  /** 每格依座位放 [x, y, x, y…] */
  frames: number[][]
  /** [毫秒, x, y, 多大力] */
  hits: [ms: number, x: number, y: number, power: number][]
  falls: [ms: number, seat: number][]
  eats: [ms: number, seat: number, fish: number][]
  aims: (Aim | null)[]
}

export type PenguinsView = {
  stage: 'ready' | 'aim' | 'slide' | 'sink' | 'setEnd' | 'end'
  stageMs: number
  game: number
  set: number
  round: number
  options: PenguinsOptions
  you: number | null
  /** [q, r, 1 是裂了] */
  tiles: [q: number, r: number, cracked: 0 | 1][]
  fish: (Hex | null)[]
  seats: PenguinSeat[]
  aim: Aim | null
  replay: Replay | null
  sinking: Hex[]
  sunk: number[]
  setWinner: number | null
  winners: number[]
  endsIn: number | null
  nextIn: number | null
}

export type PenguinsAction = { type: 'aim'; angle: number; power: number; lock: boolean }

export type PenguinsParty = { view: PenguinsView; action: PenguinsAction; options: PenguinsOptions; event: never }

/** 六角座標 → 平面（尖角朝上，邊長 1） */
export const center = (q: number, r: number): [number, number] => [Math.sqrt(3) * (q + r / 2), 1.5 * r]

/** 平面上這一點在哪一塊 */
export function hexAt(x: number, y: number): Hex {
  const r = y / 1.5
  const q = x / Math.sqrt(3) - r / 2
  const s = -q - r
  let [rq, rr] = [Math.round(q), Math.round(r)]
  const rs = Math.round(s)
  const [dq, dr, ds] = [Math.abs(rq - q), Math.abs(rr - r), Math.abs(rs - s)]
  if (dq > dr && dq > ds) rq = -rr - rs
  else if (dr > ds) rr = -rq - rs
  return [rq, rr]
}

export const radius = (fat: number) => 0.56 + 0.1 * fat
/** 這一下初速多少、沒撞到東西會滑多遠 */
export const speed = (power: number, fat: number) => MAX_SPEED * power * (1 - 0.07 * fat)
export const glide = (power: number, fat: number) => speed(power, fat) ** 2 / (2 * DRAG)
/** 要滑這麼遠得用多大力 */
export const powerFor = (distance: number, fat: number) =>
  Math.min(1, Math.sqrt(2 * DRAG * distance) / (MAX_SPEED * (1 - 0.07 * fat)))
