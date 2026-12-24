/** 光跡大亂鬥：伺服器送的格式和常數，見 backend/src/trails.rs */

export type TrailsOptions = { rounds: number; pace: 'slow' | 'normal' | 'fast'; items: boolean }

export type TrailsSeat = {
  online: boolean
  alive: boolean
  score: number
  /** 這回合拿了幾分 */
  gained: number
  wins: number
  /** 每種效果到什麼時候（伺服器的時間） */
  fx: number[]
}

/** 光點：`flags` 見 `F_DRAW`、`turnOf` */
export type Wire = [x: number, y: number, a: number, flags: number]

export type TrailsView = {
  stage: 'ready' | 'play' | 'over' | 'end'
  stageMs: number
  /** 伺服器現在的時間 */
  clock: number
  /** `heads`、`trails` 是這個時間的樣子 */
  at: number
  began: number
  game: number
  round: number
  options: TrailsOptions
  you: number | null
  size: number
  inset: number
  speed: number
  seats: TrailsSeat[]
  heads: (Wire | null)[]
  /** 每個人的線：每一筆是 [半徑, x, y, x, y…] */
  trails: number[][][]
  items: [id: number, kind: number, x: number, y: number][]
  winners: number[]
  nextIn: number | null
}

export type TrailsEvent =
  | { type: 'tick'; at: number; h: (Wire | null)[]; b?: number }
  | { type: 'dead'; seat: number; by: number | null; x: number; y: number }
  | { type: 'item'; id: number; kind: number; x: number; y: number }
  | { type: 'got'; id: number; seat: number; kind: number; until: number | null }
  | { type: 'gone'; id: number }
  | { type: 'pong'; t: number; clock: number }

export type TrailsAction = { type: 'turn'; dir: -1 | 0 | 1 } | { type: 'ping'; t: number }

export type TrailsParty = { view: TrailsView; action: TrailsAction; options: TrailsOptions; event: TrailsEvent }

export const RADIUS = 3
/** 每秒轉幾弧度 */
export const TURN = 2.9

export const SLOW = 0
export const THIN = 1
export const GHOST = 2
export const WARP = 3
export const RUSH = 4
export const FAT = 5
export const MIRROR = 6
export const WIPE = 7

export type Who = 'me' | 'others' | 'all'

/** 道具（順序就是伺服器的編號） */
export const ITEMS: { icon: string; name: string; who: Who; text: string }[] = [
  { icon: '🐢', name: '慢動作', who: 'me', text: '自己變慢，比較好轉彎' },
  { icon: '🪡', name: '變細', who: 'me', text: '自己和自己的線變細' },
  { icon: '👻', name: '幽靈', who: 'me', text: '3 秒內穿過所有的線，也不留線' },
  { icon: '🌀', name: '穿牆', who: 'me', text: '撞到牆會從另一邊出來' },
  { icon: '🚀', name: '太快了', who: 'others', text: '其他人衝得停不下來' },
  { icon: '🐘', name: '變胖', who: 'others', text: '其他人和他們的線變粗' },
  { icon: '🔀', name: '左右相反', who: 'others', text: '其他人的左右反過來' },
  { icon: '🧹', name: '大掃除', who: 'all', text: '清掉全場的線' },
]

/** 這一格在畫線（不是斷開的地方） */
export const F_DRAW = 1 << 7
export const has = (flags: number, kind: number) => (flags & (1 << kind)) !== 0
/** 往哪邊轉（已經算進左右相反） */
export const turnOf = (flags: number) => (flags >> 8) - 1

export function radiusOf(flags: number): number {
  const [thin, fat] = [has(flags, THIN), has(flags, FAT)]
  return thin && !fat ? RADIUS * 0.5 : fat && !thin ? RADIUS * 2.3 : RADIUS
}

export const speedOf = (base: number, flags: number) =>
  base * (has(flags, SLOW) ? 0.6 : 1) * (has(flags, RUSH) ? 1.6 : 1)
