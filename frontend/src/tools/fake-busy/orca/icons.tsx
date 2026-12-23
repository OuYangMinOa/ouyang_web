import type { AgentKind } from './data'

/** 線條圖示，24 格 */
const PATHS = {
  layers: 'M12 3 3 8l9 5 9-5zM3 12.5l9 5 9-5M3 17l9 5 9-5',
  bell: 'M6 9a6 6 0 0 1 12 0c0 6 2.5 7.5 2.5 7.5h-17S6 15 6 9M10 20.5a2.2 2.2 0 0 0 4 0',
  list: 'M8 6h13M8 12h13M8 18h13M3.5 6h.01M3.5 12h.01M3.5 18h.01',
  calendar: 'M4 5.5h16v15H4zM4 10h16M8 3v4M16 3v4M12 13v2.5l2 1',
  blocks: 'M3 9h7v11h11v-7H3zM10 20v-7M14 3h7v7h-7z',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  search: 'M4 10.5a6.5 6.5 0 1 0 13 0a6.5 6.5 0 1 0-13 0M15.5 15.5 21 21',
  plus: 'M12 5v14M5 12h14',
  home: 'M4 11 12 4l8 7v9h-5v-6H9v6H4z',
  hash: 'M9 4 7 20M17 4l-2 16M4 9h16M4 15h16',
  panel: 'M3 5h18v14H3zM9 5v14',
  panelRight: 'M3 5h18v14H3zM15 5v14',
  left: 'M19 12H5M11 6l-6 6 6 6',
  right: 'M5 12h14M13 6l6 6-6 6',
  up: 'M12 20V5M6 11l6-6 6 6',
  branch: 'M3.5 5.5a2.5 2.5 0 1 0 5 0a2.5 2.5 0 1 0-5 0M15.5 5.5a2.5 2.5 0 1 0 5 0a2.5 2.5 0 1 0-5 0M6 8v13M18 8c0 6-12 3-12 8',
  compare: 'M3.5 18a2.5 2.5 0 1 0 5 0a2.5 2.5 0 1 0-5 0M15.5 6a2.5 2.5 0 1 0 5 0a2.5 2.5 0 1 0-5 0M6 15.5V6h6M10 3.5 12.5 6 10 8.5M18 8.5V18h-6M14 15.5 11.5 18l2.5 2.5',
  files: 'M8 3h8l4 4v10H8zM4 7v14h12',
  grid: 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z',
  checks: 'm3 6 2 2 3-4M3 17l2 2 3-4M12 6h9M12 12h9M12 18h9',
  open: 'M14 4h6v6M20 4l-9 9M18 13v7H4V6h7',
  down: 'm6 9 6 6 6-6',
  next: 'm9 6 6 6-6 6',
  columns: 'M3 5h18v14H3zM12 5v14',
  wrap: 'M3 6h18M3 12h14a3.5 3.5 0 0 1 0 7h-4M15.5 16.5 13 19l2.5 2.5M3 18h5',
  fold: 'M12 3v6M9 6.5 12 9l3-2.5M12 21v-6M9 17.5 12 15l3 2.5M4 12h16',
  under: 'M4 14v3h16v-3',
  copy: 'M8 8h12v12H8zM16 8V4H4v12h4',
  reply: 'M9 7 4 12l5 5M4 12h11a5 5 0 0 1 5 5v2',
  mic: 'M9 6a3 3 0 0 1 6 0v5a3 3 0 0 1-6 0zM5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21',
  shield: 'm12 3 8 3v6c0 5-4 8-8 9-4-1-8-4-8-9V6zM12 8.5v4M12 16h.01',
  refresh: 'M20 5v5h-5M4 19v-5h5M5 9.5a7.5 7.5 0 0 1 13.5-1.5l1.5 2M19 14.5a7.5 7.5 0 0 1-13.5 1.5l-1.5-2',
  terminal: 'M3 4h18v16H3zM7 9l3 3-3 3M13 15h4',
  code: 'M6 3h8l4 4v14H6zM10.5 11.5l-2 2.5 2 2.5M13.5 11.5l2 2.5-2 2.5',
  globe: 'M3 12a9 9 0 1 0 18 0a9 9 0 1 0-18 0M3 12h18M12 3c-6 5-6 13 0 18M12 3c6 5 6 13 0 18',
  folder: 'M3 6h6l2 2.5h10V19H3z',
  sliders: 'M4 7h10M18 7h2M4 17h2M10 17h10M14 4.5v5M18 4.5v5M6 14.5v5M10 14.5v5',
  close: 'M6 6l12 12M18 6 6 18',
  pencil: 'm4 20 1-5L16 4l4 4L9 19z',
  book: 'M4 5h6l2 2 2-2h6v14h-6l-2 1.5L10 19H4zM12 7v13',
  check: 'm7.5 12 3 3 6-6.5M3 12a9 9 0 1 0 18 0a9 9 0 1 0-18 0',
  moon: 'M19.5 14.5A8.5 8.5 0 1 1 9.5 4.5a7 7 0 0 0 10 10z',
} as const
export type IconName = keyof typeof PATHS

export const Icon = ({ name, size = 16 }: { name: IconName; size?: number }) => (
  <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth={name === 'more' || name === 'list' ? 2.4 : 1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={PATHS[name]} />
  </svg>
)

/** 每種代理的記號：Claude 是放射狀的星芒，另外兩個是小黃鴨和戴帽子的實習生 */
export const AgentIcon = ({ kind, size = 16 }: { kind: AgentKind; size?: number }) => (
  <svg viewBox="0 0 24 24" width={size} height={size} className={`or-agent-${kind}`} aria-hidden="true">
    {kind === 'claude' ? (
      <path d="M12 2v20M22 12H2M19 5 5 19M19 19 5 5M15.8 2.8 8.2 21.2M21.2 15.8 2.8 8.2" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    ) : kind === 'duck' ? (
      <>
        <path d="M13.5 3a5 5 0 0 1 4.9 4H22c0 2-1.5 3-3.8 3.1a6 6 0 0 1-1.2 2.4c3 0 4.5-1 4.5-1C21.5 18 17.5 21 12 21S2 18 2 13c2 1.5 5.5 1.5 7.5-1A5 5 0 0 1 13.5 3Z" fill="currentColor" />
        <circle cx="14.5" cy="7" r="1" className="or-dot" />
      </>
    ) : (
      <path d="M12 3 2 8l10 5 8-4v6h2V8zM6 12v4.5c3 3.3 9 3.3 12 0V12l-6 3z" fill="currentColor" />
    )}
  </svg>
)

export type Status = 'busy' | 'ask' | 'done'
export const StatusIcon = ({ status }: { status: Status }) => (
  <svg viewBox="0 0 16 16" width="14" height="14" className={`or-status ${status}`} role="img" aria-label={{ busy: '進行中', ask: '等你回答', done: '完成' }[status]}>
    {status === 'busy' ? (
      <path d="M8 2.5A5.5 5.5 0 1 1 2.5 8" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    ) : status === 'ask' ? (
      <circle cx="8" cy="8" r="4" fill="currentColor" />
    ) : (
      <path d="M2.5 8a5.5 5.5 0 1 0 11 0a5.5 5.5 0 1 0-11 0M5.6 8.2l1.7 1.7 3.2-3.6" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
    )}
  </svg>
)

/** 機器人的大頭貼：魚、貓頭鷹、飯糰、對話框、書 */
export function Avatar({ id }: { id: string }) {
  const eyes = (x: number, y: number, gap: number, r = 1.5) => (
    <g className="or-ink">
      <circle cx={x} cy={y} r={r} />
      <circle cx={x + gap} cy={y} r={r} />
    </g>
  )
  return (
    <svg viewBox="0 0 40 40" className={`or-avatar ${id}`} aria-hidden="true">
      <rect width="40" height="40" className="or-sky" />
      {id === 'fish' ? (
        <>
          <path d="M8 21c4-9 17-11 23-2l6-5v14l-6-5C25 32 12 30 8 21Z" className="or-body" />
          <path d="M19 12c2-4 6-4 8-2l-2 4M17 29c1 3 4 4 7 2l-1-3" className="or-shade" />
          <circle cx="14.5" cy="19.5" r="2.8" className="or-light" />
          <circle cx="14" cy="19.5" r="1.4" className="or-ink" />
        </>
      ) : id === 'owl' ? (
        <>
          <path d="M8 9l6 3h12l6-3v16a12 12 0 0 1-24 0Z" className="or-body" />
          <circle cx="14.5" cy="20" r="5.5" className="or-light" />
          <circle cx="25.5" cy="20" r="5.5" className="or-light" />
          {eyes(14.5, 20, 11, 2.2)}
          <path d="m18 24 2 4 2-4z" className="or-shade" />
        </>
      ) : id === 'riceball' ? (
        <>
          <path d="M20 7c4 0 14 16 14 21s-3 6-14 6S6 33 6 28 16 7 20 7Z" className="or-light" />
          <path d="M14 26h12v8H14z" className="or-ink" />
          <path d="M13 20.5h4M23 20.5h4" className="or-line" />
        </>
      ) : id === 'bubble' ? (
        <>
          <path d="M6 9h28v18H20l-7 7v-7H6Z" className="or-body" />
          {eyes(15, 17, 10)}
          <path d="M17 22h6" className="or-line" />
        </>
      ) : (
        <>
          <path d="M5 10c6-2 11-1 15 2 4-3 9-4 15-2v21c-6-2-11-1-15 2-4-3-9-4-15-2Z" className="or-body" />
          <path d="M20 12v21" className="or-line" />
          {eyes(13, 20, 14)}
        </>
      )}
    </svg>
  )
}
