import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Fullscreen } from '../kit/ui'
import { cssColor, fitCanvas, useFrame } from '../kit/canvas'
import { createRng, freshSeed } from '../kit/random'
import { CODE, COPY_ETA, copyName, logSource, UPDATE_NOTES, type LogLine } from './content'
import './fake-busy.css'

const SCENES = [
  { id: 'hacker', icon: '⌨️', name: '駭客打字', text: '隨便亂敲鍵盤（手機點螢幕），畫面上就會冒出很厲害的程式碼。' },
  { id: 'compile', icon: '🛠️', name: '編譯程式', text: '「還在編譯」是工程師最古老的理由。永遠編不完。' },
  { id: 'update', icon: '🔄', name: '系統更新', text: '更新中什麼都不能做，真是太可惜了。可以設定要卡多久。' },
  { id: 'data', icon: '📈', name: '資料分析', text: '好多會動的圖表。被問到就說「模型還沒收斂」。' },
  { id: 'copy', icon: '📁', name: '複製檔案', text: '剩餘時間從 5 秒跳到 7 年，非常寫實。' },
] as const
type Scene = (typeof SCENES)[number]['id']

export default function FakeBusy() {
  const [scene, setScene] = useState<Scene | null>(null)
  const [minutes, setMinutes] = useState(30)

  const body: Record<Scene, ReactNode> = {
    hacker: <Hacker />,
    compile: <Compile />,
    update: <Update minutes={minutes} />,
    data: <Analysis />,
    copy: <Copying />,
  }

  return (
    <div className="kit">
      <p>選一個畫面，會蓋滿整個螢幕。按 Esc 或右上角的 ✕ 離開，螢幕不會自動變暗。</p>
      <ul className="busy-scenes">
        {SCENES.map((s) => (
          <li key={s.id} className="card">
            <span className="busy-icon" aria-hidden="true">
              {s.icon}
            </span>
            <h2>{s.name}</h2>
            <p className="muted">{s.text}</p>
            {s.id === 'update' && (
              <label>
                更新多久
                <select value={minutes} onChange={(e) => setMinutes(Number(e.target.value))}>
                  <option value={5}>5 分鐘（喝杯水）</option>
                  <option value={30}>30 分鐘（吃個早餐）</option>
                  <option value={120}>2 小時（看場電影）</option>
                  <option value={480}>8 小時（今天不用做事了）</option>
                </select>
              </label>
            )}
            <button type="button" onClick={() => setScene(s.id)}>
              開始忙
            </button>
          </li>
        ))}
      </ul>
      <p className="muted kit-notes">畫面都是演出來的，不會真的更新、複製或入侵任何東西。被主管發現的話，這個網站沒有見過你。</p>
      {scene && (
        <Fullscreen label={SCENES.find((s) => s.id === scene)!.name} className={`busy-full busy-${scene}`} onClose={() => setScene(null)}>
          <button type="button" className="kit-full-close busy-close" aria-label="離開" onClick={() => setScene(null)}>
            ✕
          </button>
          {body[scene]}
        </Fullscreen>
      )}
    </div>
  )
}

/** 亂敲任何鍵都打出下一段程式碼 */
function Hacker() {
  const [length, setLength] = useState(0)
  const [granted, setGranted] = useState(false)
  const box = useRef<HTMLPreElement>(null)

  useEffect(() => {
    const type = () => setLength((n) => n + 3 + Math.floor(Math.random() * 6))
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'F5' || e.key === 'F11' || e.ctrlKey || e.metaKey || e.altKey) return
      e.preventDefault()
      if (e.key === 'Enter' && e.shiftKey) setGranted((g) => !g)
      else type()
    }
    const onPointer = (e: PointerEvent) => {
      if (!(e.target as HTMLElement).closest('button')) type()
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('pointerdown', onPointer)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('pointerdown', onPointer)
    }
  }, [])
  useEffect(() => {
    box.current?.scrollTo(0, box.current.scrollHeight)
  }, [length])

  // 只留最後一段，打再久都不會變慢
  const text = CODE.repeat(Math.floor(length / CODE.length) + 1).slice(Math.max(0, length - 6000), length)
  return (
    <>
      <pre ref={box} className="busy-term">
        {length === 0 ? '開始亂敲鍵盤，或是一直點螢幕。\n（Shift + Enter 有驚喜）\n\n' : highlight(text)}
        <span className="busy-cursor" />
      </pre>
      {granted && (
        <div className="busy-granted" role="status">
          存取成功
          <small>歡迎回來，今天也辛苦了</small>
        </div>
      )}
    </>
  )
}

/** 簡單上色：註解、字串、關鍵字 */
function highlight(text: string): ReactNode[] {
  const pattern = /(\/\/[^\n]*)|("[^"\n]*"?)|\b(use|pub|fn|struct|impl|async|await|match|while|if|let|mut|for|in|loop|break|continue|return|mod|self|Ok|Err|Some)\b/g
  const out: ReactNode[] = []
  let at = 0
  for (const m of text.matchAll(pattern)) {
    if (m.index > at) out.push(text.slice(at, m.index))
    out.push(
      <span key={m.index} className={m[1] ? 'c' : m[2] ? 's' : 'k'}>
        {m[0]}
      </span>,
    )
    at = m.index + m[0].length
  }
  out.push(text.slice(at))
  return out
}

function Compile() {
  const [lines, setLines] = useState<LogLine[]>([])
  const [next] = useState(logSource)
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>
    const tick = () => {
      // 偶爾一次噴很多行，偶爾卡一下，才像真的
      const burst = Math.random() < 0.15 ? 12 : 1 + Math.floor(Math.random() * 3)
      const fresh = Array.from({ length: burst }, next)
      setLines((all) => [...all, ...fresh].slice(-70))
      timer = setTimeout(tick, Math.random() < 0.08 ? 900 : 40 + Math.random() * 160)
    }
    tick()
    return () => clearTimeout(timer)
  }, [next])
  return (
    <pre className="busy-term busy-log">
      {lines.map((l) => (
        <span key={l.id} className={l.kind}>
          {l.text}
          {'\n'}
        </span>
      ))}
    </pre>
  )
}

function Update({ minutes }: { minutes: number }) {
  const [t, setT] = useState(0)
  useEffect(() => {
    const start = Date.now()
    const timer = setInterval(() => setT((Date.now() - start) / 1000), 500)
    return () => clearInterval(timer)
  }, [])
  const progress = Math.min(1, t / (minutes * 60))
  // 前面快、後面慢，最後卡在 99%
  const percent = Math.min(99, Math.floor(100 * (1 - (1 - progress) ** 1.8)))
  return (
    <div className="busy-update">
      <div className="busy-spinner" aria-hidden="true">
        {Array.from({ length: 6 }, (_, i) => (
          <span key={i} style={{ animationDelay: `${i * -0.12}s` }} />
        ))}
      </div>
      <p>正在更新系統，已完成 {percent}%</p>
      <p>{UPDATE_NOTES[Math.floor(t / 9) % UPDATE_NOTES.length]}</p>
    </div>
  )
}

function Copying() {
  const [t, setT] = useState(0)
  useEffect(() => {
    const timer = setInterval(() => setT((n) => n + 1), 260)
    return () => clearInterval(timer)
  }, [])
  const count = 128_392 - t * 7
  const percent = Math.min(99.4, 100 * (1 - Math.exp(-t / 900)))
  const bars = useMemo(() => createRng(freshSeed()), [])
  const [speeds, setSpeeds] = useState<number[]>(() => Array.from({ length: 60 }, () => 0.4 + bars.next() * 0.4))
  useEffect(() => {
    const timer = setInterval(() => setSpeeds((all) => [...all.slice(1), Math.max(0.05, Math.min(1, all[all.length - 1] + (bars.next() - 0.5) * 0.35))]), 260)
    return () => clearInterval(timer)
  }, [bars])
  return (
    <div className="busy-copy card">
      <strong>正在複製 {Math.max(1, count).toLocaleString()} 個項目</strong>
      <span>完成 {percent.toFixed(1)}%</span>
      <svg viewBox="0 0 60 20" preserveAspectRatio="none" role="img" aria-label="傳輸速度">
        <path d={`M0 20 ${speeds.map((s, i) => `L${i} ${20 - s * 18}`).join(' ')} L59 20 Z`} />
      </svg>
      <div className="busy-copy-bar">
        <span style={{ width: `${percent}%` }} />
      </div>
      <span>名稱：{copyName(Math.floor(t / 4))}</span>
      <span>{COPY_ETA[Math.floor(t / 14) % COPY_ETA.length]}</span>
      <span>速度：{(speeds[speeds.length - 1] * 118).toFixed(1)} MB/秒</span>
    </div>
  )
}

function createModel() {
  const rng = createRng(freshSeed())
  return {
    rng,
    lines: Array.from({ length: 3 }, () => Array.from({ length: 160 }, (_, i) => 0.8 * Math.exp(-i / 60) + 0.1 + rng.next() * 0.08)),
    heat: Array.from({ length: 12 * 20 }, () => rng.next()),
    bars: Array.from({ length: 14 }, () => rng.next()),
    dots: Array.from({ length: 90 }, () => ({ x: rng.next(), y: rng.next(), c: rng.int(3) })),
    step: 184_000 + rng.int(9000),
    clock: 0,
  }
}

/** 一整面會動的圖表，全部是亂數 */
function Analysis() {
  const ref = useRef<HTMLCanvasElement>(null)
  const modelRef = useRef<ReturnType<typeof createModel>>(null)

  useFrame((dt, t) => {
    const canvas = ref.current
    if (!canvas) return
    const model = (modelRef.current ??= createModel())
    const w = canvas.clientWidth
    const h = canvas.clientHeight
    const c = fitCanvas(canvas, w, h)
    const color = (n: string) => cssColor(n)
    const text = color('--crt-text')
    const dim = color('--crt-dim')
    const palette = [text, color('--crt-amber'), color('--crt-blue')]

    model.clock += dt
    if (model.clock > 0.09) {
      model.clock = 0
      model.step += 1 + model.rng.int(4)
      for (const line of model.lines) {
        line.shift()
        line.push(Math.max(0.05, Math.min(0.95, line[line.length - 1] + (model.rng.next() - 0.505) * 0.06)))
      }
      for (let i = 0; i < 10; i++) model.heat[model.rng.int(model.heat.length)] = model.rng.next()
      model.bars = model.bars.map((b) => Math.max(0.05, Math.min(1, b + (model.rng.next() - 0.5) * 0.12)))
      for (const d of model.dots) {
        const target = [
          [0.25, 0.3],
          [0.7, 0.35],
          [0.5, 0.75],
        ][d.c]
        d.x += (target[0] - d.x) * 0.004 + (model.rng.next() - 0.5) * 0.012
        d.y += (target[1] - d.y) * 0.004 + (model.rng.next() - 0.5) * 0.012
      }
    }

    c.fillStyle = color('--crt-bg')
    c.fillRect(0, 0, w, h)
    c.font = '13px ui-monospace, Consolas, monospace'
    c.textBaseline = 'top'

    const cols = w > 720 ? 2 : 1
    const pad = 14
    const top = 54
    const rows = 4 / cols
    const pw = (w - pad * (cols + 1)) / cols
    const ph = (h - top - pad * rows) / rows
    c.fillStyle = text
    c.fillText(`第 ${model.step.toLocaleString()} 步・損失 ${(0.031 + Math.sin(t / 7) * 0.004).toFixed(5)}・${Math.sin(t / 5) > 0 ? '收斂中' : '尚未收斂，請勿打擾'}`, pad, 14)
    c.fillStyle = dim
    c.fillText(`GPU ${(82 + Math.sin(t) * 9).toFixed(0)}%　記憶體 ${(61 + Math.sin(t / 3) * 6).toFixed(1)}%`, pad, 32)

    const panel = (i: number, title: string, draw: (x: number, y: number, pw: number, ph: number) => void) => {
      const x = pad + (i % cols) * (pw + pad)
      const y = top + Math.floor(i / cols) * (ph + pad)
      c.strokeStyle = dim
      c.strokeRect(x + 0.5, y + 0.5, pw - 1, ph - 1)
      c.fillStyle = dim
      c.fillText(title, x + 10, y + 8)
      c.save()
      c.beginPath()
      c.rect(x, y, pw, ph)
      c.clip()
      draw(x + 10, y + 30, pw - 20, ph - 42)
      c.restore()
    }
    panel(0, '損失函數', (x, y, w, h) => {
      model.lines.forEach((line, i) => {
        c.strokeStyle = palette[i]
        c.lineWidth = 1.5
        c.beginPath()
        line.forEach((v, j) => c.lineTo(x + (j / (line.length - 1)) * w, y + (1 - v) * h))
        c.stroke()
      })
    })
    panel(1, '注意力熱圖', (x, y, w, h) => {
      model.heat.forEach((v, i) => {
        c.globalAlpha = 0.08 + v * 0.9
        c.fillStyle = text
        c.fillRect(x + (i % 20) * (w / 20), y + Math.floor(i / 20) * (h / 12), w / 20 - 2, h / 12 - 2)
      })
      c.globalAlpha = 1
    })
    panel(2, '分群結果（k = 3）', (x, y, w, h) => {
      for (const d of model.dots) {
        c.fillStyle = palette[d.c]
        c.beginPath()
        c.arc(x + d.x * w, y + d.y * h, 3, 0, 7)
        c.fill()
      }
    })
    panel(3, '特徵重要度', (x, y, w, h) => {
      model.bars.forEach((v, i) => {
        c.fillStyle = palette[i % 3]
        c.fillRect(x, y + i * (h / model.bars.length), w * v, h / model.bars.length - 3)
      })
    })
  })
  return <canvas ref={ref} className="busy-canvas" role="img" aria-label="不斷變化的假圖表" />
}
