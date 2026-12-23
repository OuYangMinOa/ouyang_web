import { useMemo, useState } from 'react'
import { fromDay, longLabel, today, type Day } from '../../calendar/dates'
import { parseIso, toIso } from '../date-calc/dateMath'
import { downloadBlob } from '../image-kit/files'
import { toIcs } from '../kit/ics'
import { isText, useStored } from '../kit/store'
import { Tabs } from '../kit/ui'
import { oddDays, todayNote, type OddDay } from './days'
import './odd-days.css'

type Person = { name: string; date: string }
type Item = OddDay & { who: string }
const isPeople = (v: unknown) => Array.isArray(v) && v.length > 0 && v.every((p: Person) => p && isText(p.name) && isText(p.date))
/** 往後找幾天 */
const AHEAD = 366 * 5

const dateLabel = (day: Day, now: Day) => `${fromDay(day).year !== fromDay(now).year ? `${fromDay(day).year} 年 ` : ''}${longLabel(day)}`

export default function OddDays() {
  const [people, setPeople] = useStored<Person[]>('tools:odd-days:people', [{ name: '我', date: '1998-03-08' }], isPeople)
  const [now] = useState(today)
  const [tab, setTab] = useState<'next' | 'past'>('next')
  const ready = useMemo(() => people.map((p) => ({ ...p, day: parseIso(p.date) })).filter((p): p is Person & { day: Day } => p.day !== null && p.day <= now + 366 && p.day > now - 366 * 130), [people, now])
  const items = useMemo(() => {
    const all: Item[] = ready.flatMap((p) => oddDays(p.day, now + AHEAD).map((d) => ({ ...d, who: p.name.trim() || '這一天' })))
    return all.sort((a, b) => a.day - b.day || b.rank - a.rank)
  }, [ready, now])
  const next = items.filter((i) => i.day >= now).slice(0, 24)
  const past = items.filter((i) => i.day < now && i.rank >= 6).reverse().slice(0, 24)
  const list = tab === 'next' ? next : past
  const solo = ready.length < 2

  const edit = (i: number, patch: Partial<Person>) => setPeople(people.map((p, k) => (k === i ? { ...p, ...patch } : p)))
  const save = (few: Item[]) => downloadBlob(new Blob([toIcs(few.map((i) => ({ ...i, title: solo ? i.title : `${i.who}：${i.title}` })))], { type: 'text/calendar' }), few.length === 1 ? `${few[0].title}.ics` : '奇怪紀念日.ics')

  return (
    <div className="kit">
      <section className="card">
        <ul className="odd-people">
          {people.map((p, i) => {
            const day = parseIso(p.date)
            const n = day === null ? 0 : now - day + 1
            return (
              <li key={i}>
                <input aria-label="名字" maxLength={12} value={p.name} placeholder="誰，或是什麼事" onChange={(e) => edit(i, { name: e.target.value })} />
                <input type="date" aria-label="日期" value={p.date} onChange={(e) => edit(i, { date: e.target.value })} />
                {people.length > 1 && (
                  <button type="button" className="link" aria-label={`刪除 ${p.name}`} onClick={() => setPeople(people.filter((_, k) => k !== i))}>
                    刪除
                  </button>
                )}
                {n > 0 && (
                  <p>
                    今天是第 <strong>{n.toLocaleString()}</strong> 天。{todayNote(n)}。
                  </p>
                )}
              </li>
            )
          })}
        </ul>
        {people.length < 10 && (
          <button type="button" className="secondary" onClick={() => setPeople([...people, { name: '', date: toIso(now - 1000) }])}>
            ＋ 再加一個人，或一件事
          </button>
        )}
      </section>

      <Tabs
        label="看哪些"
        value={tab}
        options={[
          { value: 'next', label: '快到了' },
          { value: 'past', label: '已經錯過的' },
        ]}
        onChange={setTab}
      />
      {list.length === 0 ? (
        <p className="muted">{ready.length === 0 ? '先填一個日期。' : '這裡什麼都沒有。'}</p>
      ) : (
        <ul className="odd-list">
          {list.map((i, k) => {
            const gap = Math.abs(i.day - now)
            return (
              <li key={`${i.day}${i.title}${k}`} className={i.rank >= 9 ? 'rare' : undefined}>
                <span className="odd-icon" aria-hidden="true">
                  {i.icon}
                </span>
                <div>
                  <strong>
                    {!solo && <em>{i.who}</em>}
                    {i.title}
                  </strong>
                  <span>{i.note}</span>
                  <small>{dateLabel(i.day, now)}</small>
                </div>
                <span className="odd-gap">{gap === 0 ? '就是今天！' : tab === 'next' ? `還有 ${gap.toLocaleString()} 天` : `${gap.toLocaleString()} 天前`}</span>
                {tab === 'next' && (
                  <button type="button" className="secondary" aria-label={`把${i.title}加到行事曆`} onClick={() => save([i])}>
                    加到行事曆
                  </button>
                )}
              </li>
            )
          })}
        </ul>
      )}
      {tab === 'next' && next.length > 1 && (
        <button type="button" onClick={() => save(next)}>
          全部加到行事曆（{next.length} 個）
        </button>
      )}
      <p className="muted kit-notes">除了生日，也可以填交往、開店、領養貓的日子。「第幾天」把第一天算進去；小時和秒是從那天的午夜開始算，最多差一天。日期只存在你的瀏覽器裡。</p>
    </div>
  )
}
