import { useMemo, useState } from 'react'
import { annotate, useZhuyin, type Marked } from '../kit/zhuyin'
import { cssColor, loadFont, newCanvas } from '../kit/canvas'
import { Chips, CopyButton, ImageButtons } from '../kit/ui'
import { oneOf, useStored } from '../kit/store'
import './zhuyin-ruby.css'

const IDEAS = ['小明和小華一起去銀行，行員說今天不營業。', '床前明月光，疑是地上霜。\n舉頭望明月，低頭思故鄉。', '他長得很高，跑得也很快，大家都覺得他很了不起。', '龘靐齉齾爩']
const MODES = [
  { value: 'all', label: '全部標' },
  { value: 'hard', label: '只標難字' },
  { value: 'multi', label: '只標破音字' },
] as const
type Mode = (typeof MODES)[number]['value']
/** 常用程度低於這個數字算難字，大約是前兩千五百個字以外 */
const HARD = 14

export default function ZhuyinRuby() {
  const { data, error } = useZhuyin()
  const [text, setText] = useState(IDEAS[0])
  const [mode, setMode] = useStored<Mode>('tools:zhuyin-ruby:mode', 'all', oneOf(MODES.map((m) => m.value)))
  /** 手動換過的讀音，用位置記；文字一改就重來 */
  const [picks, setPicks] = useState<Record<number, string>>({})
  const marked = useMemo(() => (data ? annotate(data, text) : []), [data, text])

  const items = marked.map((m, i) => {
    const options = data?.sounds.get(m.ch) ?? []
    const sound = picks[i] ?? m.sound
    const show = sound !== null && (mode === 'all' || (mode === 'hard' ? (options[0]?.weight ?? 0) < HARD : options.length > 1))
    return { ...m, at: i, sound, show, options: options.map((o) => o.sound) }
  })
  const plain = items.map((m) => (m.show ? `${m.ch}（${m.sound}）` : m.ch)).join('')
  const change = (t: string) => {
    setText(t)
    setPicks({})
  }

  return (
    <div className="kit">
      <label>
        文字
        <textarea rows={4} maxLength={1200} value={text} onChange={(e) => change(e.target.value)} />
      </label>
      <Chips label="範例" value={text} options={IDEAS.map((v) => ({ value: v, label: `${[...v].slice(0, 8).join('')}…` }))} onPick={change} />
      <Chips label="要標哪些字" value={mode} options={MODES} onPick={setMode} />
      {error && <p className="error">{error}</p>}
      {!data && !error && <p className="muted">字庫載入中…</p>}
      {data && (
        <>
          <div className="ruby-page" lang="zh-Hant-TW">
            {group(items).map((run) =>
              run[0].ch === '\n' ? (
                <span key={run[0].at} className="ruby-break" />
              ) : (
                <span key={run[0].at} className="ruby-run">
                  {run.map((m) =>
                    m.options.length > 1 && m.show ? (
                      <button
                        key={m.at}
                        type="button"
                        className="ruby-char"
                        title={`${m.ch}：${m.options.join('、')}，點一下換讀音`}
                        onClick={() => setPicks({ ...picks, [m.at]: m.options[(m.options.indexOf(m.sound!) + 1) % m.options.length] })}
                      >
                        <Char item={m} />
                      </button>
                    ) : (
                      <span key={m.at} className="ruby-char">
                        <Char item={m} />
                      </span>
                    ),
                  )}
                </span>
              ),
            )}
          </div>
          <ImageButtons render={async () => {
              await loadFont("500 60px 'Noto Serif TC'", text)
              return page(items)
            }} name="注音" disabled={!text.trim()}>
            <CopyButton text={plain} label="複製成 字（注音）" />
          </ImageButtons>
        </>
      )}
      <p className="muted kit-notes">破音字會看前後文決定，有底線的字表示不只一種念法，點一下可以換。字音來自小麥注音的詞庫，重要的場合請再查一次字典。</p>
    </div>
  )
}

type Item = Marked & { show: boolean }

/** 標點不能單獨換到下一行，跟前一個字綁在一起 */
const NO_START = /[，。！？；：、」』）》…]/
function group<T extends { ch: string }>(items: T[]): T[][] {
  const out: T[][] = []
  for (const m of items) {
    const last = out.at(-1)
    if (last && NO_START.test(m.ch) && last[0].ch !== '\n') last.push(m)
    else out.push([m])
  }
  return out
}

/** 課本的排法：注音在字的右邊直排，聲調再靠右，輕聲放在最上面 */
function Char({ item }: { item: Item }) {
  if (!item.show || !item.sound) return <span className="ruby-hanzi">{item.ch}</span>
  const { symbols, tone } = split(item.sound)
  return (
    <>
      <span className="ruby-hanzi">{item.ch}</span>
      <span className="ruby-sound" aria-label={item.sound}>
        {tone === '˙' && <span className="ruby-dot">˙</span>}
        <span className="ruby-symbols">
          {symbols.map((s) => (
            <span key={s}>{s}</span>
          ))}
        </span>
        {tone && tone !== '˙' && <span className="ruby-tone">{tone}</span>}
      </span>
    </>
  )
}

function split(sound: string) {
  const list = [...sound]
  const tone = 'ˊˇˋ˙'.includes(list.at(-1)!) ? list.pop()! : ''
  return { symbols: list, tone }
}

/** 畫成圖：白紙黑字，跟網站主題無關，貼到學習單上剛好 */
function page(items: Item[]): HTMLCanvasElement {
  const size = 60
  const cell = 92
  const per = 14
  const rows: Item[][] = [[]]
  for (const m of items) {
    if (m.ch === '\n') rows.push([])
    else {
      const row = rows.at(-1)!
      // 行首不放標點：把前一個字一起帶下去
      if (row.length >= per) rows.push(NO_START.test(m.ch) ? row.splice(-1) : [])
      rows.at(-1)!.push(m)
    }
  }
  const { canvas, ctx } = newCanvas(per * cell + 80, rows.length * 96 + 80)
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.fillStyle = '#111111'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  const serif = cssColor('--serif')
  const sans = cssColor('--sans')
  rows.forEach((row, r) =>
    row.forEach((m, c) => {
      const x = 40 + c * cell
      const y = 40 + r * 96 + 48
      ctx.font = `500 ${size}px ${serif}`
      ctx.fillText(m.ch, x + size / 2, y)
      if (!m.show || !m.sound) return
      const { symbols, tone } = split(m.sound)
      ctx.font = `500 19px ${sans}`
      const top = y - ((symbols.length - 1) * 20) / 2
      symbols.forEach((s, i) => ctx.fillText(s, x + size + 11, top + i * 20))
      if (tone === '˙') ctx.fillText('˙', x + size + 11, top - 14)
      else if (tone) ctx.fillText(tone, x + size + 25, top + (symbols.length - 1) * 20 - 8)
    }),
  )
  return canvas
}
