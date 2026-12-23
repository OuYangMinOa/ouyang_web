import { useEffect, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from 'react'
import { fitCanvas, reducedMotion, useFrame } from '../../kit/canvas'
import { freshRng } from '../../kit/random'
import { colors, type Chart, type MakeChart, type Point } from './plot'

type Props = {
  title: string
  /** 右上角的小字 */
  note?: ReactNode
  make: MakeChart
  /** 一秒畫幾次；主角之外的圖不用那麼快 */
  fps?: number
  /** 可以拖著轉 */
  drag?: boolean
  className?: string
  /** 第幾個進場 */
  order: number
  children?: ReactNode
}

/** 一格一張圖。捲到畫面外就不畫 */
export function Panel({ title, note, make, fps = 15, drag = false, className = '', order, children }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const chart = useRef<Chart>(null)
  const live = useRef({ w: 0, h: 0, wait: 0, t: 0, at: null as Point | null, turn: { x: 0, y: 0 }, grab: null as Point | null })
  const [seen, setSeen] = useState(true)

  useEffect(() => {
    const el = canvas.current
    if (!el) return
    const size = new ResizeObserver(() => Object.assign(live.current, { w: el.clientWidth, h: el.clientHeight, wait: 1 }))
    const view = new IntersectionObserver(([e]) => setSeen(e.isIntersecting))
    size.observe(el)
    view.observe(el)
    return () => {
      size.disconnect()
      view.disconnect()
    }
  }, [])

  useFrame((dt) => {
    const el = canvas.current
    const now = live.current
    now.wait += dt
    if (!el || now.w < 20 || now.h < 20 || now.wait < 1 / fps - 0.004) return
    const step = Math.min(now.wait, 0.2) * (reducedMotion() ? 0.08 : 1)
    now.wait = 0
    now.t += step
    chart.current ??= make(freshRng())
    const c = fitCanvas(el, now.w, now.h)
    c.clearRect(0, 0, now.w, now.h)
    chart.current({ c, w: now.w, h: now.h, t: now.t, dt: step, at: now.grab ? null : now.at, turn: now.turn, col: colors() })
  }, seen)

  function move(e: PointerEvent<HTMLCanvasElement>) {
    const now = live.current
    const box = e.currentTarget.getBoundingClientRect()
    now.at = { x: e.clientX - box.left, y: e.clientY - box.top }
    if (!now.grab) return
    now.turn = { x: now.turn.x - (e.clientX - now.grab.x) * 0.008, y: now.turn.y + (e.clientY - now.grab.y) * 0.005 }
    now.grab = { x: e.clientX, y: e.clientY }
  }
  const letGo = () => {
    live.current.grab = null
  }

  return (
    <section className={`dash-panel ${className}`} style={{ '--order': order } as CSSProperties}>
      <h3>
        {title}
        {note && <small>{note}</small>}
      </h3>
      <canvas
        ref={canvas}
        role="img"
        aria-label={`${title}（假的圖表）`}
        data-drag={drag || undefined}
        onPointerDown={(e) => {
          if (!drag) return
          live.current.grab = { x: e.clientX, y: e.clientY }
          e.currentTarget.setPointerCapture(e.pointerId)
        }}
        onPointerMove={move}
        onPointerUp={letGo}
        onPointerCancel={letGo}
        onPointerLeave={() => {
          live.current.at = null
        }}
      />
      {children}
    </section>
  )
}
