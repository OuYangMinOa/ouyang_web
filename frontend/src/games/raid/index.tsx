import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { lobbyPath, useLobby } from '../lobby/useLobby'
import { load, save } from '../shared/storage'
import { useParty } from '../shared/useParty'
import { progress } from './assets'
import { CAM_DIST, RaidGame, type GameEvent, type HudFrame, type Phase, type QualitySetting } from './game'
import { loadHeroes } from './heroes'
import { loadMagic } from './magic'
import { Hud } from './Hud'
import { seatName, type RaidParty } from './online'
import { ClassSelect, DummyTools, OnlineMenu, PauseMenu, Results, Scoreboard } from './Panels'
import { CLASS_IDS, CLASSES, classOf, FOE_IDS, FOES, type ClassId, type Foe } from './spec'
import { TouchControls } from './Touch'
import './raid.css'

const isCoarse = () => typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches
const canFullscreen = () => typeof document !== 'undefined' && document.fullscreenEnabled === true

function typing(target: EventTarget | null) {
  return target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))
}

type Banner = { title: string; sub: string; tone: 'danger' | 'good'; id: number }
/** 大招的字卡：誰（自己是 null）放了哪個流派的哪一招；隊友的那張接在隊伍名單下面（`top` 是量到的位置） */
type UltCard = { cls: ClassId; name: string; who: string | null; top: number | null; id: number }
/** 大招的字卡留多久（毫秒，和 raid.css 的動畫一樣長） */
const ULT_CARD = 1700
/** 結尾最多等多久（毫秒）：正常六秒左右就演完了 */
const FINALE_LIMIT = 15_000

export default function Raid() {
  const navigate = useNavigate()
  const lobby = useLobby()
  const gameRef = useRef<RaidGame | null>(null)
  const frames = useRef<((f: HudFrame) => void) | null>(null)
  /** 3D 畫面做好了沒（做好之前蓋著「載入中」；底下用到遊戲的 effect 等它好了再跑一次） */
  const [ready, setReady] = useState(false)
  /** 場景蓋好了、檔案還沒到齊：下載到百分之幾 */
  const [got, setGot] = useState<number | null>(null)
  const [phase, setPhase] = useState<Phase>('preview')
  const [countdown, setCountdown] = useState<number | null>(null)
  const [toast, setToast] = useState<{ text: string; id: number } | null>(null)
  const [banner, setBanner] = useState<Banner | null>(null)
  const [ult, setUlt] = useState<UltCard | null>(null)
  /** 正在運鏡（開場、結尾）：儀表收起來、上下加黑邊 */
  const [cine, setCine] = useState(false)
  /** 結尾的大字；結尾演完了沒（演完才出結算面板） */
  const [title, setTitle] = useState<{ title: string; sub: string; won: boolean } | null>(null)
  const [finale, setFinale] = useState(false)
  const rootRef = useRef<HTMLDivElement | null>(null)
  const [menu, setMenu] = useState(false)
  const [board, setBoard] = useState(false)
  const [pointer, setPointer] = useState(false)
  const [focusSeat, setFocusSeat] = useState<number | null>(null)
  const [canRevive, setCanRevive] = useState(false)
  const [touch, setTouch] = useState(isCoarse)
  const [sound, setSound] = useState(() => load('raid:sound', true))
  const [sensitivity, setSensitivity] = useState(() => load('raid:sensitivity', 1))
  /** 平常鏡頭離角色幾公尺（滾輪、兩指縮放、選單的滑桿都是調這個） */
  const [zoom, setZoom] = useState(() => load('raid:zoom', CAM_DIST))
  const [quality, setQuality] = useState<QualitySetting>(() => load<QualitySetting>('raid:quality', 'auto'))
  const [fullscreen, setFullscreen] = useState(false)
  const [error, setError] = useState<string | null>(null)
  /**
   * 自己開了房間：把選項改成先挑好的首領。按的是「單人挑戰」「帶電腦隊友」「木樁練習」的話再加電腦、直接開始
   * （不影響畫面，用 ref 記）
   */
  const practice = useRef<{ foe: Foe; bots: number; dummy: boolean; go: boolean } | null>(null)
  /** 還沒進房間時挑的首領 */
  const [foe, setFoe] = useState<Foe>(() => FOE_IDS.find((id) => id === load<string>('raid:foe', 'colossus')) ?? 'colossus')
  /** 參商的模型：有人選了才下載 */
  const [twins, setTwins] = useState<'none' | 'loading' | 'ready' | 'failed'>('none')
  /** 手把的選單鍵要做的事（遊戲那邊每一格讀手把，按下去時叫這個；內容每次畫完換成最新的） */
  const padMenu = useRef(() => {})
  /** 沒有座位時自己選了要看的那一局 */
  const [watchGame, setWatchGame] = useState<number | null>(null)

  const register = useCallback((draw: ((f: HudFrame) => void) | null) => {
    frames.current = draw
  }, [])

  const party = useParty<RaidParty>('raid', {
    onEvent: (e) => {
      if (e) gameRef.current?.onEvent(e)
    },
  })
  const view = party.view
  const room = party.room

  const playing = room?.phase === 'playing' || room?.phase === 'results'
  const selecting = room?.phase === 'playing' && view !== null && view.select !== null && !view.ended
  const seated = view !== null && view.you !== null
  // 在大廳就選了觀戰的人，開打後直接看；中途才進房間的人要自己按「觀戰」
  const wantsWatch = party.me?.watching === true
  const battle = playing && view !== null && view.select === null && (seated || wantsWatch || watchGame === view.game)
  const screen: 'menu' | 'select' | 'battle' = selecting ? 'select' : battle ? 'battle' : 'menu'
  const ended = battle && view?.ended === true
  /** 畫面上的是哪一隻；模型還沒到的話先放巨像（對戰就等它） */
  const foeNow: Foe = view && screen !== 'menu' ? view.foe : room ? room.options.boss : foe
  const foeReady = foeNow !== 'twins' || twins === 'ready'
  const foeShown: Foe = foeReady ? foeNow : 'colossus'
  const needTwins = foeNow === 'twins' || room?.options.boss === 'twins'
  /** 木樁練習，而且自己在場上：可以換流派、把冷卻歸零 */
  const dummyPlay = battle && !ended && view?.dummy === true && view.you !== null
  // 斷線的人角色還站在場上（會被打倒、可以救），名字後面註明一下
  const names = view ? view.players.map((_, s) => seatName(party, s) + (party.playerAt(s)?.online === false ? '（離線）' : '')) : []
  const namesKey = names.join('\n')

  // 建立遊戲：整個頁面只有一個 WebGL 畫面
  const mountGame = useCallback((host: HTMLDivElement | null) => {
    if (!host) return
    let nextId = 0
    const onEvent = (e: GameEvent) => {
      switch (e.type) {
        case 'phase':
          setPhase(e.phase)
          break
        case 'countdown':
          setCountdown(e.n)
          if (e.n === 0) window.setTimeout(() => setCountdown((n) => (n === 0 ? null : n)), 1100)
          break
        case 'toast':
          setToast({ text: e.text, id: ++nextId })
          break
        case 'banner':
          setBanner({ title: e.title, sub: e.sub, tone: e.tone, id: ++nextId })
          break
        case 'ult': {
          // 隊伍名單的高度看幾個人、螢幕多寬，量它現在的下緣
          let top: number | null = null
          const root = rootRef.current
          const list = root?.querySelector('.raid-party')
          if (e.who && root && list) top = Math.round(list.getBoundingClientRect().bottom - root.getBoundingClientRect().top + 8)
          setUlt({ cls: e.cls, name: e.name, who: e.who, top, id: ++nextId })
          break
        }
        case 'pad':
          padMenu.current()
          break
        case 'focus':
          setFocusSeat(e.seat)
          break
        case 'revive':
          setCanRevive(e.can)
          break
        case 'cine':
          setCine(e.on)
          break
        case 'title':
          setTitle({ title: e.title, sub: e.sub, won: e.won })
          break
        case 'finale':
          setTitle(null)
          setFinale(true)
          break
        case 'zoom':
          setZoom(e.dist)
          save('raid:zoom', Math.round(e.dist * 10) / 10)
          break
      }
    }
    let game: RaidGame | null = null
    let frame = 0
    let tick = 0
    let gone = false
    /** 等現在的畫面真的畫出來（隔兩格）：接下來那一步會讓整個頁面停住一兩秒 */
    const painted = () =>
      new Promise<void>((next) => {
        frame = requestAnimationFrame(() => {
          frame = requestAnimationFrame(() => next())
        })
      })
    const start = async () => {
      // 蓋場景、編譯著色器要好幾秒，其中一半用不到下載的檔案：跟下載同時做，網路慢的人少等一點
      const files = Promise.all([loadHeroes(), loadMagic()]).then(
        () => true,
        () => false,
      )
      await painted()
      const made = new RaidGame(host, onEvent, (f) => frames.current?.(f), load('raid:sound', true), load<QualitySetting>('raid:quality', 'auto'))
      game = made
      tick = window.setInterval(() => setGot(Math.floor(progress() * 100)), 200)
      const complete = await files
      window.clearInterval(tick)
      if (gone) return
      if (!complete) {
        setError('角色和特效的檔案下載不下來，檢查一下網路，再重新整理試試。')
        return
      }
      setGot(null)
      await painted()
      made.begin()
      made.setSensitivity(load('raid:sensitivity', 1))
      made.setZoom(load('raid:zoom', CAM_DIST))
      made.touch = isCoarse()
      gameRef.current = made
      setReady(true)
    }
    start().catch((e: unknown) => {
      console.error(e)
      if (!gone) setError('這個瀏覽器沒辦法顯示 3D 畫面（WebGL 沒有開啟或不支援），換個瀏覽器或更新顯示卡驅動程式再試試。')
    })
    return () => {
      gone = true
      // 還在等畫面的話，取消之後 `start` 就停在那裡，不會再往下做
      cancelAnimationFrame(frame)
      window.clearInterval(tick)
      game?.dispose()
      gameRef.current = null
    }
  }, [])

  // 參商的模型：挑了祂們、或房間選了祂們就先下載，開打時才不用等
  useEffect(() => {
    const game = ready ? gameRef.current : null
    if (!game || !needTwins || twins !== 'none') return
    setTwins('loading')
    game.prepare().then(
      () => setTwins('ready'),
      (e: unknown) => {
        console.error(e)
        setTwins('failed')
      },
    )
  }, [ready, needTwins, twins])

  // 畫面切換：選單的背景是四個流派圍著首領、選流派時是自己的角色
  const myClass: ClassId = classOf(view && view.you !== null ? view.players[view.you]?.cls : null)
  useEffect(() => {
    const game = ready ? gameRef.current : null
    if (!game) return
    if (screen === 'menu') game.preview(foeShown)
    else if (screen === 'select') game.showroom(myClass, foeShown)
  }, [ready, screen, myClass, foeShown])

  // 選單、選流派：場景畫在面板右邊空出來的那一塊（窄螢幕面板蓋滿整個畫面，就不移）
  useEffect(() => {
    const game = ready ? gameRef.current : null
    if (!game) return
    if (screen === 'battle') {
      game.setStage(null)
      return
    }
    const measure = () => {
      const panel = document.querySelector('.raid-side .raid-panel')
      const right = panel ? panel.getBoundingClientRect().right : 0
      const w = window.innerWidth
      game.setStage(w - right > 260 ? { x: right, w: w - right } : null)
    }
    measure()
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [ready, screen])

  // 開局：選完流派、收到新的一局（或重新整理後接著打、選了觀戰）
  const startedGame = useRef<number | null>(null)
  useEffect(() => {
    const game = ready ? gameRef.current : null
    if (!game || !view || screen !== 'battle' || !foeReady) {
      if (screen !== 'battle') startedGame.current = null
      return
    }
    if (startedGame.current === view.game) return
    startedGame.current = view.game
    setMenu(false)
    setBoard(false)
    setCountdown(null)
    setBanner(null)
    setUlt(null)
    setToast(null)
    setTitle(null)
    setFinale(false)
    setCanRevive(false)
    game.unlockAudio()
    game.start(
      { view, viewAt: party.viewAt, names: namesKey.split('\n') },
      {
        state: (d) => party.act({ type: 'state', d }),
        cast: (c) => party.act({ type: 'cast', ...c }),
        hits: (hits) => party.act({ type: 'hit', hits }),
        ping: (t) => party.act({ type: 'ping', t }),
        reset: () => party.act({ type: 'reset' }),
      },
    )
    if (view.you !== null && !view.ended && !isCoarse()) game.lockPointer()
  }, [ready, screen, view, party, namesKey, foeReady])

  // view 變了：血量、誰倒下、首領的招式和地上的預告；結算了就停下來
  useEffect(() => {
    const game = ready ? gameRef.current : null
    if (!game || !view || screen !== 'battle' || startedGame.current !== view.game) return
    game.sync(view, party.viewAt, namesKey.split('\n'))
  }, [ready, screen, view, party.viewAt, namesKey])

  // 自己開的房間：先改成挑好的首領；單人挑戰、帶電腦隊友、木樁練習再接著加電腦、按開始（每一步等伺服器回了再做下一步）
  const asked = useRef<'options' | 'bots' | null>(null)
  useEffect(() => {
    const want = practice.current
    if (want === null || !party.connected || !room || !party.isHost) return
    if (room.phase !== 'lobby') {
      practice.current = null
      return
    }
    if (!!room.options.dummy !== want.dummy || room.options.boss !== want.foe) {
      if (asked.current !== 'options') {
        asked.current = 'options'
        party.setOptions({ ...room.options, boss: want.foe, dummy: want.dummy })
      }
      return
    }
    if (!want.go) {
      asked.current = null
      practice.current = null
      return
    }
    const bots = room.players.filter((p) => p.bot).length
    if (bots < want.bots) {
      if (asked.current !== 'bots') {
        asked.current = 'bots'
        party.addBot(want.bots - bots)
      }
      return
    }
    asked.current = null
    practice.current = null
    party.start()
  }, [party, room])

  // 遊戲蓋住整個畫面：後面的網頁不要捲動
  useEffect(() => {
    const html = document.documentElement
    const prev = html.style.overflow
    html.style.overflow = 'hidden'
    return () => {
      html.style.overflow = prev
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => {})
    }
  }, [])

  // 第一次摸到螢幕就換成觸控版面
  useEffect(() => {
    const onTouch = () => {
      setTouch(true)
      if (gameRef.current) gameRef.current.touch = true
    }
    window.addEventListener('touchstart', onTouch, { once: true, passive: true })
    return () => window.removeEventListener('touchstart', onTouch)
  }, [])

  useEffect(() => {
    const onLock = () => setPointer(document.pointerLockElement !== null)
    const onFull = () => setFullscreen(!!document.fullscreenElement)
    document.addEventListener('pointerlockchange', onLock)
    document.addEventListener('fullscreenchange', onFull)
    return () => {
      document.removeEventListener('pointerlockchange', onLock)
      document.removeEventListener('fullscreenchange', onFull)
    }
  }, [])

  // 結尾演完遊戲會說一聲；分頁在背景時畫面不會動，等太久就直接出結算面板
  useEffect(() => {
    if (!ended) return
    const timer = window.setTimeout(() => setFinale(true), FINALE_LIMIT)
    return () => window.clearTimeout(timer)
  }, [ended])

  // 打開選單時放開所有按鍵
  useEffect(() => {
    if (ready) gameRef.current?.setHold(menu)
  }, [ready, menu])

  useEffect(() => {
    // Esc、P、手把的選單鍵：開關選單。選單開著時游標是放開的，關掉時順便鎖回去（瀏覽器不讓鎖的話，等玩家點一下畫面）
    const toggleMenu = () => {
      if (screen !== 'battle' || ended) return
      if (menu) resume()
      else setMenu(true)
    }
    padMenu.current = toggleMenu
    const down = (e: KeyboardEvent) => {
      if (typing(e.target)) return
      if (e.code === 'Tab' && screen === 'battle') {
        e.preventDefault()
        setBoard(true)
        return
      }
      if (e.repeat) return
      // 運鏡的時候按什麼都是跳過（Esc、靜音照原本的用）
      if (cine && !['Escape', 'KeyP', 'KeyM'].includes(e.code)) gameRef.current?.skip()
      switch (e.code) {
        case 'Escape':
        case 'KeyP':
          if (screen === 'battle' && !ended) {
            e.preventDefault()
            toggleMenu()
          }
          break
        case 'KeyM':
          toggleSound()
          break
        case 'KeyT':
          // 木樁練習：冷卻歸零
          if (dummyPlay && !menu) gameRef.current?.resetCooldowns()
          break
        case 'Digit1':
        case 'Digit2':
        case 'Digit3':
        case 'Digit4':
          // 木樁練習：直接換流派
          if (dummyPlay && !menu) swapClass(CLASS_IDS[Number(e.code.slice(5)) - 1])
          break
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

  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => setToast((t) => (t?.id === toast.id ? null : t)), 2600)
    return () => window.clearTimeout(timer)
  }, [toast])

  useEffect(() => {
    if (!banner) return
    const timer = window.setTimeout(() => setBanner((b) => (b?.id === banner.id ? null : b)), 2800)
    return () => window.clearTimeout(timer)
  }, [banner])

  useEffect(() => {
    if (!ult) return
    const timer = window.setTimeout(() => setUlt((u) => (u?.id === ult.id ? null : u)), ULT_CARD)
    return () => window.clearTimeout(timer)
  }, [ult])

  function toggleSound() {
    gameRef.current?.unlockAudio()
    setSound((on) => {
      save('raid:sound', !on)
      gameRef.current?.setSound(!on)
      return !on
    })
  }

  function changeSensitivity(v: number) {
    setSensitivity(v)
    save('raid:sensitivity', v)
    gameRef.current?.setSensitivity(v)
  }

  function changeZoom(v: number) {
    setZoom(v)
    save('raid:zoom', v)
    gameRef.current?.setZoom(v)
  }

  function changeQuality(q: QualitySetting) {
    setQuality(q)
    save('raid:quality', q)
    gameRef.current?.setQuality(q)
  }

  function toggleFullscreen() {
    if (!canFullscreen()) return
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {})
    else void document.documentElement.requestFullscreen({ navigationUI: 'hide' }).catch(() => {})
  }

  function resume() {
    setMenu(false)
    gameRef.current?.unlockAudio()
    // 觀戰的人不用鎖游標（鏡頭是跟著別人的）
    if (!touch && view && view.you !== null) gameRef.current?.lockPointer()
  }

  function leaveRoom() {
    setMenu(false)
    setWatchGame(null)
    party.leave()
  }

  /** 離開遊戲：從遊戲室來的回遊戲室 */
  function exit() {
    navigate(lobby.code ? lobbyPath(lobby.code) : '/games')
  }

  /** 開房間；`go` 是開好了馬上開打 */
  function openRoom(bots: number, dummy: boolean, go: boolean) {
    gameRef.current?.unlockAudio()
    asked.current = null
    practice.current = { foe, bots, dummy, go }
    return party.create()
  }

  function pickFoe(next: Foe) {
    setFoe(next)
    save('raid:foe', next)
  }

  /** 木樁練習：開打後換流派（伺服器換好了會送新的 view 過來） */
  function swapClass(cls: ClassId) {
    if (view && view.you !== null && view.players[view.you]?.cls !== cls) party.act({ type: 'class', class: cls })
  }

  const inBattle = screen === 'battle' && view !== null
  const me = view?.you ?? null
  const meDown = view && me !== null ? view.players[me]?.down === true : false
  const live = inBattle && !ended && (phase === 'battle' || phase === 'countdown')
  const showClick = live && me !== null && !touch && !pointer && !menu && !cine
  const exitLabel = lobby.code ? '回到遊戲室' : '回到小遊戲'

  return (
    <div
      className={`raid-root${touch ? ' touch' : ''}${cine ? ' cine' : ''}`}
      ref={rootRef}
      onPointerDown={(e) => {
        // 運鏡的時候點一下畫面就跳過；上面那一排按鈕照原本的用
        if (cine && !(e.target instanceof Element && e.target.closest('.raid-top'))) gameRef.current?.skip()
      }}
    >
      <div
        className="raid-view"
        ref={mountGame}
        onClick={() => {
          gameRef.current?.unlockAudio()
          if (live && me !== null && !touch && !menu) gameRef.current?.lockPointer()
        }}
      />

      {inBattle && <Hud register={register} names={names} foe={view.foe} touch={touch} watching={me === null} dummy={view.dummy === true} />}

      <div className="raid-top">
        <div className="raid-top-start">
          <button
            type="button"
            className="raid-icon"
            onClick={() => {
              if (screen === 'menu') exit()
              else if (window.confirm('離開這個房間？')) leaveRoom()
            }}
            aria-label={screen === 'menu' ? exitLabel : '離開房間'}
            title={screen === 'menu' ? exitLabel : '離開房間'}
          >
            ←
          </button>
          {inBattle && me === null && <div className="raid-chip">觀戰中</div>}
        </div>
        <div className="raid-top-end">
          {live && (
            <button type="button" className="raid-icon" onClick={() => setMenu(true)} aria-label="選單" title="選單（Esc）">
              ☰
            </button>
          )}
          {inBattle && !ended && (
            <button
              type="button"
              className={`raid-icon${board ? ' on' : ''}`}
              onClick={() => setBoard((b) => !b)}
              aria-pressed={board}
              aria-label="戰況"
              title="戰況（按住 Tab）"
            >
              📋
            </button>
          )}
          <button
            type="button"
            className="raid-icon"
            onClick={toggleSound}
            aria-pressed={sound}
            aria-label={sound ? '關掉音效' : '打開音效'}
            title={sound ? '關掉音效（M）' : '打開音效（M）'}
          >
            {sound ? '🔊' : '🔇'}
          </button>
          {canFullscreen() && (
            <button
              type="button"
              className="raid-icon"
              onClick={toggleFullscreen}
              aria-pressed={fullscreen}
              aria-label={fullscreen ? '離開全螢幕' : '全螢幕'}
              title={fullscreen ? '離開全螢幕' : '全螢幕'}
            >
              {fullscreen ? '🗗' : '⛶'}
            </button>
          )}
        </div>
      </div>

      {inBattle && me === null && focusSeat !== null && !ended && (
        <div className="raid-chip raid-watch">
          <span>
            觀戰：<strong>{names[focusSeat] ?? ''}</strong>
          </span>
          <button type="button" className="secondary" onClick={() => setFocusSeat(gameRef.current?.cycleFocus() ?? focusSeat)}>
            換人
          </button>
        </div>
      )}

      {inBattle && <div className={`raid-bars${ended ? '' : ' open'}`} aria-hidden="true" />}
      {inBattle && cine && <div className="raid-skip">{touch ? '點一下跳過' : '按任意鍵跳過'}</div>}
      {ended && title && (
        <div className={`raid-intro${title.won ? ' won' : ' lost'}`} role="status">
          <strong>{title.title}</strong>
          <span>{title.sub}</span>
        </div>
      )}

      {inBattle && !ended && countdown !== null && (
        <div className="raid-countdown" key={countdown} role="status">
          {countdown === 0 ? '開戰！' : countdown}
        </div>
      )}
      {inBattle && !ended && phase === 'countdown' && countdown === null && (
        <div className={`raid-intro${cine ? '' : ' high'}`} key={cine ? 'low' : 'high'} role="status">
          <strong>{FOES[view.foe].name}</strong>
          <span>{view.dummy ? '木樁練習：不會出招、打不死' : FOES[view.foe].intro}</span>
        </div>
      )}
      {inBattle && !ended && banner && (
        <div className={`raid-banner ${banner.tone}`} key={banner.id} role="status">
          <strong>{banner.title}</strong>
          <span>{banner.sub}</span>
        </div>
      )}
      {inBattle && !ended && ult && (
        <div className={`raid-ult ${ult.cls}${ult.who ? ' other' : ''}`} key={ult.id} role="status" style={ult.top !== null ? { top: ult.top } : undefined}>
          <span className="raid-ult-band" aria-hidden="true" />
          <strong>{ult.name}</strong>
          <span className="raid-ult-sub">{ult.who ? `${ult.who}・大招` : `${CLASSES[ult.cls].name}・大招`}</span>
        </div>
      )}
      {inBattle && !ended && toast && (
        <div className="raid-toast raid-chip" key={toast.id} role="status">
          {toast.text}
        </div>
      )}
      {inBattle && phase === 'countdown' && me !== null && !ended && !cine && (
        <div className="raid-chip raid-ready-note">開打前可以先走動、熟悉操作；{touch ? '按住右下的按鈕施法' : '左鍵施法、Shift 衝刺、空白鍵跳'}</div>
      )}

      {showClick && (
        <button type="button" className="raid-click" onClick={() => gameRef.current?.lockPointer()}>
          <strong>點一下開始操作</strong>
          <span>滑鼠瞄準、左鍵施法；按 Esc 叫出選單</span>
        </button>
      )}

      {live && touch && !menu && me !== null && !meDown && (
        <TouchControls game={gameRef.current} cls={myClass} canRevive={canRevive} onReset={dummyPlay ? () => gameRef.current?.resetCooldowns() : undefined} />
      )}

      {inBattle && board && view && !ended && (
        <div className="raid-layer raid-center raid-board-layer" onClick={() => setBoard(false)}>
          <div className="raid-panel raid-board-panel">
            <h2>戰況</h2>
            <Scoreboard party={party} view={view} />
          </div>
        </div>
      )}

      {screen === 'menu' && (
        <div className="raid-layer raid-side raid-menu">
          <div className="raid-panel" onClick={() => gameRef.current?.unlockAudio()}>
            <h1 className="raid-title">
              <span aria-hidden="true">🌌</span> 星穹討伐
            </h1>
            {error ? (
              <p className="error">{error}</p>
            ) : (
              <OnlineMenu
                party={party}
                touch={touch}
                foe={foe}
                onFoe={pickFoe}
                onCreate={() => openRoom(0, false, false)}
                onPractice={(bots, dummy = false) => void openRoom(bots, dummy, true)}
                onWatch={() => {
                  gameRef.current?.unlockAudio()
                  if (view) setWatchGame(view.game)
                }}
              />
            )}
          </div>
        </div>
      )}

      {screen === 'select' && view && (
        <div className="raid-side">
          <ClassSelect party={party} view={view} touch={touch} onLeave={leaveRoom} />
        </div>
      )}

      {menu && live && (
        <PauseMenu
          party={party}
          touch={touch}
          sensitivity={sensitivity}
          onSensitivity={changeSensitivity}
          zoom={zoom}
          onZoom={changeZoom}
          quality={quality}
          onQuality={changeQuality}
          onResume={resume}
          onLeave={leaveRoom}
          extra={
            dummyPlay ? (
              <DummyTools cls={myClass} touch={touch} onClass={swapClass} onReset={() => gameRef.current?.resetCooldowns()} />
            ) : (
              me !== null && (
                <p className="raid-help">
                  你的流派：{CLASSES[myClass].icon} {CLASSES[myClass].name}
                </p>
              )
            )
          }
        />
      )}

      {ended && view && (finale || error !== null) && <Results party={party} view={view} onLeave={leaveRoom} />}

      {inBattle && (party.error || !party.connected) && (
        <div className="raid-chip raid-offline" role="alert">
          {party.error ?? '連線中斷，重新連線中…'}
        </div>
      )}

      {ready && !foeReady && (screen === 'battle' || twins === 'failed') && (
        <div className={screen === 'battle' ? 'raid-loading' : 'raid-chip raid-offline'} role="status">
          <strong>{twins === 'failed' ? `${FOES.twins.name}的模型下載不下來` : `${FOES.twins.name}正在現身…`}</strong>
          {twins === 'failed' ? (
            <button type="button" onClick={() => setTwins('none')}>
              再試一次
            </button>
          ) : (
            <div className="raid-loading-bar" aria-hidden="true" />
          )}
        </div>
      )}

      {!ready && !error && (
        <div className="raid-loading" role="status">
          <strong>星穹祭壇成形中…</strong>
          {got === null ? (
            <span>正在鋪石板、種草、喚醒首領，第一次進來要幾秒</span>
          ) : (
            <span>
              正在下載角色和特效<b aria-hidden="true"> {got}%</b>
            </span>
          )}
          <div className="raid-loading-bar" aria-hidden="true" />
        </div>
      )}
    </div>
  )
}
