import { useRef, type KeyboardEvent, type PointerEvent } from 'react'
import { BANDS } from './types'

/** 圓心、半徑（viewBox 單位）；半圓從左邊的 0 轉到右邊的 100 */
const CX = 200
const CY = 196
const R = 176

function polar(at: number, r: number): [number, number] {
  const a = Math.PI * (1 - at / 100)
  return [CX + Math.cos(a) * r, CY - Math.sin(a) * r]
}

function sector(from: number, to: number, r: number): string {
  const [x1, y1] = polar(Math.max(0, from), r)
  const [x2, y2] = polar(Math.min(100, to), r)
  return `M${CX} ${CY} L${x1} ${y1} A${r} ${r} 0 0 1 ${x2} ${y2} Z`
}

export type Needle = { at: number; label: string; color: string; points: number }

/**
 * 半圓的感應盤：`target` 有給就畫出計分的扇形，`needles` 是公布時大家的指針。
 * `value` 是自己的指針；給了 `onChange` 就能拖，也能用左右鍵（Shift 一次 5）。
 */
export function Dial({
  target,
  value,
  onChange,
  needles = [],
  covered,
  label,
}: {
  target: number | null
  value: number | null
  onChange?: (at: number, done: boolean) => void
  needles?: Needle[]
  /** 目標還蓋著（別人的題目） */
  covered?: boolean
  label: string
}) {
  const svg = useRef<SVGSVGElement>(null)
  const dragging = useRef(false)

  function read(e: PointerEvent): number {
    const box = svg.current!.getBoundingClientRect()
    const scale = 400 / box.width
    const x = (e.clientX - box.left) * scale - CX
    const y = CY - (e.clientY - box.top) * scale
    // 手指拖到底線以下時貼著左右兩端
    if (y <= 0) return x < 0 ? 0 : 100
    return Math.round((1 - Math.atan2(y, x) / Math.PI) * 100)
  }

  function key(e: KeyboardEvent) {
    const step = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 }[e.key]
    if (!onChange || !step) return
    e.preventDefault()
    onChange(Math.min(100, Math.max(0, (value ?? 50) + step * (e.shiftKey ? 5 : 1))), true)
  }

  const interactive = onChange
    ? {
        role: 'slider',
        tabIndex: 0,
        'aria-valuemin': 0,
        'aria-valuemax': 100,
        'aria-valuenow': value ?? 50,
        onKeyDown: key,
        onPointerDown: (e: PointerEvent<SVGSVGElement>) => {
          e.currentTarget.setPointerCapture(e.pointerId)
          dragging.current = true
          onChange(read(e), false)
        },
        onPointerMove: (e: PointerEvent) => dragging.current && onChange(read(e), false),
        onPointerUp: (e: PointerEvent) => {
          if (!dragging.current) return
          dragging.current = false
          onChange(read(e), true)
        },
        onPointerCancel: () => (dragging.current = false),
      }
    : { role: 'img' }

  return (
    <svg
      ref={svg}
      className={`tp-dial${onChange ? ' live' : ''}`}
      viewBox="0 0 400 214"
      aria-label={label}
      {...interactive}
    >
      <path className="tp-face" d={sector(0, 100, R)} />
      {target !== null && (
        <g className="tp-target">
          {BANDS.map((b) => (
            <path key={b.points} className={`b${b.points}`} d={sector(target - b.within, target + b.within, R)} />
          ))}
          {BANDS.map((b) => {
            // 數字寫在兩邊，4 分寫在正中間
            const gap = b.points === 4 ? 0 : b.points === 3 ? 7 : 13.5
            return (gap === 0 ? [0] : [-gap, gap]).map((d) => {
              const at = target + d
              if (at < 2 || at > 98) return null
              const [x, y] = polar(at, R - 20)
              return (
                <text key={`${b.points}${d}`} x={x} y={y + 6}>
                  {b.points}
                </text>
              )
            })
          })}
        </g>
      )}
      {covered && <path className="tp-shutter" d={sector(0, 100, R)} />}
      {Array.from({ length: 21 }, (_, i) => {
        const [x1, y1] = polar(i * 5, R)
        const [x2, y2] = polar(i * 5, R - (i % 5 === 0 ? 14 : 7))
        return <line key={i} className="tp-tick" x1={x1} y1={y1} x2={x2} y2={y2} />
      })}
      <path className="tp-rim" d={`M${CX - R} ${CY} A${R} ${R} 0 0 1 ${CX + R} ${CY}`} />
      {needles.map((n, i) => {
        const [x, y] = polar(n.at, R - 34 - (i % 3) * 30)
        const [tx, ty] = polar(n.at, R + 4)
        return (
          <g key={i} className="tp-guess" style={{ color: n.color }}>
            <line x1={CX} y1={CY} x2={tx} y2={ty} />
            <circle cx={x} cy={y} r="13" />
            <text x={x} y={y + 5}>
              {n.label}
            </text>
          </g>
        )
      })}
      {value !== null && (
        <g className="tp-needle" style={{ transform: `rotate(${(value - 50) * 1.8}deg)`, transformOrigin: `${CX}px ${CY}px` }}>
          <path d={`M${CX - 5} ${CY} L${CX} ${CY - R + 6} L${CX + 5} ${CY} Z`} />
        </g>
      )}
      <circle className="tp-hub" cx={CX} cy={CY} r="16" />
    </svg>
  )
}
