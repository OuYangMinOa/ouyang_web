import { Suspense, useEffect, useRef, useState, type ComponentType, type ReactNode } from 'react'
import { BrowserRouter, Link, Navigate, NavLink, Route, Routes, useLocation, useNavigate } from 'react-router'
import { api, PERMISSIONS, type User } from './api'
import AppLauncher from './apps/AppLauncher'
import AppLayout, { AppMenu } from './apps/AppLayout'
import { canSeeApp, findAppByPath } from './apps/registry'
import { AuthProvider, RequireAuth, useAuth } from './auth'
import CalendarPage from './calendar/CalendarPage'
import HolidaysPage from './calendar/HolidaysPage'
import MyEventsPage from './calendar/MyEventsPage'
import { NavPinsProvider } from './components/navPins'
import { useMenu } from './components/useMenu'
import FeedbackButton from './feedback/FeedbackButton'
import FeedbackPage from './feedback/FeedbackPage'
import GamePage from './games/GamePage'
import GamesHub from './games/GamesHub'
import GamesLayout from './games/GamesLayout'
import LobbyPage from './games/lobby/LobbyPage'
import LolApp from './lol/LolApp'
import MatchPage from './lol/MatchPage'
import Overview from './lol/Overview'
import Schedule from './lol/Schedule'
import Standings from './lol/Standings'
import MusicApp from './music/MusicApp'
import MusicLibrary from './music/MusicLibrary'
import About from './pages/About'
import Account from './pages/Account'
import AdminAccess from './pages/admin/Access'
import AdminAi from './pages/admin/Ai'
import AdminFeedback from './pages/admin/Feedback'
import AdminGames from './pages/admin/Games'
import AdminHoneypot from './pages/admin/Honeypot'
import AdminRegistrations from './pages/admin/Registrations'
import AdminRoles from './pages/admin/Roles'
import AdminSystem from './pages/admin/System'
import AdminUsers from './pages/admin/Users'
import AdminVisits from './pages/admin/Visits'
import Home from './pages/Home'
import Login from './pages/Login'
import Register from './pages/Register'
import ToolPage from './tools/ToolPage'
import ToolsHub from './tools/ToolsHub'
import Appearance from './components/Appearance'
import DoodleDefs from './components/DoodleDefs'
import { lazyPage } from './lazyPage'
import QuakeAlert from './weather/QuakeAlert'
import { QuakeFeedProvider } from './weather/quakeFeed'
import './App.css'
// 塗鴉和山嵐風格的形狀要壓過 App.css 的基本樣式，一定要排在它後面
import './doodle.css'
import './mist.css'
import './sticker.css'
import './bloom.css'
import './dusk.css'
import './porcelain.css'

// 天氣與環境的頁面帶著 Leaflet 地圖，進到那一頁才下載
const WeatherHub = lazyPage(() => import('./weather/WeatherHub'))
const TyphoonPage = lazyPage(() => import('./weather/TyphoonPage'))
const TyphoonNames = lazyPage(() => import('./weather/TyphoonNames'))
const ForecastPage = lazyPage(() => import('./weather/ForecastPage'))
const QuakePage = lazyPage(() => import('./weather/QuakePage'))
// 米其林地圖：Leaflet 和整份餐廳資料都在這一頁才下載
const MichelinMap = lazyPage(() => import('./michelin/MichelinMap'))
const MyMichelin = lazyPage(() => import('./michelin/MyMichelin'))
const MichelinAvailability = lazyPage(() => import('./michelin/MichelinAvailability'))
// 隱藏頁面：不在任何選單裡，只有知道網址的人進得來；條碼函式庫也只在這頁下載
const DataMatrixPage = lazyPage(() => import('./datamatrix/DataMatrixPage'))
const ThreadsSetup = lazyPage(() => import('./threads/SetupPage'))
const ThreadsDownloads = lazyPage(() => import('./threads/DownloadsPage'))
const ThreadsPaste = lazyPage(() => import('./threads/PastePage'))
// AI 助手帶著 Markdown 的套件，進到那一頁才下載
const AiChatPage = lazyPage(() => import('./ai/chat/ChatPage'))
const AiToolsPage = lazyPage(() => import('./ai/chat/ToolsPage'))
const McpPage = lazyPage(() => import('./mcp/McpPage'))
const McpTest = lazyPage(() => import('./mcp/McpTest'))
const ChatPage = lazyPage(() => import('./chat/ChatPage'))
const AdminAiTools = lazyPage(() => import('./pages/admin/AiTools'))
const AdminAiUsage = lazyPage(() => import('./pages/admin/AiUsage'))
const AdminDrawWords = lazyPage(() => import('./pages/admin/DrawWords'))
const FuncSayApp = lazyPage(() => import('./funcsay/FuncSayApp'))
const FuncSayList = lazyPage(() => import('./funcsay/QuoteList'))
const FuncSayRandom = lazyPage(() => import('./funcsay/RandomQuote'))
// 詳細頁帶著產生 QR Code 的 bwip-js
const LinksPage = lazyPage(() => import('./links/LinksPage'))
const LinkPage = lazyPage(() => import('./links/LinkPage'))
// 碩士論文：閱讀器帶著 PDF.js，進到那一頁才下載
const ThesisHome = lazyPage(() => import('./thesis/ThesisHome'))
const ThesisReader = lazyPage(() => import('./thesis/ThesisReader'))

function Lazy({ page: Page }: { page: ComponentType }) {
  return (
    <Suspense fallback={<p className="muted">載入中…</p>}>
      <Page />
    </Suspense>
  )
}

function FuncSayFavorites() {
  return <FuncSayList favoritesOnly />
}

type Health = { status: string; env: string; version: string; db: boolean }

/** 右上角的帳號選單：版本、我的帳號、登出 */
function UserMenu({ user }: { user: User }) {
  const { logout } = useAuth()
  const navigate = useNavigate()
  const { ref: menuRef, ...menu } = useMenu()
  const [health, setHealth] = useState<Health | null>(null)

  useEffect(() => {
    api<Health>('/health').then(setHealth).catch(() => setHealth(null))
  }, [])

  async function signOut() {
    menu.close()
    await logout()
    navigate('/')
  }

  return (
    <div className="menu" ref={menuRef}>
      <button className="menu-button user-button" {...menu.button}>
        <span className="avatar" aria-hidden="true">
          {user.username.slice(0, 1).toUpperCase()}
        </span>
        <span className="user-name">{user.username}</span>
      </button>
      {menu.open && (
        <div id={menu.panelId} className="menu-panel end user-panel" onClick={menu.onPanelClick}>
          <div className="user-panel-head">
            <strong>{user.username}</strong>
            {health && (
              <span className={`badge ${health.status === 'ok' ? 'ok' : 'bad'}`}>
                {health.env} · v{health.version}
              </span>
            )}
          </div>
          <Link to="/account" className="menu-item">
            我的帳號
          </Link>
          <button type="button" className="menu-item" onClick={signOut}>
            登出
          </button>
        </div>
      )}
    </div>
  )
}

function Header() {
  const auth = useAuth()
  const { user } = auth
  const { pathname } = useLocation()
  const found = findAppByPath(pathname)
  // 沒有權限的 APP 不顯示它的選單，頁面本身會由 RequireAuth 擋下
  const app = found && canSeeApp(found, auth) ? found : undefined

  return (
    <header className={`site-header ${app ? 'in-app' : ''}`}>
      <Link to="/" className="brand">
        歐陽天地
      </Link>
      <AppLauncher current={app} />
      {app && <AppMenu app={app} />}
      <div className="header-end">
        <FeedbackButton />
        <Appearance />
        {user ? (
          <UserMenu user={user} />
        ) : (
          <NavLink to="/login" className="header-link">
            登入
          </NavLink>
        )}
      </div>
    </header>
  )
}

/**
 * 頁首和地震速報固定在畫面上方。高度寫進 `--site-top-h`，
 * 側邊欄這類也要黏在上方的元素才知道要往下讓多少（速報出現時頁首會變高）。
 */
function SiteTop({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const element = ref.current
    if (!element) return
    const root = document.documentElement
    const observer = new ResizeObserver(() => root.style.setProperty('--site-top-h', `${element.offsetHeight}px`))
    observer.observe(element)
    return () => {
      observer.disconnect()
      root.style.removeProperty('--site-top-h')
    }
  }, [])

  return (
    <div className="site-top" ref={ref}>
      {children}
    </div>
  )
}

function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <NavPinsProvider>
          <QuakeFeedProvider>
            <SiteTop>
              <Header />
              <QuakeAlert />
            </SiteTop>
            <main>
              <Routes>
                <Route path="/" element={<Home />} />
                <Route path="/games" element={<AppLayout />}>
                  <Route element={<GamesLayout />}>
                    <Route index element={<GamesHub />} />
                    <Route path="room/:code" element={<LobbyPage />} />
                    <Route path=":id" element={<GamePage />} />
                    <Route path="jigsaw/:puzzle" element={<GamePage id="jigsaw" />} />
                  </Route>
                </Route>
                <Route path="/calendar" element={<AppLayout />}>
                  <Route index element={<CalendarPage />} />
                  <Route path="holidays" element={<HolidaysPage />} />
                  <Route
                    path="events"
                    element={
                      <RequireAuth>
                        <MyEventsPage />
                      </RequireAuth>
                    }
                  />
                </Route>
                <Route path="/tools" element={<AppLayout />}>
                  <Route index element={<ToolsHub />} />
                  <Route path=":id" element={<ToolPage />} />
                </Route>
                <Route path="/music" element={<AppLayout />}>
                  {/* 播放器放在外層，切換頁面時音樂不會停 */}
                  <Route element={<MusicApp />}>
                    <Route index element={<MusicLibrary />} />
                    <Route path="favorites" element={<MusicLibrary favoritesOnly />} />
                  </Route>
                </Route>
                <Route path="/funcsay" element={<AppLayout />}>
                  {/* 語錄和自己按過的讚在外層抓一次，切換頁面不用重抓 */}
                  <Route element={<Lazy page={FuncSayApp} />}>
                    <Route index element={<Lazy page={FuncSayList} />} />
                    <Route path="random" element={<Lazy page={FuncSayRandom} />} />
                    <Route path="favorites" element={<Lazy page={FuncSayFavorites} />} />
                  </Route>
                </Route>
                <Route path="/weather" element={<AppLayout />}>
                  <Route index element={<Lazy page={WeatherHub} />} />
                  <Route path="typhoon" element={<Lazy page={TyphoonPage} />} />
                  <Route path="typhoon/names" element={<Lazy page={TyphoonNames} />} />
                  <Route path="forecast" element={<Lazy page={ForecastPage} />} />
                  <Route path="quake" element={<Lazy page={QuakePage} />} />
                </Route>
                <Route path="/michelin" element={<AppLayout />}>
                  <Route index element={<Lazy page={MichelinMap} />} />
                  <Route path="me" element={<Lazy page={MyMichelin} />} />
                  <Route path="availability" element={<Lazy page={MichelinAvailability} />} />
                  <Route path=":region" element={<Lazy page={MichelinMap} />} />
                </Route>
                <Route path="/lol" element={<AppLayout />}>
                  {/* 賽程和直播狀態在外層抓一次，切換頁面不用重抓 */}
                  <Route element={<LolApp />}>
                    <Route index element={<Overview />} />
                    <Route path="schedule" element={<Schedule />} />
                    <Route path="standings" element={<Standings />} />
                    <Route path="match/:id" element={<MatchPage />} />
                  </Route>
                </Route>
                <Route path="/thesis" element={<AppLayout />}>
                  <Route index element={<Lazy page={ThesisHome} />} />
                  {/* 讀到第幾頁放在 ?page=，重新整理或分享都停在那一頁 */}
                  <Route path="read" element={<Lazy page={ThesisReader} />} />
                </Route>
                <Route
                  path="/threads"
                  element={
                    <RequireAuth>
                      <AppLayout />
                    </RequireAuth>
                  }
                >
                  <Route index element={<Lazy page={ThreadsSetup} />} />
                  <Route path="paste" element={<Lazy page={ThreadsPaste} />} />
                  <Route path="downloads" element={<Lazy page={ThreadsDownloads} />} />
                </Route>
                <Route
                  path="/links"
                  element={
                    <RequireAuth>
                      <AppLayout />
                    </RequireAuth>
                  }
                >
                  <Route index element={<Lazy page={LinksPage} />} />
                  <Route path=":id" element={<Lazy page={LinkPage} />} />
                </Route>
                <Route
                  path="/ai"
                  element={
                    <RequireAuth>
                      <AppLayout />
                    </RequireAuth>
                  }
                >
                  {/* 哪個對話放在 ?c=：換對話不用換頁，第一次送出時建立對話，正在串流的回答不會中斷 */}
                  <Route index element={<Lazy page={AiChatPage} />} />
                  <Route path="tools" element={<Lazy page={AiToolsPage} />} />
                </Route>
                {/* 同一個網址也是給 AI 用的 MCP 伺服器：POST 由後端處理（mcp_server.rs），瀏覽器打開是這個頁面 */}
                <Route
                  path="/mcp"
                  element={
                    <RequireAuth>
                      <AppLayout />
                    </RequireAuth>
                  }
                >
                  <Route index element={<Lazy page={McpPage} />} />
                  <Route path="test" element={<Lazy page={McpTest} />} />
                </Route>
                <Route
                  path="/chat"
                  element={
                    <RequireAuth>
                      <AppLayout />
                    </RequireAuth>
                  }
                >
                  <Route index element={<Lazy page={ChatPage} />} />
                </Route>
                <Route path="/bcs" element={<Lazy page={DataMatrixPage} />} />
                <Route path="/login" element={<Login />} />
                <Route path="/register" element={<Register />} />
                <Route path="/feedback" element={<FeedbackPage />} />
                {/* 不是 APP；打包時也產生一份靜態 HTML（scripts/site-catalog.mjs），所以不 lazy，樣式要在主要的 CSS 裡 */}
                <Route path="/about" element={<About />} />
                <Route
                  path="/account"
                  element={
                    <RequireAuth>
                      <Account />
                    </RequireAuth>
                  }
                />
                <Route
                  path="/admin"
                  element={
                    <RequireAuth permission={PERMISSIONS.adminUsers}>
                      <AppLayout />
                    </RequireAuth>
                  }
                >
                  <Route index element={<Navigate to="users" replace />} />
                  <Route path="users" element={<AdminUsers />} />
                  <Route path="roles" element={<AdminRoles />} />
                  <Route path="registrations" element={<AdminRegistrations />} />
                  <Route path="feedback" element={<AdminFeedback />} />
                  <Route path="access" element={<AdminAccess />} />
                  <Route path="honeypot" element={<AdminHoneypot />} />
                  <Route path="visits" element={<AdminVisits />} />
                  <Route path="system" element={<AdminSystem />} />
                  <Route path="games" element={<AdminGames />} />
                  <Route path="draw-words" element={<Lazy page={AdminDrawWords} />} />
                  <Route path="ai" element={<AdminAi />} />
                  <Route path="ai-tools" element={<Lazy page={AdminAiTools} />} />
                  <Route path="ai-usage" element={<Lazy page={AdminAiUsage} />} />
                </Route>
                <Route path="*" element={<p className="muted">找不到這個頁面。</p>} />
              </Routes>
            </main>
          </QuakeFeedProvider>
        </NavPinsProvider>
      </AuthProvider>
      <DoodleDefs />
    </BrowserRouter>
  )
}

export default App
