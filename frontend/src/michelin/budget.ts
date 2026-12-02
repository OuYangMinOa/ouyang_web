// 價位：每人大約多少錢（新台幣，套餐的起價，不含一成服務費和酒水）。
// 米其林只給 $～$$$$，星級餐廳另外從店家的菜單、官網或報導整理了金額（restaurants.json 的 cost）；
// 必比登照指南的標準算 1,000 以內；查不到的店沒有金額。後端的同一套在 backend/src/michelin.rs（Cost、Budget）。

import type { Restaurant } from './data'

export type Meal = 'lunch' | 'dinner'

/** 必比登的標準：每人 1,000 元以內 */
export const BIB_MAX_COST = 1000

/** 時段 HH:MM 是哪一餐：16:00 以前算午餐，跟空位頁的午餐、晚餐一樣切 */
export function mealOf(time: string): Meal {
  return time < '16:00' ? 'lunch' : 'dinner'
}

/** 那一餐每人大約多少：只寫了一餐的，另一餐也用它；必比登算 1,000；查不到是 null */
export function mealCost(r: Restaurant, meal: Meal): number | null {
  const cost = r.cost
  if (!cost) return r.award === 'bib' ? BIB_MAX_COST : null
  return meal === 'lunch' ? (cost.lunch ?? cost.dinner ?? null) : (cost.dinner ?? cost.lunch ?? null)
}

/** 5880 → 5,880 */
export function money(amount: number) {
  return amount.toLocaleString('en-US')
}

/** 短的寫法：「午 5,880・晚 8,880」「每人 4,750」「晚 5,980」；沒有金額是 null（必比登另外寫） */
export function costShort(r: Restaurant): string | null {
  const cost = r.cost
  if (!cost) return null
  const { lunch, dinner } = cost
  if (lunch !== undefined && dinner !== undefined) {
    return lunch === dinner ? `每人 ${money(dinner)}` : `午 ${money(lunch)}・晚 ${money(dinner)}`
  }
  if (dinner !== undefined) return `晚 ${money(dinner)}`
  if (lunch !== undefined) return `午 ${money(lunch)}`
  return null
}

/** 店家卡片上的一句：「午餐 5,880、晚餐 8,880 元起」 */
export function costSentence(r: Restaurant): string | null {
  const cost = r.cost
  if (!cost) return null
  const { lunch, dinner } = cost
  if (lunch !== undefined && dinner !== undefined) {
    return lunch === dinner ? `每人 ${money(dinner)} 元起` : `午餐 ${money(lunch)}、晚餐 ${money(dinner)} 元起`
  }
  if (dinner !== undefined) return `晚餐 ${money(dinner)} 元起`
  if (lunch !== undefined) return `午餐 ${money(lunch)} 元起`
  return null
}

/** 2026-07 → 2026/7 */
export function asOfLabel(asOf: string) {
  const [y, m] = asOf.split('-')
  return `${y}/${Number(m)}`
}

/** 預算的範圍（含頭尾），沒給的那頭不限 */
export type BudgetRange = { min?: number; max?: number }

export function inBudget(cost: number, range: BudgetRange) {
  return (range.min === undefined || cost >= range.min) && (range.max === undefined || cost <= range.max)
}

/** 這家有沒有哪一餐在範圍裡；沒有金額的不算 */
export function fitsBudget(r: Restaurant, range: BudgetRange) {
  return (['lunch', 'dinner'] as const).some((meal) => {
    const cost = mealCost(r, meal)
    return cost !== null && inBudget(cost, range)
  })
}

/** 地圖「篩選」的價位：勾好幾個是符合其中一個；午餐、晚餐落在不同區間的店兩個都算 */
export const BUDGET_BANDS = [
  { key: 'b1', label: '1,000 以下', range: { max: 1000 } },
  { key: 'b2', label: '1,000–2,000', range: { min: 1001, max: 2000 } },
  { key: 'b4', label: '2,000–4,000', range: { min: 2001, max: 4000 } },
  { key: 'b6', label: '4,000–6,000', range: { min: 4001, max: 6000 } },
  { key: 'top', label: '6,000 以上', range: { min: 6001 } },
] as const satisfies readonly { key: string; label: string; range: BudgetRange }[]

export type BudgetBand = (typeof BUDGET_BANDS)[number]['key']

/** 這家落在哪幾個區間（午餐、晚餐各算一次）；沒有金額是空的 */
export function bandsOf(r: Restaurant): BudgetBand[] {
  return BUDGET_BANDS.filter((band) => fitsBudget(r, band.range)).map((band) => band.key)
}

/** 空位頁的價位選單：多半是「幾千以內」，另外一個給想吃好一點的 */
export const BUDGET_LIMITS = [
  { value: 'all', label: '不限價位', range: null },
  { value: 'max2000', label: '每人 2,000 以下', range: { max: 2000 } },
  { value: 'max3000', label: '每人 3,000 以下', range: { max: 3000 } },
  { value: 'max4000', label: '每人 4,000 以下', range: { max: 4000 } },
  { value: 'max5000', label: '每人 5,000 以下', range: { max: 5000 } },
  { value: 'max6000', label: '每人 6,000 以下', range: { max: 6000 } },
  { value: 'min6000', label: '每人 6,000 以上', range: { min: 6000 } },
] as const satisfies readonly { value: string; label: string; range: BudgetRange | null }[]

export type BudgetLimit = (typeof BUDGET_LIMITS)[number]['value']

export function isBudgetLimit(value: unknown): value is BudgetLimit {
  return BUDGET_LIMITS.some((b) => b.value === value)
}

export function budgetRange(limit: BudgetLimit): BudgetRange | null {
  return BUDGET_LIMITS.find((b) => b.value === limit)?.range ?? null
}
