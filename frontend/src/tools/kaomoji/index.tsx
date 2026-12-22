import { useState } from 'react'
import { copyToClipboard } from '../../clipboard'
import { createRng, freshRng, freshSeed, type Rng } from '../kit/random'
import { isTexts, useStored } from '../kit/store'
import { Chips, CopyButton, Tabs } from '../kit/ui'
import { assemble, MOODS, PARTS, type Build, type PartName } from './faces'
import './kaomoji.css'

const TABS = [
  { value: 'pick', label: '挑一個', icon: '🗂️' },
  { value: 'make', label: '自己捏', icon: '🧑‍🎨' },
  { value: 'talk', label: '幫我的話配表情', icon: '💬' },
] as const
type Tab = (typeof TABS)[number]['value']

export default function Kaomoji() {
  const [tab, setTab] = useState<Tab>('pick')
  const [recent, setRecent] = useStored<string[]>('tools:kaomoji:recent', [], isTexts)
  const [copied, setCopied] = useState('')

  const copy = (face: string) =>
    void copyToClipboard(face).then(() => {
      setCopied(face)
      setRecent([face, ...recent.filter((f) => f !== face)].slice(0, 12))
    })
  const list = (faces: string[]) => (
    <div className="kao-grid">
      {faces.map((f) => (
        <button key={f} type="button" className={copied === f ? 'kao-face done' : 'kao-face'} onClick={() => copy(f)}>
          {copied === f ? '已複製 ✓' : f}
        </button>
      ))}
    </div>
  )

  return (
    <div className="kit">
      <Tabs label="做什麼" value={tab} options={TABS} onChange={setTab} />
      {tab === 'pick' && <Library list={list} recent={recent} />}
      {tab === 'make' && <Maker onCopy={copy} copied={copied} />}
      {tab === 'talk' && <Talk />}
    </div>
  )
}

function Library({ list, recent }: { list: (faces: string[]) => React.ReactNode; recent: string[] }) {
  const [mood, setMood] = useState(MOODS[0].id)
  return (
    <>
      <Chips label="心情" value={mood} options={MOODS.map((m) => ({ value: m.id, label: m.name }))} onPick={setMood} />
      {list(MOODS.find((m) => m.id === mood)!.faces)}
      {recent.length > 0 && (
        <section>
          <h2>最近用過</h2>
          {list(recent)}
        </section>
      )}
      <p className="muted kit-notes">點一下就複製。</p>
    </>
  )
}

const NAMES = Object.keys(PARTS) as PartName[]
const roll = (rng: Rng, keep: Build | null, locked: PartName[]): Build =>
  Object.fromEntries(NAMES.map((n) => [n, keep && locked.includes(n) ? keep[n] : rng.int(PARTS[n].list.length)])) as Build

function Maker({ onCopy, copied }: { onCopy: (face: string) => void; copied: string }) {
  const [build, setBuild] = useState<Build>(() => roll(freshRng(), null, []))
  const [locked, setLocked] = useState<PartName[]>([])
  const [others, setOthers] = useState(freshSeed)
  const face = assemble(build)
  const step = (n: PartName, d: number) => setBuild({ ...build, [n]: (build[n] + d + PARTS[n].list.length) % PARTS[n].list.length })
  const rng = createRng(others)
  const batch = Array.from({ length: 8 }, () => assemble(roll(rng, build, locked)))
  return (
    <>
      <p className="kao-big">{face}</p>
      <div className="kit-actions">
        <button type="button" onClick={() => setBuild(roll(freshRng(), build, locked))}>
          隨機捏一個
        </button>
        <button type="button" className="secondary" onClick={() => onCopy(face)}>
          {copied === face ? '已複製 ✓' : '複製'}
        </button>
      </div>
      <ul className="kao-parts">
        {NAMES.map((n) => {
          const part = PARTS[n].list[build[n]]
          return (
            <li key={n}>
              <span>{PARTS[n].name}</span>
              <button type="button" className="secondary" aria-label={`上一個${PARTS[n].name}`} onClick={() => step(n, -1)}>
                ‹
              </button>
              <strong>{part.join('　').trim() || '（沒有）'}</strong>
              <button type="button" className="secondary" aria-label={`下一個${PARTS[n].name}`} onClick={() => step(n, 1)}>
                ›
              </button>
              <button
                type="button"
                className={locked.includes(n) ? 'kao-lock on' : 'kao-lock'}
                aria-pressed={locked.includes(n)}
                aria-label={`固定${PARTS[n].name}`}
                title="固定住，隨機的時候不換"
                onClick={() => setLocked(locked.includes(n) ? locked.filter((x) => x !== n) : [...locked, n])}
              >
                {locked.includes(n) ? '🔒' : '🔓'}
              </button>
            </li>
          )
        })}
      </ul>
      <section>
        <h2>他的兄弟姊妹</h2>
        <div className="kao-grid">
          {batch.map((f, i) => (
            <button key={i} type="button" className={copied === f ? 'kao-face done' : 'kao-face'} onClick={() => onCopy(f)}>
              {copied === f ? '已複製 ✓' : f}
            </button>
          ))}
        </div>
        <div className="kit-actions kao-more">
          <button type="button" className="secondary" onClick={() => setOthers(freshSeed())}>
            換一批
          </button>
        </div>
      </section>
    </>
  )
}

const SAMPLE = '今天加班到九點，好累。回家路上買了珍奶，好喝！結果發現鑰匙放在公司，真的假的。'

function Talk() {
  const [text, setText] = useState(SAMPLE)
  const [seed, setSeed] = useState(1)
  const rng = createRng(seed)
  const out = text.replace(/[^，。！？!?～\n]+[，。！？!?～]*/g, (part) => {
    const mood = MOODS.find((m) => m.words.test(part))
    // 沒有明顯情緒的句子，偶爾才加
    if (!mood && !rng.chance(0.3)) return part
    return `${part.replace(/[，。]$/, '')} ${rng.pick((mood ?? MOODS[6]).faces)} `
  })
  return (
    <>
      <label>
        想說的話
        <textarea rows={4} maxLength={600} value={text} onChange={(e) => setText(e.target.value)} />
      </label>
      {text.trim() && <p className="kit-out">{out}</p>}
      <div className="kit-actions">
        <CopyButton text={out} className="" />
        <button type="button" className="secondary" onClick={() => setSeed(freshSeed())}>
          換一批表情
        </button>
      </div>
      <p className="muted kit-notes">看句子裡的關鍵字決定要開心還是崩潰，猜錯很正常，因為連真人都會猜錯。</p>
    </>
  )
}
