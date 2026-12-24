/** 台灣麻將：和 backend/src/mahjong.rs 送的格式一樣 */

/** 0–8 萬、9–17 筒、18–26 條、27–30 東南西北、31 中、32 發、33 白、34–37 春夏秋冬、38–41 梅蘭竹菊 */
export type Kind = number

export type MeldWire = {
  kind: 'chow' | 'pong' | 'kong' | 'hidden' | 'added'
  /** 別人的暗槓是 null（只看得到牌背） */
  tiles: Kind[] | null
  /** 拿的是哪一張、向誰拿的 */
  taken: Kind | null
  from: number | null
}

/** [聽哪張, 還剩幾張, 別人放槍時幾台] */
export type Wait = [kind: Kind, left: number, tai: number]

export type MjSeat = {
  /** 門風：0 東、1 南、2 西、3 北 */
  wind: number
  chips: number
  /** 手上幾張（不含吃碰的） */
  count: number
  /** 一把結束才攤開 */
  hand: Kind[] | null
  melds: MeldWire[]
  flowers: Kind[]
  discards: Kind[]
  online: boolean
  /** 電腦在代打 */
  away: boolean
  ready: boolean
  wins: number
}

export type MjResult = {
  /** 空的是流局 */
  winners: { seat: number; tile: Kind | null; tai: [name: string, tai: number][]; total: number; gain: number }[]
  /** 放槍的人；自摸是 null */
  from: number | null
  delta: number[]
}

export type MjOptions = { rounds: number; stake: number; pace: 'fast' | 'normal' | 'slow'; multi: boolean }

export type MjView = {
  /** 第幾把 */
  deal: number
  /** [圈風, 第幾局, 連幾莊] */
  place: [round: number, hand: number, streak: number]
  dealer: number
  /** 牌牆還能摸幾張 */
  left: number
  stage: 'deal' | 'turn' | 'claim' | 'pause' | 'result' | 'end'
  endsIn: number | null
  /** 這一步總共幾毫秒 */
  time: number
  turn: number
  last: { seat: number; tile: Kind } | null
  options: MjOptions
  seats: MjSeat[]
  you: number | null
  log: { place: [number, number, number]; winners: { seat: number; total: number }[]; from: number | null; delta: number[] }[]
  winners: number[]
  result: MjResult | null
  // 以下只有坐著的人才有
  hand?: Kind[]
  /** 剛摸進來的那張 */
  drawn?: Kind | null
  waits?: Wait[]
  /** 過水：下次摸牌前不能胡別人的 */
  skipped?: boolean
  /** 輪到自己：能不能自摸、能槓哪些、打哪張可以聽牌 */
  own?: { hu: boolean; kongs: Kind[]; ready: [discard: Kind, waits: Wait[]][] }
  /** 別人打的牌可以怎麼拿；`chi` 是順子最小的那張 */
  offer?: { hu: boolean; kong: boolean; pon: boolean; chi: Kind[] }
}

export type MjAction =
  | { type: 'discard'; tile: Kind }
  | { type: 'hu' }
  | { type: 'kong'; tile?: Kind }
  | { type: 'pon' }
  | { type: 'chi'; low: Kind }
  | { type: 'pass' }
  | { type: 'ready' }
  | { type: 'back' }

export type Call = 'chi' | 'pon' | 'kong' | 'hu' | 'zimo' | 'flower'
export type MjEvent =
  | { type: 'deal' }
  | { type: 'draw'; seat: number }
  | { type: 'discard'; seat: number; tile: Kind }
  | { type: 'call'; seat: number; what: Call; tile: Kind | null }
  | { type: 'washout' }

export type MjParty = { view: MjView; action: MjAction; options: MjOptions; event: MjEvent }

export const WINDS = ['東', '南', '西', '北']
const DIGITS = '一二三四五六七八九'
const REST = ['東風', '南風', '西風', '北風', '紅中', '青發', '白板', '春', '夏', '秋', '冬', '梅', '蘭', '竹', '菊']

export function tileName(kind: Kind): string {
  return kind < 27 ? `${DIGITS[kind % 9]}${'萬筒條'[Math.floor(kind / 9)]}` : (REST[kind - 27] ?? '？')
}

/** 「東風南局 連二」 */
export function placeName([round, hand, streak]: [number, number, number]): string {
  return `${WINDS[round]}風${WINDS[hand]}局${streak > 0 ? ` 連 ${streak}` : ''}`
}

/** 底和一台多少（和後端的 `STAKES` 一樣） */
export const STAKES: [base: number, tai: number][] = [
  [50, 20],
  [100, 20],
  [100, 50],
  [300, 100],
]

export const signed = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : '0')
