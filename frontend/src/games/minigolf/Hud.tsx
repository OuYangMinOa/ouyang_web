import { useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react'
import { Countdown } from '../shared/Party'
import type { HudFrame } from './game'
import type { RailMove } from './input'
import { seatName, type GParty } from './names'
import { FAILED, FRONT, type GolfView } from './types'

/** 每個座位的顏色（跟球一樣） */
const ink = (seat: number) => ({ '--seat': `var(--td-p${seat % 8})` }) as CSSProperties

/** 小球：名字前面的顏色 */
export function Dot({ seat }: { seat: number }) {
  return <i className={`gf-dot p${seat % 8}`} style={ink(seat)} aria-hidden="true" />
}

/** 左上的球道牌：第幾洞（跟場景裡的牌子一樣的號碼）、標準桿、每個人這一洞打了幾桿 */
export function Sign({ party, view, name }: { party: GParty; view: GolfView; name: string }) {
  return (
    <section className="gf-sign gf-tee" aria-label="這一洞">
      <header>
        <b>{view.list[view.hole] + 1}</b>
        <span>
          <strong>{name}</strong>
          <small>標準桿 {view.pars[view.hole]}</small>
        </span>
      </header>
      {view.seats.length > 1 && (
        <ul>
          {view.seats.map((s, i) => (
            <li key={i} className={`${i === view.you ? 'me' : ''}${s.done ? ' done' : ''}${s.online ? '' : ' off'}`}>
              <Dot seat={i} />
              <span>{seatName(party, i)}</span>
              <em>{s.holed ? `${s.strokes} 進` : s.done ? '沒進' : s.strokes}</em>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

/** 右上：還剩多少時間，剩不多的時候變色。`at` 是收到這份 view 的時間 */
export function Clock({ view, at }: { view: GolfView; at: number }) {
  // 時間中途會變：只剩電腦在打就縮短、斷線的人回來再還給他。只差一點點是網路快慢，不跟著跳
  const end = view.endsIn === null ? 0 : at + view.endsIn
  const [shown, setShown] = useState(end)
  if (Math.abs(end - shown) > 400) setShown(end)
  if (view.stage !== 'play' || view.endsIn === null) return null
  return (
    <div className="gf-sign gf-clock" aria-label="剩下的時間">
      <Countdown ms={view.endsIn} stamp={shown} />
    </div>
  )
}

const TICKS = [100, 75, 50, 25, 0]

/**
 * 右邊的力道條、下面的第幾桿、球上面的名牌。每一格由遊戲直接改 DOM，不經過 React。
 * 觸控的時候力道條就是操作的地方：按住往下拉，放開打出去；拉著往左右移會轉方向。
 */
export function Instruments({
  party,
  view,
  touch,
  register,
  onRail,
}: {
  party: GParty
  view: GolfView
  touch: boolean
  register: (draw: ((f: HudFrame) => void) | null) => void
  onRail: (move: RailMove | 'press' | 'fire' | 'cancel') => void
}) {
  const root = useRef<HTMLDivElement>(null)
  const drag = useRef<{ id: number; x: number; y: number } | null>(null)

  useEffect(() => {
    const el = root.current
    if (!el) return
    const get = (s: string) => el.querySelector<HTMLElement>(s)!
    const bar = get('.gf-power')
    const now = get('.gf-now')
    const last = get('.gf-last')
    const lastText = get('.gf-last span')
    const shot = get('.gf-shot')
    const far = get('.gf-far')
    const tags = [...el.querySelectorAll<HTMLElement>('.gf-tag')]
    let was = { power: -1, last: -1, state: '', far: '' }
    register((f) => {
      const power = f.power ?? 0
      if (power !== was.power) {
        bar.style.setProperty('--p', power.toFixed(4))
        now.textContent = String(Math.round(power * 100))
        was.power = power
      }
      const mark = f.last ?? -1
      if (mark !== was.last) {
        last.hidden = mark < 0
        bar.style.setProperty('--l', Math.max(0, mark).toFixed(4))
        lastText.textContent = `上次 ${Math.round(mark * 100)}`
        was.last = mark
      }
      const state = `${f.power !== null ? ' charging' : ''}${f.ready ? ' ready' : ''}${f.rolling ? ' rolling' : ''}${f.flying ? ' flying' : ''}`
      if (state !== was.state) {
        bar.className = `gf-power${state}`
        shot.className = `gf-sign gf-shot${state}`
        was.state = state
      }
      const text = f.far === null ? '' : f.far < 10 ? `${f.far.toFixed(1)} 公尺` : `${Math.round(f.far)} 公尺`
      if (text !== was.far) {
        far.textContent = text
        was.far = text
      }
      const shown = new Set<number>()
      for (const t of f.tags) {
        const tag = tags[t.seat]
        if (!tag || t.show < 0.02) continue
        shown.add(t.seat)
        tag.style.transform = `translate(${t.x.toFixed(1)}px, ${t.y.toFixed(1)}px) translate(-50%, -100%)`
        tag.style.opacity = t.show.toFixed(2)
      }
      tags.forEach((tag, i) => (tag.hidden = !shown.has(i)))
    })
    return () => register(null)
  }, [register])

  const down = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!touch) return
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY }
    onRail('press')
  }
  const move = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current
    if (!d || d.id !== e.pointerId) return
    onRail({ x: e.clientX - d.x, y: e.clientY - d.y, at: e.timeStamp, room: Math.max(120, e.currentTarget.clientHeight * 0.72) })
    drag.current = { id: d.id, x: e.clientX, y: e.clientY }
  }
  const up = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (drag.current?.id !== e.pointerId) return
    drag.current = null
    onRail(e.type === 'pointercancel' ? 'cancel' : 'fire')
  }

  const me = view.you
  const next = me === null ? 0 : view.seats[me].strokes + 1
  return (
    <div ref={root} className={`gf-hud${touch ? ' touch' : ''}`}>
      {view.seats.map((_, i) => (
        <span key={i} className="gf-tag" style={ink(i)} hidden>
          {seatName(party, i)}
        </span>
      ))}
      <div className="gf-power" hidden={me === null} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
        <div className="gf-tube">
          <i className="gf-fill" />
          {TICKS.map((t) => (
            <b key={t} style={{ bottom: `${t}%` }}>
              {t}
            </b>
          ))}
        </div>
        <div className="gf-last" hidden>
          <span />
        </div>
        <output className="gf-now">0</output>
        {touch && (
          <small>
            按住往下拉
            <br />
            左右調方向
          </small>
        )}
      </div>
      <div className="gf-sign gf-shot" hidden={me === null || view.seats[me].done}>
        <strong>第 {Math.min(next, view.maxStrokes)} 桿</strong>
        <span className="gf-far" />
      </div>
    </div>
  )
}

/** 計分卡：比標準桿少的圈起來、多的框起來，跟真的高爾夫計分卡一樣。前後半場都打的時候，手機上一次只看一半 */
export function Scorecard({ party, view }: { party: GParty; view: GolfView }) {
  const holes = view.pars.map((_, i) => i)
  const long = holes.length > FRONT
  const [half, setHalf] = useState(view.hole < FRONT ? 0 : 1)
  const part = (h: number) => (h < FRONT ? 'h0' : 'h1')
  const order = view.seats.map((_, i) => i).sort((a, b) => view.seats[a].total - view.seats[b].total)
  const mark = (n: number, par: number) => {
    if (n >= FAILED) return 'over far'
    if (n < par) return n <= par - 2 ? 'under far' : 'under'
    return n > par ? (n >= par + 2 ? 'over far' : 'over') : ''
  }
  const card = (
    <table className={`gf-card${long ? ` long half${half}` : ''}`}>
      <thead>
        <tr>
          <th scope="col">洞</th>
          {holes.map((h) => (
            <th scope="col" key={h} className={`${part(h)}${h === view.hole ? ' now' : ''}`}>
              {view.list[h] + 1}
            </th>
          ))}
          <th scope="col">合計</th>
        </tr>
        <tr className="par">
          <th scope="row">標準桿</th>
          {view.pars.map((p, h) => (
            <td key={h} className={part(h)}>
              {p}
            </td>
          ))}
          <td>{view.pars.reduce((a, b) => a + b, 0)}</td>
        </tr>
      </thead>
      <tbody>
        {order.map((s) => (
          <tr key={s} className={`${s === view.you ? 'me' : ''}${view.winners.includes(s) ? ' won' : ''}`}>
            <th scope="row">
              <Dot seat={s} />
              <span>{seatName(party, s)}</span>
            </th>
            {holes.map((h) => {
              const n = view.seats[s].card[h]
              return (
                <td key={h} className={part(h)}>
                  {n !== undefined && (
                    <i className={mark(n, view.pars[h])} title={n >= FAILED ? '沒進洞' : undefined}>
                      {n}
                    </i>
                  )}
                </td>
              )
            })}
            <td>
              <b>{view.seats[s].total}</b>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  )
  if (!long) return card
  return (
    <>
      <div className="gf-halves" role="group" aria-label="看哪幾洞" onClick={(e) => e.stopPropagation()}>
        {[`前 ${FRONT} 洞`, `後 ${holes.length - FRONT} 洞`].map((name, i) => (
          <button key={name} type="button" className="secondary" aria-pressed={half === i} onClick={() => setHalf(i)}>
            {name}
          </button>
        ))}
      </div>
      {card}
    </>
  )
}
