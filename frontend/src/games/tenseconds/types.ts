/** 十秒大亂鬥：伺服器送的格式，見 backend/src/tenseconds.rs */

export type Kind =
  | 'reaction'
  | 'mash'
  | 'math'
  | 'odd'
  | 'count'
  | 'stroop'
  | 'clock'
  | 'order'
  | 'memory'
  | 'arrows'
  | 'targets'
  | 'more'
  | 'idiom'
  | 'rps'
  | 'needle'

export type TenOptions = { rounds: number }

export type Task = {
  kind: Kind
  name: string
  how: string
  /** 成績是花的時間、次數、差幾毫秒、差千分之幾 */
  unit: 'time' | 'count' | 'diff' | 'miss'
  /** 限時（毫秒），從收到題目開始算 */
  limit: number
  /** 答錯一次加幾毫秒 */
  penalty: number
  /** 最後一關，分數加倍 */
  double: boolean
}

export type Outcome = {
  value: number
  wrong: number
  /** 排名用的，越小越好；沒完成是 null */
  total: number | null
  failed: boolean
}

export type TenSeat = {
  online: boolean
  done: boolean
  progress: number
  /** 公布之前只看得到自己的 */
  result: Outcome | null
  gained: number
  score: number
  wins: number
}

export type TenView = {
  stage: 'intro' | 'play' | 'result' | 'end'
  game: number
  round: number
  rounds: number
  options: TenOptions
  you: number | null
  task: Task
  /** 題目，玩的時候才有；格式看 Content */
  content: unknown
  /** 變色就按：已經變色了（重連的人用） */
  gone: boolean
  seats: TenSeat[]
  nextIn: number | null
  playedMs: number | null
  history: number[][] | null
  /** 玩過的關卡名稱 */
  played: string[]
  winners: number[]
}

export type TenAction =
  | { type: 'done'; value: number; wrong: number }
  | { type: 'fail' }
  | { type: 'progress'; at: number }

export type TenEvent = { type: 'go' } | { type: 'progress'; seat: number; at: number }

export type TenParty = { view: TenView; action: TenAction; options: TenOptions; event: TenEvent }

/** 每一種的題目 */
export type Content = {
  reaction: Record<string, never>
  mash: { ms: number }
  math: { questions: { text: string; options: number[]; answer: number }[] }
  odd: { rounds: { size: number; base: string; odd: string; at: number }[] }
  count: {
    questions: {
      icon: string
      other: string
      n: number
      others: number
      seed: number
      options: number[]
      answer: number
    }[]
  }
  stroop: { questions: { word: number; ink: number; answer: number }[] }
  clock: { target: number; hideAt: number }
  order: { cells: number[] }
  memory: { seq: number[]; stepMs: number }
  arrows: { arrows: { dir: number; flip: boolean }[] }
  targets: { spots: [number, number][] }
  more: { questions: { left: number; right: number; seed: number; answer: number }[] }
  idiom: { questions: { text: string; options: string[]; answer: number }[] }
  rps: { questions: { hand: number; win: boolean; answer: number }[] }
  needle: { period: number }
}

export const ICONS: Record<Kind, string> = {
  reaction: '🚦',
  mash: '👊',
  math: '🧮',
  odd: '🔍',
  count: '🐔',
  stroop: '🎨',
  clock: '⏱️',
  order: '🔢',
  memory: '🧠',
  arrows: '🧭',
  targets: '🎈',
  more: '⭐',
  idiom: '📜',
  rps: '✊',
  needle: '🎯',
}

const secs = (ms: number) => (ms / 1000).toFixed(2)

/** 成績寫成一句話 */
export function resultText(task: Task, r: Outcome | null): string {
  if (!r || r.failed) return '沒完成'
  const wrong = r.wrong > 0 ? (task.kind === 'memory' ? `，漏 ${r.wrong} 個` : `，錯 ${r.wrong}`) : ''
  if (task.unit === 'count') return `${r.value} 下`
  if (task.unit === 'diff') return `差 ${secs(r.value)} 秒`
  if (task.unit === 'miss') return r.value === 0 ? '正中間！' : `差 ${(r.value / 10).toFixed(1)}%`
  if (task.kind === 'reaction') return `${r.value} 毫秒`
  return `${secs(r.value)} 秒${wrong}`
}

/** 固定種子的亂數：散開的圖案每個人看到的位置都一樣 */
function seeded(seed: number): () => number {
  let a = (seed + 1) >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** 把 `count` 個東西散開、不重疊：回傳每個的中心（%）和每格的大小 */
export function scatter(count: number, seed: number, aspect: number): { at: [number, number][]; cols: number } {
  const rand = seeded(seed)
  const cols = Math.max(2, Math.ceil(Math.sqrt(count * 1.25 * aspect)))
  const rows = Math.ceil((count * 1.15) / cols)
  const cells = Array.from({ length: cols * rows }, (_, i) => i)
  for (let i = cells.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1))
    ;[cells[i], cells[j]] = [cells[j], cells[i]]
  }
  const at = cells.slice(0, count).map((c): [number, number] => [
    ((c % cols) + 0.5 + (rand() - 0.5) * 0.36) * (100 / cols),
    (Math.floor(c / cols) + 0.5 + (rand() - 0.5) * 0.36) * (100 / rows),
  ])
  return { at, cols: Math.max(cols, rows * aspect) }
}
