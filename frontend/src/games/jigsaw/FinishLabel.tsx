import { Link } from 'react-router'
import { Glyph } from './Glyph'
import type { LabelSpot } from './stage'
import type { Done, Info } from './types'

/** 名牌上最多列幾個人 */
const LISTED = 8

/** 拼完之後掛在畫框旁邊的說明牌，像美術館裡的作品標籤 */
export function FinishLabel({
  spot,
  info,
  title,
  done,
  onAgain,
  onClose,
}: {
  spot: LabelSpot
  info: Info
  title: string
  done: Done
  onAgain: () => void
  onClose: () => void
}) {
  const listed = done.by.slice(0, LISTED)
  const rest = done.people - listed.length
  return (
    <section
      className="jg-label"
      data-beside={spot.beside || undefined}
      style={spot.beside ? { left: spot.left, bottom: spot.bottom } : { top: spot.top }}
      aria-label="拼完了"
    >
      <button type="button" className="jg-icon plain" onClick={onClose} aria-label="收起說明牌" title="收起來，好好看圖">
        <Glyph name="close" size={18} />
      </button>
      <h2>{title}</h2>
      <p className="jg-label-facts">
        {info.cols * info.rows} 片，{info.cols} × {info.rows}
        <span>{new Date(done.at).toLocaleDateString('zh-TW', { year: 'numeric', month: 'long', day: 'numeric' })}完成</span>
        <span>拼了{duration(done.secs)}</span>
      </p>
      <ul className="jg-label-names" aria-label={`${done.people} 個人一起拼的`}>
        {listed.map(([name, n], i) => (
          <li key={i}>
            {name} <b>{n}</b>
          </li>
        ))}
        {rest > 0 && <li>還有 {rest} 個人</li>}
      </ul>
      <div className="jg-label-actions">
        <button type="button" onClick={onAgain}>
          <Glyph name="shuffle" size={18} />
          再拼一次
        </button>
        <Link className="jg-button quiet" to={`/games/jigsaw?from=${info.id}`}>
          換個片數
        </Link>
        <Link className="jg-button quiet" to="/games/jigsaw">
          拼別張圖
        </Link>
      </div>
    </section>
  )
}

function duration(secs: number): string {
  if (secs < 60) return ` ${Math.max(1, secs)} 秒`
  const minutes = Math.round(secs / 60)
  if (minutes < 60) return ` ${minutes} 分鐘`
  const [h, m] = [Math.floor(minutes / 60), minutes % 60]
  return m ? ` ${h} 小時 ${m} 分鐘` : ` ${h} 小時`
}
