// 假程式碼的上色和差異比對：駭客打字、Claude Code、Orca 都用這一份

/** c 註解、s 字串、k 關鍵字、n 數字、f 函式、t 型別；空字串是普通的字 */
export type Kind = '' | 'c' | 's' | 'k' | 'n' | 'f' | 't'
export type Token = { kind: Kind; text: string }

const KEYWORDS =
  'use|pub|fn|struct|impl|async|await|match|while|if|else|let|mut|for|in|loop|break|continue|return|mod|self|Ok|Err|Some|' +
  'import|from|export|const|function|type|new|true|false|null|SELECT|FROM|WHERE|ORDER|BY|DESC|LIMIT|on|push|schedule|jobs'
const TOKEN = new RegExp(
  [
    String.raw`(\/\/[^\n]*|\/\*[^\n]*?(?:\*\/|$)|#\s[^\n]*)`,
    String.raw`("[^"\n]*"?|'[^'\n]*'?|\`[^\`\n]*\`?)`,
    String.raw`\b(${KEYWORDS})\b`,
    String.raw`\b(\d[\d_.]*(?:px|ms)?)\b`,
    String.raw`([A-Za-z_$][\w$]*)(?=\()`,
    String.raw`\b([A-Z][a-z][A-Za-z0-9]*)\b`,
  ].join('|'),
  'gm',
)
const KINDS: Kind[] = ['c', 's', 'k', 'n', 'f', 't']

/** 簡單上色，看起來像就好，不是真的在分析語法 */
export function tokenize(text: string): Token[] {
  const out: Token[] = []
  let at = 0
  for (const m of text.matchAll(TOKEN)) {
    if (m.index > at) out.push({ kind: '', text: text.slice(at, m.index) })
    out.push({ kind: KINDS[m.slice(1).findIndex((g) => g !== undefined)], text: m[0] })
    at = m.index + m[0].length
  }
  if (at < text.length) out.push({ kind: '', text: text.slice(at) })
  return out
}

export type DiffRow = { no: number; kind: ' ' | '+' | '-'; text: string }

/** 每行開頭是空白、+ 或 -。刪掉的行用舊檔案的行號，其他用新檔案的 */
export function diffRows(diff: string, at: number): DiffRow[] {
  let was = at
  let now = at
  return diff.split('\n').map((line) => {
    const kind = line[0] === '+' || line[0] === '-' ? line[0] : ' '
    const row: DiffRow = { no: kind === '-' ? was : now, kind, text: line.slice(1) }
    if (kind !== '+') was++
    if (kind !== '-') now++
    return row
  })
}

/** 連著的一段刪除對一段新增，一行對一行找出真正改到的那幾個字；整行都不一樣的就不標 */
export function changedRanges(rows: readonly DiffRow[]): ([number, number] | null)[] {
  const out: ([number, number] | null)[] = rows.map(() => null)
  for (let i = 0; i < rows.length; i++) {
    if (rows[i].kind !== '-' || rows[i - 1]?.kind === '-') continue
    let cut = i
    while (rows[cut]?.kind === '-') cut++
    for (let k = 0; i + k < cut && rows[cut + k]?.kind === '+'; k++) {
      const [a, b] = [rows[i + k].text, rows[cut + k].text]
      const short = Math.min(a.length, b.length)
      let head = 0
      while (head < short && a[head] === b[head]) head++
      let tail = 0
      while (tail < short - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++
      if (head + tail < Math.max(a.length, b.length) * 0.35) continue
      out[i + k] = [head, a.length - tail]
      out[cut + k] = [head, b.length - tail]
    }
  }
  return out
}
