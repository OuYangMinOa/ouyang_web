import { useEffect, useRef, useState } from 'react'
import { Range } from '../image-kit/controls'
import { isCount, useStored } from '../kit/store'
import { boardOut, GROUPS, hush, KEYS, type Sound } from './sounds'
import '../kit/kit.css'
import './soundboard.css'

export default function Soundboard() {
  const [volume, setVolume] = useStored('tools:soundboard:volume', 80, isCount)
  /** 正在響的，值是第幾次按（同一顆連按，動畫才會重來），0 是沒有在響 */
  const [lit, setLit] = useState<Record<string, number>>({})
  const timers = useRef(new Map<string, number>())
  const count = useRef(0)

  function hit(sound: Sound) {
    const out = boardOut((volume / 100) ** 1.5 * 1.2)
    if (!out) return
    sound.play(out)
    clearTimeout(timers.current.get(sound.id))
    const n = ++count.current
    setLit((l) => ({ ...l, [sound.id]: n }))
    timers.current.set(
      sound.id,
      window.setTimeout(() => setLit((l) => ({ ...l, [sound.id]: 0 })), sound.seconds * 1000),
    )
  }
  function quiet() {
    hush()
    timers.current.forEach((t) => clearTimeout(t))
    setLit({})
  }

  const latest = useRef({ hit, quiet })
  useEffect(() => {
    latest.current = { hit, quiet }
  })
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || (e.target as HTMLElement).closest('input:not([type=range]), textarea, select')) return
      if (e.key === 'Escape') return latest.current.quiet()
      KEYS.forEach((row, g) => {
        const i = row.indexOf(e.key.toLowerCase())
        if (i >= 0) latest.current.hit(GROUPS[g].sounds[i])
      })
    }
    const list = timers.current
    document.addEventListener('keydown', down)
    return () => {
      document.removeEventListener('keydown', down)
      list.forEach((t) => clearTimeout(t))
      hush()
    }
  }, [])

  return (
    <div className="kit">
      <div className="board-bar">
        <Range label="音量" value={volume} min={0} max={100} onChange={setVolume} display={`${volume}%`} />
        <button type="button" className="danger" onClick={quiet}>
          全部安靜
        </button>
      </div>
      {GROUPS.map((group, g) => (
        <section key={group.name}>
          <h2>{group.name}</h2>
          <div className="board-row">
            {group.sounds.map((s, i) => (
              <button key={s.id} type="button" className={lit[s.id] ? 'board-pad on' : 'board-pad'} style={{ '--seconds': `${s.seconds}s` } as React.CSSProperties} onClick={() => hit(s)}>
                {lit[s.id] && <i key={lit[s.id]} className="board-time" />}
                <span className="board-icon" aria-hidden="true">
                  {s.icon}
                </span>
                <span>{s.name}</span>
                <kbd aria-hidden="true">{KEYS[g][i].toUpperCase()}</kbd>
              </button>
            ))}
          </div>
        </section>
      ))}
      <p className="muted kit-notes">
        可以疊著按。電腦上四排按鍵剛好對應四組音效，Esc 是全部安靜。全部都是用程式現場算出來的聲音，沒有錄音檔，所以每次按笑聲、掌聲和坐墊都會有一點不一樣。
      </p>
    </div>
  )
}
