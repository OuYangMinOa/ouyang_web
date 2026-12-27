// 三家的名稱、介面上的字和說話的節奏。長相在 stage.css，顏色在 index.css 的 --bot-*

export const BRANDS = ['gpt', 'claude', 'gemini'] as const
export type Brand = (typeof BRANDS)[number]
export type Tone = 'light' | 'dark'
/** 電腦的網頁版，或手機的 App */
export type Form = 'desk' | 'phone'

/** 對話裡的一句 */
export type Line = {
  id: string
  who: 'me' | 'ai'
  text: string
  /** 附的圖片，縮小過的 data URL */
  pic?: string
  /** 「已思考 ＿＿」，隨便寫；沒寫就不顯示那一行（Gemini 只看有沒有寫） */
  took?: string
  /** 思考過程，展開在回覆上面 */
  thought?: string
}

export const newId = () => crypto.randomUUID?.() ?? Math.random().toString(36).slice(2)

type BrandInfo = {
  name: string
  /** 模型的名字，可以改 */
  model: string
  /** 輸入框裡的提示：首頁、聊到一半 */
  ask: string
  reply: string
  /** 最下面的小字 */
  fine: string
  hello: (name: string, hour: number) => string
  /** 首頁輸入框下面的按鈕 */
  ideas: { icon?: string; text: string }[]
  took: (took: string) => string
  /** 在想的時候寫什麼；空的就只有動畫 */
  busy: string
}

/** 中文後面接英文或數字才空一格 */
const join = (a: string, b: string) => (/^[\x21-\x7e]/.test(b) ? `${a} ${b}` : a + b)
const greet = (hour: number) => (hour >= 5 && hour < 11 ? '早安' : hour >= 11 && hour < 18 ? '午安' : '晚安')

export const INFO: Record<Brand, BrandInfo> = {
  gpt: {
    name: 'ChatGPT',
    model: '6.2 即時',
    ask: '詢問任何問題',
    reply: '詢問任何問題',
    fine: 'ChatGPT 可能會出錯。請查核重要資訊。',
    hello: (name) => (name ? `${name}，準備好開始了嗎？` : '今天有什麼計畫？'),
    ideas: [
      { icon: 'image', text: '建立圖像' },
      { icon: 'write', text: '撰寫或編輯' },
      { icon: 'globe', text: '查詢資訊' },
    ],
    took: (took) => join('已思考', took),
    busy: '思考中',
  },
  claude: {
    name: 'Claude',
    model: 'Opus 5.6 高',
    ask: '今天想聊什麼？',
    reply: '回覆…',
    fine: 'Claude 是 AI，可能會出錯。請仔細核對回覆內容。',
    hello: (name, hour) => (name ? `${greet(hour)}，${name}` : greet(hour)),
    ideas: [
      { icon: 'write', text: '寫作' },
      { icon: 'learn', text: '學習' },
      { icon: 'code', text: '程式碼' },
      { icon: 'life', text: '生活大小事' },
      { icon: 'pick', text: 'Claude 精選' },
    ],
    took: (took) => join('思考了', took),
    busy: '思考中',
  },
  gemini: {
    name: 'Gemini',
    model: '3.6 Flash',
    ask: '問問 Gemini',
    reply: '問問 Gemini',
    fine: 'Gemini 可能會出錯，請仔細查證。',
    hello: (name) => (name ? `${name}，你好` : '你好'),
    ideas: [{ text: '🍌 製作圖像' }, { text: '寫點什麼' }, { text: 'Deep Research' }, { text: '製作影片' }, { text: '幫我學習' }],
    took: () => '顯示思路',
    busy: '',
  },
}

/** 名字後面的強度是灰色的小字：Opus 5.6 高 → [Opus 5.6, 高] */
export function splitModel(model: string): [string, string] {
  const m = /^(.*\S)\s+(即時|低|中|高|極高|最高|思考|Instant|Low|Medium|High|Max|Extra High)$/i.exec(model.trim())
  return m ? [m[1], m[2]] : [model.trim(), '']
}

/** 大頭貼上的字。英文：ChatGPT 兩個字母，另外兩家一個；中文：Claude 第一個字，另外兩家是名字的最後兩個字 */
export function initials(name: string, brand: Brand): string {
  const words = name.trim().split(/\s+/).filter(Boolean)
  if (!words.length) return '我'
  if (/^[\x20-\x7e]+$/.test(name)) return (words[0][0] + (brand === 'gpt' ? (words[1]?.[0] ?? words[0][1] ?? '') : '')).toUpperCase()
  const letters = [...words[0]]
  return brand === 'claude' ? letters[0] : letters.slice(-2).join('')
}

/** 沒取標題時，拿第一個問題的第一行 */
export function titleOf(lines: Line[], title: string): string {
  const said = title.trim() || (lines.find((l) => l.who === 'me' && l.text.trim())?.text ?? '')
  const flat = said.trim().split('\n')[0].replace(/\s+/g, ' ').trim()
  return [...flat].length > 18 ? [...flat].slice(0, 17).join('') + '…' : flat || '新對話'
}

/** 存在瀏覽器裡的對話還能不能用 */
export const isLines = (v: unknown): v is Line[] =>
  Array.isArray(v) &&
  v.every((l) => l && typeof l === 'object' && typeof l.id === 'string' && (l.who === 'me' || l.who === 'ai') && typeof l.text === 'string')
