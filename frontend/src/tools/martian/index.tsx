import { useMemo, useState } from 'react'
import { createRng, freshSeed } from '../kit/random'
import { Check, Chips, CopyButton } from '../kit/ui'
import { FACES, FANCY, PARTICLES, PHRASES, SPLIT } from './tables'
import './martian.css'

const IDEAS = ['今天天氣真的很好，我們一起去吃飯好嗎？', '為什麼老師又生氣了，我不知道怎麼辦', '謝謝大家喜歡我的新年快樂', '妹妹說她想睡覺，晚安再見']

/** 注音文：先換詞，再把虛字換成注音 */
function zhuyin(text: string): string {
  let out = ''
  for (let i = 0; i < text.length; ) {
    const hit = PHRASES.find(([a]) => text.startsWith(a, i))
    if (hit) {
      out += hit[1]
      i += hit[0].length
    } else {
      out += PARTICLES[text[i]] ?? text[i]
      i++
    }
  }
  return out
}

/** 每一句後面隨機加上當年的表情 */
function spice(text: string, seed: number): string {
  const rng = createRng(seed)
  return text.replace(/[，。！？；,!?]+|$/gm, (m, at: number) => (at === 0 ? m : m.replace(/[。，；,]/g, '') + (rng.chance(0.75) ? rng.pick(FACES) : '') + (m ? ' ' : '')))
}

const WAYS = [
  { name: '注音文', icon: '🅱️', hint: '看ㄉ懂ㄇ', make: zhuyin },
  { name: '火星文', icon: '👽', hint: '每個字都多長了幾筆', make: (t: string) => [...t].map((c) => FANCY[c] ?? c).join('') },
  { name: '拆字', icon: '✂️', hint: '把一個字拆成好幾個', make: (t: string) => [...t].map((c) => SPLIT[c] ?? c).join('') },
  {
    name: '混合重症版', icon: '🛸', hint: '全部加在一起，慎用',
    make: (t: string) => [...zhuyin(t)].map((c, i) => (i % 3 === 1 ? (SPLIT[c] ?? FANCY[c]) : FANCY[c]) ?? c).join(''),
  },
] as const

/** 反過來翻：變形字、注音文的詞都換回來，拆開的字再拼回去 */
function translate(text: string): string {
  let out = text
  for (const [normal, odd] of [...PHRASES].sort((a, b) => b[1].length - a[1].length)) out = out.replaceAll(odd, normal)
  const parts = Object.entries(SPLIT).sort((a, b) => b[1].length - a[1].length)
  for (const [c, p] of parts) out = out.replaceAll(p, c)
  const fancy = Object.fromEntries(Object.entries(FANCY).filter(([a, b]) => a !== b).map(([a, b]) => [b, a]))
  const back: Record<string, string> = { ㄉ: '的', ㄌ: '了', ㄇ: '嗎', ㄋ: '呢', ㄅ: '不', ㄚ: '啊', ㄛ: '喔', ㄏ: '哈', ㄍ: '個', ㄐ: '就', ㄑ: '去', ㄟ: '欸', ㄘ: '吃', ㄎ: '哭', ㄒ: '笑', 偶: '我', 尼: '你' }
  return [...out].map((c) => fancy[c] ?? back[c] ?? c).join('')
}

export default function Martian() {
  const [text, setText] = useState(IDEAS[0])
  const [faces, setFaces] = useState(true)
  const [seed, setSeed] = useState(1)
  const results = useMemo(() => WAYS.map((w) => ({ ...w, text: faces ? spice(w.make(text), seed) : w.make(text) })), [text, faces, seed])
  const back = translate(text)

  return (
    <div className="kit">
      <label>
        想說的話（貼火星文進來也會試著翻回人話）
        <textarea rows={3} maxLength={500} value={text} onChange={(e) => setText(e.target.value)} />
      </label>
      <Chips label="例子" value={text} options={IDEAS.map((v) => ({ value: v, label: `${v.slice(0, 9)}…` }))} onPick={setText} />
      <Check checked={faces} onChange={setFaces} hint="Orz、囧rz、= =">
        加上年代感
      </Check>
      {text.trim() && (
        <ul className="martian-list">
          {back !== text && (
            <li className="card">
              <span>🌏 翻回人話　<small className="muted">盡力了</small></span>
              <p>{back}</p>
              <CopyButton text={back} />
            </li>
          )}
          {results.map((r) => (
            <li key={r.name} className="card">
              <span>
                {r.icon} {r.name}　<small className="muted">{r.hint}</small>
              </span>
              <p>{r.text}</p>
              <CopyButton text={r.text} />
            </li>
          ))}
        </ul>
      )}
      {faces && (
        <div className="kit-actions">
          <button type="button" className="secondary" onClick={() => setSeed(freshSeed())}>
            換一批表情
          </button>
        </div>
      )}
      <p className="muted kit-notes">重溫民國九十幾年的聊天室。傳給年輕的同事之前，請先準備好解釋「囧」是什麼。</p>
    </div>
  )
}
