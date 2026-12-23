import { useEffect, useRef, type ReactNode } from 'react'
import { useAppearance } from '../../../theme'
import { cssColor, fitCanvas } from '../../kit/canvas'
import { bytesLeft, formatBytes, itemsLeft, TRACE, type CopyJob } from './copyJob'
import { ChevronIcon, ClockIcon, DecideIcon, Glyph, ReplaceIcon, SkipIcon } from './icons'
import { WindowFrame, type FrameProps } from './WindowFrame'

const CHOICES: { key: string; text: string; icon: ReactNode }[] = [
  { key: 'r', text: '取代目的地中的檔案(R)', icon: <ReplaceIcon /> },
  { key: 's', text: '略過這些檔案(S)', icon: <SkipIcon /> },
  { key: 'l', text: '讓我決定每個檔案的處理方式(L)', icon: <DecideIcon /> },
]

type Props = Omit<FrameProps, 'title' | 'icon' | 'children' | 'className' | 'onClose' | 'onMaximize' | 'maximized' | 'bar'> & {
  job: CopyJob
  paused: boolean
  /** 收合成只有進度條（較少詳細資料） */
  folded: boolean
  onPause: () => void
  onFold: () => void
  onCancel: () => void
  /** 同名的檔案選好怎麼處理了 */
  onAnswer: () => void
}

/** Windows 11 複製檔案的對話框。位置、尺寸、顏色都照真品量的（100% 縮放、繁體中文版），窄的螢幕才縮短 */
export default function CopyDialog({ job, paused, folded, onPause, onFold, onCancel, onAnswer, ...frame }: Props) {
  const percent = Math.floor(job.done * 100)
  const stopping = job.phase === 'stop'
  const headline = stopping ? '正在取消...' : job.phase === 'scan' ? '正在探索項目...' : `${paused ? '已暫停 - ' : ''}${percent}% 已完成`
  const clash = job.phase === 'clash'
  const scanning = job.phase === 'scan'
  const facts = [
    ['名稱', scanning ? '' : job.file.name],
    ['剩餘時間', job.eta],
    ['剩餘的項目', scanning ? '計算中...' : `${itemsLeft(job).toLocaleString('en-US')} (${formatBytes(bytesLeft(job))})`],
  ]

  return (
    <WindowFrame {...frame} className="win-copy" title={clash ? '取代或略過檔案' : headline} icon={<ClockIcon />} onClose={onCancel}>
      <div className={`win-copy-body ${clash ? 'clash' : folded ? 'folded' : ''}`}>
        <p className="win-copy-route">
          {job.phase === 'scan' ? '正在準備將 ' : '正在將 '}
          {job.files.toLocaleString('en-US')} 個項目從 <a>{job.from}</a> 複製到 <a>{job.to}</a>
        </p>
        {clash ? (
          <>
            <p className="win-copy-big">目的地有 {job.clashes.toLocaleString('en-US')} 個具有相同名稱的檔案</p>
            <Choices onAnswer={onAnswer} />
          </>
        ) : (
          <>
            <p className="win-copy-big">{headline}</p>
            <button type="button" className="win-copy-button pause" onClick={onPause} disabled={stopping} aria-label={paused ? '繼續作業' : '暫停作業'} title={paused ? '繼續作業' : '暫停作業'}>
              <Glyph name={paused ? 'play' : 'pause'} />
            </button>
            <button type="button" className="win-copy-button cancel" onClick={onCancel} disabled={stopping} aria-label="取消作業" title="取消作業">
              <Glyph name="cancel" />
            </button>
            {folded ? (
              <div className="win-copy-bar" data-paused={paused || undefined}>
                <span style={{ width: `${job.done * 100}%` }} />
              </div>
            ) : (
              <>
                <SpeedChart job={job} paused={paused} />
                <dl className="win-copy-facts">
                  {facts.map(([name, value]) => (
                    <div key={name}>
                      <dt>{name}:</dt>
                      <dd>{value}</dd>
                    </div>
                  ))}
                </dl>
              </>
            )}
          </>
        )}
        <button type="button" className="win-copy-more" onClick={onFold} disabled={clash}>
          <ChevronIcon up={!folded || clash} />
          {folded && !clash ? '更多詳細資料' : '較少詳細資料'}
        </button>
      </div>
    </WindowFrame>
  )
}

function Choices({ onAnswer }: { onAnswer: () => void }) {
  const box = useRef<HTMLUListElement>(null)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const buttons = [...(box.current?.querySelectorAll('button') ?? [])]
      const at = buttons.indexOf(document.activeElement as HTMLButtonElement)
      if (CHOICES.some((c) => c.key === e.key.toLowerCase())) onAnswer()
      else if (e.key === 'ArrowDown') buttons[(at + 1) % buttons.length]?.focus()
      else if (e.key === 'ArrowUp') buttons[(Math.max(0, at) + buttons.length - 1) % buttons.length]?.focus()
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onAnswer])
  return (
    <ul className="win-copy-choices" ref={box}>
      {CHOICES.map((c) => (
        <li key={c.key}>
          <button type="button" onClick={onAnswer}>
            {c.icon}
            {c.text}
          </button>
        </li>
      ))}
    </ul>
  )
}

/** 繪圖區的高度；最快的時候大約畫到三分之二高 */
const CHART = 76
const height = (speed: number, peak: number) => Math.round((speed / Math.max(peak, 1)) * CHART * 0.66)

/** 速度圖：橫軸是進度，不是時間。走過的地方整片塗淺色，速度多快就塗多高 */
function SpeedChart({ job, paused }: { job: CopyJob; paused: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const { dark } = useAppearance()

  useEffect(() => {
    const canvas = ref.current
    if (!canvas) return
    const w = canvas.clientWidth
    const h = canvas.clientHeight
    const c = fitCanvas(canvas, w, h, 3)
    const tone = paused ? '--win-hold' : '--win-speed'
    const [fill, done, doneGrid, grid] = [tone, `${tone}-done`, `${tone}-done-grid`, `${tone}-grid`].map((n) => cssColor(n))
    const edge = Math.round(job.done * w)
    const lines = (color: string, from: number, to: number) => {
      c.fillStyle = color
      for (let i = 1; i < 10; i++) {
        const x = Math.floor(((w + 1) / 10) * i - 0.5)
        if (x >= from && x < to) c.fillRect(x, 0, 1, h)
      }
      for (let i = 1; i < 5; i++) c.fillRect(from, Math.floor(((h + 1) / 5) * i), to - from, 1)
    }
    c.clearRect(0, 0, w, h)
    lines(grid, edge, w)
    c.fillStyle = done
    c.fillRect(0, 0, edge, h)
    lines(doneGrid, 0, edge)

    c.fillStyle = fill
    for (let x = 0; x < edge; x++) {
      const tall = height(job.trace[Math.min(TRACE - 1, Math.floor((x / w) * TRACE))], job.peak)
      c.fillRect(x, h - tall, 1, tall)
    }
  }, [job, paused, dark])

  const line = CHART - 1 - height(job.speed, job.peak)
  return (
    <div className="win-copy-chart">
      <canvas ref={ref} aria-hidden="true" />
      {!paused && job.phase !== 'scan' && (
        <>
          <hr style={{ top: line }} />
          {/* 線太高、上面放不下字的時候改放在線的下面 */}
          <span style={{ top: line > 18 ? line - 17 : line + 3 }}>速度: {formatBytes(job.speed)}/秒</span>
        </>
      )}
    </div>
  )
}
