import { useEffect, useRef, useState } from 'react'
import { useAppearance } from '../../../theme'
import { fitCanvas } from '../../kit/canvas'
import { freshRng } from '../../kit/random'
import { createCopy, type CopyJob } from './copyJob'
import CopyDialog from './CopyDialog'
import FileInUse from './FileInUse'
import {
  BellIcon,
  ChevronIcon,
  CommandIcon,
  CloseIcon,
  ExplorerIcon,
  FileIcon,
  FolderIcon,
  GlobeIcon,
  MailIcon,
  PlaceIcon,
  SearchIcon,
  StartIcon,
  TaskViewIcon,
  TrashIcon,
  TrayIcons,
  type Command,
} from './icons'
import { paintWallpaper } from './wallpaper'
import { WindowFrame } from './WindowFrame'
import './windows.css'

/** 同名檔案的問題沒人回答時，過這麼多秒自己選，不然進度就停在那裡 */
const ANSWER_AFTER = 20

const DESKTOP: { name: string; ext: string }[] = [
  { name: '資源回收筒', ext: 'bin' },
  { name: '新增資料夾 (27)', ext: 'folder' },
  { name: '最終版_真的最終.docx', ext: 'docx' },
  { name: '報價單_v18.xlsx', ext: 'xlsx' },
  { name: '不要刪.zip', ext: 'zip' },
  { name: '給老闆看的.pptx', ext: 'pptx' },
  { name: '履歷_2026.docx', ext: 'docx' },
]

type WindowId = 'copy' | 'files' | 'inuse'

export default function WindowsDesktop() {
  const { job, idle, paused, setPaused, answer, cancel } = useCopy()
  const [folded, setFolded] = useState(false)
  /** 最後點的在最上面 */
  const [order, setOrder] = useState<WindowId[]>(['files', 'copy'])
  const [hidden, setHidden] = useState<WindowId[]>([])
  const [maximized, setMaximized] = useState(false)
  const [inUse, setInUse] = useState<string | null>(null)
  const top = order.findLast((id) => !hidden.includes(id) && (id !== 'copy' || !idle) && (id !== 'inuse' || inUse))

  const raise = (id: WindowId) => {
    setOrder((o) => (o.at(-1) === id ? o : [...o.filter((x) => x !== id), id]))
    setHidden((h) => (h.includes(id) ? h.filter((x) => x !== id) : h))
  }
  const windowProps = (id: WindowId) => ({
    active: top === id,
    hidden: hidden.includes(id),
    onActivate: () => raise(id),
    onMinimize: () => setHidden((h) => [...h, id]),
  })

  return (
    <div className="busy-sham win-desktop" onContextMenu={(e) => e.preventDefault()}>
      <Wallpaper />
      <DesktopIcons
        onOpen={(name) => {
          setInUse(name)
          raise('inuse')
        }}
      />
      {order.map((id) =>
        id === 'files' ? (
          <Explorer key={id} job={job} maximized={maximized} onMaximize={() => setMaximized((m) => !m)} {...windowProps(id)} />
        ) : id === 'copy' ? (
          !idle && (
            <CopyDialog
              key={id}
              job={job}
              paused={paused}
              folded={folded}
              onPause={() => setPaused((p) => !p)}
              onFold={() => setFolded((f) => !f)}
              onCancel={cancel}
              onAnswer={answer}
              {...windowProps(id)}
            />
          )
        ) : (
          inUse && <FileInUse key={id} name={inUse} onClose={() => setInUse(null)} {...windowProps(id)} />
        ),
      )}
      <Taskbar done={idle ? null : job.done} paused={paused} open={top !== undefined} onExplorer={() => (hidden.length > 0 ? [...hidden].reverse().forEach(raise) : setHidden(['files', 'copy', 'inuse']))} />
    </div>
  )
}

/** 一份接一份，永遠複製不完。畫面用的是每一拍的快照 */
function useCopy() {
  const [rng] = useState(freshRng)
  const [copy, setCopy] = useState(() => createCopy(rng, 0))
  const [job, setJob] = useState<CopyJob>(() => ({ ...copy.job }))
  /** 上一份結束、下一份還沒開始 */
  const [idle, setIdle] = useState(false)
  const [paused, setPaused] = useState(false)

  useEffect(() => {
    let last = performance.now()
    let next: ReturnType<typeof setTimeout> | undefined
    const timer = setInterval(() => {
      const now = performance.now()
      // 切到別的分頁時計時器會變慢，回來一次最多補兩秒
      const dt = Math.min(2, (now - last) / 1000)
      last = now
      if (next || (paused && copy.job.phase !== 'stop')) return
      copy.advance(dt)
      if (copy.job.phase === 'clash' && copy.job.clock > ANSWER_AFTER) copy.answer()
      setJob({ ...copy.job })
      if (copy.job.phase !== 'end') return
      // 這份結束了：視窗關掉，過一下又有新的
      setIdle(true)
      next = setTimeout(() => {
        const fresh = createCopy(rng, rng.int(1000))
        setCopy(fresh)
        setJob({ ...fresh.job })
        setPaused(false)
        setIdle(false)
      }, 2200)
    }, 120)
    return () => {
      clearInterval(timer)
      clearTimeout(next)
    }
  }, [copy, paused, rng])

  return { job, idle, paused, setPaused, answer: copy.answer, cancel: copy.cancel }
}

function Wallpaper() {
  const ref = useRef<HTMLCanvasElement>(null)
  const { dark } = useAppearance()
  useEffect(() => {
    const canvas = ref.current
    if (!canvas) return
    const paint = () => {
      const { clientWidth: w, clientHeight: h } = canvas
      if (w > 0 && h > 0) paintWallpaper(fitCanvas(canvas, w, h, 1.5), w, h)
    }
    let timer: ReturnType<typeof setTimeout> | undefined
    paint()
    // 進全螢幕時大小會連續變好幾次，停下來再重畫；中間先把舊的拉大
    const watch = new ResizeObserver(() => {
      clearTimeout(timer)
      timer = setTimeout(paint, 160)
    })
    watch.observe(canvas)
    return () => {
      watch.disconnect()
      clearTimeout(timer)
    }
  }, [dark])
  return <canvas ref={ref} className="win-wallpaper" aria-hidden="true" />
}

function DesktopIcons({ onOpen }: { onOpen: (name: string) => void }) {
  const [picked, setPicked] = useState<string | null>(null)
  return (
    <ul className="win-icons">
      {DESKTOP.map(({ name, ext }) => (
        <li key={name}>
          <button type="button" aria-pressed={picked === name} onClick={() => setPicked(name)} onDoubleClick={() => onOpen(name)}>
            {ext === 'bin' ? <TrashIcon size={44} /> : ext === 'folder' ? <FolderIcon size={44} /> : <FileIcon ext={ext} size={44} />}
            <span>{name}</span>
          </button>
        </li>
      ))}
    </ul>
  )
}

const PLACES = [
  ['常用', '圖庫'],
  ['桌面', '下載', '文件', '圖片', '不要刪', '備份的備份'],
  ['本機', '隨身碟 (E:)', '網路'],
]
const TOOLBAR: Command[] = ['cut', 'copy', 'paste', 'rename', 'share', 'bin']

const twoDigits = (n: number) => String(n).padStart(2, '0')
const clockText = (d: Date) => `${d.getHours() < 12 ? '上午' : '下午'} ${twoDigits(d.getHours() % 12 || 12)}:${twoDigits(d.getMinutes())}`
const dateText = (d: Date) => `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`

type ExplorerProps = { job: CopyJob; active: boolean; hidden: boolean; maximized: boolean; onActivate: () => void; onMinimize: () => void; onMaximize: () => void }

/** 檔案總管：開著目的地的資料夾，複製好的檔案會一個一個冒出來 */
function Explorer({ job, ...frame }: ExplorerProps) {
  const place = job.to
  return (
    <WindowFrame
      {...frame}
      className="win-files"
      title={place}
      icon={null}
      onClose={frame.onMinimize}
      bar={
        <>
          <span className="win-tab">
            <PlaceIcon name={place} />
            <span>{place}</span>
            <CloseIcon />
          </span>
          <span className="win-tab-add" aria-hidden="true">
            +
          </span>
        </>
      }
    >
      <div className="win-files-nav" aria-hidden="true">
        <CommandIcon name="back" />
        <span className="off">
          <CommandIcon name="forward" />
        </span>
        <CommandIcon name="up" />
        <CommandIcon name="refresh" />
        <span className="win-files-path">
          <PlaceIcon name={place} />
          <i>›</i>本機<i>›</i>
          <b>{place}</b>
        </span>
        <span className="win-files-find">
          搜尋 {place}
          <SearchIcon size={14} />
        </span>
      </div>
      <div className="win-files-tools" aria-hidden="true">
        <span className="wide">
          <CommandIcon name="add" />
          新增
          <ChevronIcon />
        </span>
        {TOOLBAR.map((name) => (
          <CommandIcon key={name} name={name} />
        ))}
        <span className="wide">
          <CommandIcon name="sort" />
          排序
          <ChevronIcon />
        </span>
        <span className="wide">
          <CommandIcon name="view" />
          檢視
          <ChevronIcon />
        </span>
        <CommandIcon name="more" />
      </div>
      <div className="win-files-body">
        <ul className="win-files-places" aria-hidden="true">
          {PLACES.map((group) => (
            <li key={group[0]}>
              <ul>
                {group.map((name) => (
                  <li key={name} data-here={name === place || undefined}>
                    <PlaceIcon name={name} />
                    {name}
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
        <div className="win-files-list" role="table" aria-label={`${place}裡的檔案`}>
          <div role="row" className="head">
            <span role="columnheader">名稱</span>
            <span role="columnheader">修改日期</span>
            <span role="columnheader">類型</span>
            <span role="columnheader">大小</span>
          </div>
          {job.recent.map((f) => (
            <div role="row" key={f.id}>
              <span role="cell">
                <FileIcon ext={f.ext} />
                {f.name}
              </span>
              <span role="cell">
                {dateText(f.date)} {clockText(f.date)}
              </span>
              <span role="cell">{f.type}</span>
              <span role="cell">{Math.ceil(f.size / 1024).toLocaleString('en-US')} KB</span>
            </div>
          ))}
        </div>
      </div>
      <p className="win-files-status">{(Math.floor(job.files * job.done) + 24).toLocaleString('en-US')} 個項目</p>
    </WindowFrame>
  )
}

/** done：複製到哪了，沒有在複製是 null */
function Taskbar({ done, paused, open, onExplorer }: { done: number | null; paused: boolean; open: boolean; onExplorer: () => void }) {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000)
    return () => clearInterval(timer)
  }, [])
  return (
    <footer className="win-taskbar">
      <div className="win-taskbar-apps">
        <span aria-hidden="true">
          <StartIcon />
        </span>
        <span className="win-taskbar-find" aria-hidden="true">
          <SearchIcon />
          搜尋
        </span>
        <span className="extra" aria-hidden="true">
          <TaskViewIcon />
        </span>
        <button type="button" onClick={onExplorer} aria-label="檔案總管" data-open={open || undefined}>
          <ExplorerIcon />
          {/* 複製的進度也會出現在工作列的圖示底下 */}
          <span className="win-taskbar-run" data-paused={paused || undefined} data-busy={done === null ? undefined : ''}>
            <span style={{ width: `${(done ?? 0) * 100}%` }} />
          </span>
        </button>
        <span aria-hidden="true">
          <GlobeIcon />
        </span>
        <span className="extra" aria-hidden="true">
          <MailIcon />
        </span>
      </div>
      <div className="win-taskbar-tray" aria-hidden="true">
        <span className="extra">
          <ChevronIcon up />
        </span>
        <span className="extra">
          <TrayIcons />
        </span>
        <time>
          {clockText(now)}
          <br />
          {dateText(now)}
        </time>
        <span className="extra">
          <BellIcon />
        </span>
      </div>
    </footer>
  )
}
