import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'
import type { Day } from '../../calendar/dates'
import { fetchQuotes, type Quote } from '../../funcsay/quotes'

/** 日曆紙底下的每日一句，從幹話語錄裡照日期輪流挑。捲到這裡才抓；抓不到就不顯示 */
export default function DailyQuote({ day }: { day: Day }) {
  const ref = useRef<HTMLDivElement>(null)
  const [quote, setQuote] = useState<Quote | null>(null)

  useEffect(() => {
    const element = ref.current
    if (!element) return
    let stopped = false
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return
        observer.disconnect()
        fetchQuotes()
          .then(({ quotes }) => {
            // 不挑政治類，也不挑反應不好的（讚要有倒讚的兩倍以上）；太長的放不進日曆紙
            const good = quotes.filter((q) => !q.politics && q.love > q.hate * 2 && q.text.length <= 46)
            if (!stopped && good.length > 0) setQuote(good[day % good.length])
          })
          .catch(() => {})
      },
      { rootMargin: '200px' },
    )
    observer.observe(element)
    return () => {
      stopped = true
      observer.disconnect()
    }
  }, [day])

  return (
    <div ref={ref} className="day-quote">
      {quote && (
        <Link to="/funcsay">
          <q>{quote.text}</q>
        </Link>
      )}
    </div>
  )
}
