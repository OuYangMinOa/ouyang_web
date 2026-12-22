import { useState } from 'react'
import { useFrame } from '../kit/canvas'
import { isText, useStored } from '../kit/store'
import { Tabs } from '../kit/ui'
import { GROUPS, value } from './counters'
import './world-now.css'

type From = 'open' | 'today' | 'birth'
const now = () => Date.now()

export default function WorldNow() {
  const [opened] = useState(now)
  const [time, setTime] = useState(now)
  const [from, setFrom] = useState<From>('open')
  const [birth, setBirth] = useStored('tools:world-now:birth', '2000-01-01', isText)
  // 一秒更新十幾次就夠順了
  useFrame(() => setTime((t) => (Date.now() - t > 70 ? Date.now() : t)))

  const born = new Date(`${birth}T00:00:00`).getTime()
  const valid = Number.isFinite(born) && born < time
  const start = from === 'open' ? opened : from === 'today' ? new Date(time).setHours(0, 0, 0, 0) : valid ? born : opened
  const seconds = Math.max(0, (time - start) / 1000)
  const [d, h, m, s] = [Math.floor(seconds / 86400), Math.floor(seconds / 3600) % 24, Math.floor(seconds / 60) % 60, Math.floor(seconds) % 60]

  return (
    <div className="kit">
      <Tabs
        label="從什麼時候開始算"
        value={from}
        options={[
          { value: 'open', label: '打開這一頁之後' },
          { value: 'today', label: '從今天零點' },
          { value: 'birth', label: '從我出生' },
        ]}
        onChange={setFrom}
      />
      {from === 'birth' && (
        <label>
          生日
          <input type="date" value={birth} min="1900-01-01" onChange={(e) => setBirth(e.target.value)} />
        </label>
      )}
      <p className="wn-time">
        已經過了{' '}
        <strong>
          {d > 0 && `${d.toLocaleString()} 天 `}
          {(d > 0 || h > 0) && `${h} 小時 `}
          {(d > 0 || h > 0 || m > 0) && `${m} 分 `}
          {s} 秒
        </strong>
        ，這段時間裡
      </p>
      {GROUPS.map((g) => (
        <section key={g.id}>
          <h2>{g.name}</h2>
          <ul className="wn-list">
            {g.list.map((c) => (
              <li key={c.id}>
                <span className="wn-icon" aria-hidden="true">
                  {c.icon}
                </span>
                <div>
                  <span>{c.label}</span>
                  <strong>{value(c, seconds)}</strong>
                  <span className="muted">{c.note}</span>
                </div>
              </li>
            ))}
          </ul>
        </section>
      ))}
      <div className="muted kit-notes">
        <p>
          這些不是即時資料，是用平均速度推算的，好讓你感覺到「現在」有多忙。出生人數來自聯合國人口推估（2023 年，經 Our World in Data 整理，CC BY），閃電來自 NASA 衛星觀測，電子郵件是 Radicati Group 對 2025 年的估計，手搖飲是經濟部幾年前的統計，其他是教科書上的常見數字。
        </p>
      </div>
    </div>
  )
}
