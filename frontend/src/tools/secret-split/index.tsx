import { useEffect, useRef, useState } from 'react'
import { downloadBlob, canvasToBlob } from '../image-kit/files'
import { Range } from '../image-kit/controls'
import { makeZip } from '../image-convert/zip'
import { newCanvas } from '../kit/canvas'
import { isTexts, useStored } from '../kit/store'
import { Chips, CopyButton, Tabs } from '../kit/ui'
import { drawCard, drawPieces, linkOf, MAP } from './map'
import { findPieces, join, split, type Piece } from './shamir'
import './secret-split.css'

const TABS = [
  { value: 'cut', label: '把秘密撕成碎片', icon: '✂️' },
  { value: 'join', label: '拼回去', icon: '🧩' },
] as const
type Tab = (typeof TABS)[number]['value']

export default function SecretSplit() {
  // 掃 QR code 進來的：網址 # 後面就是一片（這段不會送到伺服器）
  const [scanned, setScanned] = useState(() => findPieces(location.hash))
  const [tab, setTab] = useState<Tab>(scanned.length ? 'join' : 'cut')
  return (
    <div className="kit">
      <Tabs label="做什麼" value={tab} options={TABS} onChange={setTab} />
      {tab === 'cut' ? <Cut /> : <Join scanned={scanned} onForget={() => setScanned([])} />}
      <p className="muted kit-notes">
        用的是真正的密碼學方法（Shamir 秘密共享）：碎片不夠的時候，連一個字的線索都算不出來。拆和拼都在你的瀏覽器裡做，秘密不會傳出去。適合尋寶遊戲、生日驚喜，或是把備份密碼分給幾個信得過的人。
      </p>
    </div>
  )
}

const IDEAS = ['禮物在洗衣機裡', '保險箱密碼是我們第一次見面的日期', '今晚七點，老地方見']

function Cut() {
  const [secret, setSecret] = useState(IDEAS[0])
  const [n, setN] = useState(4)
  const [k, setK] = useState(3)
  const [hint, setHint] = useState('')
  const [pieces, setPieces] = useState<Piece[]>([])
  const [busy, setBusy] = useState(false)
  const need = Math.min(k, n)

  async function downloadAll() {
    setBusy(true)
    try {
      const files = await Promise.all(pieces.map(async (p) => ({ name: `藏寶圖-${p.x}.png`, blob: await canvasToBlob(drawCard(p, hint), 'image/png') })))
      downloadBlob(await makeZip(files), '藏寶圖.zip')
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <label>
        要藏的秘密
        <textarea rows={2} maxLength={100} value={secret} onChange={(e) => (setSecret(e.target.value), setPieces([]))} />
      </label>
      <Chips label="例子" value={secret} options={IDEAS.map((v) => ({ value: v, label: v.length > 9 ? `${v.slice(0, 8)}…` : v }))} onPick={(v) => (setSecret(v), setPieces([]))} />
      <div className="kit-split even">
        <Range label="撕成幾片" value={n} min={2} max={8} onChange={(v) => (setN(v), setPieces([]))} display={`${n} 片`} />
        <Range label="集滿幾片才能解開" value={need} min={2} max={n} onChange={(v) => (setK(v), setPieces([]))} display={`${need} 片`} />
      </div>
      <label>
        印在每一片上的線索（可以不填）
        <input value={hint} maxLength={30} placeholder="下一片在每天都會打開的門後面" onChange={(e) => setHint(e.target.value)} />
      </label>
      <div className="kit-actions">
        <button type="button" disabled={!secret.trim()} onClick={() => setPieces(split(secret.trim(), n, need))}>
          {pieces.length ? '重新撕一次' : '撕！'}
        </button>
        {pieces.length > 0 && (
          <button type="button" className="secondary" disabled={busy} onClick={() => void downloadAll()}>
            {busy ? '打包中…' : `下載全部 ${pieces.length} 片`}
          </button>
        )}
      </div>
      {pieces.length > 0 && (
        <>
          <ul className="secret-pieces">
            {pieces.map((p) => (
              <li key={p.code}>
                <Card piece={p} hint={hint} />
                <div className="kit-actions">
                  <button type="button" className="secondary" onClick={() => void canvasToBlob(drawCard(p, hint), 'image/png').then((b) => downloadBlob(b, `藏寶圖-${p.x}.png`))}>
                    下載
                  </button>
                  <CopyButton text={() => linkOf(p)} label="複製連結" />
                </div>
              </li>
            ))}
          </ul>
          <p className="muted">離開這一頁之後，碎片不會留在這裡，記得先存好。重新撕一次會產生全新的一組，跟舊的不能混用。</p>
        </>
      )}
    </>
  )
}

function Card({ piece, hint }: { piece: Piece; hint: string }) {
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = box.current
    if (!el) return
    const canvas = drawCard(piece, hint)
    canvas.setAttribute('role', 'img')
    canvas.setAttribute('aria-label', `第 ${piece.x} 片，共 ${piece.n} 片`)
    el.replaceChildren(canvas)
  }, [piece, hint])
  return <div ref={box} className="secret-card" />
}

function Join({ scanned, onForget }: { scanned: Piece[]; onForget: () => void }) {
  // 一片一片收集：掃過的會先記在這個瀏覽器裡，下次掃到別片就接著拼
  const [codes, setCodes] = useStored<string[]>('tools:secret-split:found', [], isTexts)
  const [text, setText] = useState('')
  const all = findPieces([...scanned.map((p) => p.code), ...codes, text].join('\n'))
  // 不同張藏寶圖的碎片分開算，剛掃到的那張優先
  const id = (findPieces(text).at(-1) ?? scanned[0] ?? all.at(-1))?.id
  const mine = [...new Map(all.filter((p) => p.id === id).map((p) => [p.x, p])).values()].sort((a, b) => a.x - b.x)
  const secret = join(mine)
  const first = mine[0]
  const enough = first && mine.length >= first.k

  const keep = all.map((p) => p.code)
  const known = [...new Set(keep)].slice(-40)
  useEffect(() => {
    if (known.length > codes.length) setCodes(known)
  })

  return (
    <>
      <label>
        把碎片的連結或代碼貼在這裡（可以一次貼好幾個）
        <textarea rows={3} value={text} spellCheck={false} placeholder="map1.…" onChange={(e) => setText(e.target.value)} />
      </label>
      {text.trim() && findPieces(text).length === 0 && <p className="error">裡面沒有完整的碎片，檢查一下是不是少複製了幾個字。</p>}
      {first ? (
        <section className="card secret-board">
          <h2>{secret ? '拼好了！' : enough ? '拼起來怪怪的' : `收到 ${mine.length} 片，還差 ${first.k - mine.length} 片`}</h2>
          <Board id={first.id} n={first.n} have={secret ? Array.from({ length: first.n }, (_, i) => i + 1) : mine.map((p) => p.x)} />
          {secret ? (
            <>
              <p className="secret-found">{secret}</p>
              <CopyButton text={secret} />
            </>
          ) : (
            <p className="muted">{enough ? '片數夠了卻對不起來，可能有一片被改過。' : `一共有 ${first.n} 片，任何 ${first.k} 片都可以。拿到下一片再回來，這裡會記得。`}</p>
          )}
        </section>
      ) : (
        <p className="muted">還沒有碎片。用手機掃藏寶圖上的 QR code，也會自動收到這裡。</p>
      )}
      {known.length > 0 && (
        <div className="kit-actions">
          <button
            type="button"
            className="secondary"
            onClick={() => {
              setCodes([])
              setText('')
              onForget()
              history.replaceState(history.state, '', location.pathname)
            }}
          >
            忘掉收集到的碎片
          </button>
        </div>
      )}
    </>
  )
}

function Board({ id, n, have }: { id: string; n: number; have: number[] }) {
  const box = useRef<HTMLDivElement>(null)
  const key = have.join()
  useEffect(() => {
    const { canvas, ctx } = newCanvas(MAP.width, MAP.height)
    drawPieces(ctx, id, n, key.split(',').map(Number))
    canvas.setAttribute('role', 'img')
    canvas.setAttribute('aria-label', '目前拼出來的藏寶圖')
    box.current?.replaceChildren(canvas)
  }, [id, n, key])
  return <div ref={box} className="secret-map" />
}
