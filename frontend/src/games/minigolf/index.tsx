import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react'
import { fitBox } from '../shared/fit'
import { Countdown } from '../shared/Party'
import { PartyGame, PartyOptions, Ranks } from '../shared/PartyGame'
import { useSfx, type Synth } from '../shared/sfx'
import { clamp, SEAT_COLORS, useColors, useStage } from '../shared/stage'
import { Segmented, SfxButton, StatusLine } from '../shared/ui'
import { useParty, type Party } from '../shared/useParty'
import { COLORS, Scene, type Aim, type Sound } from './draw'
import { FAILED, verdict, type GolfOptions, type GolfParty, type GolfView } from './types'
import './minigolf.css'

type GParty = Party<GolfParty>

function render(synth: Synth, sound: Sound) {
  const t = synth.tone.bind(synth)
  if (sound === 'putt') {
    t('triangle', 900, 500, 0, 0.05, 0.35)
    t('sine', 220, 120, 0, 0.08, 0.35)
  } else if (sound === 'wall') t('triangle', 420, 300, 0, 0.06, 0.28)
  else if (sound === 'spring') t('square', 300, 900, 0, 0.13, 0.1)
  else if (sound === 'portal') t('sine', 400, 1600, 0, 0.22, 0.22)
  else if (sound === 'splash') {
    synth.noise(700, 2600, 0, 0.14, 0.45)
    synth.noise(2200, 500, 0.08, 0.45, 0.32)
  } else if (sound === 'cup' || sound === 'ace') {
    t('sine', 520, 180, 0, 0.12, 0.4)
    const notes = sound === 'ace' ? [523, 659, 784, 1047, 1319, 1568] : [659, 880]
    for (const [i, f] of notes.entries()) t('triangle', f, f, 0.12 + i * 0.09, 0.2, 0.2)
  } else if (sound === 'start') for (const [i, f] of [392, 523].entries()) t('triangle', f, f, i * 0.1, 0.14, 0.14)
  else {
    const notes = sound === 'win' ? [523, 659, 784, 1047] : [392, 349, 311, 262]
    for (const [i, f] of notes.entries()) t('triangle', f, f, i * 0.12, 0.24, 0.2)
  }
}

/** 迷你高爾夫：滾球在伺服器算（backend/src/minigolf.rs），這裡瞄準、播放 */
export default function MiniGolf() {
  const party = useParty<GolfParty>('minigolf')
  const sfx = useSfx<Sound>('minigolf:sfx', 0.5, render)
  return (
    <PartyGame
      party={party}
      className="gf"
      shareTitle="來打迷你高爾夫"
      intro={
        <>
          九個古怪的球道：風車、獨木橋、彈珠台、任意門、冰與沙……大家在同一個球道上同時打，不用等別人。
          <strong>全部打完桿數最少的贏。</strong>1～8 人，可以加電腦，自己練習也行。
        </>
      }
      hint="1～8 人，一個人可以當練習。電腦：果嶺大師很準、穩穩推中規中矩、推桿新手常打歪、蠻力王每次都太大力。"
      rules={(o) => <Rules options={o} />}
      options={<Options party={party} />}
      extra={<SfxButton sfx={sfx} />}
      side={(view) => <Score party={party} view={view} />}
    >
      {(view) => <Board party={party} view={view} play={sfx.play} />}
    </PartyGame>
  )
}

function Rules({ options: o }: { options: GolfOptions | null }) {
  return (
    <>
      <strong>怎麼玩</strong>
      <ul>
        <li>在球道上往要打的方向拖，拖越遠越大力，放開就打出去。拖回起點放開是取消。</li>
        <li>大家同時打，球不會互撞。一洞最多 {o?.secs ?? 75} 秒、9 桿，沒進洞記 {FAILED} 桿。</li>
        <li>太大力會直接飛過洞口；慢慢滾到洞邊會被吸進去。</li>
        <li>水池：加一桿，回到原位。沙坑：滾不動。冰面：停不下來。</li>
        <li>箭頭：淡的是斜坡，橘色的是加速帶。彈簧柱會把球彈得更快。</li>
        <li>傳送門同色的一對，兩邊都能進。風車和紅色的門會一直動，抓好時機。</li>
        <li>打完 {o?.holes ?? 9} 洞，總桿數最少的贏。</li>
        <li>鍵盤：左右轉方向、上下調力道、Enter 打出去。</li>
      </ul>
    </>
  )
}

function Options({ party }: { party: GParty }) {
  return (
    <PartyOptions party={party}>
      {(o, set, disabled) => (
        <>
          <Segmented
            label="打幾洞"
            value={o.holes}
            options={[3, 6, 9].map((h) => ({ value: h, label: h === 9 ? '9 洞（全部）' : `隨機 ${h} 洞` }))}
            onChange={(holes) => set({ holes })}
            disabled={disabled}
          />
          <Segmented
            label="一洞最多"
            value={o.secs}
            options={[45, 75, 120].map((s) => ({ value: s, label: `${s} 秒` }))}
            onChange={(secs) => set({ secs })}
            disabled={disabled}
          />
        </>
      )}
    </PartyOptions>
  )
}

/** 到目前為止比標準桿多幾桿 */
function overPar(view: GolfView, seat: number): string {
  const card = view.seats[seat].card
  const over = card.reduce((sum, s, i) => sum + s - view.pars[i], 0)
  return over === 0 ? '±0' : over > 0 ? `+${over}` : `${over}`
}

function Score({ party, view }: { party: GParty; view: GolfView }) {
  return (
    <section>
      <h3 className="party-side-title">總桿數（越少越好）</h3>
      <Ranks
        party={party}
        low
        winners={view.winners}
        rows={view.seats.map((s, seat) => ({
          seat,
          value: s.total,
          note: (
            <>
              {s.card.length > 0 && overPar(view, seat)}
              {s.wins > 0 && ` 贏 ${s.wins} 局`}
              {!s.online && ' 離線'}
            </>
          ),
        }))}
      />
    </section>
  )
}

function Status({ party, view }: { party: GParty; view: GolfView }) {
  const name = (seat: number) => (seat === view.you ? '你' : (party.playerAt(seat)?.name ?? `座位 ${seat + 1}`))
  const mine = view.you === null ? null : view.seats[view.you]
  let text = ''
  let tone: 'ok' | 'danger' | 'accent' | undefined
  if (view.stage === 'intro') text = `第 ${view.hole + 1} 洞：${view.course.name}`
  else if (view.stage === 'play') {
    const left = view.seats.filter((s) => !s.done).length
    if (!mine) text = `還有 ${left} 個人在打`
    else if (mine.holed) {
      text = `${verdict(mine.strokes, view.course.par)}！${left > 0 ? `等其他 ${left} 人` : ''}`
      tone = 'ok'
    } else if (mine.done) {
      text = '桿數用完了，這洞記 10 桿'
      tone = 'danger'
    } else if (mine.rolling) text = '滾啊滾…'
    else {
      text = mine.strokes === 0 ? '往要打的方向拖，放開就打' : `第 ${mine.strokes + 1} 桿`
      tone = 'accent'
    }
  } else if (view.stage === 'hole') {
    text = mine ? `這洞 ${mine.card[view.hole]} 桿，${verdict(mine.card[view.hole], view.course.par)}` : '這洞打完了'
  } else if (view.seats.length === 1) text = `打完了，總共 ${view.seats[0].total} 桿（${overPar(view, 0)}）`
  else {
    text = `${view.winners.map(name).join('、')}用 ${view.seats[view.winners[0]].total} 桿贏了！`
    tone = view.you === null || view.winners.includes(view.you) ? 'ok' : 'danger'
  }
  return (
    <StatusLine tone={tone}>
      {text}
      {view.endsIn !== null && (
        <>
          ・<Countdown ms={view.endsIn} stamp={view.hole} />
        </>
      )}
    </StatusLine>
  )
}

function Board({ party, view, play }: { party: GParty; view: GolfView; play: (s: Sound) => void }) {
  const over = view.stage === 'hole' || view.stage === 'end'
  const ended = view.stage === 'end'
  const won = view.you === null || view.winners.includes(view.you)
  useEffect(() => {
    if (ended) play(won ? 'win' : 'lose')
  }, [ended, won, play])
  return (
    <div className="gf-board" ref={fitBox}>
      <Status party={party} view={view} />
      {over ? (
        <Summary party={party} view={view} />
      ) : (
        <>
          <Field party={party} view={view} play={play} />
          <Players party={party} view={view} />
        </>
      )}
    </div>
  )
}

const clock = () => performance.now()

function Field({ party, view, play }: { party: GParty; view: GolfView; play: (s: Sound) => void }) {
  const [scene] = useState(() => new Scene())
  const colors = useColors(COLORS)
  const [font] = useState(() => getComputedStyle(document.body).fontFamily)
  const [aim, setAim] = useState<Aim | null>(null)
  const me = view.you === null ? null : view.seats[view.you]
  // 送出去到伺服器回應之間先擋著，免得連打兩桿
  const [sent, setSent] = useState<string | null>(null)
  const turn = me ? `${view.hole}:${me.strokes}` : ''
  const canShoot = view.stage === 'play' && me !== null && !me.done && !me.rolling && sent !== turn
  const drag = useRef<{ id: number; x: number; y: number } | null>(null)

  const { subscribe } = party
  const latest = useRef(view)
  useEffect(() => {
    latest.current = view
  })
  useEffect(
    () =>
      subscribe((event) => {
        if (event.type !== 'shot') return
        scene.add(event, latest.current, clock())
        if (event.seat === latest.current.you) play('putt')
      }),
    [subscribe, scene, play],
  )

  const canvas = useStage((ctx, size, now, dt) => {
    scene.draw(ctx, size, {
      view,
      clock: view.clock + (now - party.viewAt),
      t: view.stageMs + (now - party.viewAt),
      now,
      dt,
      aim: canShoot ? aim : null,
      canShoot,
      names: view.seats.map((_, s) => party.playerAt(s)?.name ?? `座位 ${s + 1}`),
      colors,
      font,
      play,
    })
  })

  const shoot = (next: Aim) => {
    setAim(null)
    setSent(turn)
    party.act({ type: 'shoot', ...next, at: Math.round(view.clock + (clock() - party.viewAt)) })
  }
  const spot = (e: PointerEvent<HTMLCanvasElement>) => {
    const box = e.currentTarget.getBoundingClientRect()
    return { x: e.clientX - box.left, y: e.clientY - box.top, reach: Math.min(box.width, box.height) }
  }
  const measure = (e: PointerEvent<HTMLCanvasElement>): Aim | null => {
    const d = drag.current
    if (!d || d.id !== e.pointerId) return null
    const { x, y, reach } = spot(e)
    const [dx, dy] = [x - d.x, y - d.y]
    const far = Math.hypot(dx, dy)
    // 拖回起點附近是取消
    if (far < 12) return null
    return { angle: scene.angleOf(dx, dy), power: clamp((far - 10) / clamp(reach * 0.55, 120, 260), 0.015, 1) }
  }
  const onDown = (e: PointerEvent<HTMLCanvasElement>) => {
    if (!canShoot || e.button !== 0) return
    e.currentTarget.setPointerCapture(e.pointerId)
    const { x, y } = spot(e)
    drag.current = { id: e.pointerId, x, y }
  }
  const onMove = (e: PointerEvent<HTMLCanvasElement>) => {
    if (drag.current) setAim(measure(e))
  }
  const onUp = (e: PointerEvent<HTMLCanvasElement>) => {
    const next = measure(e)
    drag.current = null
    if (next && canShoot) shoot(next)
    else setAim(null)
  }
  const onKey = (e: KeyboardEvent<HTMLCanvasElement>) => {
    if (!canShoot) return
    const now = aim ?? { angle: -Math.PI / 2, power: 0.25 }
    const fine = e.shiftKey ? 0.25 : 1
    if (e.key === 'ArrowLeft') setAim({ ...now, angle: now.angle - 0.05 * fine })
    else if (e.key === 'ArrowRight') setAim({ ...now, angle: now.angle + 0.05 * fine })
    else if (e.key === 'ArrowUp') setAim({ ...now, power: clamp(now.power + 0.03 * fine, 0.015, 1) })
    else if (e.key === 'ArrowDown') setAim({ ...now, power: clamp(now.power - 0.03 * fine, 0.015, 1) })
    else if (e.key === 'Escape') setAim(null)
    else if ((e.key === 'Enter' || e.key === ' ') && aim) shoot(aim)
    else return
    e.preventDefault()
  }

  const ready = view.stage === 'play' ? view.hole + 1 : 0
  useEffect(() => {
    const el = canvas.current
    if (ready > 0 && el && (!document.activeElement || document.activeElement === document.body)) {
      el.focus({ preventScroll: true, focusVisible: false } as FocusOptions)
    }
  }, [ready, canvas])

  return (
    <div className="gf-field party-canvas fit-grow">
      <canvas
        ref={canvas}
        className={canShoot ? 'aiming' : undefined}
        tabIndex={0}
        role="application"
        aria-label={`球道：${view.course.name}。拖動瞄準、放開打出去，或用方向鍵調方向和力道、Enter 打`}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={() => {
          drag.current = null
          setAim(null)
        }}
        onKeyDown={onKey}
      />
      <p className="gf-tags">
        <span>
          {view.hole + 1}／{view.pars.length} {view.course.name}
        </span>
        <span>標準桿 {view.course.par}</span>
      </p>
      {view.stage === 'intro' && (
        <p className="gf-sign" key={view.hole} aria-hidden>
          <span>第 {view.hole + 1} 洞</span>
          <strong>{view.course.name}</strong>
          <span>標準桿 {view.course.par}</span>
        </p>
      )}
    </div>
  )
}

const dot = (seat: number) => ({ '--c': `var(--${SEAT_COLORS[seat % 8]})` }) as CSSProperties

function Players({ party, view }: { party: GParty; view: GolfView }) {
  return (
    <ul className="party-chips gf-players" aria-label="大家這一洞的桿數">
      {view.seats.map((s, seat) => {
        const cls = [seat === view.you && 'me', s.holed && 'done', !s.online && 'offline'].filter(Boolean).join(' ')
        return (
          <li key={seat} className={cls || undefined} style={dot(seat)}>
            <i aria-hidden />
            <span>{party.playerAt(seat)?.name}</span>
            <b title={s.holed ? '進洞' : undefined}>
              {s.holed && '⛳'}
              {s.done && !s.holed ? FAILED : s.strokes}
            </b>
          </li>
        )
      })}
    </ul>
  )
}

function Summary({ party, view }: { party: GParty; view: GolfView }) {
  const played = view.stage === 'end' ? view.pars.length : view.hole + 1
  const order = view.seats.map((_, i) => i).sort((a, b) => view.seats[a].total - view.seats[b].total || a - b)
  const me = view.you === null ? null : view.seats[view.you]
  return (
    <div className="gf-summary">
      <table className="gf-card">
        <thead>
          <tr>
            <th scope="col">洞</th>
            {view.pars.map((_, i) => (
              <th scope="col" key={i}>
                {i + 1}
              </th>
            ))}
            <th scope="col">總桿</th>
          </tr>
          <tr>
            <th scope="row">標準桿</th>
            {view.pars.map((p, i) => (
              <th key={i}>{p}</th>
            ))}
            <th>{view.pars.slice(0, played).reduce((a, b) => a + b, 0)}</th>
          </tr>
        </thead>
        <tbody>
          {order.map((seat) => {
            const s = view.seats[seat]
            const won = view.winners.includes(seat) && view.seats.length > 1
            const cls = [seat === view.you && 'me', won && 'won'].filter(Boolean).join(' ')
            return (
              <tr key={seat} className={cls || undefined}>
                <th scope="row">
                  {won && '🏆'}
                  {party.playerAt(seat)?.name ?? `座位 ${seat + 1}`}
                </th>
                {view.pars.map((par, i) => {
                  const n = s.card[i]
                  return (
                    <td key={i}>
                      {n === undefined ? '·' : <em className={n < par ? 'under' : n > par + 1 ? 'over' : undefined}>{n}</em>}
                    </td>
                  )
                })}
                <td>{s.total}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
      {view.stage === 'hole' && (
        <p className="gf-next">
          {me && (
            <button type="button" onClick={() => party.act({ type: 'ready' })} disabled={me.ready}>
              {me.ready ? '等其他人…' : '下一洞'}
            </button>
          )}
          {view.nextIn !== null && <Countdown ms={view.nextIn} stamp={view.hole} />}
        </p>
      )}
    </div>
  )
}
