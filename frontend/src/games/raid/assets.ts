// 角色（`heroes.ts`）和技能特效（`magic.ts`）的素材檔怎麼讀：下載、解開、解碼貼圖。
import { BufferAttribute, LinearFilter, LinearMipmapLinearFilter, NoColorSpace, SRGBColorSpace, Texture } from 'three'

/** 失敗會再試兩次，間隔越來越長 */
export async function retry<T>(job: () => Promise<T>): Promise<T> {
  for (let tries = 0; ; tries++) {
    try {
      return await job()
    } catch (e) {
      if (tries >= 2) throw e
      await new Promise((next) => setTimeout(next, 600 * (tries + 1)))
    }
  }
}

async function get(url: string): Promise<Response> {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`${url}：${res.status}`)
  return res
}

export const bytes = async (url: string) => (await get(url)).arrayBuffer()

/** 一欄一欄存的差值還原成原本的數字（對應 `scripts/raid-heroes/kit.py` 的 `pack`） */
function column(bytes: Uint8Array, at: number, count: number, wide: boolean, out: Uint8Array | Uint16Array, offset: number, step: number) {
  const top = wide ? 0xffff : 0xff
  let value = 0
  for (let i = 0; i < count; i++) {
    const z = wide ? bytes[at + i] | (bytes[at + count + i] << 8) : bytes[at + i]
    value = (value + (z & 1 ? -((z + 1) >> 1) : z >> 1)) & top
    out[offset + i * step] = value
  }
}

/** 打開一個檔案：四個字的記號、檔頭（JSON）、一欄一欄的數字 */
export function unpack<Head>(data: ArrayBuffer, mark: string) {
  const bytes = new Uint8Array(data)
  if (String.fromCharCode(...bytes.subarray(0, 4)) !== mark) throw new Error(`不是 ${mark} 檔`)
  const length = new DataView(data).getUint32(4, true)
  const head = JSON.parse(new TextDecoder().decode(bytes.subarray(8, 8 + length))) as Head
  let at = 8 + length
  /** 讀 `width` 欄、每欄 `count` 個；放進每個頂點 `step` 格的陣列 */
  const read = (count: number, width: number, wide: boolean, step = width) => {
    const out = wide ? new Uint16Array(count * step) : new Uint8Array(count * step)
    for (let c = 0; c < width; c++) {
      column(bytes, at, count, wide, out, c, step)
      at += count * (wide ? 2 : 1)
    }
    return out
  }
  /** 位置：三欄 16 位元，攤回 `lo`～`hi` 的範圍 */
  const spread = (count: number, lo: number[], hi: number[]) => {
    const q = read(count, 3, true)
    const out = new Float32Array(count * 3)
    for (let i = 0; i < q.length; i++) out[i] = lo[i % 3] + (q[i] / 65535) * (hi[i % 3] - lo[i % 3])
    return new BufferAttribute(out, 3)
  }
  /** 法線：三欄 8 位元 */
  const facing = (count: number) => {
    const q = read(count, 3, false, 4)
    const out = new Int8Array(count * 4)
    for (let i = 0; i < q.length; i++) out[i] = i % 4 === 3 ? 0 : Math.round((q[i] / 255) * 254 - 127)
    return new BufferAttribute(out, 4, true)
  }
  return { head, read, spread, facing }
}

/** 貼圖的解碼不佔主執行緒；舊的 Safari 會把透明度先乘進顏色，改用一般的圖片。
 * `small`：超過 1024 的縮成一半（手機的記憶體少、畫面小）；`color`：是顏色，不是數字 */
export async function picture(url: string, { small = false, color = false } = {}): Promise<Texture> {
  const blob = await (await get(url)).blob()
  const agent = navigator.userAgent
  const safari = /^(?:(?!chrome|android).)*safari/i.test(agent) ? Number(/version\/(\d+)/i.exec(agent)?.[1] ?? 0) : 99
  let image: ImageBitmap | HTMLImageElement
  if (typeof createImageBitmap === 'function' && safari >= 17) {
    const options: ImageBitmapOptions = { premultiplyAlpha: 'none', colorSpaceConversion: 'none' }
    image = await createImageBitmap(blob, options)
    if (small && image.width > 1024) {
      const half = await createImageBitmap(blob, { ...options, resizeWidth: image.width / 2, resizeHeight: image.height / 2, resizeQuality: 'high' })
      image.close()
      image = half
    }
  } else {
    const el = new Image()
    const src = URL.createObjectURL(blob)
    el.src = src
    await el.decode()
    URL.revokeObjectURL(src)
    image = el
  }
  const texture = new Texture(image)
  texture.flipY = false
  texture.colorSpace = color ? SRGBColorSpace : NoColorSpace
  texture.minFilter = LinearMipmapLinearFilter
  texture.magFilter = LinearFilter
  texture.anisotropy = 4
  texture.needsUpdate = true
  return texture
}
