import telegraphUrl from './telegraph.txt?url'

export const CODES: Record<string, string> = {
  A: '.-', B: '-...', C: '-.-.', D: '-..', E: '.', F: '..-.', G: '--.', H: '....', I: '..', J: '.---', K: '-.-', L: '.-..', M: '--', N: '-.', O: '---', P: '.--.', Q: '--.-', R: '.-.', S: '...', T: '-', U: '..-', V: '...-', W: '.--', X: '-..-', Y: '-.--', Z: '--..',
  0: '-----', 1: '.----', 2: '..---', 3: '...--', 4: '....-', 5: '.....', 6: '-....', 7: '--...', 8: '---..', 9: '----.',
  '.': '.-.-.-', ',': '--..--', '?': '..--..', "'": '.----.', '!': '-.-.--', '/': '-..-.', '(': '-.--.', ')': '-.--.-', '&': '.-...', ':': '---...', ';': '-.-.-.', '=': '-...-', '+': '.-.-.', '-': '-....-', _: '..--.-', '"': '.-..-.', $: '...-..-', '@': '.--.-.',
}
const LETTERS = Object.fromEntries(Object.entries(CODES).map(([c, m]) => [m, c]))
const FULLWIDTH: Record<string, string> = { '，': ',', '。': '.', '？': '?', '！': '!', '：': ':', '；': ';', '（': '(', '）': ')', '、': ',', '「': '"', '」': '"', '…': '.' }

let table: Promise<string> | null = null
/** 中文電碼本：第 n 個字的號碼就是 n，沒有的是空格 */
export function loadTelegraph(): Promise<string> {
  table ??= fetch(telegraphUrl).then((r) => {
    if (r.ok) return r.text()
    table = null
    throw new Error('電碼本下載失敗，請重新整理')
  })
  return table
}

export type Part = {
  /** 原本的字 */
  ch: string
  /** 中文字先換成四個數字 */
  digits?: string
  /** 每個字母一組點和線；空的代表字和字中間的空格 */
  codes: string[]
}

export function encode(text: string, telegraph: string): Part[] {
  const book = [...telegraph]
  const out: Part[] = []
  for (const raw of text) {
    const ch = FULLWIDTH[raw] ?? raw
    if (/\s/.test(ch)) {
      if (out.length && out.at(-1)!.codes.length) out.push({ ch: ' ', codes: [] })
      continue
    }
    const plain = CODES[ch.toUpperCase()]
    if (plain) {
      out.push({ ch: raw, codes: [plain] })
      continue
    }
    const n = book.indexOf(ch)
    if (n < 0) continue
    const digits = String(n).padStart(4, '0')
    out.push({ ch, digits, codes: [...digits].map((d) => CODES[d]) })
  }
  while (out.at(-1)?.codes.length === 0) out.pop()
  return out
}

export const toMorse = (parts: Part[]) => parts.map((p) => (p.codes.length ? p.codes.join(' ') : '/')).join(' ')

/** 看起來是不是一串摩斯密碼 */
export const isMorse = (text: string) => /[.\-·•−－–—_]/.test(text) && !/[^\s.\-·•‧∙−－–—_/|／]/.test(text)

/** 摩斯密碼 → 字母和數字；四個數字一組的當成中文電碼 */
export function decode(text: string, telegraph: string): { letters: string; chinese: string | null } {
  const clean = text.replace(/[·•‧∙]/g, '.').replace(/[−－–—_]/g, '-').replace(/[|／]/g, '/').replace(/\n+| {3,}/g, ' / ')
  const letters = clean
    .trim()
    .split(/\s*\/\s*/)
    .map((w) => w.split(/\s+/).filter(Boolean).map((c) => LETTERS[c] ?? '�').join(''))
    .join(' ')
  return { letters, chinese: fromDigits(letters, telegraph) }
}

/** 裡面有連續四的倍數個數字，就查電碼本換回中文 */
export function fromDigits(letters: string, telegraph: string): string | null {
  const book = [...telegraph]
  let found = false
  const out = letters.replace(/\d{4,}/g, (run) => {
    if (run.length % 4) return run
    const chars = run.match(/\d{4}/g)!.map((d) => book[Number(d)] ?? ' ')
    if (chars.includes(' ')) return run
    found = true
    return chars.join('')
  })
  return found ? out : null
}

/** 一段一段的開關：on 是要出聲或亮燈，units 是幾個單位長，part 是第幾個字 */
export type Beat = { on: boolean; units: number; part: number }
export function beats(parts: Part[]): Beat[] {
  const out: Beat[] = []
  parts.forEach((p, i) => {
    if (p.codes.length === 0) {
      // 空格一共 7 個單位，前一個字後面已經停了 3 個
      out.push({ on: false, units: 4, part: i })
      return
    }
    p.codes.forEach((code) => {
      ;[...code].forEach((c, k) => {
        if (k) out.push({ on: false, units: 1, part: i })
        out.push({ on: true, units: c === '.' ? 1 : 3, part: i })
      })
      out.push({ on: false, units: 3, part: i })
    })
  })
  return out
}
