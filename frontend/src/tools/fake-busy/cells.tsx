import type { ReactNode } from 'react'

/** 終端機的一個中文字佔兩格，比字本身寬一點；包起來才能用字距補滿，左右的英文才對得齊 */
export function cells(text: string): ReactNode {
  if (!/[\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef]/.test(text)) return text
  return text.split(/([\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef]+)/).map((part, i) =>
    i % 2 ? (
      <span key={i} className="wide">
        {part}
      </span>
    ) : (
      part
    ),
  )
}
