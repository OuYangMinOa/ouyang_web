import type { CSSProperties, ReactNode } from 'react'
import { clockFace, dayPart, decimalTime, factors, GRID, han, lightTrip, litCells, marsTime, pad, roman, roughly, shichen, type Time } from './clocks'

export type Clock = { id: string; name: string; note: string; face: (t: Time) => ReactNode }

/** 指針；turn 是幾圈 */
const hand = (className: string, turn: number, length: number) => <line className={className} x1="50" y1="50" x2="50" y2={50 - length} transform={`rotate(${turn * 360} 50 50)`} />

export const CLOCKS: Clock[] = [
  {
    id: 'words',
    name: '國字方陣',
    note: '亮起來的字連起來念。半夜它會多管閒事，整點會喵一聲。',
    face: (t) => {
      const lit = litCells(t)
      return (
        <div className="oc-grid">
          {[...GRID.join('')].map((ch, i) => (
            <span key={i} className={lit.has(i) ? 'on' : undefined}>
              {ch}
            </span>
          ))}
        </div>
      )
    },
  },
  {
    id: 'reverse',
    name: '倒著走',
    note: '理髮廳的鏡子裡看到的就是這一面。數字也是反的，習慣之後會開始懷疑其他時鐘。',
    face: (t) => {
      const s = t.s + t.ms / 1000
      return (
        <svg viewBox="0 0 100 100" className="oc-dial">
          <circle cx="50" cy="50" r="47" />
          {Array.from({ length: 12 }, (_, i) => {
            const a = (-(i + 1) / 12) * 2 * Math.PI - Math.PI / 2
            return (
              <text key={i} x={50 + Math.cos(a) * 38} y={50 + Math.sin(a) * 38} textAnchor="middle" dominantBaseline="central">
                {i + 1}
              </text>
            )
          })}
          {hand('hour', -((t.h % 12) + t.m / 60) / 12, 22)}
          {hand('minute', -(t.m + s / 60) / 60, 32)}
          {hand('second', -Math.floor(s) / 60, 36)}
          <circle cx="50" cy="50" r="2.4" className="pin" />
        </svg>
      )
    },
  },
  {
    id: 'boba',
    name: '珍奶鐘',
    note: '杯底有幾顆珍珠就是幾點，奶茶喝到剩多少就是這個小時還剩多少。整點會自動續杯。',
    face: (t) => {
      const hour = t.h % 12 || 12
      const full = 1 - (t.m + t.s / 60) / 60
      const top = 86 - 58 * full
      // 杯子上寬下窄：y 越小越寬
      const side = (y: number) => 17 + ((92 - y) / 72) * 8
      return (
        <svg viewBox="0 0 100 100" className="oc-cup">
          <path className="tea" d={`M${50 - side(top)} ${top} L${50 + side(top)} ${top} L67 92 L33 92 Z`} />
          {Array.from({ length: hour }, (_, i) => (
            <circle key={i} className="pearl" cx={37.6 + (i % 4) * 8.2 + (Math.floor(i / 4) % 2) * 1.6} cy={87.6 - Math.floor(i / 4) * 7.6} r="3.7" />
          ))}
          <path className="cup" d="M25 20 L33 92 L67 92 L75 20" />
          <rect className="lid" x="21" y="14" width="58" height="7" rx="3" />
          <line className="straw" x1="58" y1="70" x2="68" y2="3" />
        </svg>
      )
    },
  },
  {
    id: 'shichen',
    name: '時辰',
    note: '古人一天只分十二段。每個時辰再分初、正，十五分鐘是一刻，「初刻」就是第零刻。',
    face: (t) => {
      const s = shichen(t)
      return (
        <>
          <strong className="oc-serif oc-xl">{s.name}</strong>
          <span className="oc-serif oc-m">{s.detail}</span>
          <span className="oc-s">{s.note}</span>
        </>
      )
    },
  },
  {
    id: 'rough',
    name: '差不多',
    note: '反正又沒有急著要去哪裡。',
    face: (t) => <strong className="oc-hand oc-l">{roughly(t)}</strong>,
  },
  {
    id: 'colour',
    name: '顏色鐘',
    note: '小時是紅、分鐘是綠、秒是藍，每一秒都是新的顏色。半夜最黑，晚上 11 點 59 分 59 秒最白。',
    face: (t) => {
      const [r, g, b] = [(t.h / 23) * 255, (t.m / 59) * 255, (t.s / 59) * 255].map(Math.round)
      const hex = `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`
      return (
        <div className={0.299 * r + 0.587 * g + 0.114 * b > 140 ? 'oc-colour light' : 'oc-colour'} style={{ background: hex }}>
          <strong className="oc-mono oc-m">{hex.toUpperCase()}</strong>
        </div>
      )
    },
  },
  {
    id: 'binary',
    name: '二進位',
    note: '每一直排是一個數字，由下往上是 1、2、4、8，亮的加起來。看得懂就可以假裝不經意地看錶。',
    face: (t) => (
      <div className="oc-bits">
        {[...pad(t.h), ...pad(t.m), ...pad(t.s)].map((d, c) =>
          [8, 4, 2, 1].map((bit, r) => <i key={`${c}${r}`} className={Number(d) & bit ? 'on' : undefined} style={{ gridColumn: c + 1 + Math.floor(c / 2), gridRow: r + 1 }} />),
        )}
      </div>
    ),
  },
  {
    id: 'today',
    name: '今天載入中',
    note: '系統會在午夜自動重新啟動。請不要關閉電源。',
    face: (t) => {
      const day = dayPart(t)
      const start = new Date(t.date.getFullYear(), 0, 1).getTime()
      const year = (t.date.getTime() - start) / (new Date(t.date.getFullYear() + 1, 0, 1).getTime() - start)
      const week = (((t.date.getDay() + 6) % 7) + day) / 7
      return (
        <div className="oc-bars">
          {([['今天', day, 2], ['這週', week, 2], ['今年', year, 3]] as const).map(([name, v, digits]) => (
            <div key={name}>
              <span>
                {name}
                <b className="oc-mono">{(v * 100).toFixed(digits)}%</b>
              </span>
              <i style={{ '--v': v } as CSSProperties} />
            </div>
          ))}
        </div>
      )
    },
  },
  {
    id: 'decimal',
    name: '十進位時間',
    note: '法國大革命時真的用過：一天十小時、一小時一百分、一分一百秒。用了一年多就沒人受得了。',
    face: (t) => {
      const d = decimalTime(t)
      return (
        <>
          <strong className="oc-mono oc-l">
            {d.h}:{pad(d.m)}:{pad(d.s)}
          </strong>
          <span className="oc-s">五點整是中午</span>
        </>
      )
    },
  },
  {
    id: 'prime',
    name: '質數鐘',
    note: '把時分秒連成一個六位數，拆成質因數。遇到質數那一秒會亮起來，平均每十幾秒一次。',
    face: (t) => {
      const n = t.h * 10000 + t.m * 100 + t.s
      const list = n > 1 ? factors(n) : []
      const prime = list.length === 1
      return (
        <div className={prime ? 'oc-prime on' : 'oc-prime'}>
          <strong className="oc-mono oc-l">{String(n).padStart(6, '0')}</strong>
          <span className="oc-mono oc-s">{prime ? '是質數！' : n < 2 ? '什麼都不是' : `= ${list.join('×')}`}</span>
        </div>
      )
    },
  },
  {
    id: 'mars',
    name: '火星時間',
    note: '火星的一天比地球多 39 分 35 秒，每天都可以多睡一下。這是火星本初子午線上的時間，公式來自 NASA。',
    face: (t) => {
      const m = marsTime(t.date)
      return (
        <>
          <strong className="oc-mono oc-l oc-mars">
            {pad(m.h)}:{pad(m.m)}:{pad(m.s)}
          </strong>
          <span className="oc-s">第 {m.sol.toLocaleString()} 個火星日</span>
        </>
      )
    },
  },
  {
    id: 'light',
    name: '光跑到哪了',
    note: '假設今天午夜有一束光從太陽出發，現在它在哪裡。光跑到地球要 8 分 19 秒。',
    face: (t) => {
      const l = lightTrip(t)
      return (
        <>
          <strong className="oc-mono oc-m">{l.far.toFixed(3)} 億公里</strong>
          <span className="oc-s">{l.text}</span>
        </>
      )
    },
  },
  {
    id: 'emoji',
    name: '表情符號',
    note: '傳訊息用的時鐘其實有 24 種，每半小時一種。大家都只用第一個。',
    face: (t) => (
      <>
        <span className="oc-xl">{clockFace(t)}</span>
        <span className="oc-s">
          {t.h >= 6 && t.h < 18 ? '☀️' : '🌙'} {pad(t.h)}:{pad(t.m)}
        </span>
      </>
    ),
  },
  {
    id: 'roman',
    name: '羅馬數字',
    note: '羅馬人沒有零，所以整點的分鐘寫成 N（拉丁文的「沒有」）。',
    face: (t) => (
      <div className="oc-roman oc-serif">
        <strong>{roman(t.h)}</strong>
        <strong>{roman(t.m)}</strong>
        <strong>{roman(t.s)}</strong>
      </div>
    ),
  },
  {
    id: 'unix',
    name: '電腦眼中的時間',
    note: '從 1970 年 1 月 1 日開始數的秒數，幾乎所有電腦都這樣記時間。數到 2,147,483,647（2038 年 1 月）時，很老的機器會壞掉。',
    face: (t) => (
      <>
        <strong className="oc-mono oc-m oc-term">{Math.floor(t.date.getTime() / 1000)}</strong>
        <span className="oc-s">秒</span>
      </>
    ),
  },
  {
    id: 'read',
    name: '一字不漏',
    note: '讀完的時候已經不準了。',
    face: (t) => (
      <span className="oc-serif oc-s oc-read">
        西元{[...String(t.date.getFullYear())].map((d) => '〇一二三四五六七八九'[Number(d)]).join('')}年{han(t.date.getMonth() + 1)}月{han(t.date.getDate())}日，{han(t.h)}點{han(t.m)}分{han(t.s)}秒
      </span>
    ),
  },
]
