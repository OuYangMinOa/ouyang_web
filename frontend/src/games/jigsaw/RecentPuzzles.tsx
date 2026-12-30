import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { useAuth } from '../../auth'
import { listPuzzles } from './api'
import { Glyph, PIECE_SHAPE } from './Glyph'
import { forget, recents, type Recent } from './memory'
import type { Summary } from './types'

/** 這麼久更新一次誰在拼、拼到哪裡 */
const REFRESH_MS = 20_000

type Item = { id: string; title: string; thumb: string | null; pieces: number; live: Summary | null; at: number }

/** 本機記得的，加上帳號底下上傳過的；新的在前面 */
function merge(local: Recent[], remote: Summary[] | null): Item[] {
  const live = new Map((remote ?? []).map((s) => [s.id, s]))
  const items: Item[] = local.map((r) => ({ ...r, live: live.get(r.id) ?? null }))
  for (const s of live.values()) {
    if (local.some((r) => r.id === s.id)) continue
    items.push({ id: s.id, title: s.title, thumb: null, pieces: s.cols * s.rows, live: s, at: Date.parse(s.updated_at) })
  }
  return items.sort((a, b) => b.at - a.at)
}

/** 最近拼過的：網址忘了存也找得回來 */
export function RecentPuzzles() {
  const { user, loading } = useAuth()
  const [local, setLocal] = useState(recents)
  const [remote, setRemote] = useState<Summary[] | null>(null)

  const who = user?.id
  useEffect(() => {
    if (loading) return
    let alive = true
    const ask = async () => {
      if (document.visibilityState === 'hidden') return
      const ids = recents().map((r) => r.id)
      if (!ids.length && who === undefined) return
      try {
        const all = await listPuzzles(ids)
        if (!alive) return
        // 已經刪掉的就不留在清單上了
        for (const id of ids) if (!all.some((s) => s.id === id)) forget(id)
        setLocal(recents())
        setRemote(all)
      } catch {
        // 問不到就先顯示本機記得的
      }
    }
    void ask()
    const timer = setInterval(() => void ask(), REFRESH_MS)
    return () => {
      alive = false
      clearInterval(timer)
    }
  }, [loading, who])

  const items = merge(local, remote)
  if (!items.length) return null
  return (
    <section className="jg-recent">
      <h2>最近拼過的</h2>
      <ul>
        {items.map((item) => (
          <li key={item.id}>
            <Link to={`/games/jigsaw/${item.id}`}>
              <span className="jg-frame">
                {item.thumb ? (
                  <img src={item.thumb} alt="" loading="lazy" />
                ) : (
                  <svg viewBox="1.5 0.7 21 20.7" aria-hidden="true">
                    <path d={PIECE_SHAPE} />
                  </svg>
                )}
              </span>
              <strong>{item.title || '沒有名字的拼圖'}</strong>
              <Status item={item} />
            </Link>
            {!item.live?.mine && (
              <button
                type="button"
                className="jg-icon"
                aria-label={`把「${item.title || '沒有名字的拼圖'}」從清單拿掉`}
                title="從清單拿掉（拼圖還在，有網址就能回來）"
                onClick={() => {
                  forget(item.id)
                  setLocal(recents())
                }}
              >
                <Glyph name="close" size={16} />
              </button>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}

function Status({ item: { live, pieces } }: { item: Item }) {
  if (!live) return <span className="jg-status">{pieces} 片</span>
  const { joined, online, finished_at } = live
  return (
    <span className="jg-status">
      {finished_at ? `${pieces} 片，拼完了` : `${joined} / ${pieces} 片`}
      {online > 0 && <b>{online} 人在拼</b>}
      {!finished_at && <i style={{ width: `${(joined / pieces) * 100}%` }} />}
    </span>
  )
}
