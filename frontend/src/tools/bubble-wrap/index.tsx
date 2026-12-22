import { useCallback, useEffect, useRef, useState } from 'react'
import { hiss, tone } from '../kit/audio'
import { Check, Chips, Stats } from '../kit/ui'
import { isBool, isCount, useStored } from '../kit/store'
import './bubble-wrap.css'

const SIZES = [
  { value: 'big', label: '大泡泡' },
  { value: 'normal', label: '一般' },
  { value: 'small', label: '小泡泡（給認真的人）' },
] as const
type Size = (typeof SIZES)[number]['value']
const WIDTH: Record<Size, number> = { big: 74, normal: 52, small: 41 }

function pop() {
  const f = 0.8 + Math.random() * 0.5
  hiss({ freq: 1500 * f, q: 0.7, attack: 0.001, release: 0.035, volume: 0.55 })
  tone({ freq: 420 * f, to: 130, glide: 0.05, attack: 0.001, release: 0.06, volume: 0.4 })
  navigator.vibrate?.(10)
}
/** 沒氣的那顆：只有噗一聲 */
const dud = () => hiss({ filter: 'lowpass', freq: 500, attack: 0.02, release: 0.16, volume: 0.3 })

const DONE = ['全部捏完了。有沒有好一點？', '一顆都不剩，整張都是你的功勞。', '清零。人生難得有這種完整的事。', '好了，可以回去面對世界了。或是再一張。']

export default function BubbleWrap() {
  const [size, setSize] = useState<Size>('normal')
  const [sound, setSound] = useStored('tools:bubble-wrap:sound', true, isBool)
  const [total, setTotal] = useStored('tools:bubble-wrap:total', 0, isCount)
  const [sheets, setSheets] = useStored('tools:bubble-wrap:sheets', 0, isCount)
  const [sheet, setSheet] = useState(0)

  return (
    <div className="kit">
      <Chips label="泡泡大小" value={size} options={SIZES} onPick={setSize} />
      <Sheet
        key={`${size}${sheet}`}
        size={size}
        sound={sound}
        onPop={useCallback(() => setTotal((n) => n + 1), [setTotal])}
        onDone={useCallback(() => setSheets((n) => n + 1), [setSheets])}
        onNew={() => setSheet(sheet + 1)}
      />
      <Stats items={[{ label: '捏過的泡泡', value: total.toLocaleString() }, { label: '捏完整張', value: `${sheets.toLocaleString()} 張` }]} />
      <Check checked={sound} onChange={setSound}>
        聲音
      </Check>
      <p className="muted kit-notes">按住滑過去可以一次捏一排。每張紙裡都有幾顆本來就沒氣的，跟真的一樣。</p>
    </div>
  )
}

function Sheet({ size, sound, onPop, onDone, onNew }: { size: Size; sound: boolean; onPop: () => void; onDone: () => void; onNew: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  const [grid, setGrid] = useState<{ columns: number; rows: number } | null>(null)
  const [popped, setPopped] = useState<ReadonlySet<number>>(new Set())
  const [line] = useState(() => DONE[Math.floor(Math.random() * DONE.length)])
  const start = useRef(0)
  const [seconds, setSeconds] = useState(0)

  // 照畫面寬度決定一排幾顆；之後轉方向也不重排，免得捏過的位置跑掉
  useEffect(() => {
    const width = ref.current!.clientWidth - 16
    const columns = Math.max(4, Math.floor(width / WIDTH[size]))
    setGrid({ columns, rows: size === 'big' ? 7 : size === 'normal' ? 9 : 11 })
  }, [size])

  const count = grid ? grid.columns * grid.rows : 0
  const done = count > 0 && popped.size === count

  function press(i: number, time: number) {
    if (popped.has(i) || i < 0 || i >= count) return
    if (popped.size === 0) start.current = time
    const flat = (i * 7919 + count) % 53 === 0
    if (sound) (flat ? dud : pop)()
    setPopped(new Set(popped).add(i))
    onPop()
    if (popped.size + 1 === count) {
      setSeconds((time - start.current) / 1000)
      onDone()
    }
  }
  const at = (x: number, y: number) => Number((document.elementFromPoint(x, y) as HTMLElement | null)?.dataset.bubble ?? -1)

  return (
    <div className="wrap-box">
      <div
        ref={ref}
        className="wrap"
        style={{ gridTemplateColumns: `repeat(${grid?.columns ?? 8}, 1fr)` }}
        onPointerDown={(e) => {
          // 觸控時手指會被綁在第一顆上，放開才滑得到別顆
          ;(e.target as HTMLElement).releasePointerCapture?.(e.pointerId)
          press(at(e.clientX, e.clientY), e.timeStamp)
        }}
        onPointerMove={(e) => e.buttons > 0 && press(at(e.clientX, e.clientY), e.timeStamp)}
      >
        {Array.from({ length: count }, (_, i) => (
          <button
            key={i}
            type="button"
            data-bubble={i}
            className={popped.has(i) ? 'popped' : ''}
            aria-label={popped.has(i) ? '捏過了' : '泡泡'}
            aria-pressed={popped.has(i)}
            style={{ rotate: `${(i * 137) % 360}deg` }}
            onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && press(i, e.timeStamp)}
          />
        ))}
      </div>
      {done && (
        <div className="wrap-done" role="status">
          <strong>{line}</strong>
          <span>
            {count} 顆，花了 {seconds.toFixed(1)} 秒
          </span>
          <button type="button" onClick={onNew}>
            再來一張
          </button>
        </div>
      )}
    </div>
  )
}
