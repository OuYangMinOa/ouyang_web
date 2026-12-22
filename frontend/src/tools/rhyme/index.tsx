import { useMemo, useState } from 'react'
import { annotate, rhymeOf, splitSound, useZhuyin, type Zhuyin } from '../kit/zhuyin'
import { Check, Chips, CopyButton, Tabs } from '../kit/ui'
import './rhyme.css'

const TABS = [
  { value: 'rhyme', label: '押韻', icon: '🎤' },
  { value: 'pun', label: '諧音', icon: '🤡' },
  { value: 'same', label: '同音字', icon: '👯' },
] as const
type Tab = (typeof TABS)[number]['value']
const IDEAS = ['珍珠奶茶', '準時下班', '台北', '失眠', '新年快樂', '我愛你']
const COUNTS = [
  { value: '1', label: '押一個字' },
  { value: '2', label: '押兩個字' },
  { value: '3', label: '押三個字' },
] as const

const bare = (sound: string) => sound.replace(/[ˊˇˋ˙]$/, '')

export default function Rhyme() {
  const { data, error } = useZhuyin()
  const [text, setText] = useState(IDEAS[0])
  const [tab, setTab] = useState<Tab>('rhyme')

  const clean = text.replace(/[^\u4e00-\u9fff]/g, '')
  const sounds = useMemo(() => (data ? annotate(data, clean).map((m) => m.sound).filter((s) => s !== null) : []), [data, clean])

  return (
    <div className="kit">
      <label>
        字詞
        <input value={text} maxLength={12} placeholder="珍珠奶茶" onChange={(e) => setText(e.target.value)} />
      </label>
      <Chips label="例子" value={text} options={IDEAS.map((v) => ({ value: v, label: v }))} onPick={setText} />
      <Tabs label="找什麼" value={tab} options={TABS} onChange={setTab} />
      {error && <p className="error">{error}</p>}
      {!data && !error && <p className="muted">字庫載入中…</p>}
      {data && sounds.length === 0 && <p className="muted">先打幾個國字。</p>}
      {data && sounds.length > 0 && (
        <>
          <p className="rhyme-sounds">
            {[...clean].map((c, i) => (
              <span key={i}>
                {c}
                <small>{sounds[i]}</small>
              </span>
            ))}
          </p>
          {tab === 'rhyme' ? <Rhymes z={data} clean={clean} sounds={sounds} /> : tab === 'pun' ? <Puns key={clean} z={data} clean={clean} sounds={sounds} /> : <Same z={data} clean={clean} sounds={sounds} />}
        </>
      )}
      <p className="muted kit-notes">詞庫來自小麥注音，大約六萬五千個詞，越常用的排越前面。寫歌詞、想店名、取社團名稱都可以用。</p>
    </div>
  )
}

type Props = { z: Zhuyin; clean: string; sounds: string[] }

function Rhymes({ z, clean, sounds }: Props) {
  const [count, setCount] = useState<'1' | '2' | '3'>(sounds.length >= 2 ? '2' : '1')
  const [tone, setTone] = useState(false)
  const [full, setFull] = useState(false)
  const n = Math.min(Number(count), sounds.length)

  const groups = useMemo(() => {
    const key = (s: string) => {
      const p = splitSound(s)
      return (full ? p.medial + p.final || '空韻' : rhymeOf(s)) + (tone ? p.tone : '')
    }
    const want = sounds.slice(-n).map(key).join('|')
    const last = clean.slice(-n)
    const found = z.words.filter((w) => w.sounds.length >= n && w.text.slice(-n) !== last && w.sounds.slice(-n).map(key).join('|') === want)
    found.sort((a, b) => b.weight - a.weight)
    const seen = new Set<string>()
    return [2, 3, 4].map((length) => ({ length, list: found.filter((w) => (length === 4 ? w.sounds.length >= 4 : w.sounds.length === length) && !seen.has(w.text) && seen.add(w.text)).slice(0, 72) }))
  }, [z, clean, sounds, n, tone, full])
  const total = groups.reduce((sum, g) => sum + g.list.length, 0)

  return (
    <>
      <Chips label="押幾個字" value={count} options={COUNTS} onPick={setCount} />
      <div className="rhyme-options">
        <Check checked={tone} onChange={setTone}>
          聲調也要一樣
        </Check>
        <Check checked={full} onChange={setFull} hint="例如「安」和「煙」就不算">
          ㄧㄨㄩ 也要一樣
        </Check>
      </div>
      {total === 0 && <p className="muted">找不到。少押一個字，或把條件放寬一點。</p>}
      {groups.map(
        (g) =>
          g.list.length > 0 && (
            <section key={g.length}>
              <h2>{g.length === 4 ? '四個字以上' : `${g.length} 個字`}</h2>
              <p className="rhyme-words">
                {g.list.map((w) => (
                  <span key={w.text}>
                    {w.text.slice(0, -n)}
                    <b>{w.text.slice(-n)}</b>
                  </span>
                ))}
              </p>
            </section>
          ),
      )}
    </>
  )
}

/** 每個字換成同音（不管聲調）的常用字；能拼成真的詞的優先 */
function makePuns(z: Zhuyin, clean: string, sounds: string[], sameTone: boolean): string[] {
  const chars = [...clean]
  const options = sounds.map((s, i) =>
    ['', 'ˊ', 'ˇ', 'ˋ']
      .map((t) => bare(s) + t)
      .filter((x) => !sameTone || x === s)
      .flatMap((x) => z.chars.get(x) ?? [])
      .filter((c) => c.weight >= 11 && c.ch !== chars[i])
      .sort((a, b) => b.weight - a.weight)
      .slice(0, 26)
      .map((c) => c.ch),
  )
  // 兩個字一組，換成同音的真詞最好笑
  const pairs = new Map<string, string[]>()
  for (let i = 0; i + 1 < sounds.length; i++) pairs.set(bare(sounds[i]) + '|' + bare(sounds[i + 1]), [])
  for (const w of z.words) {
    if (w.sounds.length !== 2 || w.weight < 5) continue
    pairs.get(bare(w.sounds[0]) + '|' + bare(w.sounds[1]))?.push(w.text)
  }
  const pick = <T,>(list: readonly T[]) => list[Math.floor(Math.random() * list.length)]
  const out = new Set<string>()
  for (let tries = 0; tries < 400 && out.size < 24; tries++) {
    let s = ''
    for (let i = 0; i < chars.length; ) {
      const words = (pairs.get(bare(sounds[i]) + '|' + bare(sounds[i + 1] ?? '')) ?? []).filter((w) => w !== clean.slice(i, i + 2) && (!sameTone || z.byText.get(w)!.some((x) => x.sounds[0] === sounds[i] && x.sounds[1] === sounds[i + 1])))
      if (words.length && Math.random() < 0.7) {
        s += pick(words)
        i += 2
        continue
      }
      // 偶爾留一個原字，比較看得出來在諧音什麼
      s += options[i].length && Math.random() < 0.75 ? pick(options[i]) : chars[i]
      i++
    }
    if (s !== clean) out.add(s)
  }
  return [...out]
}

function Puns({ z, clean, sounds }: Props) {
  const [sameTone, setSameTone] = useState(false)
  const [list, setList] = useState(() => makePuns(z, clean, sounds, false))
  return (
    <>
      <div className="kit-actions">
        <button type="button" onClick={() => setList(makePuns(z, clean, sounds, sameTone))}>
          再想一批
        </button>
      </div>
      <Check checked={sameTone} onChange={(on) => (setSameTone(on), setList(makePuns(z, clean, sounds, on)))}>
        聲調也要一樣
      </Check>
      <ul className="rhyme-puns">
        {list.map((p) => (
          <li key={p}>
            <strong>{p}</strong>
            <CopyButton text={p} />
          </li>
        ))}
      </ul>
      {list.length === 0 && <p className="muted">想不出來，把「聲調也要一樣」關掉試試。</p>}
    </>
  )
}

function Same({ z, clean, sounds }: Props) {
  return (
    <>
      {[...clean].map((c, i) => (
        <section key={i}>
          <h2>
            {c}　<small>{sounds[i]}</small>
          </h2>
          <p className="rhyme-same">{(z.chars.get(sounds[i]) ?? []).filter((x) => x.ch !== c).slice(0, 60).map((x) => x.ch).join('　') || '沒有同音字，很孤單。'}</p>
        </section>
      ))}
    </>
  )
}
