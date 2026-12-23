import { charScore, keysOf, symbolOf, wordScore, type Zhuyin } from '../kit/zhuyin'

export type Piece = { kind: 'raw'; text: string } | { kind: 'word'; text: string; keys: string; sounds: string[]; options: string[] }

type Hit = { text: string; weight: number; sounds: string[] }

let table: Map<string, Hit[]> | null = null

/** 按鍵 → 字詞的對照表，第一次用時才建 */
function keyTable(z: Zhuyin): Map<string, Hit[]> {
  if (table) return table
  table = new Map()
  const add = (keys: string, hit: Hit) => {
    const list = table!.get(keys)
    if (list) list.push(hit)
    else table!.set(keys, [hit])
  }
  const cache = new Map<string, string>()
  const keys = (sound: string) => {
    let k = cache.get(sound)
    if (k === undefined) cache.set(sound, (k = keysOf(sound)))
    return k
  }
  for (const [sound, list] of z.chars) if (sound) for (const { ch, weight } of list) add(keys(sound), { text: ch, weight, sounds: [sound] })
  for (const w of z.words) add(w.sounds.map(keys).join(''), w)
  for (const list of table.values()) list.sort((a, b) => b.weight - a.weight)
  return table
}

const score = (h: Hit) => (h.sounds.length === 1 ? charScore : wordScore)(h.weight)

/** 注音鍵盤上 Shift 打出來的標點 */
const MARKS: Record<string, string> = { '<': '，', '>': '。', '?': '？', '!': '！', ':': '：' }

/** 沒切輸入法打出來的英數字 → 國字：找整串機率最大的斷法 */
export function decodeKeys(z: Zhuyin, input: string): Piece[] {
  // 整段都是大寫，就是連大寫鎖定也開著
  const text = /[a-z]/.test(input) ? input : input.toLowerCase()
  const dict = keyTable(z)
  const n = text.length
  const best = new Float64Array(n + 1).fill(-Infinity)
  const from: ({ start: number; hits?: Hit[]; keys?: string } | undefined)[] = []
  best[0] = 0
  for (let i = 0; i < n; i++) {
    const move = (end: number, score: number, hits?: Hit[], keys?: string) => {
      if (best[i] + score <= best[end]) return
      best[end] = best[i] + score
      from[end] = { start: i, hits, keys }
    }
    move(i + 1, /\s/.test(text[i]) ? -4 : MARKS[text[i]] ? -6 : -26)
    for (let j = i + 1; j <= Math.min(n, i + 26); j++) {
      const part = text.slice(i, j)
      const hits = dict.get(part)
      if (hits) move(j, score(hits[0]), hits, part)
      // 最後一個字是一聲，常常沒有按空白鍵
      if ((j === n || /[\n<>?!:]/.test(text[j])) && !/[3467 ]$/.test(part)) {
        const last = dict.get(part + ' ')
        if (last) move(j, score(last[0]) - 1, last, part)
      }
    }
  }
  const out: Piece[] = []
  for (let end = n; end > 0; ) {
    const { start, hits, keys } = from[end]!
    if (hits) out.push({ kind: 'word', text: hits[0].text, keys: keys!, sounds: hits[0].sounds, options: [...new Set(hits.map((h) => h.text))] })
    else {
      const raw = MARKS[text[start]] && out.length + start > 0 ? MARKS[text[start]] : text[start]
      const last = out.at(-1)
      if (last?.kind === 'raw') last.text = raw + last.text
      else out.push({ kind: 'raw', text: raw })
    }
    end = start
  }
  return out.reverse()
}

/** 有多少比例真的是注音打出來的；太低表示本來就是英文 */
export function confidence(pieces: Piece[]): number {
  let hit = 0
  let miss = 0
  for (const p of pieces) {
    if (p.kind === 'word') hit += p.keys.length
    else miss += p.text.replace(/[\s，。？！：\d]/g, '').length
  }
  return hit + miss === 0 ? 0 : hit / (hit + miss)
}

/** 在注音輸入法裡打英文，跑出來的一串注音 → 本來的英文 */
export const symbolsToKeys = (text: string) => [...text].map((c) => (/[ㄅ-ㄦˊˇˋ˙]/.test(c) ? keysOf(c).trim() : c)).join('')
/** 按鍵 → 注音符號，讓人看懂每個鍵是什麼 */
export const keysToSymbols = (keys: string) => [...keys].map((k) => symbolOf(k) ?? '').join('')
