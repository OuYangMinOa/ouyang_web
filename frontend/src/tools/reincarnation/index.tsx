import { useMemo, useRef, useState } from 'react'
import { hiss, tone } from '../kit/audio'
import { CopyButton, Stats, Tabs } from '../kit/ui'
import { freshRng } from '../kit/random'
import { BIRTHS } from './births'
import { SPECIES } from './species'
import './reincarnation.css'

const MODES = [
  { value: 'human', label: '投胎當人', icon: '👶' },
  { value: 'life', label: '眾生平等', icon: '🪱' },
] as const

type Pool = { key: string; icon: string; name: string; weight: number }[]

const COUNTRIES: Pool = BIRTHS.map(([code, name, births]) => ({
  key: code,
  icon: String.fromCodePoint(...[...code].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65)),
  name,
  weight: births,
}))
const CREATURES: Pool = SPECIES.map((s) => ({ key: s.id, icon: s.icon, name: s.name, weight: s.count }))

/** 依權重抽很多次：先算累加，再二分搜尋，一次抽一百萬個也很快 */
function createDrawer(pool: Pool) {
  const sums: number[] = []
  let total = 0
  for (const p of pool) sums.push((total += p.weight))
  const rng = freshRng()
  return () => {
    // 眾生的總數超過亂數的解析度，兩個亂數合起來用
    const target = (rng.next() + rng.next() / 2 ** 32) * total
    let low = 0
    let high = sums.length - 1
    while (low < high) {
      const mid = (low + high) >> 1
      if (sums[mid] > target) high = mid
      else low = mid + 1
    }
    return low
  }
}

const count = (n: number) => (n >= 1e4 ? `${Number((n / (n >= 1e8 ? 1e8 : 1e4)).toPrecision(3)).toLocaleString('zh-TW')} ${n >= 1e8 ? '億' : '萬'}` : Math.round(n).toLocaleString('zh-TW'))

export default function Reincarnation() {
  const [mode, setMode] = useState<'human' | 'life'>('human')
  return (
    <div className="kit">
      <Tabs label="模式" value={mode} options={MODES} onChange={setMode} />
      <Wheel key={mode} mode={mode} />
    </div>
  )
}

function Wheel({ mode }: { mode: 'human' | 'life' }) {
  const pool = mode === 'human' ? COUNTRIES : CREATURES
  const home = pool.findIndex((p) => p.key === (mode === 'human' ? 'TW' : 'human'))
  const total = useMemo(() => pool.reduce((sum, p) => sum + p.weight, 0), [pool])
  const drawer = useRef<ReturnType<typeof createDrawer>>(null)
  const draw = () => (drawer.current ??= createDrawer(pool))()
  const [result, setResult] = useState<number | null>(null)
  const [tally, setTally] = useState<Map<number, number>>(new Map())
  const [message, setMessage] = useState('')

  const lives = [...tally.values()].reduce((a, b) => a + b, 0)
  const top = [...tally].sort((a, b) => b[1] - a[1]).slice(0, 8)
  const odds = (i: number) => total / pool[i].weight
  const creature = mode === 'life' && result !== null ? SPECIES[result] : null

  function live(times: number) {
    const next = new Map(tally)
    let last = 0
    for (let i = 0; i < times; i++) {
      last = draw()
      next.set(last, (next.get(last) ?? 0) + 1)
    }
    setTally(next)
    setResult(last)
    setMessage('')
    chime(last === home)
  }

  /** 一直投胎到台灣（或人類）為止；當人的機率太低，最多試三千萬次 */
  function untilHome() {
    const next = new Map(tally)
    const limit = mode === 'human' ? 1_000_000 : 30_000_000
    let tries = 0
    let last = -1
    while (last !== home && tries < limit) {
      last = draw()
      next.set(last, (next.get(last) ?? 0) + 1)
      tries++
    }
    setTally(next)
    setResult(last)
    chime(last === home)
    setMessage(
      last === home
        ? `投胎了 ${tries.toLocaleString('zh-TW')} 次，終於${mode === 'human' ? '回到台灣' : '當到人'}。`
        : `投胎了 ${count(tries)} 次還是沒當到人。平均要試 ${count(odds(home))} 次，這輩子請好好把握。`,
    )
  }

  return (
    <>
      <section className="reborn card" key={lives} aria-live="polite">
        {result === null ? (
          <>
            <span className="reborn-icon" aria-hidden="true">
              {mode === 'human' ? '🌏' : '🌌'}
            </span>
            <strong>{mode === 'human' ? '下輩子會出生在哪裡？' : '下輩子會變成什麼？'}</strong>
            <span className="muted">{mode === 'human' ? '依照各國一年真正的出生人數去抽' : '依照地球上各種動物的數量去抽，不挑'}</span>
          </>
        ) : (
          <>
            <span className="reborn-icon" aria-hidden="true">
              {pool[result].icon}
            </span>
            <strong>{pool[result].name}</strong>
            <span className="muted">
              {odds(result) < 1.95
                ? `機率 ${((100 * pool[result].weight) / total).toFixed(0)}%`
                : `每 ${count(odds(result))} 次投胎會有一次`}
              ，{mode === 'human' ? `一年有 ${count(pool[result].weight)} 個寶寶在這裡出生` : `地球上大約有 ${big(pool[result].weight)} 隻`}
            </span>
            {creature && (
              <p>
                {creature.note}
                <span className="muted">（壽命：{creature.life}）</span>
              </p>
            )}
            {message && <p className="reborn-message">{message}</p>}
          </>
        )}
      </section>

      <div className="kit-actions">
        <button type="button" onClick={() => live(1)}>
          {result === null ? '喝下孟婆湯' : '再投胎一次'}
        </button>
        <button type="button" className="secondary" onClick={() => live(1000)}>
          投胎 1,000 次
        </button>
        <button type="button" className="secondary" onClick={untilHome}>
          {mode === 'human' ? '投到台灣為止' : '投到當人為止'}
        </button>
      </div>

      {lives > 0 && (
        <>
          <Stats
            items={[
              { label: '已經活了', value: `${lives.toLocaleString('zh-TW')} 輩子` },
              {
                label: mode === 'human' ? '台灣' : '人類',
                value: `${(tally.get(home) ?? 0).toLocaleString('zh-TW')} 次`,
                hint: `平均 ${count(odds(home))} 次才有一次`,
              },
              { label: mode === 'human' ? '去過的國家' : '當過的動物', value: `${tally.size} / ${pool.length}` },
            ]}
          />
          <ol className="reborn-top">
            {top.map(([i, n]) => (
              <li key={i}>
                <span>
                  <span aria-hidden="true">{pool[i].icon}</span> {pool[i].name}
                </span>
                <span className="reborn-bar" style={{ width: `${(100 * n) / top[0][1]}%` }} />
                <span>{n.toLocaleString('zh-TW')}</span>
              </li>
            ))}
          </ol>
          {result !== null && (
            <CopyButton
              label="複製結果"
              text={
                lives === 1
                  ? `我下輩子會${mode === 'human' ? '出生在' : '變成'}${pool[result].icon}${pool[result].name}`
                  : `我投胎了 ${lives.toLocaleString('zh-TW')} 次，最常${mode === 'human' ? '出生在' : '變成'}${pool[top[0][0]].icon}${pool[top[0][0]].name}（${top[0][1].toLocaleString('zh-TW')} 次），${mode === 'human' ? '台灣' : '當人'}只有 ${tally.get(home) ?? 0} 次`
              }
            />
          )}
        </>
      )}
      <p className="muted kit-notes">
        {mode === 'human'
          ? `一年約有 ${count(total)} 個寶寶出生，其中在台灣的不到千分之一點一。資料：聯合國 World Population Prospects 2024，Our World in Data 整理（2023 年）。`
          : '動物的數量是科學家估計的數量級，誤差可以差好幾倍：線蟲（Nature 2019）、海裡的節肢動物和魚（PNAS 2018）、土裡的節肢動物（Science Advances 2023）、螞蟻（PNAS 2022）、野生哺乳類（PNAS 2023）、鳥（PNAS 2021）。細菌沒有算進去，不然你永遠是細菌。'}
      </p>
    </>
  )
}

const big = (n: number) => {
  if (n < 1e12) return count(n)
  const exp = Math.floor(Math.log10(n))
  return `${(n / 10 ** exp).toFixed(1).replace('.0', '')} × 10 的 ${exp} 次方`
}

function chime(good: boolean) {
  if (good) [523, 659, 784, 1047].forEach((freq, i) => tone({ freq, at: i * 0.09, release: 0.4, volume: 0.18 }))
  else {
    hiss({ freq: 500, to: 1800, release: 0.25, volume: 0.08 })
    tone({ freq: 660, at: 0.12, release: 0.25, volume: 0.12 })
  }
}
