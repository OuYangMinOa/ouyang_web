import { useEffect, useRef, useState } from 'react'
import { hiss, tone } from '../kit/audio'
import { reducedMotion } from '../kit/canvas'
import { pickOther } from '../kit/random'
import { isCount, useStored } from '../kit/store'
import { BADGES, EXTRA, STORY, type Effect, type Line } from './lines'
import '../kit/kit.css'
import './dont-press.css'

const DROPS = ['🌸', '⭐', '🍀', '🧋', '🥟', '🐟', '🎈', '🍋']

export default function DontPress() {
  const [count, setCount] = useStored('tools:dont-press:count', 0, isCount)
  const [line, setLine] = useState<Line | null>(null)
  const [down, setDown] = useState(false)
  const [scale, setScale] = useState(1)
  const [spot, setSpot] = useState({ x: 0, y: 0 })
  /** 混進來的假按鈕；真的那顆在 real 的位置 */
  const [crowd, setCrowd] = useState<{ size: number; real: number } | null>(null)
  const [effect, setEffect] = useState<Effect | null>(null)
  const [scold, setScold] = useState('')
  const stageRef = useRef<HTMLDivElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)

  // 一次性的怪事過一會兒就恢復
  useEffect(() => {
    if (!effect) return
    const timer = setTimeout(() => setEffect(null), effect === 'countdown' ? 3600 : effect === 'gray' || effect === 'upside' || effect === 'dark' ? 4200 : 1600)
    return () => clearTimeout(timer)
  }, [effect])

  function press() {
    const n = count + 1
    const next: Line = n <= STORY.length ? STORY[n - 1] : pickOther(EXTRA, line ?? undefined)
    setCount(n)
    setLine(next)
    setScold('')
    setEffect(next.effect ?? null)
    setCrowd(next.effect === 'multiply' ? { size: 9, real: Math.floor(Math.random() * 9) } : null)
    if (next.effect === 'shrink') setScale((s) => Math.max(0.34, s * 0.55))
    else if (next.effect === 'grow') setScale(1.5)
    else if (next.effect !== 'dodge') setScale((s) => (s > 1 ? 1 : Math.min(1, s * 1.35)))
    if (next.effect === 'dodge') {
      const box = stageRef.current!
      const room = { x: Math.max(0, box.clientWidth / 2 - 100), y: Math.max(0, box.clientHeight / 2 - 100) }
      setSpot((old) => ({ x: (old.x > 0 ? -1 : 1) * room.x * (0.5 + Math.random() * 0.5), y: (Math.random() * 2 - 1) * room.y }))
    } else setSpot({ x: 0, y: 0 })

    tone({ freq: 170, to: 90, attack: 0.001, release: 0.09, volume: 0.35 })
    hiss({ freq: 2400, attack: 0.001, release: 0.015, volume: 0.25 })
    if (next.effect === 'party') [523, 659, 784, 1047].forEach((freq, i) => tone({ freq, at: i * 0.09, release: 0.3, volume: 0.14, type: 'triangle' }))
    if (next.effect === 'countdown') [0, 1, 2].forEach((i) => tone({ freq: 880, at: i, release: 0.12, volume: 0.12, type: 'square' }))
    if (next.effect === 'fake') tone({ freq: 220, release: 0.4, volume: 0.1, type: 'square' })
    navigator.vibrate?.(18)

    const button = buttonRef.current
    if (reducedMotion() || !button) return
    if (next.effect === 'shake') stageRef.current?.animate([0, -9, 9, -7, 7, -4, 4, 0].map((x) => ({ transform: `translateX(${x}px)` })), { duration: 420 })
    if (next.effect === 'wobble') button.animate([{ rotate: '0deg' }, { rotate: '-9deg' }, { rotate: '8deg' }, { rotate: '-5deg' }, { rotate: '0deg' }], { duration: 600 })
    if (next.effect === 'spin') button.animate([{ rotate: '0deg' }, { rotate: '720deg' }], { duration: 900, easing: 'ease-in-out' })
  }

  const label = line?.label ?? '不要按'
  const badges = BADGES.filter((b) => count >= b.at)
  const next = BADGES.find((b) => b.at > count)

  const big = (i: number) => (
    <button
      key={i}
      ref={!crowd || crowd.real === i ? buttonRef : undefined}
      type="button"
      className={`press-button ${down && !crowd ? 'down' : ''}`}
      onPointerDown={() => setDown(true)}
      onPointerUp={() => setDown(false)}
      onPointerLeave={() => setDown(false)}
      onClick={() => {
        if (!crowd || crowd.real === i) press()
        else {
          setScold(['不是我。', '那是我表弟。', '差一點，再找。', '你按到路人了。'][i % 4])
          tone({ freq: 140, release: 0.2, volume: 0.15, type: 'square' })
        }
      }}
    >
      <span>{crowd && crowd.real !== i ? '不要按' : label}</span>
    </button>
  )

  return (
    <div className="kit">
      <p className="press-line" role="status">
        {scold || line?.text || (count > 0 ? '你又回來了。' : '這顆按鈕沒有任何功能，請不要按。')}
      </p>
      <div ref={stageRef} className={`press-stage ${effect ?? ''}`}>
        {crowd ? (
          <div className="press-crowd">{Array.from({ length: crowd.size }, (_, i) => big(i))}</div>
        ) : (
          <div className="press-single" style={{ transform: `translate(${spot.x}px, ${spot.y}px) scale(${scale})` }}>
            {big(0)}
          </div>
        )}
        {(effect === 'rain' || effect === 'party') && (
          <div className="press-rain" aria-hidden="true">
            {Array.from({ length: 34 }, (_, i) => (
              <span key={i} style={{ left: `${(i * 61.8) % 100}%`, animationDelay: `${((i * 29) % 34) * 0.022}s`, fontSize: 18 + ((i * 7) % 18) }}>
                {effect === 'party' ? '🎉' : DROPS[i % DROPS.length]}
              </span>
            ))}
          </div>
        )}
        {effect === 'countdown' && (
          <strong className="press-countdown" aria-hidden="true">
            <span>3</span>
            <span>2</span>
            <span>1</span>
          </strong>
        )}
      </div>
      <p className="press-count">
        已經按了 <strong>{count.toLocaleString()}</strong> 次
        {next && <span className="muted">　下一個成就還差 {(next.at - count).toLocaleString()} 次</span>}
      </p>
      {badges.length > 0 && (
        <ul className="press-badges" aria-label="成就">
          {badges.map((b) => (
            <li key={b.at} className="chip">
              {b.icon} {b.name}
            </li>
          ))}
        </ul>
      )}
      {count > 0 && (
        <p>
          <button type="button" className="link" onClick={() => (setCount(0), setLine(null), setScale(1), setSpot({ x: 0, y: 0 }), setCrowd(null))}>
            假裝沒按過，重新來
          </button>
        </p>
      )}
    </div>
  )
}
