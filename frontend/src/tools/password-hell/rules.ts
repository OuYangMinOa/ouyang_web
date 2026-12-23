import { elongation, phaseName } from '../birth-moon/moon'

/** clock 是「幾點幾分」，每分鐘都在變 */
export type World = { clock: string; weekday: string; moon: { icon: string; name: string } }
export type Rule = { id: string; text: (w: World) => string; ok: (pw: string, w: World) => boolean; now?: (pw: string, w: World) => string }

export const SUM = 40
const BREAKFAST = ['蛋餅', '蘿蔔糕', '鐵板麵', '冰奶', '漢堡', '三明治', '豆漿', '飯糰', '吐司', '油條', '燒餅', '薯餅', '奶茶', '紅茶', '米漿', '包子', '饅頭', '蔥抓餅', '法式', '熱狗', '雞塊', '蛋', '薯條', '咖啡']
const KIND = ['加油', '沒事', '辛苦', '很棒', '不要緊', '沒關係', '別怕', '不要怕', '放輕鬆', '乖', '抱抱', '愛你', '休息', '秀秀', '別哭', '不哭', '很好', '謝謝']
export const HELPERS = ['🐈', '🩴', '🦎']
export const PALETTE = ['🐈', '🩴', '🦎', '🍰', '🧹']
export const MOONS = ['🌑', '🌒', '🌓', '🌔', '🌕', '🌖', '🌗', '🌘']
export const ROACH = '🪳'

const segments = typeof Intl !== 'undefined' && 'Segmenter' in Intl ? new Intl.Segmenter('zh-TW', { granularity: 'grapheme' }) : null
/** 看起來是幾個字：一個表情符號算一個 */
export const sizeOf = (pw: string) => (segments ? [...segments.segment(pw)].length : [...pw].length)
export const digitSum = (pw: string) => [...pw.replace(/\D/g, '')].reduce((a, d) => a + Number(d), 0)
export const has = (pw: string, list: string[]) => list.some((x) => pw.includes(x))
export const countRoach = (pw: string) => pw.split(ROACH).length - 1
const isPrime = (n: number) => n > 1 && Array.from({ length: Math.floor(Math.sqrt(n)) - 1 }, (_, i) => i + 2).every((d) => n % d)
/** 左右對稱的大寫字母 */
const MIRROR = 'AHIMOTUVWXY'

export const RULES: Rule[] = [
  { id: 'length', text: () => '密碼至少要 5 個字。', ok: (p) => sizeOf(p) >= 5 },
  { id: 'digit', text: () => '密碼要有數字。', ok: (p) => /\d/.test(p) },
  { id: 'upper', text: () => '密碼要有大寫的英文字母。', ok: (p) => /[A-Z]/.test(p) },
  { id: 'symbol', text: () => '密碼要有特殊符號，例如 ! @ # $ %。', ok: (p) => /[!-/:-@[-`{-~]/.test(p) },
  { id: 'please', text: () => '密碼要有禮貌，請說「請」。', ok: (p) => p.includes('請') },
  { id: 'sum', text: () => `密碼裡的數字，一個一個加起來要剛好是 ${SUM}。`, ok: (p) => digitSum(p) === SUM, now: (p) => `現在是 ${digitSum(p)}` },
  { id: 'month', text: () => '密碼要有一個國字的月份，例如「五月」。', ok: (p) => /[一二三四五六七八九十]月/.test(p) },
  { id: 'breakfast', text: () => '密碼還沒吃早餐。請加一樣早餐店買得到的東西。', ok: (p) => has(p, BREAKFAST) },
  { id: 'mirror', text: () => '本公司很重視門面：每個大寫字母照鏡子都要長得一樣。', ok: (p) => [...p.replace(/[^A-Z]/g, '')].every((c) => MIRROR.includes(c)), now: (p) => [...new Set(p.replace(/[^A-Z]/g, ''))].filter((c) => !MIRROR.includes(c)).join('、') + ' 照鏡子會變形' },
  { id: 'weekday', text: () => '密碼要知道今天星期幾（寫成「星期一」這樣）。', ok: (p, w) => has(p, [`星期${w.weekday}`, `禮拜${w.weekday}`, `週${w.weekday}`, ...(w.weekday === '日' ? ['星期天', '禮拜天', '週日'] : [])]) },
  { id: 'moon', text: () => '密碼要有今天晚上的月亮。', ok: (p, w) => p.includes(w.moon.icon), now: () => '點下面的月亮就會加進去' },
  { id: 'roach', text: () => '密碼裡有蟑螂。請處理。', ok: (p) => countRoach(p) === 0, now: (p) => `目前 ${countRoach(p)} 隻，而且還會再來` },
  { id: 'kind', text: () => '密碼嚇到了，請說一句話安慰它。', ok: (p) => has(p, KIND) },
  { id: 'prime', text: () => '密碼的字數要是質數。', ok: (p) => isPrime(sizeOf(p)), now: (p) => `現在 ${sizeOf(p)} 個字` },
  { id: 'self', text: () => '密碼要老實寫出自己有幾個字（用阿拉伯數字）。', ok: (p) => p.includes(String(sizeOf(p))), now: (p) => `現在 ${sizeOf(p)} 個字` },
  { id: 'clock', text: () => '為了安全，密碼要包含現在的時間，例如 09:30。', ok: (p, w) => p.replaceAll('：', ':').includes(w.clock), now: (_, w) => `現在是 ${w.clock}` },
]
export const ROACH_AT = RULES.findIndex((r) => r.id === 'roach') + 1
export const MOON_AT = RULES.findIndex((r) => r.id === 'moon') + 1

export const worldAt = (now: Date): World => ({
  clock: `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`,
  weekday: '日一二三四五六'[now.getDay()],
  moon: phaseName(elongation(now)),
})

export type Game = { pw: string; world: World; /** 出現到第幾條 */ level: number; ticks: number; start: number; killed: number; /** 全部通過時花了幾毫秒 */ done: number | null }
export type Action = { type: 'write'; pw: string; at: number } | { type: 'tick'; at: number; /** 正在選字時不能動密碼 */ hold: boolean } | { type: 'reset'; at: number }

export const newGame = (at: number): Game => ({ pw: '', world: worldAt(new Date(at)), level: 1, ticks: 0, start: at, killed: 0, done: null })

export function play(g: Game, a: Action): Game {
  if (a.type === 'reset') return newGame(a.at)
  if (g.done !== null) return g
  let { pw, level, ticks, killed, start } = g
  const world = worldAt(new Date(a.at))
  if (a.type === 'write') {
    if (!g.pw && level === 1) start = a.at
    pw = a.pw
  } else {
    ticks++
    if (level >= ROACH_AT && !a.hold) {
      if (has(pw, HELPERS)) {
        // 幫手一次抓一隻
        const at = pw.lastIndexOf(ROACH)
        if (at >= 0) {
          pw = pw.slice(0, at) + pw.slice(at + ROACH.length)
          killed++
        }
      } else if (ticks % (pw.includes('🍰') ? 2 : 6) === 0 && countRoach(pw) < 12) pw += ROACH
    }
  }
  const pass = () => RULES.slice(0, level).every((r) => r.ok(pw, world))
  while (level < RULES.length && pass()) {
    level++
    if (level === ROACH_AT) pw += ROACH + ROACH
  }
  const done = level === RULES.length && pass() ? a.at - start : null
  return { pw, world, level, ticks, start, killed, done }
}
