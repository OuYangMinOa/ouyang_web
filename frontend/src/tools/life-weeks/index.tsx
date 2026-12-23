import { useEffect, useRef, useState } from 'react'
import { fromDay, today, type Day } from '../../calendar/dates'
import { useAppearance } from '../../theme'
import { parseIso, toIso } from '../date-calc/dateMath'
import { Range } from '../image-kit/controls'
import { cssColor, newCanvas } from '../kit/canvas'
import { isText, useStored } from '../kit/store'
import { ImageButtons, Stats } from '../kit/ui'
import { cellOf, stages, timesLeft, type Plan } from './life'
import './life-weeks.css'

type Mark = { date: string; name: string }
const FIRST: Plan = { birth: '1995-06-15', years: 80, work: 23, retire: 65 }
const isPlan = (v: unknown) => {
  const p = v as Plan
  return typeof v === 'object' && v !== null && isText(p.birth) && [p.years, p.work, p.retire].every((n) => Number.isInteger(n) && n > 0 && n <= 110)
}
const isMarks = (v: unknown) => Array.isArray(v) && v.every((m: Mark) => m && isText(m.date) && isText(m.name))

export default function LifeWeeks() {
  // 換主題時重新畫
  useAppearance()
  const [plan, setPlan] = useStored<Plan>('tools:life-weeks:plan', FIRST, isPlan)
  const [marks, setMarks] = useStored<Mark[]>('tools:life-weeks:marks', [], isMarks)
  const [parent, setParent] = useStored('tools:life-weeks:parent', { age: 60, times: 6 }, (v) => typeof (v as { age: number })?.age === 'number' && typeof (v as { times: number })?.times === 'number')
  const [now] = useState(today)
  const [draft, setDraft] = useState<Mark>({ date: toIso(now), name: '' })
  const ref = useRef<HTMLCanvasElement>(null)
  const birth = parseIso(plan.birth)
  const valid = birth !== null && birth <= now && now - birth < 120 * 366
  const here = valid ? cellOf(birth, now) : null
  const shown = marks.filter((m) => valid && (parseIso(m.date) ?? -1e9) >= birth)

  useEffect(() => {
    const canvas = ref.current
    if (!canvas || !valid) return
    const paint = () => draw(canvas.getContext('2d')!, plan, birth, now, shown, 14, 0, canvas.clientWidth)
    paint()
    const watch = new ResizeObserver(paint)
    watch.observe(canvas)
    return () => watch.disconnect()
  })

  const set = (patch: Partial<Plan>) => setPlan({ ...plan, ...patch })
  const weeks = valid ? Math.floor((now - birth) / 7) : 0
  const total = plan.years * 52
  const used = here ? Math.min(total, here.age * 52 + here.week) : 0
  const left = (month: number, day: number) => (valid ? timesLeft(birth, now, plan.years, month, day) : 0)

  return (
    <div className="kit">
      <div className="kit-split">
        <div className="kit-col">
          {valid ? (
            <>
              <div className="life-sheet">
                <canvas ref={ref} role="img" aria-label={`${plan.years} 年的人生，一格是一週，已經過了 ${weeks} 週`} />
              </div>
              <ul className="life-legend">
                {stages(plan).map((s) => (
                  <li key={s.name}>
                    <i style={{ background: `var(--lot-${s.color})` }} />
                    {s.name}
                  </li>
                ))}
                <li>
                  <i className="now" />
                  這一週
                </li>
              </ul>
              <ImageButtons render={() => picture(plan, birth, now, shown)} name="我的人生格子" />
            </>
          ) : (
            <p className="error">請填已經出生的日期。</p>
          )}
        </div>
        <div className="kit-col">
          <label>
            生日
            <input type="date" value={plan.birth} max={toIso(now)} onChange={(e) => set({ birth: e.target.value })} />
          </label>
          <Range label="畫到幾歲" value={plan.years} min={60} max={110} onChange={(years) => set({ years })} display={`${plan.years} 歲`} />
          <Range label="開始工作" value={plan.work} min={15} max={40} onChange={(work) => set({ work })} display={`${plan.work} 歲`} />
          <Range label="退休" value={plan.retire} min={41} max={85} onChange={(retire) => set({ retire })} display={`${plan.retire} 歲`} />
          <Stats
            items={[
              { label: '已經過了', value: `${weeks.toLocaleString()} 週` },
              { label: '格子用掉', value: `${((used / total) * 100).toFixed(1)}%` },
            ]}
          />
        </div>
      </div>

      <section>
        <h2>把大事標上去</h2>
        <form
          className="life-add"
          onSubmit={(e) => {
            e.preventDefault()
            if (!draft.name.trim() || parseIso(draft.date) === null) return
            setMarks([...marks, { date: draft.date, name: draft.name.trim() }].sort((a, b) => a.date.localeCompare(b.date)))
            setDraft({ ...draft, name: '' })
          }}
        >
          <input type="date" aria-label="日期" value={draft.date} onChange={(e) => setDraft({ ...draft, date: e.target.value })} />
          <input aria-label="發生什麼事" placeholder="搬家、認識你、養了貓" maxLength={16} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
          <button type="submit" disabled={!draft.name.trim()}>
            標上去
          </button>
        </form>
        {marks.length > 0 && (
          <ul className="life-marks">
            {marks.map((m, i) => {
              const day = parseIso(m.date)
              const cell = valid && day !== null && day >= birth ? cellOf(birth, day) : null
              return (
                <li key={`${m.date}${m.name}${i}`}>
                  <span>
                    ⭐ <strong>{m.name}</strong>
                    <small>
                      {m.date}
                      {cell ? `，${cell.age} 歲` : '，在你出生以前'}
                    </small>
                  </span>
                  <button type="button" className="link" aria-label={`刪除 ${m.name}`} onClick={() => setMarks(marks.filter((_, k) => k !== i))}>
                    刪除
                  </button>
                </li>
              )
            })}
          </ul>
        )}
      </section>

      {valid && here!.age < plan.years && (
        <section>
          <h2>到 {plan.years} 歲以前，大概還有</h2>
          <Stats
            items={[
              { label: '🎂 生日', value: `${plan.years - here!.age - 1} 次` },
              { label: '🏖️ 夏天', value: `${left(7, 1)} 個` },
              { label: '🎄 聖誕節', value: `${left(12, 25)} 次` },
              { label: '🛌 週末', value: `${Math.max(0, total - used).toLocaleString()} 個` },
            ]}
          />
          <div className="card life-parent">
            <p>
              爸媽現在 {parent.age} 歲，一年見 {parent.times} 次面。到他們 85 歲為止，
              {parent.age < 85 ? (
                <>
                  大概還會見 <strong>{((85 - parent.age) * parent.times).toLocaleString()}</strong> 次。
                </>
              ) : (
                <>每一次都是賺到的。</>
              )}
            </p>
            <Range label="爸媽的年紀" value={parent.age} min={35} max={100} onChange={(age) => setParent({ ...parent, age })} display={`${parent.age} 歲`} />
            <Range label="一年見幾次" value={parent.times} min={1} max={365} onChange={(times) => setParent({ ...parent, times })} display={parent.times === 365 ? '天天見' : `${parent.times} 次`} />
          </div>
        </section>
      )}
      <p className="muted kit-notes">一格是一週、一排是一年。這不是預言，只是一張尺。覺得可怕的話，今天就去把那件拖很久的事做掉；做不到，去吃個宵夜也算有用掉這一格。資料只存在你的瀏覽器裡。</p>
    </div>
  )
}

/** top 是從哪裡開始畫（存成圖片時上面有標題）；shown 是畫布在畫面上顯示多寬，手機上縮得很小，字要畫大一點才看得到 */
function draw(ctx: CanvasRenderingContext2D, plan: Plan, birth: Day, now: Day, marks: Mark[], cell: number, top = 0, shown = 0) {
  const gutter = cell * 2.4
  const canvas = ctx.canvas
  const w = gutter + 52 * cell + cell * 0.4
  const small = shown ? Math.max(1, w / shown) : 1
  const type = Math.max(cell * 0.86, 10 * small)
  const head = Math.max(cell * 1.3, type * 1.35)
  const h = plan.years * cell + head + cell * 0.3
  if (!top) {
    canvas.width = Math.round(w)
    canvas.height = Math.round(h)
  }
  const list = stages(plan)
  const color = list.map((s) => cssColor(`--lot-${s.color}`))
  const ink = cssColor('--text')
  const here = cellOf(birth, now)
  const box = cell * 0.8
  const spot = (age: number, week: number) => [gutter + week * cell, top + head + age * cell] as const
  ctx.fillStyle = ink
  ctx.font = `${type}px ${cssColor('--sans')}`
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'right'
  for (let y = 0; y < plan.years; y += small > 1.5 ? 10 : 5) ctx.fillText(String(y), gutter - cell * 0.5, spot(y, 0)[1] + box / 2)
  ctx.textAlign = 'center'
  for (const k of [1, 13, 26, 39, 52]) ctx.fillText(String(k), spot(0, k - 1)[0] + box / 2, top + head * 0.46)
  for (let age = 0; age < plan.years; age++) {
    const k = list.findLastIndex((s) => s.from <= age)
    for (let week = 0; week < 52; week++) {
      const [x, y] = spot(age, week)
      const past = age < here.age || (age === here.age && week < here.week)
      ctx.fillStyle = color[k]
      ctx.globalAlpha = past ? 1 : 0.22
      ctx.fillRect(x, y, box, box)
    }
  }
  ctx.globalAlpha = 1
  const [nx, ny] = spot(here.age, here.week)
  if (here.age < plan.years) {
    ctx.fillStyle = cssColor('--text-h')
    ctx.fillRect(nx - cell * 0.18, ny - cell * 0.18, box + cell * 0.36, box + cell * 0.36)
  }
  ctx.font = `${cell * 1.5}px ${cssColor('--sans')}`
  for (const m of marks) {
    const c = cellOf(birth, parseIso(m.date)!)
    if (c.age >= plan.years) continue
    const [x, y] = spot(c.age, c.week)
    ctx.fillText('⭐', x + box / 2, y + box / 2)
  }
}

function picture(plan: Plan, birth: Day, now: Day, marks: Mark[]) {
  const cell = 18
  const { canvas, ctx } = newCanvas(cell * 2.4 + 52 * cell + cell * 3, plan.years * cell + 210)
  ctx.fillStyle = cssColor('--bg')
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.fillStyle = cssColor('--text-h')
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'center'
  ctx.font = `700 44px ${cssColor('--sans')}`
  ctx.fillText(`${fromDay(birth).year} 年開始的人生`, canvas.width / 2, 56)
  ctx.save()
  ctx.translate(cell, 0)
  draw(ctx, plan, birth, now, marks, cell, 96)
  ctx.restore()
  ctx.fillStyle = cssColor('--text')
  ctx.textAlign = 'center'
  ctx.font = `22px ${cssColor('--sans')}`
  ctx.fillText('一格是一週，一排是一年・ouyang.app/tools/life-weeks', canvas.width / 2, canvas.height - 36)
  return canvas
}
