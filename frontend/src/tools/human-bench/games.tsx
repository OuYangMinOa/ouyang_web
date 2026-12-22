import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { freshRng, freshSeed, createRng } from '../kit/random'

export type GameProps = { onDone: (value: number) => void }

const now = () => performance.now()
const median = (list: number[]) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)]
const waitTime = () => 1200 + freshRng().next() * 2600

export function Reaction({ onDone }: GameProps) {
  const [state, setState] = useState<'idle' | 'wait' | 'go' | 'early' | 'shown'>('idle')
  const [times, setTimes] = useState<number[]>([])
  const shownAt = useRef(0)
  const timer = useRef(0)
  useEffect(() => () => clearTimeout(timer.current), [])

  const arm = () => {
    setState('wait')
    timer.current = window.setTimeout(() => {
      setState('go')
      // 等畫面真的換色了才開始算
      requestAnimationFrame(() => requestAnimationFrame(() => (shownAt.current = now())))
    }, waitTime())
  }
  const press = (e: PointerEvent) => {
    const at = e.timeStamp || now()
    if (state === 'wait') {
      clearTimeout(timer.current)
      setState('early')
    } else if (state === 'go') {
      const took = Math.max(1, at - (shownAt.current || at))
      shownAt.current = 0
      const next = [...times, took]
      setTimes(next)
      if (next.length === 5) onDone(Math.round(median(next)))
      else setState('shown')
    } else arm()
  }
  const text = {
    idle: ['按一下開始', '變色之後，越快按越好'],
    wait: ['等一下……', '還沒變色不要按'],
    go: ['按！', ''],
    early: ['太早了！', '按一下重來這一次'],
    shown: [`${Math.round(times[times.length - 1] ?? 0)} 毫秒`, `第 ${times.length}／5 次，按一下繼續`],
  }[state]
  return (
    <button type="button" className={`hb-pad ${state}`} onPointerDown={press}>
      <strong>{text[0]}</strong>
      <span>{text[1]}</span>
    </button>
  )
}

const newDigits = (n: number) => {
  const rng = freshRng()
  let out = ''
  while (out.length < n) {
    const d = String(rng.int(10))
    if (d !== out.at(-1) && !(out === '' && d === '0')) out += d
  }
  return out
}

export function Digits({ onDone }: GameProps) {
  const [level, setLevel] = useState(0)
  const [number, setNumber] = useState('')
  const [phase, setPhase] = useState<'idle' | 'show' | 'type' | 'wrong'>('idle')
  const [typed, setTyped] = useState('')
  const start = (n: number) => {
    setLevel(n)
    setNumber(newDigits(n))
    setTyped('')
    setPhase('show')
  }
  useEffect(() => {
    if (phase !== 'show') return
    const t = setTimeout(() => setPhase('type'), 900 + level * 550)
    return () => clearTimeout(t)
  }, [phase, level])
  if (phase === 'idle')
    return (
      <button type="button" className="hb-pad idle" onClick={() => start(3)}>
        <strong>按一下開始</strong>
        <span>從三位數開始</span>
      </button>
    )
  if (phase === 'show')
    return (
      <div className="hb-pad show">
        <strong className="hb-number">{number}</strong>
        <i className="hb-timer" style={{ animationDuration: `${900 + level * 550}ms` }} />
      </div>
    )
  if (phase === 'wrong')
    return (
      <div className="hb-pad early">
        <span>答案是</span>
        <strong className="hb-number">{number}</strong>
        <span>你打了 {typed || '（空白）'}</span>
        <button type="button" onClick={() => onDone(Math.max(2, level - 1))}>
          看成績
        </button>
      </div>
    )
  return (
    <form
      className="hb-pad type"
      onSubmit={(e) => {
        e.preventDefault()
        if (typed.trim() === number) start(level + 1)
        else setPhase('wrong')
      }}
    >
      <label>
        剛剛的 {level} 位數是？
        <input value={typed} inputMode="numeric" autoComplete="off" autoFocus onChange={(e) => setTyped(e.target.value.replace(/\D/g, ''))} />
      </label>
      <button type="submit" disabled={!typed}>
        送出
      </button>
    </form>
  )
}

const boardSize = (count: number) => (count <= 4 ? 3 : count <= 7 ? 4 : count <= 12 ? 5 : 6)
const newCells = (count: number) => freshRng().sample(Array.from({ length: boardSize(count) ** 2 }, (_, i) => i), count)

export function Grid({ onDone }: GameProps) {
  const [count, setCount] = useState(0)
  const [cells, setCells] = useState<number[]>([])
  const [picked, setPicked] = useState<number[]>([])
  const [misses, setMisses] = useState<number[]>([])
  const [phase, setPhase] = useState<'idle' | 'show' | 'pick' | 'pause'>('idle')
  const start = (n: number) => {
    setCount(n)
    setCells(newCells(n))
    setPicked([])
    setMisses([])
    setPhase('show')
  }
  useEffect(() => {
    if (phase !== 'show') return
    const t = setTimeout(() => setPhase('pick'), 1000 + count * 110)
    return () => clearTimeout(t)
  }, [phase, count])
  if (phase === 'idle')
    return (
      <button type="button" className="hb-pad idle" onClick={() => start(3)}>
        <strong>按一下開始</strong>
        <span>從三格開始</span>
      </button>
    )
  const size = boardSize(count)
  const pick = (i: number) => {
    if (phase !== 'pick' || picked.includes(i) || misses.includes(i)) return
    if (cells.includes(i)) {
      const next = [...picked, i]
      setPicked(next)
      if (next.length === count) {
        setPhase('pause')
        setTimeout(() => start(count + 1), 600)
      }
    } else {
      const next = [...misses, i]
      setMisses(next)
      if (next.length === 3) {
        setPhase('pause')
        setTimeout(() => onDone(Math.max(2, count - 1)), 1300)
      }
    }
  }
  const reveal = phase === 'show' || misses.length === 3
  return (
    <div className="hb-pad type">
      <span>
        {phase === 'show' ? '記住亮的格子' : `點出 ${count} 格，還可以錯 ${3 - misses.length} 次`}
      </span>
      <div className="hb-grid" style={{ gridTemplateColumns: `repeat(${size}, 1fr)` }}>
        {Array.from({ length: size * size }, (_, i) => (
          <button key={`${count}-${i}`} type="button" aria-label={`第 ${Math.floor(i / size) + 1} 列第 ${(i % size) + 1} 格`} className={(reveal && cells.includes(i)) || picked.includes(i) ? 'hb-cell lit' : misses.includes(i) ? 'hb-cell miss' : 'hb-cell'} onClick={() => pick(i)} />
        ))}
      </div>
    </div>
  )
}

export function Aim({ onDone }: GameProps) {
  const [seed] = useState(freshSeed)
  const [index, setIndex] = useState(-1)
  const began = useRef(0)
  const rng = createRng(seed)
  // 每個目標離上一個至少四分之一個畫面
  const spots: [number, number][] = [[50, 50]]
  while (spots.length < 21) {
    const p: [number, number] = [rng.range(9, 91), rng.range(12, 88)]
    const [x, y] = spots[spots.length - 1]
    if (Math.hypot(p[0] - x, p[1] - y) > 25) spots.push(p)
  }
  const hit = (e: PointerEvent) => {
    e.preventDefault()
    const at = e.timeStamp || now()
    if (index < 0) began.current = at
    if (index === 19) onDone(Math.round((at - began.current) / 20))
    else setIndex(index + 1)
  }
  const [x, y] = spots[index + 1]
  return (
    <div className="hb-pad aim">
      <span className="hb-corner">{index < 0 ? '點中間的目標開始' : `還有 ${20 - index} 個`}</span>
      <button key={index} type="button" className="hb-target" style={{ left: `${x}%`, top: `${y}%` }} aria-label="目標" onPointerDown={hit}>
        <i />
      </button>
    </div>
  )
}

export function Taps({ onDone }: GameProps) {
  const [count, setCount] = useState(0)
  const [left, setLeft] = useState(5)
  const [running, setRunning] = useState(false)
  const total = useRef(0)
  useEffect(() => {
    if (!running) return
    const end = now() + 5000
    const t = setInterval(() => {
      const rest = Math.max(0, (end - now()) / 1000)
      setLeft(rest)
      if (rest === 0) {
        clearInterval(t)
        onDone(total.current)
      }
    }, 50)
    return () => clearInterval(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 開始之後就只跑這一次
  }, [running])
  const tap = () => {
    if (!running) setRunning(true)
    total.current++
    setCount(total.current)
  }
  return (
    <button type="button" className={running ? 'hb-pad go' : 'hb-pad idle'} onPointerDown={tap}>
      <strong>{running ? count : '開始狂按'}</strong>
      <span>{running ? `剩 ${left.toFixed(1)} 秒` : '按第一下就開始計時，可以用兩隻手指'}</span>
    </button>
  )
}

export function TimeSense({ onDone }: GameProps) {
  const [began, setBegan] = useState<number | null>(null)
  const [result, setResult] = useState<number | null>(null)
  if (result !== null)
    return (
      <div className="hb-pad shown">
        <strong>{result.toFixed(2)} 秒</strong>
        <span>{Math.abs(result - 10) < 0.15 ? '你是鐘嗎？' : result < 10 ? '急什麼，還沒到呢' : '早就過了喔'}</span>
        <button type="button" onClick={() => onDone(Math.round(Math.abs(result - 10) * 100) / 100)}>
          看成績
        </button>
      </div>
    )
  return (
    <button
      type="button"
      className={began === null ? 'hb-pad idle' : 'hb-pad wait'}
      onPointerDown={(e) => {
        const at = e.timeStamp || now()
        if (began === null) setBegan(at)
        else setResult((at - began) / 1000)
      }}
    >
      <strong>{began === null ? '按一下開始數' : '數到 10 秒就按'}</strong>
      <span>{began === null ? '不可以偷看時鐘' : '一、二、三……'}</span>
    </button>
  )
}

const COLORS = [
  { name: '紅', color: 'var(--lot-3)' },
  { name: '藍', color: 'var(--lot-2)' },
  { name: '綠', color: 'var(--lot-4)' },
  { name: '紫', color: 'var(--lot-5)' },
]
const newQuestions = () => {
  const rng = freshRng()
  const list: { word: number; color: number }[] = []
  while (list.length < 20) {
    const color = rng.int(4)
    // 四題裡大約三題，字和顏色不一樣
    const word = rng.chance(0.75) ? (color + 1 + rng.int(3)) % 4 : color
    const last = list.at(-1)
    if (!last || last.color !== color || last.word !== word) list.push({ word, color })
  }
  return list
}

export function Stroop({ onDone }: GameProps) {
  const [questions] = useState(newQuestions)
  const [index, setIndex] = useState(-1)
  const [wrong, setWrong] = useState(0)
  const [shake, setShake] = useState(0)
  const began = useRef(0)
  if (index < 0)
    return (
      <button
        type="button"
        className="hb-pad idle"
        onClick={() => {
          began.current = now()
          setIndex(0)
        }}
      >
        <strong>按一下開始</strong>
        <span>
          例如 <b style={{ color: COLORS[1].color }}>紅</b> 要選「藍」
        </span>
      </button>
    )
  const q = questions[index]
  const answer = (i: number) => {
    const miss = i === q.color ? 0 : 1
    if (miss) {
      setWrong(wrong + 1)
      setShake(shake + 1)
    }
    if (index === 19) onDone(Math.round(((now() - began.current) / 1000 / 20 + (wrong + miss) / 20) * 100) / 100)
    else setIndex(index + 1)
  }
  return (
    <div className="hb-pad type">
      <span>
        {index + 1}／20{wrong > 0 && `，錯 ${wrong} 題`}
      </span>
      <strong key={shake} className={shake ? 'hb-word shake' : 'hb-word'} style={{ color: COLORS[q.color].color }}>
        {COLORS[q.word].name}
      </strong>
      <div className="hb-answers">
        {COLORS.map((c, i) => (
          <button key={c.name} type="button" className="secondary" onPointerDown={() => answer(i)}>
            {c.name}色
          </button>
        ))}
      </div>
    </div>
  )
}
