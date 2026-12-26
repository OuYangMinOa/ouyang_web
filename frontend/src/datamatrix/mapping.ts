// 帳號與儲存類型對照表：不寫在程式裡，由使用者在手機上匯入 CSV，只存在瀏覽器
export type Account = { styps: string[]; sloc: string }
export type Mapping = Record<string, Account>

/** 每列：帳號,STYP,預設SLOC（可空白）。STYP 填 * 代表所有類型。標題列會自動略過 */
export function parseMapping(csv: string): Mapping | null {
  const map: Mapping = {}
  const all = new Set<string>()
  for (const line of csv.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const [acct = '', styp = '', sloc = ''] = line.split(/[,\t;]/).map((c) => c.trim().replace(/^"|"$/g, '').toUpperCase())
    if (!/^TPCK\d+$/.test(acct) || !/^([A-Z0-9-]+|\*)$/.test(styp)) continue
    const a = (map[acct] ??= { styps: [], sloc: '' })
    if (sloc) a.sloc = sloc
    if (!a.styps.includes(styp)) a.styps.push(styp)
    if (styp !== '*') all.add(styp)
  }
  for (const a of Object.values(map)) a.styps = a.styps.includes('*') ? [...all].sort() : a.styps.sort()
  return Object.keys(map).length ? map : null
}
