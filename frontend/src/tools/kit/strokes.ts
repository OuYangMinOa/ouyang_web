import url from './strokes.txt?url'

// 每個漢字的筆畫數（Unicode Unihan 的 kTotalStrokes，取台灣的寫法）；檔案由 scripts/tool-data.mjs strokes 產生

/** 英文字母照大寫的寫法數 */
const LETTERS: Record<string, number> = Object.fromEntries([...'A3B2C1D2E4F3G2H3I1J1K3L1M4N3O1P2Q2R3S1T2U1V2W4X2Y3Z1'.matchAll(/([A-Z])(\d)/g)].map((m) => [m[1], Number(m[2])]))

let table: Promise<string> | null = null

/** 載入筆畫表（21 KB），回傳查一個字幾畫的函式；查不到是 null */
export async function loadStrokes(): Promise<(ch: string) => number | null> {
  table ??= fetch(url).then((r) => {
    if (!r.ok) throw new Error('筆畫資料下載失敗，請重新整理')
    return r.text()
  })
  let text: string
  try {
    text = await table
  } catch (e) {
    table = null
    throw e
  }
  return (ch) => {
    const code = ch.codePointAt(0)! - 0x4e00
    if (code >= 0 && code < text.length) return text.charCodeAt(code) - 48 || null
    return LETTERS[ch.toUpperCase()] ?? null
  }
}
