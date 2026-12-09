// 包一層 PDF.js：建 viewer、載入 PDF、雙指和 Ctrl+滾輪縮放、全文搜尋。畫面（工具列、目錄）在 ThesisReader.tsx。
//
// 用 legacy 版：一般版用到 Promise.try、RegExp.escape 這類很新的語法，舊一點的 iPhone、Android 會直接打不開。
// 核心一定要比 viewer 元件先載入：pdf.mjs 執行時會設好 globalThis.pdfjsLib，pdf_viewer.mjs 一載入就從那裡拿東西。
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs'
import {
  EventBus,
  FindState,
  LinkTarget,
  PDFFindController,
  PDFLinkService,
  PDFViewer,
} from 'pdfjs-dist/legacy/web/pdf_viewer.mjs'
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl

export { FindState }

/** 縮放的上下限（PDF.js 自己允許 0.1～25 倍，太大手機會卡） */
export const MIN_SCALE = 0.25
export const MAX_SCALE = 5
/** 縮放時先用 CSS 放大，停下來這麼久才重畫，手指捏的時候不會一直重畫 */
const REDRAW_DELAY = 400

export type ReaderEvents = {
  /** 頁面都排好了，可以跳頁、設縮放 */
  onReady: (pagesCount: number) => void
  onPageChange: (page: number) => void
  /** value 是 'auto'、'page-width' 這類預設值，或是數字字串 */
  onScaleChange: (scale: number, value: string) => void
  onFind: (state: FindStatus) => void
  onProgress: (ratio: number) => void
  onFirstRender: () => void
  onError: (error: unknown) => void
}

export type FindStatus = {
  /** FindState：FOUND、NOT_FOUND、WRAPPED、PENDING */
  state: number | null
  current: number
  total: number
}

/** PDF 書籤（outline）攤平後的一項；dest 是書籤指的位置（[頁面參照, {name: 'XYZ'}, x, y, zoom]） */
export type OutlineItem = { title: string; dest: unknown[] | null }

export type Reader = {
  viewer: PDFViewer
  goToPage: (page: number) => void
  /** 捲到 page 頁裡書籤指的位置（章節標題那一行）；沒有 dest 就到那一頁的頂端 */
  goToSection: (page: number, dest: unknown[] | null) => void
  outline: () => Promise<OutlineItem[]>
  setScale: (value: string) => void
  zoom: (steps: number) => void
  find: (query: string, options?: { again?: boolean; previous?: boolean }) => void
  clearFind: () => void
  destroy: () => void
}

export function createReader(
  container: HTMLDivElement,
  viewerElement: HTMLDivElement,
  url: string,
  events: ReaderEvents,
  options: { blankPages: number[]; blankLabel: (page: number) => string },
): Reader {
  const abort = new AbortController()
  const { signal } = abort
  const eventBus = new EventBus()
  const linkService = new PDFLinkService({
    eventBus,
    // 論文裡的外部連結（參考文獻的 DOI 之類）開新分頁
    externalLinkTarget: LinkTarget.BLANK,
    externalLinkRel: 'noopener noreferrer',
  })
  const findController = new PDFFindController({ eventBus, linkService })
  const viewerOptions = {
    container,
    viewer: viewerElement,
    eventBus,
    linkService,
    findController,
    // 論文沒有表單，只要連結（目錄、引用、圖表編號都點得到）
    annotationMode: pdfjs.AnnotationMode.ENABLE,
    // 不要在圖片上疊一層 <img>（右鍵存圖用的），省記憶體
    imagesRightClickMinSize: -1,
    // 頁面的邊框和陰影自己畫（reader.css）；PDF.js 的邊框會在左右各留 20px，手機上很浪費
    removePageBorders: true,
    // 型別裡沒寫，但 PDFViewer 會用它拿掉捲動監聽和 ResizeObserver
    abortSignal: signal,
  }
  const viewer = new PDFViewer(viewerOptions)
  linkService.setViewer(viewer)

  let destroyed = false
  let firstRendered = false

  eventBus.on(
    'pagesinit',
    () => {
      viewer.currentScaleValue = 'auto'
      markBlankPages()
      events.onReady(viewer.pagesCount)
    },
    { signal },
  )
  eventBus.on('pagechanging', ({ pageNumber }: { pageNumber: number }) => events.onPageChange(pageNumber), { signal })
  eventBus.on(
    'scalechanging',
    ({ scale, presetValue }: { scale: number; presetValue?: string }) =>
      events.onScaleChange(scale, presetValue ?? String(scale)),
    { signal },
  )
  eventBus.on(
    'pagerendered',
    () => {
      if (firstRendered) return
      firstRendered = true
      events.onFirstRender()
    },
    { signal },
  )
  eventBus.on(
    'updatefindmatchescount',
    ({ matchesCount }: { matchesCount: { current: number; total: number } }) =>
      events.onFind({ state: null, ...matchesCount }),
    { signal },
  )
  eventBus.on(
    'updatefindcontrolstate',
    ({ state, matchesCount }: { state: number; matchesCount: { current: number; total: number } }) =>
      events.onFind({ state, ...matchesCount }),
    { signal },
  )

  /** 空白頁縮成一條（CSS 的 .is-blank），頁碼照算；頁面元素一直都在，縮放時 PDF.js 只改寬高 */
  function markBlankPages() {
    for (const page of options.blankPages) {
      const view = viewer.getPageView(page - 1)
      if (!view) continue
      view.div.classList.add('is-blank')
      view.div.dataset.blank = options.blankLabel(page)
    }
  }

  // 用 Range 分段下載：只抓畫面上那幾頁要用的部分，手機不用一次下載整本 10 MB
  const task = pdfjs.getDocument({
    url,
    disableAutoFetch: true,
    disableStream: true,
    rangeChunkSize: 256 * 1024,
    enableXfa: false,
  })
  task.onProgress = ({ loaded, total }: { loaded: number; total: number }) => {
    if (total > 0) events.onProgress(Math.min(1, loaded / total))
  }
  task.promise.then(
    (pdf) => {
      if (destroyed) return
      viewer.setDocument(pdf)
      linkService.setDocument(pdf, null)
    },
    (error: unknown) => {
      if (!destroyed) events.onError(error)
    },
  )

  // ---- 縮放：手機雙指捏、觸控板捏（瀏覽器送的是 Ctrl+滾輪）、滑鼠 Ctrl+滾輪 ----
  // PDF.js 的縮放比例只取到小數點後兩位，每次手指動一點點的倍率太小會被吃掉，先累積起來
  let pending = 1
  /** origin 是縮放中心（client 座標）；pan 是手指同時平移的距離，畫面跟著手指走 */
  function zoomBy(factor: number, origin: [number, number], pan?: [number, number]) {
    if ((pending > 1 && factor < 1) || (pending < 1 && factor > 1)) pending = 1
    const current = viewer.currentScale
    const total = factor * pending
    const next = Math.min(MAX_SCALE, Math.max(MIN_SCALE, Math.round(current * total * 100) / 100))
    if (next === current) {
      pending = total
      if (pan) viewer.panBy(pan[0], pan[1])
      return
    }
    pending = 1
    viewer.updateScale({ drawingDelay: REDRAW_DELAY, scaleFactor: next / current, origin, pan })
  }

  // 兩指的手勢交給 TouchManager（它會擋掉瀏覽器自己的縮放），一指捲動還是瀏覽器原生的
  new pdfjs.TouchManager({
    container,
    onPinching: (origin: [number, number], previousDistance: number, distance: number, dx: number, dy: number) =>
      zoomBy(distance / previousDistance, origin, [dx, dy]),
    onPinchEnd: () => {
      pending = 1
    },
    onPanning: (dx: number, dy: number) => viewer.panBy(dx, dy),
    signal,
  })

  container.addEventListener(
    'wheel',
    (event) => {
      if (!event.ctrlKey && !event.metaKey) return
      event.preventDefault()
      // 觸控板捏合時瀏覽器送的是 ctrl+滾輪，deltaY = -100·ln(縮放倍數)，照這個換算才會跟手指一致；
      // 滑鼠滾輪一格是 100 上下（換算起來一次 2.7 倍），每次最多 1.25 倍
      const delta = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? event.deltaY * 16 : event.deltaY
      const factor = Math.min(Math.max(Math.exp(-delta / 100), 1 / 1.25), 1.25)
      zoomBy(factor, [event.clientX, event.clientY])
    },
    { passive: false, signal },
  )

  function center(): [number, number] {
    const rect = container.getBoundingClientRect()
    return [rect.left + rect.width / 2, rect.top + rect.height / 2]
  }

  return {
    viewer,
    goToPage(page) {
      if (!viewer.pdfDocument) return
      viewer.currentPageNumber = Math.min(Math.max(1, page), viewer.pagesCount)
    },
    goToSection(page, dest) {
      if (!viewer.pdfDocument) return
      // 書籤第一格的頁面參照不拿來用：PDF.js 把它換成頁碼時，會把前面每一頁的頁面物件都讀一遍，
      // 分段下載就等於整份抓下來。頁碼目錄上本來就有，只取書籤裡的座標
      const pageNumber = Math.min(Math.max(1, page), viewer.pagesCount)
      viewer.scrollPageIntoView({ pageNumber, destArray: dest ?? undefined })
    },
    async outline() {
      const pdf = viewer.pdfDocument
      if (!pdf) return []
      type Node = { title: string; dest: string | unknown[] | null; items: Node[] }
      const flat: Node[] = []
      const walk = (nodes: Node[]) => {
        for (const node of nodes) {
          flat.push(node)
          walk(node.items)
        }
      }
      walk(((await pdf.getOutline()) ?? []) as Node[])
      // 具名的位置（hyperref 的 section.12 這種）查出座標；不換算頁碼，原因見 goToSection
      return Promise.all(
        flat.map(async ({ title, dest }) => {
          try {
            const explicit = typeof dest === 'string' ? await pdf.getDestination(dest) : dest
            return { title, dest: Array.isArray(explicit) ? explicit : null }
          } catch {
            return { title, dest: null }
          }
        }),
      )
    },
    setScale(value) {
      viewer.currentScaleValue = value
    },
    zoom(steps) {
      // 按鈕一次約 1.2 倍，以畫面中間為中心
      zoomBy(steps > 0 ? 1.2 : 1 / 1.2, center())
    },
    find(query, { again = false, previous = false } = {}) {
      eventBus.dispatch('find', {
        source: null,
        type: again ? 'again' : '',
        query,
        caseSensitive: false,
        entireWord: false,
        highlightAll: true,
        findPrevious: previous,
        matchDiacritics: false,
      })
    },
    clearFind() {
      eventBus.dispatch('findbarclose', { source: null })
    },
    destroy() {
      destroyed = true
      abort.abort()
      viewer.setDocument(null)
      linkService.setDocument(null, null)
      void task.destroy()
    },
  }
}
