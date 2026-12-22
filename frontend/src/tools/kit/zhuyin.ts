import { useEffect, useState } from 'react'
import charsUrl from './zhuyin-chars.txt?url'
import wordsUrl from './zhuyin-words.txt?url'

// 國字、詞和注音的對照，附常用程度。資料由 scripts/tool-data.mjs zhuyin 從小麥注音（McBopomofo，MIT）整理，
// 用到的工具才會下載，壓縮後約 330 KB

export type Word = {
  text: string
  /** 每個字的注音，一聲不標 */
  sounds: string[]
  /** 常用程度，越大越常用；約等於 log2(次數)×1.5 */
  weight: number
}
export type Zhuyin = {
  /** 每個字的讀音，常用的在前 */
  sounds: Map<string, { sound: string; weight: number }[]>
  /** 每個音有哪些字，常用的在前 */
  chars: Map<string, { ch: string; weight: number }[]>
  /** 兩個字以上的詞 */
  words: Word[]
  /** 照文字查詞；有兩種念法的詞會有兩筆 */
  byText: Map<string, Word[]>
}

const text = (url: string) => fetch(url).then((r) => (r.ok ? r.text() : Promise.reject(new Error('字庫下載失敗，請重新整理'))))
/** 只載入一次；失敗的話下次再試 */
function once<T>(make: () => Promise<T>) {
  let cache: Promise<T> | null = null
  return () =>
    (cache ??= make().catch((e) => {
      cache = null
      throw e
    }))
}

export const loadZhuyin = once(async () => {
  const [chars, words] = await Promise.all([text(charsUrl), text(wordsUrl)])
  return parse(chars, words)
})
/** 只要單字的讀音（約 47 KB） */
export const loadSounds = once(async () => parse(await text(charsUrl), '').sounds)

function parse(charText: string, wordText: string): Zhuyin {
  const sounds: Zhuyin['sounds'] = new Map()
  const chars: Zhuyin['chars'] = new Map()
  for (const line of charText.split('\n')) {
    const [sound, list] = line.split(' ')
    const entries: { ch: string; weight: number }[] = []
    for (const m of (list ?? '').matchAll(/([^\0-\x7f])([0-9a-z])/gu)) {
      const weight = parseInt(m[2], 36)
      entries.push({ ch: m[1], weight })
      const known = sounds.get(m[1])
      if (known) known.push({ sound, weight })
      else sounds.set(m[1], [{ sound, weight }])
    }
    chars.set(sound, entries)
  }
  for (const list of sounds.values()) list.sort((a, b) => b.weight - a.weight)

  const words: Word[] = []
  const byText: Zhuyin['byText'] = new Map()
  for (const m of wordText.matchAll(/([^\0-\x7f]+)([0-9a-z])(\d*)/gu)) {
    const word = { text: m[1], weight: parseInt(m[2], 36), sounds: [...m[1]].map((c, i) => sounds.get(c)![m[3] ? Number(m[3][i]) : 0].sound) }
    words.push(word)
    const same = byText.get(word.text)
    if (same) same.push(word)
    else byText.set(word.text, [word])
  }
  return { sounds, chars, words, byText }
}

/** 載入中是 null；失敗時 error 有訊息 */
export function useZhuyin(): { data: Zhuyin | null; error: string } {
  const [data, setData] = useState<Zhuyin | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    let gone = false
    loadZhuyin().then(
      (z) => !gone && setData(z),
      (e: Error) => !gone && setError(e.message),
    )
    return () => {
      gone = true
    }
  }, [])
  return { data, error }
}

/** 詞的分數：把次數換成機率的對數，詞越少、越常用分數越高 */
export const wordScore = (weight: number) => weight / 1.5 - 23.3
/** 單字的次數把它在詞裡出現的也算進去了，要扣一點，不然會一直拆成單字 */
export const charScore = (weight: number) => wordScore(weight) - 2.5

export type Marked = { ch: string; /** 不是國字就是 null */ sound: string | null; /** 屬於哪一個詞 */ word: number }

/** 把一段文字斷詞並標上注音；破音字照詞來決定 */
export function annotate(z: Zhuyin, text: string): Marked[] {
  const chars = [...text]
  const n = chars.length
  const best = new Float64Array(n + 1).fill(-Infinity)
  const from: { start: number; sounds: (string | null)[] }[] = []
  best[0] = 0
  for (let i = 0; i < n; i++) {
    const own = z.sounds.get(chars[i])
    const single = best[i] + (own ? charScore(own[0].weight) : -1)
    if (single > best[i + 1]) {
      best[i + 1] = single
      from[i + 1] = { start: i, sounds: [own?.[0].sound ?? null] }
    }
    if (!own) continue
    let part = chars[i]
    for (let j = i + 1; j < Math.min(n, i + 6); j++) {
      part += chars[j]
      const word = z.byText.get(part)?.[0]
      if (!word) continue
      const score = best[i] + wordScore(word.weight)
      if (score > best[j + 1]) {
        best[j + 1] = score
        from[j + 1] = { start: i, sounds: word.sounds }
      }
    }
  }
  const out: Marked[] = []
  for (let end = n, word = 0; end > 0; word++) {
    const step = from[end]
    for (let i = end - 1; i >= step.start; i--) out.push({ ch: chars[i], sound: step.sounds[i - step.start], word })
    end = step.start
  }
  return out.reverse()
}

const TONES = 'ˊˇˋ˙'
const MEDIALS = 'ㄧㄨㄩ'

/** 拆成聲母、介音、韻母、聲調（一聲是空字串） */
export function splitSound(sound: string): { initial: string; medial: string; final: string; tone: string } {
  const list = [...sound]
  const tone = TONES.includes(list.at(-1)!) ? list.pop()! : ''
  const initial = list.length && list[0] <= 'ㄙ' && list[0] >= 'ㄅ' ? list.shift()! : ''
  const medial = list.length && MEDIALS.includes(list[0]) ? list.shift()! : ''
  return { initial, medial, final: list.join(''), tone }
}

/** 押韻用的韻腳：ㄧㄢ、ㄨㄢ、ㄢ 算同一韻；沒有韻母的 ㄓㄔㄕㄖㄗㄘㄙ 是空韻 */
export function rhymeOf(sound: string): string {
  const { medial, final } = splitSound(sound)
  if (final === 'ㄛ' || final === 'ㄜ') return 'ㄛ'
  return final || medial || '空韻'
}

/** 大千式鍵盤（Windows、Mac 預設的注音鍵盤） */
const KEYBOARD: Record<string, string> = Object.fromEntries(
  [...'ㄅㄆㄇㄈㄉㄊㄋㄌㄍㄎㄏㄐㄑㄒㄓㄔㄕㄖㄗㄘㄙㄧㄨㄩㄚㄛㄜㄝㄞㄟㄠㄡㄢㄣㄤㄥㄦˇˋˊ˙'].map((s, i) => [s, '1qaz2wsxedcrfv5tgbyhnujm8ik,9ol.0p;/-3467'[i]]),
)
const SYMBOLS = Object.fromEntries(Object.entries(KEYBOARD).map(([s, k]) => [k, s]))

/** 這個音在鍵盤上要按哪些鍵；一聲要按空白鍵 */
export const keysOf = (sound: string) => [...sound].map((s) => KEYBOARD[s] ?? s).join('') + (TONES.includes(sound.at(-1)!) ? '' : ' ')
/** 一個鍵對應的注音符號 */
export const symbolOf = (key: string): string | undefined => SYMBOLS[key]
export const isSymbol = (ch: string) => ch in KEYBOARD
