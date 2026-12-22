// 把幾段文字塞進網址的 # 後面：那一段不會送到伺服器，打開連結的人才看得到。
// 用固定的字串攪一下，只是讓人不會不小心瞄到內容，不是加密

const MASK = [83, 97, 110, 116, 97, 33, 77, 9, 201, 54]

export function packTexts(list: string[]): string {
  const salt = crypto.getRandomValues(new Uint8Array(3))
  const body = new TextEncoder().encode(JSON.stringify(list))
  const out = new Uint8Array(3 + body.length)
  out.set(salt)
  body.forEach((b, i) => (out[3 + i] = b ^ MASK[i % MASK.length] ^ salt[i % 3]))
  let text = ''
  for (const b of out) text += String.fromCharCode(b)
  return btoa(text).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
}

/** 解不開、或段數不對，回傳 null */
export function unpackTexts(code: string, count: number): string[] | null {
  try {
    const raw = Uint8Array.from(atob(code.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0))
    const body = raw.slice(3).map((b, i) => b ^ MASK[i % MASK.length] ^ raw[i % 3])
    const list: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body))
    return Array.isArray(list) && list.length === count && list.every((x) => typeof x === 'string') ? (list as string[]) : null
  } catch {
    return null
  }
}
