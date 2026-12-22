// 小工具共用的介面元件。分段按鈕、滑桿、色塊、上傳區在 image-kit/，這裡是其他的
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { copyToClipboard } from '../../clipboard'
import { canvasToBlob, downloadBlob } from '../image-kit/files'
import './kit.css'

/** 工具最上面切換模式的一排按鈕 */
export function Tabs<T extends string>({
  label,
  value,
  options,
  onChange,
  disabled,
}: {
  label: string
  value: T
  options: readonly { value: T; label: string; icon?: string }[]
  onChange: (v: T) => void
  disabled?: boolean
}) {
  return (
    <div className="kit-tabs" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={o.value === value}
          className={o.value === value ? 'active' : ''}
          disabled={disabled && o.value !== value}
          onClick={() => onChange(o.value)}
        >
          {o.icon && <span aria-hidden="true">{o.icon} </span>}
          {o.label}
        </button>
      ))}
    </div>
  )
}

/** 一排可以點的小選項（範例、快速選擇），會換行 */
export function Chips<T extends string>({
  label,
  options,
  value,
  onPick,
}: {
  label: string
  options: readonly { value: T; label: ReactNode; title?: string }[]
  /** 目前選到的；不給就只是一排按鈕 */
  value?: T
  onPick: (v: T) => void
}) {
  return (
    <div className="kit-chips" role="group" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          className={o.value === value ? 'kit-chip active' : 'kit-chip'}
          aria-pressed={value === undefined ? undefined : o.value === value}
          title={o.title}
          onClick={() => onPick(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

export function Check({
  checked,
  onChange,
  children,
  hint,
  disabled,
}: {
  checked: boolean
  onChange: (v: boolean) => void
  children: ReactNode
  hint?: ReactNode
  disabled?: boolean
}) {
  return (
    <label className="kit-check">
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span>
        {children}
        {hint && <span className="muted">{hint}</span>}
      </span>
    </label>
  )
}

/** 一格一格的數字 */
export function Stats({ items }: { items: { label: string; value: ReactNode; hint?: ReactNode }[] }) {
  return (
    <ul className="kit-stats">
      {items.map((s) => (
        <li key={s.label}>
          <span className="kit-stat-label">{s.label}</span>
          <strong>{s.value}</strong>
          {s.hint && <span className="muted">{s.hint}</span>}
        </li>
      ))}
    </ul>
  )
}

/** 按了之後字會變成「已複製 ✓」一下子 */
export function CopyButton({
  text,
  label = '複製',
  className = 'secondary',
  disabled,
}: {
  text: string | (() => string)
  label?: string
  className?: string
  disabled?: boolean
}) {
  const [done, setDone] = useFlash()
  return (
    <button
      type="button"
      className={className}
      disabled={disabled}
      onClick={() => void copyToClipboard(typeof text === 'string' ? text : text()).then(() => setDone('已複製 ✓'))}
    >
      {done ?? label}
    </button>
  )
}

/** 顯示一下子就消失的字 */
function useFlash(ms = 1500) {
  const [text, setText] = useState<string | null>(null)
  useEffect(() => {
    if (text === null) return
    const t = setTimeout(() => setText(null), ms)
    return () => clearTimeout(t)
  }, [text, ms])
  return [text, setText] as const
}

const canShareFiles = () => {
  try {
    return !!navigator.canShare?.({ files: [new File([''], 'a.png', { type: 'image/png' })] })
  } catch {
    return false
  }
}
const canCopyImage = () => typeof ClipboardItem !== 'undefined' && !!navigator.clipboard?.write

/** 成品圖的「下載、複製、分享」；render 在按下去時才把畫布畫出來 */
export function ImageButtons({
  render,
  name,
  disabled,
  copy = true,
  children,
}: {
  render: () => HTMLCanvasElement | Blob | Promise<HTMLCanvasElement | Blob>
  /** 檔名，不含副檔名 */
  name: string
  disabled?: boolean
  /** GIF 不能放進剪貼簿，要關掉複製 */
  copy?: boolean
  /** 其他按鈕 */
  children?: ReactNode
}) {
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useFlash(2500)

  async function run(action: (blob: Blob) => Promise<string | void>) {
    setBusy(true)
    try {
      const out = await render()
      const text = await action(out instanceof Blob ? out : await canvasToBlob(out, 'image/png'))
      if (text) setMessage(text)
    } catch (e) {
      // 使用者自己取消分享不算錯
      if (!(e instanceof DOMException && e.name === 'AbortError')) setMessage(e instanceof Error ? e.message : '輸出失敗')
    } finally {
      setBusy(false)
    }
  }

  const file = (blob: Blob) => `${name}.${blob.type === 'image/gif' ? 'gif' : 'png'}`

  return (
    <div className="kit-actions">
      <button type="button" disabled={disabled || busy} onClick={() => void run(async (blob) => downloadBlob(blob, file(blob)))}>
        下載圖片
      </button>
      {copy && canCopyImage() && (
        <button
          type="button"
          className="secondary"
          disabled={disabled || busy}
          onClick={() =>
            void run(async (blob) => {
              await navigator.clipboard.write([new ClipboardItem({ [blob.type]: blob })])
              return '已複製，可以直接貼上'
            })
          }
        >
          複製圖片
        </button>
      )}
      {canShareFiles() && (
        <button
          type="button"
          className="secondary"
          disabled={disabled || busy}
          onClick={() => void run((blob) => navigator.share({ files: [new File([blob], file(blob), { type: blob.type })] }))}
        >
          分享
        </button>
      )}
      {children}
      {message && (
        <span className="kit-message" role="status">
          {message}
        </span>
      )}
    </div>
  )
}

/**
 * 蓋住整個畫面（可以的話順便進全螢幕）。放在 body 底下，不受內容區的版面限制；
 * iPhone 的 Safari 不支援網頁全螢幕，就只是蓋滿網頁。按 Esc 或自己放的按鈕離開，螢幕在這段時間不會自動變暗。
 */
export function Fullscreen({
  label,
  className = '',
  onClose,
  children,
  native = true,
}: {
  label: string
  className?: string
  onClose: () => void
  children: ReactNode
  /** false：只蓋滿網頁，不進瀏覽器的全螢幕 */
  native?: boolean
}) {
  const ref = useRef<HTMLDivElement>(null)
  const close = useRef(onClose)
  useEffect(() => {
    close.current = onClose
  })

  useEffect(() => {
    const root = document.documentElement
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const before = document.activeElement as HTMLElement | null
    ref.current?.focus()

    let entered = false
    let gone = false
    // 等一下再要求：使用者的一次點擊只能換一次全螢幕，開發模式會把 effect 跑兩遍，第一遍不能先用掉
    const enter = setTimeout(() => {
      if (native && root.requestFullscreen)
        root.requestFullscreen({ navigationUI: 'hide' }).then(
          () => {
            entered = true
            if (gone) void document.exitFullscreen().catch(() => {})
          },
          () => {},
        )
    })
    // 全螢幕時按 Esc，瀏覽器只會離開全螢幕，不會送出按鍵
    const onChange = () => {
      if (entered && !document.fullscreenElement) close.current()
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close.current()
    }
    document.addEventListener('fullscreenchange', onChange)
    window.addEventListener('keydown', onKey)

    let lock: WakeLockSentinel | null = null
    navigator.wakeLock?.request('screen').then(
      (l) => {
        if (gone) void l.release()
        else lock = l
      },
      () => {},
    )
    return () => {
      gone = true
      clearTimeout(enter)
      document.body.style.overflow = overflow
      document.removeEventListener('fullscreenchange', onChange)
      window.removeEventListener('keydown', onKey)
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => {})
      void lock?.release().catch(() => {})
      before?.focus?.({ preventScroll: true })
    }
  }, [native])

  return createPortal(
    <div ref={ref} className={`kit-full ${className}`} role="dialog" aria-modal="true" aria-label={label} tabIndex={-1}>
      {children}
    </div>,
    document.body,
  )
}
