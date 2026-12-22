import type { ReactNode } from 'react'

/** 首頁的一段：左邊直排的標題，右邊是內容（手機上標題在上面、橫排） */
export default function Section({
  id,
  title,
  note,
  children,
}: {
  id: string
  title: string
  note?: ReactNode
  children: ReactNode
}) {
  return (
    <section id={id} className="home-section" aria-labelledby={`${id}-title`}>
      <div className="home-wrap home-section-grid">
        <h2 id={`${id}-title`} className="home-title">
          {title}
        </h2>
        <div className="home-content">
          {note && <p className="home-note">{note}</p>}
          {children}
        </div>
      </div>
    </section>
  )
}
