import { useMemo, useState } from 'react'
import { formatDay, parseDay, today, WEEKDAY_NAMES } from '../../calendar/dates'
import { useAppearance } from '../../theme'
import { cssColor, newCanvas } from '../kit/canvas'
import { drawColumn, wrapText } from '../kit/draw'
import { CopyButton, ImageButtons, Tabs } from '../kit/ui'
import { useStored } from '../kit/store'
import { almanacOf, ROLES, type Almanac, type Role } from './content'
import './dev-almanac.css'

export default function DevAlmanac() {
  const [roleId, setRoleId] = useStored('tools:dev-almanac:role', 'dev', (v) => ROLES.some((r) => r.id === v))
  const [day, setDay] = useState(today)
  useAppearance()
  const role = ROLES.find((r) => r.id === roleId)!
  const a = useMemo(() => almanacOf(day, role), [day, role])

  const text = [
    `【${role.name}農民曆】${a.month}/${a.date} 星期${WEEKDAY_NAMES[a.week]}　農曆${a.lunar}　${a.pillar}`,
    `宜：${a.good.map((i) => `${i.name}（${i.note}）`).join('、')}`,
    `忌：${a.bad.map((i) => `${i.name}（${i.note}）`).join('、')}`,
    `吉位：${a.direction}　幸運色：${a.color}　幸運飲料：${a.drink}`,
    `今日咒語：${a.charm}`,
  ].join('\n')

  return (
    <div className="kit">
      <Tabs label="職業" value={roleId} options={ROLES.map((r) => ({ value: r.id, label: r.name, icon: r.icon }))} onChange={setRoleId} />
      <div className="kit-actions almanac-nav">
        <button type="button" className="secondary" onClick={() => setDay(day - 1)}>
          ← 前一天
        </button>
        <input type="date" value={formatDay(day)} min="1950-01-01" max="2099-12-31" aria-label="日期" onChange={(e) => e.target.value && setDay(parseDay(e.target.value))} />
        <button type="button" className="secondary" onClick={() => setDay(day + 1)}>
          後一天 →
        </button>
        {day !== today() && (
          <button type="button" className="secondary" onClick={() => setDay(today())}>
            今天
          </button>
        )}
      </div>

      <article className={`almanac ${a.off ? 'off' : ''}`} key={`${day}${roleId}`}>
        <header>
          <span>{a.yearName}</span>
          <span>
            {a.year} 年 {a.month} 月
          </span>
          <span>{a.pillar}</span>
        </header>
        <div className="almanac-day">
          <strong>{a.date}</strong>
          <span>
            星期{WEEKDAY_NAMES[a.week]}
            <br />
            農曆{a.lunar}
          </span>
          <span>
            {a.term}
            {a.marks.length > 0 && (
              <>
                <br />
                {a.marks.join('、')}
              </>
            )}
          </span>
        </div>
        <div className="almanac-yiji">
          <section className="yi">
            <h2>宜</h2>
            <ul>
              {a.good.map((i) => (
                <li key={i.name}>
                  <strong>{i.name}</strong>
                  <span>{i.note}</span>
                </li>
              ))}
            </ul>
          </section>
          <section className="ji">
            <h2>忌</h2>
            <ul>
              {a.bad.map((i) => (
                <li key={i.name}>
                  <strong>{i.name}</strong>
                  <span>{i.note}</span>
                </li>
              ))}
            </ul>
          </section>
        </div>
        <dl className="almanac-facts">
          {facts(a).map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
        <ol className="almanac-hours" aria-label="時辰吉凶">
          {a.hours.map((h) => (
            <li key={h.name} className={h.luck === '吉' ? 'good' : h.luck === '凶' ? 'bad' : ''} title={h.note}>
              <span>{h.name}</span>
              <small>{h.time}</small>
              <strong>{h.luck}</strong>
              <small>{h.note}</small>
            </li>
          ))}
        </ol>
      </article>

      <ImageButtons render={() => draw(a, role)} name={`${role.name}農民曆-${formatDay(day)}`}>
        <CopyButton text={text} label="複製文字" />
      </ImageButtons>
      <p className="muted kit-notes">農曆、干支、節氣和生肖沖煞是真的，其他都是電腦擲骰子。同一天同一個職業，大家看到的都一樣。</p>
    </div>
  )
}

const facts = (a: Almanac): [string, string][] => [
  ['沖煞', `${a.clash}，屬${a.clash[1]}的今天少說話`],
  ['吉位', a.direction],
  ['幸運色', a.color],
  ['幸運飲料', a.drink],
  ['貴人', a.helper],
  ['幸運數字', a.number],
  ['今日咒語', a.charm],
  ['整體運勢', '★'.repeat(a.stars) + '☆'.repeat(5 - a.stars)],
]

/** 畫成一張可以傳給同事的圖（直式日曆紙） */
function draw(a: Almanac, role: Role): HTMLCanvasElement {
  const W = 1080
  const H = 1500
  const { canvas, ctx } = newCanvas(W, H)
  const paper = cssColor('--sheet')
  const ink = cssColor('--sheet-ink')
  const red = cssColor('--sheet-red')
  const line = cssColor('--sheet-line')
  const serif = getComputedStyle(document.documentElement).getPropertyValue('--serif') || 'serif'
  const font = (size: number, weight = 400) => `${weight} ${size}px ${serif}`
  const main = a.off ? red : ink

  ctx.fillStyle = paper
  ctx.fillRect(0, 0, W, H)
  ctx.strokeStyle = red
  ctx.lineWidth = 6
  ctx.strokeRect(24, 24, W - 48, H - 48)
  ctx.lineWidth = 2
  ctx.strokeRect(36, 36, W - 72, H - 72)

  ctx.fillStyle = red
  ctx.fillRect(36, 36, W - 72, 84)
  ctx.fillStyle = paper
  ctx.textBaseline = 'middle'
  ctx.font = font(40, 700)
  ctx.textAlign = 'center'
  ctx.fillText(`${role.name}農民曆`, W / 2, 80)
  ctx.font = font(28)
  ctx.textAlign = 'left'
  ctx.fillText(a.yearName, 64, 80)
  ctx.textAlign = 'right'
  ctx.fillText(`${a.year} 年 ${a.month} 月`, W - 64, 80)

  ctx.fillStyle = main
  ctx.textAlign = 'center'
  ctx.font = font(300, 700)
  ctx.fillText(String(a.date), W / 2, 300)
  ctx.font = font(44, 700)
  drawColumn(ctx, `星期${WEEKDAY_NAMES[a.week]}`, 130, 180, 48)
  drawColumn(ctx, a.pillar, 210, 180, 44)
  drawColumn(ctx, `農曆${a.lunar}`, W - 130, 180, 44)
  ctx.font = font(30)
  ctx.fillText([a.term, ...a.marks].join('　'), W / 2, 478)

  const half = (title: string, color: string, items: { name: string; note: string }[], x: number) => {
    ctx.fillStyle = color
    ctx.beginPath()
    ctx.arc(x + 230, 590, 58, 0, 7)
    ctx.fill()
    ctx.fillStyle = paper
    ctx.font = font(72, 700)
    ctx.textAlign = 'center'
    ctx.fillText(title, x + 230, 594)
    let y = 700
    for (const i of items) {
      ctx.fillStyle = ink
      ctx.font = font(40, 700)
      ctx.fillText(i.name, x + 230, y)
      ctx.font = font(26)
      ctx.globalAlpha = 0.8
      for (const l of wrapText(ctx, i.note, 420)) {
        y += 38
        ctx.fillText(l, x + 230, y)
      }
      ctx.globalAlpha = 1
      y += 66
    }
  }
  half('宜', red, a.good, 60)
  half('忌', ink, a.bad, W / 2 + 20)
  ctx.strokeStyle = line
  ctx.beginPath()
  ctx.moveTo(W / 2, 530)
  ctx.lineTo(W / 2, 1130)
  ctx.moveTo(60, 1140)
  ctx.lineTo(W - 60, 1140)
  ctx.stroke()

  ctx.textAlign = 'left'
  facts(a).forEach(([k, v], i) => {
    const x = 80 + (i % 2) * (W / 2 - 40)
    const y = 1186 + Math.floor(i / 2) * 52
    ctx.fillStyle = red
    ctx.font = font(28, 700)
    ctx.fillText(k, x, y)
    ctx.fillStyle = ink
    ctx.font = font(28)
    ctx.fillText(v, x + 130, y, W / 2 - 200)
  })
  ctx.textAlign = 'center'
  ctx.fillStyle = ink
  ctx.globalAlpha = 0.6
  ctx.font = font(24)
  ctx.fillText('ouyang.app/tools/dev-almanac', W / 2, H - 70)
  return canvas
}
