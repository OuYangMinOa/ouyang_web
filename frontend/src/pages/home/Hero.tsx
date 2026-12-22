import { useEffect, useState, type CSSProperties } from 'react'
import { clockLabel, DAY_MS, moonAt, moonName, sunAt, sunTimes, taipeiMidnight } from '../../scene/sky'
import Vista from '../../scene/Vista'
import { LEAD, OWNER, VISTA_NOTE } from '../homeContent'

const MINUTE = 60_000

/** 現在幾點，半分鐘更新一次 */
function useNow() {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), MINUTE / 2)
    return () => clearInterval(timer)
  }, [])
  return now
}

/** 一句話說天空現在的樣子 */
function skyNote(ms: number) {
  const sun = sunAt(ms)
  const morning = sun.progress < 0
  if (sun.altitude > 8) return '白天'
  if (sun.altitude > -0.833) return morning ? '太陽剛出來' : '太陽快下山了'
  if (sun.altitude > -6) return morning ? '天快亮了' : '天色剛暗下來'
  const moon = moonAt(ms)
  const name = moonName(moon)
  if (moon.lit < 0.03) return '今晚是新月，看不到月亮'
  if (moon.altitude > 0) return `${name}掛在天上`
  return moon.progress < 0 ? `${name}還沒出來` : `${name}下山了`
}

/** 首頁最上面：從七星山往南看台北，天色跟著台北現在的時間；可以拉到別的時間看看 */
export default function Hero() {
  const now = useNow()
  // 拉桿選的時間（午夜起算的分鐘）；null 是跟著現在走
  const [picked, setPicked] = useState<number | null>(null)
  const midnight = taipeiMidnight(now)
  const ms = picked === null ? now : midnight + picked * MINUTE
  const minutes = Math.floor((ms - midnight) / MINUTE)
  const { rise, set } = sunTimes(now)
  const note = skyNote(ms)
  const percent = (at: number) => `${(((at - midnight) / DAY_MS) * 100).toFixed(2)}%`

  return (
    <Vista ms={ms} name={OWNER}>
      <div className="home-wrap hero-ground">
        <p className="hero-lead">{LEAD}</p>
        <div className="hero-clock">
          <p className="hero-time">
            <span className="hero-place">台北</span>
            <time>{clockLabel(ms)}</time>
            <span className="hero-note">{note}</span>
            {picked !== null && (
              <button type="button" className="link hero-now" onClick={() => setPicked(null)}>
                回到現在
              </button>
            )}
          </p>
          <input
            type="range"
            className="hero-range"
            min={0}
            max={1439}
            value={minutes}
            onChange={(e) => setPicked(Number(e.target.value))}
            aria-label="看台北別的時間"
            aria-valuetext={`${clockLabel(ms)}，${note}`}
            style={
              { '--rise': percent(rise), '--set': percent(set), '--at': (minutes / 1439).toFixed(4) } as CSSProperties
            }
          />
          <p className="hero-sun-times">
            <span>日出 {clockLabel(rise)}</span>
            <span>{VISTA_NOTE}</span>
            <span>日落 {clockLabel(set)}</span>
          </p>
        </div>
      </div>
    </Vista>
  )
}
