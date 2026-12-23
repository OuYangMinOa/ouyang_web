import { PERMISSIONS } from '../api'
import type { NavGroup, NavItem } from '../components/SideNav'
import { GAME_CATEGORIES, GAMES } from '../games/registry'
import { GUIDE_EDITION, REGIONS } from '../michelin/regions'
import { hubPath } from '../tools/hubLink'
import { TOOL_CATEGORIES, TOOLS } from '../tools/registry'

export type AppInfo = {
  /** 網址前綴：/<id>/... */
  id: string
  name: string
  icon: string
  /** 首頁卡片用的大字 */
  glyph: string
  blurb: string
  /** 首頁卡片上的標籤 */
  tag: string
  /** 在「應用程式」選單搜尋時也比對這些字，不會顯示 */
  keywords?: string
  live?: boolean
  /** 沒有這個權限就不出現在切換面板與首頁 */
  permission?: string
  /** 只有登入的人看得到（不需要特別的權限） */
  loginOnly?: boolean
  /** 內容區放寬到 1440px（一般是 1000px），給需要大畫面的 APP（小遊戲） */
  wide?: boolean
  /** 側邊欄（手機是頂部選單）的內容 */
  nav: NavGroup[]
}

// 新的 APP 在這裡登記一筆，切換面板、側邊欄、首頁卡片都會自動出現
export const APPS: AppInfo[] = [
  {
    id: 'games',
    name: '小遊戲',
    icon: '🎮',
    glyph: '戲',
    blurb: `${GAMES.map((g) => g.name).join('、')}。雙人遊戲可以跟電腦下或開房間線上對戰，派對遊戲開個房間就能和朋友一起玩。`,
    tag: `${GAMES.length} 款`,
    live: true,
    wide: true,
    nav: [
      { items: [{ to: '/games', label: '大廳', icon: '▦' }] },
      ...GAME_CATEGORIES.map((category) => ({
        label: category,
        items: GAMES.filter((g) => g.category === category).map((g) => ({
          to: `/games/${g.id}`,
          label: g.name,
          icon: g.icon,
        })),
      })),
    ],
  },
  {
    id: 'calendar',
    name: '日曆',
    icon: '📅',
    glyph: '曆',
    blurb: '農曆、節氣、國定假日與補假一目了然。登入後可以記下自己的事項，跨多天、每週每月每年或農曆重複都行。',
    tag: '農曆 · 節氣',
    live: true,
    nav: [
      {
        items: [
          { to: '/calendar', label: '月曆', icon: '▦' },
          { to: '/calendar/holidays', label: '節日與節氣', icon: '🏮' },
          { to: '/calendar/events', label: '我的事項', icon: '📝' },
        ],
      },
    ],
  },
  {
    id: 'tools',
    name: '小工具',
    icon: '🧰',
    glyph: '具',
    blurb:
      '正經的有圖片去背、證件照、發票對獎、房貸和薪資試算，不正經的有擲筊求籤、電子木魚、長輩圖產生器、摸魚計算機、假來電。全部在瀏覽器裡執行，不用登入，檔案也不會上傳。',
    tag: `${TOOLS.length} 個`,
    keywords: TOOLS.map((t) => t.name).join(' '),
    live: true,
    nav: [
      { items: [{ to: '/tools', label: '全部工具', icon: '▦', resume: hubPath }] },
      ...TOOL_CATEGORIES.map((category) => ({
        label: category,
        items: TOOLS.filter((t) => t.category === category).map((t) => ({
          to: `/tools/${t.id}`,
          label: t.name,
          icon: t.icon,
          keywords: `${t.tags.join(' ')} ${t.keywords ?? ''}`,
        })),
      })),
    ],
  },
  {
    id: 'music',
    name: '音樂',
    icon: '🎵',
    glyph: '樂',
    blurb: 'Discord 機器人 Xiao-Xia 收的音樂和音效，線上直接播。可以搜尋、隨機播放、循環，喜歡的加進收藏。',
    tag: '播放器',
    live: true,
    nav: [
      {
        items: [
          { to: '/music', label: '全部音樂', icon: '♫' },
          { to: '/music/favorites', label: '我的收藏', icon: '★' },
        ],
      },
    ],
  },
  {
    id: 'funcsay',
    name: '幹話語錄',
    icon: '😏',
    glyph: '話',
    blurb: '「在非洲，每六十秒，就有一分鐘過去」這類一本正經的廢話，還有政治人物的名言，附上由來。登入就能按讚、倒讚和收藏，票數跟 Android APP 是同一份。',
    tag: '讚 · 倒讚 · 收藏',
    live: true,
    nav: [
      {
        items: [
          { to: '/funcsay', label: '全部語錄', icon: '▦' },
          { to: '/funcsay/random', label: '隨機一則', icon: '🎲' },
          { to: '/funcsay/favorites', label: '我的收藏', icon: '★' },
        ],
      },
    ],
  },
  {
    id: 'weather',
    name: '天氣與環境',
    icon: '🌦️',
    glyph: '氣',
    blurb: '颱風路徑（各國官方與 AI 預報）、全台縣市天氣與空氣品質，還有台灣、日本、中國的即時地震速報。',
    tag: '颱風 · 地震',
    live: true,
    nav: [
      {
        items: [
          { to: '/weather', label: '總覽', icon: '▦' },
          { to: '/weather/typhoon', label: '颱風', icon: '🌀' },
          { to: '/weather/typhoon/names', label: '颱風名稱表', icon: '📋' },
          { to: '/weather/forecast', label: '全台天氣', icon: '⛅' },
          { to: '/weather/quake', label: '地震', icon: '📈' },
        ],
      },
    ],
  },
  {
    id: 'michelin',
    name: '米其林地圖',
    icon: '🍽️',
    glyph: '饌',
    blurb: `${GUIDE_EDITION} 台灣米其林指南的星級和必比登餐廳，在地圖上照地區找，也能找離你最近的。點一下看地址和電話，登入後可以記想吃、吃過、設訂位提醒，還能看星級餐廳近兩週的空位。`,
    tag: '星級 · 必比登',
    live: true,
    wide: true,
    nav: [
      {
        items: [
          { to: '/michelin', label: '全台', icon: '🗺️' },
          ...REGIONS.map((r) => ({ to: `/michelin/${r.slug}`, label: r.name, icon: '📍' })),
        ],
      },
      {
        label: '訂位',
        items: [{ to: '/michelin/availability', label: '星級餐廳空位', icon: '🪑' }],
      },
      {
        label: '我的',
        items: [
          { to: '/michelin/me', label: '我的足跡', icon: '🏅' },
          { to: '/games/dinner', label: '揪團決定吃哪家', icon: '🗳️' },
        ],
      },
    ],
  },
  {
    id: 'lol',
    name: 'LoL 世界賽',
    icon: '🏆',
    glyph: '賽',
    blurb: '英雄聯盟世界大賽的賽程、瑞士輪戰績和淘汰賽對戰表。比賽進行中可以直接看直播和即時數據，打完的每一局都有重播。',
    tag: '直播 · 賽程',
    live: true,
    nav: [
      {
        items: [
          { to: '/lol', label: '賽況', icon: '●' },
          { to: '/lol/schedule', label: '賽程', icon: '▦' },
          { to: '/lol/standings', label: '戰績', icon: '🏆' },
        ],
      },
    ],
  },
  {
    id: 'thesis',
    name: '碩士論文',
    icon: '🎓',
    glyph: '論',
    blurb:
      '中央大學物理所的碩士論文〈The analysis of the TASEH CD102 data〉：用台灣軸子偵測實驗 2021 年的數據尋找軸子暗物質。直接在網頁上翻閱，手機也能看，可以全文搜尋、從目錄跳到任何一節，也能下載 PDF。',
    tag: '線上閱讀',
    live: true,
    // 閱讀器要大一點的畫面；論文首頁的文字自己收窄
    wide: true,
    nav: [
      {
        items: [
          { to: '/thesis', label: '摘要與目錄', icon: '📄' },
          { to: '/thesis/read', label: '線上閱讀', icon: '📖' },
        ],
      },
    ],
  },
  {
    id: 'threads',
    name: 'Threads 下載',
    icon: '🧵',
    glyph: '串',
    blurb: '在 Threads 按分享就能把影片存進 iPhone 相簿，也可以直接在網頁貼網址下載，YouTube 影片也行。這裡拿你的下載金鑰、安裝捷徑，還有下載過的紀錄。',
    tag: 'iPhone 捷徑',
    live: true,
    loginOnly: true,
    nav: [
      {
        items: [
          { to: '/threads', label: '安裝捷徑', icon: '📲' },
          { to: '/threads/paste', label: '貼網址下載', icon: '🔗' },
          { to: '/threads/downloads', label: '下載紀錄', icon: '🕘' },
        ],
      },
    ],
  },
  {
    id: 'ai',
    name: 'AI 助手',
    icon: '✨',
    glyph: '智',
    blurb: '跟 AI 聊天，它會自己查天氣、地震、颱風、發票，也能幫你新增日曆事項、建立短網址。會改資料的動作都要你按允許才會做。',
    tag: '對話 · 工具',
    live: true,
    loginOnly: true,
    wide: true,
    nav: [
      {
        items: [
          { to: '/ai', label: '對話', icon: '💬' },
          { to: '/ai/tools', label: '工具與額度', icon: '🧰' },
        ],
      },
    ],
  },
  {
    id: 'mcp',
    name: 'MCP',
    icon: '🔌',
    glyph: '接',
    blurb:
      '讓你自己的 AI（Claude、ChatGPT、Cursor…）透過 MCP 查本站的米其林空位：建立一把金鑰，把產生的提詞貼給 AI，它就會照著接上。也能在這裡看有哪些工具、填參數試試看。',
    tag: 'AI 串接',
    live: true,
    loginOnly: true,
    nav: [
      {
        items: [
          { to: '/mcp', label: '連線與金鑰', icon: '🔑' },
          { to: '/mcp/test', label: '測試工具', icon: '🧪' },
        ],
      },
    ],
  },
  {
    id: 'chat',
    name: '聊天室',
    icon: '💬',
    glyph: '聊',
    blurb:
      '登入的人一起聊天，看得到誰開著聊天室；也可以開私人房間，有代碼的人才進得來，其他人看不到。開啟通知後，聊天室開著但視窗在背景時，有新訊息會跳出 Windows 的通知。',
    tag: '即時 · 私人房間 · 通知',
    live: true,
    loginOnly: true,
    nav: [{ items: [{ to: '/chat', label: '聊天室', icon: '💬' }] }],
  },
  {
    id: 'links',
    name: '短網址',
    icon: '🔗',
    glyph: '短',
    blurb: '把長網址縮成 /s/ 開頭的短網址，附 QR Code 可以直接分享。可以設定要登入本站才能開啟，也看得到每個 IP 點了幾次。',
    tag: 'QR Code · 統計',
    live: true,
    loginOnly: true,
    nav: [{ items: [{ to: '/links', label: '我的短網址', icon: '🔗' }] }],
  },
  {
    id: 'admin',
    name: '系統管理',
    icon: '🛠️',
    glyph: '管',
    blurb: '帳號、角色與權限、註冊審核、回覆大家的回報與許願，全站的 IP 訪問紀錄、隱藏頁面的訪客、誰來偷拿假的 .env、現在誰在玩哪個遊戲、審核你畫我猜的投稿題目，主機和上面各個 bot 的 CPU、記憶體與磁碟，以及全站 AI 功能用哪一組模型。之後每個 APP 的權限都從這裡發。',
    tag: '僅管理員',
    permission: PERMISSIONS.adminUsers,
    nav: [
      {
        items: [
          { to: '/admin/users', label: '使用者', icon: '👤' },
          { to: '/admin/roles', label: '角色與權限', icon: '🔑' },
          { to: '/admin/registrations', label: '註冊審核', icon: '📝' },
          { to: '/admin/feedback', label: '回報與許願', icon: '💬' },
          { to: '/admin/access', label: 'IP 訪問紀錄', icon: '🌐' },
          { to: '/admin/visits', label: '頁面訪客', icon: '👁️' },
          { to: '/admin/honeypot', label: '.env 蜜罐', icon: '🍯' },
          { to: '/admin/games', label: '遊戲狀態', icon: '🎮' },
          { to: '/admin/draw-words', label: '你畫我猜題目', icon: '🎨' },
          { to: '/admin/system', label: '主機監控', icon: '📊' },
          { to: '/admin/ai', label: 'AI 設定', icon: '🤖' },
          { to: '/admin/ai-tools', label: 'AI 工具', icon: '🧩' },
          { to: '/admin/ai-usage', label: 'AI 用量', icon: '📈' },
        ],
      },
    ],
  },
]

type Viewer = { user: unknown; can: (permission: string) => boolean }

/** 這個使用者看不看得到這個 APP；前端只是不顯示，真正的檢查在後端 */
export function canSeeApp(app: AppInfo, { user, can }: Viewer): boolean {
  return (!app.loginOnly || !!user) && (!app.permission || can(app.permission))
}

export function visibleApps(viewer: Viewer): AppInfo[] {
  return APPS.filter((app) => canSeeApp(app, viewer))
}

export function appPath(app: AppInfo) {
  return `/${app.id}`
}

/** 目前網址屬於哪個 APP；首頁、登入、帳號頁不屬於任何 APP */
export function findAppByPath(pathname: string): AppInfo | undefined {
  return APPS.find((app) => pathname === appPath(app) || pathname.startsWith(`${appPath(app)}/`))
}

/** 目前網址對應到選單裡的哪一項 */
export function findNavItem(app: AppInfo, pathname: string): NavItem | undefined {
  return app.nav.flatMap((group) => group.items).find((item) => item.to === pathname)
}
