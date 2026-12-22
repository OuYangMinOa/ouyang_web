import { hashText } from '../kit/random'

// Shamir 秘密共享：把每個位元組當成一條多項式的常數項，其他係數用亂數，每一片是曲線上的一個點。
// k 個點才畫得出唯一一條 k−1 次的曲線；少一個點的話，所有答案的機會都一樣大，所以什麼也推不出來。
// 運算在 GF(256)（跟 AES 同一個），數字才不會越算越大

const EXP = new Uint8Array(510)
const LOG = new Uint8Array(256)
for (let i = 0, x = 1; i < 255; i++) {
  EXP[i] = EXP[i + 255] = x
  LOG[x] = i
  x ^= x << 1
  if (x & 0x100) x ^= 0x11b
}
const mul = (a: number, b: number) => (a && b ? EXP[LOG[a] + LOG[b]] : 0)
const div = (a: number, b: number) => (a ? EXP[LOG[a] + 255 - LOG[b]] : 0)

function splitBytes(secret: Uint8Array, n: number, k: number): Uint8Array[] {
  const shares = Array.from({ length: n }, () => new Uint8Array(secret.length))
  const random = crypto.getRandomValues(new Uint8Array(secret.length * (k - 1)))
  secret.forEach((value, at) => {
    for (let i = 0; i < n; i++) {
      const x = i + 1
      let y = 0
      for (let j = k - 2; j >= 0; j--) y = mul(y, x) ^ random[at * (k - 1) + j]
      shares[i][at] = mul(y, x) ^ value
    }
  })
  return shares
}

/** 用拉格朗日插值算出 x = 0 的值 */
function joinBytes(points: { x: number; data: Uint8Array }[]): Uint8Array {
  const out = new Uint8Array(points[0].data.length)
  points.forEach((p, i) => {
    let weight = 1
    points.forEach((q, j) => {
      if (i !== j) weight = mul(weight, div(q.x, q.x ^ p.x))
    })
    for (let at = 0; at < out.length; at++) out[at] ^= mul(p.data[at], weight)
  })
  return out
}

export type Piece = { id: string; k: number; n: number; x: number; data: Uint8Array; code: string }

const toBase64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const fromBase64 = (text: string) => Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))
const check = (text: string) => (hashText(text) % 1296).toString(36).padStart(2, '0')

/** 秘密後面接 4 個位元組的檢查碼，拼錯的時候才知道 */
function seal(secret: string): Uint8Array {
  const body = new TextEncoder().encode(secret)
  const out = new Uint8Array(body.length + 4)
  out.set(body)
  new DataView(out.buffer).setUint32(body.length, hashText(secret))
  return out
}

export function split(secret: string, n: number, k: number): Piece[] {
  const id = [...crypto.getRandomValues(new Uint8Array(4))].map((b) => (b % 36).toString(36)).join('')
  return splitBytes(seal(secret), n, k).map((data, i) => {
    const body = `map1.${id}.${k}.${n}.${i + 1}.${toBase64(data)}`
    return { id, k, n, x: i + 1, data, code: `${body}.${check(body)}` }
  })
}

/** 從任何一段文字裡挑出碎片（網址、聊天紀錄都可以） */
export function findPieces(text: string): Piece[] {
  const out: Piece[] = []
  for (const m of text.matchAll(/(map1\.([0-9a-z]{4})\.(\d)\.(\d)\.(\d)\.([\w-]+))\.([0-9a-z]{2})(?![\w-])/g)) {
    const [, body, id, k, n, x, data, sum] = m
    if (check(body) !== sum) continue
    try {
      out.push({ id, k: Number(k), n: Number(n), x: Number(x), data: fromBase64(data), code: `${body}.${sum}` })
    } catch {
      // 不是完整的 base64
    }
  }
  return out
}

/** 還不夠或拼錯時回傳 null */
export function join(pieces: Piece[]): string | null {
  const unique = [...new Map(pieces.map((p) => [p.x, p])).values()]
  if (!unique.length || unique.length < unique[0].k) return null
  const bytes = joinBytes(unique.slice(0, unique[0].k))
  const text = new TextDecoder().decode(bytes.slice(0, -4))
  return new DataView(bytes.buffer).getUint32(bytes.length - 4) === hashText(text) ? text : null
}
