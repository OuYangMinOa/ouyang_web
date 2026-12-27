import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { useAppearance } from '../../theme'
import { Seg } from '../image-kit/controls'
import { loadFont } from '../kit/canvas'
import { isText, oneOf, useStored } from '../kit/store'
import { Chips, Fullscreen, ImageButtons, Tabs } from '../kit/ui'
import { BRANDS, INFO, isLines, newId, type Brand, type Form, type Line, type Tone } from './brands'
import { Script } from './Script'
import { usePlay } from './play'
import { ANSWERS, SAMPLES } from './samples'
import { develop, pose } from './shot'
import { shrink } from './shrink'
import { Stage } from './Stage'
import './fake-ai.css'

type Mode = 'act' | 'prank'

/** 要另外下載的字：Claude 和 Gemini 用最接近的開放字型；手機的畫面在不是蘋果的裝置上，英文用 Inter 代替 SF */
const FONTS: Record<Brand | 'phone', string[]> = {
  gpt: [],
  claude: ['Source+Serif+4:opsz,wght@8..60,300..700', 'Instrument+Sans:wght@400..700'],
  gemini: ['Google+Sans:wght@400..700'],
  phone: ['Inter:wght@400..700'],
}
const apple = /Mac|iPhone|iPad/.test(navigator.userAgent)

const withIds = (lines: Omit<Line, 'id'>[]): Line[] => lines.map((l) => ({ ...l, id: newId() }))
const FIRST_ANSWERS = withIds(ANSWERS)
const isModels = (v: unknown): v is Partial<Record<Brand, string>> => !!v && typeof v === 'object' && Object.values(v).every(isText)

export default function FakeAi() {
  const { dark } = useAppearance()
  const [brand, setBrand] = useStored<Brand>('tools:fake-ai:brand', 'gpt', oneOf(BRANDS))
  const [tone, setTone] = useStored<Tone>('tools:fake-ai:tone', dark ? 'dark' : 'light', oneOf(['light', 'dark'] as const))
  const [wanted, setWanted] = useStored<Form>('tools:fake-ai:form', 'desk', oneOf(['desk', 'phone'] as const))
  const [mode, setMode] = useStored<Mode>('tools:fake-ai:mode', 'act', oneOf(['act', 'prank'] as const))
  const [name, setName] = useStored('tools:fake-ai:name', '', isText)
  const [title, setTitle] = useStored('tools:fake-ai:title', '', isText)
  const [models, setModels] = useStored<Partial<Record<Brand, string>>>('tools:fake-ai:models', {}, isModels)
  // 自己演的對話，跟朋友正在玩的那一段分開
  const [acted, setActed] = useStored<Line[]>('tools:fake-ai:lines', [], isLines)
  const [asked, setAsked] = useState<Line[]>([])
  const [answers, setAnswers] = useStored<Line[]>('tools:fake-ai:answers', FIRST_ANSWERS, isLines)

  const prank = mode === 'prank'
  const lines = prank ? asked : acted
  const setLines = prank ? setAsked : setActed

  const [draft, setDraft] = useState('')
  const [pic, setPic] = useState<string | null>(null)
  /** 平常問完就換 AI、答完就換自己；自己按了才不照順序 */
  const [picked, setPicked] = useState<'me' | 'ai' | null>(null)
  const turn = prank ? 'me' : (picked ?? (lines.at(-1)?.who === 'me' ? 'ai' : 'me'))
  const [undo, setUndo] = useState<Line[] | null>(null)
  const [error, setError] = useState('')
  const [full, setFull] = useState(false)
  /** 全螢幕一開始告訴使用者怎麼離開，幾秒後消失 */
  const [hint, setHint] = useState(false)
  const [posing, setPosing] = useState(false)
  const { now, play, stop } = usePlay(brand)

  // 夠寬才放得下電腦版
  const [wide, setWide] = useState(true)
  const room = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = room.current
    if (!el) return
    const look = () => setWide(el.clientWidth >= 640)
    look()
    const watch = new ResizeObserver(look)
    watch.observe(el)
    return () => watch.disconnect()
  }, [])
  const roomy = wide || (full && window.innerWidth >= 760)
  const form: Form = roomy ? wanted : 'phone'

  useEffect(() => {
    for (const sheet of [...FONTS[brand], ...(form === 'phone' && !apple ? FONTS.phone : [])])
      void loadFont(`400 16px '${sheet.split(':')[0].replaceAll('+', ' ')}'`, 'Aa', sheet)
  }, [brand, form])

  // 手機的鍵盤是蓋上來的，畫面不會自己變矮：全螢幕時縮到鍵盤上面，輸入框才看得到
  const cover = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const view = window.visualViewport
    if (!full || !view) return
    const fit = () => {
      const el = cover.current
      if (!el) return
      el.style.height = `${view.height}px`
      el.style.transform = `translateY(${view.offsetTop}px)`
    }
    view.addEventListener('resize', fit)
    view.addEventListener('scroll', fit)
    return () => {
      view.removeEventListener('resize', fit)
      view.removeEventListener('scroll', fit)
    }
  }, [full])

  const screen = useRef<HTMLDivElement>(null)
  const focus = useCallback(() => {
    // 手機上自己跳出鍵盤很煩，讓使用者點
    if (matchMedia('(pointer: fine)').matches) requestAnimationFrame(() => screen.current?.querySelector('textarea')?.focus({ preventScroll: true }))
  }, [])

  /** 換掉整段對話。keep：可以復原 */
  function replace(next: Line[], keep = false) {
    stop()
    setUndo(keep && lines.length ? lines : null)
    setLines(next)
    setPicked(null)
    setError('')
  }

  function send() {
    const text = draft.trim()
    if ((!text && !pic) || now) return
    const next: Line[] = [...lines, { id: newId(), who: turn, text, ...(pic && { pic }) }]
    setDraft('')
    setPic(null)
    setPicked(null)
    setUndo(null)
    setError('')
    if (prank) {
      const ready = answers.filter((a) => a.text.trim() || a.pic)
      const count = next.filter((l) => l.who === 'me').length
      if (ready.length) next.push({ ...ready[(count - 1) % ready.length], id: newId(), who: 'ai' })
      setLines(next)
      if (ready.length) void play(next, next.length - 1)
      return
    }
    setLines(next)
    if (turn === 'ai') void play(next, next.length - 1, 'write')
  }

  async function attach(file: File | null) {
    setError('')
    if (!file) return setPic(null)
    try {
      setPic(await shrink(file))
    } catch {
      setError('這張圖片打不開，換一張 JPG 或 PNG 試試')
    }
  }

  function clear() {
    replace([], true)
    setDraft('')
    setPic(null)
    focus()
  }

  /** 從第 at 句重來：把那句放回輸入框改 */
  function rewind(at: number) {
    const line = lines[at]
    replace(lines.slice(0, at), true)
    setPicked(line.who)
    setDraft(line.text)
    setPic(line.pic ?? null)
    focus()
  }

  /** 重新回答：自己演的放回輸入框改，給朋友問的再演一次 */
  function again(at: number) {
    if (!prank) return rewind(at)
    const next = lines.slice(0, at + 1)
    setLines(next)
    void play(next, at)
  }

  function perform(next: Line[]) {
    setDraft('')
    setPic(null)
    setPicked(null)
    void play(next)
  }

  function change(next: Partial<{ brand: Brand; mode: Mode }>) {
    stop()
    if (next.brand) setBrand(next.brand)
    if (next.mode && next.mode !== mode) {
      setMode(next.mode)
      setDraft('')
      setPic(null)
      setPicked(null)
      setUndo(null)
      setAsked([])
    }
  }

  function photograph() {
    // 存圖片時輸入框要是空的、也沒有「換你當 AI」。在同一瞬間換過去、複製、換回來，畫面上看不出來
    flushSync(() => setPosing(true))
    const still = pose(screen.current!)
    flushSync(() => setPosing(false))
    return develop(still)
  }

  const info = INFO[brand]
  const model = models[brand]?.trim() || info.model
  const stage = (
    <Stage
      screenRef={screen}
      {...{ brand, tone, form, name, model, title, lines }}
      now={posing ? null : now}
      turn={posing ? 'me' : turn}
      draft={posing ? '' : draft}
      pic={posing ? null : pic}
      onDraft={setDraft}
      onPic={(file) => void attach(file)}
      onSend={send}
      onStop={() => (now ? stop() : setPicked('me'))}
      onNew={clear}
      onAgain={again}
      onEdit={rewind}
      onExit={full ? () => setFull(false) : undefined}
      bare={full && !roomy}
    />
  )

  const status = prank
    ? answers.some((a) => a.text.trim() || a.pic)
      ? '按全螢幕，拿給朋友問。他問什麼，都會照順序回你寫好的話。'
      : '先在下面寫好至少一句回覆。'
    : now
      ? '演出中…'
      : turn === 'ai'
        ? `換你當 ${info.name}：在同一個輸入框打回覆，送出後會像真的一樣一個字一個字出來。`
        : lines.length
          ? '繼續問，或把畫面存成圖片。'
          : `在輸入框問一句，送出之後就換你當 ${info.name}。`

  return (
    <div className="kit fai">
      <Tabs label="模仿哪一家" value={brand} options={BRANDS.map((value) => ({ value, label: INFO[value].name }))} onChange={(v) => change({ brand: v })} />

      <div className="fai-room" ref={room} data-form={form}>
        {!full && stage}
      </div>

      <div className="fai-now">
        <span role="status">{status}</span>
        {!prank && !now && turn === 'me' && (
          <button
            type="button"
            className="link"
            onClick={() => {
              setPicked('ai')
              focus()
            }}
          >
            讓 {info.name} {lines.length ? '再說一句' : '先說'}
          </button>
        )}
        {undo && (
          <button
            type="button"
            className="link"
            onClick={() => {
              const back = undo
              replace(back)
              setDraft('')
              setPic(null)
            }}
          >
            復原
          </button>
        )}
      </div>
      {error && <p className="error">{error}</p>}

      <ImageButtons name={`${info.name} 對話`} disabled={!lines.length} render={photograph}>
        {!prank &&
          (now ? (
            <button type="button" className="secondary" onClick={stop}>
              停止
            </button>
          ) : (
            <button type="button" className="secondary" disabled={!lines.length} onClick={() => perform(lines)}>
              重播
            </button>
          ))}
        <button
          type="button"
          className="secondary"
          onClick={() => {
            setFull(true)
            setHint(true)
            focus()
          }}
        >
          全螢幕
        </button>
        <button type="button" className="secondary" disabled={!lines.length} onClick={clear}>
          清空
        </button>
      </ImageButtons>

      {!prank && (
        <div className="fai-samples">
          <span className="muted">看範例</span>
          <Chips
            label="範例對話"
            options={SAMPLES.map((s) => ({ value: s.id, label: s.label }))}
            onPick={(id) => {
              const next = withIds(SAMPLES.find((s) => s.id === id)!.lines)
              replace(next, true)
              perform(next)
            }}
          />
        </div>
      )}

      <section className="card fai-settings">
        <Seg
          label="玩法"
          value={mode}
          options={[
            { value: 'act', label: '兩邊都自己打' },
            { value: 'prank', label: '先寫好，給朋友問' },
          ]}
          onChange={(v) => change({ mode: v })}
        />
        <Seg
          label="畫面"
          value={tone}
          options={[
            { value: 'light', label: '亮色' },
            { value: 'dark', label: '深色' },
          ]}
          onChange={setTone}
        />
        {wide && (
          <Seg
            label="版面"
            value={wanted}
            options={[
              { value: 'desk', label: '電腦' },
              { value: 'phone', label: '手機' },
            ]}
            onChange={setWanted}
          />
        )}
        <label>
          你的名字
          <input value={name} maxLength={20} placeholder="可以不填" onChange={(e) => setName(e.target.value)} />
        </label>
        <label>
          模型名稱
          <input value={models[brand] ?? info.model} maxLength={30} placeholder={info.model} onChange={(e) => setModels({ ...models, [brand]: e.target.value })} />
        </label>
        {brand !== 'gpt' && (
          <label>
            對話標題
            <input value={title} maxLength={40} placeholder="沒填就用第一個問題" onChange={(e) => setTitle(e.target.value)} />
          </label>
        )}
      </section>

      {prank ? (
        <section className="kit-col">
          <h2>寫好的回覆</h2>
          <p className="muted">第一個問題回第一句，第二個問題回第二句，用完從頭再來。</p>
          <Script lines={answers} brand={brand} only="ai" onChange={setAnswers} />
        </section>
      ) : (
        <details className="fai-script">
          <summary>改對話內容{lines.length > 0 && `（${lines.length} 句）`}</summary>
          <Script
            lines={lines}
            brand={brand}
            onChange={(next) => {
              stop()
              setPicked(null)
              setUndo(next.length < lines.length ? lines : null)
              setLines(next)
            }}
          />
        </details>
      )}

      <div className="muted kit-notes">
        <ul>
          <li>回覆可以用 Markdown：**粗體**、- 清單、### 標題、`程式碼`，跟真的一樣會排版。左邊的加號可以附圖片。</li>
          <li>
            {prank
              ? '「重新回答」會把同一句再演一次。想要「已思考 3 天」，填在每一句下面的「思考過程」。'
              : '「重新回答」會把那句放回輸入框，讓你改了再說一次。想要「已思考 3 天」和思考過程，在「改對話內容」裡填。'}
          </li>
          <li>對話只存在這個瀏覽器，不會上傳，也沒有真的接到任何 AI。</li>
          <li>這是惡搞用的假畫面，跟 OpenAI、Anthropic、Google 都沒有關係。朋友之間好玩就好，別拿去當證據或騙人。</li>
        </ul>
      </div>

      {full && (
        <Fullscreen label={`假的 ${info.name}`} className="fai-full" onClose={() => setFull(false)}>
          <div className="fai-room" ref={cover} data-form={form}>
            {stage}
          </div>
          {hint && (
            <p className="fai-hint" role="status" onAnimationEnd={() => setHint(false)}>
              按左上角的圖示離開
              {!prank && lines.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setHint(false)
                    perform(lines)
                  }}
                >
                  從頭重播
                </button>
              )}
            </p>
          )}
        </Fullscreen>
      )}
    </div>
  )
}
