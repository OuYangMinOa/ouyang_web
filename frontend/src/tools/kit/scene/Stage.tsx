// 寫實場景的舞台：開畫布、載入、每個畫面叫場景畫一次、太慢就自動降畫質、全螢幕、把滑鼠和手指轉給場景。
// 畫布自己做一個、搬來搬去：進出全螢幕時換地方放，場景（燒到一半的火）不會重來。
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { guessQuality } from '../../../games/raid/gpu'
import { load, save } from '../store'
import { Fullscreen } from '../ui'
import { Kit } from './gl'
import './scene.css'

export interface Point {
  /** 畫面上的位置，左上角 (0, 0)、右下角 (1, 1) */
  x: number
  y: number
  /** 手指比較粗，判定範圍放大一點 */
  touch: boolean
}

export interface Level {
  detail: 'high' | 'medium' | 'low'
  /** 最多畫幾萬個像素 */
  budget: number
}

/** 從好到差；一開始看顯示卡猜，太慢就往下一格 */
const LEVELS: readonly Level[] = [
  { detail: 'high', budget: 230 },
  { detail: 'high', budget: 140 },
  { detail: 'medium', budget: 100 },
  { detail: 'medium', budget: 60 },
  { detail: 'low', budget: 42 },
  { detail: 'low', budget: 24 },
]
const FIRST = { high: 0, medium: 2, low: 4 } as const

export interface Scene {
  /** 畫布換大小了（實際的像素） */
  resize(width: number, height: number): void
  /** 過了 `dt` 秒，畫一次 */
  frame(dt: number): void
  setLevel?(level: Level): void
  /** 按下去；回傳 true 代表抓到東西了，手機就不要捲動頁面 */
  down?(p: Point): boolean
  /** 移動；回傳滑鼠游標的樣子 */
  move?(p: Point, held: boolean): string | void
  up?(p: Point): void
  dispose?(): void
}

export interface Setup {
  kit: Kit
  level: Level
  signal: AbortSignal
  progress: (part: number) => void
}

type State = { phase: 'loading'; part: number } | { phase: 'ready' } | { phase: 'failed'; reason: string }

/** 一次最多前進這麼多秒：分頁切走再回來不會跳很遠 */
const LONGEST = 0.1
/** 更新率 100 以下的螢幕每張都畫，120、144 的隔一張畫一次：省電、不燙，也還有 60 張以上 */
const SHORTEST = 1 / 108

export function Stage<S extends Scene>({
  id,
  label,
  create,
  onScene,
  controls,
  children,
  className = '',
}: {
  /** 工具 id，記住這台跑得動哪一級畫質 */
  id: string
  label: string
  create: (setup: Setup) => Promise<S>
  /** 場景好了（或收掉了，是 null） */
  onScene: (scene: S | null) => void
  /** 操作的按鈕：平常放在畫面下面，全螢幕時浮在畫面上 */
  controls?: ReactNode
  /** 疊在畫面上的東西 */
  children?: ReactNode
  className?: string
}) {
  const [canvas] = useState(() => {
    const c = document.createElement('canvas')
    c.className = 'scene-canvas'
    return c
  })
  const [state, setState] = useState<State>({ phase: 'loading', part: 0 })
  const [round, setRound] = useState(0)
  const [full, setFull] = useState(false)
  const [idle, setIdle] = useState(false)
  const latest = useRef({ create, onScene })
  useEffect(() => {
    latest.current = { create, onScene }
  })

  useEffect(() => {
    canvas.setAttribute('role', 'img')
    canvas.setAttribute('aria-label', label)
  }, [canvas, label])

  useEffect(() => {
    const abort = new AbortController()
    const { signal } = abort
    const on = <K extends keyof HTMLElementEventMap>(name: K, act: (e: HTMLElementEventMap[K]) => void, passive = true) => canvas.addEventListener(name, act, { signal, passive })
    let kit: Kit | null = null
    let scene: S | null = null
    let raf = 0
    let watch: ResizeObserver | null = null
    let seen: IntersectionObserver | null = null

    const stop = (reason: string) => {
      if (signal.aborted) return
      cancelAnimationFrame(raf)
      latest.current.onScene(null)
      scene = null
      setState({ phase: 'failed', reason })
    }

    const start = async () => {
      setState({ phase: 'loading', part: 0 })
      kit = new Kit(canvas)
      const memory = `tools:${id}:level`
      const isLevel = (v: unknown) => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < LEVELS.length
      let level = load<number>(memory, FIRST[guessQuality(kit.gl)], isLevel)
      if (!kit.float) throw new Error('這台的顯示晶片不支援這個畫面')
      const made = await latest.current.create({
        kit,
        level: LEVELS[level],
        signal,
        progress: (part) => !signal.aborted && setState((s) => (s.phase === 'loading' && part > s.part ? { phase: 'loading', part } : s)),
      })
      if (signal.aborted) return made.dispose?.()
      scene = made

      const fit = () => {
        const box = canvas.getBoundingClientRect()
        if (box.width < 2 || box.height < 2 || !scene) return
        const most = Math.sqrt((LEVELS[level].budget * 10_000) / (box.width * box.height))
        const k = Math.min(window.devicePixelRatio || 1, 2, most)
        const w = Math.max(16, Math.round(box.width * k))
        const h = Math.max(16, Math.round(box.height * k))
        if (canvas.width === w && canvas.height === h) return
        canvas.width = w
        canvas.height = h
        scene.resize(w, h)
      }
      // 第一次一定要告訴場景多大
      canvas.width = canvas.height = 1
      fit()

      let visible = true
      let last = 0
      let times: number[] = []
      let calm = 0
      const look = (now: number) => {
        raf = 0
        if (!scene || signal.aborted) return
        if (document.hidden || !visible) return
        raf = requestAnimationFrame(look)
        const gap = last ? (now - last) / 1000 : 1 / 60
        if (gap < SHORTEST) return
        last = now
        try {
          scene.frame(Math.min(gap, LONGEST))
        } catch (e) {
          return stop(e instanceof Error ? e.message : String(e))
        }
        // 剛開始和剛換畫質的前幾張不算；連續 50 張的中間值太慢才降
        if (calm++ < 40 || gap > 0.5) return
        times.push(gap)
        if (times.length < 50) return
        times.sort((a, b) => a - b)
        const slow = times[25] > 1 / 40
        times = []
        if (!slow || level >= LEVELS.length - 1) return
        level++
        calm = 0
        save(memory, level)
        scene.setLevel?.(LEVELS[level])
        fit()
      }
      const wake = () => {
        if (raf || !scene || signal.aborted) return
        last = 0
        calm = 0
        times = []
        raf = requestAnimationFrame(look)
      }
      document.addEventListener('visibilitychange', wake, { signal })
      seen = new IntersectionObserver((list) => {
        visible = list[list.length - 1].isIntersecting
        if (visible) wake()
      })
      seen.observe(canvas)
      watch = new ResizeObserver(fit)
      watch.observe(canvas)
      // 先畫一張再把「載入中」拿掉，不會閃一下黑的
      scene.frame(1 / 60)
      latest.current.onScene(scene)
      setState({ phase: 'ready' })
      wake()
    }

    // ── 滑鼠和手指 ──
    let held = -1
    const point = (e: PointerEvent): Point => {
      const box = canvas.getBoundingClientRect()
      return { x: (e.clientX - box.left) / box.width, y: (e.clientY - box.top) / box.height, touch: e.pointerType === 'touch' }
    }
    on('pointerdown', (e) => {
      if (!scene || held >= 0 || e.button > 0) return
      if (!scene.down?.(point(e))) return
      held = e.pointerId
      try {
        canvas.setPointerCapture(e.pointerId)
      } catch {
        // 手指已經離開了
      }
    })
    on('pointermove', (e) => {
      if (!scene || (held >= 0 && held !== e.pointerId)) return
      const cursor = scene.move?.(point(e), held >= 0)
      canvas.style.cursor = cursor || ''
    })
    const release = (e: PointerEvent) => {
      if (held !== e.pointerId) return
      held = -1
      scene?.up?.(point(e))
    }
    on('pointerup', release)
    on('pointercancel', release)
    // 抓著東西的時候頁面不要跟著捲
    on('touchstart', (e) => held >= 0 && e.cancelable && e.preventDefault(), false)
    on('touchmove', (e) => held >= 0 && e.cancelable && e.preventDefault(), false)
    on('contextmenu', (e) => held >= 0 && e.preventDefault(), false)
    canvas.addEventListener(
      'webglcontextlost',
      (e) => {
        e.preventDefault()
        stop('畫面被系統收回去了')
      },
      { signal },
    )

    // 開發模式會把 effect 跑兩遍：等一下再開始，第一遍就不會白做
    const timer = setTimeout(() => {
      start().catch((e: unknown) => {
        if (signal.aborted) return
        console.error(e)
        stop(e instanceof Error ? e.message : String(e))
      })
    })
    return () => {
      clearTimeout(timer)
      abort.abort()
      cancelAnimationFrame(raf)
      watch?.disconnect()
      seen?.disconnect()
      latest.current.onScene(null)
      scene?.dispose?.()
      kit?.dispose()
    }
  }, [canvas, id, round])

  // 全螢幕時手一陣子沒動，按鈕就淡掉，只留畫面
  useEffect(() => {
    if (!full) return
    let timer = 0
    const stir = () => {
      setIdle(false)
      clearTimeout(timer)
      timer = window.setTimeout(() => setIdle(true), 3500)
    }
    stir()
    const names = ['pointermove', 'pointerdown', 'keydown'] as const
    for (const n of names) window.addEventListener(n, stir)
    return () => {
      clearTimeout(timer)
      for (const n of names) window.removeEventListener(n, stir)
      setIdle(false)
    }
  }, [full])

  const leave = useCallback(() => setFull(false), [])

  // 顯示卡被收走的畫布不能再用，重來要換一張新的
  const again = () => window.location.reload()

  const screen = (
    <div className="scene-screen">
      <Host canvas={canvas} />
      {children}
      {state.phase === 'loading' && (
        <div className="scene-cover" role="status">
          <span>載入中… {Math.round(state.part * 100)}%</span>
          <progress max={1} value={state.part} aria-label="載入進度" />
        </div>
      )}
      {state.phase === 'failed' && (
        <div className="scene-cover" role="alert">
          <span>畫面開不起來：{state.reason}</span>
          <button type="button" onClick={() => (canvas.getContext('webgl2')?.isContextLost() === false ? setRound(round + 1) : again())}>
            再試一次
          </button>
        </div>
      )}
    </div>
  )

  if (full)
    return (
      <>
        <div className={`kit-stage scene-stage ${className}`} />
        <Fullscreen label={label} className={`scene-full ${className} ${idle ? 'idle' : ''}`} onClose={leave}>
          {screen}
          <button type="button" className="kit-full-close scene-fade" onClick={leave}>
            離開全螢幕
          </button>
          {controls && <div className="scene-bar scene-fade">{controls}</div>}
        </Fullscreen>
      </>
    )
  return (
    <>
      <div className={`kit-stage scene-stage ${className}`}>
        {screen}
        {state.phase === 'ready' && (
          <button type="button" className="scene-corner" onClick={() => setFull(true)}>
            全螢幕
          </button>
        )}
      </div>
      {controls && <div className="scene-controls">{controls}</div>}
    </>
  )
}

/** 把做好的畫布放進來 */
function Host({ canvas }: { canvas: HTMLCanvasElement }) {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    ref.current?.append(canvas)
  }, [canvas])
  return <div ref={ref} className="scene-host" />
}
