import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react'
import { scatter, type Content, type Kind } from './types'

export type Sound = 'tap' | 'good' | 'bad' | 'go' | 'light' | 'intro' | 'done' | 'fail' | 'win'

type Handlers = {
  /** 玩完了：`value` 看那一種的單位，`wrong` 是錯幾次 */
  done: (value: number, wrong: number) => void
  fail: () => void
  /** 0～100，給別人看 */
  progress: (at: number) => void
  play: (sound: Sound) => void
}

const now = () => performance.now()

/** 從這一關出現在畫面上開始量時間 */
function useClock() {
  const [clock] = useState(() => {
    const start = now()
    return () => now() - start
  })
  return clock
}

/** 鍵盤也能玩；在打字的時候不算 */
function useKeys(onKey: (key: string) => boolean) {
  const handle = useEffectEvent((e: KeyboardEvent) => {
    const target = e.target as HTMLElement
    if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || target.closest('input, textarea, dialog')) return
    if (onKey(e.key)) e.preventDefault()
  })
  useEffect(() => {
    const listen = (e: KeyboardEvent) => handle(e)
    window.addEventListener('keydown', listen)
    return () => window.removeEventListener('keydown', listen)
  }, [])
}

// ── 選擇題：心算、數數、顏色、哪邊多、成語、猜拳共用 ──────────────

function Quiz<Q extends { answer: number }>({
  questions,
  choices,
  prompt,
  className,
  keys,
  done,
  progress,
  play,
}: Handlers & {
  questions: Q[]
  /** 這一題的選項 */
  choices: (q: Q) => { label: ReactNode; aria?: string }[]
  prompt: (q: Q) => ReactNode
  className?: string
  /** 選項對應的按鍵，預設是 1、2、3、4 */
  keys?: string[]
}) {
  const clock = useClock()
  const [i, setI] = useState(0)
  const [wrong, setWrong] = useState(0)
  const [bad, setBad] = useState<number[]>([])
  const over = i >= questions.length
  const q = questions[Math.min(i, questions.length - 1)]
  const list = choices(q)

  function pick(k: number) {
    if (over || bad.includes(k)) return
    if (k !== q.answer) {
      play('bad')
      setWrong(wrong + 1)
      setBad([...bad, k])
      return
    }
    play('good')
    setI(i + 1)
    setBad([])
    if (i + 1 === questions.length) done(clock(), wrong)
    else progress(((i + 1) / questions.length) * 100)
  }
  const letters = keys ?? ['1', '2', '3', '4']
  useKeys((key) => {
    const k = letters.indexOf(key)
    if (k < 0 || k >= list.length) return false
    pick(k)
    return true
  })

  return (
    <div className={`ts-quiz${className ? ` ${className}` : ''}`}>
      <div className="ts-dots" aria-hidden>
        {questions.map((_, k) => (
          <i key={k} className={k < i ? 'on' : k === i ? 'now' : undefined} />
        ))}
      </div>
      <div className={`ts-prompt${bad.length > 0 ? ' bad' : ''}`} key={`${i}-${bad.length}`}>
        {prompt(q)}
      </div>
      <div className="ts-options" style={{ '--n': list.length } as CSSProperties}>
        {list.map((c, k) => (
          <button
            key={k}
            type="button"
            className={bad.includes(k) ? 'wrong' : undefined}
            disabled={over || bad.includes(k)}
            aria-label={c.aria}
            onPointerDown={(e) => {
              // 手指碰到就算，不等放開
              if (e.button === 0) pick(k)
            }}
            onClick={(e) => e.detail === 0 && pick(k)}
          >
            {c.label}
          </button>
        ))}
      </div>
    </div>
  )
}

const COLORS = [
  { name: '紅', css: 'var(--uno-red)' },
  { name: '藍', css: 'var(--uno-blue)' },
  { name: '綠', css: 'var(--uno-green)' },
  { name: '黃', css: 'var(--uno-yellow)' },
]
const HANDS = ['✊', '✌️', '🖐️']
const HAND_NAMES = ['石頭', '剪刀', '布']

/** 散開的圖案 */
function Scatter({ icons, seed, aspect = 1.5 }: { icons: string[]; seed: number; aspect?: number }) {
  const { at, cols } = useMemo(() => scatter(icons.length, seed, aspect), [icons.length, seed, aspect])
  return (
    <span className="ts-scatter" style={{ '--a': aspect, '--cols': cols } as CSSProperties}>
      {at.map(([x, y], i) => (
        <i key={i} style={{ left: `${x}%`, top: `${y}%` }}>
          {icons[i]}
        </i>
      ))}
    </span>
  )
}

function MathQuiz({ content, ...h }: Handlers & { content: Content['math'] }) {
  return (
    <Quiz
      {...h}
      questions={content.questions}
      prompt={(q) => <b className="ts-big">{q.text}</b>}
      choices={(q) => q.options.map((o) => ({ label: o }))}
    />
  )
}

function CountQuiz({ content, ...h }: Handlers & { content: Content['count'] }) {
  return (
    <Quiz
      {...h}
      className="scatter"
      questions={content.questions}
      prompt={(q) => (
        <>
          <b className="ts-ask">
            有幾個 <span>{q.icon}</span>？
          </b>
          <Scatter seed={q.seed} icons={[...Array(q.n).fill(q.icon), ...Array(q.others).fill(q.other)]} />
        </>
      )}
      choices={(q) => q.options.map((o) => ({ label: o }))}
    />
  )
}

function StroopQuiz({ content, ...h }: Handlers & { content: Content['stroop'] }) {
  return (
    <Quiz
      {...h}
      questions={content.questions}
      prompt={(q) => (
        <b className="ts-ink" style={{ color: COLORS[q.ink].css }}>
          {COLORS[q.word].name}
        </b>
      )}
      choices={() => COLORS.map((c) => ({ label: `${c.name}色` }))}
    />
  )
}

function MoreQuiz({ content, ...h }: Handlers & { content: Content['more'] }) {
  return (
    <Quiz
      {...h}
      className="sides"
      keys={['ArrowLeft', 'ArrowRight']}
      questions={content.questions}
      prompt={() => <b className="ts-ask">哪邊比較多？</b>}
      choices={(q) => [
        { label: <Scatter icons={Array(q.left).fill('⭐')} seed={q.seed} aspect={1} />, aria: '左邊' },
        { label: <Scatter icons={Array(q.right).fill('⭐')} seed={q.seed + 1} aspect={1} />, aria: '右邊' },
      ]}
    />
  )
}

function IdiomQuiz({ content, ...h }: Handlers & { content: Content['idiom'] }) {
  return (
    <Quiz
      {...h}
      questions={content.questions}
      prompt={(q) => (
        <b className="ts-idiom" aria-label={q.text.replace('_', '（空格）')}>
          {[...q.text].map((c, i) => (
            <span key={i} className={c === '_' ? 'blank' : undefined}>
              {c === '_' ? '？' : c}
            </span>
          ))}
        </b>
      )}
      choices={(q) => q.options.map((o) => ({ label: o }))}
    />
  )
}

function RpsQuiz({ content, ...h }: Handlers & { content: Content['rps'] }) {
  return (
    <Quiz
      {...h}
      className="hands"
      questions={content.questions}
      prompt={(q) => (
        <>
          <b className="ts-hand" role="img" aria-label={`它出${HAND_NAMES[q.hand]}`}>
            {HANDS[q.hand]}
          </b>
          <b className={`ts-order ${q.win ? 'win' : 'lose'}`}>{q.win ? '要贏它！' : '要輸給它！'}</b>
        </>
      )}
      choices={() => HANDS.map((label, k) => ({ label, aria: HAND_NAMES[k] }))}
    />
  )
}

// ── 其他 ──────────────────────────────────────────────

/** 變色就按：`goAt` 是收到變色的時間，畫出來的那一刻開始量 */
function Reaction({ goAt, done, fail, play }: Handlers & { goAt: number | null }) {
  const shown = useRef<number | null>(null)
  const [over, setOver] = useState<'early' | 'ok' | null>(null)
  useLayoutEffect(() => {
    if (goAt !== null && shown.current === null) shown.current = performance.now()
  }, [goAt])
  function hit(at: number) {
    if (over) return
    if (shown.current === null) {
      setOver('early')
      play('fail')
      fail()
      return
    }
    setOver('ok')
    play('good')
    done(Math.max(1, at - shown.current), 0)
  }
  useKeys((key) => {
    if (key !== ' ' && key !== 'Enter') return false
    hit(performance.now())
    return true
  })
  const state = over === 'early' ? 'early' : goAt === null ? 'wait' : 'go'
  return (
    <button
      type="button"
      className={`ts-pad ${state}`}
      onPointerDown={(e) => e.button === 0 && hit(e.timeStamp)}
      onContextMenu={(e) => e.preventDefault()}
    >
      <strong>{state === 'early' ? '太早了！' : state === 'wait' ? '等一下…' : '按！！'}</strong>
      <span>{state === 'wait' && '變成綠色才能按'}</span>
    </button>
  )
}

function Mash({ content, done, progress, play }: Handlers & { content: Content['mash'] }) {
  const clock = useClock()
  const [count, setCount] = useState(0)
  const [over, setOver] = useState(false)
  function hit() {
    // 計時器和畫面忙的時候會慢一點，時間到了就不再加
    if (over || clock() >= content.ms) return
    setCount((c) => c + 1)
    play('tap')
  }
  const report = useEffectEvent(() => progress(Math.min(99, (count / 60) * 100)))
  const finish = useEffectEvent(() => {
    setOver(true)
    done(count, 0)
  })
  useEffect(() => {
    const beat = setInterval(() => report(), 500)
    const end = setTimeout(() => {
      clearInterval(beat)
      finish()
    }, content.ms)
    return () => {
      clearInterval(beat)
      clearTimeout(end)
    }
  }, [content.ms])
  useKeys((key) => {
    if (key !== ' ') return false
    hit()
    return true
  })
  return (
    <button
      type="button"
      className={`ts-pad mash${count % 2 ? ' odd' : ''}`}
      disabled={over}
      onPointerDown={(e) => e.button === 0 && hit()}
      onContextMenu={(e) => e.preventDefault()}
    >
      <strong key={count}>{count}</strong>
      <span>一直按！（電腦可以按空白鍵）</span>
    </button>
  )
}

function Odd({ content, done, progress, play }: Handlers & { content: Content['odd'] }) {
  const clock = useClock()
  const [i, setI] = useState(0)
  const [wrong, setWrong] = useState(0)
  const [miss, setMiss] = useState<number | null>(null)
  const total = content.rounds.length
  const r = content.rounds[Math.min(i, total - 1)]
  function pick(k: number) {
    if (i >= total) return
    if (k !== r.at) {
      play('bad')
      setWrong(wrong + 1)
      setMiss(k)
      return
    }
    play('good')
    setMiss(null)
    setI(i + 1)
    if (i + 1 === total) done(clock(), wrong)
    else progress(((i + 1) / total) * 100)
  }
  return (
    <div className="ts-odd" key={i} style={{ '--n': r.size } as CSSProperties}>
      {Array.from({ length: r.size * r.size }, (_, k) => (
        <button
          key={k}
          type="button"
          className={miss === k ? 'wrong' : undefined}
          onPointerDown={(e) => e.button === 0 && pick(k)}
          onClick={(e) => e.detail === 0 && pick(k)}
        >
          {k === r.at ? r.odd : r.base}
        </button>
      ))}
    </div>
  )
}

function StopClock({ content, done, play }: Handlers & { content: Content['clock'] }) {
  const clock = useClock()
  const [stopped, setStopped] = useState<number | null>(null)
  const [shownAt, setShownAt] = useState(0)
  useEffect(() => {
    if (stopped !== null) return
    let raf = requestAnimationFrame(function step() {
      setShownAt(clock())
      raf = requestAnimationFrame(step)
    })
    return () => cancelAnimationFrame(raf)
  }, [stopped, clock])
  function stop() {
    if (stopped !== null) return
    const at = clock()
    setStopped(at)
    play('done')
    done(Math.abs(Math.round(at) - content.target), 0)
  }
  useKeys((key) => {
    if (key !== ' ' && key !== 'Enter') return false
    stop()
    return true
  })
  const hidden = stopped === null && shownAt > content.hideAt
  const shown = stopped ?? shownAt
  return (
    <button type="button" className="ts-pad clock" onPointerDown={(e) => e.button === 0 && stop()}>
      <span>停在 {(content.target / 1000).toFixed(2)} 秒</span>
      <strong className={hidden ? 'hidden' : undefined}>{hidden ? '？.？？' : (shown / 1000).toFixed(2)}</strong>
      <span>{stopped === null ? '覺得到了就按下去' : `差 ${(Math.abs(stopped - content.target) / 1000).toFixed(2)} 秒`}</span>
    </button>
  )
}

function InOrder({ content, done, progress, play }: Handlers & { content: Content['order'] }) {
  const clock = useClock()
  const [next, setNext] = useState(1)
  const [wrong, setWrong] = useState(0)
  const [miss, setMiss] = useState<number | null>(null)
  const last = content.cells.length
  function pick(n: number) {
    if (n < next || next > last) return
    if (n !== next) {
      play('bad')
      setWrong(wrong + 1)
      setMiss(n)
      return
    }
    play('light')
    setMiss(null)
    setNext(n + 1)
    if (n === last) done(clock(), wrong)
    else progress((n / last) * 100)
  }
  return (
    <div className="ts-order-grid">
      {content.cells.map((n) => (
        <button
          key={n}
          type="button"
          className={n < next ? 'hit' : miss === n ? 'wrong' : undefined}
          onPointerDown={(e) => e.button === 0 && pick(n)}
          onClick={(e) => e.detail === 0 && pick(n)}
        >
          {n}
        </button>
      ))}
    </div>
  )
}

function Memory({ content, done, progress, play }: Handlers & { content: Content['memory'] }) {
  const { seq, stepMs } = content
  /** 播到第幾個；播完是 seq.length，換自己按 */
  const [shown, setShown] = useState(-1)
  const [input, setInput] = useState<number[]>([])
  const [over, setOver] = useState(false)
  const from = useRef(0)
  const beep = useEffectEvent(() => play('light'))
  useEffect(() => {
    const timers = seq.map((_, i) =>
      setTimeout(
        () => {
          setShown(i)
          beep()
        },
        400 + i * stepMs,
      ),
    )
    timers.push(
      setTimeout(
        () => {
          from.current = performance.now()
          setShown(seq.length)
        },
        400 + seq.length * stepMs,
      ),
    )
    return () => timers.forEach(clearTimeout)
  }, [seq, stepMs])
  const mine = shown >= seq.length
  function pick(k: number) {
    if (!mine || over) return
    const ok = seq[input.length] === k
    const list = [...input, k]
    setInput(list)
    play(ok ? 'light' : 'bad')
    if (!ok || list.length === seq.length) {
      setOver(true)
      done(now() - from.current, ok ? 0 : seq.length - input.length)
    } else progress((list.length / seq.length) * 100)
  }
  const last = input[input.length - 1]
  return (
    <div className="ts-memory">
      <p>{!mine ? '看好順序…' : over ? '好了！' : `換你按：${input.length}／${seq.length}`}</p>
      <div className="ts-pads">
        {Array.from({ length: 9 }, (_, k) => {
          const lit = !mine && shown >= 0 && seq[shown] === k
          const cls = lit ? 'lit' : mine && last === k ? (seq[input.length - 1] === k ? 'hit' : 'wrong') : undefined
          return (
            <button
              // 同一格連續亮兩次也要重播動畫
              key={lit ? `${k}-${shown}` : k}
              type="button"
              className={cls}
              aria-label={`第 ${k + 1} 格`}
              onPointerDown={(e) => e.button === 0 && pick(k)}
              onClick={(e) => e.detail === 0 && pick(k)}
            />
          )
        })}
      </div>
    </div>
  )
}

/** 0 上、1 右、2 下、3 左 */
const DIRS = [
  { key: 'ArrowUp', icon: '↑', name: '上' },
  { key: 'ArrowRight', icon: '→', name: '右' },
  { key: 'ArrowDown', icon: '↓', name: '下' },
  { key: 'ArrowLeft', icon: '←', name: '左' },
]

function Arrows({ content, done, progress, play }: Handlers & { content: Content['arrows'] }) {
  const clock = useClock()
  const [i, setI] = useState(0)
  const [wrong, setWrong] = useState(0)
  const total = content.arrows.length
  const a = content.arrows[Math.min(i, total - 1)]
  function pick(dir: number) {
    if (i >= total) return
    if (dir !== (a.flip ? (a.dir + 2) % 4 : a.dir)) {
      play('bad')
      setWrong(wrong + 1)
      return
    }
    play('good')
    setI(i + 1)
    if (i + 1 === total) done(clock(), wrong)
    else progress(((i + 1) / total) * 100)
  }
  useKeys((key) => {
    const dir = DIRS.findIndex((d) => d.key === key)
    if (dir < 0) return false
    pick(dir)
    return true
  })
  return (
    <div className="ts-arrows">
      <div className={`ts-arrow${a.flip ? ' flip' : ''}`} key={`${i}-${wrong}`}>
        <b style={{ transform: `rotate(${a.dir * 90}deg)` }} role="img" aria-label={`箭頭朝${DIRS[a.dir].name}`}>
          ↑
        </b>
        <span>{a.flip ? '✕ 按相反' : '照著按'}</span>
      </div>
      <div className="ts-dpad">
        {DIRS.map((d, k) => (
          <button
            key={d.key}
            type="button"
            className={`d${k}`}
            aria-label={d.name}
            onPointerDown={(e) => e.button === 0 && pick(k)}
            onClick={(e) => e.detail === 0 && pick(k)}
          >
            {d.icon}
          </button>
        ))}
        <span>
          {Math.min(i + 1, total)}／{total}
        </span>
      </div>
    </div>
  )
}

function Targets({ content, done, progress, play }: Handlers & { content: Content['targets'] }) {
  const clock = useClock()
  const [i, setI] = useState(0)
  const total = content.spots.length
  function pop() {
    if (i >= total) return
    play('light')
    setI(i + 1)
    if (i + 1 === total) done(clock(), 0)
    else progress(((i + 1) / total) * 100)
  }
  return (
    <div className="ts-sky">
      {i > 0 && (
        <span
          key={`pop${i}`}
          className="ts-pop"
          style={{ left: `${content.spots[i - 1][0] * 100}%`, top: `${content.spots[i - 1][1] * 100}%` }}
          aria-hidden
        >
          💥
        </span>
      )}
      {i < total && (
        <button
          key={i}
          type="button"
          className="ts-balloon"
          style={{ left: `${content.spots[i][0] * 100}%`, top: `${content.spots[i][1] * 100}%` }}
          aria-label="氣球"
          onPointerDown={(e) => e.button === 0 && pop()}
          onClick={(e) => e.detail === 0 && pop()}
        >
          🎈
        </button>
      )}
      <em>
        {Math.min(i, total)}／{total}
      </em>
    </div>
  )
}

/** 指針在 0～1 之間來回跑（從左邊開始） */
const swing = (ms: number, period: number) => {
  const t = (ms / period) % 2
  return t < 1 ? t : 2 - t
}

function Needle({ content, done, play }: Handlers & { content: Content['needle'] }) {
  const clock = useClock()
  const mark = useRef<HTMLSpanElement>(null)
  const [stopped, setStopped] = useState<number | null>(null)
  useEffect(() => {
    if (stopped !== null) return
    let raf = requestAnimationFrame(function step() {
      if (mark.current) mark.current.style.left = `${swing(clock(), content.period) * 100}%`
      raf = requestAnimationFrame(step)
    })
    return () => cancelAnimationFrame(raf)
  }, [stopped, content.period, clock])
  function stop() {
    if (stopped !== null) return
    const at = swing(clock(), content.period)
    setStopped(at)
    play('done')
    done(Math.round(Math.abs(at - 0.5) * 1000), 0)
  }
  useKeys((key) => {
    if (key !== ' ' && key !== 'Enter') return false
    stop()
    return true
  })
  return (
    <button type="button" className="ts-pad needle" onPointerDown={(e) => e.button === 0 && stop()}>
      <span className="ts-track">
        <i className="b3" />
        <i className="b2" />
        <i className="b1" />
        <span ref={mark} className="ts-mark" style={stopped === null ? undefined : { left: `${stopped * 100}%` }} />
      </span>
      <strong>{stopped === null ? '按下去停住' : `差 ${(Math.abs(stopped - 0.5) * 100).toFixed(1)}%`}</strong>
    </button>
  )
}

/** 照種類挑一個來玩；換關要用 key 重掛 */
export function MicroGame({ kind, content, goAt, ...h }: Handlers & { kind: Kind; content: unknown; goAt: number | null }) {
  switch (kind) {
    case 'reaction':
      return <Reaction {...h} goAt={goAt} />
    case 'mash':
      return <Mash {...h} content={content as Content['mash']} />
    case 'math':
      return <MathQuiz {...h} content={content as Content['math']} />
    case 'odd':
      return <Odd {...h} content={content as Content['odd']} />
    case 'count':
      return <CountQuiz {...h} content={content as Content['count']} />
    case 'stroop':
      return <StroopQuiz {...h} content={content as Content['stroop']} />
    case 'clock':
      return <StopClock {...h} content={content as Content['clock']} />
    case 'order':
      return <InOrder {...h} content={content as Content['order']} />
    case 'memory':
      return <Memory {...h} content={content as Content['memory']} />
    case 'arrows':
      return <Arrows {...h} content={content as Content['arrows']} />
    case 'targets':
      return <Targets {...h} content={content as Content['targets']} />
    case 'more':
      return <MoreQuiz {...h} content={content as Content['more']} />
    case 'idiom':
      return <IdiomQuiz {...h} content={content as Content['idiom']} />
    case 'rps':
      return <RpsQuiz {...h} content={content as Content['rps']} />
    case 'needle':
      return <Needle {...h} content={content as Content['needle']} />
  }
}
