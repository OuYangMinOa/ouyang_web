import { Suspense, useEffect, useRef, useState, type ReactNode } from 'react'
import { lazyPage } from '../../lazyPage'
import { Fullscreen } from '../kit/ui'
import { CodeLine } from './CodeLine'
import { CODE, logSource, UPDATE_NOTES, type LogLine } from './content'
import './fake-busy.css'

// 大的畫面各自打包，選了才下載
const WindowsDesktop = lazyPage(() => import('./windows'))
const ClaudeCode = lazyPage(() => import('./claude'))
const Orca = lazyPage(() => import('./orca'))
const Dashboard = lazyPage(() => import('./dashboard'))

const SCENES = [
  { id: 'claude', icon: '🤖', name: 'Claude Code', text: '讓 AI 寫程式，你負責看。它會一直自己找事做，也可以打字叫它做別的。' },
  { id: 'orca', icon: '🐋', name: 'Orca', text: '一次開好幾個代理同時寫程式，還有一排機器人在幫忙摸魚。看起來像一個人管一間公司。' },
  { id: 'hacker', icon: '⌨️', name: '駭客打字', text: '隨便亂敲鍵盤（手機點螢幕），畫面上就會冒出很厲害的程式碼。' },
  { id: 'compile', icon: '🛠️', name: '編譯程式', text: '「還在編譯」是工程師最古老的理由。永遠編不完。' },
  { id: 'update', icon: '🔄', name: '系統更新', text: '更新中什麼都不能做，真是太可惜了。可以設定要卡多久。' },
  { id: 'data', icon: '📈', name: '資料分析', text: '三頁戰情室：3D 損失地形、全球流量、市場風控，21 種圖一直在動。被問到就說「模型還沒收斂」。' },
  { id: 'copy', icon: '📁', name: '複製檔案', text: '整個 Windows 桌面，跟著網站切亮色和深色。剩餘時間從 5 秒跳到 7 年，非常寫實。' },
] as const
type Scene = (typeof SCENES)[number]['id']

export default function FakeBusy() {
  const [scene, setScene] = useState<Scene | null>(null)
  const [minutes, setMinutes] = useState(30)

  const body: Record<Scene, ReactNode> = {
    claude: <ClaudeCode onExit={() => setScene(null)} />,
    orca: <Orca onExit={() => setScene(null)} />,
    hacker: <Hacker />,
    compile: <Compile />,
    update: <Update minutes={minutes} />,
    data: <Dashboard onExit={() => setScene(null)} />,
    copy: <WindowsDesktop />,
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
          <Suspense>{body[scene]}</Suspense>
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
        {length === 0 ? '開始亂敲鍵盤，或是一直點螢幕。\n（Shift + Enter 有驚喜）\n\n' : <CodeLine text={text} />}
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
