import { useEffect, useState } from 'react'
import { Fullscreen } from '../kit/ui'
import { readTime } from './clocks'
import { CLOCKS } from './faces'
import './odd-clocks.css'

function useTime() {
  const [time, setTime] = useState(() => readTime(new Date()))
  useEffect(() => {
    const timer = setInterval(() => setTime(readTime(new Date())), 200)
    return () => clearInterval(timer)
  }, [])
  return time
}

export default function OddClocks() {
  const time = useTime()
  const [open, setOpen] = useState<string | null>(null)
  const clock = CLOCKS.find((c) => c.id === open)
  return (
    <div className="kit">
      <p>同一個現在，{CLOCKS.length} 種寫法。點一個放大，當桌面時鐘用，螢幕不會自動變暗。</p>
      <ul className="oc-wall">
        {CLOCKS.map((c) => (
          <li key={c.id}>
            <button type="button" className="oc-card" aria-label={`${c.name}，放大`} onClick={() => setOpen(c.id)}>
              <span className="oc-face">{c.face(time)}</span>
              <span className="oc-name">{c.name}</span>
            </button>
          </li>
        ))}
      </ul>
      {clock && (
        <Fullscreen label={clock.name} className="oc-full" onClose={() => setOpen(null)}>
          <button type="button" className="kit-full-close" onClick={() => setOpen(null)}>
            關閉
          </button>
          <div className="oc-big">
            <div className="oc-face">{clock.face(time)}</div>
          </div>
          <p>{clock.note}</p>
        </Fullscreen>
      )}
    </div>
  )
}
