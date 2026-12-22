import { useEffect, useRef, useState } from 'react'
import { DropZone } from '../image-kit/ImageDrop'
import { decodeImage } from '../image-kit/files'
import { useFileDrop, useFilePicker, usePasteImages } from '../image-kit/hooks'
import { newCanvas } from '../kit/canvas'
import { PhotoPicker } from '../kit/PhotoPicker'
import { usePhoto } from '../kit/usePhoto'
import { CopyButton, ImageButtons, Tabs } from '../kit/ui'
import { capacity, detect, hide, reveal, sizeOf } from './hide'
import './stego.css'

const TABS = [
  { value: 'hide', label: '藏進圖片', icon: '🙈' },
  { value: 'show', label: '從圖片讀出來', icon: '🔍' },
] as const

export default function Stego() {
  const [tab, setTab] = useState<'hide' | 'show'>('hide')
  return (
    <div className="kit">
      <Tabs label="做什麼" value={tab} options={TABS} onChange={setTab} />
      {tab === 'hide' ? <Hide /> : <Show />}
      <p className="muted kit-notes">
        藏好的圖一定要用原檔傳（Email、雲端硬碟、LINE 的「檔案」）。用「照片」傳會被壓縮，藏的東西就毀了。文字會先用通關密語加密（AES-256）再藏，忘記密語的話誰都救不回來。圖片和文字都不會上傳。
      </p>
    </div>
  )
}

function Hide() {
  const source = usePhoto('sunset', { maxSide: 2000 })
  const [text, setText] = useState('寶藏埋在後院第三棵樹下，記得帶鏟子。')
  const [password, setPassword] = useState('')
  const [zoom, setZoom] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const canvas = source.photo.canvas
  const room = capacity(canvas.width, canvas.height)
  const used = sizeOf(text)
  const ready = text.length > 0 && password.length > 0 && used <= room

  async function make(): Promise<HTMLCanvasElement> {
    const image = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height)
    const out = newCanvas(canvas.width, canvas.height, true)
    out.ctx.putImageData(await hide(image, text, password), 0, 0)
    return out.canvas
  }

  useEffect(() => {
    const show = newCanvas(canvas.width, canvas.height, true)
    show.ctx.drawImage(canvas, 0, 0)
    box.current?.replaceChildren(show.canvas)
    if (!zoom || !ready) return
    // 只看每個顏色的最後一個位元，放大成全亮或全暗
    let gone = false
    void hide(show.ctx.getImageData(0, 0, canvas.width, canvas.height), text, password).then((image) => {
      if (gone) return
      for (let i = 0; i < image.data.length; i++) if (i % 4 !== 3) image.data[i] = image.data[i] & 1 ? 255 : 0
      show.ctx.putImageData(image, 0, 0)
    })
    return () => {
      gone = true
    }
  }, [canvas, zoom, ready, text, password])

  return (
    <div className="kit-split" {...source.handlers}>
      <div className="kit-col">
        <div ref={box} className="stego-view" />
        <PhotoPicker source={source} />
      </div>
      <div className="kit-col">
        <label>
          要藏的話
          <textarea rows={5} value={text} onChange={(e) => setText(e.target.value)} />
        </label>
        <span className={used > room ? 'error' : 'muted'}>
          用掉 {used.toLocaleString()} ／ {room.toLocaleString()} 位元組{used > room ? '，放不下了' : `，還能再寫大約 ${Math.floor((room - used) / 3).toLocaleString()} 個字`}
        </span>
        <label>
          通關密語
          <input value={password} maxLength={100} autoComplete="off" placeholder="對方要知道才打得開" onChange={(e) => setPassword(e.target.value)} />
        </label>
        <ImageButtons render={make} name={source.photo.name} disabled={!ready} copy={false} />
        <button type="button" className="secondary" disabled={!ready} aria-pressed={zoom} onClick={() => setZoom(!zoom)}>
          {zoom ? '看正常的圖' : '看看藏在哪裡'}
        </button>
        {zoom && ready && <p className="muted">這是把每個像素最後一個位元放大的樣子。上面那條像雜訊的就是你的祕密，下面是圖片原本的紋路。</p>}
      </div>
    </div>
  )
}

function Show() {
  const [image, setImage] = useState<{ data: ImageData; url: string; found: boolean } | null>(null)
  const [password, setPassword] = useState('')
  const [text, setText] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const take = (files: File[]) => {
    const file = files[0]
    if (!file) return
    setError('')
    setText(null)
    decodeImage(file).then(
      (bitmap) => {
        const { canvas, ctx } = newCanvas(bitmap.width, bitmap.height, true)
        ctx.drawImage(bitmap, 0, 0)
        const data = ctx.getImageData(0, 0, canvas.width, canvas.height)
        setImage({ data, url: canvas.toDataURL('image/jpeg', 0.7), found: detect(data) !== null })
      },
      (e: Error) => setError(e.message),
    )
  }
  const { input, open } = useFilePicker(take)
  const { dragging, handlers } = useFileDrop(take, () => setError('請選圖片檔。'))
  usePasteImages(take)

  async function unlock() {
    if (!image) return
    setBusy(true)
    setError('')
    try {
      setText(await reveal(image.data, password))
    } catch (e) {
      setText(null)
      setError(e instanceof Error ? e.message : '讀不出來')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="kit-col" {...handlers}>
      {input}
      {image ? (
        <div className="kit-split">
          <div className="stego-view">
            <img src={image.url} alt="選到的圖片" />
          </div>
          <div className="kit-col">
            {image.found ? (
              <form
                className="kit-col"
                onSubmit={(e) => {
                  e.preventDefault()
                  void unlock()
                }}
              >
                <p>🔒 這張圖裡有藏東西！</p>
                <label>
                  通關密語
                  <input value={password} maxLength={100} autoComplete="off" onChange={(e) => setPassword(e.target.value)} />
                </label>
                <button type="submit" disabled={!password || busy}>
                  {busy ? '解開中…' : '打開'}
                </button>
              </form>
            ) : (
              <p>這張圖裡沒有藏東西。如果是別人傳來的，可能在路上被壓縮過，請對方改用「檔案」傳。</p>
            )}
            <button type="button" className="secondary" onClick={open}>
              換一張
            </button>
          </div>
        </div>
      ) : (
        <DropZone dragging={dragging} onPick={open} icon="🔍" title="把藏了東西的圖片拖進來" />
      )}
      {error && <p className="error">{error}</p>}
      {text !== null && (
        <section className="card stego-found">
          <p>{text}</p>
          <CopyButton text={text} />
        </section>
      )}
    </div>
  )
}
