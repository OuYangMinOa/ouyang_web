import { useEffect, useMemo, useState } from 'react'
import { CopyButton } from '../kit/ui'
import { createRng, hashText } from '../kit/random'
import { loadStrokes } from '../kit/strokes'
import './name-match.css'

type Lookup = (ch: string) => number | null

/** 兩個名字的筆畫交錯排好，兩兩相加只留個位數，一直加到剩兩位 */
function pyramid(a: number[], b: number[]): number[][] {
  const row: number[] = []
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if (i < a.length) row.push(a[i])
    if (i < b.length) row.push(b[i])
  }
  const rows = [row]
  let digits = row.map((n) => n % 10)
  while (digits.length > 2) {
    digits = digits.slice(1).map((n, i) => (n + digits[i]) % 10)
    rows.push(digits)
  }
  return rows
}

const scoreOf = (rows: number[][]) => {
  const last = rows[rows.length - 1].map((n) => n % 10)
  const n = Number(last.join(''))
  return n === 0 ? 100 : n
}

const VERDICTS: [number, string][] = [
  [95, '上輩子一起被關過，這輩子還是分不開。'],
  [85, '你們可以共用一副耳機，也可以共用一包洋芋片的最後一片。'],
  [70, '很合。會為了吃什麼吵架，但最後都吃得很開心。'],
  [55, '不錯。適合一起去看電影，不適合一起組裝傢俱。'],
  [40, '普通好。有共同朋友在場的時候氣氛最好。'],
  [25, '你們對「準時」的定義可能不太一樣。'],
  [10, '建議保持一個走道的距離，彼此點頭微笑。'],
  [0, '筆畫說不行，但是筆畫懂什麼。'],
]

const RELATIONS = [
  { name: '談戀愛', icon: '💘', notes: ['會先互傳三個月的早安', '第一次約會就會走錯捷運出口', '會養一隻貓，然後兩個人都輸給牠', '吵架時會吵到忘記在吵什麼'] },
  { name: '當室友', icon: '🏠', notes: ['會為了冷氣溫度簽訂和平條約', '廁所衛生紙永遠是同一個人換', '冰箱會出現貼著名字的布丁', '默契好到不用講話，因為都不在家'] },
  { name: '一起創業', icon: '📈', notes: ['點子很多，執行的人在找', '公司名字會討論半年', '前三個月都在選椅子', '會成功，但賣的東西跟原本想的不一樣'] },
  { name: '一起旅行', icon: '🧳', notes: ['一個排行程、一個負責說「都可以」', '會在同一個路口繞三圈', '照片一千張，合照一張', '行李超重的是你，買紀念品的是對方'] },
  { name: '逃離喪屍', icon: '🧟', notes: ['一個會開車，一個會大叫', '會先回家拿充電線', '你們會活到最後，靠的是跑得比別人快', '有人會說「我們分頭找」，然後就沒有然後了'] },
]

const chars = (name: string) => [...name.replace(/[\s·．.]/g, '')].slice(0, 12)

export default function NameMatch() {
  const [a, setA] = useState('')
  const [b, setB] = useState('')
  const [lookup, setLookup] = useState<{ find: Lookup } | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    loadStrokes().then(
      (find) => setLookup({ find }),
      (e: Error) => setError(e.message),
    )
  }, [])

  const result = useMemo(() => {
    const [ca, cb] = [chars(a), chars(b)]
    if (!lookup || ca.length === 0 || cb.length === 0 || ca.length + cb.length < 3) return null
    const sa = ca.map(lookup.find)
    const sb = cb.map(lookup.find)
    const unknown = [...ca.filter((_, i) => sa[i] === null), ...cb.filter((_, i) => sb[i] === null)]
    if (unknown.length > 0) return { unknown }
    const na = sa as number[]
    const nb = sb as number[]
    const rows = pyramid(na, nb)
    return { unknown, ca, cb, na, nb, rows, forward: scoreOf(rows), back: scoreOf(pyramid(nb, na)), fix: improve(ca, na, cb, nb) }
  }, [a, b, lookup])

  const ok = result && 'rows' in result ? (result as Required<typeof result>) : null
  const rng = createRng(hashText([a.trim(), b.trim()].sort().join('&')))

  return (
    <div className="kit">
      <div className="match-names">
        <label>
          你
          <input value={a} maxLength={20} placeholder="你的名字" onChange={(e) => setA(e.target.value)} />
        </label>
        <span aria-hidden="true">💞</span>
        <label>
          對方
          <input value={b} maxLength={20} placeholder="那個人的名字" onChange={(e) => setB(e.target.value)} />
        </label>
      </div>
      {error && <p className="error">{error}</p>}
      {result && result.unknown.length > 0 && <p className="error">不知道「{result.unknown.join('、')}」是幾畫，請用中文或英文名字。</p>}
      {!result && !error && <p className="muted">寫上兩個人的名字，一路加到剩下兩個數字，就是傳說中的緣分指數。國小課本後面的空白頁都寫過這個。</p>}

      {ok && (
        <>
          <section className="card match-score">
            <div>
              <span>
                {a.trim()} 對 {b.trim()}
              </span>
              <strong className="kit-hero">{ok.forward}%</strong>
            </div>
            <div>
              <span>
                {b.trim()} 對 {a.trim()}
              </span>
              <strong className="kit-hero">{ok.back}%</strong>
            </div>
            <p>{VERDICTS.find(([min]) => Math.round((ok.forward + ok.back) / 2) >= min)![1]}</p>
          </section>

          <div className="match-pyramid" key={`${a}|${b}`}>
            <div className="match-row chars">
              {interleave(ok.ca, ok.cb).map((c, i) => (
                <span key={i} className={c.from}>
                  {c.value}
                </span>
              ))}
            </div>
            {ok.rows.map((row, r) => (
              <div key={r} className="match-row" style={{ animationDelay: `${r * 0.18}s` }}>
                {row.map((n, i) => (
                  <span key={i}>{n}</span>
                ))}
              </div>
            ))}
          </div>

          <section className="kit-col">
            <h2>如果你們一起…</h2>
            <ul className="match-relations">
              {RELATIONS.map((r) => {
                const n = 5 + rng.int(95)
                return (
                  <li key={r.name}>
                    <span className="match-name">
                      <span aria-hidden="true">{r.icon}</span> {r.name}
                    </span>
                    <span className="match-bar">
                      <span style={{ width: `${n}%` }} />
                    </span>
                    <strong>{n}%</strong>
                    <span className="muted">{rng.pick(r.notes)}</span>
                  </li>
                )
              })}
            </ul>
          </section>

          {ok.fix && (
            <p>
              想提高緣分？把{ok.fix.who === 'a' ? '你' : '對方'}名字裡的「{ok.fix.ch}」換成任何一個 <strong>{ok.fix.strokes} 畫</strong>的字，指數就會變成 <strong>{ok.fix.score}%</strong>。戶政事務所改名一輩子最多三次，請慎重。
            </p>
          )}
          <div className="kit-actions">
            <CopyButton text={`${a.trim()} 對 ${b.trim()} 的緣分是 ${ok.forward}%，${b.trim()} 對 ${a.trim()} 是 ${ok.back}%。`} label="複製結果" />
          </div>
        </>
      )}
      <p className="muted kit-notes">筆畫數來自 Unicode 的漢字資料庫（台灣的寫法），名字只在你的瀏覽器裡計算。指數沒有任何科學根據，喜歡的話直接去說。</p>
    </div>
  )
}

function interleave<T>(a: T[], b: T[]): { value: T; from: 'a' | 'b' }[] {
  const out: { value: T; from: 'a' | 'b' }[] = []
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if (i < a.length) out.push({ value: a[i], from: 'a' })
    if (i < b.length) out.push({ value: b[i], from: 'b' })
  }
  return out
}

/** 只改一個字（名字，不改姓）的筆畫，找出能讓兩邊指數最高的 */
function improve(ca: string[], na: number[], cb: string[], nb: number[]) {
  const average = (x: number[], y: number[]) => Math.round((scoreOf(pyramid(x, y)) + scoreOf(pyramid(y, x))) / 2)
  const current = average(na, nb)
  let best: { who: 'a' | 'b'; ch: string; strokes: number; score: number } | null = null
  for (const who of ['a', 'b'] as const) {
    const [names, strokes] = who === 'a' ? [ca, na] : [cb, nb]
    for (let i = 1; i < strokes.length; i++)
      for (let n = 1; n <= 24; n++) {
        const changed = strokes.with(i, n)
        const score = who === 'a' ? average(changed, nb) : average(na, changed)
        if (score > (best?.score ?? current)) best = { who, ch: names[i], strokes: n, score }
      }
  }
  return best
}
