/** 這個瀏覽器記得的事：我是誰、最近拼過哪幾張、哪幾張是我上傳的（刪除、重新打散要用的鑰匙） */

import { load, save } from '../shared/storage'

export type Recent = {
  id: string
  title: string
  pieces: number
  thumb: string | null
  at: number
  /** 聊天看到哪裡了（Unix 秒），下次回來才知道哪幾句是新的 */
  heard?: number
}

const RECENT = 'jigsaw:recent'
const KEYS = 'jigsaw:keys'
const ME = 'jigsaw:me'
/** 最多記幾張；縮圖存在裡面，太多會佔滿 */
const MAX_RECENT = 24

const random = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('')

/** 這個分頁的代號：重連時換掉自己的舊連線，另外開的分頁不受影響 */
export const TAB = random()

/** 訪客的代號，同一個瀏覽器一直是同一個，隔天回來接上的片數還算在自己名下（登入的人伺服器用帳號認） */
export function guestId(): string {
  const known = load<string>(ME, '')
  if (known) return known
  const id = random()
  save(ME, id)
  return id
}

const ANIMALS = ['水獺', '石虎', '藍鵲', '黑熊', '刺蝟', '海豚', '狐狸', '企鵝', '梅花鹿', '貓頭鷹', '穿山甲', '小浣熊']

/** 還沒取名字的訪客先叫這個 */
export const guestName = () => ANIMALS[parseInt(guestId().slice(0, 6), 16) % ANIMALS.length] ?? ANIMALS[0]

export const recents = () => load<Recent[]>(RECENT, [])

export function remember(item: Omit<Recent, 'at' | 'heard'>) {
  const heard = heardUntil(item.id)
  save(RECENT, [{ ...item, heard, at: Date.now() }, ...recents().filter((r) => r.id !== item.id)].slice(0, MAX_RECENT))
}

export const heardUntil = (id: string) => recents().find((r) => r.id === id)?.heard ?? 0

export function hear(id: string, at: number) {
  if (at > heardUntil(id)) save(RECENT, recents().map((r) => (r.id === id ? { ...r, heard: at } : r)))
}

export function forget(id: string) {
  save(RECENT, recents().filter((r) => r.id !== id))
}

export const keyOf = (id: string): string | undefined => load<Record<string, string>>(KEYS, {})[id]

export function keep(id: string, key: string) {
  save(KEYS, { ...load<Record<string, string>>(KEYS, {}), [id]: key })
}

/** 列表上的小圖 */
export function thumbnail(picture: ImageBitmap): string | null {
  const scale = 280 / Math.max(picture.width, picture.height)
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(picture.width * scale))
  canvas.height = Math.max(1, Math.round(picture.height * scale))
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(picture, 0, 0, canvas.width, canvas.height)
  return canvas.toDataURL('image/jpeg', 0.72)
}
