// 演出來：使用者的話在輸入框裡一個字一個字打，AI 先想一下，字再一段一段冒出來
import { useCallback, useEffect, useRef, useState } from 'react'
import type { Brand, Line } from './brands'

/** 正在演第幾句、演到哪：type 使用者打字、think AI 在想、muse 寫思考過程、write 寫回覆 */
export type Now = { at: number; step: 'type' | 'think' | 'muse' | 'write'; shown: number }

/** 過了 t 毫秒，顯示到第 n 個字元 */
type Beat = { t: number; n: number }

function cut(text: string, granularity: 'word' | 'grapheme'): string[] {
  if (typeof Intl.Segmenter !== 'function') return Array.from(text)
  return Array.from(new Intl.Segmenter('zh-Hant', { granularity }).segment(text), (s) => s.segment)
}

/** 全部加起來太久就等比例變快，長文也不會讓人等到睡著 */
function fit(beats: Beat[], limit: number): Beat[] {
  const total = beats.at(-1)?.t ?? 0
  return total > limit ? beats.map((b) => ({ ...b, t: (b.t * limit) / total })) : beats
}

/** 人打字：有快有慢，標點後面停一下 */
function typing(text: string): Beat[] {
  let t = 250
  let n = 0
  return fit(
    cut(text, 'grapheme').map((c) => {
      t += 45 + Math.random() * 75 + (/[，。！？,.!?\n]/.test(c) ? 160 : 0)
      return { t, n: (n += c.length) }
    }),
    5000,
  )
}

/** 三家冒字的節奏不一樣：ChatGPT 一個詞一個詞很密，Claude 幾個詞一起，Gemini 一次一整句 */
function speaking(text: string, brand: Brand): Beat[] {
  const beats: Beat[] = []
  let t = 0
  let n = 0
  let size = 0
  for (const word of cut(text, 'word')) {
    n += word.length
    size += word.length
    const stop = /[。！？!?\n]/.test(word)
    const ready = brand === 'gpt' ? true : brand === 'claude' ? size >= 4 || stop : (stop && size > 3) || size >= 42
    if (!ready) continue
    t += brand === 'gpt' ? 20 + Math.random() * 26 : brand === 'claude' ? 38 + Math.random() * 40 : 170 + Math.random() * 190
    if (word.includes('\n')) t += 70
    beats.push({ t, n })
    size = 0
  }
  if (size) beats.push({ t: t + 40, n })
  return fit(beats, 14_000)
}

export function usePlay(brand: Brand) {
  const [now, setNow] = useState<Now | null>(null)
  // 每次開始或停止就加一：舊的那一輪看到號碼變了就自己收手
  const turn = useRef(0)
  const stop = useCallback(() => {
    turn.current++
    setNow(null)
  }, [])
  useEffect(() => () => void turn.current++, [])

  /**
   * 從第 from 句演到最後。start 是第一句從哪一步開始：平常從頭，使用者剛打完 AI 的回覆就直接開始寫。
   * 回傳 true 表示演完了，false 是中途被停掉
   */
  const play = useCallback(
    async (lines: Line[], from = 0, start: 'think' | 'write' | null = null): Promise<boolean> => {
      const mine = ++turn.current
      const alive = () => turn.current === mine
      const wait = (ms: number) => new Promise((done) => setTimeout(done, ms))
      const roll = (beats: Beat[], at: number, step: Now['step']) =>
        new Promise<void>((done) => {
          const began = performance.now()
          let i = 0
          const frame = () => {
            if (!alive()) return done()
            const t = performance.now() - began
            const before = i
            while (i < beats.length && beats[i].t <= t) i++
            if (i > before) setNow({ at, step, shown: beats[i - 1].n })
            if (i >= beats.length) return done()
            requestAnimationFrame(frame)
          }
          setNow({ at, step, shown: 0 })
          requestAnimationFrame(frame)
        })

      for (let at = from; at < lines.length; at++) {
        const line = lines[at]
        if (line.who === 'me') {
          await roll(typing(line.text), at, 'type')
          await wait(420)
        } else {
          if (at > from || start !== 'write') {
            setNow({ at, step: 'think', shown: 0 })
            await wait(line.took || line.thought ? 2300 : 900 + Math.random() * 600)
          }
          if (alive() && line.thought) await roll(speaking(line.thought, brand), at, 'muse')
          if (alive()) await roll(speaking(line.text, brand), at, 'write')
          if (alive() && at < lines.length - 1) {
            setNow({ at, step: 'write', shown: line.text.length })
            await wait(1100)
          }
        }
        if (!alive()) return false
      }
      setNow(null)
      return true
    },
    [brand],
  )

  return { now, play, stop }
}
