import { useEffect } from 'react'
import { SITE_NAME } from './homeContent'

/**
 * 首頁和關於頁有自己的分頁標題（跟打包時寫進它們 HTML 的一樣），離開時換回站名：
 * 其他頁面沒有自己的標題，用的是站名，後端回給它們的 HTML 也是站名
 */
export function usePageTitle(title: string) {
  useEffect(() => {
    document.title = title
    return () => {
      document.title = SITE_NAME
    }
  }, [title])
}
