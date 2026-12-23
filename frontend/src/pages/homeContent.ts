import { GAMES } from '../games/registry'
import { TOOLS } from '../tools/registry'

// 首頁上的文字。Home.tsx 用它；打包時 scripts/site-catalog.mjs 也用它把同樣的首頁寫進 index.html，
// 不跑 JavaScript 的爬蟲（搜尋引擎、AI、公司防火牆的網站分類）才看得到這個網站在做什麼

export const OWNER = '歐陽明崴'

/** 站名：頁首、其他頁面的分頁標題、Open Graph 和結構化資料都用這個 */
export const SITE_NAME = '歐陽天地'

/** 正式站的網址。canonical、Open Graph、結構化資料和 llms.txt 的連結都指向這裡（staging 也是） */
export const SITE_URL = 'https://ouyang.app'

/** 首頁的分頁標題，也是搜尋結果上的標題（30～60 字）；其他頁面是 SITE_NAME */
export const HOME_TITLE = `${SITE_NAME}｜${OWNER}的個人網站：Discord 機器人、小遊戲、小工具與 APP`

/** 搜尋結果、分享預覽和結構化資料用的網站說明（120～160 字）。不寫款數，免得新增遊戲後忘了改 */
export const DESCRIPTION =
  `${SITE_NAME}是軟體工程師${OWNER}的個人網站：Discord 機器人歐陽小俠會點歌、放音效、AI 聊天，也報台灣天氣和地震速報；` +
  '網站上有能和朋友線上對戰的小遊戲、在瀏覽器裡執行的圖片影片與文字小工具，還有農曆日曆、颱風與地震、米其林地圖等 APP，大部分不用登入就能用。'

/** 對外的個人頁面：頁尾和關於頁的聯絡方式、結構化資料的 sameAs */
export const GITHUB = 'https://github.com/OuYangMinOa'

/** 打包那天（台灣時間，vite.config.ts 設定），頁尾的「更新於」和結構化資料的 dateModified */
export const UPDATED: string = import.meta.env.VITE_BUILD_DATE

export const LEAD = `這裡是我順手寫東西的地方：Discord 機器人歐陽小俠、${GAMES.length} 款小遊戲、${TOOLS.length} 個小工具，還有幾個自己每天會用的 APP。`

const JOB = '軟體工程師'
const SCHOOL = '中央大學物理研究所'
const SKILLS = ['Claude Code', '知識庫', 'Harness 建置']

export const PROFILE = [
  { label: '現在', value: JOB },
  // to：點了打開站內的頁面（碩士論文在 thesis/）
  { label: '學歷', value: SCHOOL, to: '/thesis' },
  { label: '做過', value: '推薦系統、棋牌類強化學習、公司的 AI 管理方案' },
  { label: '擅長', value: SKILLS.join('、') },
]

/** 結構化資料（JSON-LD）裡的 Person，跟上面的經歷是同一份 */
export const PERSON = { jobTitle: JOB, alumniOf: SCHOOL, knowsAbout: SKILLS }

/** 風景底下的一行小字 */
export const VISTA_NOTE = '從七星山頂往南看，山照真實的地形畫'

/** 首頁每一段的標題和旁邊的一句話 */
export const SECTIONS = {
  today: { title: '今天' },
  play: { title: '來玩', note: `${GAMES.length} 款遊戲，打開就能玩。開個房間，把連結傳給朋友就能一起玩，人不夠的話大部分都能加電腦。` },
  tools: { title: '小工具', note: `${TOOLS.length} 個，臨時要用的時候打開網頁就有，不用安裝。` },
  works: { title: '常用的', note: '自己每天會用的 APP，點進去就能用，大部分不用登入。' },
  guestbook: { title: '留言牆', note: '不用登入，留一句話給我，所有人都看得到。' },
}

/** 「常用的」第一項：Discord 機器人不在站上，沒有連結。其他項目來自 apps/registry.ts */
export const BOT = {
  glyph: '俠',
  name: '歐陽小俠',
  desc: 'Discord 機器人：點歌、音效板、AI 聊天，還有台灣天氣和地震速報。',
  tag: '運作中',
  live: true,
}
