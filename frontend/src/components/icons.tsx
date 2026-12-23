import type { ReactNode } from 'react'

// 頁首按鈕的線條圖示：顏色跟著文字，深淺和風格都通用；旁邊都有文字或 title，圖示本身不給螢幕閱讀器讀

function Icon({ children }: { children: ReactNode }) {
  return (
    <svg
      className="icon"
      viewBox="0 0 24 24"
      width="18"
      height="18"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  )
}

/** 應用程式：四個方塊 */
export const AppsIcon = () => (
  <Icon>
    <rect x="4" y="4" width="6.5" height="6.5" rx="1.6" />
    <rect x="13.5" y="4" width="6.5" height="6.5" rx="1.6" />
    <rect x="4" y="13.5" width="6.5" height="6.5" rx="1.6" />
    <circle cx="16.75" cy="16.75" r="3.25" />
  </Icon>
)

/** 回報與許願：對話框 */
export const SpeechIcon = () => (
  <Icon>
    <path d="M20 11.5a7.5 7.5 0 0 1-7.5 7.5c-1.3 0-2.5-.3-3.6-.9L4 19.5l1.4-4.6A7.5 7.5 0 1 1 20 11.5Z" />
    <path d="M9.5 10h6M9.5 13.2h3.6" />
  </Icon>
)

/** 外觀：半邊實心的圓，亮與暗 */
export const AppearanceIcon = () => (
  <Icon>
    <circle cx="12" cy="12" r="8" />
    <path d="M12 4a8 8 0 0 1 0 16Z" fill="currentColor" stroke="none" />
  </Icon>
)
