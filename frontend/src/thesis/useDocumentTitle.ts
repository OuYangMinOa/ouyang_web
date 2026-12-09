import { useEffect } from 'react'

/** 在這一頁時分頁標題換成「<title>｜歐陽天地」，離開時換回來（書籤和搜尋結果看得出是論文） */
export function useDocumentTitle(title: string) {
  useEffect(() => {
    const original = document.title
    document.title = `${title}｜${original}`
    return () => {
      document.title = original
    }
  }, [title])
}
