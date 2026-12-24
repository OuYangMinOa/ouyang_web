/**
 * 主畫面放進一個畫面：狀態列、對手、桌面、自己的手牌和按鈕不用捲動就全部看得到。
 *
 * 掛在主畫面的外框上（`ref={fitBox}`，或 `<GameLayout fit>`），外框裡除了 `.fit-grow`（桌面、牌桌、盤面這種可以縮的那一塊）
 * 以外佔的高度會寫進外框的 `--fit-rest`，games.css 的 `.fit-grow` 再用「標題列底下剩的高度 − --fit-rest」算自己能多高。
 * `.fit-grow` 通常是外框的直接子元素；包在裡面幾層也可以（俄羅斯方塊的盤面左右有 HOLD、NEXT），
 * 只要它那一排沒有比它還高的東西。方形棋盤的 `.board-box` 也算（寬度用 games.css 的 --board-vh 算）。
 * 只量 `.fit-grow` 以外的子元素，桌面跟著變高變矮時不會來回跳。
 * 外框裡標了 `.fit-below` 的直接子元素和它後面的東西可以在畫面外（往下捲才看到，像大逃殺窄的時候其他玩家的小盤面、
 * KO 訊息），只量到它上面為止。
 */
export function fitBox(box: HTMLElement | null) {
  if (!box) return
  box.dataset.fit = ''
  const update = () => {
    const grow = box.querySelector<HTMLElement>('.fit-grow, .board-box')
    const below = box.querySelector<HTMLElement>(':scope > .fit-below')
    // 有 .fit-below 就量到它上面（再扣掉它前面的間距）
    const height = below
      ? below.getBoundingClientRect().top - box.getBoundingClientRect().top - (parseFloat(getComputedStyle(box).rowGap) || 0)
      : box.offsetHeight
    const rest = `${Math.max(0, Math.round(height - (grow?.offsetHeight ?? 0)))}px`
    if (box.style.getPropertyValue('--fit-rest') !== rest) box.style.setProperty('--fit-rest', rest)
  }
  const sizes = new ResizeObserver(update)
  // 子元素換了（抓 UNO 的提示、結算…出現或消失）就重新盯一次
  const watch = () => {
    sizes.disconnect()
    for (const child of box.children) {
      if (!child.matches('.fit-grow, .board-box')) sizes.observe(child, { box: 'border-box' })
    }
    update()
  }
  const children = new MutationObserver(watch)
  children.observe(box, { childList: true })
  watch()
  return () => {
    sizes.disconnect()
    children.disconnect()
  }
}

/**
 * 開局時把主畫面捲進來：平常回到最上面就看得到全部；小手機、橫放時放不下，往下捲到主畫面的底
 * （最多捲到主畫面的頂貼著網站標題列）。回傳取消的函式，可以直接當 effect 的清理。
 */
export function showBoard() {
  window.scrollTo({ top: 0 })
  const show = () => {
    const box = document.querySelector<HTMLElement>('[data-fit]')
    if (!box) return
    const { top, bottom } = box.getBoundingClientRect()
    const over = bottom + 8 - window.innerHeight
    // 很矮的視窗（手機橫放）標題列會跟著捲走，不用留位置
    const site = document.querySelector('.site-top')
    const header = site && getComputedStyle(site).position === 'sticky' ? site.clientHeight : 0
    if (over > 0) window.scrollTo({ top: Math.min(over, top - header - 4) })
  }
  // 開局時房間列多了按鈕會換行：標題列的高度（--game-head-h）下一格才量好，主畫面跟著變矮，再下一格才能算
  let frame = requestAnimationFrame(() => {
    frame = requestAnimationFrame(show)
  })
  return () => cancelAnimationFrame(frame)
}
