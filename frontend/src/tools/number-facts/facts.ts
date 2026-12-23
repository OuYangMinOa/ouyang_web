import { factors } from '../odd-clocks/clocks'

/** 國字；formal 是支票上的大寫 */
export function hanNumber(n: number, formal = false): string {
  const digits = formal ? '零壹貳參肆伍陸柒捌玖' : '〇一二三四五六七八九'
  const units = formal ? ['', '拾', '佰', '仟'] : ['', '十', '百', '千']
  const zero = '零'
  if (n === 0) return zero
  const groups: number[] = []
  for (let rest = n; rest > 0; rest = Math.floor(rest / 10000)) groups.push(rest % 10000)
  let out = ''
  for (let g = groups.length - 1; g >= 0; g--) {
    const v = groups[g]
    if (v === 0) continue
    // 前面有更大的數、這一段又不滿千，或上一段整個是零：補一個零
    if (out && (v < 1000 || groups[g + 1] === 0)) out += zero
    let gap = false
    let part = ''
    for (let i = 3; i >= 0; i--) {
      const d = Math.floor(v / 10 ** i) % 10
      if (d === 0) gap = part !== ''
      else {
        part += (gap ? zero : '') + digits[d] + units[i]
        gap = false
      }
    }
    out += part + ['', '萬', '億', '兆'][g]
  }
  // 平常說「十二」不說「一十二」
  return formal ? out : out.replace(/^一十/, '十')
}

const ONES = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen']
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety']
export function english(n: number): string {
  if (n < 20) return ONES[n]
  if (n < 100) return TENS[Math.floor(n / 10)] + (n % 10 ? `-${ONES[n % 10]}` : '')
  if (n < 1000) return `${ONES[Math.floor(n / 100)]} hundred${n % 100 ? ` ${english(n % 100)}` : ''}`
  for (const [size, name] of [[1e12, 'trillion'], [1e9, 'billion'], [1e6, 'million'], [1e3, 'thousand']] as const)
    if (n >= size) return `${english(Math.floor(n / size))} ${name}${n % size ? ` ${english(n % size)}` : ''}`
  return ''
}

export function romanNumber(n: number): string | null {
  if (n < 1 || n > 3999) return null
  let out = ''
  for (const [v, s] of [[1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'], [90, 'XC'], [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']] as const)
    while (n >= v) {
      out += s
      n -= v
    }
  return out
}

/** 蘇州碼子（花碼）：以前菜市場、中藥行標價用的數字。一二三連在一起時，直的橫的輪流寫才分得開 */
export function suzhou(n: number): string {
  let out = ''
  let upright = false
  for (const ch of String(n)) {
    const d = Number(ch)
    if (d >= 1 && d <= 3) {
      out += upright ? '一二三'[d - 1] : '〡〢〣'[d - 1]
      upright = !upright
    } else {
      out += '〇〡〢〣〤〥〦〧〨〩'[d]
      upright = false
    }
  }
  return out
}

const power = (list: number[]) => {
  const out: [number, number][] = []
  for (const p of list) if (out.at(-1)?.[0] === p) out.at(-1)![1]++; else out.push([p, 1])
  return out
}
const SUP = '⁰¹²³⁴⁵⁶⁷⁸⁹'
export const factorText = (n: number) => power(factors(n)).map(([p, k]) => p.toLocaleString() + (k > 1 ? [...String(k)].map((d) => SUP[Number(d)]).join('') : '')).join(' × ')

const isSquare = (n: number) => Number.isInteger(Math.sqrt(n))
const digitsOf = (n: number) => [...String(n)].map(Number)

/** 這個數字的個性：名字和解釋 */
export function traits(n: number): { name: string; why: string }[] {
  const out: { name: string; why: string }[] = []
  const add = (ok: boolean, name: string, why: string) => ok && out.push({ name, why })
  const f = n > 1 ? factors(n) : []
  const prime = f.length === 1
  const d = digitsOf(n)
  const s = String(n)
  add(n % 2 === 0, '偶數', '可以跟朋友平分')
  add(n % 2 === 1, '奇數', '分到最後會剩一個')
  add(prime, '質數', '除了 1 和自己，誰都不理')
  if (n > 1 && n < 1e12) {
    // 因數總和：每個質因數的 1 + p + p² + … 乘起來
    const sum = power(f).reduce((t, [p, k]) => t * Array.from({ length: k + 1 }, (_, i) => p ** i).reduce((a, b) => a + b, 0), 1) - n
    add(sum === n, '完全數', '所有因數（不含自己）加起來剛好等於自己，目前人類只找到五十幾個')
    add(sum > n, '豐數', `因數加起來是 ${sum.toLocaleString()}，比自己還多，出手大方`)
    add(!prime && sum < n, '虧數', `因數加起來只有 ${sum.toLocaleString()}，湊不滿自己`)
  }
  add(prime && (factors(n - 2 > 1 ? n - 2 : 4).length === 1 || factors(n + 2).length === 1), '孿生質數', '差 2 的隔壁也是質數')
  add(n > 0 && isSquare(n), '平方數', `${Math.sqrt(n).toLocaleString()} 的平方，可以排成正方形`)
  add(n > 0 && Number.isInteger(Math.round(Math.cbrt(n))) && Math.round(Math.cbrt(n)) ** 3 === n, '立方數', `${Math.round(Math.cbrt(n))} 的三次方，可以疊成正方體`)
  add(n > 0 && n < 1e14 && isSquare(8 * n + 1), '三角形數', `從 1 加到 ${((Math.sqrt(8 * n + 1) - 1) / 2).toLocaleString()}，可以排成三角形，像保齡球瓶`)
  add(n > 0 && n < 1e7 && (isSquare(5 * n * n + 4) || isSquare(5 * n * n - 4)), '費氏數', '向日葵和松果在用的數字')
  const bits = Math.round(Math.log2(Math.max(1, n)))
  add(n > 1 && 2 ** bits === n, '2 的次方', `2 的 ${bits} 次方，電腦看了很安心`)
  add(s.length > 1 && s === [...s].reverse().join(''), '迴文數', '從後面念過來還是自己')
  add(s.length > 1 && new Set(s).size === 1, '清一色', '全部都是同一個數字')
  add(s.length > 2 && d.every((x, i) => !i || x === d[i - 1] + 1), '順子', '一路往上')
  add(s.length > 2 && d.every((x, i) => !i || x === d[i - 1] - 1), '倒數', '準備發射')
  add(n > 9 && s.length < 11 && d.reduce((t, x) => t + x ** s.length, 0) === n, '水仙花數', `每一位的 ${s.length} 次方加起來等於自己，自戀的數字`)
  let v = n
  const seen = new Set<number>()
  while (v > 1 && !seen.has(v)) {
    seen.add(v)
    v = digitsOf(v).reduce((t, x) => t + x * x, 0)
  }
  add(v === 1, '快樂數', '每一位平方相加，一直重複，最後會變成 1。數學家真的叫它快樂數')
  let fact = 1
  for (let k = 1; fact <= n; k++, fact *= k) if (fact === n && k > 2) add(true, '階乘', `${k}! = 1 乘到 ${k}`)
  return out
}

/** 冰雹數列：偶數除以 2、奇數乘 3 加 1，直到變成 1 */
export function hail(n: number): { steps: number; peak: number } | null {
  let v = BigInt(n)
  let peak = v
  let steps = 0
  while (v > 1n) {
    v = v % 2n ? v * 3n + 1n : v / 2n
    if (v > peak) peak = v
    if (++steps > 5000) return null
  }
  return { steps, peak: Number(peak) }
}

/** 念起來像什麼；長的優先 */
const SOUNDS: [string, string][] = [
  ['5201314', '我愛你一生一世'], ['1314520', '一生一世我愛你'], ['0594184', '你我就是一輩子'], ['584520', '我發誓我愛你'],
  ['94530', '就是我想你'], ['20184', '愛你一輩子'], ['7758521', '親親我吧我愛你'], ['1314', '一生一世'], ['0837', '你別生氣'], ['7456', '氣死我了'], ['3344', '生生世世'], ['1711', '一心一意'], ['2266', '零零落落（台語）'], ['5376', '我生氣了'], ['8855', '拜拜嗚嗚'], ['9494', '就是就是'], ['9487', '就是八七（別罵人）'], ['5566', '一個回答所有問題的團體'],
  ['520', '我愛你'], ['521', '我愛你'], ['530', '我想你'], ['880', '抱抱你'], ['770', '親親你'], ['168', '一路發'], ['484', '是不是'], ['995', '救救我'], ['246', '餓死了'], ['666', '溜溜溜，很厲害'], ['888', '發發發'], ['555', '嗚嗚嗚'], ['777', '拉霸機中大獎'], ['987', '就不去'], ['360', '轉一圈又回來'],
  ['88', '拜拜'], ['94', '就是'], ['56', '無聊'], ['87', '八七分，不能再高了'], ['55', '嗚嗚'], ['78', '去吧'], ['51', '我要'],
]
export function soundsLike(text: string): { part: string; mean: string }[] {
  const out: { part: string; mean: string }[] = []
  for (let i = 0; i < text.length; ) {
    const hit = SOUNDS.find(([k]) => text.startsWith(k, i))
    if (hit) out.push({ part: hit[0], mean: hit[1] })
    i += hit ? hit[0].length : 1
  }
  return out
}

/** 有故事的數字 */
export const STORIES: Record<number, string> = {
  0: '唯一沒有羅馬數字的整數。印度人發明它的時候，大家覺得「沒有」怎麼可以是一個數字。',
  1: '不是質數，也不是合數，自己一國。',
  2: '唯一的偶數質數。',
  4: '念起來像「死」，所以很多醫院和大樓的電梯沒有四樓。',
  6: '最小的完全數：1 + 2 + 3 = 1 × 2 × 3 = 6。',
  7: '骰子正反兩面加起來一定是 7。',
  9: '任何數乘以 9，每一位加起來一定是 9 的倍數。',
  12: '最小的豐數。能被 1、2、3、4、6 整除，所以一打是 12 個最好分。',
  13: '歐美很多飯店沒有 13 樓。每年至少會有一個 13 號星期五。',
  17: '義大利人覺得不吉利的不是 13，是 17。',
  21: '一顆骰子六面的點數加起來。也是撲克牌「二十一點」的上限。',
  23: '只要有 23 個人，其中兩個人同一天生日的機率就超過一半。',
  28: '第二個完全數：1 + 2 + 4 + 7 + 14 = 28。',
  40: 'forty 是英文裡唯一一個字母照 A 到 Z 順序排列的數字。',
  42: '《銀河便車指南》裡，超級電腦想了七百五十萬年得到的「生命、宇宙及萬事萬物的終極答案」。',
  46: '人類細胞裡的染色體數。馬鈴薯有 48 條，沒有比較厲害。',
  52: '一副撲克牌的張數，也是一年的週數。洗好的一副牌，順序幾乎可以保證歷史上從來沒出現過。',
  64: '西洋棋盤的格數，也是易經的卦數。',
  72: '「72 法則」：72 除以年利率，大約就是本金變兩倍要幾年。',
  76: '哈雷彗星大約 76 年回來一次，下次是 2061 年。',
  88: '鋼琴的琴鍵數，也是全天空星座的數目。',
  97: '100 以內最大的質數。',
  101: '台北 101 的樓層數，不含地下五層。',
  108: '《水滸傳》梁山好漢的人數，也是佛珠一串的顆數。',
  110: '遇到壞人打這支。',
  113: '婦幼保護專線，24 小時都有人接。',
  118: '元素週期表目前有 118 種元素。',
  119: '失火或有人受傷打這支。',
  144: '12 打，古早批發商叫「一籮」。',
  153: '1³ + 5³ + 3³ = 153，最小的水仙花數。',
  165: '反詐騙諮詢專線。接到怪電話，掛掉之後打這支。',
  168: '一路發。也剛好是一個星期的小時數。',
  180: '三角形三個角加起來的度數。',
  196: '把它倒過來相加、一直重複，算到幾億位數都還沒變成迴文，沒有人知道為什麼。',
  206: '成年人的骨頭數。剛出生時大約有三百塊，長大慢慢黏起來。',
  220: '和 284 是一對「親和數」：各自的因數加起來剛好是對方。古希臘人拿來當友情護身符。',
  256: '電腦的一個位元組能表示的數量，也是老遊戲最多 255 條命的原因。',
  273: '絕對零度是攝氏零下 273.15 度，不可能更冷了。',
  284: '和 220 是一對「親和數」：各自的因數加起來剛好是對方。',
  365: '10² + 11² + 12² = 13² + 14² = 365。',
  366: '閏年的天數。2 月 29 日生的人四年才過一次生日。',
  368: '臺灣的鄉鎮市區總數。',
  404: '你要找的頁面不存在，但這個數字存在。',
  418: '網路標準裡的「我是茶壺」：叫茶壺泡咖啡時的錯誤代碼。本來是 1998 年的愚人節玩笑。',
  495: '三位數的黑洞：把數字由大到小減由小到大，一直重複，最後都會掉進 495。',
  508: '台北 101 的高度，508 公尺。',
  1001: '7 × 11 × 13。任何三位數乘以它都會重複一次：345 × 1001 = 345345。',
  1024: '2 的 10 次方。工程師的整數。',
  1089: '想一個頭尾不一樣的三位數，倒過來相減，再把答案倒過來相加，永遠是 1089。',
  1729: '「計程車數」：最小的、能用兩種方法寫成兩個立方數相加的數。數學家拉馬努金躺在病床上隨口說出來的。',
  2048: '2 的 11 次方，也是一款滑來滑去的遊戲。',
  3776: '富士山的高度。',
  3952: '玉山的高度，比富士山高 176 公尺。',
  5566: '遇到不會回答的問題時，臺灣網友的標準答案。',
  6174: '四位數的黑洞：由大到小減由小到大，最多七次就會變成 6174（四個數字全一樣的除外）。',
  8848: '聖母峰的高度。2020 年重新量過，是 8848.86 公尺。',
  86400: '一天的秒數。每天早上帳戶都會重新存進這麼多，用不完也不能留到明天。',
  142857: '乘以 1 到 6，都是同樣六個數字繞圈圈。乘以 7 是 999999。',
  525600: '一年的分鐘數（不是閏年的話）。',
  604800: '一個星期的秒數。',
  3628800: '10!，1 乘到 10。剛好也是六個星期的秒數，一秒不差。',
  31536000: '一年（365 天）的秒數。',
  299792458: '光一秒跑的公尺數。一公尺的長度就是用這個數字定義的。',
}
export const PICKS = [0, 7, 40, 42, 153, 220, 368, 418, 520, 1089, 1314, 1729, 3952, 6174, 9487, 142857, 3628800, 5201314, 299792458]

/** 換成別的東西 */
export function scales(n: number): { icon: string; text: string }[] {
  if (n < 1) return []
  const out: { icon: string; text: string }[] = []
  const say = (v: number) => v.toLocaleString('zh-TW', { maximumFractionDigits: v < 10 ? 1 : 0 })
  const [year, day, hour] = [31557600, 86400, 3600]
  if (n >= 100) out.push({ icon: '⏱️', text: `${say(n)} 秒是 ${n >= year ? `${say(n / year)} 年` : n >= day ? `${say(n / day)} 天` : n >= hour ? `${say(n / hour)} 小時` : `${say(n / 60)} 分鐘`}` })
  // 影印紙一張大約 0.1 公釐
  const pile = n * 0.0001
  if (n >= 50) out.push({ icon: '📄', text: `${say(n)} 張影印紙疊起來 ${pile < 1 ? `${say(pile * 100)} 公分` : pile < 1000 ? `${say(pile)} 公尺` : `${say(pile / 1000)} 公里`}${pile > 384400000 ? '，超過月球了' : pile > 100000 ? '，已經在太空了' : pile > 8848 ? '，比聖母峰高' : pile > 508 ? '，比台北 101 高' : ''}` })
  const walk = n * 0.0007
  if (n >= 100) out.push({ icon: '👟', text: `走 ${say(n)} 步大約 ${walk < 1 ? `${say(walk * 1000)} 公尺` : `${say(walk)} 公里`}${walk > 40075 ? `，繞地球 ${say(walk / 40075)} 圈` : walk > 1200 ? '，環島一圈還有剩' : walk > 400 ? '，臺北走到高雄了' : ''}` })
  if (n >= 60) out.push({ icon: '🧋', text: `${say(n)} 元可以買 ${say(Math.floor(n / 60))} 杯 60 元的珍奶${n >= 60 * 365 * 60 ? '，一天一杯喝不完' : ''}` })
  if (n >= 100) out.push({ icon: '🍚', text: `${say(n)} 粒米大約是 ${n < 3000 ? '一碗飯的一小角' : `${say(n / 3200)} 碗飯`}` })
  return out
}

export const PI_DIGITS = 30000
let pi = ''
/** 圓周率小數點後 30,000 位，用馬欽公式算：π = 16 arctan(1/5) − 4 arctan(1/239)。算一小段就讓一下畫面，手機才不會卡住 */
export async function piDigits(): Promise<string> {
  if (pi) return pi
  let since = performance.now()
  const one = 10n ** BigInt(PI_DIGITS + 12)
  const arctan = async (x: bigint) => {
    let term = one / x
    let sum = term
    const square = x * x
    for (let k = 3n, sign = -1n; term > 0n; k += 2n, sign = -sign) {
      term /= square
      sum += (sign * term) / k
      if (performance.now() - since > 12) {
        await new Promise((done) => setTimeout(done))
        since = performance.now()
      }
    }
    return sum
  }
  pi = String(16n * (await arctan(5n)) - 4n * (await arctan(239n))).slice(1, PI_DIGITS + 1)
  return pi
}
