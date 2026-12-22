// 用四種看不見的字元當成 0～3，四個一組就是一個位元組，夾在正常的文字中間

const DIGITS = ['\u200b', '\u200c', '\u200d', '\u2060']
/** 開頭的記號：正常的文字不會連續出現這一串 */
const MARK = '\u2060\u200b\u2060\u200c'
const HIDDEN = new RegExp(`${MARK}([${DIGITS.join('')}]+)`)

/** 這些字元都看不到，但會讓密碼對不上、程式跑不動 */
export const INVISIBLE: Record<string, string> = {
  '\u200b': '零寬空格', '\u200c': '零寬不連字', '\u200d': '零寬連字', '\u2060': '文字連接符', '\ufeff': 'BOM 記號', '\u00ad': '軟連字號', '\u200e': '由左至右記號', '\u200f': '由右至左記號',
  '\u202a': '方向控制', '\u202b': '方向控制', '\u202c': '方向控制', '\u202d': '方向控制', '\u202e': '強制倒著顯示', '\u2061': '看不見的函數符號', '\u2062': '看不見的乘號', '\u2063': '看不見的逗號', '\u2064': '看不見的加號', '\u3164': '韓文填充字', '\u180e': '蒙古文分隔符', '\u00a0': '不換行空格',
}
const ANY = new RegExp(`[${Object.keys(INVISIBLE).join('')}]`, 'g')

function bytesOf(text: string): number[] {
  const utf8 = [...new TextEncoder().encode(text)]
  const wide = [...text].join('').split('').flatMap((c) => [c.charCodeAt(0) >> 8, c.charCodeAt(0) & 255])
  // 第一個位元組記用哪一種編碼，哪個短用哪個
  return wide.length < utf8.length ? [1, ...wide] : [0, ...utf8]
}

export function hide(cover: string, secret: string): string {
  const bytes = bytesOf(secret)
  const sum = bytes.reduce((a, b) => (a * 31 + b) & 255, 7)
  const ink = MARK + [...bytes, sum].map((b) => [6, 4, 2, 0].map((s) => DIGITS[(b >> s) & 3]).join('')).join('')
  // 放在第一個字後面：放在最前面或最後面比較容易被修掉
  const chars = [...cover]
  return chars.length ? chars[0] + ink + chars.slice(1).join('') : ink
}

export function reveal(text: string): string | null {
  const m = HIDDEN.exec(text)
  if (!m) return null
  const digits = [...m[1]].map((c) => DIGITS.indexOf(c))
  const bytes = Array.from({ length: digits.length >> 2 }, (_, i) => (digits[i * 4] << 6) | (digits[i * 4 + 1] << 4) | (digits[i * 4 + 2] << 2) | digits[i * 4 + 3])
  const sum = bytes.pop()
  if (bytes.length < 2 || bytes.reduce((a, b) => (a * 31 + b) & 255, 7) !== sum) return null
  const [kind, ...body] = bytes
  return kind === 1 ? String.fromCharCode(...Array.from({ length: body.length >> 1 }, (_, i) => body[i * 2] * 256 + body[i * 2 + 1])) : new TextDecoder().decode(new Uint8Array(body))
}

const afterEmoji = (text: string, at: number) => /\p{Extended_Pictographic}(\ufe0f|\p{Emoji_Modifier})?$/u.test(text.slice(Math.max(0, at - 4), at))

/** 表情符號裡的零寬連字是正常的（👨‍👩‍👧），不算；其他看不見的字元各有幾個 */
export function inspect(text: string): { name: string; code: string; count: number }[] {
  const counts = new Map<string, number>()
  for (const m of text.matchAll(ANY)) {
    if (m[0] === '\u200d' && afterEmoji(text, m.index)) continue
    counts.set(m[0], (counts.get(m[0]) ?? 0) + 1)
  }
  return [...counts].map(([c, count]) => ({ name: INVISIBLE[c], code: `U+${c.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}`, count }))
}

export const clean = (text: string) =>
  text.replace(ANY, (c, at: number) => (c === '\u00a0' ? ' ' : c === '\u200d' && afterEmoji(text, at) ? c : ''))
