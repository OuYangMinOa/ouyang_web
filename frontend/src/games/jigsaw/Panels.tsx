import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router'
import { useInvite } from '../shared/share'
import { MAX_NAME } from '../shared/useParty'
import { imageUrl } from './api'
import { Glyph } from './Glyph'
import type { PersonView } from './stage'

/** 從右上角的按鈕掉下來的小卡片；點外面、按 Esc 收起來 */
export function Pop({ label, onClose, children }: { label: string; onClose: () => void; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const outside = (e: PointerEvent) => {
      const target = e.target as Element
      // 點的是上面那排按鈕，交給按鈕自己開關
      if (!box.current?.contains(target) && !target.closest?.('.jg-top-end')) onClose()
    }
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      // 這一下只是收卡片，不要連桌上選起來的也一起取消
      e.preventDefault()
      onClose()
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', escape)
    }
  }, [onClose])
  return (
    <div className="jg-pop" ref={box} role="dialog" aria-label={label}>
      {children}
    </div>
  )
}

/** 名單最多列幾個，其他的只說還有幾人 */
const MAX_LISTED = 60

export function PeoplePanel({
  people,
  me,
  onRename,
  onVisit,
}: {
  people: PersonView[]
  me: number
  onRename: (name: string) => void
  onVisit: (id: number) => void
}) {
  const mine = people.find((p) => p.id === me)
  const [name, setName] = useState(mine?.name ?? '')
  const others = people.filter((p) => p.id !== me)
  const commit = () => {
    const next = name.trim()
    if (next && next !== mine?.name) onRename(next)
    else setName(mine?.name ?? '')
  }
  return (
    <>
      <h2>
        {people.length} 個人在這裡
      </h2>
      <form
        className="jg-me"
        onSubmit={(e) => {
          e.preventDefault()
          commit()
          ;(document.activeElement as HTMLElement | null)?.blur()
        }}
      >
        <i className="jg-dot" style={{ background: `var(--lot-${(mine?.color ?? 0) + 1})` }} />
        <input aria-label="你的名字" value={name} maxLength={MAX_NAME} onChange={(e) => setName(e.target.value)} onBlur={commit} enterKeyHint="done" />
        <span className="jg-count">{mine?.snaps ?? 0} 片</span>
      </form>
      {others.length ? (
        <ul className="jg-people">
          {others.slice(0, MAX_LISTED).map((p) => (
            <li key={p.id}>
              <button type="button" onClick={() => onVisit(p.id)} disabled={!p.here} title={p.here ? `看 ${p.name} 在哪裡` : `${p.name} 的滑鼠不在桌上`}>
                <i className="jg-dot" style={{ background: `var(--lot-${p.color + 1})` }} />
                <span className="jg-name">{p.name}</span>
                <span className="jg-count">{p.snaps} 片</span>
                {p.here && <Glyph name="find" size={16} />}
              </button>
            </li>
          ))}
          {others.length > MAX_LISTED && <li className="jg-rest">還有 {others.length - MAX_LISTED} 個人</li>}
        </ul>
      ) : (
        <p className="jg-note">現在只有你。把網址傳給朋友，他們的滑鼠會出現在桌上。</p>
      )}
    </>
  )
}

export function InvitePanel({ title }: { title: string }) {
  const url = window.location.origin + window.location.pathname
  const invite = useInvite(url, `一起拼「${title}」`)
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    let alive = true
    // 產生 QR Code 的套件不小，打開這裡才載入
    void import('../../tools/qrcode/matrix').then(({ drawQr, encodeQr }) => {
      // QR Code 一律白底黑字，深色主題也一樣，掃描器才讀得到
      if (alive && canvas.current) drawQr(canvas.current, encodeQr(url, 'M'), 480, { fg: '#000000', bg: '#ffffff', margin: 2 })
    })
    return () => {
      alive = false
    }
  }, [url])
  return (
    <>
      <h2>拿到網址就能一起拼</h2>
      <canvas className="jg-qr" ref={canvas} width={480} height={480} role="img" aria-label="這張拼圖網址的 QR Code" />
      <div className="jg-url">
        <code>{url.replace(/^https?:\/\//, '')}</code>
        <button type="button" onClick={() => void invite.copy()}>
          <Glyph name={invite.copied ? 'check' : 'copy'} size={18} />
          {invite.copied ? '複製好了' : '複製'}
        </button>
      </div>
      {'share' in navigator && (
        <button type="button" className="jg-row" onClick={() => void invite.share()}>
          <Glyph name="share" size={18} />
          用其他方式分享
        </button>
      )}
      <p className="jg-note">沒有人數上限，也不會過期。把網址存起來，隨時都能回來接著拼。</p>
    </>
  )
}

/** 沒辦法復原的事，先問一次 */
const ASK = {
  again: { title: '全部重新打散？', note: '大家接好的都會散開，從頭開始拼，沒辦法復原。', yes: '打散', danger: false },
  wipe: { title: '清掉聊天？', note: '大家說過的話都會消失，沒辦法復原。', yes: '清掉', danger: true },
  delete: { title: '刪掉這張拼圖？', note: '圖片和進度都會消失，拿到網址的人也打不開了，沒辦法復原。', yes: '刪掉', danger: true },
}

export function MorePanel({
  id,
  title,
  canManage,
  started,
  chatted,
  onAgain,
  onWipe,
  onDelete,
}: {
  id: string
  title: string
  canManage: boolean
  started: boolean
  chatted: boolean
  onAgain: () => void
  onWipe: () => void
  onDelete: () => void
}) {
  const [asking, setAsking] = useState<keyof typeof ASK | null>(null)
  if (asking) {
    const { title: question, note, yes, danger } = ASK[asking]
    return (
      <>
        <h2>{question}</h2>
        <p className="jg-note">{note}</p>
        <div className="jg-ask">
          <button type="button" className="secondary" onClick={() => setAsking(null)}>
            先不要
          </button>
          <button type="button" className={danger ? 'danger' : ''} onClick={{ again: onAgain, wipe: onWipe, delete: onDelete }[asking]}>
            {yes}
          </button>
        </div>
      </>
    )
  }
  return (
    <div className="jg-menu">
      <Link className="jg-row" to={`/games/jigsaw?from=${id}`}>
        <Glyph name="resize" size={18} />
        同一張圖換個切法
      </Link>
      <a className="jg-row" href={imageUrl(id)} download={title}>
        <Glyph name="save" size={18} />
        存下原圖
      </a>
      {canManage && started && (
        <button type="button" className="jg-row" onClick={() => setAsking('again')}>
          <Glyph name="shuffle" size={18} />
          重新打散
        </button>
      )}
      {canManage && chatted && (
        <button type="button" className="jg-row" onClick={() => setAsking('wipe')}>
          <Glyph name="chat" size={18} />
          清掉聊天
        </button>
      )}
      {canManage && (
        <button type="button" className="jg-row danger" onClick={() => setAsking('delete')}>
          <Glyph name="trash" size={18} />
          刪掉這張拼圖
        </button>
      )}
    </div>
  )
}
