import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { fitBox } from '../shared/fit'
import { Countdown } from '../shared/Party'
import { PartyGame, PartyOptions, Ranks } from '../shared/PartyGame'
import { useSfx, type Synth } from '../shared/sfx'
import { clamp, useColors, useStage } from '../shared/stage'
import { Segmented, SfxButton, StatusLine } from '../shared/ui'
import { useParty, type Party } from '../shared/useParty'
import { COLORS, Scene, type Sound } from './draw'
import { powerFor, type Aim, type PenguinsOptions, type PenguinsParty, type PenguinsView } from './types'
import './penguins.css'

type PParty = Party<PenguinsParty>

function render(synth: Synth, sound: Sound) {
  const t = synth.tone.bind(synth)
  if (sound === 'lock') t('triangle', 520, 780, 0, 0.1, 0.22)
  else if (sound === 'crack') {
    synth.noise(2600, 900, 0, 0.07, 0.5, 3)
    synth.noise(1900, 700, 0.09, 0.1, 0.42, 3)
  } else if (sound === 'launch') {
    synth.noise(500, 2400, 0, 0.35, 0.4, 1.2)
    t('triangle', 220, 520, 0, 0.22, 0.2)
  } else if (sound === 'bump') t('sine', 210, 120, 0, 0.1, 0.4)
  else if (sound === 'slam') {
    t('sine', 190, 55, 0, 0.24, 0.65)
    t('square', 330, 120, 0, 0.07, 0.12)
    synth.noise(900, 300, 0, 0.09, 0.35)
  } else if (sound === 'splash') {
    synth.noise(700, 2600, 0, 0.16, 0.5)
    synth.noise(2200, 500, 0.1, 0.5, 0.36)
    t('sine', 420, 130, 0, 0.16, 0.25)
  } else if (sound === 'eat') {
    for (const [i, f] of [440, 660, 880].entries()) t('sine', f, f * 1.2, i * 0.07, 0.09, 0.25)
  } else if (sound === 'land') t('sine', 260, 90, 0, 0.09, 0.3)
  else {
    const notes = sound === 'win' ? [523, 659, 784, 1047] : [392, 349, 311, 262]
    for (const [i, f] of notes.entries()) t('triangle', f, f, i * 0.12, 0.24, 0.2)
  }
}

/** 企鵝相撲：碰撞都在伺服器算（backend/src/penguins.rs），這裡瞄準、播放 */
export default function Penguins() {
  const party = useParty<PenguinsParty>('penguins')
  const sfx = useSfx<Sound>('penguins:sfx', 0.5, render)
  return (
    <PartyGame
      party={party}
      className="pg"
      shareTitle="來冰上推擠：企鵝相撲"
      intro={
        <>
          一群企鵝站在浮冰上，大家同時偷偷瞄準，然後一起衝出去撞。
          <strong>掉進海裡就出局，最後站在冰上的贏。</strong>
          冰還會一塊一塊裂掉，躲在旁邊也不安全。2～8 人，可以加電腦。
        </>
      }
      hint="2～8 人。電腦有四種個性：橫綱阿企專挑旁邊的人撞、冰上禪師守中間、滑頭等別人打完、暴走企鵝看心情。"
      rules={(o) => <Rules options={o} />}
      options={<Options party={party} />}
      extra={<SfxButton sfx={sfx} />}
      side={(view) => <Score party={party} view={view} />}
    >
      {(view) => <Board party={party} view={view} play={sfx.play} />}
    </PartyGame>
  )
}

function Rules({ options: o }: { options: PenguinsOptions | null }) {
  return (
    <>
      <strong>怎麼玩</strong>
      <ul>
        <li>每一輪大家同時瞄準：在冰上拖動決定方向和力道，或直接點要滑去的地方。別人看不到你瞄哪裡。</li>
        <li>全部鎖定（或 {o?.aimSecs ?? 12} 秒到）就一起衝。撞到人會把速度傳給對方，自己停下來。</li>
        <li>滑出冰面就掉進海裡，這一盤出局。</li>
        <li>有裂縫的冰塊，這一輪滑完就沉；越打沉得越快。</li>
        {(o?.fish ?? true) && <li>滑過去吃到魚會變胖：撞人更有力、更不容易被撞飛，但起步慢一點。</li>}
        <li>最後一隻站著的贏一盤，同時掉光這盤不算。先贏 {o?.goal ?? 2} 盤的是橫綱。</li>
        <li>鍵盤：左右轉方向、上下調力道、Enter 鎖定。</li>
      </ul>
    </>
  )
}

function Options({ party }: { party: PParty }) {
  return (
    <PartyOptions party={party}>
      {(o, set, disabled) => (
        <>
          <Segmented
            label="先贏幾盤"
            value={o.goal}
            options={[1, 2, 3, 5].map((g) => ({ value: g, label: `${g} 盤` }))}
            onChange={(goal) => set({ goal })}
            disabled={disabled}
          />
          <Segmented
            label="瞄準時間"
            value={o.aimSecs}
            options={[8, 12, 20, 40].map((s) => ({ value: s, label: `${s} 秒` }))}
            onChange={(aimSecs) => set({ aimSecs })}
            disabled={disabled}
          />
          <Segmented
            label="冰上有魚"
            value={o.fish ? 1 : 0}
            options={[
              { value: 1, label: '有，吃了變胖' },
              { value: 0, label: '沒有' },
            ]}
            onChange={(v) => set({ fish: v === 1 })}
            disabled={disabled}
          />
        </>
      )}
    </PartyOptions>
  )
}

function Score({ party, view }: { party: PParty; view: PenguinsView }) {
  return (
    <section>
      <h3 className="party-side-title">贏了幾盤（先贏 {view.options.goal} 盤）</h3>
      <Ranks
        party={party}
        winners={view.winners}
        rows={view.seats.map((s, seat) => ({
          seat,
          value: s.points,
          note: (
            <>
              {!s.alive && view.stage !== 'end' && '🌊'}
              {s.wins > 0 && ` 橫綱 ${s.wins} 次`}
              {!s.online && ' 離線'}
            </>
          ),
        }))}
      />
    </section>
  )
}

function Status({ party, view }: { party: PParty; view: PenguinsView }) {
  const name = (seat: number) => (seat === view.you ? '你' : (party.playerAt(seat)?.name ?? `座位 ${seat + 1}`))
  const mine = view.you === null ? null : view.seats[view.you]
  let text = ''
  let tone: 'ok' | 'danger' | 'accent' | undefined
  if (view.stage === 'ready') text = `第 ${view.set} 盤，站穩了！`
  else if (view.stage === 'aim') {
    const left = view.seats.filter((s) => s.alive && !s.locked).length
    if (!mine?.alive) text = `${mine ? '你在海裡漂，' : ''}冰上還有 ${view.seats.filter((s) => s.alive).length} 隻在瞄準`
    else if (mine.locked) text = `鎖定了，等其他 ${left} 隻`
    else {
      text = '往要衝的方向拖'
      tone = 'accent'
    }
  } else if (view.stage === 'slide') text = '衝啊！'
  else if (view.stage === 'sink') {
    text = view.sunk.length > 0 ? `${view.sunk.map(name).join('、')}跟著冰塊沉下去了` : '裂掉的冰沉下去了…'
    if (view.sunk.length > 0) tone = 'danger'
  } else if (view.stage === 'setEnd') {
    text = view.setWinner === null ? '全部掉進海裡，這盤不算' : `${name(view.setWinner)}拿下第 ${view.set} 盤！`
    if (view.setWinner !== null) tone = view.setWinner === view.you ? 'ok' : 'accent'
  } else {
    text = `${view.winners.map(name).join('、')}是今晚的橫綱！`
    tone = view.you === null || view.winners.includes(view.you) ? 'ok' : 'danger'
  }
  return (
    <StatusLine tone={tone}>
      {text} {view.endsIn !== null && <Countdown ms={view.endsIn} stamp={view.round} />}
    </StatusLine>
  )
}

function Board({ party, view, play }: { party: PParty; view: PenguinsView; play: (s: Sound) => void }) {
  return (
    <div className="pg-board" ref={fitBox}>
      <Status party={party} view={view} />
      {/* 每一輪重新瞄準，用 key 清掉上一輪的 */}
      <Ice key={`${view.game}-${view.set}`} party={party} view={view} play={play} />
    </div>
  )
}

const clock = () => performance.now()

function Ice({ party, view, play }: { party: PParty; view: PenguinsView; play: (s: Sound) => void }) {
  const [scene] = useState(() => new Scene())
  const colors = useColors(COLORS)
  const [font] = useState(() => getComputedStyle(document.body).fontFamily)
  // 這一輪拖出來的方向；換一輪就作廢，改用伺服器記的（重連、重新整理）
  const [draft, setDraft] = useState<{ round: number; aim: Aim } | null>(null)
  const aim = draft?.round === view.round ? draft.aim : view.aim
  const me = view.you === null ? null : view.seats[view.you]
  const canAim = view.stage === 'aim' && me !== null && me.alive && !me.locked
  const drag = useRef<{ id: number; x: number; y: number; moved: boolean } | null>(null)
  const sent = useRef(0)

  const canvas = useStage((ctx, size, now, dt) => {
    scene.draw(ctx, size, {
      view,
      t: view.stageMs + (now - party.viewAt),
      now,
      dt,
      aim: view.stage === 'aim' ? aim : null,
      names: view.seats.map((_, s) => party.playerAt(s)?.name ?? `座位 ${s + 1}`),
      colors,
      font,
      play,
    })
  })

  const send = (next: Aim, lock: boolean) => {
    sent.current = clock()
    party.act({ type: 'aim', ...next, lock })
  }
  const change = (next: Aim, final: boolean) => {
    setDraft({ round: view.round, aim: next })
    // 拖到一半也偶爾送一次：時間到了就照目前的方向衝
    if (final || clock() - sent.current > 300) send(next, false)
  }
  const lock = () => {
    if (!me) return
    if (!me.locked) play('lock')
    send(aim ?? { angle: 0, power: 0 }, !me.locked)
  }

  const spot = (e: PointerEvent<HTMLCanvasElement>) => {
    const box = e.currentTarget.getBoundingClientRect()
    return { x: e.clientX - box.left, y: e.clientY - box.top, reach: Math.min(box.width, box.height) }
  }
  const onDown = (e: PointerEvent<HTMLCanvasElement>) => {
    if (!canAim || e.button !== 0) return
    e.currentTarget.setPointerCapture(e.pointerId)
    const { x, y } = spot(e)
    drag.current = { id: e.pointerId, x, y, moved: false }
  }
  const onMove = (e: PointerEvent<HTMLCanvasElement>) => {
    const d = drag.current
    if (!d || d.id !== e.pointerId || !canAim) return
    const { x, y, reach } = spot(e)
    const [dx, dy] = [x - d.x, y - d.y]
    const far = Math.hypot(dx, dy)
    if (!d.moved && far < 9) return
    d.moved = true
    // 拖到畫面短邊的四成就是全力；滑的距離和拖的長度成正比（距離是速度的平方）
    const pull = clamp((far - 6) / clamp(reach * 0.4, 90, 190), 0.02, 1)
    change({ angle: scene.angleOf(dx, dy), power: Math.sqrt(pull) }, false)
  }
  const onUp = (e: PointerEvent<HTMLCanvasElement>) => {
    const d = drag.current
    drag.current = null
    if (!d || d.id !== e.pointerId || !canAim || !me) return
    if (d.moved) {
      if (aim) send(aim, false)
      return
    }
    // 點一下：滑到那裡停下來
    const [tx, ty] = scene.unproject(d.x, d.y)
    const [dx, dy] = [tx - me.x, ty - me.y]
    change({ angle: Math.atan2(dy, dx), power: powerFor(Math.hypot(dx, dy), me.fat) }, true)
  }
  const onKey = (e: KeyboardEvent<HTMLCanvasElement>) => {
    if (e.key === 'Enter' || e.key === ' ') {
      if (view.stage === 'aim' && me?.alive) lock()
    } else if (canAim && e.key.startsWith('Arrow')) {
      const now = aim ?? { angle: -Math.PI / 2, power: 0.5 }
      const turn = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0
      const push = e.key === 'ArrowUp' ? 1 : e.key === 'ArrowDown' ? -1 : 0
      const step = e.shiftKey ? 0.02 : 0.08
      const pull = clamp(now.power ** 2 + push * 0.05, 0, 1)
      change({ angle: now.angle + turn * step, power: Math.sqrt(pull) }, !e.repeat)
    } else return
    e.preventDefault()
  }

  // 開始瞄準時把鍵盤焦點放到冰面上（正在打字聊天就不搶）
  const aiming = canAim ? view.round : 0
  useEffect(() => {
    const el = canvas.current
    if (aiming > 0 && el && (!document.activeElement || document.activeElement === document.body)) {
      el.focus({ preventScroll: true, focusVisible: false } as FocusOptions)
    }
  }, [aiming, canvas])

  return (
    <>
      <div className="pg-ice party-canvas fit-grow">
        <canvas
          ref={canvas}
          className={canAim ? 'aiming' : undefined}
          tabIndex={0}
          role="application"
          aria-label="浮冰。拖動瞄準，或用方向鍵轉方向、調力道，Enter 鎖定"
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={() => (drag.current = null)}
          onKeyDown={onKey}
        />
        <p className="pg-info">
          第 {view.set} 盤{view.round > 0 && `・第 ${view.round} 輪`}
        </p>
      </div>
      <Controls view={view} aim={aim} onLock={lock} />
    </>
  )
}

function Controls({ view, aim, onLock }: { view: PenguinsView; aim: Aim | null; onLock: () => void }) {
  const me = view.you === null ? null : view.seats[view.you]
  // 顯示的是會滑多遠的比例
  const power = Math.round((aim?.power ?? 0) ** 2 * 100)
  let body
  if (view.stage === 'aim' && me?.alive) {
    body = (
      <>
        <div className="pg-power" role="img" aria-label={`力道 ${power}%`}>
          <span style={{ width: `${power}%` }} />
          <em>力道 {power}%</em>
        </div>
        <button type="button" className={me.locked ? 'secondary' : undefined} onClick={onLock}>
          {me.locked ? '等等，我要改' : power > 0 ? '就這樣衝！' : '留在原地'}
        </button>
      </>
    )
  } else if (view.stage === 'setEnd') {
    body = <p>{view.nextIn !== null && <Countdown ms={view.nextIn} stamp={view.set} />}後下一盤，會換一塊冰</p>
  } else if (me && !me.alive && view.stage !== 'end') body = <p>套著游泳圈看戲，下一盤再上</p>
  else body = <p className="muted">{view.stage === 'ready' ? '有裂縫的冰，滑完就會沉' : ' '}</p>
  return <div className="pg-controls">{body}</div>
}
