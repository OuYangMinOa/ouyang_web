import { useId } from 'react'
import type { Brand } from './brands'
import { ICONS, LOGO } from './icons'

const BOX = { gpt: '0 0 24 24', claude: '0 0 256 256', gemini: '0 -960 960 960' }

/** 圖示集裡沒有一樣的，自己畫：Claude 的側邊欄、專案、作品，畫在 20 × 20 裡 */
const DRAWN: Record<string, string> = {
  side: 'M5.4 4.2h9.2a1.3 1.3 0 0 1 1.3 1.3v9a1.3 1.3 0 0 1-1.3 1.3H5.4a1.3 1.3 0 0 1-1.3-1.3v-9a1.3 1.3 0 0 1 1.3-1.3zM8.2 4.2v11.6',
  projects: 'M5.6 2.4h8.8M4.1 5.6h11.8M4 8.5h12a1.2 1.2 0 0 1 1.2 1.4l-1.2 6.8a1.4 1.4 0 0 1-1.4 1.1H5.4A1.4 1.4 0 0 1 4 16.7L2.8 9.9A1.2 1.2 0 0 1 4 8.5z',
  shapes: 'M9 13.2a3.4 3.4 0 1 1-6.8 0a3.4 3.4 0 1 1 6.8 0zM5.7 9.6A4.9 4.9 0 0 1 14.8 6zM12.4 9.2h4.4a1 1 0 0 1 1 1v5.9a1 1 0 0 1-1 1h-4.4a1 1 0 0 1-1-1v-5.9a1 1 0 0 1 1-1z',
}

/** 那一家的圖示；沒有這個名字就什麼都不畫。ChatGPT 的是線條，另外兩家是填滿的外框 */
export function Icon({ brand, name }: { brand: Brand; name: string }) {
  if (brand === 'claude' && DRAWN[name])
    return (
      <svg className="icon line drawn" viewBox="0 0 20 20" aria-hidden="true">
        <path d={DRAWN[name]} />
      </svg>
    )
  const d = (ICONS[brand] as Record<string, string>)[name]
  return d ? (
    <svg className={brand === 'gpt' ? 'icon line' : 'icon'} viewBox={BOX[brand]} aria-hidden="true">
      <path d={d} />
    </svg>
  ) : null
}

/** plain：Gemini 回覆旁邊那顆是藍色的，不是四色 */
export function Logo({ brand, className = '', plain = false }: { brand: Brand; className?: string; plain?: boolean }) {
  // 同一頁有好幾顆星星，漸層的 id 不能重複
  const id = useId().replace(/[^\w-]/g, '')
  if (brand !== 'gemini')
    return (
      <svg className={`logo ${className}`} viewBox="0 0 24 24" aria-hidden="true">
        <path d={LOGO[brand]} fill="currentColor" />
      </svg>
    )
  if (plain)
    return (
      <svg className={`logo ${className}`} viewBox="0 0 24 24" aria-hidden="true">
        <linearGradient id={`${id}b`} x1=".25" x2=".75" y1=".8" y2=".1">
          <stop className="star-deep" />
          <stop className="star-sky" offset="1" />
        </linearGradient>
        <path d={LOGO.gemini} fill={`url(#${id}b)`} />
      </svg>
    )
  return (
    <svg className={`logo ${className}`} viewBox="0 0 24 24" aria-hidden="true">
      <defs>
        <linearGradient gradientUnits="userSpaceOnUse" id={`${id}g`} x1="7" x2="11" y1="15.5" y2="12">
          <stop className="star-green" />
          <stop className="star-green" offset="1" stopOpacity="0" />
        </linearGradient>
        <linearGradient gradientUnits="userSpaceOnUse" id={`${id}r`} x1="8" x2="11.5" y1="5.5" y2="11">
          <stop className="star-red" />
          <stop className="star-red" offset="1" stopOpacity="0" />
        </linearGradient>
        <linearGradient gradientUnits="userSpaceOnUse" id={`${id}y`} x1="3.5" x2="17.5" y1="13.5" y2="12">
          <stop className="star-yellow" />
          <stop className="star-yellow" offset=".46" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={LOGO.gemini} className="star-blue" />
      {['g', 'r', 'y'].map((c) => (
        <path key={c} d={LOGO.gemini} fill={`url(#${id}${c})`} />
      ))}
    </svg>
  )
}

// 三家的「語音」也是自己畫的
const BARS = {
  gpt: 'M4.5 10.6v2.8M9.5 6.5v11M14.5 8.8v6.4M19.5 10.4v3.2',
  claude: 'M3 10v4M6.6 6.5v11M10.2 8.5v7M13.8 5v14M17.4 8v8M21 10v4',
  gemini: 'M7 7.5v9M12 4.5v15M17 10v4',
}
export const Voice = ({ brand }: { brand: Brand }) => (
  <svg className={`icon line voice ${brand}`} viewBox="0 0 24 24" aria-hidden="true">
    <path d={BARS[brand]} />
  </svg>
)

/** Gemini App 的新對話是圓的，臨時對話是虛線的圓 */
export const RoundPen = ({ dotted = false }: { dotted?: boolean }) => (
  <svg className="icon line" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M13 4a8.2 8.2 0 1 0 7 7" strokeDasharray={dotted ? '.42% 13.75%' : undefined} strokeWidth={dotted ? '8.33%' : undefined} />
    <path d="M19.9 4.1a1.7 1.7 0 0 1 0 2.4l-6.5 6.5-3.2.8.8-3.2 6.5-6.5a1.7 1.7 0 0 1 2.4 0z" />
  </svg>
)

/** 手機 App 左上角的兩條線 */
export const TwoLines = () => (
  <svg className="icon line" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M3.5 8.5h17M3.5 15.5h17" />
  </svg>
)

/** 手機最上面的訊號、Wi-Fi 和電池 */
export const PhoneSigns = () => (
  <svg className="signs" viewBox="0 0 78 14" aria-hidden="true">
    <path d="M1 9h2a1 1 0 0 1 1 1v2a1 1 0 0 1-1 1H1a1 1 0 0 1-1-1v-2a1 1 0 0 1 1-1zM6 6.5h2a1 1 0 0 1 1 1V12a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V7.5a1 1 0 0 1 1-1zM11 3.8h2a1 1 0 0 1 1 1V12a1 1 0 0 1-1 1h-2a1 1 0 0 1-1-1V4.8a1 1 0 0 1 1-1zM16 1h2a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1h-2a1 1 0 0 1-1-1V2a1 1 0 0 1 1-1z" />
    <path d="M34 3.3c2.4 0 4.7.9 6.4 2.6.1.1.3.1.5 0l1.2-1.3c.1-.1.1-.4 0-.5-4.5-4.3-11.7-4.3-16.2 0-.1.1-.1.4 0 .5l1.2 1.3c.2.1.4.1.5 0C29.3 4.2 31.6 3.3 34 3.3zm0 4.2c1.3 0 2.6.5 3.5 1.4.2.1.4.1.5 0l1.3-1.3c.1-.1.1-.4 0-.5a7.7 7.7 0 0 0-10.6 0c-.1.1-.1.4 0 .5L30 8.9c.1.1.3.1.5 0 1-.9 2.2-1.4 3.5-1.4zm2.4 3c.2-.1.2-.3 0-.5a3.7 3.7 0 0 0-4.8 0c-.2.2-.2.4 0 .5l2.1 2.2c.2.2.4.2.6 0z" />
    <path fillRule="evenodd" d="M53 .8h17A3.8 3.8 0 0 1 73.8 4.6v4.8a3.8 3.8 0 0 1-3.8 3.8H53a3.8 3.8 0 0 1-3.8-3.8V4.6A3.8 3.8 0 0 1 53 .8zm0 1A2.8 2.8 0 0 0 50.2 4.6v4.8A2.8 2.8 0 0 0 53 12.2h17a2.8 2.8 0 0 0 2.8-2.8V4.6A2.8 2.8 0 0 0 70 1.8z" opacity=".4" />
    <path d="M75 5v4c.9-.3 1.5-1.1 1.5-2S75.9 5.3 75 5z" opacity=".45" />
    <path d="M53.2 2.8h13.6a2 2 0 0 1 2 2v4.4a2 2 0 0 1-2 2H53.2a2 2 0 0 1-2-2V4.8a2 2 0 0 1 2-2z" />
  </svg>
)
