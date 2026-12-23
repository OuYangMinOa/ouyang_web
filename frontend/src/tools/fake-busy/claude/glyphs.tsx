// 終端機裡的特殊符號：字型不一定有，各系統長得也不一樣，所以全部自己畫。寬度是一格（1ch），顏色跟著文字

/** 從中心往外的花瓣，n 片、長 r、最寬 w；細的那頭在中間 */
function petals(n: number, r: number, w: number, waist = 0.5): string {
  return Array.from({ length: n }, (_, i) => {
    const a = (i / n) * Math.PI * 2 - Math.PI / 2
    const at = (d: number, side: number) => `${(Math.cos(a) * d - Math.sin(a) * side).toFixed(2)} ${(Math.sin(a) * d + Math.cos(a) * side).toFixed(2)}`
    return `M${at(0, -waist / 2)}L${at(r - w / 2, -w / 2)}A${w / 2} ${w / 2} 0 0 1 ${at(r - w / 2, w / 2)}L${at(0, waist / 2)}Z`
  }).join('')
}
/** n 個角的星星 */
const star = (n: number, outer: number, inner: number) =>
  `M${Array.from({ length: n * 2 }, (_, i) => {
    const a = (i / n) * Math.PI - Math.PI / 2
    const r = i % 2 ? inner : outer
    return `${(Math.cos(a) * r).toFixed(2)} ${(Math.sin(a) * r).toFixed(2)}`
  }).join('L')}Z`

const DOT = 'M-1.4 0A1.4 1.4 0 0 1 1.4 0A1.4 1.4 0 0 1-1.4 0Z'
const SPARK = petals(6, 6.2, 2.3)
/** · ✢ * ✶ ✻ ✽，轉過去再轉回來 */
const FRAMES = [DOT, petals(4, 5.8, 2.6), petals(6, 5, 1.3, 1.3), star(6, 6, 2.5), SPARK, petals(6, 6.6, 3.4)]
const LOOP = [...FRAMES, ...FRAMES.toReversed()]

/** 忙的時候一直轉的那個星號 */
export const Spinner = () => (
  <svg className="cl-glyph cl-spin" viewBox="-8 -8 16 16" aria-hidden="true">
    <g>
      {LOOP.map((d, i) => (
        <path key={i} d={d} transform={`translate(${i * 16} 0)`} />
      ))}
    </g>
  </svg>
)
/** ✻：做完了 */
export const Spark = () => (
  <svg className="cl-glyph" viewBox="-8 -8 16 16" aria-hidden="true">
    <path d={SPARK} />
  </svg>
)

const SHAPES = {
  /** ❯ */
  prompt: 'M4.3 3.4 6 2.2 11.6 8 6 13.8 4.3 12.6 8.8 8Z',
  /** ● */
  bullet: 'M3.4 8a4.6 4.6 0 1 1 9.2 0a4.6 4.6 0 1 1-9.2 0Z',
  /** ⏵⏵ */
  auto: 'M0 3.5 8 8 0 12.5ZM8 3.5 16 8 8 12.5Z',
  /** ⏸ */
  plan: 'M3 3h3.2v10H3ZM9.8 3H13v10H9.8Z',
  /** ◼ */
  doing: 'M3 3h10v10H3Z',
  /** ◻ */
  todo: 'M3 3h10v10H3ZM4.3 4.3v7.4h7.4V4.3Z',
  /** ✔ */
  done: 'M2.2 8.6 4 6.8 6.7 9.6 12.6 2.6 14.2 4 6.9 13.2Z',
} as const
export const Glyph = ({ name }: { name: keyof typeof SHAPES }) => (
  <svg className="cl-glyph" viewBox="0 0 16 16" aria-hidden="true">
    <path d={SHAPES[name]} fillRule="evenodd" />
  </svg>
)

/** ⎿：從上一行接下來的轉角 */
export const Corner = () => (
  <svg className="cl-corner" viewBox="0 0 10 19" aria-hidden="true">
    <path d="M4.5 0V10.5H10" fill="none" stroke="currentColor" strokeWidth="1.1" />
  </svg>
)

/** 開頭的吉祥物。原本是用半格的方塊字拼的，一格寬、兩格高 */
export const Mascot = () => (
  <svg className="cl-mascot" viewBox="0 0 18 6" preserveAspectRatio="none" aria-hidden="true">
    <path d="M3 0H15V2H17V3H15V4H14V5H13V4H12V5H11V4H7V5H6V4H5V5H4V4H3V3H1V2H3ZM5 1V2H6V1ZM12 1V2H13V1Z" fillRule="evenodd" shapeRendering="crispEdges" />
  </svg>
)

/** 分頁標題前面的記號：忙的時候兩個點輪流亮，閒的時候是星號 */
export const TitleMark = ({ busy }: { busy: boolean }) => (
  <svg className={`cl-title-mark${busy ? ' busy' : ''}`} viewBox="0 0 16 16" aria-hidden="true">
    {busy ? (
      <>
        <circle cx="5.5" cy="6" r="1.7" />
        <circle cx="10.5" cy="6" r="1.7" />
      </>
    ) : (
      <path d={petals(8, 6.2, 1.2, 1)} transform="translate(8 8)" />
    )}
  </svg>
)
