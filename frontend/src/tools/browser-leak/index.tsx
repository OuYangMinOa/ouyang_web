import { useEffect, useState } from 'react'
import { hashText } from '../kit/random'
import { peek, type Fact, type Report } from './peek'
import '../kit/kit.css'
import './browser-leak.css'

export default function BrowserLeak() {
  const [report, setReport] = useState<Report | null>(null)
  useEffect(() => {
    let gone = false
    void peek().then((r) => {
      if (!gone) setReport(r)
    })
    return () => {
      gone = true
    }
  }, [])

  if (!report) return <p className="muted">偷看中…</p>
  return (
    <div className="kit">
      <section className="card leak-story">
        <h2>🕵️ 我什麼都沒問，但是我猜</h2>
        {report.story.map((s) => (
          <p key={s}>{s}</p>
        ))}
      </section>
      <p>
        你打開任何網站的那一刻，不用你同意，它就讀得到下面 {report.points} 件事。這一頁只在你的瀏覽器裡列出來給你看，沒有送到任何地方。
      </p>
      {part('你在哪裡', report.place)}
      {part('你用什麼', report.machine)}
      {part('你的習慣', report.habits)}
      {report.id && (
        <section className="card leak-print">
          <h2>你的瀏覽器指紋</h2>
          <Print code={report.id} />
          <code>{report.id.replace(/(.{4})(?=.)/g, '$1 ')}</code>
          <p>
            把上面這些全部加起來，再請瀏覽器畫一張圖，就會得到一組幾乎只有你有的號碼。就算清掉 Cookie、開無痕視窗，再回來通常還是同一組。你可以現在就開無痕視窗試試看。
          </p>
        </section>
      )}
      <section>
        <h2>想少漏一點</h2>
        <ul className="leak-tips">
          <li>Firefox、Safari 和 Brave 會故意把一部分的資料講得模糊，或每次都講得不太一樣。</li>
          <li>外掛裝越多、字型裝越多，你就越特別，也越好認。</li>
          <li>無痕視窗只是不留紀錄在你的電腦，網站還是看得到上面這些。</li>
          <li>最像路人的設定，就是什麼都不改。</li>
        </ul>
      </section>
    </div>
  )
}

const part = (title: string, list: Fact[]) => (
  <section>
    <h2>{title}</h2>
    <dl className="leak-list">
      {list.map((f) => (
        <div key={f.label}>
          <dt>{f.label}</dt>
          <dd>
            {f.value}
            {f.why && <span className="muted">{f.why}</span>}
          </dd>
        </div>
      ))}
    </dl>
  </section>
)

/** 用號碼畫一枚指紋：同一組號碼永遠長一樣 */
function Print({ code }: { code: string }) {
  const h = hashText(code)
  return (
    <svg className="leak-finger" viewBox="0 0 100 120" aria-hidden="true">
      {Array.from({ length: 9 }, (_, i) => {
        const r = 6 + i * 5
        const cut = 20 + ((h >>> i) % 60)
        return <ellipse key={i} cx={50 + ((h >>> (i * 2)) % 3) - 1} cy={62 - i * 0.8} rx={r * 0.82} ry={r * 1.12} pathLength="360" strokeDasharray={`${cut} ${4 + ((h >>> (i + 3)) % 9)} ${150 - cut} ${3 + ((h >>> (i + 5)) % 12)}`} strokeDashoffset={(h >>> i) % 360} />
      })}
    </svg>
  )
}
