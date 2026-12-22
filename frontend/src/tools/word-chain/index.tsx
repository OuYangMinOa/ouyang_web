import { useEffect, useMemo, useRef, useState } from 'react'
import { tone } from '../kit/audio'
import { Check, Chips, Stats } from '../kit/ui'
import { isCount, useStored } from '../kit/store'
import { useZhuyin, type Word, type Zhuyin } from '../kit/zhuyin'
import './word-chain.css'

const LEVELS = [
  { value: 'easy', label: '🐣 讓我贏' },
  { value: 'normal', label: '🙂 普通' },
  { value: 'hard', label: '😈 不留情' },
] as const
type Level = (typeof LEVELS)[number]['value']
type Turn = { word: string; by: 'me' | 'pc' }

const bare = (s: string) => s.replace(/[ˊˇˋ˙]$/, '')
const LOSE = ['……我想不到了，你贏了。', '這個字太難了，我投降。', '等一下，我打個電話問我媽。……她也不知道。', '好，你厲害，字典給你。']

export default function WordChain() {
  const { data, error } = useZhuyin()
  if (error) return <p className="error">{error}</p>
  return data ? <Game z={data} /> : <p className="muted">字典載入中…</p>
}

function Game({ z }: { z: Zhuyin }) {
  const [level, setLevel] = useState<Level>('normal')
  const [bySound, setBySound] = useState(true)
  const [turns, setTurns] = useState<Turn[]>(() => [{ word: opening(z), by: 'pc' }])
  const [input, setInput] = useState('')
  const [message, setMessage] = useState('')
  const [over, setOver] = useState<'win' | 'quit' | null>(null)
  const [hints, setHints] = useState(3)
  const [best, setBest] = useStored('tools:word-chain:best', 0, isCount)
  const listRef = useRef<HTMLOListElement>(null)

  // 第一個字（和它的音）→ 可以接的詞
  const index = useMemo(() => {
    const char = new Map<string, Word[]>()
    const sound = new Map<string, Word[]>()
    const push = (m: Map<string, Word[]>, k: string, w: Word) => {
      const list = m.get(k)
      if (list) list.push(w)
      else m.set(k, [w])
    }
    for (const w of z.words) {
      push(char, w.text[0], w)
      push(sound, bare(w.sounds[0]), w)
    }
    return { char, sound }
  }, [z])

  const last = turns.at(-1)!.word
  const used = useMemo(() => new Set(turns.map((t) => t.word)), [turns])
  const score = turns.filter((t) => t.by === 'me').length

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' })
  }, [turns])

  /** 接在 word 後面的詞 */
  function nexts(word: string, without: Set<string>): Word[] {
    const list = bySound ? (z.byText.get(word) ?? []).flatMap((w) => index.sound.get(bare(w.sounds.at(-1)!)) ?? []) : (index.char.get(word.at(-1)!) ?? [])
    return list.filter((w) => !without.has(w.text))
  }
  const fits = (word: string) =>
    word[0] === last.at(-1) || (bySound && (z.byText.get(word) ?? []).some((w) => (z.byText.get(last) ?? []).some((l) => bare(l.sounds.at(-1)!) === bare(w.sounds[0]))))

  function submit(word: string) {
    const w = word.trim()
    if (!w) return
    const complain = (text: string) => {
      setMessage(text)
      tone({ freq: 160, release: 0.25, volume: 0.15, type: 'square' })
    }
    if (!z.byText.has(w)) return complain(`字典裡沒有「${w}」（兩個字以上的詞才算）。`)
    if (used.has(w)) return complain(`「${w}」用過了。`)
    if (!fits(w)) return complain(`要用「${last.at(-1)}」${bySound ? '或同音的字' : ''}開頭。`)

    const mine: Turn[] = [...turns, { word: w, by: 'me' }]
    const taken = new Set(mine.map((t) => t.word))
    const choices = nexts(w, taken)
    setInput('')
    setMessage('')
    tone({ freq: 520, release: 0.1, volume: 0.15 })
    if (score + 1 > best) setBest(score + 1)
    if (choices.length === 0) {
      setTurns(mine)
      setOver('win')
      ;[523, 659, 784, 1047].forEach((freq, i) => tone({ freq, at: 0.1 + i * 0.09, release: 0.3, volume: 0.16, type: 'triangle' }))
      return
    }
    setTurns([...mine, { word: reply(choices, level, (x) => nexts(x, taken)).text, by: 'pc' }])
  }

  function restart() {
    setTurns([{ word: opening(z), by: 'pc' }])
    setInput('')
    setMessage('')
    setOver(null)
    setHints(3)
  }

  const left = nexts(last, used)
  return (
    <div className="kit">
      <ol ref={listRef} className="chain-list" aria-live="polite">
        {turns.map((t, i) => (
          <li key={i} className={t.by}>
            <span className="chain-word">
              {t.word.slice(0, -1)}
              <b>{t.word.at(-1)}</b>
            </span>
          </li>
        ))}
        {over && <li className="pc chain-end">{over === 'win' ? LOSE[turns.length % LOSE.length] : left.length ? `可以接：${left.sort((a, b) => b.weight - a.weight).slice(0, 4).map((w) => w.text).join('、')}` : '這題其實沒有答案，不能怪你。'}</li>}
      </ol>
      {over ? (
        <div className="kit-actions">
          <button type="button" onClick={restart}>
            再玩一局
          </button>
        </div>
      ) : (
        <>
          <form
            className="inline-form chain-form"
            onSubmit={(e) => {
              e.preventDefault()
              submit(input)
            }}
          >
            <input value={input} maxLength={8} autoFocus placeholder={`${last.at(-1)}……`} aria-label="你的詞" onChange={(e) => setInput(e.target.value)} />
            <button type="submit">接</button>
          </form>
          {message && <p className="error">{message}</p>}
          <div className="kit-actions">
            <button
              type="button"
              className="secondary"
              disabled={hints === 0}
              onClick={() => {
                const pick = [...left].sort((a, b) => b.weight - a.weight)[0]
                setHints(hints - 1)
                setMessage(pick ? `提示：${pick.text[0]}${'○'.repeat(pick.text.length - 1)}` : '這題好像真的沒有詞可以接……')
              }}
            >
              提示（{hints}）
            </button>
            <button type="button" className="secondary" onClick={() => setOver('quit')}>
              我認輸
            </button>
          </div>
        </>
      )}
      <Stats
        items={[
          { label: '這一局你接了', value: `${score} 個` },
          { label: '最高紀錄', value: `${best} 個` },
        ]}
      />
      <Chips label="電腦的個性" value={level} options={LEVELS} onPick={(v: Level) => setLevel(v)} />
      <Check checked={bySound} onChange={setBySound} hint="不管聲調；關掉的話一定要同一個字">
        同音也可以接
      </Check>
      <p className="muted kit-notes">字典有六萬五千個詞（來自小麥注音），有些怪詞它也有，不要太驚訝。</p>
    </div>
  )
}

/** 電腦挑詞：讓你好接的、常見的，或是專門挑你接不下去的 */
function reply(choices: Word[], level: Level, nexts: (word: string) => Word[]): Word {
  const pick = <T,>(list: T[], n: number) => list[Math.floor(Math.random() * Math.min(n, list.length))]
  const common = [...choices].sort((a, b) => b.weight - a.weight).slice(0, 40)
  if (level === 'normal') return pick(common, 14)
  const rated = common.map((w) => ({ w, exits: nexts(w.text).filter((x) => x.weight > 6).length }))
  rated.sort((a, b) => (level === 'easy' ? b.exits - a.exits : a.exits - b.exits))
  return pick(rated, level === 'easy' ? 10 : 4).w
}

/** 開場的詞：常見的兩個字，而且有很多詞可以接 */
function opening(z: Zhuyin): string {
  const list = z.words.filter((w) => w.text.length === 2 && w.weight >= 15)
  return list[Math.floor(Math.random() * list.length)].text
}
