import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { fitBox } from '../shared/fit'
import { Countdown } from '../shared/Party'
import { PartyGame, PartyOptions, Ranks } from '../shared/PartyGame'
import { useSfx, type Synth } from '../shared/sfx'
import { clamp, useColors, useStage } from '../shared/stage'
import { Segmented, SfxButton, StatusLine } from '../shared/ui'
import { useParty, type Party } from '../shared/useParty'
import { COLORS, Scene, type Sound } from './draw'
import { MAX_WALK, WIDTH } from './physics'
import { MILK, TEAMS, WEAPONS, type CowOptions, type CowParty, type CowView, type Plan } from './types'
import './cowcannon.css'

type CParty = Party<CowParty>

function render(synth: Synth, sound: Sound) {
  const t = synth.tone.bind(synth)
  if (sound === 'lock') t('triangle', 520, 780, 0, 0.1, 0.22)
  else if (sound === 'shot') {
    t('sine', 240, 70, 0, 0.16, 0.5)
    synth.noise(1400, 300, 0, 0.12, 0.45)
  } else if (sound === 'boom' || sound === 'bigboom') {
    const big = sound === 'bigboom'
    t('sine', big ? 120 : 160, big ? 28 : 45, 0, big ? 0.8 : 0.42, big ? 0.9 : 0.6)
    synth.noise(big ? 700 : 1000, 90, 0, big ? 0.9 : 0.45, big ? 0.9 : 0.6, 0.5)
  } else if (sound === 'thud') t('sine', 130, 60, 0, 0.25, 0.5)
  else if (sound === 'splash') {
    synth.noise(700, 2600, 0, 0.16, 0.45)
    synth.noise(2200, 500, 0.1, 0.5, 0.32)
  } else if (sound === 'moo') {
    t('sawtooth', 150, 215, 0, 0.16, 0.1)
    t('sawtooth', 215, 118, 0.14, 0.42, 0.11)
    t('triangle', 215, 118, 0.14, 0.42, 0.2)
  } else if (sound === 'heal') for (const [i, f] of [523, 659, 880].entries()) t('sine', f, f, i * 0.07, 0.14, 0.2)
  else if (sound === 'pick') for (const [i, f] of [660, 990].entries()) t('square', f, f, i * 0.07, 0.09, 0.09)
  else if (sound === 'warp') {
    t('sine', 300, 1500, 0, 0.28, 0.25)
    t('sine', 1500, 500, 0.2, 0.25, 0.15)
  } else if (sound === 'tide') synth.noise(300, 900, 0, 1.4, 0.4, 0.6)
  else {
    const notes = sound === 'win' ? [523, 659, 784, 1047] : [392, 349, 311, 262]
    for (const [i, f] of notes.entries()) t('triangle', f, f, i * 0.12, 0.24, 0.2)
  }
}

/** 隔山打牛：彈道和爆炸都在伺服器算（backend/src/cowcannon.rs），這裡瞄準、預覽、播放 */
export default function CowCannon() {
  const party = useParty<CowParty>('cowcannon')
  const sfx = useSfx<Sound>('cowcannon:sfx', 0.5, render)
  return (
    <PartyGame
      party={party}
      className="cw"
      shareTitle="隔著山頭互轟：隔山打牛"
      intro={
        <>
          背著大砲的乳牛在小島上互轟：大家同時走位、抓角度和力道，再一起發射，山會被炸出一個個大洞。
          <strong>血歸零或掉進海裡就出局，留到最後的贏。</strong>2～8 頭牛，可以加電腦。
        </>
      }
      hint="2～8 頭牛。電腦：近視阿牛常常打歪、神射乳牛很準、暴走牛魔王有大的先丟、養生老牛愛喝牛奶。"
      rules={(o) => <Rules options={o} />}
      options={<Options party={party} />}
      extra={<SfxButton sfx={sfx} />}
      side={(view) => <Score party={party} view={view} />}
    >
      {(view) => <Board party={party} view={view} play={sfx.play} />}
    </PartyGame>
  )
}

function Rules({ options: o }: { options: CowOptions | null }) {
  return (
    <>
      <strong>怎麼玩</strong>
      <ul>
        <li>每回合 {o?.planSecs ?? 25} 秒，大家同時計畫：走幾步、角度、力道、用哪種砲彈。都鎖定就一起發射。</li>
        <li>在畫面上往要打的方向拖，拖越遠越用力；再用下面的按鈕微調。虛線只畫頭一段，剩下的靠手感。</li>
        <li>每回合風向會變。上一砲的軌跡會留著給你參考。</li>
        <li>爆炸會挖洞、把牛炸飛。血（{o?.hp ?? 100}）歸零或掉進海裡就出局；炸到自己一樣會痛。</li>
        <li>補給箱走過去撿，或直接打中它都算你的。</li>
        <li>第 7 回合起漲潮，越漲越快，記得往高處走。</li>
        <li>{o?.teams ? '兩隊對打：炸到隊友只有一半傷害，先被清光的那隊輸。' : '個人戰：最後一頭牛贏；同歸於盡時撐比較久的贏。'}</li>
        <li>鍵盤：左右調角度、上下調力道、A／D 走路、1～9 換砲彈、Enter 鎖定。</li>
      </ul>
      <strong>砲彈</strong>
      <ul>
        {WEAPONS.map((w) => (
          <li key={w.name}>
            {w.icon} {w.name}：{w.about}
          </li>
        ))}
      </ul>
    </>
  )
}

function Options({ party }: { party: CParty }) {
  return (
    <PartyOptions party={party}>
      {(o, set, disabled) => (
        <>
          <Segmented
            label="打法"
            value={o.teams ? 1 : 0}
            options={[
              { value: 0, label: '個人戰' },
              { value: 1, label: '分兩隊' },
            ]}
            onChange={(v) => set({ teams: v === 1 })}
            disabled={disabled}
          />
          <Segmented
            label="地形"
            value={o.map}
            options={['隨機', '丘陵', '大山', '峽谷', '群島'].map((label, value) => ({ value, label }))}
            onChange={(map) => set({ map })}
            disabled={disabled}
          />
          <Segmented
            label="血量"
            value={o.hp}
            options={[60, 100, 150].map((hp) => ({ value: hp, label: `${hp}` }))}
            onChange={(hp) => set({ hp })}
            disabled={disabled}
          />
          <Segmented
            label="計畫時間"
            value={o.planSecs}
            options={[15, 25, 40, 60].map((s) => ({ value: s, label: `${s} 秒` }))}
            onChange={(planSecs) => set({ planSecs })}
            disabled={disabled}
          />
          {o.teams && <p className="muted">照入座順序輪流分到紅隊、藍隊。</p>}
        </>
      )}
    </PartyOptions>
  )
}

function Score({ party, view }: { party: CParty; view: CowView }) {
  return (
    <section>
      <h3 className="party-side-title">血量{view.options.teams && '（紅隊、藍隊）'}</h3>
      <Ranks
        party={party}
        winners={view.winners}
        rows={view.seats.map((s, seat) => ({
          seat,
          value: s.alive ? s.hp : -1,
          text: s.alive ? s.hp : '出局',
          note: (
            <>
              {view.options.teams && (s.team === 0 ? '🔴 ' : '🔵 ')}
              {s.kills > 0 && `打掉 ${s.kills} 頭 `}
              {s.wins > 0 && `贏 ${s.wins} 局 `}
              {!s.online && '離線'}
            </>
          ),
        }))}
      />
    </section>
  )
}

function Status({ party, view }: { party: CParty; view: CowView }) {
  const name = (seat: number) => (seat === view.you ? '你' : (party.playerAt(seat)?.name ?? `座位 ${seat + 1}`))
  const mine = view.you === null ? null : view.seats[view.you]
  let text = ''
  let tone: 'ok' | 'danger' | 'accent' | undefined
  if (view.stage === 'drop') text = '空降中…選好你的山頭'
  else if (view.stage === 'plan') {
    const left = view.seats.filter((s) => s.alive && !s.locked).length
    if (!mine?.alive) text = `${mine ? '你出局了，' : ''}還有 ${view.seats.filter((s) => s.alive).length} 頭牛在計畫`
    else if (mine.locked) text = `裝填好了，等其他 ${left} 頭牛`
    else {
      text = '往要打的方向拖'
      tone = 'accent'
    }
  } else if (view.stage === 'fire') text = '開砲！'
  else if (view.stage === 'rest') text = view.tideIn === 1 ? '下一回合開始漲潮，往高處走！' : '煙散了…'
  else {
    const won = view.you !== null && view.winners.includes(view.you)
    text = view.options.teams
      ? `${TEAMS[view.seats[view.winners[0]].team]}贏了！`
      : `${view.winners.map(name).join('、')}是最後一頭牛！`
    tone = won || view.you === null ? 'ok' : 'danger'
  }
  return (
    <StatusLine tone={tone}>
      {text} {view.endsIn !== null && <Countdown ms={view.endsIn} stamp={view.round} />}
    </StatusLine>
  )
}

function Board({ party, view, play }: { party: CParty; view: CowView; play: (s: Sound) => void }) {
  return (
    <div className="cw-board" ref={fitBox}>
      <Status party={party} view={view} />
      <Field key={view.game} party={party} view={view} play={play} />
    </div>
  )
}

const clock = () => performance.now()

function Field({ party, view, play }: { party: CParty; view: CowView; play: (s: Sound) => void }) {
  const [scene] = useState(() => new Scene())
  const colors = useColors(COLORS)
  const [font] = useState(() => getComputedStyle(document.body).fontFamily)
  const me = view.you === null ? null : view.seats[view.you]
  // 角度、力道、砲彈下一回合接著用（用完的換回一般的），走路每回合重來
  const [draft, setDraft] = useState<{ round: number; plan: Plan } | null>(null)
  const base: Plan = draft?.plan ??
    view.plan ?? { walk: 0, angle: (me?.x ?? 0) < WIDTH / 2 ? 55 : 125, power: 60, weapon: 0 }
  const plan: Plan = {
    ...base,
    walk: draft === null || draft.round === view.round ? base.walk : 0,
    weapon: view.ammo && view.ammo[base.weapon] > 0 ? base.weapon : 0,
  }
  const canAim = view.stage === 'plan' && me !== null && me.alive && !me.locked
  const drag = useRef<{ id: number; x: number; y: number; moved: boolean; map: boolean } | null>(null)
  const sent = useRef(0)

  const canvas = useStage((ctx, size, now, dt) => {
    scene.draw(ctx, size, {
      view,
      t: view.stageMs + (now - party.viewAt),
      now,
      dt,
      plan: view.stage === 'plan' && me?.alive ? plan : null,
      names: view.seats.map((_, s) => party.playerAt(s)?.name ?? `座位 ${s + 1}`),
      colors,
      font,
      play,
    })
  })

  const send = (next: Plan, lock: boolean) => {
    sent.current = clock()
    party.act({ type: 'plan', ...next, lock })
  }
  const change = (patch: Partial<Plan>, final = true) => {
    const next = { ...plan, ...patch }
    setDraft({ round: view.round, plan: next })
    // 還沒鎖定的也偶爾送一次：時間到了就照目前的打
    if (final || clock() - sent.current > 300) send(next, false)
  }
  const lock = () => {
    if (!me) return
    if (!me.locked) play('lock')
    setDraft({ round: view.round, plan })
    send(plan, !me.locked)
  }
  const nudge = (what: 'walk' | 'angle' | 'power', by: number) => {
    if (!canAim) return
    const [lo, hi] = what === 'walk' ? [-MAX_WALK, MAX_WALK] : what === 'angle' ? [0, 180] : [5, 100]
    change({ [what]: clamp(Math.round(plan[what] + by), lo, hi) }, false)
  }
  const pick = (weapon: number) => canAim && (view.ammo?.[weapon] ?? 0) > 0 && change({ weapon })

  const spot = (e: PointerEvent<HTMLCanvasElement>) => {
    const box = e.currentTarget.getBoundingClientRect()
    return { x: e.clientX - box.left, y: e.clientY - box.top, reach: Math.min(box.width, box.height) }
  }
  const onDown = (e: PointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return
    const { x, y } = spot(e)
    const map = scene.panTo(x, y)
    if (!map && !canAim) return
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = { id: e.pointerId, x, y, moved: false, map }
  }
  const onMove = (e: PointerEvent<HTMLCanvasElement>) => {
    const d = drag.current
    if (!d || d.id !== e.pointerId) return
    const { x, y, reach } = spot(e)
    if (d.map) {
      scene.panTo(x, y, true)
      return
    }
    if (!canAim) return
    const [dx, dy] = [x - d.x, y - d.y]
    const far = Math.hypot(dx, dy)
    if (!d.moved && far < 9) return
    d.moved = true
    const power = clamp(((far - 6) / clamp(reach * 0.5, 110, 230)) * 100, 5, 100)
    change({ angle: Math.round(scene.angleOf(dx, dy) * 10) / 10, power: Math.round(power) }, false)
  }
  const onUp = (e: PointerEvent<HTMLCanvasElement>) => {
    const d = drag.current
    drag.current = null
    if (!d || d.id !== e.pointerId || d.map || !canAim || view.you === null) return
    // 點一下：砲管轉向那裡，力道不變
    if (d.moved) send(plan, false)
    else change({ angle: Math.round(scene.angleTo(d.x, d.y, view.you, view, plan)) })
  }
  const onKey = (e: KeyboardEvent<HTMLElement>) => {
    const fine = e.shiftKey ? 0.2 : 1
    const steps: Record<string, ['walk' | 'angle' | 'power', number]> = {
      ArrowLeft: ['angle', 2 * fine],
      ArrowRight: ['angle', -2 * fine],
      ArrowUp: ['power', 2 * fine],
      ArrowDown: ['power', -2 * fine],
      a: ['walk', -10],
      d: ['walk', 10],
    }
    const step = steps[e.key] ?? steps[e.key.toLowerCase()]
    if ((e.key === 'Enter' || e.key === ' ') && view.stage === 'plan' && me?.alive) lock()
    else if (/^[1-9]$/.test(e.key) && canAim) pick(Number(e.key) - 1)
    else if (step && canAim) nudge(...step)
    else return
    e.preventDefault()
  }

  const aiming = canAim ? view.round : 0
  useEffect(() => {
    const el = canvas.current
    if (aiming > 0 && el && (!document.activeElement || document.activeElement === document.body)) {
      el.focus({ preventScroll: true, focusVisible: false } as FocusOptions)
    }
  }, [aiming, canvas])

  const weapon = WEAPONS[plan.weapon]
  return (
    <>
      <div className="cw-field party-canvas fit-grow">
        <canvas
          ref={canvas}
          className={canAim ? 'aiming' : undefined}
          tabIndex={0}
          role="application"
          aria-label="小島。拖動瞄準，或用方向鍵調角度和力道、A 和 D 走路、數字換砲彈，Enter 鎖定"
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={() => (drag.current = null)}
          onKeyDown={onKey}
        />
        <p className="cw-tags">
          <span className={view.tideIn === 0 && view.round > 0 ? 'tide' : undefined}>
            {view.round === 0 ? '準備' : `第 ${view.round} 回合`}
            {view.round > 0 && (view.tideIn === 0 ? '・漲潮中' : `・${view.tideIn} 回合後漲潮`)}
          </span>
          <Wind wind={view.wind} />
        </p>
        {canAim && (
          <p className="cw-about">
            {weapon.icon} <strong>{weapon.name}</strong>：{weapon.about}
          </p>
        )}
      </div>
      {view.stage === 'plan' && me?.alive && view.ammo ? (
        <>
          <div className="cw-weapons" role="radiogroup" aria-label="砲彈">
            {WEAPONS.map((w, i) => (
              <button
                key={w.name}
                type="button"
                role="radio"
                aria-checked={i === plan.weapon}
                aria-label={`${w.name}，${view.ammo![i] === 255 ? '用不完' : `剩 ${view.ammo![i]} 發`}`}
                title={`${w.name}：${w.about}`}
                className={i === plan.weapon ? 'on' : undefined}
                disabled={!canAim || view.ammo![i] === 0}
                onClick={() => pick(i)}
              >
                <span aria-hidden>{w.icon}</span>
                <em aria-hidden>{view.ammo![i] === 255 ? '∞' : view.ammo![i]}</em>
              </button>
            ))}
          </div>
          <div className="cw-controls">
            <Knob label="走路" value={`${plan.walk > 0 ? '→' : plan.walk < 0 ? '←' : ''}${Math.abs(plan.walk)}`} less="◀" more="▶" onStep={(d) => nudge('walk', d * 10)} disabled={!canAim} />
            <Knob label="角度" value={`${Math.round(plan.angle)}°`} less="↺" more="↻" onStep={(d) => nudge('angle', -d)} disabled={!canAim} />
            <Knob label="力道" value={`${Math.round(plan.power)}`} less="−" more="＋" onStep={(d) => nudge('power', d)} disabled={!canAim} />
            <button type="button" className={`cw-fire${me.locked ? ' secondary' : ''}`} onClick={lock}>
              {me.locked ? '等等，我要改' : plan.weapon === MILK ? '喝牛奶' : '開砲！'}
            </button>
          </div>
        </>
      ) : (
        <p className="cw-idle">
          {view.stage === 'end' ? ' ' : me && !me.alive ? '你變成牛排了，看他們打吧' : view.stage === 'drop' ? '第 7 回合起會漲潮' : ' '}
        </p>
      )}
    </>
  )
}

function Wind({ wind }: { wind: number }) {
  const text = wind === 0 ? '無風' : `風往${wind > 0 ? '右' : '左'} ${Math.abs(wind)} 級`
  return (
    <span className="cw-wind" role="img" aria-label={text}>
      {wind < 0 && '◀'}
      <i style={{ width: Math.abs(wind) * 4 }} />
      {wind > 0 && '▶'} {wind === 0 ? '無風' : Math.abs(wind)}
    </span>
  )
}

/** 微調的一組按鈕，按住會連續調 */
function Knob({
  label,
  value,
  less,
  more,
  onStep,
  disabled,
}: {
  label: string
  value: string
  less: string
  more: string
  onStep: (direction: -1 | 1) => void
  disabled: boolean
}) {
  const latest = useRef(onStep)
  useEffect(() => {
    latest.current = onStep
  })
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const stop = () => {
    if (timer.current !== null) clearTimeout(timer.current)
    timer.current = null
  }
  useEffect(() => stop, [])
  const start = (d: -1 | 1) => {
    stop()
    latest.current(d)
    const again = () => {
      latest.current(d)
      timer.current = setTimeout(again, 55)
    }
    timer.current = setTimeout(again, 380)
  }
  const button = (d: -1 | 1, text: string, name: string) => (
    <button
      type="button"
      aria-label={`${label}${name}`}
      disabled={disabled}
      onPointerDown={(e) => e.button === 0 && start(d)}
      onPointerUp={stop}
      onPointerLeave={stop}
      onPointerCancel={stop}
      onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), latest.current(d))}
    >
      {text}
    </button>
  )
  return (
    <div className="cw-knob" role="group" aria-label={label}>
      {button(-1, less, '減')}
      <span>
        {label}
        <b>{value}</b>
      </span>
      {button(1, more, '加')}
    </div>
  )
}
