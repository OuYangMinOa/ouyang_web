// 把一段加密過的文字藏進圖片：改每個顏色的最後一個位元，眼睛看不出差別。
// 加密是 AES-GCM，金鑰從通關密語用 PBKDF2 算出來；沒有密語的話，連「裡面有沒有東西」都看不出來是什麼

const ROUNDS = 200_000
const SALT = 16
const IV = 12

async function keyOf(password: string, salt: Uint8Array<ArrayBuffer>) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey'])
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: ROUNDS }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
}

/** 記號：讀圖的時候用來判斷裡面有沒有藏東西 */
const MAGIC = [0x6f, 0x79, 0x31]

/** 圖片最多能藏幾個位元組：每個像素 3 個位元，扣掉記號、長度、加密要用的欄位 */
export const capacity = (width: number, height: number) => Math.max(0, Math.floor((width * height * 3) / 8) - MAGIC.length - 4 - SALT - IV - 16)
export const sizeOf = (text: string) => new TextEncoder().encode(text).length

/** 第 n 個位元放在哪個顏色；跳過透明度 */
const slot = (n: number) => Math.floor(n / 3) * 4 + (n % 3)

export async function hide(image: ImageData, text: string, password: string): Promise<ImageData> {
  const salt = crypto.getRandomValues(new Uint8Array(SALT))
  const iv = crypto.getRandomValues(new Uint8Array(IV))
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await keyOf(password, salt), new TextEncoder().encode(text)))
  const bytes = new Uint8Array(MAGIC.length + 4 + SALT + IV + sealed.length)
  bytes.set(MAGIC)
  new DataView(bytes.buffer).setUint32(MAGIC.length, sealed.length)
  bytes.set(salt, 7)
  bytes.set(iv, 7 + SALT)
  bytes.set(sealed, 7 + SALT + IV)
  if (bytes.length * 8 > image.width * image.height * 3) throw new Error('字太多了，這張圖放不下。換大一點的圖，或是把字寫短一點。')
  const out = new ImageData(new Uint8ClampedArray(image.data), image.width, image.height)
  // 半透明的像素存檔時顏色會被改掉，全部變成不透明
  for (let i = 3; i < out.data.length; i += 4) out.data[i] = 255
  for (let n = 0; n < bytes.length * 8; n++) {
    const bit = (bytes[n >> 3] >> (7 - (n & 7))) & 1
    out.data[slot(n)] = (out.data[slot(n)] & 0xfe) | bit
  }
  return out
}

function read(image: ImageData, from: number, count: number): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(count)
  for (let i = 0; i < count * 8; i++) out[i >> 3] = (out[i >> 3] << 1) | (image.data[slot(from * 8 + i)] & 1)
  return out
}

/** 有藏東西的話回傳長度，沒有是 null */
export function detect(image: ImageData): number | null {
  if (image.width * image.height * 3 < 500) return null
  const head = read(image, 0, 7)
  if (MAGIC.some((m, i) => head[i] !== m)) return null
  const length = new DataView(head.buffer).getUint32(3)
  return length > 0 && length <= capacity(image.width, image.height) + 16 ? length : null
}

export async function reveal(image: ImageData, password: string): Promise<string> {
  const length = detect(image)
  if (length === null) throw new Error('這張圖裡沒有藏東西，或是被轉檔、壓縮過，藏的東西已經不見了。')
  const salt = read(image, 7, SALT)
  const iv = read(image, 7 + SALT, IV)
  const sealed = read(image, 7 + SALT + IV, length)
  try {
    return new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, await keyOf(password, salt), sealed))
  } catch {
    throw new Error('通關密語不對。')
  }
}
