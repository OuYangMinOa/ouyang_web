/** 拼圖的 HTTP 介面（後端見 `backend/src/jigsaw.rs`）；拼的時候走 WebSocket，見 `link.ts` */

import { api, ApiError } from '../../api'
import type { Grid, Shape } from './cut'
import type { Summary } from './types'

const BASE = '/games/jigsaw'

/** 這些拼圖現在的進度；登入的人還會多拿到自己上傳過的。刪掉的不會出現 */
export const listPuzzles = (ids: string[]) => api<Summary[]>(`${BASE}?${new URLSearchParams({ ids: ids.join(',') })}`)

export const imageUrl = (id: string) => `/api${BASE}/${encodeURIComponent(id)}/image`

/** `key` 是上傳時拿到的鑰匙；用帳號上傳的、管理員可以不用 */
export const removePuzzle = (id: string, key?: string) =>
  api<void>(`${BASE}/${encodeURIComponent(id)}`, { method: 'DELETE', headers: key ? { 'x-jigsaw-key': key } : {} })

/** 上傳要看得到進度，fetch 做不到，用 XMLHttpRequest */
export function createPuzzle(picture: Blob, title: string, { cols, rows }: Grid, shape: Shape, onProgress: (done: number) => void) {
  return new Promise<{ id: string; key: string }>((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('POST', `/api${BASE}?${new URLSearchParams({ title, cols: String(cols), rows: String(rows), shape })}`)
    xhr.setRequestHeader('Content-Type', picture.type)
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total)
    xhr.onload = () => {
      const body = parse(xhr.responseText)
      if (xhr.status === 201) resolve(body as { id: string; key: string })
      else reject(new ApiError((body as { error?: string }).error ?? '上傳失敗，請稍後再試', xhr.status))
    }
    xhr.onerror = () => reject(new Error('連不上伺服器，檢查一下網路再試一次'))
    xhr.send(picture)
  })
}

function parse(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return {}
  }
}
