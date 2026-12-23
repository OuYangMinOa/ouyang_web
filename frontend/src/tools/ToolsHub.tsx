import { lazy, Suspense, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { Link, useLocation, useNavigate } from 'react-router'
import { useNavPins } from '../components/navPins'
import { PinIcon } from '../components/SideNav'
import { FROM_HUB, rememberHub } from './hubLink'
import { recentTools } from './recent'
import { CATEGORY_INFO, isNewTool, TOOL_CATEGORIES, TOOLS, type ToolCategory, type ToolInfo } from './registry'
import { looksLikeKeys, searchTerms, searchTools, splitMatches } from './search'
import './tools.css'

// 要下載字庫才能猜，真的需要時才載入；載不到就算了，不影響搜尋
const KeysHint = lazy(() => import('./zhuyin-rescue/KeysHint').catch(() => ({ default: () => null })))

type Filter = { query: string; category: ToolCategory | null }

/** 搜尋字和分類放在網址（?q=、?c=），從工具回來還在，也能把連結傳給別人 */
function readUrl(): Filter {
  const params = new URLSearchParams(window.location.search)
  return {
    query: params.get('q') ?? '',
    category: TOOL_CATEGORIES.find((c) => c === params.get('c')) ?? null,
  }
}

function toSearch({ query, category }: Filter): string {
  const params = new URLSearchParams()
  if (query.trim()) params.set('q', query.trim())
  if (category) params.set('c', category)
  return params.size > 0 ? `?${params}` : ''
}

const toolPath = (tool: ToolInfo) => `/tools/${tool.id}`

export default function ToolsHub() {
  const { key } = useLocation()
  const navigate = useNavigate()
  const pins = useNavPins('tools')
  const inputRef = useRef<HTMLInputElement>(null)
  const topRef = useRef<HTMLDivElement>(null)
  const chipsRef = useRef<HTMLDivElement>(null)
  const [recent] = useState(recentTools)
  const [state, setState] = useState(() => ({ key, ...readUrl() }))
  // 在大廳時又按了側邊欄的「全部工具」：網址換了，重新讀一次
  if (state.key !== key) setState({ key, ...readUrl() })
  const { query, category } = state

  useEffect(() => rememberHub(toSearch({ query, category })), [query, category])

  function change(next: Filter) {
    setState({ key, ...next })
    // 直接改網址列，不經過路由：每打一個字都換頁的話，注音選字會被打斷
    window.history.replaceState(window.history.state, '', window.location.pathname + toSearch(next))
  }

  const open = (tool: ToolInfo) => navigate(toolPath(tool), { state: FROM_HUB })

  const terms = useMemo(() => searchTerms(query), [query])
  const found = useMemo(() => searchTools(TOOLS, query), [query])
  const searching = terms.length > 0
  const counts = new Map(TOOL_CATEGORIES.map((c) => [c, found.filter((t) => t.category === c).length]))
  const shown = category ? found.filter((t) => t.category === category) : found

  // 按 / 直接跳到搜尋框
  useEffect(() => {
    function onKey(e: globalThis.KeyboardEvent) {
      const target = e.target as HTMLElement
      if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey || target.closest('input, textarea, select, [contenteditable]')) return
      e.preventDefault()
      inputRef.current?.focus()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // 手機的分類是一行往旁邊滑，選到的要捲進畫面（只捲這一行，頁面不動）
  useEffect(() => {
    const row = chipsRef.current
    const chip = row?.querySelector<HTMLElement>('[aria-pressed="true"]')
    if (row && chip) row.scrollLeft = chip.offsetLeft - (row.clientWidth - chip.offsetWidth) / 2
  }, [category])

  function onSearchKey(e: KeyboardEvent) {
    if (e.nativeEvent.isComposing) return
    if (e.key === 'Enter' && searching && shown[0]) open(shown[0])
    if (e.key === 'Escape' && query) change({ query: '', category })
  }

  function pickCategory(next: ToolCategory | null) {
    change({ query, category: next })
    // 捲到很下面時換分類，回到清單開頭
    const top = topRef.current
    if (top && top.getBoundingClientRect().top < 0) top.scrollIntoView({ block: 'start' })
  }

  const byPath = new Map(TOOLS.map((t) => [toolPath(t), t]))
  const pinned = pins.paths.flatMap((path) => byPath.get(path) ?? [])
  const recentShown = recent.flatMap((id) => TOOLS.find((t) => t.id === id) ?? []).filter((t) => !pinned.includes(t))

  const cards = (tools: ToolInfo[]) => (
    <ul className="tools-grid">
      {tools.map((tool) => (
        <ToolCard
          key={tool.id}
          tool={tool}
          terms={terms}
          pinned={pins.paths.includes(toolPath(tool))}
          onPin={() => pins.toggle(toolPath(tool))}
        />
      ))}
    </ul>
  )

  return (
    <div className="tools-hub" ref={topRef}>
      <header className="tools-head">
        <h1>小工具</h1>
        <button type="button" className="secondary" onClick={() => open(TOOLS[Math.floor(Math.random() * TOOLS.length)])}>
          <span aria-hidden="true">🎲</span> 隨便開一個
        </button>
      </header>

      <div className="tools-search">
        <input
          ref={inputRef}
          type="search"
          value={query}
          // 重新打字就從全部裡面找，找到後再點分類縮小
          onChange={(e) => change({ query: e.target.value, category: null })}
          onKeyDown={onSearchKey}
          placeholder={`搜尋 ${TOOLS.length} 個工具：發票、去背、木魚…`}
          aria-label="搜尋小工具"
          enterKeyHint="search"
          autoComplete="off"
        />
        <kbd aria-hidden="true">/</kbd>
      </div>

      <div className="tools-bar">
        <div className="tools-chips" role="group" aria-label="分類" ref={chipsRef}>
          <button type="button" aria-pressed={!category} onClick={() => pickCategory(null)}>
            全部 <small>{found.length}</small>
          </button>
          {TOOL_CATEGORIES.map((c) => (
            <button key={c} type="button" aria-pressed={category === c} disabled={!counts.get(c)} onClick={() => pickCategory(category === c ? null : c)}>
              <span aria-hidden="true">{CATEGORY_INFO[c].icon}</span> {c} <small>{counts.get(c)}</small>
            </button>
          ))}
        </div>
      </div>

      {!searching && !category && (
        <>
          <QuickRow label="釘選" icon="📌" tools={pinned} />
          <QuickRow label="最近用過" icon="🕘" tools={recentShown} />
        </>
      )}
      {pins.error && (
        <p className="error" role="alert">
          {pins.error}
        </p>
      )}

      {searching ? (
        <section className="tools-section" aria-label="搜尋結果">
          <p className="muted" role="status">
            {shown.length > 0 ? (
              `找到 ${shown.length} 個`
            ) : (
              <>
                找不到「{query.trim()}」。想要的話可以去 <Link to="/feedback">許願</Link>。
              </>
            )}
          </p>
          {shown.length === 0 && looksLikeKeys(query) && (
            <Suspense fallback={null}>
              <KeysHint
                query={query}
                onPick={(text) => {
                  change({ query: text, category: null })
                  inputRef.current?.focus()
                }}
              />
            </Suspense>
          )}
          {cards(shown)}
        </section>
      ) : (
        TOOL_CATEGORIES.filter((c) => !category || c === category).map((c) => (
          <section key={c} className="tools-section" aria-labelledby={`tools-${c}`}>
            <header className="tools-section-head">
              <h2 id={`tools-${c}`}>
                <span aria-hidden="true">{CATEGORY_INFO[c].icon}</span> {c}
              </h2>
              <span className="muted">{CATEGORY_INFO[c].hint}</span>
            </header>
            {cards(TOOLS.filter((t) => t.category === c))}
          </section>
        ))
      )}
    </div>
  )
}

function Marked({ text, terms }: { text: string; terms: readonly string[] }) {
  if (terms.length === 0) return text
  return splitMatches(text, terms).map((part, i) => (part.hit ? <mark key={i}>{part.text}</mark> : part.text))
}

function ToolCard({ tool, terms, pinned, onPin }: { tool: ToolInfo; terms: readonly string[]; pinned: boolean; onPin: () => void }) {
  return (
    <li>
      <Link to={toolPath(tool)} state={FROM_HUB} className="tool-card">
        <span className="tool-card-icon" aria-hidden="true">
          {tool.icon}
        </span>
        <span className="tool-card-body">
          <strong>
            <Marked text={tool.name} terms={terms} />
            {isNewTool(tool) && <span className="tool-card-new">新</span>}
          </strong>
          <span className="muted">
            <Marked text={tool.blurb} terms={terms} />
          </span>
          <span className="tool-card-tags">
            {tool.tags.map((tag) => (
              <span key={tag} className="chip subtle">
                {tag}
              </span>
            ))}
          </span>
        </span>
      </Link>
      <button
        type="button"
        className={`tool-card-pin ${pinned ? 'pinned' : ''}`}
        onClick={onPin}
        aria-pressed={pinned}
        aria-label={`釘選${tool.name}`}
        title={pinned ? '取消釘選' : '釘選到最上面'}
      >
        <PinIcon filled={pinned} />
      </button>
    </li>
  )
}

/** 一排只有圖示和名稱的捷徑 */
function QuickRow({ label, icon, tools }: { label: string; icon: string; tools: ToolInfo[] }) {
  if (tools.length === 0) return null
  return (
    <nav className="tools-quick" aria-label={label}>
      <span className="tools-quick-label">
        <span aria-hidden="true">{icon}</span> {label}
      </span>
      {tools.map((tool) => (
        <Link key={tool.id} to={toolPath(tool)} state={FROM_HUB}>
          <span aria-hidden="true">{tool.icon}</span> {tool.name}
        </Link>
      ))}
    </nav>
  )
}
