import { useEffect, useRef, useState, type CSSProperties, type PointerEvent } from 'react'
import { ClockSync } from '../shared/clock'
import { fitBox } from '../shared/fit'
import { PartyGame, PartyOptions, Ranks } from '../shared/PartyGame'
import { useSfx, type Synth } from '../shared/sfx'
import { SEAT_COLORS, useColors, useStage } from '../shared/stage'
import { Segmented, SfxButton, StatusLine } from '../shared/ui'
import { useParty, type Party } from '../shared/useParty'
import { COLORS, Scene, type Sound } from './draw'
import { ITEMS, type TrailsOptions, type TrailsParty, type TrailsView } from './types'
import './trails.css'

type TParty = Party<TrailsParty>
type Dir = -1 | 0 | 1

function render(synth: Synth, sound: Sound) {
  const t = synth.tone.bind(synth)
  if (sound === 'count') t('triangle', 523, 523, 0, 0.09, 0.18)
  else if (sound === 'go') t('triangle', 1047, 1047, 0, 0.22, 0.2)
  else if (sound === 'boom') {
    synth.noise(1600, 200, 0, 0.22, 0.3)
    t('sine', 190, 60, 0, 0.2, 0.3)
  } else if (sound === 'out') {
    synth.noise(2400, 120, 0, 0.5, 0.5)
    t('sawtooth', 320, 55, 0, 0.55, 0.16)
  } else if (sound === 'item') for (const [i, f] of [784, 1175].entries()) t('triangle', f, f, i * 0.06, 0.12, 0.16)
  else if (sound === 'hex') for (const [i, f] of [420, 300].entries()) t('square', f, f * 0.8, i * 0.08, 0.12, 0.08)
  else if (sound === 'point') t('sine', 1319, 1760, 0.05, 0.12, 0.14)
  else if (sound === 'shrink') for (const i of [0, 1, 2]) t('square', 660, 660, i * 0.16, 0.09, 0.07)
  else if (sound === 'wipe') synth.noise(300, 5200, 0, 0.4, 0.28)
  else {
    const notes = sound === 'win' ? [523, 659, 784, 1047] : [392, 349, 311, 262]
    for (const [i, f] of notes.entries()) t('triangle', f, f, i * 0.12, 0.24, 0.2)
  }
}

/** 光跡大亂鬥：移動和碰撞在伺服器算（backend/src/trails.rs），這裡送左右轉、畫線 */
export default function TrailsGame() {
  const party = useParty<TrailsParty>('trails')
  const sfx = useSfx<Sound>('trails:sfx', 0.5, render)
  return (
    <PartyGame
      party={party}
      className="tr"
      shareTitle="來玩光跡大亂鬥"
      intro={
        <>
          你是一顆停不下來的光點，身後拖著一條長長的光跡。只能左轉、右轉，
          <strong>撞到牆或任何人的線就出局</strong>。鑽過縫隙、把別人圍死、撿道具整人，活越久分數越高。
        </>
      }
      hint="2～8 人。電腦：包圍王會切到你前面、貪吃蛇看到道具就衝、直線狂懶得轉彎、手殘黨反應很慢。"
      rules={(o) => <Rules options={o} />}
      options={<Options party={party} />}
      extra={<SfxButton sfx={sfx} />}
      side={(view) => <Score party={party} view={view} />}
    >
      {(view) => <Board party={party} view={view} play={sfx.play} />}
    </PartyGame>
  )
}

function Rules({ options: o }: { options: TrailsOptions | null }) {
  return (
    <>
      <strong>怎麼玩</strong>
      <ul>
        <li>光點會一直往前跑，你只能左轉或右轉。鍵盤用 ← → 或 A、D；手機按住畫面的左半邊或右半邊。</li>
        <li>撞到牆、別人的線、自己的線都會出局。線每隔一陣子會斷一小段，可以鑽過去。</li>
        <li>每有一個人出局，還活著的人各得 1 分。撞上你的線，你再多得 1 分，出局了也算。</li>
        <li>開打 40 秒後場地會越來越小；真人都出局的話會縮得很快。</li>
        <li>打完 {o?.rounds ?? 5} 回合，總分最高的贏。</li>
      </ul>
      {(o?.items ?? true) && (
        <>
          <strong>道具</strong>
          <ul className="tr-items">
            {ITEMS.map((item) => (
              <li key={item.name} className={item.who}>
                <i aria-hidden>{item.icon}</i>
                <span>
                  <b>{item.name}</b>：{item.text}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  )
}

const PACES = [
  { value: 'slow', label: '慢' },
  { value: 'normal', label: '普通' },
  { value: 'fast', label: '快' },
] as const

function Options({ party }: { party: TParty }) {
  return (
    <PartyOptions party={party}>
      {(o, set, disabled) => (
        <>
          <Segmented
            label="打幾回合"
            value={o.rounds}
            options={[3, 5, 10].map((r) => ({ value: r, label: `${r} 回合` }))}
            onChange={(rounds) => set({ rounds })}
            disabled={disabled}
          />
          <Segmented label="速度" value={o.pace} options={[...PACES]} onChange={(pace) => set({ pace })} disabled={disabled} />
          <Segmented
            label="道具"
            value={o.items ? 'on' : 'off'}
            options={[
              { value: 'on', label: '有道具' },
              { value: 'off', label: '沒有' },
            ]}
            onChange={(v) => set({ items: v === 'on' })}
            disabled={disabled}
          />
        </>
      )}
    </PartyOptions>
  )
}

function Score({ party, view }: { party: TParty; view: TrailsView }) {
  return (
    <section>
      <h3 className="party-side-title">總分</h3>
      <Ranks
        party={party}
        winners={view.winners}
        rows={view.seats.map((s, seat) => ({
          seat,
          value: s.score,
          note: (
            <>
              {s.wins > 0 && `贏 ${s.wins} 局`}
              {!s.online && ' 離線'}
            </>
          ),
        }))}
      />
    </section>
  )
}

function Status({ party, view }: { party: TParty; view: TrailsView }) {
  const name = (seat: number) => (seat === view.you ? '你' : (party.playerAt(seat)?.name ?? `座位 ${seat + 1}`))
  const mine = view.you === null ? null : view.seats[view.you]
  const alive = view.seats.filter((s) => s.alive).length
  let text = `第 ${view.round}／${view.options.rounds} 回合`
  let tone: 'ok' | 'danger' | 'accent' | undefined
  if (view.stage === 'ready') {
    text += '，看清楚你在哪'
    tone = 'accent'
  } else if (view.stage === 'play') {
    if (mine && !mine.alive) {
      text = `你出局了，還有 ${alive} 人在跑`
      tone = 'danger'
    } else text += `，還剩 ${alive} 人`
  } else if (view.stage === 'over') {
    text = mine ? `這回合你拿了 ${mine.gained} 分` : `第 ${view.round} 回合結束`
    if (mine && mine.gained > 0) tone = 'ok'
  } else {
    text = `${view.winners.map(name).join('、')}以 ${view.seats[view.winners[0]].score} 分贏了！`
    tone = view.you === null || view.winners.includes(view.you) ? 'ok' : 'danger'
  }
  return <StatusLine tone={tone}>{text}</StatusLine>
}

function Board({ party, view, play }: { party: TParty; view: TrailsView; play: (s: Sound) => void }) {
  const ended = view.stage === 'end'
  const won = view.you === null || view.winners.includes(view.you)
  useEffect(() => {
    if (ended) play(won ? 'win' : 'lose')
  }, [ended, won, play])
  return (
    <div className="tr-board" ref={fitBox}>
      <Status party={party} view={view} />
      <Field party={party} view={view} play={play} />
      <Players party={party} view={view} />
    </div>
  )
}

const clock = () => performance.now()
const typing = (el: EventTarget | null) =>
  el instanceof HTMLElement && (el.isContentEditable || el.matches('input, textarea, select'))

function Field({ party, view, play }: { party: TParty; view: TrailsView; play: (s: Sound) => void }) {
  const [sync] = useState(() => new ClockSync())
  const [scene] = useState(() => new Scene(sync))
  const colors = useColors(COLORS)
  const [font] = useState(() => getComputedStyle(document.body).fontFamily)
  const { subscribe, act, connected } = party
  const [dir, setDir] = useState<Dir>(0)
  /** 現在按著的（鍵盤的鍵或手指），後按的優先 */
  const held = useRef(new Map<string | number, Dir>())
  const seated = view.you !== null
  const live = seated && (view.stage === 'ready' || view.stage === 'play')

  const latest = useRef(view)
  useEffect(() => {
    latest.current = view
    sync.seed(view.clock, party.viewAt)
  })
  useEffect(
    () =>
      subscribe((event) => {
        if (event.type === 'pong') sync.pong(event.t, event.clock)
        else scene.event(event, clock(), latest.current.you, play)
      }),
    [subscribe, scene, sync, play],
  )
  // 對時：一開始多問幾次，之後兩秒一次
  const timing = seated && connected && view.stage !== 'end'
  useEffect(() => {
    if (!timing) return
    const ping = () => act({ type: 'ping', t: clock() })
    const early = [0, 150, 300, 600, 1000].map((ms) => window.setTimeout(ping, ms))
    const timer = window.setInterval(ping, 2000)
    return () => {
      early.forEach(clearTimeout)
      window.clearInterval(timer)
    }
  }, [timing, act])

  // 新的回合、斷線回來時伺服器的方向會歸零，按著的要再送一次；放開也要送
  const sending = live && connected
  useEffect(() => {
    if (!sending) return
    scene.steer(dir, clock())
    act({ type: 'turn', dir })
  }, [dir, sending, view.round, view.stage, scene, act])

  const [press] = useState(() => (key: string | number, next: Dir | null) => {
    if (next === null) held.current.delete(key)
    else held.current.set(key, next)
    setDir([...held.current.values()].at(-1) ?? 0)
  })
  useEffect(() => {
    if (!live) return
    const side = (e: KeyboardEvent): Dir | null => {
      if (e.code === 'ArrowLeft' || e.code === 'KeyA') return -1
      if (e.code === 'ArrowRight' || e.code === 'KeyD') return 1
      return null
    }
    const down = (e: KeyboardEvent) => {
      const next = side(e)
      if (next === null || typing(e.target) || e.ctrlKey || e.metaKey || e.altKey) return
      e.preventDefault()
      if (!e.repeat) press(e.code, next)
    }
    const up = (e: KeyboardEvent) => {
      if (side(e) !== null) press(e.code, null)
    }
    const keys = held.current
    const drop = () => {
      keys.clear()
      setDir(0)
    }
    window.addEventListener('keydown', down)
    window.addEventListener('keyup', up)
    window.addEventListener('blur', drop)
    return () => {
      window.removeEventListener('keydown', down)
      window.removeEventListener('keyup', up)
      window.removeEventListener('blur', drop)
      drop()
    }
  }, [live, press])

  const canvas = useStage((ctx, size, now, dt) => {
    scene.draw(ctx, size, {
      view,
      now,
      dt,
      dir,
      names: view.seats.map((_, s) => party.playerAt(s)?.name ?? `座位 ${s + 1}`),
      colors,
      font,
      play,
    })
  })

  const half = (e: PointerEvent<HTMLCanvasElement>): Dir => {
    const box = e.currentTarget.getBoundingClientRect()
    return e.clientX - box.left < box.width / 2 ? -1 : 1
  }
  return (
    <div className="tr-field party-canvas fit-grow">
      <canvas
        ref={canvas}
        tabIndex={0}
        role="application"
        aria-label="場地：左右方向鍵轉彎，手機按住左半邊或右半邊"
        onPointerDown={(e) => {
          if (!live || e.button !== 0) return
          e.currentTarget.setPointerCapture(e.pointerId)
          press(e.pointerId, half(e))
        }}
        onPointerMove={(e) => {
          // 手指滑到另一邊就換邊
          if (held.current.has(e.pointerId) && held.current.get(e.pointerId) !== half(e)) press(e.pointerId, half(e))
        }}
        onPointerUp={(e) => press(e.pointerId, null)}
        onPointerCancel={(e) => press(e.pointerId, null)}
        onContextMenu={(e) => e.preventDefault()}
      />
    </div>
  )
}

const dot = (seat: number) => ({ '--c': `var(--${SEAT_COLORS[seat % 8]})` }) as CSSProperties

function Players({ party, view }: { party: TParty; view: TrailsView }) {
  const over = view.stage === 'over' || view.stage === 'end'
  return (
    <ul className="party-chips tr-players" aria-label="大家的分數">
      {view.seats.map((s, seat) => {
        const cls = [seat === view.you && 'me', !s.alive && !over && 'out'].filter(Boolean).join(' ')
        return (
          <li key={seat} className={cls || undefined} style={dot(seat)}>
            <i aria-hidden />
            <span>{party.playerAt(seat)?.name}</span>
            {over && s.gained > 0 && <small>+{s.gained}</small>}
            <b>{s.score}</b>
          </li>
        )
      })}
    </ul>
  )
}
