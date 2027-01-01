/** 線條圖示：跟著文字的顏色 */

const PATHS = {
  back: 'M15 5l-7 7 7 7',
  close: 'M6 6l12 12M18 6L6 18',
  plus: 'M12 5v14M5 12h14',
  minus: 'M5 12h14',
  fit: 'M4 9V5.5A1.5 1.5 0 0 1 5.5 4H9M15 4h3.5A1.5 1.5 0 0 1 20 5.5V9M20 15v3.5a1.5 1.5 0 0 1-1.5 1.5H15M9 20H5.5A1.5 1.5 0 0 1 4 18.5V15',
  picture: 'M5.5 4.5h13a1.5 1.5 0 0 1 1.5 1.5v12a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 18V6a1.5 1.5 0 0 1 1.5-1.5zM4.5 17l4.6-5 3.6 3.8 2.6-2.4 4.2 3.8M15.6 9.2h.01',
  ghost: 'M12 3.5l8.5 4.6L12 12.7 3.5 8.1zM4.4 12.2L12 16.3l7.6-4.1M4.4 16.2L12 20.3l7.6-4.1',
  edges: 'M4 4h16v16H4zM8.5 8.5h7v7h-7z',
  sound: 'M4.5 9.5v5h3.2l4.3 3.7V5.8L7.7 9.5zM15.6 9a4.2 4.2 0 0 1 0 6M18.2 6.5a7.8 7.8 0 0 1 0 11',
  mute: 'M4.5 9.5v5h3.2l4.3 3.7V5.8L7.7 9.5zM16 9.8l4.4 4.4M20.4 9.8L16 14.2',
  people: 'M9 11.2a3.3 3.3 0 1 0 0-6.6 3.3 3.3 0 0 0 0 6.6zM3 19.4c.4-3.2 2.8-5 6-5s5.6 1.8 6 5M16 11a2.8 2.8 0 1 0-1.2-5.4M17.2 14.6c2.2.5 3.5 2.2 3.8 4.8',
  invite: 'M10 13.7a4 4 0 0 0 5.7 0l3.1-3.1a4 4 0 0 0-5.7-5.7l-1 1M14 10.3a4 4 0 0 0-5.7 0l-3.1 3.1a4 4 0 0 0 5.7 5.7l1-1',
  more: 'M6 12h.01M12 12h.01M18 12h.01',
  find: 'M12 3.5v3M12 17.5v3M3.5 12h3M17.5 12h3M12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10z',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  copy: 'M9 8.5h9.5V20H9zM5.5 15.5V4h9.5',
  share: 'M12 14.5V4M8 7.5L12 3.7l4 3.8M6 11.5v7a1.5 1.5 0 0 0 1.5 1.5h9a1.5 1.5 0 0 0 1.5-1.5v-7',
  shuffle: 'M4 7h3.5c4.5 0 4.5 10 9 10H20M4 17h3.5c1.5 0 2.5-1.1 3.2-2.6M13.3 9.6C14 8.1 15 7 16.5 7H20M17.5 4.5L20 7l-2.5 2.5M17.5 14.5L20 17l-2.5 2.5',
  resize: 'M4 4h7v7H4zM13.5 4H20v16H4v-6.5M13 13l4 4M17 13.5V17h-3.5',
  save: 'M12 4v11M7.5 10.8L12 15.3l4.5-4.5M5 19.5h14',
  trash: 'M4.5 7h15M9.5 7V4.5h5V7M6.5 7l.8 12.5h9.4L17.5 7M10 11v5M14 11v5',
  arrow: 'M5 12h14M13 6l6 6-6 6',
  chat: 'M5.5 4.8h13A1.5 1.5 0 0 1 20 6.3v8.4a1.5 1.5 0 0 1-1.5 1.5h-7L7 20v-3.8H5.5A1.5 1.5 0 0 1 4 14.7V6.3a1.5 1.5 0 0 1 1.5-1.5zM8 8.9h8M8 12.1h5',
  select: 'M4 8.2V5.5A1.5 1.5 0 0 1 5.5 4h2.7M11.6 4h3.3M18.3 4h.2A1.5 1.5 0 0 1 20 5.5v2.7M4 11.6v3.3M4 18.3v.2A1.5 1.5 0 0 0 5.5 20h2.7M11.4 11.4l8.8 3.3-3.9 1.6-1.6 3.9z',
  ask: 'M8.3 8.6a3.7 3.7 0 1 1 5.5 3.2c-1.3.8-1.8 1.5-1.8 2.9M12 18.7h.01',
  send: 'M20 4.5L4.2 11.2l6.5 2.4 2.4 6.4zM20 4.5l-9.3 9.1',
} as const

/** 加粗的，細線看不清楚 */
const BOLD: Partial<Record<GlyphName, number>> = { more: 3.2, ask: 2.3 }

export type GlyphName = keyof typeof PATHS

export function Glyph({ name, size = 20 }: { name: GlyphName; size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth={BOLD[name] ?? 1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={PATHS[name]} />
    </svg>
  )
}

/** 一片拼圖的外形（用 `cut.ts` 的切法畫出來的），圖示、進度都用它 */
export const PIECE_SHAPE =
  'M3.2 5.6C6.12 5.72 11.17 6.99 9.31 3.92C7.45 0.85 13.59 0.85 12.38 3.92C11.17 6.99 14.88 5.6 17.8 5.6C18.38 8.52 16.19 14.07 19.19 12.06C22.19 10.04 22.19 16.05 19.19 15.06C16.19 14.07 17.87 17.28 17.8 20.2C14.88 20.22 10.91 21.85 12.18 18.78C13.45 15.7 7.3 15.7 9.11 18.78C10.91 21.85 6.12 19.69 3.2 20.2C3.02 17.28 2.04 12.43 4.71 14.03C7.39 15.63 7.39 10.28 4.71 11.36C2.04 12.43 3.34 8.52 3.2 5.6Z'

/** 一片慢慢填滿的拼圖：`value` 0～1 */
export function PieceMeter({ value, size = 30 }: { value: number; size?: number }) {
  return (
    <svg className="jg-meter" viewBox="1.5 0.7 21 20.7" width={size} height={size} aria-hidden="true">
      <path className="jg-meter-back" d={PIECE_SHAPE} />
      <path className="jg-meter-fill" d={PIECE_SHAPE} style={{ clipPath: `inset(${((1 - value) * 100).toFixed(1)}% 0 0 0)` }} />
      <path className="jg-meter-line" d={PIECE_SHAPE} />
    </svg>
  )
}
