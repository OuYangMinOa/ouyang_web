import { useMemo, useState } from 'react'
import { Range } from '../image-kit/controls'
import { tone } from '../kit/audio'
import { freshRng } from '../kit/random'
import { Chips, Check, Stats, Tabs } from '../kit/ui'
import { luckOf, pull, pullsFor, spread, verdict, within, type Banner, type Pool } from './odds'
import { SpreadChart } from './SpreadChart'
import './gacha.css'

const PRESETS: { id: string; label: string; pool: Pool; used: number }[] = [
  { id: 'soft', label: '0.6%，90 抽保底', pool: { kind: 'hit', rate: 0.6, soft: 74, hard: 90, want: 1 }, used: 62 },
  { id: 'plain', label: '3%，沒有保底', pool: { kind: 'hit', rate: 3, soft: 0, hard: 0, want: 1 }, used: 40 },
  { id: 'spark', label: '1%，200 抽一定給', pool: { kind: 'hit', rate: 1, soft: 0, hard: 200, want: 1 }, used: 120 },
  { id: 'capsule', label: '扭蛋 6 款，只要那一款', pool: { kind: 'hit', rate: 16.7, soft: 0, hard: 0, want: 1 }, used: 5 },
  { id: 'six', label: '扭蛋 6 款全收集', pool: { kind: 'set', total: 6 }, used: 15 },
  { id: 'card', label: '零食小卡 20 款全收集', pool: { kind: 'set', total: 20 }, used: 80 },
]
const FIRST = PRESETS[0].pool as Banner

export default function Gacha() {
  const [banner, setBanner] = useState<Banner>(FIRST)
  const [total, setTotal] = useState(6)
  const [kind, setKind] = useState<Pool['kind']>('hit')
  const [used, setUsed] = useState(PRESETS[0].used)
  const [done, setDone] = useState(true)
  const pool: Pool = useMemo(() => (kind === 'hit' ? banner : { kind: 'set', total }), [kind, banner, total])
  const pdf = useMemo(() => spread(pool), [pool])
  const least = kind === 'hit' ? banner.want : total
  const tries = Math.max(done ? least : 1, used)
  const luck = done ? luckOf(pdf, tries) : 1 - within(pdf, tries)
  const v = verdict(luck)
  const set = (patch: Partial<Banner>) => setBanner({ ...banner, ...patch })
  const preset = PRESETS.find((p) => JSON.stringify(p.pool) === JSON.stringify(pool))?.id
  const top = Math.max(60, Math.ceil(pullsFor(pdf, 0.99) / 10) * 12)
  const share = Math.round(luck * 1000) / 10

  return (
    <div className="kit">
      <Chips
        label="常見的規則"
        value={preset ?? ''}
        options={PRESETS.map((p) => ({ value: p.id, label: p.label }))}
        onPick={(id) => {
          const p = PRESETS.find((x) => x.id === id)!
          setKind(p.pool.kind)
          if (p.pool.kind === 'hit') setBanner(p.pool)
          else setTotal(p.pool.total)
          setUsed(p.used)
          setDone(true)
        }}
      />
      <div className="kit-split">
        <div className="kit-col">
          <section className="card gacha-result">
            <span>{done ? '你比' : '這時候已經抽到的人有'}</span>
            <p className="kit-hero">{done ? `${share}%` : `${Math.round((1 - luck) * 1000) / 10}%`}</p>
            <span>{done ? '的人幸運' : ''}</span>
            <h2>{v.name}</h2>
            <p>{v.note}</p>
          </section>
          <figure className="gacha-figure">
            <figcaption>大家各在第幾抽達成（有顏色的是比你晚的人）</figcaption>
            <SpreadChart pdf={pdf} used={tries} />
          </figure>
        </div>
        <div className="kit-col">
          <Tabs
            label="目標"
            value={kind}
            options={[
              { value: 'hit', label: '抽到想要的' },
              { value: 'set', label: '集滿一套' },
            ]}
            onChange={setKind}
          />
          {kind === 'hit' ? (
            <>
              <label>
                中獎機率（%）
                <input type="number" inputMode="decimal" min={0.1} max={100} step={0.1} value={banner.rate} onChange={(e) => set({ rate: Math.min(100, Math.max(0.1, Number(e.target.value) || 0.1)) })} />
              </label>
              <Range label="保底" value={banner.hard} min={0} max={300} step={10} onChange={(hard) => set({ hard, soft: hard && banner.soft < hard ? banner.soft : 0 })} display={banner.hard ? `第 ${banner.hard} 抽一定中` : '沒有'} />
              {banner.hard > 0 && <Range label="機率從第幾抽開始上升" value={banner.soft} min={0} max={banner.hard - 1} onChange={(soft) => set({ soft })} display={banner.soft ? `第 ${banner.soft} 抽` : '不會上升'} />}
              <Range label="要抽到幾張" value={banner.want} min={1} max={7} onChange={(want) => set({ want })} display={`${banner.want} 張`} />
            </>
          ) : (
            <Range label="一套有幾款" value={total} min={2} max={60} onChange={setTotal} display={`${total} 款`} />
          )}
          <Range label="你抽了幾次" value={Math.min(tries, top)} min={done ? least : 1} max={top} onChange={setUsed} display={`${tries.toLocaleString()} 次`} />
          <Check checked={!done} onChange={(no) => setDone(!no)}>
            抽了這麼多次，還沒{kind === 'hit' ? '抽到' : '集滿'}
          </Check>
        </div>
      </div>
      <section>
        <h2>該準備幾抽</h2>
        <Stats
          items={[
            [0.1, '最幸運的一成'],
            [0.5, '一半的人'],
            [0.9, '九成的人'],
            [0.99, '保險起見（99%）'],
          ].map(([p, label]) => ({ label: label as string, value: `${pullsFor(pdf, p as number).toLocaleString()} 抽` }))}
        />
      </section>
      {kind === 'hit' && <Machine key={JSON.stringify(banner)} banner={banner} />}
      <p className="muted kit-notes">
        沒有保底的抽獎沒有記憶：前面槓龜一百次，下一抽的機率還是一樣，不會「快要中了」。機率 1% 的東西抽 100 次，也有 37% 的人什麼都沒有。
      </p>
    </div>
  )
}

type Ball = { hit: boolean; n: number }
type Run = { balls: Ball[]; count: number; since: number; hits: number[] }

/** 連抽 n 次；untilHit 是一直抽到中為止 */
function play(run: Run, banner: Banner, n: number, untilHit: boolean): Run {
  const rng = freshRng()
  let { count, since } = run
  const hits = [...run.hits]
  const balls: Ball[] = []
  for (let i = 0; i < n; i++) {
    const hit = pull(banner, since, rng)
    count++
    since = hit ? 0 : since + 1
    balls.push({ hit, n: count })
    if (hit) hits.push(count)
    if (hit && untilHit) break
  }
  return { balls: balls.slice(-10), count, since, hits }
}

/** 先用假的錢抽到過癮 */
function Machine({ banner }: { banner: Banner }) {
  const [run, setRun] = useState<Run>({ balls: [], count: 0, since: 0, hits: [] })
  const [price, setPrice] = useState(50)
  const go = (n: number, untilHit = false) => {
    const next = play(run, banner, n, untilHit)
    setRun(next)
    if (next.balls.some((b) => b.hit)) [784, 988, 1175, 1568].forEach((freq, i) => tone({ freq, at: 0.25 + i * 0.08, release: 0.5, volume: 0.12 }))
    else tone({ freq: 220, to: 160, release: 0.18, volume: 0.15, type: 'triangle' })
  }
  return (
    <section className="card gacha-machine">
      <h2>不用錢，先抽到過癮</h2>
      <div className="gacha-balls" key={run.count} aria-live="polite">
        {run.balls.length === 0 && <span className="muted">扭蛋機已經補滿了</span>}
        {run.balls.map((b, i) => (
          <span key={b.n} className={b.hit ? 'gacha-ball hit' : 'gacha-ball'} style={{ '--c': `var(--lot-${(b.n % 9) + 1})`, animationDelay: `${i * 40}ms` } as React.CSSProperties} title={`第 ${b.n} 抽`}>
            {b.hit ? '★' : ''}
          </span>
        ))}
      </div>
      <div className="kit-actions">
        <button type="button" onClick={() => go(1)}>
          抽一次
        </button>
        <button type="button" onClick={() => go(10)}>
          十連抽
        </button>
        <button type="button" className="secondary" onClick={() => go(5000, true)}>
          抽到中為止
        </button>
        {run.count > 0 && (
          <button type="button" className="secondary" onClick={() => setRun({ balls: [], count: 0, since: 0, hits: [] })}>
            重新開始
          </button>
        )}
      </div>
      <Range label="一抽多少錢" value={price} min={10} max={300} step={5} onChange={setPrice} display={`${price} 元`} />
      <Stats
        items={[
          { label: '抽了', value: `${run.count.toLocaleString()} 次` },
          { label: '中了', value: `${run.hits.length} 張`, hint: run.hits.length ? `第 ${run.hits.slice(-5).map((n) => n.toLocaleString()).join('、')} 抽` : undefined },
          { label: '剛剛省下', value: `${(run.count * price).toLocaleString()} 元`, hint: '還好是假的' },
        ]}
      />
    </section>
  )
}
