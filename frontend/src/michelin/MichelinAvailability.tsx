// /michelin/availability：星級餐廳近兩週的空位（要登入）。
// 資料是家裡電腦上的爬蟲每 3 小時上傳的（backend/src/michelin_availability.rs），這頁只讀最新的那一次。

import { useEffect, useMemo, useState } from 'react'
import { Link, useLocation } from 'react-router'
import { ApiError, api, errorMessage } from '../api'
import { useAuth } from '../auth'
import { BUDGET_LIMITS, budgetRange, costShort, fitsBudget, isBudgetLimit, type BudgetLimit } from './budget'
import { REGIONS } from './data'
import { formatWhen } from './mine'
import { AwardBadge } from './RestaurantCard'
import {
  CLOCKS,
  DEFAULT_CUSTOM,
  STALE_HOURS,
  TIME_FILTERS,
  ago,
  buildRows,
  dateOption,
  dayLabel,
  isTimeFilter,
  isTimeRange,
  isWeekend,
  phoneHref,
  safeUrl,
  sourceLabel,
  statusLabel,
  taipeiTime,
  timeName,
  timeRange,
  upcomingDays,
  type Availability,
  type DayCell,
  type Row,
  type TimeFilter,
  type TimeRange,
} from './availability'
import './michelin.css'

type Loaded = { user: number; data: Availability | null; error: string | null }

/** 人數、日期、時段、價位、只看有空位、地區記在這個瀏覽器（讀寫失敗就用預設值） */
function useStored<T>(key: string, fallback: T) {
  const [value, setValue] = useState<T>(() => {
    try {
      const raw = localStorage.getItem(key)
      return raw === null ? fallback : (JSON.parse(raw) as T)
    } catch {
      return fallback
    }
  })
  const set = (next: T) => {
    setValue(next)
    try {
      localStorage.setItem(key, JSON.stringify(next))
    } catch {
      // 無痕模式之類存不了，這次有效就好
    }
  }
  return [value, set] as const
}

export default function MichelinAvailability() {
  const { user, loading } = useAuth()
  const { pathname } = useLocation()
  const userId = user?.id ?? null
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const current = userId !== null && loaded?.user === userId ? loaded : null

  useEffect(() => {
    if (userId === null) return
    let alive = true
    api<{ availability: Availability | null }>('/michelin/availability')
      .then((r) => alive && setLoaded({ user: userId, data: r.availability, error: null }))
      .catch((e) => {
        if (!alive) return
        const message = e instanceof ApiError && e.status === 401 ? '登入過期了，請重新登入。' : errorMessage(e)
        setLoaded({ user: userId, data: null, error: message })
      })
    return () => {
      alive = false
    }
  }, [userId])

  if (loading) return <p className="muted">載入中…</p>
  if (userId === null) {
    return (
      <div className="mich-av-page">
        <h1>星級餐廳空位</h1>
        <div className="card narrow">
          <p>登入後可以看台灣米其林星級餐廳近兩週還有哪些時段可以訂（2、4、6 位）。</p>
          <Link to="/login" state={{ from: pathname }} className="mich-me-login">
            登入
          </Link>
        </div>
      </div>
    )
  }

  return (
    <div className="mich-av-page">
      <h1>星級餐廳空位</h1>
      {!current ? (
        <p className="muted">載入中…</p>
      ) : current.error ? (
        <p className="error">{current.error}</p>
      ) : !current.data ? (
        <div className="mich-me-section">
          <p>還沒有資料。空位是家裡電腦上的爬蟲跑完上傳的，等它跑完一次就會出現。</p>
        </div>
      ) : (
        <Board data={current.data} />
      )}
    </div>
  )
}

function Board({ data }: { data: Availability }) {
  const parties = data.parties.length > 0 ? data.parties : [2]
  const [storedParty, setParty] = useStored('michelin-availability-party', parties[0])
  const party = parties.includes(storedParty) ? storedParty : parties[0]
  const [storedFilter, setFilter] = useStored<TimeFilter>('michelin-availability-time', 'all')
  const filter = isTimeFilter(storedFilter) ? storedFilter : 'all'
  const [storedCustom, setCustom] = useStored<TimeRange>('michelin-availability-time-range', DEFAULT_CUSTOM)
  const custom = isTimeRange(storedCustom) ? storedCustom : DEFAULT_CUSTOM
  const range = timeRange(filter, custom)
  // 自訂時間選顛倒了就把另一頭一起拉過去
  const setFrom = (from: string) => setCustom({ from, to: from > custom.to ? from : custom.to })
  const setTo = (to: string) => setCustom({ from: to < custom.from ? to : custom.from, to })
  const [onlyOpen, setOnlyOpen] = useStored('michelin-availability-open', false)
  const [region, setRegion] = useStored('michelin-availability-region', 'all')
  const [storedBudget, setBudget] = useStored<BudgetLimit>('michelin-availability-budget', 'all')
  const budgetLimit = isBudgetLimit(storedBudget) ? storedBudget : 'all'
  const budget = budgetRange(budgetLimit)
  const [storedDate, setDate] = useStored('michelin-availability-date', 'all')
  // 已經過去的時段要濾掉；頁面一直開著時每分鐘重算一次
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000)
    return () => window.clearInterval(timer)
  }, [])

  const today = taipeiTime(now).slice(0, 10)
  const days = upcomingDays(data, taipeiTime(now))
  // 選的那天過了（或不在這次查詢的範圍裡）就回到全部日期
  const date = days.includes(storedDate) ? storedDate : null
  const rows = useMemo(
    () => buildRows(data, party, taipeiTime(now), range, date, budget),
    [data, party, now, range, date, budget],
  )
  // 句子裡的人數和時段，數字跟中文之間空一格：「2 位晚餐」「2 位 18:00–20:00 」；整段不斷行
  const name = timeName(filter, custom)
  const gap = /\d$/.test(name) ? ' ' : ''
  const what = (
    <>
      <span className="mich-av-when">{`${party} 位${gap}${name}`}</span>
      {gap}
    </>
  )
  const cities = REGIONS.find((r) => r.slug === region)?.cities
  // 統計跟著地區和價位走，「只看有空位」只影響下面列出哪些
  const inRegion = cities ? rows.filter((row) => row.restaurant && cities.includes(row.restaurant.city)) : rows
  // 有選價位時，沒有一餐在範圍裡的店整家不列；查不到價位的也不列，另外寫幾家
  const listed = budget ? inRegion.filter((row) => row.restaurant && fitsBudget(row.restaurant, budget)) : inRegion
  const unpriced = budget ? inRegion.filter((row) => !row.restaurant?.cost && row.restaurant?.award !== 'bib').length : 0
  const overBudget = inRegion.length - listed.length - unpriced
  const shown = onlyOpen ? listed.filter((row) => row.slots > 0) : listed
  // 「只算每人 3,000 以下的那一餐（套餐價，不含服務費）；5 家不在範圍裡、2 家查不到價位，沒有列出。」
  const skipped = [overBudget > 0 && `${overBudget} 家不在範圍裡`, unpriced > 0 && `${unpriced} 家查不到價位`].filter(Boolean)
  const budgetNote = budget
    ? `只算${BUDGET_LIMITS.find((b) => b.value === budgetLimit)?.label}的那一餐（套餐價，不含服務費）` +
      (skipped.length > 0 ? `；${skipped.join('、')}，沒有列出。` : '。')
    : null
  const withData = listed.filter((r) => r.hasData).length
  const open = listed.filter((r) => r.slots > 0)
  const slots = open.reduce((n, r) => n + r.slots, 0)
  const fresh = open.reduce((n, r) => n + r.fresh, 0)
  const hours = (now - Date.parse(data.checked_at)) / 3_600_000

  return (
    <>
      <p className="muted mich-av-lead">
        {days.length > 0 && `${dayLabel(days[0])}～${dayLabel(days[days.length - 1])}・`}
        {formatWhen(data.checked_at)} 查詢（{ago(data.checked_at, now)}）
      </p>
      {hours > STALE_HOURS && (
        <p className="mich-av-stale" role="status">
          已經 {Math.floor(hours)} 小時沒有更新。爬蟲在家裡的電腦上跑，電腦沒開或出錯時就不會更新，現在的空位可能不一樣了。
        </p>
      )}

      <div className="mich-av-controls">
        <div className="mich-av-party" role="group" aria-label="用餐人數">
          {parties.map((n) => (
            <button key={n} type="button" aria-pressed={party === n} onClick={() => setParty(n)}>
              {n} 位
            </button>
          ))}
        </div>
        <select value={date ?? 'all'} onChange={(e) => setDate(e.target.value)} aria-label="日期">
          <option value="all">全部日期</option>
          {days.map((d) => (
            <option key={d} value={d}>
              {dateOption(d, today)}
            </option>
          ))}
        </select>
        <select value={filter} onChange={(e) => setFilter(e.target.value as TimeFilter)} aria-label="時段">
          {TIME_FILTERS.map((f) => (
            <option key={f.value} value={f.value}>
              {f.label}
            </option>
          ))}
        </select>
        {filter === 'custom' && (
          <span className="mich-av-range" role="group" aria-label="自訂時間">
            <select value={custom.from} onChange={(e) => setFrom(e.target.value)} aria-label="最早">
              {CLOCKS.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
            <span>到</span>
            <select value={custom.to} onChange={(e) => setTo(e.target.value)} aria-label="最晚">
              {CLOCKS.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </span>
        )}
        <select value={region} onChange={(e) => setRegion(e.target.value)} aria-label="地區">
          <option value="all">全部地區</option>
          {REGIONS.map((r) => (
            <option key={r.slug} value={r.slug}>
              {r.name}
            </option>
          ))}
        </select>
        <select value={budgetLimit} onChange={(e) => setBudget(e.target.value as BudgetLimit)} aria-label="每人價位">
          {BUDGET_LIMITS.map((b) => (
            <option key={b.value} value={b.value}>
              {b.label}
            </option>
          ))}
        </select>
        <label className="mich-check">
          <input type="checkbox" checked={onlyOpen} onChange={(e) => setOnlyOpen(e.target.checked)} />
          只看有空位
        </label>
      </div>

      <p className="mich-av-summary">
        {listed.length} 家裡 {withData} 家讀到訂位資料，<strong>{open.length} 家</strong>
        {date && `在 ${dayLabel(date)}`}有 {what}的時段，共 {slots} 個
        {fresh > 0 && <>，其中 <span className="mich-av-new-text">{fresh} 個是新釋出的</span></>}。
        {budgetNote && <span className="muted">{budgetNote}</span>}
      </p>

      {shown.length === 0 ? (
        <p className="muted">
          {onlyOpen ? (
            <>
              這個地區{date ? ` ${dayLabel(date)}` : '目前'}沒有 {what}的空位。
            </>
          ) : budget ? (
            '這個地區沒有這個價位的星級餐廳。'
          ) : (
            '這個地區沒有星級餐廳。'
          )}
        </p>
      ) : (
        <ul className="mich-av-list">
          {shown.map((row) => (
            <RestaurantRow key={row.place.name} row={row} party={party} timeLead={`${name}${gap}`} />
          ))}
        </ul>
      )}

      <p className="muted mich-me-hint mich-av-foot">
        爬蟲每 3 小時用瀏覽器打開 inline、TableCheck、SevenRooms 的公開訂位頁，讀出頁面上顯示的時段，不會幫你訂位；
        能不能訂以訂位頁為準。「新」是跟前一次查詢比起來新出現的時段，多半是有人取消。
        TableCheck 的時段跟訂位頁按「Find availability」一樣查過座位，只算一般座位（不含包廂、外帶），套餐方案要進訂位頁再確認。
        價位是從店家菜單、官網整理的每人套餐起價（不含服務費和酒水），在地圖上點店家看出處和整理的時間，
        實際以店家公告為準。
      </p>
    </>
  )
}

function cellClass(cell: DayCell) {
  if (cell.times.length > 0) return cell.fresh.size > 0 ? 'is-open is-new' : 'is-open'
  if (!cell.day) return 'is-none'
  return cell.day.status === 'full' ? 'is-full' : 'is-off'
}

/** 一天的時段，新釋出的另外標 */
function Slots({ cell }: { cell: DayCell }) {
  return (
    <span className="mich-av-slots">
      {cell.times.map((t) => (
        <span key={t} className={`mich-av-slot${cell.fresh.has(t) ? ' is-new' : ''}`}>
          {t}
          {cell.fresh.has(t) && <span className="mich-av-new-tag">新</span>}
        </span>
      ))}
    </span>
  )
}

/** 那天在選的時段裡沒有位子時寫什麼；timeLead 是選的時段（「晚餐」「18:00–20:00 」） */
function emptyText(cell: DayCell, timeLead: string) {
  if (cell.outside > 0) return `${timeLead}沒有，其他時段有 ${cell.outside} 個`
  if (cell.overBudget > 0) return `有 ${cell.overBudget} 個時段，但那一餐不在選的價位裡`
  return statusLabel(cell.day)
}

function cellTitle(cell: DayCell, timeLead: string) {
  return `${dayLabel(cell.date)}${cell.times.length > 0 ? `${cell.times.length} 個時段` : emptyText(cell, timeLead)}`
}

function RestaurantRow({ row, party, timeLead }: { row: Row; party: number; timeLead: string }) {
  const { place, restaurant: r, result, first, picked } = row
  const url = safeUrl(place.url)
  const tel = place.phone ? phoneHref(place.phone) : null
  const cost = r ? costShort(r) : null
  const summary = first ? (
    <>
      <strong>
        {dayLabel(first.date)} {first.time}
      </strong>{' '}
      起・{row.slots} 個時段
      {row.fresh > 0 && <span className="mich-av-new-text">・{row.fresh} 個新釋出</span>}
    </>
  ) : row.outside > 0 ? (
    `${timeLead}沒有 ${party} 位的時段，其他時段有 ${row.outside} 個`
  ) : row.overBudget > 0 ? (
    `有 ${row.overBudget} 個 ${party} 位的時段，但那一餐不在選的價位裡`
  ) : row.hasData ? (
    `近兩週沒有 ${party} 位的時段`
  ) : (
    result?.note || '沒有讀到訂位資料'
  )
  const meta = [
    result ? sourceLabel(result.source) : null,
    result?.checked_at ? `${formatWhen(result.checked_at)} 讀到` : null,
    row.hasData && result?.note ? result.note : null,
  ].filter(Boolean)

  return (
    <li className={`mich-av-row${row.slots > 0 ? ' has-slots' : ''}`}>
      <div className="mich-av-head">
        {r && <AwardBadge award={r.award} />}
        <span className="mich-av-name">
          {r ? (
            <Link to={`/michelin?r=${encodeURIComponent(r.id)}`}>
              <strong>{place.name}</strong>
            </Link>
          ) : (
            <strong>{place.name}</strong>
          )}
          {r && (
            <span className="muted">
              {r.city}
              {r.district}・{r.cuisine}
              {cost && (
                <span className="mich-av-cost" title="每人大約多少（套餐價，不含服務費）">
                  ・{cost}
                </span>
              )}
            </span>
          )}
        </span>
        {url && (
          <a className="mich-av-book" href={url} target="_blank" rel="noopener noreferrer">
            {result?.source === 'manual' ? '官網' : '去訂位'}
          </a>
        )}
      </div>

      {row.cells.length > 0 && row.hasData && (
        <ol className="mich-av-strip" aria-hidden="true">
          {row.cells.map((cell) => (
            <li
              key={cell.date}
              className={`${cellClass(cell)}${cell === picked ? ' is-picked' : ''}`}
              title={cellTitle(cell, timeLead)}
            >
              <span className={isWeekend(cell.date) ? 'is-weekend' : undefined}>{Number(cell.date.slice(8))}</span>
            </li>
          ))}
        </ol>
      )}

      {row.hasData && picked ? (
        // 選了日期：那天的時段直接列出來，其他天看上面的 14 格
        <p className="mich-av-pick">
          <span className="mich-av-date">{dayLabel(picked.date)}</span>
          {picked.times.length > 0 ? (
            <Slots cell={picked} />
          ) : (
            <span className="muted">{emptyText(picked, timeLead)}</span>
          )}
        </p>
      ) : row.hasData ? (
        <details className="mich-av-details">
          <summary>{summary}</summary>
          <ul className="mich-av-days">
            {row.cells.map((cell) => (
              <li key={cell.date}>
                <span className="mich-av-date">{dayLabel(cell.date)}</span>
                {cell.times.length > 0 ? (
                  <Slots cell={cell} />
                ) : (
                  <span className="muted">{emptyText(cell, timeLead)}</span>
                )}
              </li>
            ))}
          </ul>
        </details>
      ) : (
        <p className="muted mich-av-empty">{summary}</p>
      )}

      {(meta.length > 0 || tel) && (
        <p className="mich-av-meta">
          {meta.join('・')}
          {tel && (
            <>
              {meta.length > 0 && '・'}
              <a href={tel}>{place.phone}</a>
            </>
          )}
        </p>
      )}
    </li>
  )
}
