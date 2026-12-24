/** 水球大戰：伺服器送的格式和常數，見 backend/src/waterballs.rs */

export type BallsOptions = { goal: number; teams: boolean; map: number }

/** [水球數, 水柱多長, 鞋子, 會不會踢, 別針] */
export type Stats = [count: number, range: number, shoes: number, kick: number, pins: number]

export type BallsSeat = {
  online: boolean
  alive: boolean
  team: number
  /** 贏了幾回合 */
  rounds: number
  kos: number
  wins: number
  stats: Stats
  trap: { until: number; taps: number; need: number } | null
}

/** `flags`：方向（3 位）、面向（3 位）、困住、剛掙脫 */
export type Wire = [x: number, y: number, flags: number]
export type BalloonWire = [id: number, owner: number, x: number, y: number, range: number, burst: number, slide: number]
export type Loot = [x: number, y: number, kind: number]

export type BallsView = {
  stage: 'ready' | 'play' | 'over' | 'end'
  stageMs: number
  clock: number
  /** 下面的地圖、水球、人是這個時間的樣子 */
  at: number
  game: number
  round: number
  options: BallsOptions
  you: number | null
  map: number
  w: number
  h: number
  tiles: number[]
  items: Loot[]
  balloons: BalloonWire[]
  bodies: (Wire | null)[]
  /** 漲潮：第一格什麼時候、每格隔多久、已經淹了幾格 */
  tide: [at: number, gap: number, count: number] | null
  seats: BallsSeat[]
  champions: number[]
  winners: number[]
  nextIn: number | null
}

export type BallsEvent =
  | { type: 'tick'; at: number; p: (Wire | null)[] }
  | { type: 'drop'; b: BalloonWire }
  | { type: 'slide'; at: number; seat: number | null; b: BalloonWire }
  | {
      type: 'burst'
      at: number
      /** 每顆：編號、哪一格、往上右下左各噴幾格、主人 */
      b: [id: number, x: number, y: number, up: number, right: number, down: number, left: number, owner: number][]
      crates: [number, number][]
      loot: Loot[]
      lost: [number, number][]
    }
  | { type: 'take'; seat: number; x: number; y: number; kind: number; stats: Stats }
  | { type: 'trap'; at: number; seat: number; by: number; need: number; until: number }
  | { type: 'tap'; seat: number; taps: number }
  | { type: 'free'; seat: number; by: number | null }
  | { type: 'out'; seat: number; by: number | null; how: 'pop' | 'drown' | 'tide'; x: number; y: number; loot: Loot[] }
  | { type: 'pong'; t: number; clock: number }

export type BallsAction = { type: 'move'; dir: Dir } | { type: 'drop' } | { type: 'ping'; t: number }

export type BallsParty = { view: BallsView; action: BallsAction; options: BallsOptions; event: BallsEvent }

/** 不動、上、右、下、左 */
export type Dir = 0 | 1 | 2 | 3 | 4

export const FLOOR = 0
export const ROCK = 1
export const CRATE = 2

export const dirOf = (flags: number) => (flags & 7) as Dir
export const faceOf = (flags: number) => ((flags >> 3) & 7) as Dir
export const F_TRAP = 1 << 6
export const F_SAFE = 1 << 7

/** 水柱留多久（毫秒） */
export const WATER = 450
export const FUSE = 2500
export const speedOf = (shoes: number) => 3.5 + 0.5 * shoes
/** 踢出去的水球一秒滑幾格 */
export const SLIDE = 9

export const ITEMS: { icon: string; name: string; text: string }[] = [
  { icon: '🎈', name: '水球 +1', text: '可以同時多放一顆，最多 6 顆' },
  { icon: '🌊', name: '水柱 +1', text: '噴得更遠，最多 7 格' },
  { icon: '👟', name: '跑鞋', text: '跑得更快，最多 5 雙' },
  { icon: '🦵', name: '飛踢', text: '往水球走就會把它踢出去' },
  { icon: '🧷', name: '別針', text: '困在泡泡裡時按一下就戳破，最多 2 支' },
  { icon: '⚡', name: '超級水柱', text: '水柱直接加到最長' },
]

export const MAPS = ['隨機', '棋盤鎮', '水池廣場', '長巷', '亂石堆']
