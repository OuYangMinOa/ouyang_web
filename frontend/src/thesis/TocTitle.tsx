import { Fragment } from 'react'

const SUB = /_\{([^}]*)\}/g

/** 目錄標題：`_{…}` 畫成下標（例如 |g_{aγγ}|） */
export default function TocTitle({ title }: { title: string }) {
  const parts = title.split(SUB)
  // split 帶括號時，奇數位置是下標的內容
  return (
    <>
      {parts.map((part, i) => (i % 2 ? <sub key={i}>{part}</sub> : <Fragment key={i}>{part}</Fragment>))}
    </>
  )
}
