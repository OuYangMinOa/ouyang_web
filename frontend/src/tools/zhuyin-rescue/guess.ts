import { annotate, keysOf, type Zhuyin } from '../kit/zhuyin'
import { confidence, decodeKeys } from './decode'

/** 一聲要按空白鍵，但是很多人不會按到，比對時都拿掉 */
const squeeze = (keys: string) => keys.replace(/\s/g, '')

/**
 * 沒切輸入法打出來的一串 → 本來想打的字。先看是不是 terms 裡面的字（同音字會選對的那個），
 * 都不是才用字典猜；有一部分拼不出字就是 null
 */
export function guessTyped(z: Zhuyin, query: string, terms: readonly string[]): string | null {
  const want = squeeze(query.toLowerCase())
  let best: { text: string; rest: number } | null = null
  for (const term of terms) {
    const marks = annotate(z, term)
    const keys = marks.map((m) => (m.sound ? squeeze(keysOf(m.sound)) : m.ch.toLowerCase()))
    for (let start = 0; start < marks.length; start++) {
      if (!marks[start].sound) continue
      let got = ''
      let end = start
      while (end < marks.length && got.length < want.length) got += keys[end++]
      if (!got.startsWith(want)) continue
      // 打到一半的話，多出來越少的越像
      const rest = got.length - want.length
      if (!best || rest < best.rest) best = { text: marks.slice(start, end).map((m) => m.ch).join(''), rest }
    }
  }
  if (best) return best.text
  const pieces = decodeKeys(z, query.trim())
  return confidence(pieces) === 1 ? pieces.map((p) => p.text).join('') : null
}
