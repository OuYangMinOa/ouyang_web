// 大廳最後選的分類和搜尋字：從工具回大廳時接著用。
// 只記在這個分頁：重新整理還在，另外開一個分頁就是從全部開始

const KEY = 'tools:hub'
let last = ''

/** search 是網址 ? 後面那一段，含問號；沒有篩選就是空字串 */
export function rememberHub(search: string) {
  last = search
  try {
    sessionStorage.setItem(KEY, search)
  } catch {
    // 存不了就只在重新整理之前有效
  }
}

/** 回大廳的網址 */
export function hubPath(): string {
  try {
    return `/tools${sessionStorage.getItem(KEY) ?? last}`
  } catch {
    return `/tools${last}`
  }
}

/** 從大廳打開工具時，換頁附帶的狀態：上一筆瀏覽紀錄就是大廳，「←」可以直接退回去，連捲到哪裡都還在 */
export const FROM_HUB = { fromHub: true }
export const isFromHub = (state: unknown) => typeof state === 'object' && state !== null && 'fromHub' in state
