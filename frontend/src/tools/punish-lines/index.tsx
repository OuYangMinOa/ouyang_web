import { useEffect, useMemo, useRef, useState } from 'react'
import { Range } from '../image-kit/controls'
import { canvasToBlob, downloadBlob } from '../image-kit/files'
import { makeZip } from '../image-convert/zip'
import { paintWithFonts } from '../kit/canvas'
import { freshSeed } from '../kit/random'
import { Check, Chips, ImageButtons } from '../kit/ui'
import { drawPage, PAGE, PAPERS, PENS, plan, type Options, type Paper, type Pen } from './paper'
import './punish-lines.css'

const IDEAS = ['我以後上課不敢講話', '我不會再把同事的布丁吃掉', '我不會在星期五下午部署', '我會準時睡覺', '我不該相信只要五分鐘的會議', '我不會再說等一下就好', '我以後會先存檔']
const TIMES = [10, 50, 100, 500].map((n) => ({ value: String(n), label: `${n} 遍` }))
const FONTS = [
  { value: 'iansui', label: '工整的同學', css: "'Iansui'", sheet: 'Iansui' },
  { value: 'wenkai', label: '寫毛筆的班長', css: "'LXGW WenKai TC'", sheet: 'LXGW+WenKai+TC' },
  { value: 'huninn', label: '圓圓的字', css: "'Huninn'", sheet: 'Huninn' },
] as const
type Hand = (typeof FONTS)[number]['value']

const VERDICTS: [number, string][] = [
  [15, '太整齊了，老師會懷疑是印的。'],
  [40, '看得出來有在認真反省。'],
  [65, '看得出來是下課前趕的。'],
  [85, '老師：這個字念什麼？'],
  [101, '老師決定請你家長來一趟，順便看醫生。'],
]

export default function PunishLines() {
  const [o, setO] = useState<Options>({ sentence: IDEAS[0], times: 50, paper: 'manuscript', pen: 'blue', mess: 35, tired: true, slips: true, numbered: false, name: '', seed: 20 })
  const [hand, setHand] = useState<Hand>('iansui')
  const [page, setPage] = useState(0)
  const [busy, setBusy] = useState(false)
  const viewRef = useRef<HTMLCanvasElement>(null)
  const set = (patch: Partial<Options>) => setO((old) => ({ ...old, ...patch }))
  const pages = useMemo(() => plan(o), [o])
  const current = Math.min(page, pages.length - 1)
  const font = FONTS.find((f) => f.value === hand)!
  const css = `${font.css}, 'Noto Sans TC', sans-serif`

  useEffect(
    () =>
      paintWithFonts([[`400 60px ${font.css}`, `${o.sentence}${o.name}姓名：0123456789.`, font.sheet]], () => {
        viewRef.current?.getContext('2d')?.drawImage(drawPage(o, pages, current, css), 0, 0)
      }),
    [o, pages, current, font, css],
  )

  async function downloadAll() {
    setBusy(true)
    try {
      const files = []
      for (let i = 0; i < pages.length; i++) files.push({ name: `罰寫-${String(i + 1).padStart(2, '0')}.jpg`, blob: await canvasToBlob(drawPage(o, pages, i, css), 'image/jpeg', 0.88) })
      downloadBlob(await makeZip(files), '罰寫.zip')
    } finally {
      setBusy(false)
    }
  }

  const chars = [...o.sentence.replace(/\s+/g, '')].length
  return (
    <div className="kit">
      <div className="kit-split even">
        <div className="kit-col">
          <canvas ref={viewRef} width={PAGE.w} height={PAGE.h} className="punish-view" role="img" aria-label={`第 ${current + 1} 頁，寫著：${o.sentence}`} />
          {pages.length > 1 && (
            <div className="kit-actions punish-pages">
              <button type="button" className="secondary" disabled={current === 0} onClick={() => setPage(current - 1)}>
                ← 上一頁
              </button>
              <span>
                第 {current + 1}／{pages.length} 頁
              </span>
              <button type="button" className="secondary" disabled={current >= pages.length - 1} onClick={() => setPage(current + 1)}>
                下一頁 →
              </button>
            </div>
          )}
        </div>
        <div className="kit-col">
          <label>
            要寫的句子
            <input value={o.sentence} maxLength={40} onChange={(e) => (set({ sentence: e.target.value }), setPage(0))} />
          </label>
          <Chips label="例句" value={o.sentence} options={IDEAS.map((v) => ({ value: v, label: v }))} onPick={(v) => (set({ sentence: v }), setPage(0))} />
          <Chips label="寫幾遍" value={String(o.times)} options={TIMES} onPick={(v) => (set({ times: Number(v) }), setPage(0))} />
          <p className="muted">
            一共 {(chars * o.times).toLocaleString()} 字，自己寫大約要 {Math.max(1, Math.round((chars * o.times * 1.6) / 60)).toLocaleString()} 分鐘。{VERDICTS.find(([n]) => o.mess < n)![1]}
          </p>
          <Range label="潦草程度" value={o.mess} min={0} max={100} onChange={(v) => set({ mess: v })} />
          <Chips label="紙" value={o.paper} options={PAPERS} onPick={(v: Paper) => (set({ paper: v }), setPage(0))} />
          <Chips label="筆" value={o.pen} options={PENS} onPick={(v: Pen) => set({ pen: v })} />
          <Chips label="誰的字" value={hand} options={FONTS} onPick={(v: Hand) => setHand(v)} />
          <Check checked={o.tired} onChange={(v) => set({ tired: v })} hint="前面工整，後面靈魂出竅">
            越寫越累
          </Check>
          <Check checked={o.slips} onChange={(v) => set({ slips: v })} hint="塗掉再寫一次">
            偶爾寫錯
          </Check>
          <Check checked={o.numbered} onChange={(v) => set({ numbered: v })}>
            標上第幾遍
          </Check>
          <label>
            姓名（可以不填）
            <input value={o.name} maxLength={10} placeholder="王小明" onChange={(e) => set({ name: e.target.value })} />
          </label>
        </div>
      </div>
      <ImageButtons render={() => drawPage(o, pages, current, css)} name={`罰寫-${current + 1}`}>
        {pages.length > 1 && (
          <button type="button" className="secondary" disabled={busy} onClick={() => void downloadAll()}>
            {busy ? '打包中…' : `下載全部 ${pages.length} 頁`}
          </button>
        )}
        <button type="button" className="secondary" onClick={() => set({ seed: freshSeed() })}>
          重寫一次
        </button>
      </ImageButtons>
      <p className="muted kit-notes">純屬娛樂：同一個字用的是同一套字型，老師多看兩眼就知道了。真的被罰的話，還是乖乖寫吧。</p>
    </div>
  )
}
