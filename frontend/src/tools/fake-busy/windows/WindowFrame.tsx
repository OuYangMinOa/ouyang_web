import { useRef, useState, type PointerEvent, type ReactNode } from 'react'
import { CloseIcon, MaximizeIcon, MinimizeIcon } from './icons'

export type FrameProps = {
  title: string
  icon: ReactNode
  /** 現在用的是這個視窗（標題的字比較深） */
  active: boolean
  onActivate: () => void
  onMinimize: () => void
  onClose: () => void
  /** 沒給就是不能放大，按鈕是灰的 */
  onMaximize?: () => void
  maximized?: boolean
  /** 縮到工作列了 */
  hidden?: boolean
  className?: string
  /** 標題列要放別的東西（檔案總管的分頁） */
  bar?: ReactNode
  children: ReactNode
}

/** 一個 Windows 11 的視窗：標題列可以拖，右上角三個按鈕 */
export function WindowFrame({ title, icon, active, onActivate, onMinimize, onClose, onMaximize, maximized, hidden, className = '', bar, children }: FrameProps) {
  const [move, setMove] = useState({ x: 0, y: 0 })
  const ref = useRef<HTMLElement>(null)
  /** 抓住標題列的那一刻：手指的位置，和視窗還沒被拖過時在哪裡 */
  const grab = useRef<{ x: number; y: number; left: number; top: number; width: number } | null>(null)

  function start(e: PointerEvent<HTMLElement>) {
    if ((e.target as HTMLElement).closest('button') || !ref.current || maximized) return
    const box = ref.current.getBoundingClientRect()
    grab.current = { x: e.clientX - move.x, y: e.clientY - move.y, left: box.left - move.x, top: box.top - move.y, width: box.width }
    e.currentTarget.setPointerCapture(e.pointerId)
  }
  function drag(e: PointerEvent<HTMLElement>) {
    const g = grab.current
    if (!g) return
    const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v))
    // 標題列至少留一截在畫面裡，不然就抓不回來了
    setMove({
      x: clamp(e.clientX - g.x, 90 - g.left - g.width, window.innerWidth - 90 - g.left),
      y: clamp(e.clientY - g.y, -g.top, window.innerHeight - 90 - g.top),
    })
  }
  const drop = () => {
    grab.current = null
  }

  return (
    <section
      ref={ref}
      className={`win-frame ${className}`}
      data-active={active || undefined}
      data-hidden={hidden || undefined}
      data-maximized={maximized || undefined}
      inert={hidden}
      aria-label={title}
      style={maximized ? undefined : { translate: `${move.x}px ${move.y}px` }}
      onPointerDown={onActivate}
    >
      <header className="win-bar" onPointerDown={start} onPointerMove={drag} onPointerUp={drop} onPointerCancel={drop}>
        {bar ?? (
          <>
            {icon}
            <span className="win-title">{title}</span>
          </>
        )}
        <span className="win-controls">
          <button type="button" onClick={onMinimize} aria-label="最小化">
            <MinimizeIcon />
          </button>
          <button type="button" onClick={onMaximize} disabled={!onMaximize} aria-label="最大化">
            <MaximizeIcon />
          </button>
          <button type="button" className="close" onClick={onClose} aria-label="關閉">
            <CloseIcon />
          </button>
        </span>
      </header>
      {children}
    </section>
  )
}
