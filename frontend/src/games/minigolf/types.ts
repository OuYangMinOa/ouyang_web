/** 迷你高爾夫：伺服器送的格式，見 backend/src/minigolf.rs 和 minigolf/courses.rs */

export type P = [x: number, y: number]
/** [x, y, 寬, 高]；高是 0 的話是圓，(x, y) 是圓心、寬是半徑 */
export type Zone = [x: number, y: number, w: number, h: number]

export type Course = {
  name: string
  par: number
  size: P
  tee: P
  cup: P
  rooms: P[][]
  walls: P[][]
  blocks: P[][]
  water: Zone[]
  sand: Zone[]
  ice: Zone[]
  slopes: [Zone, P][]
  boosts: [Zone, P][]
  bumpers: [x: number, y: number, r: number][]
  portals: [P, P][]
  /** 風車：中心、葉片多長、幾片、每秒轉幾弧度 */
  mills: [P, number, number, number][]
  /** 移動的門：兩個端點、來回移動多遠、幾秒一個來回 */
  gates: [P, P, P, number][]
}

export type GolfOptions = { holes: number; secs: number }

export type GolfSeat = {
  online: boolean
  x: number
  y: number
  strokes: number
  holed: boolean
  /** 球還在滾（結果等播完才公布） */
  rolling: boolean
  done: boolean
  /** 打完的每一洞幾桿 */
  card: number[]
  total: number
  ready: boolean
  wins: number
}

export type GolfView = {
  stage: 'intro' | 'play' | 'hole' | 'end'
  stageMs: number
  /** 這一洞開始後幾毫秒（風車照這個轉） */
  clock: number
  game: number
  /** 第幾個（從 0 開始） */
  hole: number
  pars: number[]
  options: GolfOptions
  you: number | null
  course: Course
  seats: GolfSeat[]
  maxStrokes: number
  winners: number[]
  endsIn: number | null
  nextIn: number | null
}

export type Fate = 'rest' | 'water' | 'cup'

export type GolfEvent = {
  type: 'shot'
  seat: number
  hole: number
  at: number
  power: number
  /** [x, y, x, y…]，每 `FRAME_MS` 一點 */
  path: number[]
  fate: Fate
}

export type GolfAction = { type: 'shoot'; angle: number; power: number; at: number } | { type: 'ready' }

export type GolfParty = { view: GolfView; action: GolfAction; options: GolfOptions; event: GolfEvent }

export const FRAME_MS = 25
/** 球心離牆的線多近算碰到（和伺服器一樣，畫瞄準線用） */
export const HIT = 10
export const BALL = 6
const MAX_SPEED = 640
const GRASS = 190
/** 在草皮上、沒撞到東西會滾多遠 */
export const rollFar = (power: number) => (MAX_SPEED * MAX_SPEED * power) / (2 * GRASS)

/** 沒進洞記幾桿 */
export const FAILED = 10

/** 桿數的說法 */
export function verdict(strokes: number, par: number): string {
  if (strokes === 1) return '一桿進洞！'
  const over = strokes - par
  if (strokes >= FAILED) return '沒進洞'
  if (over <= -2) return '老鷹！'
  if (over === -1) return '小鳥！'
  if (over === 0) return '平標準桿'
  if (over === 1) return '柏忌'
  if (over === 2) return '雙柏忌'
  return `多 ${over} 桿`
}

export function closest([ax, ay]: P, [bx, by]: P, x: number, y: number): P {
  const [dx, dy] = [bx - ax, by - ay]
  const len = dx * dx + dy * dy
  const k = len > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / len)) : 0
  return [ax + dx * k, ay + dy * k]
}
