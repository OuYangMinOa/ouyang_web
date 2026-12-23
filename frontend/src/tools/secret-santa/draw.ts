import { packTexts, unpackTexts } from '../kit/link'
import type { Rng } from '../kit/random'

/** 不能抽到：key 是送的人，值是不能送給誰 */
export type Bans = Record<string, string[]>

/** 每個人剛好送一個人、收一份，不會抽到自己、也避開 bans；排不出來回傳 null */
export function assign(names: string[], bans: Bans, rng: Rng): Map<string, string> | null {
  // 先隨機排，再用增廣路徑配對：一定找得到（只要真的有解），而且結果是亂的
  const givers = rng.sample(names, names.length)
  const options = new Map(givers.map((g) => [g, rng.sample(names.filter((n) => n !== g && !bans[g]?.includes(n)), names.length)]))
  const takenBy = new Map<string, string>()
  const place = (giver: string, seen: Set<string>): boolean => {
    for (const to of options.get(giver)!) {
      if (seen.has(to)) continue
      seen.add(to)
      const holder = takenBy.get(to)
      if (holder === undefined || place(holder, seen)) {
        takenBy.set(to, giver)
        return true
      }
    }
    return false
  }
  for (const g of givers) if (!place(g, new Set())) return null
  const result = new Map([...takenBy].map(([to, g]) => [g, to]))
  // 配對演算法會有偏好，再隨機交換幾次，讓每種組合的機會差不多
  for (let i = 0; i < names.length * 12; i++) {
    const [a, b] = rng.sample(names, 2)
    const [ta, tb] = [result.get(a)!, result.get(b)!]
    if (tb !== a && ta !== b && !bans[a]?.includes(tb) && !bans[b]?.includes(ta)) {
      result.set(a, tb)
      result.set(b, ta)
    }
  }
  return result
}

export type Card = { from: string; to: string; title: string; note: string }

/** 籤放在網址的 # 後面，不會送到伺服器 */
export const packCard = (card: Card) => packTexts([card.from, card.to, card.title, card.note])
export function unpackCard(code: string): Card | null {
  const list = unpackTexts(code, 4)
  if (!list) return null
  const [from, to, title, note] = list
  return { from, to, title, note }
}
