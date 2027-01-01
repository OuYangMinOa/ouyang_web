import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { errorMessage } from '../../api'
import { usePageTitle } from '../../pages/usePageTitle'
import { useAppearance } from '../../theme'
import { useFileDrop, useFilePicker, usePasteImages } from '../../tools/image-kit/hooks'
import { createPuzzle, imageUrl, listPuzzles } from './api'
import { Cut, emblem, gridsFor, nearestGrid, SHAPES, type Grid, type Shape } from './cut'
import { Glyph, PIECE_SHAPE, PieceMeter } from './Glyph'
import { keep } from './memory'
import { openPicture, pack, type Picture } from './picture'
import { drawPreview } from './preview'
import { RecentPuzzles } from './RecentPuzzles'
import '../games.css'

const MAX_TITLE = 40
/** 名字說的是一個人大概要多久 */
const SIZES = [
  { name: '暖身', count: 48 },
  { name: '午休', count: 108 },
  { name: '整晚', count: 300 },
  { name: '週末', count: 750 },
  { name: '硬派', count: 1500 },
]

type Step = { doing: 'reading' } | { doing: 'packing' } | { doing: 'sending'; done: number } | null

/** 建立頁：放上一張圖、選片數和形狀，切好就有網址 */
export function Create() {
  usePageTitle('多人拼圖')
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const from = params.get('from')

  const [picture, setPicture] = useState<Picture | null>(null)
  const [grids, setGrids] = useState<Grid[]>([])
  const [index, setIndex] = useState(0)
  /** 想要幾片：換一張圖時照樣挑最接近的 */
  const wanted = useRef(108)
  const [shape, setShape] = useState<Shape>('classic')
  const [title, setTitle] = useState('')
  const [step, setStep] = useState<Step>(null)
  const [error, setError] = useState('')
  const busy = step !== null

  const open = useCallback(async (file: File) => {
    setError('')
    setStep({ doing: 'reading' })
    try {
      const next = await openPicture(file)
      const all = gridsFor(next.width, next.height)
      setPicture(next)
      setGrids(all)
      setIndex(nearestGrid(all, wanted.current))
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setStep(null)
    }
  }, [])

  const take = (files: File[]) => {
    if (!busy) void open(files[0])
  }
  const { input, open: pick } = useFilePicker(take)
  const { dragging, handlers } = useFileDrop(take, () => setError('只收圖片檔'))
  usePasteImages(take)

  // 「同一張圖換個切法」：把那張拼圖的圖拿回來
  useEffect(() => {
    if (!from) return
    let alive = true
    void (async () => {
      setStep({ doing: 'reading' })
      try {
        const [res, [info]] = await Promise.all([fetch(imageUrl(from)), listPuzzles([from]).then((all) => all.filter((p) => p.id === from))])
        if (!res.ok) throw new Error('找不到原本那張拼圖，可能已經刪掉了')
        const blob = await res.blob()
        if (!alive) return
        setTitle(info?.title ?? '')
        setShape(info?.shape ?? 'classic')
        await open(new File([blob], 'picture', { type: blob.type }))
      } catch (e) {
        if (!alive) return
        setError(errorMessage(e))
        setStep(null)
      }
    })()
    return () => {
      alive = false
    }
  }, [from, open])

  const grid = grids[index]
  const count = grid ? grid.cols * grid.rows : 0
  const choose = (i: number, count = grids[i].cols * grids[i].rows) => {
    wanted.current = count
    setIndex(i)
  }

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!picture || !grid || busy) return
    setError('')
    try {
      setStep({ doing: 'packing' })
      const blob = await pack(picture)
      setStep({ doing: 'sending', done: 0 })
      const { id, key } = await createPuzzle(blob, title.trim(), grid, shape, (done) => setStep({ doing: 'sending', done }))
      keep(id, key)
      void navigate(`/games/jigsaw/${id}`, { state: { fresh: true } })
    } catch (e) {
      setError(errorMessage(e))
      setStep(null)
    }
  }

  return (
    <div className="game-page jg-create" {...handlers}>
      {input}
      <header className="game-head">
        <Link to="/games" className="game-back" aria-label="回到小遊戲" title="回到小遊戲">
          ←
        </Link>
        <h1>
          <span aria-hidden="true">🧩</span> 多人拼圖
        </h1>
      </header>

      <div className="jg-bench">
        <div className="jg-mat" data-over={dragging || undefined}>
          {picture && grid ? (
            <Preview picture={picture} grid={grid} shape={shape} />
          ) : (
            <button type="button" className="jg-drop" onClick={pick} disabled={busy}>
              <Blank />
              <span className="jg-drop-text">
                <strong>{busy ? '正在打開圖片…' : dragging ? '放開就好' : '放一張圖上來'}</strong>
                <span>拖進來、貼上，或點這裡選檔案</span>
              </span>
            </button>
          )}
        </div>

        {picture && grid ? (
          <form className="jg-form" onSubmit={(e) => void submit(e)}>
            <fieldset disabled={busy}>
              <div className="jg-size-head">
                <label htmlFor="jg-size">切成</label>
                <output htmlFor="jg-size">
                  <strong>{count}</strong> 片
                </output>
                <span className="muted">
                  {grid.cols} × {grid.rows}
                </span>
              </div>
              <input
                id="jg-size"
                type="range"
                min={0}
                max={grids.length - 1}
                value={index}
                aria-valuetext={`${count} 片`}
                onChange={(e) => choose(Number(e.target.value))}
              />
              <div className="jg-sizes">
                {SIZES.map(({ name, count }) => {
                  const i = nearestGrid(grids, count)
                  return (
                    <button key={name} type="button" className="secondary" aria-pressed={i === index} onClick={() => choose(i, count)}>
                      {name}
                      <small>{grids[i].cols * grids[i].rows}</small>
                    </button>
                  )
                })}
              </div>
              <ShapePicker value={shape} onChange={setShape} />
              <label className="jg-title">
                <span>
                  取個名字 <span className="muted">不填也可以</span>
                </span>
                <input value={title} maxLength={MAX_TITLE} onChange={(e) => setTitle(e.target.value)} placeholder="例如：去年夏天的花東" />
              </label>
            </fieldset>
            {error && (
              <p className="error" role="alert">
                {error}
              </p>
            )}
            <div className="jg-go">
              <button type="submit" disabled={busy}>
                {step?.doing === 'sending' ? (
                  <>
                    <PieceMeter value={step.done} size={22} />
                    {step.done < 1 ? `上傳中 ${Math.round(step.done * 100)}%` : '正在切開…'}
                  </>
                ) : step ? (
                  '正在壓縮圖片…'
                ) : (
                  <>切成 {count} 片，開始拼</>
                )}
              </button>
              <button type="button" className="secondary" onClick={pick} disabled={busy}>
                換一張圖
              </button>
            </div>
            <p className="muted">拿到網址的人都看得到這張圖，不想外流的照片別放。</p>
          </form>
        ) : (
          <div className="jg-form">
            <h2>
              <span>一張圖，</span>
              <span>一個網址，</span>
              <span>大家一起拼</span>
            </h2>
            <ol className="jg-steps">
              <li>放上一張圖，選要切成幾片、什麼形狀，最多 2000 片。</li>
              <li>把網址傳出去，點開就能一起拼，看得到彼此的滑鼠。</li>
              <li>進度會一直留著，明天、下個月都能接著拼。</li>
            </ol>
            {error && (
              <p className="error" role="alert">
                {error}
              </p>
            )}
            <div className="jg-go">
              <button type="button" onClick={pick} disabled={busy}>
                <Glyph name="picture" />
                選一張圖
              </button>
            </div>
          </div>
        )}
      </div>

      <RecentPuzzles />
    </div>
  )
}

/** 選拼片的形狀：圖示跟真的切出來的是同一套曲線 */
function ShapePicker({ value, onChange }: { value: Shape; onChange: (shape: Shape) => void }) {
  return (
    <fieldset className="jg-shapes">
      <legend>形狀</legend>
      {SHAPES.map(({ id, name }) => (
        <label key={id}>
          <input type="radio" name="jg-shape" value={id} checked={id === value} onChange={() => onChange(id)} />
          <svg viewBox="-16 -28 132 156" aria-hidden="true">
            <path d={emblem(id)} />
          </svg>
          {name}
        </label>
      ))}
    </fieldset>
  )
}

/** 還沒放圖：一張空白的拼圖，中間那片等著放上去 */
function Blank() {
  const lines = useRef<SVGPathElement>(null)
  const cut = useMemo(() => new Cut(6, 4, 2304), [])
  useEffect(() => {
    // 跟預覽用同一套切線，畫成 SVG 的路徑
    const d: string[] = []
    const pen = {
      moveTo: (x: number, y: number) => d.push(`M${x.toFixed(1)} ${y.toFixed(1)}`),
      bezierCurveTo: (...p: number[]) => d.push(`C${p.map((v) => v.toFixed(1)).join(' ')}`),
    }
    cut.trace(pen as unknown as CanvasRenderingContext2D, 100, 100)
    lines.current?.setAttribute('d', d.join(''))
  }, [cut])
  return (
    <svg className="jg-blank" viewBox="-2 -2 604 404" aria-hidden="true">
      <rect x="0" y="0" width="600" height="400" rx="4" />
      <path ref={lines} />
      <g transform="translate(246 116) scale(5.6)">
        <path className="jg-blank-piece" d={PIECE_SHAPE} />
        <path className="jg-blank-plus" d="M10.5 10.2v5.4M7.8 12.9h5.4" />
      </g>
    </svg>
  )
}

function Preview({ picture, grid, shape }: { picture: Picture; grid: Grid; shape: Shape }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const look = useAppearance()
  useEffect(() => {
    const el = canvas.current
    const ctx = el?.getContext('2d')
    if (!el || !ctx) return
    const cut = new Cut(grid.cols, grid.rows, 20 + grid.cols, shape)
    const paint = () => {
      const density = Math.min(2, window.devicePixelRatio || 1)
      const [cw, ch] = [el.clientWidth, el.clientHeight]
      if (!cw || !ch) return
      el.width = Math.round(cw * density)
      el.height = Math.round(ch * density)
      const css = getComputedStyle(el)
      const color = (name: string) => css.getPropertyValue(`--${name}`).trim()
      ctx.setTransform(density, 0, 0, density, 0, 0)
      const scale = Math.min(cw / picture.width, ch / picture.height)
      const [w, h] = [picture.width * scale, picture.height * scale]
      drawPreview(
        ctx,
        picture.canvas,
        cut,
        { x: (cw - w) / 2, y: (ch - h) / 2, w: w / grid.cols, h: h / grid.rows },
        { dark: color('on-sky-dark'), light: color('on-sky-light'), tray: css.color, shade: color('scrim') },
      )
    }
    const sizes = new ResizeObserver(paint)
    sizes.observe(el)
    return () => sizes.disconnect()
    // look：換了風格要重畫
  }, [picture, grid, shape, look])
  return (
    <canvas
      ref={canvas}
      className="jg-preview"
      style={{ aspectRatio: `${picture.width} / ${picture.height}` }}
      role="img"
      aria-label={`切成 ${grid.cols} × ${grid.rows} 片${SHAPES.find((s) => s.id === shape)!.name}拼片的樣子`}
    />
  )
}
