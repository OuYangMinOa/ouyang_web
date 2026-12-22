export type World = {
  id: string
  name: string
  icon: string
  /** 表面重力，公尺／秒平方 */
  g: number
  /** 繞太陽一圈幾天；沒有就不算年齡 */
  year?: number
  note: string
  /** 站不站得住：沒有地面的要說一聲 */
  ground?: string
  /** 逃逸速度（公尺／秒）；跳起來的速度比它快就回不來 */
  escape?: number
  /** 地面和天空的顏色，是插圖的內容，跟網站主題無關 */
  sky: [string, string]
  soil: string
}

export const EARTH = 9.81

// 重力取自 NASA 的行星資料表；彗星和小行星的重力每個地方不一樣，取大概值
export const WORLDS: World[] = [
  { id: 'moon', name: '月球', icon: '🌕', g: 1.62, note: '跳起來會停在空中想一下人生。太空人都用小跳步走路，因為比較快。', sky: ['#05060a', '#14161f'], soil: '#a7a7a3' },
  { id: 'mars', name: '火星', icon: '🔴', g: 3.72, year: 686.98, note: '體重剩四成，減肥最快的方法，機票比較貴而已。', sky: ['#8c5a43', '#d9a27a'], soil: '#b4552d' },
  { id: 'mercury', name: '水星', icon: '🌑', g: 3.7, year: 87.969, note: '跟火星差不多輕，但是白天 430 度、晚上零下 180 度，帶一件外套不夠。', sky: ['#040404', '#1b1a1a'], soil: '#8b8178' },
  { id: 'venus', name: '金星', icon: '🟡', g: 8.87, year: 224.701, note: '重力跟地球最像，不過會下硫酸雨，氣壓像在九百公尺深的海裡。', sky: ['#c98b2f', '#f0c36a'], soil: '#a86a2c' },
  { id: 'earth', name: '地球', icon: '🌏', g: EARTH, year: 365.25, note: '目前唯一有滷肉飯的行星。', sky: ['#5fa8e6', '#cfe8fa'], soil: '#5c9a4a' },
  { id: 'jupiter', name: '木星', icon: '🟠', g: 24.79, year: 4332.59, ground: '木星沒有地面，會一直往下掉到被壓扁。假裝有一塊地板。', note: '體重變兩倍半，光是站著就在做重訓。', sky: ['#b98a63', '#ead3b0'], soil: '#a56b43' },
  { id: 'saturn', name: '土星', icon: '🪐', g: 10.44, year: 10759.22, ground: '也沒有地面，跟木星一樣是氣體。', note: '這麼大一顆，體重卻跟在地球差不多，因為它比水還輕。', sky: ['#c9b079', '#efe0b5'], soil: '#b99a5c' },
  { id: 'uranus', name: '天王星', icon: '🧊', g: 8.87, year: 30688.5, ground: '沒有真正的地面。', note: '躺著繞太陽轉的行星，一季有二十一年，換季大拍賣一輩子等一次。', sky: ['#7fc7cf', '#c9eef0'], soil: '#5fa9b4' },
  { id: 'neptune', name: '海王星', icon: '🔵', g: 11.15, year: 60182, ground: '沒有真正的地面。', note: '風速一秒五百多公尺，雨傘先不要開。', sky: ['#20409a', '#5f86dd'], soil: '#2c4fb0' },
  { id: 'pluto', name: '冥王星', icon: '🤍', g: 0.62, year: 90560, note: '被取消行星資格的那一位。在這裡你也會變輕，心情可能沒有。', sky: ['#07080d', '#23252f'], soil: '#cbb8a2' },
  { id: 'titan', name: '土衛六', icon: '🟤', g: 1.35, year: 10759.22, note: '空氣又濃又重、重力又小，手臂綁上翅膀真的可以飛起來。', sky: ['#9c6a24', '#d9a04c'], soil: '#7c5226' },
  { id: 'comet', name: '彗星 67P', icon: '☄️', g: 0.0005, escape: 1, note: '羅塞塔號去過的彗星。用力跳一下就會永遠離開，再見。', sky: ['#020204', '#0c0d14'], soil: '#4b4845' },
  { id: 'sun', name: '太陽', icon: '☀️', g: 274, ground: '太陽也沒有地面，而且有 5,500 度。', note: '先不管熱不熱，體重是二十八倍，連眼皮都撐不起來。', sky: ['#ff9d1e', '#ffe28a'], soil: '#f06d0a' },
  { id: 'dwarf', name: '白矮星', icon: '⚪', g: 3.7e6, note: '太陽老了以後的樣子（這是天狼星 B）。一顆方糖大小的它，重量超過一噸。', sky: ['#0b1230', '#8fb3ff'], soil: '#eaf1ff' },
  { id: 'neutron', name: '中子星', icon: '💫', g: 1.6e12, note: '體重計、地板和你，會在同一瞬間變成一層原子厚的東西。', sky: ['#120726', '#6d3bff'], soil: '#d9ccff' },
]

const units: [number, string][] = [[1e12, '兆'], [1e8, '億'], [1e4, '萬']]
export function kg(v: number): string {
  if (v < 1) return `${(v * 1000).toLocaleString('zh-TW', { maximumFractionDigits: v < 0.01 ? 1 : 0 })} 公克`
  const u = units.find(([n]) => v >= n)
  return u ? `${(v / u[0]).toLocaleString('zh-TW', { maximumFractionDigits: v / u[0] < 100 ? 1 : 0 })} ${u[1]}公斤` : `${v.toLocaleString('zh-TW', { maximumFractionDigits: 1 })} 公斤`
}

const THINGS: [number, string][] = [[0.0001, '幾粒鹽'], [0.003, '一張 A4 紙'], [0.03, '一顆湯圓'], [0.2, '一顆蘋果'], [0.6, '一杯珍奶'], [1.5, '一台筆電'], [4.5, '一隻貓'], [8, '一顆西瓜'], [13, '一隻柯基'], [24, '一個大行李箱'], [50, '一包水泥'], [70, '一個成年人'], [95, '一台輕型機車'], [130, '一隻大貓熊'], [250, '一台直立式鋼琴'], [450, '一隻北極熊'], [700, '一頭乳牛'], [1500, '一輛小客車'], [5000, '一頭亞洲象'], [12000, '一輛公車'], [40000, '一節捷運車廂'], [150000, '一隻藍鯨'], [4e5, '一架坐滿的客機'], [5e7, '一艘鐵達尼號'], [7e8, '一座台北 101'], [6e9, '一座金字塔'], [1e12, '一座小山']]
/** 差不多跟什麼一樣重 */
export const like = (v: number) => THINGS.reduce((a, b) => (Math.abs(Math.log(b[0] / v)) < Math.abs(Math.log(a[0] / v)) ? b : a))[1]

/** 在地球上跳 45 公分，用一樣的力氣起跳 */
export const JUMP = Math.sqrt(2 * EARTH * 0.45)
export const heightOn = (w: World) => (JUMP * JUMP) / (2 * w.g)
export const airTime = (w: World) => (2 * JUMP) / w.g
export const flysAway = (w: World) => w.escape !== undefined && JUMP > w.escape

export function metres(v: number): string {
  if (v < 1e-6) return '不到一顆細菌高'
  if (v < 0.001) return `${(v * 1e6).toFixed(0)} 微米`
  if (v < 0.01) return `${(v * 1000).toFixed(1)} 公釐`
  if (v < 1) return `${(v * 100).toFixed(v < 0.1 ? 1 : 0)} 公分`
  return `${v.toFixed(1)} 公尺`
}
