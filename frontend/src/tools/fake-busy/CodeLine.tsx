import type { ReactNode } from 'react'
import { cells } from './cells'
import { tokenize } from './code'

/** 上好色的程式碼；mark 是要特別標出來的範圍（改到的字） */
export function CodeLine({ text, mark }: { text: string; mark?: [number, number] | null }) {
  const out: ReactNode[] = []
  let at = 0
  for (const token of tokenize(text)) {
    // 標記的邊界可能在一個詞的中間，切開來各自包
    const edges = [at, ...(mark ?? []), at + token.text.length].map((n) => Math.min(at + token.text.length, Math.max(at, n))).sort((a, b) => a - b)
    for (let i = 1; i < edges.length; i++) {
      if (edges[i] === edges[i - 1]) continue
      const marked = mark && edges[i - 1] >= mark[0] && edges[i] <= mark[1]
      out.push(
        <span key={edges[i - 1]} className={`${token.kind}${marked ? ' mark' : ''}` || undefined}>
          {cells(text.slice(edges[i - 1], edges[i]))}
        </span>,
      )
    }
    at += token.text.length
  }
  return out
}
