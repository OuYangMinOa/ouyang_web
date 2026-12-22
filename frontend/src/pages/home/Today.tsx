import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { fromDay, longLabel, today, WEEKDAY_NAMES, type Day } from '../../calendar/dates'
import { daysOff, isDayOff, marksOf } from '../../calendar/holidays'
import { ganzhiYear, lunarLabel, lunarOf } from '../../calendar/lunar'
import { solarTerms } from '../../calendar/solarTerms'
import { timeAgo, useRemote, weatherCode, type ForecastReport, type QuakeSnapshot } from '../../weather/data'
import { SECTIONS } from '../homeContent'
import DailyQuote from './DailyQuote'
import Section from './Section'

const MINUTES = 60_000

/** 今天以後（不含今天）的下一個假日，和連在一起總共放幾天 */
function nextHoliday(from: Day) {
  const { year } = fromDay(from)
  const next = [...daysOff(year), ...daysOff(year + 1)].find((h) => h.day > from)
  if (!next) return null
  let [first, last] = [next.day, next.day]
  while (isDayOff(first - 1) && first - 1 > from) first--
  while (isDayOff(last + 1)) last++
  return { name: next.name.replace(/補假$/, ''), day: next.day, away: first - from, length: last - first + 1 }
}

/** 最近的節氣：今天剛好是就說今天，不然說下一個 */
function solarTerm(from: Day) {
  const { year } = fromDay(from)
  return [...solarTerms(year), ...solarTerms(year + 1)].find((t) => t.day >= from)
}

/** 日曆紙：跟真的一樣，放假的日子是紅字 */
function DayPaper({ day }: { day: Day }) {
  const { year, month, day: date, weekday } = fromDay(day)
  const lunar = lunarOf(day)
  const marks = marksOf(day)
  return (
    <div className={`day-paper ${isDayOff(day, marks) ? 'is-off' : ''}`}>
      <Link to="/calendar" className="day-paper-date" aria-label={`${year}年${longLabel(day)}，打開日曆`}>
        <span className="day-paper-month">
          <span>{year} 年</span>
          <span>{month} 月</span>
        </span>
        <strong>{date}</strong>
        <span className="day-paper-week">星期{WEEKDAY_NAMES[weekday]}</span>
        {lunar && (
          <span className="day-paper-lunar">
            {ganzhiYear(lunar.year)}
            {lunarLabel(lunar)}
          </span>
        )}
        {marks.length > 0 && <span className="day-paper-marks">{marks.map((m) => m.name).join('・')}</span>}
      </Link>
      <DailyQuote day={day} />
    </div>
  )
}

/** 一列：左邊一個大大的數字，右邊說那是什麼 */
function Row({ to, figure, unit, title, children }: { to: string; figure: ReactNode; unit?: string; title: ReactNode; children: ReactNode }) {
  return (
    <li>
      <Link to={to} className="today-row">
        <span className="today-figure">
          {figure}
          {unit && <small>{unit}</small>}
        </span>
        <span className="today-text">
          <strong>{title}</strong>
          <span>{children}</span>
        </span>
      </Link>
    </li>
  )
}

export default function Today() {
  const day = today()
  const { data: weather } = useRemote<ForecastReport>('/weather/forecast', 10 * MINUTES)
  const { data: quakes } = useRemote<QuakeSnapshot>('/weather/quakes', 5 * MINUTES)

  const taipei = weather?.cities.find((city) => city.id === 'taipei')
  const now = taipei?.current
  const daily = taipei?.daily
  // 沒有設定氣象署的金鑰時用美國 USGS 的，地名是英文，就只寫台灣附近
  const quake = (quakes?.lists.cwa ?? quakes?.lists.usgs_taiwan)?.[0]
  const epicenter = quakes?.lists.cwa ? quake?.location : '台灣附近'
  const holiday = nextHoliday(day)
  const term = solarTerm(day)

  return (
    <Section id="today" title={SECTIONS.today.title}>
      <div className="today">
        <DayPaper day={day} />
        <ul className="today-list">
          {now && (
            <Row
              to="/weather/forecast"
              figure={Math.round(now.temperature_2m)}
              unit="度"
              title={`台北${weatherCode(now.weather_code, now.is_day === 1).label}`}
            >
              {daily
                ? `今天 ${Math.round(daily.temperature_2m_min[0])}～${Math.round(daily.temperature_2m_max[0])} 度，降雨機率 ${daily.precipitation_probability_max[0]}%`
                : `體感 ${Math.round(now.apparent_temperature)} 度`}
            </Row>
          )}
          {holiday && (
            <Row to="/calendar/holidays" figure={holiday.away} unit="天後" title={`${holiday.name}${holiday.length > 2 ? '連假' : '放假'}`}>
              {longLabel(holiday.day)}
              {holiday.length > 1 && `，連放 ${holiday.length} 天`}
            </Row>
          )}
          {quake?.magnitude !== undefined && (
            <Row to="/weather/quake" figure={quake.magnitude.toFixed(1)} title={`最近的地震：${epicenter}`}>
              {timeAgo(quake.time)}
              {quake.max_intensity && `，最大震度 ${quake.max_intensity.replace(/級$/, '')} 級`}
              {quake.depth_km !== undefined && `，深度 ${Math.round(quake.depth_km)} 公里`}
            </Row>
          )}
          {term && (
            <Row
              to="/calendar/holidays"
              figure={term.day === day ? '今' : term.day - day}
              unit={term.day === day ? '天' : '天後'}
              title={term.name}
            >
              {longLabel(term.day)}，二十四節氣之一
            </Row>
          )}
        </ul>
      </div>
    </Section>
  )
}
