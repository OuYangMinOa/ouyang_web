/** 吃不下了：伺服器送的格式，見 backend/src/buffet.rs */

export type BuffetOptions = {
  /** 打幾攤；0 是打到有人滿 66 */
  deals: number
  /** 只用剛好夠的編號，每一盤都在場上 */
  tight: boolean
  thinkSecs: number
}

export type Placed = {
  seat: number
  dish: number
  row: number
  /** 吃掉的那幾盤，沒吃是空的 */
  eaten: number[]
  calories: number
}

export type BuffetSeat = {
  online: boolean
  chosen: boolean
  /** 這攤、整局吃進去的熱量 */
  deal: number
  total: number
  ready: boolean
  wins: number
}

export type BuffetView = {
  stage: 'choose' | 'serve' | 'take' | 'dealEnd' | 'end'
  game: number
  deal: number
  turn: number
  options: BuffetOptions
  you: number | null
  rows: number[][]
  hand: number[] | null
  picked: number | null
  seats: BuffetSeat[]
  /** 掀開之後照編號排好的，`step` 是下一盤要上的 */
  served: { seat: number; dish: number }[]
  step: number
  last: Placed | null
  taker: number | null
  endsIn: number | null
  nextIn: number | null
  /** 每一攤每個人的熱量 */
  history: number[][]
  winners: number[]
}

export type BuffetAction = { type: 'pick'; dish: number } | { type: 'take'; row: number } | { type: 'ready' }

export type BuffetParty = { view: BuffetView; action: BuffetAction; options: BuffetOptions }

export const ROW_MAX = 5
export const FULL = 66
export const HAND = 10

/** 一盤的熱量，和伺服器同一套 */
export function calories(dish: number): number {
  if (dish === 55) return 7
  if (dish % 11 === 0) return 5
  if (dish % 10 === 0) return 3
  if (dish % 5 === 0) return 2
  return 1
}

export const rowCalories = (row: number[]) => row.reduce((sum, d) => sum + calories(d), 0)

/** 現在上這盤會放到哪一桌；null 是比每一桌都小 */
export function rowFor(rows: number[][], dish: number): number | null {
  let best: number | null = null
  rows.forEach((row, r) => {
    const last = row[row.length - 1]
    if (last < dish && (best === null || last > rows[best][rows[best].length - 1])) best = r
  })
  return best
}

type Food = [icon: string, name: string]

// 熱量越高的菜越油；同一個編號永遠是同一道菜
const FOODS: Record<number, Food[]> = {
  1: [
    ['🥗', '生菜沙拉'], ['🥒', '小黃瓜'], ['🍅', '番茄'], ['🥦', '燙花椰菜'], ['🌽', '玉米'], ['🍄', '烤香菇'],
    ['🥕', '紅蘿蔔'], ['🍎', '蘋果'], ['🍉', '西瓜'], ['🍵', '熱茶'], ['🥬', '燙青菜'], ['🍓', '草莓'], ['🥝', '奇異果'],
    ['🍇', '葡萄'], ['🫛', '毛豆'], ['🍍', '鳳梨'], ['🥚', '茶葉蛋'],
  ],
  2: [['🍙', '飯糰'], ['🍣', '壽司'], ['🥟', '水餃'], ['🍞', '吐司'], ['🍢', '關東煮'], ['🦐', '白灼蝦']],
  3: [['🍜', '牛肉麵'], ['🍛', '咖哩飯'], ['🍝', '義大利麵'], ['🍲', '麻辣鍋'], ['🥘', '海鮮燉飯']],
  5: [['🍔', '雙層漢堡'], ['🍟', '特大薯條'], ['🍕', '起司披薩'], ['🍗', '炸雞桶'], ['🌭', '大亨堡'], ['🍩', '甜甜圈'], ['🥓', '培根塔']],
  7: [['🎂', '三層奶油蛋糕']],
}

export function dishOf(dish: number): Food {
  const list = FOODS[calories(dish)]
  return list[(dish * 7) % list.length]
}
