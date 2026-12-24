import { useEffect, type ReactNode } from 'react'
import { showBoard } from './fit'
import { ChatBox, PartyAgain, PartyEntry, PartyHeader, PartyLobby, PartyNotice } from './Party'
import { GameLayout } from './ui'
import type { AnyParty, PartyRoom } from './useParty'

/** 遊戲的 `useParty(...)` 直接傳進來；`V` 是 view、`O` 是房主的選項，型別從這裡推出來 */
type PartyOf<V, O> = Omit<AnyParty, 'room'> & { view: V | null; room: PartyRoom<O> | null }

/** 對局不在進行時送動作，伺服器回的那一句（backend/src/party.rs 的 `act`）：結束那一刻還在路上的動作，不是玩家做錯了什麼 */
const NOT_PLAYING = '現在沒有在對局'

/**
 * 派對遊戲的外框：進房前的介紹、房間列、大廳、側欄（紀錄、聊天、規則）、結算時的「再來一局」。
 * 遊戲只要給介紹、規則、選項，和「有 view 的時候怎麼畫」。
 */
export function PartyGame<V, O>({
  party,
  className,
  shareTitle,
  intro,
  hint,
  rules,
  options,
  extra,
  side,
  chatPlaceholder,
  children,
}: {
  party: PartyOf<V, O>
  /** 最外層的 class（遊戲自己的樣式範圍） */
  className: string
  /** 邀請朋友時的標題 */
  shareTitle: string
  /** 還沒進房間時的介紹 */
  intro: ReactNode
  /** 大廳裡人數、電腦的說明 */
  hint?: ReactNode
  /** 規則；進房間後照房主的選項寫 */
  rules: (options: O | null) => ReactNode
  /** 房主的選項表單（見 `PartyOptions`） */
  options?: ReactNode
  /** 房間列上遊戲自己的按鈕（音效開關…） */
  extra?: ReactNode
  /** 側欄最上面：計分、紀錄 */
  side?: (view: V) => ReactNode
  chatPlaceholder?: string
  /** 對局中和結算的畫面 */
  children: (view: V) => ReactNode
}) {
  const { room, view } = party
  // 手機上「開始」在大廳的下面，不捲回去會看不到牌桌
  const started = room?.phase === 'playing' && view !== null
  useEffect(() => (started ? showBoard() : undefined), [started])
  if (!party.code) {
    return (
      <GameLayout side={<div className="game-help">{rules(null)}</div>}>
        <PartyEntry party={party}>
          <p>{intro}</p>
        </PartyEntry>
      </GameLayout>
    )
  }

  const abort = party.isHost && room?.phase === 'playing' && (
    <button
      type="button"
      className="secondary"
      onClick={() => window.confirm('中止這一局，回到大廳？') && party.abort()}
    >
      中止這局
    </button>
  )
  // 遊戲室開的房間，沒有按鈕要放就整條不顯示（看 PartyHeader），所以沒有東西時要給 undefined
  const buttons =
    extra || abort ? (
      <>
        {extra}
        {abort}
      </>
    ) : undefined
  const header = <PartyHeader party={party} shareTitle={shareTitle} extra={buttons} />
  if (!room) {
    return (
      <div className={className}>
        {header}
        {!party.error && <p className="muted">連線中…</p>}
      </div>
    )
  }

  const shown = room.phase === 'lobby' ? null : view
  const notice = <PartyNotice party={{ notice: party.notice?.message === NOT_PLAYING ? null : party.notice }} />
  const sidebar = (
    <>
      {shown !== null && side?.(shown)}
      <ChatBox party={party} placeholder={chatPlaceholder} />
      <div className="game-help">{rules(room.options)}</div>
    </>
  )
  const lobby = <PartyLobby party={party} options={options} hint={hint && <p className="muted">{hint}</p>} />

  return (
    <div className={className}>
      {header}
      <GameLayout side={sidebar}>
        {shown !== null ? (
          <>
            {children(shown)}
            {notice}
            <PartyAgain party={party} lobby={lobby} />
          </>
        ) : (
          <>
            {notice}
            {lobby}
          </>
        )}
      </GameLayout>
    </div>
  )
}

/**
 * 大廳裡的選項表單：`children` 拿到目前的選項、改一部分的 `set`，和能不能改（不是房主、對局中都不行）。
 */
export function PartyOptions<O extends object>({
  party,
  children,
}: {
  party: Pick<AnyParty, 'isHost'> & { room: PartyRoom<O> | null; setOptions: (options: O) => void }
  children: (options: O, set: (patch: Partial<O>) => void, disabled: boolean) => ReactNode
}) {
  const room = party.room
  if (!room) return null
  const editable = party.isHost && room.phase !== 'playing'
  const set = (patch: Partial<O>) => party.setOptions({ ...room.options, ...patch })
  return (
    <div className="party-options">
      {children(room.options, set, !editable)}
      {!party.isHost && <p className="muted">選項由房主決定。</p>}
    </div>
  )
}

export type RankRow = {
  seat: number
  /** 排名用的數字 */
  value: number
  /** 右邊顯示的字，沒給就是 `value` */
  text?: ReactNode
  /** 名字旁邊的小字 */
  note?: ReactNode
}

/** 名次表：分數高的在前面（`low` 是越低越好），同分同名次；贏的人是獎盃 */
export function Ranks({
  party,
  rows,
  low,
  winners = [],
  label = '名次',
}: {
  party: Pick<AnyParty, 'playerAt' | 'seat'>
  rows: RankRow[]
  low?: boolean
  winners?: number[]
  label?: string
}) {
  const sign = low ? 1 : -1
  const sorted = [...rows].sort((a, b) => sign * (a.value - b.value) || a.seat - b.seat)
  return (
    <ol className="party-ranks" aria-label={label}>
      {sorted.map((r) => {
        const rank = 1 + sorted.filter((o) => sign * (o.value - r.value) < 0).length
        const won = winners.includes(r.seat)
        const cls = [r.seat === party.seat && 'me', won && 'won'].filter(Boolean).join(' ')
        return (
          <li key={r.seat} className={cls || undefined}>
            <span className="party-rank-no" aria-label={won ? '贏家' : `第 ${rank} 名`}>
              {won ? '🏆' : rank}
            </span>
            <span className="party-rank-name">{party.playerAt(r.seat)?.name ?? `座位 ${r.seat + 1}`}</span>
            {r.note && <span className="party-rank-note">{r.note}</span>}
            <span className="party-rank-value">{r.text ?? r.value}</span>
          </li>
        )
      })}
    </ol>
  )
}
