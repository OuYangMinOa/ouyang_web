/** 心電感應：伺服器送的格式，見 backend/src/telepathy.rs */

export type TelepathyOptions = {
  /** 每個人出幾題 */
  rounds: number
  writeSecs: number
  guessSecs: number
}

export type Spectrum = { left: string; right: string }

export type TelepathySeat = {
  online: boolean
  score: number
  /** 這題拿到的 */
  gained: number
  wrote: boolean
  locked: boolean
  ready: boolean
  wins: number
}

/** 自己這一輪要出的題 */
export type Draft = {
  cards: Spectrum[]
  pick: number
  target: number
  clue: string | null
  swapped: boolean
}

export type Question = Spectrum & {
  sender: number
  clue: string
  /** 這一輪的第幾題、共幾題 */
  no: number
  of: number
  /** 只有出題的人看得到，公布之後大家才看得到 */
  target: number | null
}

/** [座位, 指針, 分數] */
export type Guess = [seat: number, at: number, points: number]

export type Record = Spectrum & { sender: number; clue: string; target: number; guesses: Guess[] }

export type TelepathyView = {
  stage: 'write' | 'guess' | 'reveal' | 'end'
  game: number
  round: number
  options: TelepathyOptions
  you: number | null
  seats: TelepathySeat[]
  draft: Draft | null
  question: Question | null
  myGuess: number | null
  guesses: Guess[] | null
  endsIn: number | null
  nextIn: number | null
  winners: number[]
  /** 全體默契指數（0～100） */
  harmony: number | null
  records: Record[] | null
}

export type TelepathyAction =
  | { type: 'clue'; card: number; text: string }
  | { type: 'swap' }
  | { type: 'guess'; at: number; lock: boolean }
  | { type: 'ready' }

export type TelepathyParty = { view: TelepathyView; action: TelepathyAction; options: TelepathyOptions }

export const MAX_CLUE = 20

/** 計分的扇形：差多少以內得幾分，和伺服器的 points 一樣 */
export const BANDS = [
  { within: 17, points: 2 },
  { within: 10, points: 3 },
  { within: 4, points: 4 },
]

/** 默契指數的評語 */
export function harmonyText(h: number): string {
  if (h >= 90) return '根本是同一個人'
  if (h >= 75) return '心有靈犀'
  if (h >= 60) return '默契不錯，可以一起開店'
  if (h >= 45) return '有時候接得上線'
  if (h >= 25) return '訊號不太好'
  return '你們真的認識嗎？'
}
