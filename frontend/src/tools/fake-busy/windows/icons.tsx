// 假 Windows 用到的圖示。對話框上的幾個是照真品一點一點描的，其他是自己畫的
import type { ReactNode } from 'react'
import { useAppearance } from '../../../theme'

type Size = { size?: number }

const Svg = ({ box, size = box, children }: Size & { box: number; children: ReactNode }) => (
  <svg viewBox={`0 0 ${box} ${box}`} width={size} height={size} aria-hidden="true">
    {children}
  </svg>
)

/** 標題列左邊的小時鐘 */
export const ClockIcon = () => (
  <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
    <defs>
      <linearGradient id="win-clock" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="var(--win-sheet-paper)" />
        <stop offset="1" stopColor="var(--win-bin)" />
      </linearGradient>
    </defs>
    <circle cx="8" cy="8" r="7.4" fill="url(#win-clock)" stroke="var(--win-sheet-edge)" strokeWidth="1.1" />
    <path d="M8 4v4.4h3" fill="none" stroke="var(--win-sheet-edge)" strokeWidth="1.7" />
  </svg>
)

const line = { fill: 'none', stroke: 'currentColor', strokeWidth: 1 }

export const MinimizeIcon = () => (
  <Svg box={10}>
    <path d="M0 5.5h10" {...line} />
  </Svg>
)
export const MaximizeIcon = () => (
  <Svg box={10}>
    <rect x="0.5" y="0.5" width="9" height="9" rx="1.2" {...line} />
  </Svg>
)
export const CloseIcon = () => (
  <Svg box={10}>
    <path d="m0.3 0.3 9.4 9.4M9.7 0.3 0.3 9.7" {...line} />
  </Svg>
)

/** 暫停、繼續、取消：真品的淺色和深色不只反白，粗細大小也不一樣，兩種都照描。座標是按鈕自己的 19×18 格，不置中才不會糊掉 */
const GLYPHS = {
  pause: { light: 'M6 5h2v8H6zM11 5h2v8h-2z', dark: 'M5 4.5h3.5v9H5zM10.5 4.5H14v9h-3.5z' },
  play: { light: 'M6 5h1.7l7 4-7 4H6z', dark: 'M5.3 4.3h1.3L14.2 9l-7.6 4.7H5.3z' },
  cancel: { light: 'm5.6 5.6 6.8 6.8M12.4 5.6l-6.8 6.8', dark: 'm5.4 5.2 8.2 7.6M13.6 5.2l-8.2 7.6' },
}
export function Glyph({ name }: { name: keyof typeof GLYPHS }) {
  const { dark } = useAppearance()
  const d = GLYPHS[name][dark ? 'dark' : 'light']
  return (
    <svg viewBox="0 0 19 18" width="19" height="18" aria-hidden="true">
      {name === 'cancel' ? <path d={d} fill="none" stroke="currentColor" strokeWidth={dark ? 1.3 : 2} /> : <path d={d} fill="currentColor" />}
    </svg>
  )
}

export const ChevronIcon = ({ up }: { up?: boolean }) => (
  <svg viewBox="0 0 12 8" width="12" height="8" className="win-chevron" aria-hidden="true">
    <path d={up ? 'M1.6 6.2 6 1.8l4.4 4.4' : 'M1.6 1.8 6 6.2l4.4-4.4'} fill="none" stroke="currentColor" strokeWidth="1.3" />
  </svg>
)

/** 同名檔案的三個選項：取代、略過、讓我決定 */
export const ReplaceIcon = () => (
  <Svg box={16}>
    <path d="m1.6 8.2 3.6 3.6L14.2 2.6" fill="none" stroke="var(--win-green)" strokeWidth="2" />
  </Svg>
)
export const SkipIcon = () => (
  <Svg box={16}>
    <path d="M2 2v5h5.4" fill="none" stroke="var(--win-blue)" strokeWidth="1.7" />
    <path d="M2.4 6.6 5.9 2.9a4.3 4.3 0 0 1 6.6 5.4L4.6 15.4" fill="none" stroke="var(--win-blue)" strokeWidth="1.8" />
  </Svg>
)
export const DecideIcon = () => (
  <Svg box={16}>
    <path d="M0.5 0.5h5v7h-5z" fill="var(--win-green)" />
    <path d="M11.5 9.5h5v7h-5z" fill="var(--win-blue)" />
    <path d="M3 7.5v5q0 1.5 1.5 1.5h3M6.6 11.6 9.2 14l-2.6 2.2" fill="none" stroke="var(--win-green)" strokeWidth="1.2" />
    <path d="M14 9.5v-5Q14 3 12.5 3H8.6M10.4 0.8 8 3l2.4 2.4" fill="none" stroke="var(--win-blue)" strokeWidth="1.2" />
  </Svg>
)

export const FolderIcon = ({ size = 16 }: Size) => (
  <Svg box={32} size={size}>
    <path d="M2 8.4A2.4 2.4 0 0 1 4.4 6h7.2c.7 0 1.3.3 1.8.8L15.6 9H27.6A2.4 2.4 0 0 1 30 11.4V14H2z" fill="var(--win-folder-back)" />
    <rect x="2" y="11" width="28" height="16" rx="2.4" fill="var(--win-folder)" />
    <path d="M2 24.6A2.4 2.4 0 0 0 4.4 27h23.2a2.4 2.4 0 0 0 2.4-2.4v-.8H2z" fill="var(--win-folder-back)" opacity="0.55" />
  </Svg>
)

/** 檔案總管左邊的位置，一樣是 32 格 */
const PLACES: Record<string, ReactNode> = {
  常用: (
    <>
      <path d="M4 15 16 4l12 11v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z" fill="var(--win-start-1)" />
      <path d="M13 29v-8h6v8z" fill="var(--win-on-paper)" />
    </>
  ),
  圖庫: (
    <>
      <rect x="3" y="7" width="22" height="18" rx="2.4" fill="var(--win-photo)" opacity="0.6" />
      <rect x="7" y="4" width="22" height="18" rx="2.4" fill="var(--win-photo)" />
      <path d="m7 19 7-7 5 5 3-3 7 6a2.4 2.4 0 0 1-2.4 2H9.4A2.4 2.4 0 0 1 7 19.6z" fill="var(--win-on-paper)" />
    </>
  ),
  桌面: <rect x="3" y="6" width="26" height="19" rx="2.4" fill="var(--win-start-1)" stroke="var(--win-start-2)" strokeWidth="2" />,
  下載: <path d="M16 4v15M9 13l7 7 7-7M6 27h20" fill="none" stroke="var(--win-green)" strokeWidth="3.4" />,
  文件: (
    <>
      <rect x="6" y="3" width="20" height="26" rx="2.4" fill="var(--win-start-2)" />
      <path d="M10.5 10h11M10.5 16h11M10.5 22h7" stroke="var(--win-on-paper)" strokeWidth="2" />
    </>
  ),
  圖片: (
    <>
      <rect x="3" y="5" width="26" height="22" rx="2.4" fill="var(--win-photo)" />
      <path d="m3 23 8-8 6 6 4-4 8 7v.6a2.4 2.4 0 0 1-2.4 2.4H5.4A2.4 2.4 0 0 1 3 24.6z" fill="var(--win-doc)" />
      <circle cx="22" cy="11" r="2.4" fill="var(--win-folder)" />
    </>
  ),
  本機: (
    <>
      <rect x="2" y="5" width="28" height="18" rx="2" fill="var(--win-sheet-edge)" />
      <rect x="4" y="7" width="24" height="14" fill="var(--win-start-1)" />
      <path d="M10 28h12M16 23v5" stroke="var(--win-sheet-edge)" strokeWidth="2.6" />
    </>
  ),
  '隨身碟 (E:)': (
    <>
      <rect x="3" y="11" width="26" height="11" rx="2.4" fill="var(--win-sheet-edge)" />
      <circle cx="24" cy="16.5" r="1.7" fill="var(--win-green)" />
    </>
  ),
  網路: (
    <>
      <circle cx="16" cy="16" r="12.5" fill="var(--win-start-2)" />
      <path d="M16 3.5c-8 7-8 18 0 25M16 3.5c8 7 8 18 0 25M4 12h24M4 20h24" fill="none" stroke="var(--win-on-paper)" strokeWidth="1.6" />
    </>
  ),
}
export const PlaceIcon = ({ name }: { name: string }) => (PLACES[name] ? <Svg box={32} size={16}>{PLACES[name]}</Svg> : <FolderIcon />)

const FILE_COLOR: Record<string, string> = {
  docx: 'var(--win-doc)',
  xlsx: 'var(--win-sheet)',
  pptx: 'var(--win-slide)',
  pdf: 'var(--win-pdf)',
  psd: 'var(--win-art)',
  jpg: 'var(--win-photo)',
  mp4: 'var(--win-art)',
}
const FILE_LETTER: Record<string, string> = { docx: 'W', xlsx: 'X', pptx: 'P', pdf: 'A', psd: 'Ps' }

export function FileIcon({ ext, size = 16 }: Size & { ext: string }) {
  if (ext === 'zip')
    return (
      <Svg box={32} size={size}>
        <path d="M2 8.4A2.4 2.4 0 0 1 4.4 6h7.2c.7 0 1.3.3 1.8.8L15.6 9H27.6A2.4 2.4 0 0 1 30 11.4V14H2z" fill="var(--win-folder-back)" />
        <rect x="2" y="11" width="28" height="16" rx="2.4" fill="var(--win-folder)" />
        <path d="M20 9v18" stroke="var(--win-doc)" strokeWidth="3.6" />
        <path d="M20 10v15" stroke="var(--win-sheet-paper)" strokeWidth="2" strokeDasharray="2 2" />
      </Svg>
    )
  const color = FILE_COLOR[ext]
  return (
    <Svg box={32} size={size}>
      <path d="M7 2h13l7 7v19.6a1.4 1.4 0 0 1-1.4 1.4H7a1.4 1.4 0 0 1-1.4-1.4V3.4A1.4 1.4 0 0 1 7 2z" fill="var(--win-sheet-paper)" stroke="var(--win-sheet-edge)" />
      <path d="M20 2v5.6A1.4 1.4 0 0 0 21.4 9H27z" fill="var(--win-sheet-edge)" />
      {ext === 'jpg' ? (
        <>
          <rect x="9" y="13" width="15" height="12" rx="1" fill={color} />
          <path d="m9 23 5-5 4 4 2.4-2.4L24 23v2H9z" fill="var(--win-sheet)" />
          <circle cx="20" cy="16.4" r="1.5" fill="var(--win-folder)" />
        </>
      ) : ext === 'mp4' ? (
        <>
          <rect x="8.5" y="13" width="16" height="12" rx="1.4" fill={color} />
          <path d="m14.4 16 5 3-5 3z" fill="var(--win-sheet-paper)" />
        </>
      ) : color ? (
        <>
          <rect x="1.5" y="12" width="17" height="13" rx="1.6" fill={color} />
          <text x="10" y="22.2" textAnchor="middle" fontSize={ext === 'psd' ? 9.4 : 11} fontWeight="700" fill="var(--win-sheet-paper)">
            {FILE_LETTER[ext]}
          </text>
        </>
      ) : (
        <path d="M10 14h12M10 18h12M10 22h8" stroke="var(--win-sheet-edge)" strokeWidth="1.6" />
      )}
    </Svg>
  )
}

export const TrashIcon = ({ size = 32 }: Size) => (
  <Svg box={32} size={size}>
    <path d="M6 7h20l-2.2 21a2 2 0 0 1-2 1.8H10.2a2 2 0 0 1-2-1.8z" fill="var(--win-bin)" stroke="var(--win-sheet-edge)" />
    <ellipse cx="16" cy="7" rx="10.4" ry="2.6" fill="var(--win-sheet-paper)" stroke="var(--win-sheet-edge)" />
    <path d="m10 6.4 3-3.6 4 1.2 4.4-1.6 1.6 4" fill="var(--win-sheet-paper)" stroke="var(--win-sheet-edge)" />
    <path d="m13 15 3-3 3 3M11.6 21.4l-.4-4M20.6 21l.4-3.6M14 23h4.6" fill="none" stroke="var(--win-blue)" strokeWidth="1.8" />
  </Svg>
)

/* ---- 工作列 ---- */

export const StartIcon = () => (
  <Svg box={24}>
    <path d="M2 2h9.4v9.4H2zM12.6 2H22v9.4h-9.4zM2 12.6h9.4V22H2zM12.6 12.6H22V22h-9.4z" fill="url(#win-start)" />
    <defs>
      <linearGradient id="win-start" x1="0" y1="0" x2="24" y2="24" gradientUnits="userSpaceOnUse">
        <stop offset="0" stopColor="var(--win-start-1)" />
        <stop offset="1" stopColor="var(--win-start-2)" />
      </linearGradient>
    </defs>
  </Svg>
)
export const SearchIcon = ({ size = 16 }: Size) => (
  <Svg box={16} size={size}>
    <circle cx="6.8" cy="6.8" r="4.6" fill="none" stroke="currentColor" strokeWidth="1.4" />
    <path d="m10.3 10.3 4 4" stroke="currentColor" strokeWidth="1.4" />
  </Svg>
)
export const TaskViewIcon = () => (
  <Svg box={24}>
    <rect x="8" y="4" width="13" height="11" rx="1.6" fill="var(--win-faint)" />
    <rect x="3" y="8" width="13" height="11" rx="1.6" fill="var(--win-surface)" stroke="var(--win-text)" strokeWidth="1.2" />
  </Svg>
)
export const ExplorerIcon = () => (
  <Svg box={24}>
    <path d="M2 6.2C2 5 3 4 4.2 4h4.6c.6 0 1.1.2 1.5.6L12 6.2h8c1.1 0 2 .9 2 2V10H2z" fill="var(--win-folder-back)" />
    <rect x="2" y="8" width="20" height="12.5" rx="1.8" fill="var(--win-folder)" />
    <path d="M6.5 20.5v-4.1c0-.8.6-1.4 1.4-1.4h8.2c.8 0 1.4.6 1.4 1.4v4.1z" fill="var(--win-start-2)" />
  </Svg>
)
export const GlobeIcon = () => (
  <Svg box={24}>
    <circle cx="12" cy="12" r="9.4" fill="var(--win-start-2)" />
    <path d="M12 2.6c-6 5-6 13.8 0 18.8M12 2.6c6 5 6 13.8 0 18.8M3.2 9h17.6M3.2 15h17.6" fill="none" stroke="var(--win-sheet-paper)" strokeWidth="1.2" />
  </Svg>
)
export const MailIcon = () => (
  <Svg box={24}>
    <rect x="2.4" y="5" width="19.2" height="14" rx="2" fill="var(--win-doc)" />
    <path d="m3.4 7 8.6 6.6L20.6 7" fill="none" stroke="var(--win-sheet-paper)" strokeWidth="1.5" />
    <circle cx="19.5" cy="5.5" r="4" fill="var(--win-pdf)" />
    <text x="19.5" y="7.5" textAnchor="middle" fontSize="5.6" fontWeight="700" fill="var(--win-sheet-paper)">
      99
    </text>
  </Svg>
)
export const TrayIcons = () => (
  <svg viewBox="0 0 64 16" width="64" height="16" fill="none" stroke="currentColor" strokeWidth="1.2" aria-hidden="true">
    <path d="M1.6 6.3a9.2 9.2 0 0 1 12.8 0M4 8.9a5.8 5.8 0 0 1 8 0M6.2 11.3a2.7 2.7 0 0 1 3.6 0" />
    <circle cx="8" cy="13.2" r="0.5" fill="currentColor" />
    <path d="M25 6.2h2l3-2.6v9.2l-3-2.6h-2zM32.2 6a3.4 3.4 0 0 1 0 4.3M34.2 4.2a6 6 0 0 1 0 7.9" />
    <rect x="45" y="4.7" width="14.5" height="7" rx="1.6" />
    <path d="M61 7v2.4" />
    <path d="M46.7 6.4h7v3.6h-7z" fill="currentColor" stroke="none" />
  </svg>
)
export const BellIcon = () => (
  <Svg box={16}>
    <path d="M8 1.8a4.3 4.3 0 0 1 4.3 4.3v3l1.2 2.2H2.5l1.2-2.2v-3A4.3 4.3 0 0 1 8 1.8zM6.5 13.3a1.6 1.6 0 0 0 3 0" fill="none" stroke="currentColor" strokeWidth="1.2" />
  </Svg>
)

/* ---- 檔案總管的工具列：一律 20 格、1.2 粗的線 ---- */

const COMMANDS = {
  back: 'M16 10H4M9 5l-5 5 5 5',
  forward: 'M4 10h12M11 5l5 5-5 5',
  up: 'M10 16V4M5 9l5-5 5 5',
  refresh: 'M15.5 8A6 6 0 1 0 16 11M16 4v4h-4',
  add: 'M10 3a7 7 0 1 0 .01 0M10 7v6M7 10h6',
  cut: 'M6 3l7 11M14 3 7 14M5.5 13.2a2 2 0 1 0 .01 0M14.5 13.2a2 2 0 1 0 .01 0',
  copy: 'M7 3h7a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zM6 6H5a1 1 0 0 0-1 1v9a1 1 0 0 0 1 1h7a1 1 0 0 0 1-1v-1',
  paste: 'M7 4H5a1 1 0 0 0-1 1v11a1 1 0 0 0 1 1h4M13 4h2a1 1 0 0 1 1 1v3M7 3h6v3H7zM11 9h5v8h-5z',
  rename: 'M9 5H4a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h5M14 5h2a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1h-2M11.5 3v14M10 3h3M10 17h3M6 12l1.5-4L9 12',
  share: 'M9 5H5a1 1 0 0 0-1 1v9a1 1 0 0 0 1 1h9a1 1 0 0 0 1-1v-2M12 4l4 3.5L12 11M16 7.5c-4 0-7 1.5-8 5',
  bin: 'M4 5h12M8 5V3.5h4V5M5.5 5l.8 11a1 1 0 0 0 1 1h5.4a1 1 0 0 0 1-1l.8-11M8.5 8v6M11.5 8v6',
  sort: 'M6 4v12M3.5 6.5 6 4l2.5 2.5M14 16V4M11.5 13.5 14 16l2.5-2.5',
  view: 'M3.5 5h13M3.5 10h13M3.5 15h13',
  more: 'M5 10h.01M10 10h.01M15 10h.01',
} as const
export type Command = keyof typeof COMMANDS

export const CommandIcon = ({ name }: { name: Command }) => (
  <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true">
    <path d={COMMANDS[name]} fill="none" stroke="currentColor" strokeWidth={name === 'more' ? 2 : 1.2} strokeLinecap="round" strokeLinejoin="round" />
  </svg>
)
