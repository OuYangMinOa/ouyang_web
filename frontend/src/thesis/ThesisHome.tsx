import { Link } from 'react-router'
import Icon from './icons'
import {
  ABSTRACT_EN,
  ABSTRACT_ZH,
  CONTENTS,
  formatBytes,
  loadLastPage,
  pageLabel,
  readerPath,
  THESIS,
  type TocEntry,
} from './thesis'
import TocTitle from './TocTitle'
import { useDocumentTitle } from './useDocumentTitle'
import './thesis.css'

/** 書上那種目錄：標題、點點點、頁碼；點了直接打開閱讀器捲到那一節 */
function Contents({ entries, depth = 0 }: { entries: TocEntry[]; depth?: number }) {
  return (
    <ol className={`th-toc depth-${depth}`}>
      {entries.map((entry) => (
        <li key={`${entry.num ?? ''}${entry.title}`}>
          <Link className="th-toc-row" to={readerPath(entry.page)} state={{ section: entry.num }}>
            {entry.num && <span className="th-toc-num">{entry.num}</span>}
            <span className="th-toc-title" lang="en">
              <TocTitle title={entry.title} />
            </span>
            <span className="th-toc-leader" aria-hidden="true" />
            <span className="th-toc-page">{pageLabel(entry.page)}</span>
          </Link>
          {entry.children && <Contents entries={entry.children} depth={depth + 1} />}
        </li>
      ))}
    </ol>
  )
}

/** 論文首頁：封面、基本資料、摘要和目錄，不用載入 PDF 就看得到 */
export default function ThesisHome() {
  useDocumentTitle(THESIS.title)
  const last = loadLastPage()

  return (
    <article className="thesis-home">
      <header className="th-hero">
        {/* 照論文封面的排法，點下去從封面開始讀 */}
        <Link className="th-cover" to={readerPath(1)} aria-label="從封面開始讀">
          <span className="th-cover-school">{THESIS.school}</span>
          <span className="th-cover-dept">{THESIS.department}</span>
          <span className="th-cover-degree">{THESIS.degree}</span>
          <span className="th-cover-title" lang="en">
            {THESIS.title}
          </span>
          <span className="th-cover-people">
            研究生：{THESIS.author}
            <br />
            指導教授：{THESIS.advisor}
          </span>
          <span className="th-cover-date">{THESIS.coverDate}</span>
        </Link>

        <div className="th-hero-text">
          <p className="th-eyebrow">
            {THESIS.school} {THESIS.department} · {THESIS.degree}
          </p>
          <h1 className="th-title" lang="en">
            {THESIS.title}
          </h1>
          <p className="th-summary">{THESIS.summary}</p>
          <dl className="th-meta">
            <div>
              <dt>研究生</dt>
              <dd>
                {THESIS.author} <span lang="en">({THESIS.authorEn})</span>
              </dd>
            </div>
            <div>
              <dt>指導教授</dt>
              <dd>{THESIS.advisor} 教授</dd>
            </div>
            <div>
              <dt>完成</dt>
              <dd>{THESIS.date}</dd>
            </div>
            <div>
              <dt>篇幅</dt>
              <dd>
                {THESIS.pages} 頁 · PDF {formatBytes(THESIS.bytes)}
              </dd>
            </div>
          </dl>
          <div className="th-actions">
            <Link className="th-btn primary" to={readerPath(last ?? undefined)}>
              <Icon name="book" />
              {last ? `繼續閱讀（第 ${pageLabel(last)} 頁）` : '線上閱讀'}
            </Link>
            {last && (
              <Link className="th-btn" to={readerPath(1)}>
                從頭讀
              </Link>
            )}
            <a className="th-btn" href={THESIS.pdf} download={THESIS.downloadName}>
              <Icon name="download" />
              下載 PDF
            </a>
            <a className="th-btn" href={THESIS.github} target="_blank" rel="noreferrer">
              <Icon name="external" />
              GitHub
            </a>
          </div>
        </div>
      </header>

      <section className="th-section">
        <h2>摘要</h2>
        <p className="th-abstract">{ABSTRACT_ZH}</p>
      </section>

      <section className="th-section" lang="en">
        <h2>Abstract</h2>
        <p className="th-abstract">{ABSTRACT_EN}</p>
      </section>

      <section className="th-section">
        <h2>目錄</h2>
        <p className="muted th-section-note">點章節直接打開那一頁；頁碼是論文上印的。</p>
        <Contents entries={CONTENTS} />
      </section>
    </article>
  )
}
