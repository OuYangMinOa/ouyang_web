import { useState } from 'react'
import { tone } from '../kit/audio'
import { createRng, freshSeed } from '../kit/random'
import { isTexts, useStored } from '../kit/store'
import { CopyButton } from '../kit/ui'
import { PUZZLES, type Puzzle } from './puzzles'
import './emoji-idiom.css'

const tidy = (s: string) => s.replace(/[\s，、,。.！!？?]/g, '')
const same = (p: Puzzle, guess: string) => [p.a, ...(p.alt ?? [])].includes(tidy(guess))
/** 還沒解過的先出；全部解完就從頭 */
const deal = (solved: string[], skip?: string) => {
  const rng = createRng(freshSeed())
  const left = PUZZLES.filter((p) => !solved.includes(p.a) && p.a !== skip)
  return rng.pick(left.length > 0 ? left : PUZZLES.filter((p) => p.a !== skip))
}

export default function EmojiIdiom() {
  const [solved, setSolved] = useStored<string[]>('tools:emoji-idiom:solved', [], isTexts)
  const [puzzle, setPuzzle] = useState(() => deal(solved))
  const [guess, setGuess] = useState('')
  /** 給看的字的位置 */
  const [shown, setShown] = useState<number[]>([])
  const [state, setState] = useState<'play' | 'right' | 'gave-up'>('play')
  const [wrong, setWrong] = useState(0)
  const [streak, setStreak] = useState(0)
  const chars = [...puzzle.a]
  const over = state !== 'play'

  function next() {
    setPuzzle(deal(solved, puzzle.a))
    setGuess('')
    setShown([])
    setWrong(0)
    setState('play')
  }
  function answer() {
    if (!tidy(guess)) return
    if (same(puzzle, guess)) {
      setState('right')
      setStreak(streak + 1)
      setSolved((list) => (list.includes(puzzle.a) ? list : [...list, puzzle.a]))
      ;[659, 784, 1047].forEach((freq, i) => tone({ freq, at: i * 0.08, release: 0.35, volume: 0.14, type: 'triangle' }))
    } else {
      setWrong(wrong + 1)
      tone({ freq: 196, to: 150, release: 0.25, volume: 0.14, type: 'triangle' })
    }
  }
  function hint() {
    const left = chars.map((_, i) => i).filter((i) => !shown.includes(i))
    setShown([...shown, left[Math.floor(Math.random() * left.length)]])
  }

  return (
    <div className="kit">
      <section className="card ei-card">
        <p className="ei-question" key={puzzle.q}>
          {puzzle.q}
        </p>
        <ol className="ei-boxes" aria-label={`${chars.length} 個字`}>
          {chars.map((ch, i) => (
            <li key={i} className={over || shown.includes(i) ? 'open' : ''}>
              {over || shown.includes(i) ? ch : ''}
            </li>
          ))}
        </ol>
        {over ? (
          <div className="ei-result" role="status">
            <strong>{state === 'right' ? '答對了！' : '公布答案'}</strong>
            <p>{puzzle.note}</p>
            <button type="button" autoFocus onClick={next}>
              下一題
            </button>
          </div>
        ) : (
          <>
            <form
              className="ei-form"
              onSubmit={(e) => {
                e.preventDefault()
                answer()
              }}
            >
              <input key={wrong} className={wrong ? 'ei-shake' : ''} autoFocus={wrong > 0} aria-label="你的答案" value={guess} maxLength={16} placeholder={`猜 ${chars.length} 個字`} autoComplete="off" onChange={(e) => setGuess(e.target.value)} />
              <button type="submit">猜</button>
            </form>
            <p className="muted" role="status">
              {wrong === 0 ? '一個一個念出來，有時候念出聲就懂了。' : ['不是喔，再想想。', '差一點，也可能差很多。', '這個答案很有創意。', '要不要看一個字？'][(wrong - 1) % 4]}
            </p>
            <div className="kit-actions">
              <button type="button" className="secondary" disabled={shown.length >= chars.length - 1} onClick={hint}>
                給我一個字
              </button>
              <button
                type="button"
                className="secondary"
                onClick={() => {
                  setState('gave-up')
                  setStreak(0)
                }}
              >
                我放棄
              </button>
              <button type="button" className="secondary" onClick={next}>
                跳過
              </button>
            </div>
          </>
        )}
      </section>
      <div className="ei-foot">
        <span>
          解出 {solved.filter((a) => PUZZLES.some((p) => p.a === a)).length}／{PUZZLES.length} 題{streak > 1 && `，連對 ${streak} 題`}
        </span>
        <CopyButton label="拿這題去考朋友" text={`${puzzle.q}\n猜一句話（${chars.length} 個字）`} />
        {solved.length > 0 && (
          <button type="button" className="link" onClick={() => setSolved([])}>
            從頭來過
          </button>
        )}
      </div>
    </div>
  )
}
