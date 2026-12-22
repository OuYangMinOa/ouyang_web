import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { api } from '../api'
import TyphoonHome from '../weather/TyphoonHome'
import './Home.css'
import AppPlates from './home/AppPlates'
import Guestbook from './home/Guestbook'
import Hero from './home/Hero'
import Play from './home/Play'
import Today from './home/Today'
import ToolShelf from './home/ToolShelf'
import { GITHUB, HOME_TITLE, OWNER, PROFILE, UPDATED } from './homeContent'
import { usePageTitle } from './usePageTitle'

type Health = { status: string; env: string; commit: string; db: boolean }

const YEAR = new Date().getFullYear()

/** 名片：四件事排成一排 */
function Facts() {
  return (
    <dl className="home-wrap home-facts">
      {PROFILE.map((row) => (
        <div key={row.label}>
          <dt>{row.label}</dt>
          <dd>{row.to ? <Link to={row.to}>{row.value}</Link> : row.value}</dd>
        </div>
      ))}
    </dl>
  )
}

function Footer() {
  const [health, setHealth] = useState<Health | null>(null)

  useEffect(() => {
    api<Health>('/health').then(setHealth).catch(() => setHealth(null))
  }, [])

  const ok = health?.status === 'ok'
  return (
    <footer className="home-foot">
      <div className="home-wrap home-foot-row">
        <span>
          © {YEAR} {OWNER}・更新於 <time dateTime={UPDATED}>{UPDATED}</time>
        </span>
        <nav className="home-foot-links" aria-label="關於這個網站">
          <Link to="/about">關於</Link>
          <a href={GITHUB}>GitHub</a>
        </nav>
        <span className="home-foot-status">
          <span className={`dot ${health ? (ok ? 'ok' : 'bad') : ''}`} aria-hidden="true" />
          {health ? (ok ? '服務正常' : '服務有點狀況') : '連線中…'}・主機在東京
          {health && `・${health.env} ${health.commit.slice(0, 7)}`}
        </span>
      </div>
    </footer>
  )
}

/**
 * 首頁：風景和名字、名片、（颱風、）今天、來玩、小工具、其他 APP、留言牆。
 * 打包時 scripts/site-catalog.mjs 照同樣的結構和 class 寫一份靜態 HTML，改這裡要一起改那邊
 */
export default function Home() {
  usePageTitle(HOME_TITLE)

  return (
    <div className="home">
      <Hero />
      <Facts />
      {/* 有颱風的時候才出現 */}
      <TyphoonHome />
      <Today />
      <Play />
      <ToolShelf />
      <AppPlates />
      <Guestbook />
      <Footer />
    </div>
  )
}
