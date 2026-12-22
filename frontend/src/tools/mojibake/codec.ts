// 亂碼是「用 A 編碼存、卻用 B 編碼打開」造成的。反過來做：把亂碼用 B 編回位元組，再用 A 打開。
// 瀏覽器只會解碼不會編碼，所以先把每種編碼的對照表解出來，再反過來查

export const ENCODINGS = [
  { id: 'utf-8', name: 'UTF-8' },
  { id: 'big5', name: 'Big5（繁體中文）' },
  { id: 'gbk', name: 'GBK（簡體中文）' },
  { id: 'shift_jis', name: 'Shift-JIS（日文）' },
  { id: 'euc-jp', name: 'EUC-JP（日文）' },
  { id: 'euc-kr', name: 'EUC-KR（韓文）' },
  { id: 'windows-1252', name: '西歐（Latin-1）' },
  { id: 'utf-16le', name: 'UTF-16 LE' },
  { id: 'utf-16be', name: 'UTF-16 BE' },
] as const
export type Encoding = (typeof ENCODINGS)[number]['id']
export const nameOf = (id: Encoding) => ENCODINGS.find((e) => e.id === id)!.name.replace(/（.*/, '')

const tables = new Map<Encoding, Map<string, number[]>>()

function tableOf(id: Encoding): Map<string, number[]> {
  const known = tables.get(id)
  if (known) return known
  const table = new Map<string, number[]>()
  const decoder = new TextDecoder(id)
  const add = (bytes: number[]) => {
    const text = decoder.decode(new Uint8Array(bytes))
    if (text.length > 0 && !text.includes('\ufffd') && [...text].length === 1 && !table.has(text)) table.set(text, bytes)
  }
  for (let b = 0; b < 256; b++) add([b])
  if (id !== 'windows-1252') for (let a = 0x81; a < 0xff; a++) for (let b = 0x40; b < 0xff; b++) add([a, b])
  tables.set(id, table)
  return table
}

/** 文字 → 位元組；編不出來的字用 ? 代替，missed 是編不出來的字數 */
export function encode(text: string, id: Encoding): { bytes: Uint8Array; missed: number } {
  if (id === 'utf-8') return { bytes: new TextEncoder().encode(text), missed: 0 }
  if (id === 'utf-16le' || id === 'utf-16be') {
    const view = new DataView(new ArrayBuffer(text.length * 2))
    for (let i = 0; i < text.length; i++) view.setUint16(i * 2, text.charCodeAt(i), id === 'utf-16le')
    return { bytes: new Uint8Array(view.buffer), missed: 0 }
  }
  const table = tableOf(id)
  const out: number[] = []
  let missed = 0
  for (const ch of text) {
    const code = ch.codePointAt(0)!
    const bytes = code < 0x80 ? [code] : (table.get(ch) ?? (id === 'windows-1252' && code < 0x100 ? [code] : null))
    if (bytes) out.push(...bytes)
    else {
      out.push(0x3f)
      missed++
    }
  }
  return { bytes: new Uint8Array(out), missed }
}

export const decode = (bytes: Uint8Array, id: Encoding) => new TextDecoder(id).decode(bytes)

/** 最常用的字：越多代表越像一句正常的話 */
const COMMON = new Set(
  '的一是了我不人在他有這個上們來到時大地為子中你說生國年著就那和要她出也得裡後自以會家可下而過天去能對小多然於心學麼之都好看起發當沒成只如事把還用第樣道想作種開美總從無情己面最女但現前些所同日手又行意動方期它頭經長兒回位分愛老因很給名法間斯知世什兩次使身者被高已親其進此話常與活正感見明問力理爾點文幾定本公特做外孩相西果走將月十實向聲車全信重三機工物氣每並別真打太新比才便夫再書部水像眼等體卻加電主界門利海受聽表德少克代員許稜先口由死安寫性馬光白或住難望教命花結樂色更拉東神記處讓母父應直字場平報友關放至張認接告入笑內英軍候民歲往何度山覺路帶萬男邊風解叫任金快原吃媽變通師立象數四失滿戰遠格士音輕目條呢' +
    '这个们来时为国说么发当没对学过还样开总从现动长儿间两进话见问尔点几实车气别电听体却让记处应场报关张认军岁觉带边风变师满战远轻谢请网级爱吗岗请对谁题线业员东丝' +
    '早晚午安您謝請測試檔案字幕歌詞資料名稱編碼亂碼台灣臺北公司訂單客戶電話地址姓備註數量價格日期時間標題內容訊息附件會議通知系統管理程式錯誤使用者密碼帳號登入歡迎收件寄件回覆轉寄專案報告週星期今明昨天氣喜歡朋友生日快樂新聞影片圖片音樂',
)

/** 每個字平均有多像正常的文字，大約 −3～1 */
export function plausibility(text: string): number {
  let sum = 0
  let n = 0
  for (const ch of text) {
    const c = ch.codePointAt(0)!
    if (/\s/.test(ch)) continue
    n++
    if (c === 0xfffd) sum -= 3
    else if (c < 0x20 || (c >= 0x7f && c < 0xa0) || (c >= 0xe000 && c <= 0xf8ff)) sum -= 3
    else if (c < 0x7f) sum += /[A-Za-z0-9]/.test(ch) ? 0.5 : 0.1
    else if (c < 0x250) sum -= 1.2
    else if (COMMON.has(ch)) sum += 1
    else if (c >= 0x3040 && c <= 0x30ff) sum += 0.75
    else if (c >= 0xac00 && c <= 0xd7a3) sum += 0.3
    else if (/[，。！？、；：「」『』（）《》…～]/.test(ch)) sum += 0.6
    else if (c >= 0x4e00 && c <= 0x9fff) sum += 0.05
    else if (c >= 0xff61 && c <= 0xff9f) sum -= 1.2
    else if (c > 0xffff) sum += 0.2
    else sum -= 0.6
  }
  return n === 0 ? -3 : sum / n
}

export type Fix = { text: string; how: string; score: number }

const WRONG: Encoding[] = ['windows-1252', 'big5', 'gbk', 'shift_jis', 'euc-kr', 'utf-8', 'utf-16le', 'utf-16be']
const RIGHT: Encoding[] = ['utf-8', 'big5', 'gbk', 'shift_jis', 'euc-jp', 'euc-kr', 'utf-16le', 'utf-16be']

/** 不是編碼弄錯，而是被換成代號的文字 */
const ESCAPES: { how: string; test: RegExp; fix: (t: string) => string }[] = [
  { how: '\\u 開頭的 Unicode 代號', test: /\\u[0-9a-f]{4}/i, fix: (t) => t.replace(/\\u([0-9a-f]{4})/gi, (_, h: string) => String.fromCharCode(parseInt(h, 16))) },
  { how: '網址編碼（%E4%BD%A0…）', test: /(%[0-9a-f]{2}){2}/i, fix: (t) => t.replace(/(%[0-9a-f]{2})+/gi, (m) => decode(new Uint8Array(m.slice(1).split('%').map((h) => parseInt(h, 16))), 'utf-8')) },
  { how: 'HTML 代號（&#20320;…）', test: /&#x?[0-9a-f]+;/i, fix: (t) => t.replace(/&#(x?)([0-9a-f]+);/gi, (_, x: string, n: string) => String.fromCodePoint(Math.min(0x10ffff, parseInt(n, x ? 16 : 10) || 0xfffd))) },
  {
    how: '電子郵件標題（=?UTF-8?B?…?=）',
    test: /=\?[\w-]+\?[bq]\?[^?]*\?=/i,
    fix: (t) =>
      t.replace(/\?=\s+=\?/g, '?==?').replace(/=\?([\w-]+)\?([bq])\?([^?]*)\?=/gi, (all, charset: string, kind: string, body: string) => {
        try {
          const binary = kind.toLowerCase() === 'b' ? atob(body) : body.replace(/_/g, ' ').replace(/=([0-9a-f]{2})/gi, (_, h: string) => String.fromCharCode(parseInt(h, 16)))
          return new TextDecoder(charset).decode(Uint8Array.from(binary, (c) => c.charCodeAt(0)))
        } catch {
          return all
        }
      }),
  },
  { how: '郵件內文編碼（=E4=BD=A0…）', test: /(=[0-9A-F]{2}){2}/, fix: (t) => t.replace(/=\r?\n/g, '').replace(/(=[0-9A-F]{2})+/g, (m) => decode(new Uint8Array(m.slice(1).split('=').map((h) => parseInt(h, 16))), 'utf-8')) },
  { how: '位元組的十六進位（\\xE4\\xBD\\xA0）', test: /(\\x[0-9a-f]{2}){2}/i, fix: (t) => t.replace(/(\\x[0-9a-f]{2})+/gi, (m) => decode(new Uint8Array(m.slice(2).split(/\\x/i).map((h) => parseInt(h, 16))), 'utf-8')) },
]

/** 找出所有可能的還原方式，最像人話的在前面 */
export function rescue(text: string): Fix[] {
  const sample = text.slice(0, 1200)
  const base = plausibility(sample)
  const found = new Map<string, Fix>()
  const keep = (fixed: string, how: string, penalty: number) => {
    if (!fixed.trim() || fixed === text) return
    const score = plausibility(fixed.slice(0, 1200)) - penalty
    const old = found.get(fixed)
    if (!old || old.score < score) found.set(fixed, { text: fixed, how, score })
  }
  for (const e of ESCAPES) if (e.test.test(text)) keep(e.fix(text), `被換成代號：${e.how}`, 0)

  const step = (raw: string): { text: string; how: string }[] => {
    const out: { text: string; how: string }[] = []
    // 已經遺失的字用 ? 佔位，不然會變成一串「錕斤拷」
    const input = raw.replace(/\ufffd/g, '?')
    for (const wrong of WRONG) {
      const { bytes, missed } = encode(input, wrong)
      // 太多字編不回去，就不是這種編碼造成的
      if (missed > input.length * 0.25) continue
      for (const right of RIGHT) if (right !== wrong) out.push({ text: decode(bytes, right), how: `原本是 ${nameOf(right)}，被當成 ${nameOf(wrong)} 打開` })
    }
    return out
  }
  if (/[^\0-\x7f]/.test(text)) {
    const first = step(text)
    for (const f of first) keep(f.text, f.how, 0)
    // 壞了兩次的：第一次救完還是亂碼，再救一次
    for (const f of first.filter((x) => plausibility(x.text.slice(0, 300)) > -1.6 && !x.text.includes('\ufffd')).slice(0, 12)) for (const s of step(f.text)) keep(s.text, `${s.how}（連續錯了兩次）`, 0.15)
  }
  return [...found.values()].filter((f) => f.score > Math.max(base + 0.12, 0.2)).sort((a, b) => b.score - a.score).slice(0, 6)
}

/** 已經救不回來的經典亂碼 */
export function lostCause(text: string): string | null {
  if (/錕斤拷|锟斤拷/.test(text)) return '「錕斤拷」是傳說中的亂碼：文字先壞成 �，又被用 UTF-8 存起來、再用 GBK 打開。原本的字在第一步就不見了，救不回來。'
  if (/[烫燙]{3}/.test(text)) return '「燙燙燙」是程式印出了還沒填值的記憶體（0xCC），原本就沒有字，不是檔案壞掉。'
  if (/屯{3}/.test(text)) return '「屯屯屯」是程式印出了剛要到、還沒填值的記憶體（0xCD），原本就沒有字。'
  if ((text.match(/\ufffd/g)?.length ?? 0) > text.length * 0.2) return '裡面有很多「�」，表示打不開的字已經被丟掉了。要回頭找原始的檔案，用下面的「檔案」重新打開才救得回來。'
  if (/\?{4,}/.test(text) && !/[^\0-\x7f]/.test(text)) return '整串都是問號的話，字在存檔的時候就被換成 ? 了，救不回來。'
  return null
}

/** 檔案是哪一種編碼 */
export function detect(bytes: Uint8Array): { id: Encoding; score: number }[] {
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return [{ id: 'utf-8', score: 9 }]
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return [{ id: 'utf-16le', score: 9 }]
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return [{ id: 'utf-16be', score: 9 }]
  const sample = bytes.slice(0, 12_000)
  return ENCODINGS.map(({ id }) => {
    // 取樣的最後一個字可能被切一半，忽略結尾
    const text = decode(sample, id).slice(0, -2)
    return { id, score: plausibility(text) + (id === 'utf-8' && !text.includes('\ufffd') ? 0.5 : 0) }
  }).sort((a, b) => b.score - a.score)
}
