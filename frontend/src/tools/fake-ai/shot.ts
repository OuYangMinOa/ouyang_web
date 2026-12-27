// 把假畫面存成圖片：複製一份、整段對話攤開，連同樣式和字型包進 SVG，再畫到畫布上。
// 用的是同一份 stage.css，所以跟畫面上一樣；全部在瀏覽器裡做，不會上傳
import { newCanvas } from '../kit/canvas'
import css from './stage.css?inline'

/** 手機瀏覽器的畫布最多大約一千六百萬個像素，再大會變空白 */
const MOBILE_LIMIT = 16_000_000
const LIMIT = 80_000_000
/** 單邊超過 32767，Firefox 和 Safari 就畫不出來 */
const LONGEST = 32_000

/** 現在這一刻的樣子。要馬上複製，之後畫面再變也沒關係 */
export function pose(live: HTMLElement) {
  const screen = live.cloneNode(true) as HTMLElement
  screen.classList.add('shot')
  for (const el of screen.querySelectorAll('[data-skip]')) el.remove()
  // 輸入框的提示文字複製不過去，換成一般的文字
  for (const area of screen.querySelectorAll('textarea')) {
    const empty = document.createElement('div')
    empty.className = 'ask empty'
    empty.textContent = area.placeholder
    area.replaceWith(empty)
  }
  // 顏色是寫在網站的 index.css，SVG 裡面讀不到，把用到的抄進來
  const frame = document.createElement('div')
  const colours = getComputedStyle(live)
  for (const name of new Set(css.match(/--bot-[\w-]+/g))) frame.style.setProperty(name, colours.getPropertyValue(name))
  return { frame, screen, width: live.clientWidth, height: live.clientHeight }
}

export async function develop({ frame, screen, width, height }: ReturnType<typeof pose>): Promise<HTMLCanvasElement> {
  frame.style.width = `${width}px`
  screen.style.minHeight = `${height}px`
  const style = document.createElement('style')
  const faces = await fontFaces(screen.textContent ?? '')
  style.textContent = faces + css
  frame.append(style, screen)

  // 量攤開之後多高：放在看不到的地方排一次，一樣隔在 shadow DOM 裡
  const away = document.createElement('div')
  away.style.cssText = 'position:fixed;top:0;left:-20000px;visibility:hidden'
  away.attachShadow({ mode: 'open' }).append(frame)
  document.body.append(away)
  const full = Math.ceil(frame.getBoundingClientRect().height)
  frame.remove()
  away.remove()
  frame.style.height = `${full}px`
  // 高度有小數時會差不到一點，撐滿才不會在最下面留一條透明的線
  screen.style.height = '100%'

  const phone = screen.dataset.form === 'phone'
  const limit = matchMedia('(pointer: coarse)').matches ? MOBILE_LIMIT : LIMIT
  const scale = Math.min(phone ? 3 : 2, Math.sqrt(limit / (width * full)), LONGEST / full)
  const w = Math.floor(width * scale)
  const h = Math.floor(full * scale)
  // 放大用 CSS 的 zoom，讓瀏覽器用大的尺寸重排一次。Safari 不會跟著 viewBox 縮放 foreignObject 裡的東西，
  // 用 drawImage 放大的話影子又會跑到旁邊
  frame.style.setProperty('zoom', String(scale))
  scrub(screen)
  const xhtml = new XMLSerializer().serializeToString(frame)
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><foreignObject width="${w}" height="${h}">${xhtml}</foreignObject></svg>`

  const img = new Image()
  await new Promise<void>((done, fail) => {
    img.onload = () => done()
    img.onerror = () => fail(new Error('這個瀏覽器沒辦法把畫面存成圖片，請改用螢幕截圖'))
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
  })
  const { canvas, ctx } = newCanvas(w, h)
  ctx.drawImage(img, 0, 0)
  // Safari 第一次畫的時候，包在裡面的字型和圖片可能還沒好，等一下再畫一次
  if (/^((?!chrome|android).)*safari/i.test(navigator.userAgent)) {
    await new Promise((done) => setTimeout(done, 350))
    ctx.drawImage(img, 0, 0)
  }
  return canvas
}

/** SVG 是 XML，字裡有看不見的控制字元、或 emoji 只剩一半，就整張打不開（從別的地方貼上來的文字偶爾會有） */
function allowed(char: string): boolean {
  const n = char.codePointAt(0) ?? 0
  if (n < 32) return n === 9 || n === 10 || n === 13
  return n < 0xd800 || (n > 0xdfff && n !== 0xfffe && n !== 0xffff)
}

function scrub(node: globalThis.Node) {
  for (const child of node.childNodes) {
    if (child.nodeType === 3) child.nodeValue = Array.from(child.nodeValue ?? '').filter(allowed).join('')
    else scrub(child)
  }
}

/* ---- 字型 ---- */

const FAMILIES = ['Google Sans', 'Source Serif 4', 'Instrument Sans', 'Inter', 'Noto Sans TC', 'JetBrains Mono']
const texts = new Map<string, Promise<string>>()
const files = new Map<string, Promise<string>>()

/** 存著，同一份只抓一次；抓不到下次再試 */
function once(cache: Map<string, Promise<string>>, url: string, read: (r: Response) => Promise<string>) {
  let job = cache.get(url)
  if (!job) {
    job = fetch(url).then((r) => (r.ok ? read(r) : Promise.reject(new Error(String(r.status)))))
    job.catch(() => cache.delete(url))
    cache.set(url, job)
  }
  return job
}

const asDataUrl = async (r: Response) => {
  const blob = await r.blob()
  return new Promise<string>((done, fail) => {
    const reader = new FileReader()
    reader.onload = () => done(reader.result as string)
    reader.onerror = () => fail(reader.error)
    reader.readAsDataURL(blob)
  })
}

const pick = (block: string, name: string) => new RegExp(`${name}\\s*:\\s*([^;}]+)`).exec(block)?.[1].trim() ?? ''
const ranges = (text: string) =>
  text
    .split(',')
    .map((r) => r.replace(/u\+/i, '').trim().split('-'))
    .map(([a, z = a]) => [parseInt(a, 16), parseInt(z, 16)])
const keyOf = (family: string, weight: string, range: string) => `${family.replace(/["']/g, '')}|${weight}|${ranges(range).join(';')}`

/**
 * SVG 裡面不能連到外面抓字型，要整個包進去。思源黑體切成一百多個檔案，只拿畫面上已經載入、而且真的有用到字的那幾個；
 * 抓不到就算了，會用系統的字
 */
async function fontFaces(text: string): Promise<string> {
  const used = [...new Set(Array.from(text, (c) => c.codePointAt(0) ?? 0))]
  const ready = new Set([...document.fonts].filter((f) => f.status === 'loaded').map((f) => keyOf(f.family, f.weight, f.unicodeRange)))
  const links = [...document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"][href^="https://fonts.googleapis.com/"]')]
  const sheets = await Promise.all(links.map((l) => once(texts, l.href, (r) => r.text()).catch(() => '')))
  const blocks = sheets.flatMap((s) => s.match(/@font-face\s*{[^}]*}/g) ?? []).filter((block) => {
    const family = pick(block, 'font-family').replace(/["']/g, '')
    const range = pick(block, 'unicode-range') || 'U+0-10FFFF'
    if (!FAMILIES.includes(family) || !ready.has(keyOf(family, pick(block, 'font-weight'), range))) return false
    return ranges(range).some(([a, z]) => used.some((c) => c >= a && c <= z))
  })
  const packed = await Promise.all(
    [...new Set(blocks)].map(async (block) => {
      const url = /url\(([^)]+)\)/.exec(block)?.[1].replace(/["']/g, '')
      if (!url) return ''
      const data = await once(files, url, asDataUrl).catch(() => '')
      return data && block.replace(/url\([^)]+\)/, `url(${data})`)
    }),
  )
  return packed.join('\n')
}
