import { useDeferredValue, useMemo, useRef, useState } from 'react'
import { DropZone } from '../image-kit/ImageDrop'
import { downloadBlob, stem } from '../image-kit/files'
import { useDragFiles } from '../image-kit/hooks'
import { Check, Chips, CopyButton, Tabs } from '../kit/ui'
import { decode, detect, encode, ENCODINGS, lostCause, nameOf, rescue, type Encoding } from './codec'
import './mojibake.css'

const garble = (text: string, right: Encoding, wrong: Encoding) => decode(encode(text, right).bytes, wrong)

const TABS = [
  { value: 'text', label: '一段文字', icon: '📝' },
  { value: 'file', label: '檔案', icon: '📄' },
  { value: 'break', label: '故意弄壞', icon: '🔨' },
] as const
type Tab = (typeof TABS)[number]['value']

export default function Mojibake() {
  const [tab, setTab] = useState<Tab>('text')
  return (
    <div className="kit">
      <Tabs label="要救什麼" value={tab} options={TABS} onChange={setTab} />
      {tab === 'text' && <Text />}
      {tab === 'file' && <Files />}
      {tab === 'break' && <Break />}
      <p className="muted kit-notes">內容都只在你的瀏覽器裡處理，不會上傳。</p>
    </div>
  )
}

function Text() {
  const [text, setText] = useState('')
  const deferred = useDeferredValue(text)
  const fixes = useMemo(() => (deferred.trim() ? rescue(deferred) : []), [deferred])
  const lost = lostCause(deferred)
  // 範例當場做出來，所以保證是真的亂碼
  const [examples] = useState(() => [
    { value: garble('你好，這是一封重要的信', 'utf-8', 'windows-1252'), label: 'ä½ å¥½…' },
    { value: garble('生日快樂，記得許願', 'big5', 'windows-1252'), label: '¥Í¤é§Ö¼Ö…' },
    { value: garble('會議記錄與客戶名單', 'big5', 'gbk'), label: '穦某癘魁…' },
    { value: '=?UTF-8?B?5pyD6K2w6YCa55+l77ya5LuK5aSp5LiL5Y2I5LiJ6bue?=', label: '=?UTF-8?B?…' },
    { value: '\\u4eca\\u5929\\u5929\\u6c23\\u771f\\u597d', label: '\\u4eca\\u5929…' },
    { value: '錕斤拷錕斤拷燙燙燙', label: '錕斤拷' },
  ])
  return (
    <>
      <label>
        把亂碼貼在這裡
        <textarea rows={4} maxLength={20000} value={text} spellCheck={false} placeholder="ä½ å¥½ï¼Œ…" onChange={(e) => setText(e.target.value)} />
      </label>
      <Chips label="看看各種亂碼" options={examples} onPick={setText} />
      {lost && <p className="moji-lost">{lost}</p>}
      {fixes.map((f, i) => (
        <section key={f.how + i} className="card moji-card">
          <h2>{i === 0 ? '最可能是這個' : '也可能是'}</h2>
          <p className="moji-text">{f.text.slice(0, 1500)}</p>
          <p className="muted">{f.how}</p>
          <div className="kit-actions">
            <CopyButton text={f.text} className={i === 0 ? '' : 'secondary'} />
          </div>
        </section>
      ))}
      {deferred.trim() && fixes.length === 0 && !lost && <p className="muted">找不到更像人話的版本。它可能本來就正常，或是中間有字已經遺失；有原始檔案的話，改用「檔案」試試看。</p>}
    </>
  )
}

type Opened = { name: string; bytes: Uint8Array; ranked: Encoding[] }

function Files() {
  const [file, setFile] = useState<Opened | null>(null)
  const [encoding, setEncoding] = useState<Encoding>('utf-8')
  const [bom, setBom] = useState(true)
  const [error, setError] = useState('')
  const input = useRef<HTMLInputElement>(null)

  async function take(list: File[]) {
    const f = list[0]
    if (!f) return
    setError('')
    if (f.size > 20 * 1024 * 1024) return setError('檔案太大了，最多 20 MB。')
    const bytes = new Uint8Array(await f.arrayBuffer())
    if (bytes.slice(0, 4).join() === '80,75,3,4' || bytes.slice(0, 4).join() === '37,80,68,70') return setError('這是 Office、ZIP 或 PDF 檔，不是純文字檔。')
    const ranked = detect(bytes).map((r) => r.id)
    setFile({ name: f.name, bytes, ranked })
    setEncoding(ranked[0])
  }
  const drop = useDragFiles((files) => void take([...files]))

  const text = useMemo(() => (file ? decode(file.bytes, encoding).replace(/^\ufeff/, '') : ''), [file, encoding])
  return (
    <div {...drop.handlers} className="kit-col">
      <input ref={input} type="file" hidden accept=".txt,.csv,.tsv,.srt,.ass,.ssa,.vtt,.lrc,.sub,.log,.md,.ini,.xml,.html,.json,text/*" onChange={(e) => void take([...(e.target.files ?? [])])} />
      <DropZone dragging={drop.dragging} onPick={() => input.current?.click()} icon="📄" title="把打開是亂碼的檔案拖進來" dropTitle="放開就開始檢查" button="選擇檔案" paste={false}>
        字幕、CSV、TXT、歌詞這類純文字檔
      </DropZone>
      {error && <p className="error">{error}</p>}
      {file && (
        <section className="card moji-card">
          <h2>{file.name}</h2>
          <p>
            看起來是 <strong>{nameOf(file.ranked[0])}</strong>。不對的話換一個：
          </p>
          <Chips label="編碼" value={encoding} options={ENCODINGS.map((e) => ({ value: e.id, label: e.name }))} onPick={setEncoding} />
          <pre className="moji-preview">{text.slice(0, 3000)}</pre>
          <Check checked={bom} onChange={setBom} hint="Excel 要有這個才不會又變成亂碼">
            檔案開頭加上 BOM 記號
          </Check>
          <div className="kit-actions">
            <button type="button" onClick={() => downloadBlob(new Blob([bom ? '\ufeff' : '', text], { type: 'text/plain;charset=utf-8' }), `${stem(file.name)}-utf8${/\.[^.]+$/.exec(file.name)?.[0] ?? '.txt'}`)}>
              存成 UTF-8
            </button>
            <CopyButton text={text} />
          </div>
        </section>
      )}
    </div>
  )
}

const WAYS: { right: Encoding; wrong: Encoding; hint: string }[] = [
  { right: 'utf-8', wrong: 'windows-1252', hint: '最常見：網頁、資料庫設錯' },
  { right: 'utf-8', wrong: 'big5', hint: '老程式打開新檔案' },
  { right: 'big5', wrong: 'gbk', hint: '台灣的檔案拿到對岸開' },
  { right: 'big5', wrong: 'windows-1252', hint: '台灣的檔案拿到國外開' },
  { right: 'big5', wrong: 'shift_jis', hint: '台灣的遊戲在日文系統開' },
  { right: 'utf-8', wrong: 'gbk', hint: '「浣犲ソ」系列' },
  { right: 'utf-8', wrong: 'euc-kr', hint: '變成很像韓文的東西' },
  { right: 'utf-16le', wrong: 'big5', hint: '記事本存成 Unicode' },
]

function Break() {
  const [text, setText] = useState('你好，今天天氣真好')
  return (
    <>
      <label>
        好好的一段文字
        <textarea rows={2} maxLength={300} value={text} onChange={(e) => setText(e.target.value)} />
      </label>
      <ul className="moji-ways">
        {WAYS.map((w) => {
          const out = garble(text, w.right, w.wrong)
          return (
            <li key={w.right + w.wrong}>
              <span>
                {nameOf(w.right)} → {nameOf(w.wrong)}　<small className="muted">{w.hint}</small>
              </span>
              <p>{out}</p>
              <CopyButton text={out} />
            </li>
          )
        })}
      </ul>
    </>
  )
}
