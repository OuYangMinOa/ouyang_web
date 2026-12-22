import { useEffect, useMemo, useRef, useState } from 'react'
import { fromDay, longLabel, parseDay } from '../../calendar/dates'
import { lunarLabel, lunarOf } from '../../calendar/lunar'
import { cssColor, newCanvas } from '../kit/canvas'
import { CopyButton, ImageButtons, Stats, Tabs } from '../kit/ui'
import { isText, useStored } from '../kit/store'
import { drawMoon, elongation, litOf, litTogether, MONTH, nextPhase, phaseName } from './moon'
import './birth-moon.css'

const SIZE = 440
const MODES = [
  { value: 'one', label: '我的月亮', icon: '🌙' },
  { value: 'two', label: '兩個人的月亮', icon: '🌓' },
] as const

const validDate = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d\d-\d\d$/.test(v) && v >= '1901-01-01' && v <= '2099-12-31'
const at = (date: string, time: string) => new Date(`${date}T${/^\d\d:\d\d$/.test(time) ? time : '20:00'}:00`)

export default function BirthMoon() {
  const [mode, setMode] = useState<'one' | 'two'>('one')
  const [date, setDate] = useStored('tools:birth-moon:date', '2000-01-01', validDate)
  const [time, setTime] = useStored('tools:birth-moon:time', '20:00', isText)
  const [other, setOther] = useStored('tools:birth-moon:other', '1998-08-15', validDate)
  const [now] = useState(() => new Date())

  const mine = elongation(at(date, time))
  const theirs = elongation(at(other, '20:00'))
  const two = mode === 'two'
  const phase = phaseName(mine)
  const lunar = lunarOf(parseDay(date))
  const born = at(date, time)
  const together = litTogether(mine, theirs)

  const facts = useMemo(() => {
    const firstFull = nextPhase(born, 180)
    const fulls = now < firstFull ? 0 : 1 + Math.floor((now.getTime() - firstFull.getTime()) / (MONTH * 86_400_000))
    const same = nextPhase(now, mine)
    const next = new Date(born)
    next.setFullYear(now.getFullYear())
    if (next < now) next.setFullYear(now.getFullYear() + 1)
    return { fulls, same, next }
    // born 由 date、time 決定
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [date, time, mine, now])

  const day = (d: Date) => `${d.getFullYear()} 年 ${d.getMonth() + 1} 月 ${d.getDate()} 日`

  return (
    <div className="kit">
      <Tabs label="模式" value={mode} options={MODES} onChange={setMode} />
      <div className="moon-form">
        <label>
          {two ? '你的生日' : '出生的日子'}
          <input type="date" value={date} min="1901-01-01" max="2099-12-31" onChange={(e) => validDate(e.target.value) && setDate(e.target.value)} />
        </label>
        {two ? (
          <label>
            對方的生日
            <input type="date" value={other} min="1901-01-01" max="2099-12-31" onChange={(e) => validDate(e.target.value) && setOther(e.target.value)} />
          </label>
        ) : (
          <label>
            時間（不知道就不用改）
            <input type="time" value={time} onChange={(e) => e.target.value && setTime(e.target.value)} />
          </label>
        )}
      </div>

      <figure className="moon-sky">
        <Moon angles={two ? [mine, theirs] : [mine]} label={two ? `兩個月亮疊在一起，亮了 ${Math.round(together * 100)}%` : `${phase.name}，亮了 ${Math.round(litOf(mine) * 100)}%`} />
        <figcaption>
          {two ? (
            <>
              <strong>合起來有 {Math.round(together * 100)}% 圓</strong>
              <span>{together > 0.97 ? '你們剛好湊成一個滿月。這種事不是每天都有。' : together > 0.75 ? '差一點點就圓滿了，剩下的靠平常努力。' : together > 0.5 ? '各自發光，重疊的地方是默契。' : '兩個人的月亮都很害羞，適合一起看星星。'}</span>
            </>
          ) : (
            <>
              <strong>
                {phase.icon} {phase.name}
              </strong>
              <span>{phase.text}</span>
            </>
          )}
        </figcaption>
      </figure>

      {!two && (
        <Stats
          items={[
            { label: '亮面', value: `${Math.round(litOf(mine) * 100)}%`, hint: `月齡 ${((mine / 360) * MONTH).toFixed(1)} 天` },
            ...(lunar ? [{ label: '農曆', value: lunarLabel(lunar), hint: longLabel(parseDay(date)) }] : []),
            { label: '出生到現在的滿月', value: `${facts.fulls.toLocaleString()} 次`, hint: '你抬頭看了幾次？' },
            { label: '下次出現一樣的月亮', value: day(facts.same).slice(7), hint: day(facts.same) },
            { label: `${facts.next.getFullYear()} 年生日的月亮`, value: `${phaseName(elongation(facts.next)).icon} ${phaseName(elongation(facts.next)).name}`, hint: `亮 ${Math.round(litOf(elongation(facts.next)) * 100)}%` },
          ]}
        />
      )}
      <ImageButtons render={() => card(two ? [mine, theirs] : [mine], two ? [date, other] : [date])} name={two ? '兩個人的月亮' : `${date}的月亮`}>
        <CopyButton
          label="複製文字"
          text={two ? `我們出生那天的月亮，合起來有 ${Math.round(together * 100)}% 圓。` : `我出生那天的月亮是${phase.name}${phase.icon}，亮了 ${Math.round(litOf(mine) * 100)}%。`}
        />
      </ImageButtons>
      <p className="muted kit-notes">
        月亮的位置是當場算出來的（Meeus 的天文演算法），誤差大約半小時。畫面是在台灣看到的方向，南半球看起來會上下左右顛倒。生日只存在這個瀏覽器裡。
        {two && '　兩個人的時間都用晚上八點算。'}
      </p>
    </div>
  )
}

function Moon({ angles, label }: { angles: number[]; label: string }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const key = angles.map((a) => a.toFixed(2)).join(',')
  useEffect(() => {
    const canvas = ref.current
    const moon = drawMoon(SIZE, key.split(',').map(Number))
    const ctx = canvas?.getContext('2d')
    ctx?.clearRect(0, 0, SIZE, SIZE)
    ctx?.drawImage(moon, 0, 0)
  }, [key])
  return <canvas ref={ref} width={SIZE} height={SIZE} role="img" aria-label={label} />
}

function card(angles: number[], dates: string[]): HTMLCanvasElement {
  const W = 1080
  const H = 1350
  const { canvas, ctx } = newCanvas(W, H)
  const sky = ctx.createLinearGradient(0, 0, 0, H)
  sky.addColorStop(0, cssColor('--crt-bg'))
  sky.addColorStop(1, cssColor('--ww-night'))
  ctx.fillStyle = sky
  ctx.fillRect(0, 0, W, H)
  ctx.fillStyle = cssColor('--ww-night-text-h')
  for (let i = 0; i < 160; i++) {
    // 星星的位置用日期決定，同一天每次都一樣
    const s = Math.sin(i * 127.1 + parseDay(dates[0])) * 43758.5453
    const u = s - Math.floor(s)
    const v = (u * 7919) % 1
    ctx.globalAlpha = 0.15 + ((u * 31) % 1) * 0.6
    ctx.beginPath()
    ctx.arc(u * W, v * H, 0.8 + ((v * 17) % 1) * 1.6, 0, 7)
    ctx.fill()
  }
  ctx.globalAlpha = 1
  ctx.shadowColor = cssColor('--ww-moon')
  ctx.shadowBlur = 90
  ctx.drawImage(drawMoon(720, angles), (W - 720) / 2, 150)
  ctx.shadowBlur = 0
  ctx.textAlign = 'center'
  const serif = cssColor('--serif')
  const phase = phaseName(angles[0])
  ctx.font = `700 68px ${serif}`
  ctx.fillText(angles.length > 1 ? `合起來有 ${Math.round(litTogether(angles[0], angles[1]) * 100)}% 圓` : phase.name, W / 2, 1010)
  ctx.font = `400 38px ${serif}`
  const label = (d: string) => {
    const { year, month, day } = fromDay(parseDay(d))
    return `${year}.${month}.${day}`
  }
  ctx.fillText(angles.length > 1 ? dates.map(label).join('　＋　') : `${label(dates[0])}　亮了 ${Math.round(litOf(angles[0]) * 100)}%`, W / 2, 1085)
  if (angles.length === 1) {
    ctx.font = `400 34px ${serif}`
    ctx.fillText(phase.text, W / 2, 1155, W - 80)
  }
  ctx.globalAlpha = 0.5
  ctx.font = `400 26px ${serif}`
  ctx.fillText('ouyang.app/tools/birth-moon', W / 2, H - 60)
  return canvas
}
