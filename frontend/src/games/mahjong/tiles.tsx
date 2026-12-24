import type { ReactNode } from 'react'
import { tileName, type Kind } from './types'

/**
 * 牌面都是自己畫的 SVG（30×40），顏色是 `--mj-*`。整張牌桌只畫一次（`TileSprite`），每張牌用 `<use>` 引用。
 */

const DIGITS = '一二三四五六七八九'
type Hue = 'red' | 'green' | 'blue' | 'ink'

function Glyph({ x, y, size, hue, children }: { x: number; y: number; size: number; hue: Hue; children: ReactNode }) {
  return (
    <text className={`mj-glyph mj-${hue}`} x={x} y={y} fontSize={size}>
      {children}
    </text>
  )
}

type Dot = [x: number, y: number, r: number, hue: Hue]
const four = (x: number, y: number, r: number, hue: Hue): Dot[] => [
  [15 - x, 20 - y, r, hue],
  [15 + x, 20 - y, r, hue],
  [15 - x, 20 + y, r, hue],
  [15 + x, 20 + y, r, hue],
]
const DOTS: Dot[][] = [
  [],
  [
    [15, 10.6, 6.6, 'green'],
    [15, 29.4, 6.6, 'blue'],
  ],
  [
    [7.6, 8.6, 5.1, 'blue'],
    [15, 20, 5.1, 'red'],
    [22.4, 31.4, 5.1, 'green'],
  ],
  [
    [8.7, 10.6, 5.2, 'blue'],
    [21.3, 10.6, 5.2, 'green'],
    [8.7, 29.4, 5.2, 'green'],
    [21.3, 29.4, 5.2, 'blue'],
  ],
  [...four(7.2, 11.2, 4.8, 'blue'), [15, 20, 4.8, 'red']],
  [
    [8.8, 7.6, 4.6, 'green'],
    [21.2, 7.6, 4.6, 'green'],
    [8.8, 20.6, 4.6, 'red'],
    [21.2, 20.6, 4.6, 'red'],
    [8.8, 32, 4.6, 'red'],
    [21.2, 32, 4.6, 'red'],
  ],
  [
    [6.4, 5.8, 3.6, 'green'],
    [15, 9.6, 3.6, 'green'],
    [23.6, 13.4, 3.6, 'green'],
    [9.4, 22.6, 4.4, 'red'],
    [20.6, 22.6, 4.4, 'red'],
    [9.4, 33, 4.4, 'red'],
    [20.6, 33, 4.4, 'red'],
  ],
  [5.7, 15.2, 24.8, 34.3].flatMap((y): Dot[] => [
    [9.3, y, 4.2, 'blue'],
    [20.7, y, 4.2, 'blue'],
  ]),
  (['green', 'red', 'blue'] as const).flatMap((hue, row) =>
    [6.2, 15, 23.8].map((x): Dot => [x, 7.6 + row * 12.4, 4, hue]),
  ),
]

function Dots({ n }: { n: number }) {
  if (n === 0) {
    return (
      <>
        <circle className="mj-green" cx="15" cy="20" r="11.6" />
        <circle className="mj-face" cx="15" cy="20" r="9.6" />
        {Array.from({ length: 8 }, (_, i) => (
          <circle
            key={i}
            className="mj-green"
            cx={15 + 7.4 * Math.cos((i * Math.PI) / 4)}
            cy={20 + 7.4 * Math.sin((i * Math.PI) / 4)}
            r="1.5"
          />
        ))}
        <circle className="mj-red" cx="15" cy="20" r="4.8" />
        <circle className="mj-face" cx="15" cy="20" r="2" />
      </>
    )
  }
  return DOTS[n].map(([x, y, r, hue], i) => (
    <g key={i}>
      <circle className={`mj-${hue}`} cx={x} cy={y} r={r} />
      <circle className="mj-face" cx={x} cy={y} r={r * 0.68} />
      <circle className={`mj-${hue}`} cx={x} cy={y} r={r * 0.36} />
    </g>
  ))
}

type Stick = [x: number, y: number, h: number, hue: Hue, turn?: number]
const row = (xs: number[], y: number, h: number, hues: Hue[]): Stick[] => xs.map((x, i) => [x, y, h, hues[i % hues.length]])
const STICKS: Stick[][] = [
  [],
  [...row([15], 11, 15, ['green']), ...row([15], 29, 15, ['blue'])],
  [...row([15], 11, 15, ['green']), ...row([8.5, 21.5], 29, 15, ['blue'])],
  [...row([8.5, 21.5], 11, 15, ['green', 'blue']), ...row([8.5, 21.5], 29, 15, ['blue', 'green'])],
  [
    ...row([7, 23], 11, 14, ['green', 'blue']),
    ...row([7, 23], 29, 14, ['blue', 'green']),
    ...row([15], 20, 15, ['red']),
  ],
  [...row([7, 15, 23], 11, 15, ['green']), ...row([7, 15, 23], 29, 15, ['blue'])],
  [
    ...row([15], 7, 9.6, ['red']),
    ...row([7, 15, 23], 20, 10, ['green', 'blue', 'green']),
    ...row([7, 15, 23], 32.4, 10, ['green', 'blue', 'green']),
  ],
  [
    [5.4, 11, 14.5, 'green'],
    [11.6, 11, 14, 'green', -28],
    [18.4, 11, 14, 'green', 28],
    [24.6, 11, 14.5, 'green'],
    [5.4, 29, 14.5, 'blue'],
    [11.6, 29, 14, 'blue', 28],
    [18.4, 29, 14, 'blue', -28],
    [24.6, 29, 14.5, 'blue'],
  ],
  [7.4, 20, 32.6].flatMap((y) => row([7, 15, 23], y, 10.2, ['green', 'red', 'blue'])),
]

/** 一條：站著的小鳥 */
function Bird() {
  return (
    <>
      <path className="mj-blue" d="M5.5 34Q6 26 12.5 20.5Q12 28 11.6 35.6Q8 35.8 5.5 34Z" />
      <path className="mj-green" d="M11.6 36.4Q11.5 28 15 22Q17.6 29 17.4 36.4Q14.5 37.4 11.6 36.4Z" />
      <path className="mj-red" d="M18 35.6Q18.4 29 18 23.5Q22.4 27.5 23.6 33.4Q21 35.6 18 35.6Z" />
      <ellipse className="mj-green" cx="16" cy="18.6" rx="6.3" ry="7.8" transform="rotate(16 16 18.6)" />
      <path className="mj-face" d="M11.6 17.6Q17.6 16.6 18.8 25Q12.6 25.4 11.6 17.6Z" />
      <path className="mj-blue" d="M12.9 18.8Q17 18.6 17.7 23.9Q13.6 23.7 12.9 18.8Z" />
      <circle className="mj-green" cx="19" cy="9.4" r="4.3" />
      <path className="mj-red" d="M16.2 6.6L16 2.2L18.4 4.6L19.8 1.4L21 4.6L23.4 3L22.4 6.8Z" />
      <path className="mj-red" d="M22.9 8.2L27 9.9L22.6 11.4Z" />
      <circle className="mj-face" cx="20.2" cy="8.9" r="1.5" />
      <circle className="mj-ink" cx="20.5" cy="8.9" r="0.8" />
    </>
  )
}

function Bamboo({ n }: { n: number }) {
  if (n === 0) return <Bird />
  return STICKS[n].map(([x, y, h, hue, turn = 0], i) => (
    <g key={i} className={`mj-${hue}`} transform={turn ? `rotate(${turn} ${x} ${y})` : undefined}>
      <rect x={x - 1.9} y={y - h / 2} width="3.8" height={h} rx="1.9" />
      <rect x={x - 2.7} y={y - 1} width="5.4" height="2" rx="1" />
      <rect className="mj-face" x={x - 0.6} y={y - h / 2 + 1.6} width="1.2" height={h / 2 - 3.4} rx="0.6" />
      <rect className="mj-face" x={x - 0.6} y={y + 1.8} width="1.2" height={h / 2 - 3.4} rx="0.6" />
    </g>
  ))
}

const FLOWERS = '春夏秋冬梅蘭竹菊'
const PETALS: Hue[] = ['green', 'red', 'ink', 'blue']

function Flower({ n }: { n: number }) {
  const hue = PETALS[n % 4]
  return (
    <>
      {[0, 1, 2, 3, 4].map((i) => {
        const a = (i / 5) * Math.PI * 2 - Math.PI / 2
        return <circle key={i} className={`mj-${hue}`} cx={18 + 4.2 * Math.cos(a)} cy={11 + 4.2 * Math.sin(a)} r="3.1" />
      })}
      <circle className="mj-face" cx="18" cy="11" r="2.3" />
      <text className={`mj-number mj-${n < 4 ? 'red' : 'blue'}`} x="6.4" y="11">
        {(n % 4) + 1}
      </text>
      <Glyph x={15} y={35.4} size={16} hue={n < 4 ? 'blue' : 'red'}>
        {FLOWERS[n]}
      </Glyph>
    </>
  )
}

function Face({ kind }: { kind: Kind }) {
  if (kind < 9) {
    return (
      <>
        <Glyph x={15} y={17.6} size={16} hue="ink">
          {DIGITS[kind]}
        </Glyph>
        <Glyph x={15} y={36} size={18} hue="red">
          萬
        </Glyph>
      </>
    )
  }
  if (kind < 18) return <Dots n={kind - 9} />
  if (kind < 27) return <Bamboo n={kind - 18} />
  if (kind === 33) {
    return (
      <>
        <rect className="mj-frame" x="5.4" y="6.4" width="19.2" height="27.2" rx="2" strokeWidth="2.4" />
        <rect className="mj-frame" x="8.9" y="9.9" width="12.2" height="20.2" rx="1" strokeWidth="0.9" />
      </>
    )
  }
  if (kind >= 34) return <Flower n={kind - 34} />
  const hue: Hue = kind === 31 ? 'red' : kind === 32 ? 'green' : 'ink'
  return (
    <Glyph x={15} y={30} size={26} hue={hue}>
      {'東南西北中發'[kind - 27]}
    </Glyph>
  )
}

/** 所有牌面的定義，牌桌裡放一次 */
export function TileSprite() {
  return (
    <svg className="mj-sprite" width="0" height="0" aria-hidden>
      {Array.from({ length: 42 }, (_, kind) => (
        <symbol key={kind} id={`mj-${kind}`} viewBox="0 0 30 40">
          <Face kind={kind} />
        </symbol>
      ))}
    </svg>
  )
}

/** 牌面的圖，放在 `.mj-tile` 裡 */
export function TileFace({ kind }: { kind: Kind }) {
  return (
    <svg viewBox="0 0 30 40" aria-hidden>
      <use href={`#mj-${kind}`} />
    </svg>
  )
}

/** 一張不能按的牌；`kind` 是 null 時是牌背 */
export function Tile({ kind, className }: { kind: Kind | null; className?: string }) {
  if (kind === null) return <span className={`mj-tile back ${className ?? ''}`} role="img" aria-label="蓋著的牌" />
  return (
    <span className={`mj-tile ${className ?? ''}`} role="img" aria-label={tileName(kind)}>
      <TileFace kind={kind} />
    </span>
  )
}
