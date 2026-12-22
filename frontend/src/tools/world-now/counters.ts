/** rate 是每秒多少。長度一律用公尺 */
export type Counter = { id: string; icon: string; label: string; rate: number; unit?: string; length?: boolean; note: string }
export type Group = { id: string; name: string; list: Counter[] }

const YEAR = 31557600
const DAY = 86400

export const GROUPS: Group[] = [
  {
    id: 'earth',
    name: '地球上',
    list: [
      { id: 'birth', icon: '👶', label: '新生的寶寶', rate: 132110264 / YEAR, unit: '個', note: '全世界一年大約 1.32 億個' },
      { id: 'lightning', icon: '⚡', label: '打了閃電', rate: 44, unit: '道', note: '衛星數出來平均每秒 44 道，夏天多、冬天少' },
      { id: 'rain', icon: '🌧️', label: '下的雨和雪可以裝滿', rate: 5.05e14 / YEAR / 2500, unit: '座標準泳池', note: '一年大約 50 萬立方公里，大部分下在海上' },
      { id: 'egg', icon: '🥚', label: '母雞下了蛋', rate: 1.45e12 / YEAR, unit: '顆', note: '一年大約 1.4 兆顆，用總重量除以一顆 60 公克估的' },
      { id: 'mail', icon: '📧', label: '電子郵件', rate: 3.764e11 / DAY, unit: '封', note: '每天收發約 3,764 億封，大部分是廣告' },
      { id: 'coffee', icon: '☕', label: '喝掉咖啡', rate: 2.25e9 / DAY, unit: '杯', note: '常見的估計是每天 22.5 億杯' },
    ],
  },
  {
    id: 'taiwan',
    name: '臺灣',
    list: [
      { id: 'boba', icon: '🧋', label: '賣出手搖飲', rate: 1.02e9 / YEAR, unit: '杯', note: '經濟部統計一年約 10.2 億杯，早上會少一點' },
      { id: 'spin', icon: '🎠', label: '你跟著地球自轉了', rate: 425, length: true, note: '在臺灣這個緯度，每秒 425 公尺，比客機快' },
      { id: 'plate', icon: '🗻', label: '菲律賓海板塊又往臺灣擠了', rate: 0.082 / YEAR, length: true, note: '一年大約 8 公分，玉山就是這樣擠出來的' },
    ],
  },
  {
    id: 'space',
    name: '太空裡',
    list: [
      { id: 'orbit', icon: '🌏', label: '地球載著你繞太陽跑了', rate: 29780, length: true, note: '每秒 29.8 公里，沒有繫安全帶' },
      { id: 'galaxy', icon: '🌌', label: '太陽系繞著銀河跑了', rate: 230000, length: true, note: '繞一圈要兩億多年，上一次在這裡時還有恐龍' },
      { id: 'light', icon: '💡', label: '光跑了', rate: 299792458, length: true, note: '每秒可以繞地球七圈半' },
      { id: 'moon', icon: '🌕', label: '月亮又離我們遠了', rate: 0.038 / YEAR, length: true, note: '一年 3.8 公分，是用雷射量出來的' },
      { id: 'sun', icon: '☀️', label: '太陽變輕了', rate: 4.26e6, unit: '公噸', note: '質量變成了光。它還夠用五十億年' },
      { id: 'iss', icon: '🛰️', label: '國際太空站飛了', rate: 7660, length: true, note: '90 分鐘繞地球一圈，一天看 16 次日出' },
    ],
  },
  {
    id: 'body',
    name: '你的身體裡',
    list: [
      { id: 'blood', icon: '🩸', label: '做好了新的紅血球', rate: 2.4e6, unit: '顆', note: '每秒兩百多萬顆，你什麼都不用做' },
      { id: 'heart', icon: '❤️', label: '心臟跳了', rate: 70 / 60, unit: '下', note: '用每分鐘 70 下算的' },
      { id: 'blink', icon: '👁️', label: '眨了眼睛', rate: 15 / 60, unit: '次', note: '看螢幕時會更少，現在眨一下吧' },
      { id: 'breath', icon: '😮‍💨', label: '呼吸了', rate: 14 / 60, unit: '次', note: '看到這行字之後，你開始自己控制呼吸了' },
      { id: 'hair', icon: '💇', label: '全部的頭髮加起來長了', rate: (0.00035 * 100000) / DAY, length: true, note: '一根一天 0.35 公釐，十萬根一天就是 35 公尺' },
      { id: 'nail', icon: '💅', label: '一片指甲長了', rate: 0.00347 / (30.44 * DAY), length: true, note: '一個月大約 3.5 公釐，跟板塊移動差不多快' },
    ],
  },
]

const digits = (v: number, n: number) => v.toLocaleString('zh-TW', { minimumFractionDigits: n, maximumFractionDigits: n })
/** 個數：很大的時候才用億、兆 */
export function amount(v: number): string {
  if (v >= 1e16) return `${digits(v / 1e16, 2)} 京`
  if (v >= 1e13) return `${digits(v / 1e12, 2)} 兆`
  if (v >= 1e11) return `${digits(v / 1e8, 1)} 億`
  return Math.floor(v).toLocaleString('zh-TW')
}
export function distance(m: number): string {
  if (m < 1e-6) return `${digits(m * 1e9, 1)} 奈米`
  if (m < 1e-3) return `${digits(m * 1e6, 2)} 微米`
  if (m < 0.01) return `${digits(m * 1e3, 2)} 公釐`
  if (m < 1) return `${digits(m * 100, 2)} 公分`
  if (m < 10000) return `${digits(m, m < 100 ? 2 : 0)} 公尺`
  if (m < 1e15) return join(amount(m / 1000), '公里')
  return `${digits(m / 9.4607e15, 3)} 光年`
}
/** 「12 個」中間空一格，「3.4 兆顆」不用 */
const join = (n: string, unit: string) => (/\d$/.test(n) ? `${n} ${unit}` : n + unit)
export const value = (c: Counter, seconds: number) => (c.length ? distance(c.rate * seconds) : join(amount(c.rate * seconds), c.unit!))
