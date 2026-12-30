import { useEffect, useRef, useState, type RefObject } from 'react'

/** 會畫在畫布上的東西：landscape.ts 的山、clouds.ts 的雲和銀河 */
export type Painter<V> = {
  resize(width: number, height: number, dpr: number): void
  /** 動起來的時候，每畫一格之前叫一次；停著不動就不會叫 */
  step?(): void
  /** time 是秒 */
  render(view: V, time: number): void
  dispose(): void
}

const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)')

/**
 * 在 host 裡放一張 WebGL 畫布。view 換了就重畫；會動的看得到的時候每 every 毫秒畫一格，
 * 捲走、切到別的分頁、使用者要求減少動態時停下來。create 要是固定的函式，換了就整張重建。
 * 回傳第一格畫好了沒
 */
export function usePainting<V extends { frame: { width: number; height: number } }>(
  host: RefObject<HTMLElement | null>,
  view: V,
  create: (canvas: HTMLCanvasElement) => Promise<Painter<V> | null>,
  { still = false, every = 32 }: { still?: boolean; every?: number } = {},
) {
  const latest = useRef(view)
  const draw = useRef<(() => void) | null>(null)
  const [ready, setReady] = useState(false)

  useEffect(() => {
    latest.current = view
    draw.current?.()
  }, [view])

  useEffect(() => {
    const element = host.current
    if (!element) return
    const canvas = document.createElement('canvas')
    element.append(canvas)
    let painter: Painter<V> | null = null
    let request = 0
    let last = 0
    let visible = true
    let stopped = false
    let size = ''

    const paint = (now: number) => {
      if (!painter) return
      const { frame } = latest.current
      const dpr = Math.min(1.5, window.devicePixelRatio || 1)
      const key = `${frame.width}x${frame.height}@${dpr}`
      if (key !== size) {
        size = key
        painter.resize(frame.width, frame.height, dpr)
      }
      painter.render(latest.current, still || reduceMotion.matches ? 12 : now / 1000)
    }
    const loop = (now: number) => {
      request = requestAnimationFrame(loop)
      if (now - last < every) return
      last = now
      painter?.step?.()
      paint(now)
    }
    const restart = () => {
      cancelAnimationFrame(request)
      request = 0
      if (!painter || !visible || document.hidden || still || reduceMotion.matches) return
      request = requestAnimationFrame(loop)
    }

    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting
      restart()
    })
    const build = async () => {
      let created: Painter<V> | null = null
      try {
        created = await create(canvas)
      } catch (error) {
        // 程式沒下載到、顯示卡或驅動不支援：少了這一層，頁面照常
        console.warn(error)
      }
      if (stopped || !created) {
        created?.dispose()
        return
      }
      painter = created
      size = ''
      draw.current = () => paint(performance.now())
      draw.current()
      setReady(true)
      restart()
    }
    // 顯示卡重設、手機把分頁放在背景太久時，瀏覽器會把畫布收回去；還回來時裡面是空的，整個重建
    const onLost = (event: Event) => {
      event.preventDefault()
      cancelAnimationFrame(request)
      painter = null
      draw.current = null
      setReady(false)
    }
    const onRestored = () => void build()

    canvas.addEventListener('webglcontextlost', onLost)
    canvas.addEventListener('webglcontextrestored', onRestored)
    observer.observe(element)
    document.addEventListener('visibilitychange', restart)
    reduceMotion.addEventListener('change', restart)
    void build()

    return () => {
      stopped = true
      draw.current = null
      cancelAnimationFrame(request)
      observer.disconnect()
      canvas.removeEventListener('webglcontextlost', onLost)
      canvas.removeEventListener('webglcontextrestored', onRestored)
      document.removeEventListener('visibilitychange', restart)
      reduceMotion.removeEventListener('change', restart)
      painter?.dispose()
      canvas.remove()
    }
  }, [host, create, still, every])

  return ready
}
