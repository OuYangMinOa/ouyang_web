import { useMemo, useState } from 'react'
import { Range } from '../image-kit/controls'
import { createRng, freshSeed } from '../kit/random'
import { Chips, CopyButton, Stats } from '../kit/ui'
import { BODY, COMMENTS, ENDINGS, LINKS, OPENINGS, TOPICS } from './sentences'
import './bullshit.css'

/** 照字數把廢話接起來；同一句在輪完一遍之前不會再出現 */
function compose(topic: string, target: number, seed: number): string[] {
  const rng = createRng(seed)
  const x = topic.trim() || '這件事'
  const fill = (s: string) => s.replaceAll('X', x)
  const ending = fill(rng.pick(ENDINGS))
  const paragraphs: string[] = []
  let paragraph = fill(rng.pick(OPENINGS))
  let total = paragraph.length + ending.length
  let pool: string[] = []
  let size = 1
  while (total < target) {
    if (pool.length === 0) pool = rng.sample(BODY, BODY.length)
    const sentence = (size > 0 ? rng.pick(LINKS) : '') + fill(pool.pop()!)
    paragraph += sentence
    total += sentence.length
    size++
    if (size >= 3 && rng.chance(0.45)) {
      paragraphs.push(paragraph)
      paragraph = ''
      size = 0
    }
  }
  if (paragraph) paragraphs.push(paragraph)
  paragraphs.push(ending)
  return paragraphs
}

export default function Bullshit() {
  const [topic, setTopic] = useState(TOPICS[0])
  const [target, setTarget] = useState(500)
  const [seed, setSeed] = useState(freshSeed)
  const paragraphs = useMemo(() => compose(topic, target, seed), [topic, target, seed])
  const count = paragraphs.join('').length

  return (
    <div className="kit">
      <label>
        題目
        <input value={topic} maxLength={20} placeholder="早起" onChange={(e) => setTopic(e.target.value)} />
      </label>
      <Chips label="題目範例" value={topic} options={TOPICS.map((t) => ({ value: t, label: t }))} onPick={setTopic} />
      <Range label="要幾個字" value={target} min={100} max={3000} step={50} display={`${target} 字`} onChange={setTarget} />
      <article className="bs-paper">
        <h2>論{topic.trim() || '這件事'}</h2>
        {paragraphs.map((p, i) => (
          <p key={i}>{p}</p>
        ))}
        <footer>{COMMENTS.find(([n]) => count < n)![1]}</footer>
      </article>
      <Stats
        items={[
          { label: '字數', value: count.toLocaleString() },
          { label: '實際內容', value: '0 個', hint: '經過仔細計算' },
          { label: '念完要', value: `${Math.max(1, Math.round(count / 240))} 分鐘`, hint: '建議不要' },
        ]}
      />
      <div className="kit-actions">
        <button type="button" onClick={() => setSeed(freshSeed())}>
          再唬爛一篇
        </button>
        <CopyButton text={() => `論${topic}\n\n${paragraphs.map((p) => `　　${p}`).join('\n')}`} label="複製全文" />
      </div>
      <p className="muted kit-notes">作業和報告請自己寫，這種文章老師一眼就看得出來，因為他看過很多。</p>
    </div>
  )
}
