import { useEffect, useRef, useState, type CSSProperties, type PointerEvent } from 'react'
import { ClockSync } from '../shared/clock'
import { fitBox } from '../shared/fit'
import { Countdown } from '../shared/Party'
import { PartyGame, PartyOptions, Ranks } from '../shared/PartyGame'
import { useSfx, type Synth } from '../shared/sfx'
import { SEAT_COLORS, useColors, useStage } from '../shared/stage'
import { Segmented, SfxButton, StatusLine } from '../shared/ui'
import { useParty, type Party } from '../shared/useParty'
import { COLORS, Scene, type Sound } from './draw'
import { ITEMS, MAPS, type BallsOptions, type BallsParty, type BallsView, type Dir, type Stats } from './types'
import './waterballs.css'

type BParty = Party<BallsParty>

function render(synth: Synth, sound: Sound) {
  const t = synth.tone.bind(synth)
  if (sound === 'count') t('triangle', 523, 523, 0, 0.09, 0.18)
  else if (sound === 'go') t('triangle', 1047, 1047, 0, 0.22, 0.2)
  else if (sound === 'drop') t('sine', 300, 170, 0, 0.1, 0.3)
  else if (sound === 'burst') {
    synth.noise(600, 2800, 0, 0.12, 0.38)
    synth.noise(2400, 500, 0.06, 0.36, 0.28)
    t('sine', 160, 60, 0, 0.18, 0.3)
  } else if (sound === 'crate') {
    t('square', 210, 90, 0, 0.07, 0.09)
    synth.noise(1200, 400, 0.02, 0.1, 0.18)
  } else if (sound === 'take') for (const [i, f] of [784, 1175].entries()) t('triangle', f, f, i * 0.06, 0.12, 0.16)
  else if (sound === 'trap') for (const [i, f] of [420, 620, 880].entries()) t('sine', f, f * 1.25, i * 0.06, 0.09, 0.2)
  else if (sound === 'tap') t('sine', 700, 900, 0, 0.04, 0.16)
  else if (sound === 'free') {
    t('sine', 900, 1800, 0, 0.07, 0.3)
    synth.noise(3000, 6000, 0, 0.06, 0.2)
  } else if (sound === 'kick') t('triangle', 240, 520, 0, 0.12, 0.25)
  else if (sound === 'ko') for (const [i, f] of [660, 440].entries()) t('triangle', f, f * 0.7, i * 0.09, 0.14, 0.16)
  else if (sound === 'out') for (const [i, f] of [520, 390, 260, 180].entries()) t('sawtooth', f, f * 0.8, i * 0.1, 0.16, 0.1)
  else if (sound === 'tide') for (const i of [0, 1, 2]) t('square', 740, 560, i * 0.24, 0.17, 0.08)
  else {
    const notes = sound === 'lose' ? [392, 349, 311, 262] : sound === 'win' ? [523, 659, 784, 1047] : [587, 784]
    for (const [i, f] of notes.entries()) t('triangle', f, f, i * 0.12, 0.24, 0.2)
  }
}

/** 水球大戰：規則和移動在伺服器算（backend/src/waterballs.rs），這裡送方向、放水球，把畫面畫出來 */
export default function WaterBalls() {
  const party = useParty<BallsParty>('waterballs')
  const sfx = useSfx<Sound>('waterballs:sfx', 0.45, render)
  return (
    <PartyGame
      party={party}
      className="wb"
      shareTitle="來打水球大戰"
      intro={
        <>
          在海邊小鎮的格子路上放水球，過兩秒半「嘩！」地爆成十字水柱：打破箱子撿道具，把人困在泡泡裡。
          <strong>困住的人狂按可以掙脫，在那之前碰他一下就出局</strong>，隊友碰到則會救人。
        </>
      }
      hint="2～8 人，可以分兩隊。電腦：爆破狂到處放、撿破爛愛撿道具、膽小鬼很會躲、搗蛋鬼常常害到自己。"
      rules={(o) => <Rules options={o} />}
      options={<Options party={party} />}
      extra={<SfxButton sfx={sfx} />}
      side={(view) => <Score party={party} view={view} />}
    >
      {(view) => <Board party={party} view={view} play={sfx.play} />}
    </PartyGame>
  )
}

function Rules({ options: o }: { options: BallsOptions | null }) {
  return (
    <>
      <strong>怎麼玩</strong>
      <ul>
        <li>方向鍵（或 WASD）走路，空白鍵放水球。手機用左邊的搖桿和右邊的大按鈕。</li>
        <li>水球放下 2.5 秒後爆成十字形，會打破碰到的第一個箱子，噴到別的水球會一起爆。</li>
        <li>被噴到（自己的也算）就困在泡泡裡：狂按空白鍵可以掙脫，越多次越難掙脫，5 秒沒掙脫就出局。</li>
        <li>碰一下別人的泡泡，他就出局。{o?.teams && '碰隊友的泡泡是救他。'}</li>
        <li>出局的人會掉出幾個道具。</li>
        <li>95 秒後開始漲潮，外圈一格一格淹掉，站在上面會被沖走。真人都出局時漲得很快。</li>
        <li>
          活到最後的{o?.teams ? '那隊' : '人'}贏一回合，先贏 {o?.goal ?? 2} 回合的贏。
        </li>
      </ul>
      <strong>箱子裡的道具</strong>
      <ul className="wb-items">
        {ITEMS.map((item) => (
          <li key={item.name}>
            <i aria-hidden>{item.icon}</i>
            <span>
              <b>{item.name}</b>：{item.text}
            </span>
          </li>
        ))}
      </ul>
    </>
  )
}

function Options({ party }: { party: BParty }) {
  return (
    <PartyOptions party={party}>
      {(o, set, disabled) => (
        <>
          <Segmented
            label="先贏幾回合"
            value={o.goal}
            options={[2, 3, 5].map((g) => ({ value: g, label: `${g} 回合` }))}
            onChange={(goal) => set({ goal })}
            disabled={disabled}
          />
          <Segmented
            label="分隊"
            value={o.teams ? 'on' : 'off'}
            options={[
              { value: 'off', label: '個人戰' },
              { value: 'on', label: '分兩隊' },
            ]}
            onChange={(v) => set({ teams: v === 'on' })}
            disabled={disabled}
          />
          <Segmented
            label="地圖"
            value={o.map}
            options={MAPS.map((label, value) => ({ value, label }))}
            onChange={(map) => set({ map })}
            disabled={disabled}
          />
        </>
      )}
    </PartyOptions>
  )
}

const TEAMS = ['紅隊', '藍隊']

function Score({ party, view }: { party: BParty; view: BallsView }) {
  return (
    <section>
      <h3 className="party-side-title">贏了幾回合（先到 {view.options.goal}）</h3>
      <Ranks
        party={party}
        winners={view.winners}
        rows={view.seats.map((s, seat) => ({
          seat,
          value: s.rounds,
          note: (
            <>
              {view.options.teams && `${TEAMS[s.team]} `}
              {s.kos > 0 && `淘汰 ${s.kos} 人`}
              {s.wins > 0 && ` 贏 ${s.wins} 局`}
              {!s.online && ' 離線'}
            </>
          ),
        }))}
      />
    </section>
  )
}

function Status({ party, view }: { party: BParty; view: BallsView }) {
  const name = (seat: number) => (seat === view.you ? '你' : (party.playerAt(seat)?.name ?? `座位 ${seat + 1}`))
  const mine = view.you === null ? null : view.seats[view.you]
  const alive = view.seats.filter((s) => s.alive)
  const left = view.options.teams
    ? `紅隊 ${alive.filter((s) => s.team === 0).length} 比 藍隊 ${alive.filter((s) => s.team === 1).length}`
    : `還剩 ${alive.length} 人`
  const side = (seats: number[]) =>
    view.options.teams && seats.length > 0 ? TEAMS[view.seats[seats[0]].team] : seats.map(name).join('、')
  let text = `第 ${view.round} 回合：${MAPS[view.map]}`
  let tone: 'ok' | 'danger' | 'accent' | undefined
  if (view.stage === 'play') {
    if (mine?.trap) {
      text = '困住了！'
      tone = 'danger'
    } else if (mine && !mine.alive) {
      text = `你出局了，${left}`
      tone = 'danger'
    } else text = left
  } else if (view.stage === 'over') {
    const won = view.champions
    text = won.length === 0 ? '同歸於盡，這回合不算' : `${side(won)}贏了第 ${view.round} 回合`
    tone = view.you !== null && won.includes(view.you) ? 'ok' : undefined
  } else if (view.stage === 'end') {
    text = `${side(view.winners)}贏了這局！`
    tone = view.you === null || view.winners.includes(view.you) ? 'ok' : 'danger'
  } else tone = 'accent'
  return (
    <StatusLine tone={tone}>
      {text}
      {view.stage === 'play' && view.tide && (
        <>
          ・<Tide key={`${view.round}-${view.tide[0]}`} ms={view.tide[0] - view.clock} />
        </>
      )}
    </StatusLine>
  )
}

/** 離漲潮還有幾秒；時間到換成「漲潮了！」 */
function Tide({ ms }: { ms: number }) {
  const [up, setUp] = useState(ms <= 0)
  useEffect(() => {
    const id = window.setTimeout(() => setUp(true), ms)
    return () => clearTimeout(id)
  }, [ms])
  return up ? (
    '漲潮了！'
  ) : (
    <>
      漲潮 <Countdown ms={ms} stamp={ms} />
    </>
  )
}

function Board({ party, view, play }: { party: BParty; view: BallsView; play: (s: Sound) => void }) {
  const { stage } = view
  const won = view.you === null || view.winners.includes(view.you)
  useEffect(() => {
    if (stage === 'end') play(won ? 'win' : 'lose')
    else if (stage === 'over') play('round')
  }, [stage, won, play])
  return (
    <div className="wb-board" ref={fitBox}>
      <Status party={party} view={view} />
      <Field party={party} view={view} play={play} />
      <Players party={party} view={view} />
    </div>
  )
}

const clock = () => performance.now()
const typing = (el: EventTarget | null) =>
  el instanceof HTMLElement && (el.isContentEditable || el.matches('input, textarea, select'))
const KEYS: Record<string, Dir> = {
  ArrowUp: 1,
  KeyW: 1,
  ArrowRight: 2,
  KeyD: 2,
  ArrowDown: 3,
  KeyS: 3,
  ArrowLeft: 4,
  KeyA: 4,
}

function Field({ party, view, play }: { party: BParty; view: BallsView; play: (s: Sound) => void }) {
  const [sync] = useState(() => new ClockSync())
  const [scene] = useState(() => new Scene(sync))
  const colors = useColors(COLORS)
  const [font] = useState(() => getComputedStyle(document.body).fontFamily)
  const [touch] = useState(() => window.matchMedia('(pointer: coarse)').matches)
  const { subscribe, act, connected } = party
  const [dir, setDir] = useState<Dir>(0)
  /** 按著的鍵和搖桿，後按的優先 */
  const held = useRef(new Map<string, Dir>())
  const me = view.you === null ? null : view.seats[view.you]
  const live = me !== null && (view.stage === 'ready' || view.stage === 'play')
  const seated = view.you !== null
  // 撿到道具只有事件，不會重送整個 view
  const [gear, setGear] = useState<{ view: BallsView; stats: Stats | null }>({ view, stats: me?.stats ?? null })
  if (gear.view !== view) setGear({ view, stats: me?.stats ?? null })

  const latest = useRef(view)
  useEffect(() => {
    latest.current = view
    sync.seed(view.clock, party.viewAt)
  })
  useEffect(
    () =>
      subscribe((event) => {
        if (event.type === 'pong') {
          sync.pong(event.t, event.clock)
          return
        }
        scene.event(event, clock(), play)
        if (event.type === 'take' && event.seat === latest.current.you) {
          setGear({ view: latest.current, stats: event.stats })
        }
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

  // 新的回合、斷線回來時伺服器的方向會歸零，按著的要再送一次
  const sending = live && connected
  useEffect(() => {
    if (!sending) return
    scene.steer(dir, clock())
    act({ type: 'move', dir })
  }, [dir, sending, view.round, view.stage, scene, act])

  const [press] = useState(() => (key: string, next: Dir) => {
    if (next === 0) held.current.delete(key)
    else {
      held.current.delete(key)
      held.current.set(key, next)
    }
    setDir([...held.current.values()].at(-1) ?? 0)
  })
  /** 放水球；困住的時候是掙扎一下 */
  const [drop] = useState(() => () => {
    scene.dropped(clock())
    act({ type: 'drop' })
  })
  useEffect(() => {
    if (!live) return
    const down = (e: KeyboardEvent) => {
      if (typing(e.target) || e.ctrlKey || e.metaKey || e.altKey) return
      const next = KEYS[e.code]
      if (next === undefined && e.code !== 'Space') return
      e.preventDefault()
      if (e.repeat) return
      if (next !== undefined) press(e.code, next)
      if (e.code === 'Space' || scene.trapped) drop()
    }
    const up = (e: KeyboardEvent) => {
      if (KEYS[e.code] !== undefined) press(e.code, 0)
      // 焦點在按鈕上時，放開空白鍵會變成按那顆按鈕
      else if (e.code === 'Space' && !typing(e.target)) e.preventDefault()
    }
    const keys = held.current
    const reset = () => {
      keys.clear()
      setDir(0)
    }
    window.addEventListener('keydown', down)
    window.addEventListener('keyup', up)
    window.addEventListener('blur', reset)
    return () => {
      window.removeEventListener('keydown', down)
      window.removeEventListener('keyup', up)
      window.removeEventListener('blur', reset)
      reset()
    }
  }, [live, press, drop, scene])

  const canvas = useStage((ctx, size, now, dt) => {
    scene.draw(ctx, size, {
      view,
      now,
      dt,
      names: view.seats.map((_, s) => party.playerAt(s)?.name ?? `座位 ${s + 1}`),
      colors,
      font,
      touch,
      play,
    })
  })

  const playing = live && me.alive
  return (
    <>
      <div className={playing ? 'wb-stage live' : 'wb-stage'}>
        <div className="wb-field party-canvas fit-grow">
          <canvas ref={canvas} role="img" aria-label="小鎮地圖：方向鍵走路，空白鍵放水球" />
        </div>
        <Stick dir={dir} onDir={(next) => press('stick', next)} onTouch={() => scene.trapped && drop()} />
        <button
          type="button"
          className={me?.trap ? 'wb-drop trapped' : 'wb-drop'}
          onPointerDown={(e) => {
            e.preventDefault()
            drop()
          }}
          onContextMenu={(e) => e.preventDefault()}
        >
          <span aria-hidden>{me?.trap ? '🫧' : '🎈'}</span>
          {me?.trap ? '掙脫！' : '放水球'}
        </button>
      </div>
      {gear.stats && <Gear stats={gear.stats} />}
    </>
  )
}

/** 搖桿：按下去的地方是中心，往哪邊拖就往哪邊走；拖太遠中心會跟著走，所以反方向也很快 */
function Stick({ dir, onDir, onTouch }: { dir: Dir; onDir: (dir: Dir) => void; onTouch: () => void }) {
  const grab = useRef<{ id: number; x: number; y: number; dir: Dir } | null>(null)
  const [knob, setKnob] = useState<[number, number]>([0, 0])
  const REACH = 32
  const move = (e: PointerEvent<HTMLDivElement>) => {
    const g = grab.current
    if (!g || g.id !== e.pointerId) return
    let [dx, dy] = [e.clientX - g.x, e.clientY - g.y]
    const far = Math.hypot(dx, dy)
    if (far > REACH) {
      const extra = 1 - REACH / far
      g.x += dx * extra
      g.y += dy * extra
      ;[dx, dy] = [e.clientX - g.x, e.clientY - g.y]
    }
    setKnob([dx, dy])
    const [ax, ay] = [Math.abs(dx), Math.abs(dy)]
    let next: Dir = g.dir
    if (far < 9) next = 0
    // 斜斜的時候維持原來的方向，免得在兩邊跳來跳去
    else if (ax > ay * 1.25 || (g.dir === 0 && ax >= ay)) next = dx > 0 ? 2 : 4
    else if (ay > ax * 1.25 || g.dir === 0) next = dy > 0 ? 3 : 1
    if (next !== g.dir) {
      g.dir = next
      onDir(next)
    }
  }
  const end = (e: PointerEvent<HTMLDivElement>) => {
    if (grab.current?.id !== e.pointerId) return
    grab.current = null
    setKnob([0, 0])
    onDir(0)
  }
  return (
    <div
      className="wb-pad"
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId)
        grab.current = { id: e.pointerId, x: e.clientX, y: e.clientY, dir: 0 }
        onTouch()
      }}
      onPointerMove={move}
      onPointerUp={end}
      onPointerCancel={end}
      onContextMenu={(e) => e.preventDefault()}
      aria-hidden
    >
      {([1, 2, 3, 4] as const).map((d) => (
        <i key={d} className={dir === d ? 'on' : undefined} />
      ))}
      <span style={{ '--x': `${knob[0]}px`, '--y': `${knob[1]}px` } as CSSProperties} />
    </div>
  )
}

function Gear({ stats: [count, range, shoes, kick, pins] }: { stats: Stats }) {
  const list = [
    { ...ITEMS[0], label: '水球', n: count },
    { ...ITEMS[1], label: '水柱', n: range },
    { ...ITEMS[2], label: '跑鞋', n: shoes },
    { ...ITEMS[3], label: '飛踢', n: kick },
    { ...ITEMS[4], label: '別針', n: pins },
  ]
  return (
    <ul className="wb-gear" aria-label="你的裝備">
      {list.map((g) => (
        <li key={g.label} className={g.n === 0 ? 'none' : undefined} title={g.label} aria-label={`${g.label} ${g.n}`}>
          <span aria-hidden>{g.icon}</span>
          <span aria-hidden>{g.label === '飛踢' ? (g.n ? '有' : '無') : g.n}</span>
        </li>
      ))}
    </ul>
  )
}

function Players({ party, view }: { party: BParty; view: BallsView }) {
  const over = view.stage === 'over' || view.stage === 'end'
  return (
    <ul className="party-chips wb-players" aria-label="大家贏了幾回合">
      {view.seats.map((s, seat) => {
        const cls = [
          seat === view.you && 'me',
          !s.alive && !over && 'out',
          over && view.champions.includes(seat) && 'won',
        ]
        const color = SEAT_COLORS[(view.options.teams ? s.team : seat) % 8]
        return (
          <li key={seat} className={cls.filter(Boolean).join(' ') || undefined} style={{ '--c': `var(--${color})` } as CSSProperties}>
            <i aria-hidden />
            <span>{party.playerAt(seat)?.name}</span>
            <b title={`贏了 ${s.rounds} 回合`}>{s.rounds}</b>
          </li>
        )
      })}
    </ul>
  )
}
