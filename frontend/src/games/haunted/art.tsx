/** 五種鬼的小圖（自己畫的 SVG，顏色都用 index.css 的變數），順序和 types.ts 的 GHOSTS 一樣 */

import type { ReactNode } from 'react'

const INK = 'var(--uno-wild)'
const PALE = 'var(--uno-oval)'
const RED = 'var(--uno-red)'

/** 紅衣小女孩：長髮遮住臉，只露出一隻眼睛 */
const Girl = (
  <>
    <path d="M18 62 L24 36 H40 L46 62 Z" fill={RED} />
    <path d="M24 40 L14 52 M40 40 L50 52" stroke={RED} strokeWidth="6" strokeLinecap="round" />
    <circle cx="32" cy="23" r="13" fill={PALE} />
    <path d="M17 44 V22 C17 6 47 6 47 22 V44 L41 40 V22 C38 26 36 18 32 18 C27 18 25 28 24 40 Z" fill={INK} />
    <circle cx="35" cy="26" r="3" fill={INK} />
    <circle cx="36" cy="25" r="1" fill={PALE} />
    <path d="M30 33 Q33 31 36 33" stroke={RED} strokeWidth="1.6" fill="none" strokeLinecap="round" />
  </>
)

/** 殭屍：官帽、額頭上的符、兩手伸直 */
const Jiangshi = (
  <>
    <path d="M17 62 V42 Q32 34 47 42 V62 Z" fill="var(--lot-9)" />
    <path d="M20 46 H4 M44 46 H60" stroke="var(--lot-9)" strokeWidth="8" strokeLinecap="round" />
    <circle cx="5" cy="46" r="4" fill={PALE} />
    <circle cx="59" cy="46" r="4" fill={PALE} />
    <rect x="20" y="16" width="24" height="24" rx="9" fill="color-mix(in srgb, var(--lot-3) 35%, var(--uno-oval))" />
    <path d="M16 18 Q32 4 48 18 Z" fill={INK} />
    <circle cx="32" cy="8" r="3" fill={RED} />
    <rect x="28" y="13" width="8" height="20" rx="1" fill="var(--uno-yellow)" />
    <path d="M32 16 V30 M29.6 20 H34.4 M29.6 25 H34.4" stroke={RED} strokeWidth="1.4" />
    <circle cx="24.5" cy="28" r="2" fill={INK} />
    <circle cx="39.5" cy="28" r="2" fill={INK} />
    <path d="M28 36 L30 39 L32 36 L34 39 L36 36" stroke={INK} strokeWidth="1.5" fill="none" />
  </>
)

/** 虎姑婆：老花眼鏡、髮髻、藏不住的虎耳和尾巴 */
const Tiger = (
  <>
    <path d="M14 62 Q14 42 32 42 Q50 42 50 62 Z" fill="var(--lot-5)" />
    <path d="M49 56 Q62 54 58 40" stroke="var(--lot-1)" strokeWidth="5" fill="none" strokeLinecap="round" />
    <path d="M15 20 L14 6 L25 12 Z M49 20 L50 6 L39 12 Z" fill="var(--lot-1)" />
    <circle cx="32" cy="7" r="6" fill="var(--cell-alt)" />
    <circle cx="32" cy="26" r="17" fill="var(--lot-1)" />
    <path d="M18 17 Q32 6 46 17 Q32 12 18 17 Z" fill="var(--cell-alt)" />
    <path d="M16 30 H22 M17 35 H23 M48 30 H42 M47 35 H41 M32 12 V18" stroke={INK} strokeWidth="2.4" strokeLinecap="round" />
    <circle cx="25" cy="25" r="5" fill={PALE} stroke={INK} strokeWidth="1.6" />
    <circle cx="39" cy="25" r="5" fill={PALE} stroke={INK} strokeWidth="1.6" />
    <path d="M30 25 H34" stroke={INK} strokeWidth="1.6" />
    <circle cx="25" cy="25.5" r="1.8" fill={INK} />
    <circle cx="39" cy="25.5" r="1.8" fill={INK} />
    <path d="M25 35 Q32 41 39 35" stroke={INK} strokeWidth="2" fill="none" strokeLinecap="round" />
    <path d="M28 36.5 L29.5 40.5 L31 37.6 M33 37.6 L34.5 40.5 L36 36.5" fill={PALE} />
  </>
)

/** 水鬼：從水裡冒出來，頭髮濕答答 */
const Drowned = (
  <>
    <circle cx="32" cy="28" r="16" fill="color-mix(in srgb, var(--lot-6) 45%, var(--uno-oval))" />
    <path d="M15 40 V24 C15 6 49 6 49 24 V42 L44 34 L42 22 L36 17 L32 23 L27 16 L22 23 L20 36 Z" fill="var(--lot-6)" />
    <circle cx="26" cy="29" r="3.4" fill={PALE} />
    <circle cx="38" cy="29" r="3.4" fill={PALE} />
    <circle cx="26" cy="30" r="1.5" fill={INK} />
    <circle cx="38" cy="30" r="1.5" fill={INK} />
    <ellipse cx="32" cy="38" rx="3" ry="4" fill={INK} />
    <path d="M8 46 Q10 36 14 44 Q16 34 19 46 M45 46 Q48 34 50 44 Q54 36 56 46" stroke="color-mix(in srgb, var(--lot-6) 45%, var(--uno-oval))" strokeWidth="4" fill="none" strokeLinecap="round" />
    <path d="M2 50 Q10 44 18 50 T34 50 T50 50 T66 50 V64 H2 Z" fill="var(--lot-2)" />
    <path d="M6 56 Q12 52 18 56 M34 57 Q40 53 46 57" stroke={PALE} strokeWidth="1.6" fill="none" opacity="0.7" />
  </>
)

/** 魔神仔：戴紅帽的小個子，眼睛會發光 */
const Imp = (
  <>
    <ellipse cx="32" cy="54" rx="14" ry="10" fill="var(--lot-7)" />
    <path d="M20 50 L10 58 M44 50 L54 58" stroke="var(--lot-7)" strokeWidth="5" strokeLinecap="round" />
    <path d="M13 32 L4 24 L16 25 Z M51 32 L60 24 L48 25 Z" fill="var(--lot-3)" />
    <circle cx="32" cy="32" r="17" fill="var(--lot-3)" />
    <path d="M13 26 Q20 20 32 20 Q44 20 51 26 Q46 8 40 2 Q38 10 30 8 Q18 10 13 26 Z" fill={RED} />
    <circle cx="40" cy="3" r="3.4" fill="var(--uno-yellow)" />
    <circle cx="25" cy="33" r="5" fill="var(--uno-yellow)" />
    <circle cx="39" cy="33" r="5" fill="var(--uno-yellow)" />
    <ellipse cx="25" cy="33" rx="1.5" ry="4" fill={INK} />
    <ellipse cx="39" cy="33" rx="1.5" ry="4" fill={INK} />
    <path d="M23 42 Q32 49 41 42 Q32 45 23 42 Z" fill={INK} />
  </>
)

const ART: ReactNode[] = [Girl, Jiangshi, Tiger, Drowned, Imp]

export function Ghost({ kind }: { kind: number }) {
  return (
    <svg className="ha-ghost" viewBox="0 0 64 64" aria-hidden>
      {ART[kind]}
    </svg>
  )
}

/** 元寶 */
export function Ingot() {
  return (
    <svg className="ha-ingot" viewBox="0 0 48 30" aria-hidden>
      <path d="M2 10 Q8 15 12 11 Q24 2 36 11 Q40 15 46 10 Q44 28 24 28 Q4 28 2 10 Z" fill="var(--chip)" />
      <ellipse cx="24" cy="12" rx="12" ry="7" fill="color-mix(in srgb, var(--chip) 55%, var(--chip-edge))" />
      <path d="M9 21 Q24 27 39 21" stroke="var(--chip-edge)" strokeWidth="2" fill="none" opacity="0.6" strokeLinecap="round" />
    </svg>
  )
}
