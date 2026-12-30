import { Suspense, useEffect, useRef, useState } from 'react'
import { Link, useParams } from 'react-router'
import { LobbyChip } from './lobby/LobbyBar'
import { useLobby } from './lobby/useLobby'
import { findGame } from './registry'
import { HeadSlotContext } from './shared/headSlot'
import { PageMusic } from './shared/PageMusic'
import './games.css'

/** `id` 給網址底下還有東西的遊戲用（`/games/jigsaw/<哪一張>`），其他的從網址的最後一段來 */
export default function GamePage({ id: fixed }: { id?: string }) {
  const { id = fixed } = useParams()
  const game = findGame(id)
  const { follow } = useLobby()
  const page = useRef<HTMLDivElement>(null)
  const head = useRef<HTMLElement>(null)
  // 標題列裡給房間列（派對、大逃殺的房間代碼、邀請、離開）的位置，遊戲用 InGameHead 放進來
  const [slot, setSlot] = useState<HTMLDivElement | null>(null)

  // 標題列的高度（在遊戲室裡、窄螢幕會換成兩行）寫進 --game-head-h，盤面照「標題列底下還剩多高」縮放
  useEffect(() => {
    const pageEl = page.current
    const headEl = head.current
    if (!pageEl || !headEl) return
    const observer = new ResizeObserver(() => pageEl.style.setProperty('--game-head-h', `${headEl.offsetHeight}px`))
    observer.observe(headEl)
    return () => observer.disconnect()
  }, [game])

  if (!game) {
    return (
      <>
        <p className="muted">找不到這個遊戲。</p>
        <Link to="/games">← 回到小遊戲</Link>
      </>
    )
  }

  const Game = game.component
  if (game.fullscreen) {
    return (
      <Suspense fallback={<p className="game-fullscreen-loading">載入中…</p>}>
        <Game key={`${game.id}:${follow}`} />
      </Suspense>
    )
  }
  return (
    <div className="game-page" ref={page}>
      <header className="game-head" ref={head}>
        <Link to="/games" className="game-back" aria-label="回到小遊戲" title="回到小遊戲">
          ←
        </Link>
        <h1>
          <span aria-hidden="true">{game.icon}</span> {game.name}
        </h1>
        <div className="game-head-room" ref={setSlot} />
        {/* 派對遊戲有自己的聊天室，遊戲室的聊天只在棋類、大逃殺這些頁面打開 */}
        <LobbyChip chat={game.lobby?.kind !== 'party'} />
        {game.music && <PageMusic key={game.id} game={game.id} load={game.music} />}
      </header>
      <HeadSlotContext value={slot}>
        <Suspense fallback={<p className="muted">載入中…</p>}>
          {/* key：從一個遊戲切到另一個、或跟著遊戲室換了房間時整個重來，不沿用狀態 */}
          <Game key={`${game.id}:${follow}`} />
        </Suspense>
      </HeadSlotContext>
    </div>
  )
}
