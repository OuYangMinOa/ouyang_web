import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router'
import { lobbyPath, useLobby } from '../lobby/useLobby'
import { progress } from '../raid/assets'
import { PartyNotice } from '../shared/Party'
import { SEAT_COLORS, useColors } from '../shared/stage'
import { load, save } from '../shared/storage'
import { useParty } from '../shared/useParty'
import { GolfGame, type HudFrame, type QualitySetting, type Signal } from './game'
import { Clock, Instruments, Scorecard, Sign } from './Hud'
import { MAPS, placeOf, worldOf } from './maps'
import { seatName } from './names'
import { Menu, Pause, Summary } from './Panels'
import { BACK, FRONT, verdict, type GolfParty, type MapId, type WorldId } from './types'
import './minigolf.css'

const coarse = () => window.matchMedia('(pointer: coarse)').matches
const canFullscreen = () => document.fullscreenEnabled === true

const typing = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))

/** 線條圖示：跟著文字的顏色 */
function Glyph({ d }: { d: string }) {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={d} />
    </svg>
  )
}
const LEFT = 'M15 5l-7 7 7 7'
const LIST = 'M4 6h16M4 12h16M4 18h16'
const CARD = 'M5 4h14v16H5zM5 9h14M10 9v11M14.5 9v11'

type Big = { id: number; title: string; sub: string }

export default function MiniGolf() {
  const navigate = useNavigate()
  const lobby = useLobby()
  const gameRef = useRef<GolfGame | null>(null)
  const frames = useRef<((f: HudFrame) => void) | null>(null)
  const [ready, setReady] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [got, setGot] = useState(0)
  /** 現在畫面上的場景；換場景的時候蓋著載入中 */
  const [shown, setShown] = useState<{ world: WorldId; holes: { name: string; tip?: string }[] } | null>(null)
  const [map, setMap] = useState<MapId>(() => MAPS.find((m) => m.id === load<string>('golf:map', 'frost'))?.id ?? 'frost')
  const [touch, setTouch] = useState(coarse)
  const [locked, setLocked] = useState(false)
  const [menu, setMenu] = useState(false)
  const [board, setBoard] = useState(false)
  const [chat, setChat] = useState(false)
  const [big, setBig] = useState<Big | null>(null)
  const [note, setNote] = useState<{ id: number; text: string; good: boolean; wide: boolean } | null>(null)
  /** 最後一洞的煙火正在放：成績表等幾毫秒再出來 */
  const [show, setShow] = useState<{ id: number; ms: number } | null>(null)
  const [focus, setFocus] = useState<number | null>(null)
  const [stale, setStale] = useState(false)
  const [sensitivity, setSensitivity] = useState(() => load('golf:sensitivity', 1))
  const [volume, setVolume] = useState(() => load('golf:volume', 0.7))
  const [quality, setQuality] = useState<QualitySetting>(() => load<QualitySetting>('golf:quality', 'auto'))
  const [free, setFree] = useState(() => load('golf:free', false))
  const [fullscreen, setFullscreen] = useState(false)
  const colors = useColors(SEAT_COLORS)
  const nextId = useRef(1)
  /** 自己開的房間：照先挑好的地圖改選項；`bots` 不是 null 就加電腦、直接開打 */
  const plan = useRef<{ map: MapId; bots: number | null; step: string } | null>(null)

  const party = useParty<GolfParty>('minigolf', {
    onEvent: (e) => {
      if (e?.type === 'pong') gameRef.current?.onPong(e.t, e.clock)
    },
  })
  const { room } = party
  const playing = room?.phase === 'playing' || room?.phase === 'results'
  const view = playing ? party.view : null
  const me = view?.you ?? null
  const live = view !== null && (view.stage === 'intro' || view.stage === 'play')
  const seat = me !== null && view ? view.seats[me] : null

  // 新的一洞：收掉上一洞的字
  const holeKey = view ? `${view.game}:${view.hole}` : ''
  const [lastHole, setLastHole] = useState(holeKey)
  /** 上一洞為止的訊息：在計分表旁邊看過了，不用再跳出來一次 */
  const [read, setRead] = useState(-1)
  if (lastHole !== holeKey) {
    setLastHole(holeKey)
    setRead(view?.hole ? (party.chat.at(-1)?.id ?? -1) : -1)
    setBig(null)
    setShow(null)
    setFocus(null)
    setBoard(false)
  }

  /** 畫面上說一句話。`wide`：直拿的手機上橫著放，不擠在右上角 */
  function say(text: string, good = false, wide = text.length > 9) {
    setNote({ id: nextId.current++, text, good, wide })
  }

  function onKey(code: string) {
    if (code === 'Escape' || code === 'KeyP') setMenu((m) => !m)
    else if (code === 'Tab') setBoard(true)
    else if (code === 'Enter' && !touch) setChat(true)
    else if (seat?.done && (code === 'ArrowLeft' || code === 'KeyA')) gameRef.current?.cycle(-1)
    else if (seat?.done && (code === 'ArrowRight' || code === 'KeyD')) gameRef.current?.cycle(1)
    else if (view?.stage === 'intro') gameRef.current?.skip()
  }

  const register = useCallback((draw: ((f: HudFrame) => void) | null) => {
    frames.current = draw
  }, [])

  /** 遊戲說發生了什麼事；內容每次畫完換成最新的 */
  const signal = useRef<(s: Signal) => void>(() => {})
  useEffect(() => {
    signal.current = (s) => {
      if (s.type === 'cup' && view) {
        const par = view.pars[view.hole]
        const n = s.seat === me ? (gameRef.current?.strokes(view) ?? 0) : view.seats[s.seat].strokes
        if (s.seat === me) setBig({ id: nextId.current++, title: verdict(Math.max(1, n), par), sub: `${Math.max(1, n)} 桿進洞` })
        else say(`${seatName(party, s.seat)} 進洞了`)
      } else if (s.type === 'lost') say(s.into ? `掉進${s.into}裡，放回原位` : '飛出球道，放回原位')
      else if (s.type === 'stale') setStale(true)
      else if (s.type === 'focus') setFocus(s.seat)
      else if (s.type === 'key') onKey(s.code)
      else if (s.type === 'show') setShow({ id: nextId.current++, ms: s.ms })
      else if (s.type === 'say') say(s.seat === undefined || s.seat === me ? s.text : `${seatName(party, s.seat)} ${s.text}`, s.good, true)
    }
  })

  // 建立遊戲：整個頁面只有一個 WebGL 畫面
  const mount = useCallback((host: HTMLDivElement | null) => {
    if (!host) return
    let game: GolfGame | null = null
    let gone = false
    try {
      game = new GolfGame(host, (s) => signal.current(s), (f) => frames.current?.(f))
    } catch (e) {
      console.error(e)
      setError('這個瀏覽器沒辦法顯示 3D 畫面（WebGL 沒有開啟或不支援），換個瀏覽器或更新顯示卡驅動程式再試試。')
      return
    }
    const made = game
    made.prepare().then(
      () => {
        if (gone) return
        gameRef.current = made
        setReady(true)
      },
      (e: unknown) => {
        console.error(e)
        if (!gone) setError('遊戲檔案下載不下來，檢查一下網路，再重新整理試試。')
      },
    )
    return () => {
      gone = true
      gameRef.current = null
      setReady(false)
      made.dispose()
    }
  }, [])

  useEffect(() => {
    if (ready) gameRef.current?.paint(SEAT_COLORS.map((c) => colors[c]))
  }, [ready, colors])

  // 背景（也是等一下要打的）場景
  const first = view ? view.list[view.hole] : room?.options.holes === BACK ? FRONT : 0
  const want = worldOf(room ? room.options.map : map, first)
  /** 從前半場走進後半場的那一洞：先看幾秒新的地方 */
  const moved = view !== null && view.hole > 0 && first >= FRONT && view.list[view.hole - 1] < FRONT
  useEffect(() => {
    const game = ready ? gameRef.current : null
    if (!game) return
    const tick = window.setInterval(() => setGot(Math.floor(progress() * 100)), 200)
    let old = false
    game.show(want).then(
      (done) => done && setShown({ world: want, holes: game.holes() }),
      (e: unknown) => {
        console.error(e)
        if (!old) setError('地圖下載不下來，檢查一下網路，再重新整理試試。')
      },
    )
    return () => {
      old = true
      window.clearInterval(tick)
    }
  }, [ready, want])

  const { act } = party
  useEffect(() => {
    const game = ready ? gameRef.current : null
    if (!game) return
    game.connect(act)
    game.sync(view, party.viewAt)
  }, [ready, act, view, party.viewAt])

  // 對時：剛進來密一點，之後每五秒一次
  const talking = ready && live && me !== null && party.connected
  useEffect(() => {
    if (!talking) return
    let n = 0
    let timer = 0
    const ping = () => {
      act({ type: 'ping', t: performance.now() })
      timer = window.setTimeout(ping, n++ < 5 ? 250 : 5000)
    }
    ping()
    return () => window.clearTimeout(timer)
  }, [talking, act])

  // 自己開的房間：先把選項改成挑好的地圖，再加電腦、開始（每一步等伺服器回了再做下一步）
  useEffect(() => {
    const p = plan.current
    if (!p || !party.connected || !room || !party.isHost) return
    if (room.phase !== 'lobby') {
      plan.current = null
      return
    }
    const once = (step: string, go: () => void) => {
      if (p.step === step) return
      p.step = step
      go()
    }
    if (room.options.map !== p.map) return once('map', () => party.setOptions({ ...room.options, map: p.map }))
    if (p.bots === null) {
      plan.current = null
      return
    }
    const bots = room.players.filter((x) => x.bot).length
    if (bots < p.bots) return once('bots', () => party.addBot(p.bots! - bots))
    plan.current = null
    party.start()
  }, [party, room])

  // 誰在操作滑鼠：打球的時候才接
  const hands = live && me !== null && !menu && !chat && shown?.world === want
  useEffect(() => {
    const game = ready ? gameRef.current : null
    if (!game) return
    game.hold(hands, live && !menu, free)
    if (hands && !touch) game.input.relock()
  }, [ready, hands, live, menu, free, touch])
  useEffect(() => {
    if (ready) gameRef.current?.setSensitivity(sensitivity)
  }, [ready, sensitivity])
  useEffect(() => {
    if (ready) gameRef.current?.sounds.setVolume(volume)
  }, [ready, volume])

  // 遊戲蓋住整個畫面：後面的網頁不要捲動
  useEffect(() => {
    const html = document.documentElement
    const before = html.style.overflow
    html.style.overflow = 'hidden'
    return () => {
      html.style.overflow = before
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => {})
    }
  }, [])

  useEffect(() => {
    const onTouch = () => setTouch(true)
    const onLock = () => setLocked(document.pointerLockElement !== null)
    const onFull = () => setFullscreen(document.fullscreenElement !== null)
    window.addEventListener('touchstart', onTouch, { once: true, passive: true })
    document.addEventListener('pointerlockchange', onLock)
    document.addEventListener('fullscreenchange', onFull)
    return () => {
      window.removeEventListener('touchstart', onTouch)
      document.removeEventListener('pointerlockchange', onLock)
      document.removeEventListener('fullscreenchange', onFull)
    }
  }, [])

  useEffect(() => {
    if (!big) return
    const t = window.setTimeout(() => setBig((b) => (b?.id === big.id ? null : b)), 3200)
    return () => window.clearTimeout(t)
  }, [big])
  useEffect(() => {
    if (!note) return
    const t = window.setTimeout(() => setNote((n) => (n?.id === note.id ? null : n)), 2600 + Math.max(0, note.text.length - 12) * 90)
    return () => window.clearTimeout(t)
  }, [note])
  useEffect(() => {
    if (!show) return
    const t = window.setTimeout(() => setShow((s) => (s?.id === show.id ? null : s)), show.ms)
    return () => window.clearTimeout(t)
  }, [show])

  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (typing(e.target) || e.repeat || gameRef.current?.input.active) return
      if ((e.code === 'Escape' || e.code === 'KeyP') && live) {
        e.preventDefault()
        setMenu((m) => !m)
      }
    }
    const up = (e: KeyboardEvent) => {
      if (e.code === 'Tab') setBoard(false)
    }
    window.addEventListener('keydown', down)
    window.addEventListener('keyup', up)
    return () => {
      window.removeEventListener('keydown', down)
      window.removeEventListener('keyup', up)
    }
  })

  function resume() {
    setMenu(false)
    gameRef.current?.sounds.unlock()
    if (!touch && me !== null) gameRef.current?.input.lock()
  }

  function open(bots: number | null) {
    gameRef.current?.sounds.unlock()
    plan.current = { map, bots, step: '' }
    void party.create()
  }

  function leave() {
    setMenu(false)
    plan.current = null
    party.leave()
  }

  function toggleFullscreen() {
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {})
    else void document.documentElement.requestFullscreen({ navigationUI: 'hide' }).catch(() => {})
  }

  const exitLabel = lobby.code ? '回到遊戲室' : '回到小遊戲'
  const course = view && shown?.world === want ? shown.holes[first % FRONT] : undefined
  const loading = !error && (!ready || shown?.world !== want)
  const askClick = hands && !loading && !touch && !free && !locked
  const watching = live && view !== null && (me === null || seat?.done === true) && focus !== null && focus !== me
  // 洞名的牌子也在左下角：牌子還在的時候只留一行
  const lines = party.chat.filter((l) => l.id > read).slice(view?.stage === 'intro' ? -1 : -3)

  return (
    <div className={`gf-root${touch ? ' touch' : ''}`}>
      <Stage mount={mount} game={gameRef} touch={touch} hands={hands} onPress={() => gameRef.current?.sounds.unlock()} />

      <div className="gf-top">
        <button
          type="button"
          className="gf-icon"
          onClick={() => {
            if (!party.code) navigate(lobby.code ? lobbyPath(lobby.code) : '/games')
            else if (!playing) leave()
            else setMenu(true)
          }}
          aria-label={!party.code ? exitLabel : playing ? '選單' : '離開房間'}
          title={!party.code ? exitLabel : playing ? '選單（Esc）' : '離開房間'}
        >
          <Glyph d={playing ? LIST : LEFT} />
        </button>
        {view && live && <Sign party={party} view={view} name={course?.name ?? ''} />}
        <div className="gf-top-end">
          {view && <Clock view={view} at={party.viewAt} />}
          {live && (
            <button type="button" className="gf-icon" onClick={() => setBoard((b) => !b)} aria-pressed={board} aria-label="計分卡" title="計分卡（按住 Tab）">
              <Glyph d={CARD} />
            </button>
          )}
        </div>
      </div>

      {view && live && !loading && (
        <Instruments party={party} view={view} touch={touch} register={register} onRail={(move) => gameRef.current?.input.railBy(move)} />
      )}

      {live && view?.stage === 'intro' && course && (
        <div className={`gf-intro${moved ? ' later' : ''}`} key={`hole ${holeKey}`}>
          <b>{first + 1}</b>
          <strong>{course.name}</strong>
          <span>標準桿 {view.pars[view.hole]}</span>
          {course.tip && <p>{course.tip.replace(/(\d) (?=\S)/g, '$1\u00a0')}</p>}
        </div>
      )}
      {live && view?.stage === 'intro' && moved && <Chapter key={`half ${holeKey}`} world={want} from={view.stageMs} />}
      {live && big && (
        <div className="gf-big" key={`big ${big.id}`} role="status">
          <strong>{big.title}</strong>
          <span>{big.sub}</span>
        </div>
      )}
      {live && note && (
        <div className={`gf-note${note.good ? ' good' : ''}${note.wide ? ' wide' : ''}`} key={`note ${note.id}`} role="status">
          {note.text}
        </div>
      )}
      {watching && view && (
        <div className="gf-sign gf-watch">
          <button type="button" className="gf-icon" onClick={() => gameRef.current?.cycle(-1)} aria-label="看上一個人">
            <Glyph d={LEFT} />
          </button>
          <span>
            正在看 <strong>{seatName(party, focus)}</strong>
          </span>
          <button type="button" className="gf-icon flip" onClick={() => gameRef.current?.cycle(1)} aria-label="看下一個人">
            <Glyph d={LEFT} />
          </button>
        </div>
      )}

      {live && !menu && (
        <div className="gf-feed" aria-live="polite">
          {lines.map((l) => (
            <p key={l.id} className={l.tone ?? ''}>
              {l.name && <b>{l.name}</b>} {l.text}
            </p>
          ))}
          {chat && <ChatLine onSay={(t) => party.say(t)} onClose={() => setChat(false)} />}
        </div>
      )}

      {askClick && (
        <button type="button" className="gf-click" onClick={() => resume()}>
          <strong>點一下開始打</strong>
          <span>移動滑鼠瞄準，按住左鍵往後拉，放開打出去；拉的時候左右移也能調方向</span>
        </button>
      )}

      {live && board && view && (
        <div className="gf-layer gf-center gf-peek" onClick={() => setBoard(false)}>
          <div className="gf-panel gf-summary">
            <Scorecard party={party} view={view} />
          </div>
        </div>
      )}

      {!playing && (
        <div className="gf-layer gf-side">
          <div className="gf-panel" onPointerDown={() => gameRef.current?.sounds.unlock()}>
            <h1>迷你高爾夫</h1>
            {error ? (
              <p className="error">{error}</p>
            ) : (
              <Menu
                party={party}
                touch={touch}
                map={map}
                onMap={(m) => {
                  setMap(m)
                  save('golf:map', m)
                }}
                onOpen={open}
              />
            )}
          </div>
        </div>
      )}

      {view && (view.stage === 'hole' || (view.stage === 'end' && !show)) && <Summary party={party} view={view} onLeave={leave} />}

      {menu && playing && (
        <Pause
          party={party}
          touch={touch}
          sensitivity={sensitivity}
          onSensitivity={(v) => {
            setSensitivity(v)
            save('golf:sensitivity', v)
          }}
          quality={quality}
          onQuality={(q) => {
            setQuality(q)
            gameRef.current?.setQuality(q)
          }}
          volume={volume}
          onVolume={(v) => {
            setVolume(v)
            save('golf:volume', v)
          }}
          free={free}
          onFree={(v) => {
            setFree(v)
            save('golf:free', v)
          }}
          fullscreen={canFullscreen() ? fullscreen : null}
          onFullscreen={toggleFullscreen}
          onResume={resume}
          onLeave={leave}
        />
      )}

      {playing && <PartyNotice party={party} />}
      {playing && (party.error !== null || !party.connected) && (
        <div className="gf-note warn" role="alert">
          {party.error ?? '連線中斷，重新連線中…'}
        </div>
      )}
      {stale && (
        <div className="gf-layer gf-center">
          <div className="gf-panel">
            <h2>遊戲更新了</h2>
            <p>這個分頁還是舊的版本，重新整理之後會接著打。</p>
            <button type="button" onClick={() => window.location.reload()}>
              重新整理
            </button>
          </div>
        </div>
      )}
      {loading && (
        <div className={`gf-loading${shown === null ? '' : ' swap'}`} role="status">
          <strong>{placeOf(want).name}</strong>
          <span>
            載入中 <b>{got}%</b>
          </span>
        </div>
      )}
      {error && playing && <div className="gf-loading">{error}</div>}
    </div>
  )
}

/** 3D 畫面，還有觸控的轉視角、兩指縮放 */
function Stage({
  mount,
  game,
  touch,
  hands,
  onPress,
}: {
  mount: (host: HTMLDivElement | null) => void | (() => void)
  game: { current: GolfGame | null }
  touch: boolean
  hands: boolean
  onPress: () => void
}) {
  const fingers = useRef(new Map<number, { x: number; y: number }>())
  return (
    <div
      className="gf-view"
      ref={mount}
      onClick={() => {
        onPress()
        if (hands && !touch) game.current?.input.lock()
      }}
      onPointerDown={(e) => {
        if (e.pointerType === 'mouse') return
        onPress()
        game.current?.skip()
        fingers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
        e.currentTarget.setPointerCapture(e.pointerId)
      }}
      onPointerMove={(e) => {
        const all = fingers.current
        const old = all.get(e.pointerId)
        if (!old || !hands) return
        const now = { x: e.clientX, y: e.clientY }
        if (all.size === 1) game.current?.input.touchLook(now.x - old.x, now.y - old.y)
        else {
          const other = [...all].find(([id]) => id !== e.pointerId)?.[1]
          if (other) game.current?.input.pinch(Math.hypot(old.x - other.x, old.y - other.y) / Math.max(1, Math.hypot(now.x - other.x, now.y - other.y)))
        }
        all.set(e.pointerId, now)
      }}
      onPointerUp={(e) => fingers.current.delete(e.pointerId)}
      onPointerCancel={(e) => fingers.current.delete(e.pointerId)}
    />
  )
}

/** 走進後半場：新的地方叫什麼。`from`：這一段已經過了幾毫秒（中途重新整理的人） */
function Chapter({ world, from }: { world: WorldId; from: number }) {
  const [delay] = useState(from)
  const { name, line } = placeOf(world)
  return (
    <div className="gf-chapter" role="status" style={{ animationDelay: `${-delay}ms` }}>
      <span>後半場</span>
      <strong>{name}</strong>
      <p>{line}</p>
    </div>
  )
}

/** 打球的時候按 Enter 說一句話 */
function ChatLine({ onSay, onClose }: { onSay: (text: string) => void; onClose: () => void }) {
  const [text, setText] = useState('')
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (text.trim()) onSay(text.trim())
    onClose()
  }
  return (
    <form onSubmit={submit}>
      <input autoFocus value={text} maxLength={200} onChange={(e) => setText(e.target.value)} onBlur={onClose} onKeyDown={(e) => e.key === 'Escape' && onClose()} placeholder="說點什麼，按 Enter 送出" aria-label="聊天" />
    </form>
  )
}
