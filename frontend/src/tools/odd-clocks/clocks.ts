// 怪怪時鐘：把同一個時間換成各種寫法。都用使用者電腦的當地時間

export type Time = { h: number; m: number; s: number; ms: number; date: Date }
export const readTime = (date: Date): Time => ({ h: date.getHours(), m: date.getMinutes(), s: date.getSeconds(), ms: date.getMilliseconds(), date })

export const pad = (n: number) => String(n).padStart(2, '0')
const DIGITS = '零一二三四五六七八九'
/** 0～99 的國字 */
export const han = (n: number) => (n < 10 ? DIGITS[n] : `${n >= 20 ? DIGITS[Math.floor(n / 10)] : ''}十${n % 10 ? DIGITS[n % 10] : ''}`)
/** 今天過了多少，0～1 */
export const dayPart = ({ h, m, s, ms }: Time) => (h * 3600 + m * 60 + s + ms / 1000) / 86400

// ---- 國字方陣 ----
export const GRID = ['現在是喵深夜凌晨', '清晨上午中午下午', '傍晚晚上十一二三', '兩四五六七八九點', '零二三四五十整半', '一二三四五六七八', '九分囉快去睡覺吧']
const at = (row: number, word: string, from = 0) => {
  const i = GRID[row].indexOf(word, from)
  return [...word].map((_, k) => row * 8 + i + k)
}
const HOUR_CELL: Record<string, number> = Object.fromEntries([...[...'十一二三'].map((c) => [c, at(2, c)[0]]), ...[...'兩四五六七八九'].map((c) => [c, at(3, c)[0]])])

/** 哪幾格要亮 */
export function litCells({ h, m }: Time): Set<number> {
  const part = h < 1 ? at(0, '深夜') : h < 5 ? at(0, '凌晨') : h < 7 ? at(1, '清晨') : h < 12 ? at(1, '上午') : h < 13 ? at(1, '中午') : h < 17 ? at(1, '下午') : h < 19 ? at(2, '傍晚') : h < 23 ? at(2, '晚上') : at(0, '深夜')
  const hour = h % 12 || 12
  const name = hour === 2 ? '兩' : han(hour)
  const cells = [...at(0, '現在是'), ...part, ...[...name].map((c) => HOUR_CELL[c]), ...at(3, '點')]
  if (m === 0) cells.push(...at(4, '整'), ...at(0, '喵'))
  else {
    const [tens, ones] = [Math.floor(m / 10), m % 10]
    if (tens === 0) cells.push(...at(4, '零'))
    if (tens >= 2) cells.push(...at(4, DIGITS[tens]))
    if (tens >= 1) cells.push(...at(4, '十'))
    if (ones) cells.push(...(ones === 9 ? at(6, '九') : at(5, DIGITS[ones])))
    cells.push(...at(6, '分'))
  }
  if (h >= 23 || h < 5) cells.push(...at(6, '快去睡覺'))
  return new Set(cells)
}

// ---- 時辰 ----
const BRANCHES = '子丑寅卯辰巳午未申酉戌亥'
const WATCH: Record<string, string> = { 戌: '一更', 亥: '二更', 子: '三更', 丑: '四更', 寅: '五更' }
const DOING: Record<string, string> = { 子: '老鼠最活躍的時候', 丑: '牛在反芻，準備耕田', 寅: '老虎出來走動', 卯: '月兔還掛在天上', 辰: '傳說中龍行雨的時候', 巳: '蛇躲在草叢裡', 午: '陽氣最盛，馬不肯躺', 未: '羊吃草的時候', 申: '猴子叫得最大聲', 酉: '雞回籠了', 戌: '狗開始看門', 亥: '豬睡得最熟' }
export function shichen({ h, m }: Time) {
  const branch = BRANCHES[Math.floor(((h + 1) % 24) / 2)]
  // 一個時辰兩小時：前一小時叫「初」、後一小時叫「正」，每十五分鐘是一刻
  return { name: `${branch}時`, detail: `${branch}${h % 2 ? '初' : '正'}${['初刻', '一刻', '二刻', '三刻'][Math.floor(m / 15)]}`, note: WATCH[branch] ? `${WATCH[branch]}，${DOING[branch]}` : DOING[branch] }
}

// ---- 差不多鐘 ----
export function roughly({ h, m }: Time): string {
  const near = Math.round(m / 15) * 15
  const hour = (h + (near === 60 ? 1 : 0)) % 12 || 12
  const name = `${hour === 2 ? '兩' : han(hour)}點${['', '一刻', '半', '三刻', ''][near / 15]}`
  const gap = m - near
  return gap === 0 ? `剛好${name}` : gap < 0 ? `快${name}了` : gap <= 3 ? `${name}多一點` : `${name}過了一下`
}

// ---- 羅馬數字 ----
export function roman(n: number): string {
  if (n === 0) return 'N'
  let out = ''
  for (const [v, s] of [[50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']] as const)
    while (n >= v) {
      out += s
      n -= v
    }
  return out
}

// ---- 法國大革命的十進位時間 ----
export function decimalTime(t: Time) {
  const total = Math.floor(dayPart(t) * 100000)
  return { h: Math.floor(total / 10000), m: Math.floor(total / 100) % 100, s: total % 100 }
}

// ---- 火星 ----
/** 火星上本初子午線（艾里隕石坑）的時間。公式出自 NASA 的 Mars24 */
export function marsTime(date: Date) {
  const jd = date.getTime() / 86400000 + 2440587.5 + 69.184 / 86400
  const sol = (jd - 2451549.5) / 1.0274912517 + 44796 - 0.0009626
  const hours = (((24 * sol) % 24) + 24) % 24
  return { sol: Math.floor(sol), h: Math.floor(hours), m: Math.floor((hours * 60) % 60), s: Math.floor((hours * 3600) % 60) }
}

// ---- 質數鐘 ----
export function factors(n: number): number[] {
  const out: number[] = []
  for (let p = 2; p * p <= n; p += p === 2 ? 1 : 2)
    while (n % p === 0) {
      out.push(p)
      n /= p
    }
  if (n > 1) out.push(n)
  return out
}

// ---- 光 ----
/** 離太陽多遠（億公里） */
const STOPS: [number, string][] = [[0.579, '水星'], [1.082, '金星'], [1.496, '地球'], [2.279, '火星'], [7.785, '木星'], [14.34, '土星'], [28.71, '天王星'], [44.95, '海王星'], [59.06, '冥王星']]
export function lightTrip(t: Time) {
  const far = dayPart(t) * 86400 * 0.00299792458
  const passed = STOPS.findLast(([d]) => d <= far)
  return { far, text: passed ? `已經過了${passed[1]}` : '還沒到水星' }
}

/** 🕐～🕧，最近的半小時 */
export function clockFace({ h, m }: Time) {
  const half = Math.round((h * 60 + m) / 30) % 24
  const hour = (Math.floor(half / 2) + 11) % 12
  return String.fromCodePoint((half % 2 ? 0x1f55c : 0x1f550) + hour)
}
