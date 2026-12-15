import { Fragment } from 'react'
import { Link } from 'react-router'
import './About.css'
import { ABOUT_LEAD, ABOUT_PAGE_TITLE, ABOUT_TITLE, BUILT_WITH, CONTACT, SOURCES, THESIS } from './aboutContent'
import './Home.css'
import { OWNER, PROFILE, UPDATED } from './homeContent'
import { usePageTitle } from './usePageTitle'

/**
 * 關於頁：作者、網站上有什麼、資料來源、技術、聯絡方式。
 * 打包時 scripts/site-catalog.mjs 照同樣的結構和 class 寫一份靜態 HTML（後端在 /about 回那份），改這裡要一起改那邊
 */
export default function About() {
  usePageTitle(ABOUT_PAGE_TITLE)

  return (
    <article className="about">
      <h1>{ABOUT_TITLE}</h1>
      <p className="about-lead">{ABOUT_LEAD}</p>

      <section>
        <h2>作者：{OWNER}</h2>
        {/* 經歷跟首頁同一份，樣式也共用 Home.css 的 home-profile */}
        <dl className="home-profile">
          {PROFILE.map((row) => (
            <div key={row.label}>
              <dt>{row.label}</dt>
              <dd>{row.to ? <Link to={row.to}>{row.value}</Link> : row.value}</dd>
            </div>
          ))}
        </dl>
        <p>
          {THESIS.text}
          <Link to="/thesis">{THESIS.link}</Link>。
        </p>
      </section>

      <section>
        <h2>資料從哪裡來</h2>
        <ul className="about-sources">
          {SOURCES.map((source) => (
            <li key={source.topic}>
              <strong>{source.topic}</strong>：
              {source.via.map((link, i) => (
                <Fragment key={link.url}>
                  {i > 0 && '、'}
                  <a href={link.url}>{link.name}</a>
                </Fragment>
              ))}
              。{source.note}
            </li>
          ))}
        </ul>
      </section>

      <section>
        <h2>怎麼做的</h2>
        <p>{BUILT_WITH}</p>
      </section>

      <section>
        <h2>聯絡</h2>
        <p>
          {CONTACT.label}：<a href={CONTACT.url}>{CONTACT.text}</a>
        </p>
      </section>

      <p className="muted about-updated">
        更新於 <time dateTime={UPDATED}>{UPDATED}</time>
      </p>
    </article>
  )
}
