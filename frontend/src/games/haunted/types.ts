/** 鬼屋試膽：伺服器送的格式，見 backend/src/haunted.rs */

export type HauntedOptions = {
  houses: number
  thinkSecs: number
  /** 顯示下一張出事的機率 */
  showOdds: boolean
}

/** 走廊上的一張牌：`left` 是還留在上面的元寶（傳家寶是 1：還在，0：被帶走了） */
export type Laid = { kind: 'gold' | 'ghost' | 'relic'; value: number; left: number }

export type HauntedSeat = {
  online: boolean
  /** 還在屋裡 */
  inside: boolean
  decided: boolean
  /** 公布之後才有：true 再走一步、false 回家 */
  choice: boolean | null
  /** 這間撿的，回家才算數 */
  carry: number
  /** 存好的，不會再丟 */
  bank: number
  relics: number[]
  score: number
  /** 剛剛多拿的 */
  gain: number
  /** 這間最後帶走多少 */
  took: number
  ready: boolean
  wins: number
}

export type HauntedView = {
  stage: 'enter' | 'card' | 'decide' | 'choices' | 'bust' | 'houseEnd' | 'end'
  game: number
  house: number
  houseName: string
  options: HauntedOptions
  you: number | null
  path: Laid[]
  seats: HauntedSeat[]
  myChoice: boolean | null
  /** 牌堆剩幾張、其中幾張翻到就出事（房主關掉機率時是 null） */
  cards: number
  danger: number | null
  /** 每種鬼還剩幾張在用 */
  ghostsLeft: number[]
  bust: number | null
  endsIn: number | null
  nextIn: number | null
  winners: number[]
}

export type HauntedAction = { type: 'decide'; go: boolean } | { type: 'ready' }

export type HauntedParty = { view: HauntedView; action: HauntedAction; options: HauntedOptions }

/** 順序要和伺服器的 GHOST_NAMES 一樣 */
export const GHOSTS = ['紅衣小女孩', '殭屍', '虎姑婆', '水鬼', '魔神仔']

export const RELICS: [icon: string, name: string][] = [
  ['🏺', '青花瓷瓶'],
  ['🪞', '照不出人的銅鏡'],
  ['📿', '檀木佛珠'],
  ['💍', '阿祖的戒指'],
  ['🪭', '繡花摺扇'],
]
