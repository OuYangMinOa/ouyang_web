import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Link, useLocation, useNavigate } from 'react-router'
import { errorMessage } from '../../api'
import { useAuth } from '../../auth'
import { usePageTitle } from '../../pages/usePageTitle'
import { useAppearance } from '../../theme'
import { useSfx } from '../shared/sfx'
import { load, save } from '../shared/storage'
import { loadPartyName, savePartyName } from '../shared/useParty'
import { removePuzzle } from './api'
import { Chat } from './Chat'
import { FinishLabel } from './FinishLabel'
import { Glyph, PieceMeter, type GlyphName } from './Glyph'
import { forget, guestId, guestName, hear, heardUntil, keyOf, remember, TAB, thumbnail } from './memory'
import { InvitePanel, MorePanel, PeoplePanel, Pop } from './Panels'
import { pingSound } from './pingsound'
import { render, type Sound } from './sounds'
import { EMPTY, Stage } from './stage'

type Toast = { id: number; text: string }

const TOAST_MS = 2600
const NOTHING = () => () => {}
const matches = (query: string) => window.matchMedia(query).matches
/** 蘋果的電腦用 ⌘ 選（按住 Ctrl 點是右鍵） */
const CTRL = /Mac/.test(navigator.platform) ? '⌘' : 'Ctrl'

/** 一張拼圖：整個畫面都是桌面，按鈕浮在上面。桌面本身在 `stage.ts`。 */
export function Play({ id }: { id: string }) {
  const { user, loading } = useAuth()
  const navigate = useNavigate()
  const intro = (useLocation().state as { fresh?: boolean } | null)?.fresh === true
  const look = useAppearance()
  const host = useRef<HTMLDivElement>(null)
  const [stage, setStage] = useState<Stage | null>(null)
  const view = useSyncExternalStore(stage?.subscribe ?? NOTHING, stage?.snapshot ?? (() => EMPTY))

  const sfx = useSfx<Sound>('jigsaw:sfx', 0.6, render)
  const play = useRef(sfx.play)
  useEffect(() => {
    play.current = sfx.play
  })

  /** iPhone 只在手指離開的那一刻准許網頁開始出聲：碰過一次就先開好，之後別人點「？」才聽得到 */
  const wake = () => sfx.play({ kind: 'wake', mine: true, joined: 0, gained: 0 })

  const [toasts, setToasts] = useState<Toast[]>([])
  const say = useCallback((text: string) => {
    const toast = { id: Math.random(), text }
    setToasts((all) => [...all.filter((t) => t.text !== text).slice(-2), toast])
    setTimeout(() => setToasts((all) => all.filter((t) => t !== toast)), TOAST_MS)
  }, [])

  const username = user?.username
  useEffect(() => {
    // 先知道有沒有登入，才不會連上又因為換了身分重連
    if (loading || !host.current) return
    const next = new Stage(host.current, {
      id,
      player: guestId(),
      tab: TAB,
      name: loadPartyName() || username || guestName(),
      intro,
      heard: heardUntil(id),
      sound: (sound) => play.current(sound),
      say,
      opened: (picture, info) =>
        remember({ id, title: info.title, pieces: info.cols * info.rows, thumb: thumbnail(picture) }),
    })
    setStage(next)
    return () => {
      next.destroy()
      setStage(null)
    }
  }, [id, loading, username, intro, say])

  useEffect(() => stage?.restyle(), [stage, look])

  // 底下的網頁不要跟著捲動
  useEffect(() => {
    const { style } = document.documentElement
    const before = style.overflow
    style.overflow = 'hidden'
    return () => {
      style.overflow = before
    }
  }, [])

  const { info, status, done } = view
  const title = info?.title || '沒有名字的拼圖'
  const total = info ? info.cols * info.rows : 0
  usePageTitle(info ? `${title}｜多人拼圖` : '多人拼圖')

  const [panel, setPanel] = useState<'people' | 'invite' | 'more' | null>(null)
  const [peek, setPeek] = useState<'small' | 'big' | null>(null)
  const [ghost, setGhost] = useState(false)
  const [labelShut, setLabelShut] = useState(false)
  // 重新打散了：下次拼完說明牌要再出現
  if (labelShut && !done) setLabelShut(false)
  const toggle = (name: typeof panel) => setPanel((now) => (now === name ? null : name))
  const close = useCallback(() => setPanel(null), [])

  useEffect(() => {
    if (peek !== 'big') return
    const escape = (e: KeyboardEvent) => e.key === 'Escape' && setPeek('small')
    window.addEventListener('keydown', escape)
    return () => window.removeEventListener('keydown', escape)
  }, [peek])

  const key = keyOf(id)
  const canManage = view.owner || key !== undefined
  const again = () => {
    setPanel(null)
    stage?.again(key)
  }
  const destroy = async () => {
    try {
      await removePuzzle(id, key)
      forget(id)
      void navigate('/games/jigsaw', { replace: true })
    } catch (e) {
      say(errorMessage(e))
    }
  }

  const { label } = view
  const finished = done !== null && label !== null
  const ready = status === 'live' || status === 'lost'
  const choosing = ready && !finished && (view.selecting || view.picked > 0)

  const [chatting, setChatting] = useState(false)
  const closeChat = useCallback(() => setChatting(false), [])
  const talk = useCallback((text: string) => stage?.talk(text) ?? false, [stage])
  const heard = useCallback((at: number) => hear(id, at), [id])
  /** 上次打開聊天時看到第幾句 */
  const [read, setRead] = useState(0)
  const newest = view.chat.at(-1)?.n ?? 0
  if (chatting && read !== newest) setRead(newest)
  const unread = !chatting && view.chat.some((line) => line.n > read && !line.mine)

  // 按 Enter 就能說話
  useEffect(() => {
    if (!ready) return
    const enter = (e: KeyboardEvent) => {
      if (e.key !== 'Enter' || e.repeat || e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return
      if ((e.target as HTMLElement).closest?.('a, button, input, textarea, select, [role="dialog"]')) return
      e.preventDefault()
      setChatting(true)
      document.querySelector<HTMLInputElement>('.jg-chat input')?.focus()
    }
    window.addEventListener('keydown', enter)
    return () => window.removeEventListener('keydown', enter)
  }, [ready])

  // 「？」的聲音先在背景算好，第一次點才不會慢半拍
  useEffect(() => {
    if (!ready || !sfx.enabled) return
    const timer = setTimeout(() => void pingSound().catch(() => {}), 1500)
    return () => clearTimeout(timer)
  }, [ready, sfx.enabled])

  const chatButton = (
    <Icon
      name="chat"
      label={unread ? '聊天，有新的話' : '聊天'}
      hint="聊天（Enter）"
      on={chatting}
      dot={unread}
      onClick={() => setChatting(!chatting)}
    />
  )

  return (
    <div className="jg-root" data-finished={finished || undefined} onClick={wake} onTouchEnd={wake}>
      <div
        className="jg-table"
        ref={host}
        onPointerDown={() => {
          // 回到桌上了：快捷鍵不要再打進輸入框；手機的聊天蓋住半個桌面，順便收起來
          ;(document.activeElement as HTMLElement | null)?.blur()
          if (matches('(max-width: 640px)')) setChatting(false)
        }}
      />

      {status === 'opening' && (
        <div className="jg-veil">
          <PieceMeter value={0.08 + view.loaded * 0.92} size={76} />
          <p>{view.loaded < 1 ? '正在把拼圖拿出來…' : '正在攤開桌墊…'}</p>
        </div>
      )}

      {status === 'failed' && (
        <div className="jg-veil">
          <PieceMeter value={0} size={76} />
          <p role="alert">{view.failure?.message}</p>
          <div className="jg-veil-actions">
            {view.failure?.code !== 'not_found' && view.failure?.code !== 'deleted' && (
              <button type="button" onClick={() => window.location.reload()}>
                重新整理
              </button>
            )}
            <Link className="jg-button quiet" to="/games/jigsaw">
              回到拼圖首頁
            </Link>
          </div>
        </div>
      )}

      <header className="jg-top">
        <div className="jg-plate">
          <Link className="jg-icon plain" to="/games/jigsaw" aria-label="離開這張拼圖" title="離開，下次用同一個網址就能接著拼">
            <Glyph name="back" />
          </Link>
          {ready && (
            <>
              <PieceMeter value={total ? view.joined / total : 0} />
              <div className="jg-plate-text">
                <h1 title={title}>{title}</h1>
                <p
                  role="progressbar"
                  aria-label="接上幾片"
                  aria-valuemin={0}
                  aria-valuemax={total}
                  aria-valuenow={view.joined}
                >
                  <strong>{view.joined}</strong> / {total} 片
                </p>
              </div>
            </>
          )}
        </div>
        {ready && (
          <div className="jg-top-end">
            {/* 拼完了就沒有下面那排工具，聊天搬到上面來 */}
            {finished && chatButton}
            <button
              type="button"
              className="jg-people-button"
              aria-expanded={panel === 'people'}
              aria-label={`${view.people.length} 個人在這裡`}
              title="誰在這裡"
              onClick={() => toggle('people')}
            >
              <span className="jg-faces" aria-hidden="true">
                {view.people.slice(0, 4).map((p) => (
                  <i key={p.id} style={{ background: `var(--lot-${p.color + 1})` }}>
                    {[...p.name][0]}
                  </i>
                ))}
              </span>
              <span>{view.people.length}</span>
            </button>
            <button type="button" className="jg-invite-button" aria-expanded={panel === 'invite'} onClick={() => toggle('invite')}>
              <Glyph name="invite" />
              <span>邀請</span>
            </button>
            <Icon name="more" label="更多" on={panel === 'more'} onClick={() => toggle('more')} />
          </div>
        )}
        {panel && ready && (
          <Pop onClose={close} label={{ people: '誰在這裡', invite: '邀請大家一起拼', more: '更多' }[panel]}>
            {panel === 'people' && (
              <PeoplePanel
                people={view.people}
                me={view.me}
                onRename={(name) => {
                  savePartyName(name)
                  stage?.rename(name)
                }}
                onVisit={(who) => {
                  stage?.visit(who)
                  setPanel(null)
                }}
              />
            )}
            {panel === 'invite' && <InvitePanel title={title} />}
            {panel === 'more' && (
              <MorePanel
                id={id}
                title={title}
                canManage={canManage}
                started={view.joined > 0}
                chatted={view.chat.length > 0}
                onAgain={again}
                onWipe={() => {
                  setPanel(null)
                  stage?.wipe(key)
                }}
                onDelete={() => void destroy()}
              />
            )}
          </Pop>
        )}
      </header>

      <div className="jg-toasts" role="status">
        {status === 'lost' && (
          <p className="jg-toast steady">
            <i className="jg-spin" aria-hidden="true" />
            連線斷了，正在重新連上…
          </p>
        )}
        {toasts.map((t) => (
          <p className="jg-toast" key={t.id}>
            {t.text}
          </p>
        ))}
      </div>

      {peek && view.picture && (
        <figure className="jg-peek" data-size={peek}>
          <button type="button" className="jg-peek-image" onClick={() => setPeek(peek === 'big' ? 'small' : 'big')} aria-label={peek === 'big' ? '縮小原圖' : '放大原圖'}>
            <img src={view.picture} alt="完整的原圖" draggable={false} />
          </button>
          <Icon name="close" label="收起原圖" onClick={() => setPeek(null)} />
        </figure>
      )}

      {choosing ? (
        <Picked count={view.picked} hauling={view.hauling} onClear={() => stage?.select(false)} />
      ) : (
        status === 'live' && !done && <FirstHint />
      )}

      {ready && <Chat lines={view.chat} open={chatting} onClose={closeChat} onSay={talk} onHeard={heard} />}

      {ready && !finished && (
        <div className="jg-tools" role="toolbar" aria-label="桌面工具">
          <Icon name="minus" label="縮小" className="wide-only" onClick={() => stage?.zoom(1 / 1.5)} />
          <Icon name="fit" label="看整張桌面" onClick={() => stage?.home()} />
          <Icon name="plus" label="放大" className="wide-only" onClick={() => stage?.zoom(1.5)} />
          <hr />
          <Icon name="picture" label="看原圖" on={peek !== null} onClick={() => setPeek((now) => (now ? null : 'small'))} />
          <Icon
            name="ghost"
            label="底板上印淡淡的原圖"
            on={ghost}
            onClick={() => {
              setGhost(!ghost)
              stage?.showGhost(!ghost)
            }}
          />
          <Icon name="edges" label="只看邊緣的片" on={view.edges} onClick={() => stage?.showEdges(!view.edges)} />
          <hr />
          <Icon
            name="select"
            label="框選，一次搬好幾片"
            hint={`框選，一次搬好幾片（按住 ${CTRL} 拖一個框，或按住 ${CTRL} 一片一片點）`}
            on={view.selecting}
            onClick={() => {
              stage?.select(!view.selecting)
              // 手機的聊天會蓋住提示和半個桌面
              if (matches('(max-width: 640px)')) setChatting(false)
            }}
          />
          <Icon
            name="ask"
            label="點「？」叫大家看"
            hint="點「？」叫大家看（G，或按住 Alt 點桌面）"
            on={view.asking}
            onClick={() => {
              stage?.ask(!view.asking)
              if (!view.asking) say(matches('(pointer: coarse)') ? '點桌面哪裡，「？」就在哪裡' : '點桌面哪裡，「？」就在哪裡；直接按 G 更快')
            }}
          />
          {chatButton}
          <Icon name={sfx.enabled ? 'sound' : 'mute'} label={sfx.enabled ? '關掉聲音' : '打開聲音'} onClick={sfx.toggle} />
        </div>
      )}

      {finished && done && info && !labelShut && (
        <FinishLabel spot={label} info={info} title={title} done={done} onAgain={again} onClose={() => setLabelShut(true)} />
      )}
      {finished && labelShut && (
        <button
          type="button"
          className="jg-label-tab"
          onClick={() => {
            setLabelShut(false)
            stage?.home()
          }}
        >
          看是誰拼的
        </button>
      )}
    </div>
  )
}

function Icon({
  name,
  label,
  hint = label,
  on,
  dot,
  className = '',
  onClick,
}: {
  name: GlyphName
  label: string
  /** 滑鼠停著時的說明，預設跟 `label` 一樣 */
  hint?: string
  on?: boolean
  /** 右上角的小圓點：有新東西 */
  dot?: boolean
  className?: string
  onClick: () => void
}) {
  return (
    <button type="button" className={`jg-icon ${className}`} aria-label={label} title={hint} aria-pressed={on} onClick={onClick}>
      <Glyph name={name} />
      {dot && <i className="jg-new" />}
    </button>
  )
}

/** 選起來幾片了；會搬之前多說一句怎麼搬 */
function Picked({ count, hauling, onClear }: { count: number; hauling: boolean; onClear: () => void }) {
  const [known, setKnown] = useState(() => load('jigsaw:hauled', false))
  // 搬過一次就會了
  if (hauling && !known) setKnown(true)
  useEffect(() => {
    if (known) save('jigsaw:hauled', true)
  }, [known])
  return (
    <div className="jg-picked">
      <p role="status">
        {count ? (
          <>
            選了 <strong>{count}</strong> 片{!known && '，拖其中一片就一起搬'}
          </>
        ) : (
          '拖出一個框，或點一下要選的片'
        )}
      </p>
      <button type="button" className="jg-icon" aria-label={count ? '都不選了' : '不框選了'} title={`${count ? '都不選了' : '不框選了'}（Esc）`} onClick={onClear}>
        <Glyph name="close" size={18} />
      </button>
    </div>
  )
}

/** 第一次來：一句話說怎麼操作，動手之後就收起來，之後不再出現 */
function FirstHint() {
  const [show, setShow] = useState(() => !load('jigsaw:hinted', false))
  useEffect(() => {
    if (!show) return
    const hide = () => {
      save('jigsaw:hinted', true)
      setTimeout(() => setShow(false), 2500)
    }
    window.addEventListener('pointerdown', hide, { once: true })
    return () => window.removeEventListener('pointerdown', hide)
  }, [show])
  if (!show) return null
  const touch = matches('(pointer: coarse)')
  return (
    <p className="jg-hint">
      {touch ? '拖拼片，兩指放大縮小' : `拖拼片，拖空的地方移動桌面，滾輪放大縮小；按住 ${CTRL} 框選好幾片，按 G 點「？」`}
    </p>
  )
}

