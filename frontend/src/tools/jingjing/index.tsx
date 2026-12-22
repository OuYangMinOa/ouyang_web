import { useMemo, useState } from 'react'
import { Range } from '../image-kit/controls'
import { Check, CopyButton, Tabs } from '../kit/ui'
import { isText, oneOf, useStored } from '../kit/store'
import { createRng, freshRng, freshSeed, hashText, pickOther } from '../kit/random'
import { BOSS, ENDINGS, FILLERS, OPENINGS, REPORT, WORDS, WORKER, type Jargon } from './words'
import './jingjing.css'

const MODES = [
  { value: 'jing', label: '晶晶體', icon: '💅' },
  { value: 'boss', label: '老闆語翻譯', icon: '👔' },
  { value: 'report', label: '廢話報告', icon: '📊' },
] as const
type Mode = (typeof MODES)[number]['value']

const LEVELS = ['', '剛回國', '在國外待過一週', '從小 native', '忘記中文怎麼說']
const EXAMPLES = [
  '我今天下班之後想去百貨公司買一件外套，可是現在塞車，所以可能會遲到，不好意思。',
  '這個週末我跟好朋友約了吃早午餐，那家餐廳的甜點真的好吃，但是要排隊很久。',
  '老闆說明天開會要報告進度，我好緊張，晚上一定要加班準備簡報。',
]
const LONGEST = Math.max(...[...WORDS.keys()].map((w) => w.length))

export default function Jingjing() {
  const [mode, setMode] = useStored<Mode>('tools:jingjing:mode', 'jing', oneOf(MODES.map((m) => m.value)))
  return (
    <div className="kit">
      <Tabs label="模式" value={mode} options={MODES} onChange={setMode} />
      {mode === 'jing' ? <Mixer /> : mode === 'boss' ? <Dictionary /> : <Report />}
    </div>
  )
}

/** 把字典裡有的詞換成英文；level 越高換得越多，還會加口頭禪。同樣的字和程度結果固定，打字時才不會一直跳 */
function mix(text: string, level: number): string {
  const rng = createRng(hashText(text.slice(0, 8)) + level)
  const p = [0, 0.4, 0.7, 1, 1][level]
  let out = ''
  let i = 0
  const word = (en: string) => {
    if (out && !/[\s，。！？、；：「『（]$/.test(out)) out += ' '
    out += en
    const next = text[i]
    if (next && !/[\s，。！？、；：」』）]/.test(next)) out += ' '
  }
  if (level >= 3 && text.trim()) out += rng.pick(OPENINGS)
  while (i < text.length) {
    let hit = ''
    for (let n = Math.min(LONGEST, text.length - i); n > 0 && !hit; n--) if (WORDS.has(text.slice(i, i + n))) hit = text.slice(i, i + n)
    if (hit && rng.chance(p)) {
      i += hit.length
      word(WORDS.get(hit)!)
      continue
    }
    const ch = hit || text[i]
    out += ch
    i += ch.length
    if (level === 4 && ch === '，' && rng.chance(0.6)) out += `${rng.pick(FILLERS)}，`
  }
  if (level >= 3) out = out.replace(/[。！？]?\s*$/, (end) => (text.trim() ? rng.pick(ENDINGS) : end))
  return out
}

function Mixer() {
  const [text, setText] = useStored('tools:jingjing:text', EXAMPLES[0], isText)
  const [level, setLevel] = useState(3)
  const result = useMemo(() => mix(text, level), [text, level])
  return (
    <>
      <label>
        正常的中文
        <textarea value={text} rows={4} maxLength={2000} onChange={(e) => setText(e.target.value)} />
      </label>
      <div className="kit-actions">
        <button type="button" className="secondary" onClick={() => setText(pickOther(EXAMPLES, text))}>
          換個例子
        </button>
      </div>
      <Range label="國際化程度" value={level} min={1} max={4} display={LEVELS[level]} onChange={setLevel} />
      <output className="kit-out">{result || '打點字吧，darling。'}</output>
      <div className="kit-actions">
        <CopyButton className="" text={result} disabled={!text.trim()} label="複製" />
        <button
          type="button"
          className="secondary"
          disabled={!text.trim() || typeof speechSynthesis === 'undefined'}
          onClick={() => {
            speechSynthesis.cancel()
            const u = new SpeechSynthesisUtterance(result)
            u.lang = 'zh-TW'
            u.pitch = 1.3
            speechSynthesis.speak(u)
          }}
        >
          唸出來
        </button>
      </div>
    </>
  )
}

function Dictionary() {
  const [query, setQuery] = useState('')
  const [reveal, setReveal] = useState(false)
  const lists: [string, Jargon[]][] = [
    ['👔 老闆說', BOSS],
    ['🙂 同事說', WORKER],
  ]
  const match = (j: Jargon) => !query.trim() || `${j.said}${j.means}`.includes(query.trim())
  return (
    <>
      <input type="search" value={query} placeholder="查一句話，例如：不急" aria-label="搜尋職場用語" onChange={(e) => setQuery(e.target.value)} />
      <Check checked={reveal} onChange={setReveal} hint="關著的時候，點一下卡片才會翻譯">
        直接顯示全部翻譯
      </Check>
      {lists.map(([title, list]) => {
        const shown = list.filter(match)
        return (
          shown.length > 0 && (
            <section key={title} className="kit-col">
              <h2>{title}</h2>
              <ul className="jing-cards">
                {shown.map((j) => (
                  <li key={j.said}>
                    <details open={reveal || !!query.trim()}>
                      <summary>「{j.said}」</summary>
                      <p>{j.means}</p>
                    </details>
                  </li>
                ))}
              </ul>
            </section>
          )
        )
      })}
      {!lists.some(([, list]) => list.some(match)) && <p className="muted">字典裡沒有這句，看來這句話是真心的。</p>}
    </>
  )
}

function Report() {
  const [length, setLength] = useState(3)
  const [topic, setTopic] = useState('')
  const [seed, setSeed] = useState(freshSeed)
  const text = useMemo(() => {
    const rng = createRng(seed)
    const subjects = rng.sample(REPORT.subject, length)
    const verbs = rng.sample(REPORT.verb, length)
    const opens = rng.sample(REPORT.open, length)
    const results = rng.sample([...REPORT.result, ...REPORT.result], length)
    const lines = subjects.map((s, i) => `${opens[i]}${i === 0 && topic.trim() ? `「${topic.trim()}」就是` : ''}${s}${verbs[i]}${rng.pick(REPORT.link)}${results[i]}`)
    return lines.join('。') + rng.pick(REPORT.end)
  }, [seed, length, topic])
  return (
    <>
      <label>
        報告主題（可以留白，反正沒有差）
        <input value={topic} maxLength={20} placeholder="例如：茶水間的微波爐" onChange={(e) => setTopic(e.target.value)} />
      </label>
      <Range label="要講多久" value={length} min={1} max={6} display={['', '一口氣', '電梯報告', '週會', '月會', '季會', '年度大會'][length]} onChange={setLength} />
      <output className="kit-out">{text}</output>
      <div className="kit-actions">
        <button type="button" onClick={() => setSeed(freshRng().int(0xffffffff))}>
          再講一次
        </button>
        <CopyButton text={text} />
      </div>
      <p className="muted kit-notes">資訊含量：0%。聽起來很厲害的程度：{88 + length * 2}%。</p>
    </>
  )
}
