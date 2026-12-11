import { createContext } from 'react'

/**
 * 遊戲頁標題列（GamePage）裡留給房間列的位置：派對、大逃殺的房間代碼和邀請、離開按鈕放進標題列，
 * 不另外佔一行，盤面能用的高度（--game-vh）就多一行。全螢幕的遊戲沒有標題列，是 null。
 */
export const HeadSlotContext = createContext<HTMLElement | null>(null)
