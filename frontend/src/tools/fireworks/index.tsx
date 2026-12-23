import { useEffect, useRef, useState, type ReactNode } from 'react'
import { audio, tone } from '../kit/audio'
import { fitCanvas, useFrame } from '../kit/canvas'
import { Check, Chips, Fullscreen } from '../kit/ui'
import { isBool, isText, useStored } from '../kit/store'
import { now, useNow } from '../timer/clock'
import { randomBurst, Show } from './show'
import './fireworks.css'

const WORDS = ['新年快樂', '生日快樂', '我愛你', '下班了', '恭喜發財', '考試過了', '辛苦了', '❤']

export default function Fireworks() {
  const [text, setText] = useStored('tools:fireworks:text', '新年快樂', isText)
  const [auto, setAuto] = useState(false)
  const [quiet, setQuiet] = useStored('tools:fireworks:quiet', false, isBool)
  const [big, setBig] = useState(false)
  const [endAt, setEndAt] = useState<number | null>(null)
  const [queue, setQueue] = useState<{ text: string; id: number } | null>(null)
  const fire = (words: string) => setQueue((q) => ({ text: words.trim(), id: (q?.id ?? 0) + 1 }))
  const [year] = useState(() => new Date().getFullYear() + 1)

  const sky = (
    <Sky
      auto={auto}
      quiet={quiet}
      queue={queue}
      endAt={endAt}
      onMidnight={() => {
        setEndAt(null)
        setAuto(true)
        const live = new Date().getMonth() === 0
        fire(live ? String(new Date().getFullYear()) : '新年快樂')
      }}
    />
  )

  const controls: ReactNode = (
    <>
      <form
        className="inline-form fire-form"
        onSubmit={(e) => {
          e.preventDefault()
          if (text.trim()) fire(text)
        }}
      >
        <input value={text} maxLength={10} placeholder="想在天空寫什麼" aria-label="煙火文字" onChange={(e) => setText(e.target.value)} />
        <button type="submit" disabled={!text.trim()}>
          放文字煙火
        </button>
      </form>
    </>
  )

  return (
    <div className="kit">
      {!big && sky}
      {controls}
      <Chips label="現成的字" options={WORDS.map((w) => ({ value: w, label: w }))} onPick={(w) => (setText(w), fire(w))} />
      <div className="kit-actions">
        <button type="button" className="secondary" onClick={() => setBig(true)}>
          全螢幕
        </button>
        <button type="button" className="secondary" onClick={() => setEndAt(endAt ? null : now() + 10_500)}>
          {endAt ? '取消倒數' : '倒數 10 秒'}
        </button>
        <button type="button" className="secondary" onClick={() => (setEndAt(new Date(year, 0, 1).getTime()), setBig(true))}>
          倒數到 {year} 年
        </button>
      </div>
      <Check checked={auto} onChange={setAuto} hint="一直放，放到你關掉為止">
        自動施放
      </Check>
      <Check checked={quiet} onChange={setQuiet} hint="不會嚇到貓狗">
        無聲煙火
      </Check>
      <p className="muted kit-notes">點天空任何地方就會在那裡炸開。沒有煙、沒有垃圾，半夜放也不會被檢舉。</p>
      {big && (
        <Fullscreen label="煙火" className="fire-full" onClose={() => setBig(false)}>
          {sky}
          <button type="button" className="kit-full-close" onClick={() => setBig(false)}>
            ✕
          </button>
          <div className="fire-bar">{controls}</div>
        </Fullscreen>
      )}
    </div>
  )
}

function Sky({ auto, quiet, queue, endAt, onMidnight }: { auto: boolean; quiet: boolean; queue: { text: string; id: number } | null; endAt: number | null; onMidnight: () => void }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const show = useRef<Show>(null)
  const wait = useRef(0.4)
  const t = useNow(endAt !== null, 100)
  const left = endAt === null ? null : Math.max(0, endAt - t) / 1000
  const beep = useRef(-1)
  const fired = useRef(queue?.id ?? 0)
  const midnight = useRef(onMidnight)
  useEffect(() => {
    midnight.current = onMidnight
  })

  useEffect(() => {
    if (left === null) return
    const n = Math.ceil(left)
    if (n === beep.current) return
    beep.current = n
    if (n === 0) midnight.current()
    else if (n <= 10 && !quiet) tone({ freq: n <= 3 ? 880 : 660, release: 0.15, volume: 0.15 })
  }, [left, quiet])

  useEffect(() => {
    if (!queue || queue.id === fired.current) return
    fired.current = queue.id
    const s = show.current
    s?.launch(s.width / 2, s.height * 0.36, { text: queue.text })
  }, [queue])

  useFrame((dt) => {
    const canvas = ref.current
    if (!canvas) return
    const w = canvas.clientWidth
    const h = canvas.clientHeight
    const s = (show.current ??= new Show())
    if (s.width !== w || s.height !== h) s.resize(w, h)
    s.quiet = quiet
    const ctx = fitCanvas(canvas, w, h, 1.5)
    if (auto && (wait.current -= dt) <= 0) {
      wait.current = 0.25 + Math.random() * 0.9
      s.launch(w * (0.12 + Math.random() * 0.76), h * (0.12 + Math.random() * 0.4), randomBurst())
    }
    s.frame(ctx, dt)
  })

  return (
    <div className="fire-sky">
      <canvas
        ref={ref}
        role="img"
        aria-label="夜空，點一下放煙火"
        onPointerDown={(e) => {
          audio()
          const box = e.currentTarget.getBoundingClientRect()
          show.current?.launch(e.clientX - box.left, e.clientY - box.top)
        }}
      />
      {left !== null && left > 0 && (
        <span className={`fire-count ${left <= 10 ? 'last' : ''}`} key={left <= 10 ? Math.ceil(left) : 'long'}>
          {left <= 10 ? Math.ceil(left) : countdown(left)}
        </span>
      )}
    </div>
  )
}

function countdown(s: number): string {
  const d = Math.floor(s / 86400)
  const pad = (n: number) => String(Math.floor(n)).padStart(2, '0')
  return `${d > 0 ? `${d} 天 ` : ''}${pad((s % 86400) / 3600)}:${pad((s % 3600) / 60)}:${pad(s % 60)}`
}
