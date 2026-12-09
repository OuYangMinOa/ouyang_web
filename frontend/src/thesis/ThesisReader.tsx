import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { useMenu } from '../components/useMenu'
import Icon from './icons'
import { createReader, FindState, type FindStatus, type Reader } from './pdfReader'
import {
  BLANK_PAGES,
  BODY_OFFSET,
  CONTENTS,
  flatten,
  FRONT_MATTER,
  loadLastPage,
  pageLabel,
  saveLastPage,
  sectionAt,
  THESIS,
  type TocEntry,
} from './thesis'
import TocTitle from './TocTitle'
import { useDocumentTitle } from './useDocumentTitle'
import './reader.css'

const CHAPTERS = flatten(CONTENTS)
const ALL_ENTRIES = [...flatten(FRONT_MATTER), ...CHAPTERS]

/** 夠寬時目錄固定在左邊（跟 reader.css 的 media query 一樣），窄的時候蓋在頁面上 */
const WIDE = '(min-width: 1280px)'
const NIGHT_KEY = 'thesis-night'
const TOC_KEY = 'thesis-toc-closed'

const NO_MATCHES: FindStatus = { state: null, current: 0, total: 0 }

const ZOOM_PRESETS = [
  { value: 'auto', label: '自動' },
  { value: 'page-width', label: '符合寬度' },
  { value: 'page-fit', label: '整頁' },
  { value: '0.5', label: '50%' },
  { value: '0.75', label: '75%' },
  { value: '1', label: '100%' },
  { value: '1.25', label: '125%' },
  { value: '1.5', label: '150%' },
  { value: '2', label: '200%' },
  { value: '3', label: '300%' },
]

function readFlag(key: string) {
  try {
    return localStorage.getItem(key) === '1'
  } catch {
    return false
  }
}

function saveFlag(key: string, on: boolean) {
  try {
    if (on) localStorage.setItem(key, '1')
    else localStorage.removeItem(key)
  } catch {
    // 存不了就只在這次有效
  }
}

/** 網址的 ?page= 優先，沒有就從上次讀到的地方開始 */
function startPage(search: string) {
  const page = Number(new URLSearchParams(search).get('page'))
  if (Number.isInteger(page) && page >= 1 && page <= THESIS.pages) return page
  return loadLastPage() ?? 1
}

/**
 * 頁碼輸入框裡打的是印在頁面上的頁碼：阿拉伯數字是內文（1～77），羅馬數字是前面的摘要、目錄。
 * 封面那幾頁（i～viii）沒印頁碼，同樣的羅馬數字先找摘要和目錄那一段。
 */
function resolvePage(text: string): number | null {
  const value = text.trim().toLowerCase()
  if (/^\d+$/.test(value)) {
    const last = THESIS.pages - BODY_OFFSET
    return Math.min(Math.max(Number(value), 1), last) + BODY_OFFSET
  }
  for (let page = 9; page <= BODY_OFFSET; page++) if (pageLabel(page) === value) return page
  for (let page = 1; page < 9; page++) if (pageLabel(page) === value) return page
  return null
}

/** 跳過空白頁的上一頁、下一頁 */
function stepPage(page: number, direction: 1 | -1) {
  let next = page + direction
  while (BLANK_PAGES.includes(next)) next += direction
  return Math.min(Math.max(next, 1), THESIS.pages)
}

/** 書籤的標題跟目錄的寫法有點出入（大小寫、下標、多一個空白），只比英文字母和數字 */
function titleKey(title: string) {
  return title.toLowerCase().replace(/[^a-z0-9]/g, '')
}

function errorText(error: unknown) {
  const name = (error as { name?: string })?.name
  if (name === 'MissingPDFException' || name === 'ResponseException') return '找不到論文的 PDF 檔。'
  if (name === 'InvalidPDFException') return 'PDF 檔案壞掉了。'
  return '可能是網路斷了，重新整理再試一次。'
}

function TocList({
  entries,
  current,
  onPick,
  depth = 0,
}: {
  entries: TocEntry[]
  current?: TocEntry
  onPick: (entry: TocEntry) => void
  depth?: number
}) {
  return (
    <ol className={`rd-toc-list depth-${depth}`}>
      {entries.map((entry) => (
        <li key={`${entry.num ?? ''}${entry.title}`}>
          <button
            type="button"
            className={`rd-toc-item ${entry === current ? 'current' : ''}`}
            aria-current={entry === current ? 'location' : undefined}
            onClick={() => onPick(entry)}
          >
            {entry.num && <span className="rd-toc-num">{entry.num}</span>}
            <span className="rd-toc-title" lang={/[a-z]/i.test(entry.title) ? 'en' : undefined}>
              <TocTitle title={entry.title} />
            </span>
            <span className="rd-toc-page">{pageLabel(entry.page)}</span>
          </button>
          {entry.children && <TocList entries={entry.children} current={current} onPick={onPick} depth={depth + 1} />}
        </li>
      ))}
    </ol>
  )
}

/** 線上閱讀：PDF.js 一頁一頁畫，只有捲到的頁才下載和繪製 */
export default function ThesisReader() {
  useDocumentTitle(`線上閱讀｜${THESIS.title}`)
  const location = useLocation()
  const navigate = useNavigate()
  const containerRef = useRef<HTMLDivElement>(null)
  const viewerRef = useRef<HTMLDivElement>(null)
  const readerRef = useRef<Reader | null>(null)
  /** 目錄項目 → PDF 書籤的位置（對得起來才有） */
  const destsRef = useRef(new Map<TocEntry, unknown[]>())
  const findInputRef = useRef<HTMLInputElement>(null)
  const tocRef = useRef<HTMLElement>(null)
  // 從論文首頁的目錄點進來時，state 帶著章節編號，書籤對好之後捲到那個標題
  const [start] = useState(() => ({
    page: startPage(location.search),
    section: (location.state as { section?: string } | null)?.section,
  }))
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const [failure, setFailure] = useState('')
  const [progress, setProgress] = useState(0)
  const [page, setPage] = useState(start.page)
  const [draft, setDraft] = useState<string | null>(null)
  const [zoom, setZoom] = useState({ scale: 1, value: 'auto' })
  const [night, setNight] = useState(() => readFlag(NIGHT_KEY))
  const [tocOpen, setTocOpen] = useState(() => matchMedia(WIDE).matches && !readFlag(TOC_KEY))
  const [findOpen, setFindOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [find, setFind] = useState<FindStatus>(NO_MATCHES)
  const { ref: moreRef, ...more } = useMenu()

  useEffect(() => {
    const container = containerRef.current
    const viewerElement = viewerRef.current
    const dests = destsRef.current
    if (!container || !viewerElement) return
    const reader = createReader(
      container,
      viewerElement,
      THESIS.pdf,
      {
        onReady: () => {
          reader.goToPage(start.page)
          void mapOutline(reader)
        },
        onPageChange: setPage,
        onScaleChange: (scale, value) => setZoom({ scale, value }),
        onFind: (status) => setFind((prev) => ({ ...status, state: status.state ?? prev.state })),
        onProgress: setProgress,
        onFirstRender: () => setStatus((prev) => (prev === 'loading' ? 'ready' : prev)),
        onError: (error) => {
          setFailure(errorText(error))
          setStatus('error')
        },
      },
      { blankPages: BLANK_PAGES, blankLabel: pageLabel },
    )
    readerRef.current = reader

    /** 把 PDF 的書籤跟目錄一項一項對起來；數量或標題對不上（換了 PDF 沒改目錄）就只跳到那一頁 */
    async function mapOutline(reader: Reader) {
      const outline = await reader.outline()
      if (readerRef.current !== reader) return
      const matches =
        outline.length === CHAPTERS.length &&
        outline.every((item, i) => titleKey(item.title) === titleKey(CHAPTERS[i].title))
      if (!matches) {
        console.warn('論文目錄跟 PDF 書籤對不上，目錄只會跳到那一頁的頂端')
        return
      }
      CHAPTERS.forEach((entry, i) => {
        const dest = outline[i].dest
        if (dest) dests.set(entry, dest)
      })
      const target = CHAPTERS.find((entry) => entry.num === start.section)
      if (target && reader.viewer.currentPageNumber === target.page) {
        reader.goToSection(target.page, dests.get(target) ?? null)
      }
    }

    return () => {
      reader.destroy()
      readerRef.current = null
      dests.clear()
    }
  }, [start])

  // 捲動時把頁碼寫進網址（重新整理、分享都會停在這頁），也記下讀到哪裡
  useEffect(() => {
    if (status !== 'ready') return
    const timer = setTimeout(() => {
      saveLastPage(page)
      const search = page > 1 ? `?page=${page}` : ''
      if (window.location.search !== search) navigate({ search }, { replace: true })
    }, 400)
    return () => clearTimeout(timer)
  }, [page, status, navigate])

  // 打字停一下才搜尋；清空就把標記拿掉（計數在 onChange 歸零）
  useEffect(() => {
    const reader = readerRef.current
    if (!reader || !findOpen || status !== 'ready') return
    if (!query.trim()) {
      reader.clearFind()
      return
    }
    const timer = setTimeout(() => reader.find(query), 250)
    return () => clearTimeout(timer)
  }, [query, findOpen, status])

  // 目錄打開、或讀到下一節時，讓目前這一節留在目錄看得到的地方（只捲目錄自己，不動整頁）
  const current = sectionAt(page, ALL_ENTRIES)
  useEffect(() => {
    const toc = tocRef.current
    const item = toc?.querySelector<HTMLElement>('.rd-toc-item.current')
    if (!tocOpen || !toc || !item) return
    const top = item.offsetTop
    if (top < toc.scrollTop || top + item.offsetHeight > toc.scrollTop + toc.clientHeight) {
      toc.scrollTop = top - toc.clientHeight / 3
    }
  }, [tocOpen, current])

  // Ctrl+F 打開論文的搜尋（瀏覽器內建的只找得到畫出來的那幾頁）
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 'f') {
        event.preventDefault()
        openFind()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  const wide = () => matchMedia(WIDE).matches
  const zoomValue = ZOOM_PRESETS.some((preset) => preset.value === zoom.value) ? zoom.value : 'custom'

  function goTo(target: number) {
    readerRef.current?.goToPage(target)
  }

  function pickEntry(entry: TocEntry) {
    readerRef.current?.goToSection(entry.page, destsRef.current.get(entry) ?? null)
    if (!wide()) setTocOpen(false)
  }

  function toggleToc() {
    const open = !tocOpen
    setTocOpen(open)
    if (wide()) saveFlag(TOC_KEY, !open)
  }

  function toggleNight() {
    setNight(!night)
    saveFlag(NIGHT_KEY, !night)
  }

  function openFind() {
    setFindOpen(true)
    requestAnimationFrame(() => findInputRef.current?.select())
  }

  function closeFind() {
    setFindOpen(false)
    setQuery('')
    readerRef.current?.clearFind()
    setFind(NO_MATCHES)
  }

  function findAgain(previous = false) {
    if (query.trim()) readerRef.current?.find(query, { again: true, previous })
  }

  function submitPage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const target = draft === null ? null : resolvePage(draft)
    if (target) goTo(target)
    setDraft(null)
    event.currentTarget.querySelector('input')?.blur()
  }

  function onFindKeyDown(event: ReactKeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Escape') closeFind()
    if (event.key === 'Enter') {
      event.preventDefault()
      findAgain(event.shiftKey)
    }
  }

  let findMessage = ''
  if (query.trim()) {
    if (find.state === FindState.PENDING) findMessage = '搜尋中…'
    else if (find.state === FindState.NOT_FOUND) findMessage = '找不到'
    else if (find.total > 0) findMessage = `${find.current} / ${find.total}`
  }

  return (
    <div className={['thesis-reader', night && 'night', tocOpen && 'toc-open'].filter(Boolean).join(' ')}>
      <h1 className="rd-heading">{THESIS.title}（線上閱讀）</h1>
      <div className="rd-bar" role="toolbar" aria-label="閱讀工具">
        <button
          type="button"
          className="rd-btn rd-toc-toggle"
          onClick={toggleToc}
          aria-expanded={tocOpen}
          aria-controls="thesis-toc"
          title="目錄"
        >
          <Icon name="toc" />
          <span className="rd-section">
            {current ? (
              <>
                {current.num && <span className="rd-toc-num">{current.num}</span>}
                <TocTitle title={current.title} />
              </>
            ) : (
              '目錄'
            )}
          </span>
        </button>

        <div className="rd-group rd-pages">
          <button
            type="button"
            className="rd-btn rd-wide-only"
            onClick={() => goTo(stepPage(page, -1))}
            disabled={page <= 1}
            aria-label="上一頁"
            title="上一頁"
          >
            <Icon name="prev" />
          </button>
          <form className="rd-page-form" onSubmit={submitPage}>
            <input
              className="rd-page-input"
              value={draft ?? pageLabel(page)}
              onFocus={(event) => {
                setDraft(pageLabel(page))
                event.currentTarget.select()
              }}
              onChange={(event) => setDraft(event.target.value)}
              onBlur={() => setDraft(null)}
              enterKeyHint="go"
              aria-label="跳到第幾頁（印在頁面上的頁碼）"
              title="輸入頁面上印的頁碼"
            />
          </form>
          <span className="rd-count" title="PDF 的第幾頁／總頁數">
            {page} / {THESIS.pages}
          </span>
          <button
            type="button"
            className="rd-btn rd-wide-only"
            onClick={() => goTo(stepPage(page, 1))}
            disabled={page >= THESIS.pages}
            aria-label="下一頁"
            title="下一頁"
          >
            <Icon name="next" />
          </button>
        </div>

        <div className="rd-group rd-zoom">
          <button
            type="button"
            className="rd-btn"
            onClick={() => readerRef.current?.zoom(-1)}
            aria-label="縮小"
            title="縮小"
          >
            <Icon name="minus" />
          </button>
          <select
            className="rd-zoom-select rd-wide-only"
            value={zoomValue}
            onChange={(event) => readerRef.current?.setScale(event.target.value)}
            aria-label="縮放"
          >
            {zoomValue === 'custom' && <option value="custom">{Math.round(zoom.scale * 100)}%</option>}
            {ZOOM_PRESETS.map((preset) => (
              <option key={preset.value} value={preset.value}>
                {preset.label}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="rd-btn"
            onClick={() => readerRef.current?.zoom(1)}
            aria-label="放大"
            title="放大"
          >
            <Icon name="plus" />
          </button>
        </div>

        <div className="rd-group rd-tools">
          <button
            type="button"
            className="rd-btn"
            onClick={() => (findOpen ? closeFind() : openFind())}
            aria-pressed={findOpen}
            aria-label="搜尋論文"
            title="搜尋論文（Ctrl+F）"
          >
            <Icon name="search" />
          </button>
          <button
            type="button"
            className="rd-btn rd-wide-only"
            onClick={toggleNight}
            aria-pressed={night}
            aria-label="夜間模式"
            title="夜間模式：把頁面換成深底淺字"
          >
            <Icon name="moon" />
          </button>
          <a
            className="rd-btn rd-wide-only"
            href={THESIS.pdf}
            download={THESIS.downloadName}
            aria-label="下載 PDF"
            title="下載 PDF"
          >
            <Icon name="download" />
          </a>
          <div className="menu rd-narrow-only" ref={moreRef}>
            <button className="rd-btn" {...more.button} aria-label="更多">
              <Icon name="more" />
            </button>
            {more.open && (
              <div id={more.panelId} className="menu-panel end rd-more" onClick={more.onPanelClick}>
                {ZOOM_PRESETS.slice(0, 3).map((preset) => (
                  <button
                    key={preset.value}
                    type="button"
                    className={`menu-item ${zoom.value === preset.value ? 'checked' : ''}`}
                    onClick={() => {
                      readerRef.current?.setScale(preset.value)
                      more.close()
                    }}
                  >
                    {preset.label}
                  </button>
                ))}
                <button
                  type="button"
                  className={`menu-item ${night ? 'checked' : ''}`}
                  onClick={() => {
                    toggleNight()
                    more.close()
                  }}
                >
                  夜間模式
                </button>
                <a className="menu-item" href={THESIS.pdf} download={THESIS.downloadName}>
                  下載 PDF
                </a>
              </div>
            )}
          </div>
        </div>
      </div>

      {findOpen && (
        <form className="rd-find" role="search" onSubmit={(event) => event.preventDefault()}>
          <input
            ref={findInputRef}
            type="search"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value)
              if (!event.target.value.trim()) setFind(NO_MATCHES)
            }}
            onKeyDown={onFindKeyDown}
            placeholder="搜尋論文內容…"
            aria-label="搜尋論文內容"
            enterKeyHint="search"
          />
          <span className="rd-find-count" aria-live="polite">
            {findMessage}
          </span>
          <button
            type="button"
            className="rd-btn"
            onClick={() => findAgain(true)}
            disabled={!find.total}
            aria-label="上一個"
            title="上一個（Shift+Enter）"
          >
            <Icon name="up" />
          </button>
          <button
            type="button"
            className="rd-btn"
            onClick={() => findAgain()}
            disabled={!find.total}
            aria-label="下一個"
            title="下一個（Enter）"
          >
            <Icon name="down" />
          </button>
          <button type="button" className="rd-btn" onClick={closeFind} aria-label="關閉搜尋" title="關閉搜尋（Esc）">
            <Icon name="close" />
          </button>
        </form>
      )}

      <div className="rd-body">
        <nav id="thesis-toc" className="rd-toc" ref={tocRef} aria-label="論文目錄" inert={!tocOpen}>
          <TocList entries={FRONT_MATTER} current={current} onPick={pickEntry} />
          <TocList entries={CONTENTS} current={current} onPick={pickEntry} />
        </nav>
        {tocOpen && (
          <button type="button" className="rd-scrim" onClick={() => setTocOpen(false)} aria-label="關閉目錄" />
        )}
        <div className="rd-scroll" ref={containerRef} tabIndex={0} aria-label="論文全文">
          <div className="pdfViewer" ref={viewerRef} />
        </div>
        {status === 'loading' && (
          <div className="rd-status" role="status">
            <p>正在打開論文…</p>
            <div className="rd-progress" aria-hidden="true">
              <span style={{ width: `${Math.max(8, progress * 100)}%` }} />
            </div>
          </div>
        )}
        {status === 'error' && (
          <div className="rd-status" role="alert">
            <p>論文打不開：{failure}</p>
            <div className="rd-status-actions">
              <button type="button" onClick={() => window.location.reload()}>
                重新整理
              </button>
              <a className="rd-link" href={THESIS.pdf} target="_blank" rel="noreferrer">
                直接開 PDF
              </a>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
