/**
 * 2D 遊戲畫布共用：照外框大小和螢幕密度調整、每一格畫面呼叫一次 `paint`，以及把 index.css 的顏色變數讀給畫布用。
 * 水球大戰、企鵝相撲、光跡大亂鬥、隔山打牛、迷你高爾夫都用這個。
 */

import { useEffect, useMemo, useRef } from 'react'
import { useAppearance } from '../../theme'

export type StageSize = { w: number; h: number }

/** `now` 是 performance.now()，`dt` 是離上一格幾毫秒（分頁切回來時最多算 100） */
export type Paint = (ctx: CanvasRenderingContext2D, size: StageSize, now: number, dt: number) => void

/**
 * 回傳的 ref 掛在 `<canvas>` 上，大小由 CSS 決定。`paint` 每次 render 都可以換，用 CSS 像素作畫（已經縮放好、清乾淨）。
 */
export function useStage(paint: Paint) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const latest = useRef(paint)
  useEffect(() => {
    latest.current = paint
  })
  useEffect(() => {
    const el = canvas.current
    const ctx = el?.getContext('2d')
    if (!el || !ctx) return
    let w = 0
    let h = 0
    let dpr = 1
    let last = performance.now()
    let raf = 0
    const resize = () => {
      dpr = Math.min(2, window.devicePixelRatio || 1)
      w = el.clientWidth
      h = el.clientHeight
      const pw = Math.max(1, Math.round(w * dpr))
      const ph = Math.max(1, Math.round(h * dpr))
      if (el.width !== pw || el.height !== ph) {
        el.width = pw
        el.height = ph
      }
    }
    const frame = (now: number) => {
      raf = requestAnimationFrame(frame)
      if (w <= 0 || h <= 0) return
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, w, h)
      ctx.globalAlpha = 1
      latest.current(ctx, { w, h }, now, Math.min(100, now - last))
      last = now
    }
    const sizes = new ResizeObserver(resize)
    sizes.observe(el)
    resize()
    raf = requestAnimationFrame(frame)
    return () => {
      cancelAnimationFrame(raf)
      sizes.disconnect()
    }
  }, [])
  return canvas
}

/** 讀幾個顏色變數（名字不含 `--`）；換外觀時會重讀。`names` 要是固定的陣列（寫在元件外面） */
export function useColors<K extends string>(names: readonly K[]): Record<K, string> {
  const look = useAppearance()
  return useMemo(() => {
    void look
    const css = getComputedStyle(document.documentElement)
    return Object.fromEntries(names.map((n) => [n, css.getPropertyValue(`--${n}`).trim() || '#888888'])) as Record<
      K,
      string
    >
  }, [look, names])
}

/** 八個座位的顏色（和迷宮塔防同一組） */
export const SEAT_COLORS = ['td-p0', 'td-p1', 'td-p2', 'td-p3', 'td-p4', 'td-p5', 'td-p6', 'td-p7'] as const

type Rgb = [number, number, number]

const parsed = new Map<string, Rgb>()

/** `#rgb`、`#rrggbb`、`rgb(r g b / a)` → [r, g, b]，看不懂的當灰色 */
export function rgb(color: string): Rgb {
  const known = parsed.get(color)
  if (known) return known
  let out: Rgb = [136, 136, 136]
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color)
  if (hex) {
    const s = hex[1].length === 3 ? [...hex[1]].map((c) => c + c).join('') : hex[1]
    out = [0, 2, 4].map((i) => parseInt(s.slice(i, i + 2), 16)) as Rgb
  } else {
    const nums = color.match(/[\d.]+/g)
    if (nums && nums.length >= 3) out = nums.slice(0, 3).map(Number) as Rgb
  }
  parsed.set(color, out)
  return out
}

/** 兩個顏色混合，`t` 是 `b` 的比例；`alpha` 是透明度 */
export function mix(a: string, b: string, t: number, alpha = 1): string {
  const [x, y] = [rgb(a), rgb(b)]
  const c = x.map((v, i) => Math.round(v + (y[i] - v) * t))
  return `rgb(${c[0]} ${c[1]} ${c[2]} / ${alpha})`
}

export const fade = (color: string, alpha: number) => mix(color, color, 0, alpha)
export const darker = (color: string, t: number, alpha = 1) => mix(color, '#000000', t, alpha)
export const lighter = (color: string, t: number, alpha = 1) => mix(color, '#ffffff', t, alpha)

/** 文字寫在這個底色上要用深的還是淺的 */
export function inkOn(color: string): string {
  const [r, g, b] = rgb(color)
  return 0.299 * r + 0.587 * g + 0.114 * b > 150 ? '#1a1a1a' : '#ffffff'
}

export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t

/** 使用者要求減少動態效果（少震動、少粒子） */
export function calmMotion(): boolean {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}
