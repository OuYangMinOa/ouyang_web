import { useEffect, useRef, useState, type PointerEvent } from 'react'
import type { RaidGame } from './game'
import type { PadAction, TouchState } from './input'
import { CLASSES, type ClassId } from './spec'

/**
 * 手機觸控：左下是移動的搖桿（從按下去的地方算），右半邊拖曳瞄準、兩根手指一起縮放是把鏡頭拉近拉遠；
 * 右下的按鈕：施法（按住連發，按著也能拖曳瞄準）、另外三招、衝刺、跳；旁邊有倒下的隊友時多一顆「救人」（按住）；
 * 木樁練習（有給 `onReset`）多一顆「歸零」。
 */
export function TouchControls({ game, cls, canRevive, onReset }: { game: RaidGame | null; cls: ClassId; canRevive: boolean; onReset?: () => void }) {
  const spells = CLASSES[cls].spells
  const stick = useRef<{ id: number; x: number; y: number } | null>(null)
  /** 正在瞄準的手指：現在在哪、是不是按在施法鍵上（那一根只轉頭，不算進兩指縮放） */
  const look = useRef<Map<number, { x: number; y: number; fire: boolean }>>(new Map())
  /** 兩指縮放：上一次兩根手指隔多遠（還沒量到是 0） */
  const pinch = useRef(0)
  const [knob, setKnob] = useState<{ x: number; y: number; dx: number; dy: number } | null>(null)
  const [held, setHeld] = useState<Record<string, boolean>>({})

  const set = (patch: Partial<TouchState>) => {
    if (game) Object.assign(game.input.touch, patch)
  }

  // 按鈕收起來（倒下、打開選單）時放開所有按著的
  useEffect(
    () => () => {
      if (game) Object.assign(game.input.touch, { moveX: 0, moveY: 0, fire: false, revive: false })
    },
    [game],
  )
  if (!canRevive && held.revive) {
    setHeld((h) => ({ ...h, revive: false }))
    set({ revive: false })
  }

  function stickDown(e: PointerEvent<HTMLDivElement>) {
    if (stick.current) return
    e.currentTarget.setPointerCapture(e.pointerId)
    stick.current = { id: e.pointerId, x: e.clientX, y: e.clientY }
    setKnob({ x: e.clientX, y: e.clientY, dx: 0, dy: 0 })
  }
  function stickMove(e: PointerEvent<HTMLDivElement>) {
    const s = stick.current
    if (!s || s.id !== e.pointerId) return
    const r = 50
    let dx = e.clientX - s.x
    let dy = e.clientY - s.y
    const len = Math.hypot(dx, dy)
    if (len > r) {
      dx = (dx / len) * r
      dy = (dy / len) * r
    }
    set({ moveX: dx / r, moveY: -dy / r })
    setKnob({ x: s.x, y: s.y, dx, dy })
  }
  function stickUp(e: PointerEvent<HTMLDivElement>) {
    if (stick.current?.id !== e.pointerId) return
    stick.current = null
    set({ moveX: 0, moveY: 0 })
    setKnob(null)
  }

  function lookDown(e: PointerEvent<HTMLElement>, fire = false) {
    e.currentTarget.setPointerCapture(e.pointerId)
    look.current.set(e.pointerId, { x: e.clientX, y: e.clientY, fire })
    pinch.current = 0
  }
  function lookMove(e: PointerEvent<HTMLElement>) {
    const finger = look.current.get(e.pointerId)
    if (!finger) return
    const dx = e.clientX - finger.x
    const dy = e.clientY - finger.y
    finger.x = e.clientX
    finger.y = e.clientY
    // 右半邊有兩根手指：捏合是把鏡頭拉遠、張開是拉近，這時候不轉頭
    const [a, b] = [...look.current.values()].filter((f) => !f.fire)
    if (a && b && !finger.fire) {
      const gap = Math.hypot(a.x - b.x, a.y - b.y)
      if (pinch.current > 0 && gap > 8) game?.input.zoom(pinch.current / gap)
      if (gap > 8) pinch.current = gap
      return
    }
    game?.input.touchLook(dx, dy)
  }
  function lookUp(e: PointerEvent<HTMLElement>) {
    look.current.delete(e.pointerId)
    pinch.current = 0
  }

  /** 按住的按鈕；施法鍵按著也能拖曳瞄準 */
  function hold(key: 'fire' | 'revive') {
    const release = (e: PointerEvent<HTMLButtonElement>) => {
      if (key === 'fire') lookUp(e)
      set({ [key]: false })
      setHeld((h) => ({ ...h, [key]: false }))
    }
    return {
      onPointerDown: (e: PointerEvent<HTMLButtonElement>) => {
        e.stopPropagation()
        game?.unlockAudio()
        if (key === 'fire') lookDown(e, true)
        else e.currentTarget.setPointerCapture(e.pointerId)
        set({ [key]: true })
        setHeld((h) => ({ ...h, [key]: true }))
      },
      onPointerMove: key === 'fire' ? lookMove : undefined,
      onPointerUp: release,
      onPointerCancel: release,
    }
  }

  /** 按一下的按鈕 */
  function tap(action: PadAction) {
    return {
      onPointerDown: (e: PointerEvent<HTMLButtonElement>) => {
        e.stopPropagation()
        game?.input.push(action)
      },
    }
  }

  return (
    <div className={`raid-touch ${cls}`}>
      <div className="raid-touch-move" onPointerDown={stickDown} onPointerMove={stickMove} onPointerUp={stickUp} onPointerCancel={stickUp}>
        {knob ? (
          <span className="raid-stick" style={{ left: knob.x, top: knob.y }}>
            <span style={{ transform: `translate(${knob.dx}px, ${knob.dy}px)` }} />
          </span>
        ) : (
          <span className="raid-stick-hint">移動</span>
        )}
      </div>
      <div className="raid-touch-look" onPointerDown={(e) => lookDown(e)} onPointerMove={lookMove} onPointerUp={lookUp} onPointerCancel={lookUp} />
      <div className="raid-touch-buttons">
        <button type="button" className={`raid-btn fire${held.fire ? ' on' : ''}`} aria-label={spells[0].name} {...hold('fire')}>
          {spells[0].icon}
        </button>
        <button type="button" className="raid-btn s1" aria-label={spells[1].name} {...tap('skill1')}>
          {spells[1].icon}
        </button>
        <button type="button" className="raid-btn s2" aria-label={spells[2].name} {...tap('skill2')}>
          {spells[2].icon}
        </button>
        <button type="button" className="raid-btn ult" aria-label={spells[3].name} {...tap('ult')}>
          {spells[3].icon}
        </button>
        <button type="button" className="raid-btn dash" {...tap('dash')}>
          衝刺
        </button>
        <button type="button" className="raid-btn jump" {...tap('jump')}>
          跳
        </button>
        {canRevive && (
          <button type="button" className={`raid-btn revive${held.revive ? ' on' : ''}`} {...hold('revive')}>
            救人
          </button>
        )}
        {onReset && (
          <button
            type="button"
            className="raid-btn reset"
            aria-label="冷卻歸零"
            onPointerDown={(e) => {
              e.stopPropagation()
              onReset()
            }}
          >
            歸零
          </button>
        )}
      </div>
    </div>
  )
}
