import { visibleApps } from '../apps/registry'
import { GAMES } from '../games/registry'
import { TOOLS } from '../tools/registry'
import { GITHUB, OWNER, SITE_NAME } from './homeContent'

// 關於頁（/about）的文字。About.tsx 用它；打包時 scripts/site-catalog.mjs 也用它把同樣的內容寫成 HTML，
// 不跑 JavaScript 的爬蟲和 AI 也讀得到。只寫查得到的事實：經歷跟首頁同一份（homeContent.ts），
// 資料來源照 README 各 APP 的說明，改了資料來源記得一起改這裡

export const ABOUT_TITLE = `關於${SITE_NAME}`

/** 分頁標題和搜尋結果上的標題 */
export const ABOUT_PAGE_TITLE = `${ABOUT_TITLE}｜${OWNER}的個人網站`

export const ABOUT_DESCRIPTION = `${SITE_NAME}是${OWNER}的個人網站，2026 年 10 月開始做。這頁介紹作者的經歷、網站上有什麼、天氣地震等資料從哪裡來、用什麼技術做的，以及怎麼聯絡。`

/** 沒登入也看得到的 APP（小遊戲、小工具另外算款數） */
const apps = visibleApps({ user: null, can: () => false })
  .filter((app) => app.id !== 'games' && app.id !== 'tools')
  .map((app) => app.name)

export const ABOUT_LEAD =
  `${SITE_NAME}（ouyang.app）是${OWNER}的個人網站，2026 年 10 月開始做。網站上有 ${GAMES.length} 款小遊戲、${TOOLS.length} 個小工具，` +
  `以及${apps.join('、')}等 APP，大部分不用登入就能用；Discord 機器人歐陽小俠則在 Discord 上點歌、放音效、AI 聊天，也報台灣天氣和地震速報。`

/** 碩士論文：text 後面接連到 /thesis 的 link */
export const THESIS = {
  text: '碩士論文〈The analysis of the TASEH CD102 data〉用台灣軸子偵測實驗 2021 年的數據尋找軸子暗物質，',
  link: '全文可以在站上閱讀',
}

type Link = { name: string; url: string }

const CWA = { name: '中央氣象署', url: 'https://www.cwa.gov.tw/' }

/** 天氣、地震、假日等資料的來源，連到各自的官方網站 */
export const SOURCES: { topic: string; via: Link[]; note?: string }[] = [
  { topic: '全台縣市天氣與空氣品質', via: [{ name: 'Open-Meteo', url: 'https://open-meteo.com/' }] },
  {
    topic: '颱風路徑',
    via: [CWA, { name: '日本氣象廳', url: 'https://www.jma.go.jp/' }, { name: 'GDACS', url: 'https://www.gdacs.org/' }],
    note: '美國 JTWC 和 NHC 的路徑經由 GDACS 取得。',
  },
  {
    topic: 'AI 颱風路徑',
    via: [{ name: 'Google DeepMind Weather Lab', url: 'https://deepmind.google.com/science/weatherlab' }],
    note: '實驗性的系集預報，僅供參考。',
  },
  {
    topic: '地震速報與報告',
    via: [CWA, { name: 'USGS', url: 'https://earthquake.usgs.gov/' }, { name: 'wolfx', url: 'https://wolfx.jp/' }],
    note: '日本氣象廳和中國地震台網的資料經由 wolfx 轉發。',
  },
  {
    topic: '國定假日',
    via: [{ name: '行政院人事行政總處', url: 'https://www.dgpa.gov.tw/' }],
    note: '依《紀念日及節日實施條例》推算，調整放假和補班照人事行政總處每年的公告。',
  },
  {
    topic: '米其林地圖',
    via: [{ name: '米其林指南台灣', url: 'https://guide.michelin.com/tw/zh_TW' }],
    note: '星級和必比登餐廳從官網整理。',
  },
  {
    topic: 'LoL 世界賽',
    via: [{ name: 'LoL Esports', url: 'https://lolesports.com/' }],
    note: '賽程、戰績和直播都是官方網站的公開資料。',
  },
  {
    topic: '首頁的山和夜景',
    via: [
      { name: 'Terrain Tiles', url: 'https://registry.opendata.aws/terrain-tiles/' },
      { name: 'NASA Black Marble', url: 'https://blackmarble.gsfc.nasa.gov/' },
    ],
    note: '山是從七星山主峰往南看的實際地形，夜裡的燈照衛星拍到的亮度分布。',
  },
]

export const BUILT_WITH =
  '後端用 Rust（Axum）和 SQLite，前端用 React，整個網站打包成一個 Docker 映像檔，主機在東京。小工具全部在瀏覽器裡執行。'

export const CONTACT = { label: `${OWNER}的 GitHub`, url: GITHUB, text: GITHUB.replace('https://', '') }
