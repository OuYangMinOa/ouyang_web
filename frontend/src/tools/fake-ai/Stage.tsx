import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent, type ReactNode, type Ref } from 'react'
import { createPortal } from 'react-dom'
import { copyToClipboard } from '../../clipboard'
import { imageFiles } from '../image-kit/files'
import { reducedMotion } from '../kit/canvas'
import { INFO, initials, splitModel, titleOf, type Brand, type Form, type Line, type Tone } from './brands'
import { Icon, Logo, PhoneSigns, RoundPen, TwoLines, Voice } from './Icon'
import Markdown from './Markdown'
import type { Now } from './play'
import css from './stage.css?inline'

export type StageProps = {
  /** 畫面本身（.screen），存圖片和把游標放進輸入框時要找它 */
  screenRef: Ref<HTMLDivElement>
  brand: Brand
  tone: Tone
  form: Form
  /** 使用者的名字，招呼語和大頭貼用 */
  name: string
  model: string
  title: string
  lines: Line[]
  now: Now | null
  /** 輸入框現在是誰在打 */
  turn: 'me' | 'ai'
  /** 首頁和「換你當 AI」時，輸入框先放什麼 */
  draft: string
  pic: string | null
  onDraft: (text: string) => void
  onPic: (file: File | null) => void
  onSend: () => void
  /** 停止鈕：演到一半就停，輪到 AI 就換回自己 */
  onStop: () => void
  onNew: () => void
  /** 重新回答第幾句、改第幾句問題 */
  onAgain: (at: number) => void
  onEdit: (at: number) => void
  /** 全螢幕時，左上角的圖示拿來離開 */
  onExit?: () => void
  /** 真的手機全螢幕時，不用再畫一條假的狀態列 */
  bare?: boolean
}

/**
 * 假的聊天畫面。放在 shadow DOM 裡：網站的按鈕、標題、每一種風格都漏不進來，
 * 存圖片時也只要帶 stage.css 這一份，就跟畫面上一模一樣（shot.ts）
 */
export function Stage(props: StageProps) {
  const [root, setRoot] = useState<ShadowRoot | null>(null)
  const open = useCallback((el: HTMLDivElement | null) => setRoot(el && (el.shadowRoot ?? el.attachShadow({ mode: 'open' }))), [])
  return (
    <div
      ref={open}
      className="bot-sham"
      data-brand={props.brand}
      data-tone={props.tone}
      data-form={props.form}
      role="group"
      aria-label={`假的 ${INFO[props.brand].name} 畫面`}
    >
      {root &&
        createPortal(
          <>
            <style>{css}</style>
            <Screen {...props} />
          </>,
          root,
        )}
    </div>
  )
}

const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches

function Screen(props: StageProps) {
  const { screenRef, brand, tone, form, name, model, title, lines, now, turn, draft, pic, onDraft, onPic, onSend, onStop, onNew, onAgain, onEdit, onExit, bare } = props
  const info = INFO[brand]
  const phone = form === 'phone'

  // 重播時只看得到已經演過的
  const seen = lines.slice(0, now ? now.at + (now.step === 'type' || now.step === 'think' ? 0 : 1) : lines.length)
  const waiting = now ? now.step === 'think' : turn === 'ai'
  const home = !seen.length && !waiting
  const busy = now ? now.step !== 'type' : turn === 'ai'
  const typed = now?.step === 'type' ? lines[now.at].text.slice(0, now.shown) : draft
  const typedPic = now?.step === 'type' ? (lines[now.at].pic ?? null) : pic
  const ready = !!typed.trim() || !!typedPic
  /** 等使用者打 AI 的回覆 */
  const yours = turn === 'ai' && !now
  const [clock, hour] = useClock()
  const [modelName, level] = splitModel(model)

  // 新的字出來就跟到最下面；使用者自己往上捲的時候不要拉他回來
  const scroll = useRef<HTMLDivElement>(null)
  const follow = useRef(true)
  const height = useRef(0)
  useLayoutEffect(() => {
    const box = scroll.current
    if (!box || box.scrollHeight === height.current) return
    height.current = box.scrollHeight
    if (follow.current) box.scrollTop = box.scrollHeight
  })
  useLayoutEffect(() => {
    follow.current = true
    const box = scroll.current
    if (box) box.scrollTop = box.scrollHeight
  }, [lines.length, now?.step, now?.at])

  // 送出第一句，輸入框從畫面中間滑到下面
  const dock = useRef<HTMLDivElement>(null)
  const last = useRef<{ home: boolean; top: number; form: Form; brand: Brand } | null>(null)
  useLayoutEffect(() => {
    const el = dock.current
    const box = el?.closest('.screen')
    if (!el || !box) return
    const top = el.getBoundingClientRect().top - box.getBoundingClientRect().top
    const was = last.current
    if (was && was.home !== home && was.form === form && was.brand === brand && !reducedMotion())
      el.animate([{ transform: `translateY(${was.top - top}px)` }, { transform: 'none' }], { duration: 340, easing: 'cubic-bezier(.3,.7,.2,1)' })
    last.current = { home, top, form, brand }
  }, [home, form, brand])

  const compact = (
    <span className="model">
      {modelName}
      {level && <i>{level}</i>}
      <Icon brand={brand} name="chevron" />
    </span>
  )

  return (
    <div ref={screenRef} className="screen" data-brand={brand} data-tone={tone} data-form={form} data-home={home || undefined} data-busy={busy || undefined} data-yours={yours || undefined} data-bare={bare || undefined}>
      {!phone && <Rail {...{ brand, name, onNew, onExit }} />}
      <div className="main">
        {phone && brand === 'gemini' && <div className="glow" aria-hidden="true" />}
        {phone && !bare && (
          <div className="status" aria-hidden="true">
            <span>{clock}</span>
            <PhoneSigns />
          </div>
        )}
        <Top {...{ brand, phone, home, name, onNew, onExit }} title={titleOf(lines, title)} model={compact} />
        <div
          className="scroll"
          ref={scroll}
          onScroll={(e) => {
            const box = e.currentTarget
            follow.current = box.scrollHeight - box.scrollTop - box.clientHeight < 40
          }}
        >
          {home ? (
            <h1 className="hello">
              {(brand !== 'gpt' || phone) && <Logo brand={brand} />}
              <span>{brand === 'gemini' && phone ? `嗨${name ? `，${name}` : ''}，在想什麼呢？` : info.hello(name, hour)}</span>
            </h1>
          ) : (
            <div className="thread">
              {seen.map((line, i) =>
                line.who === 'me' ? (
                  <Mine key={line.id} line={line} brand={brand} onEdit={() => onEdit(i)} />
                ) : (
                  <Reply
                    key={line.id}
                    line={line}
                    brand={brand}
                    now={now?.at === i ? now : null}
                    last={i === seen.length - 1 && !waiting}
                    fine={phone && brand === 'gemini' && i === seen.length - 1 && !waiting}
                    onAgain={() => onAgain(i)}
                  />
                ),
              )}
              {waiting && <Waiting brand={brand} slow={now ? !!(lines[now.at].took || lines[now.at].thought) : false} />}
            </div>
          )}
        </div>
        <div className="dock" ref={dock}>
          {yours && (
            <div className="turn" data-skip>
              <span>
                現在你是 <b>{info.name}</b>，打出它的回覆
              </span>
              <button type="button" onClick={onStop}>
                換回我
              </button>
            </div>
          )}
          <Composer
            brand={brand}
            form={form}
            value={typed}
            pic={typedPic}
            readOnly={!!now}
            placeholder={home ? info.ask : info.reply}
            label={turn === 'ai' ? `${info.name} 的回覆` : `問 ${info.name}`}
            model={(brand !== 'gemini' || !phone) && (brand !== 'gpt' || !phone) ? compact : null}
            action={ready && !(busy && now) ? 'send' : busy ? 'stop' : 'voice'}
            {...{ onDraft, onPic, onSend, onStop }}
          />
          {!home && !(phone && brand !== 'claude') && <p className="fine">{info.fine}</p>}
        </div>
        {home && !phone && (
          <div className="ideas" aria-hidden="true">
            {info.ideas.map((idea) => (
              <span key={idea.text}>
                {idea.icon && <Icon brand={brand} name={idea.icon} />}
                {idea.text}
              </span>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

/** 現在幾點，[14:05, 14] */
function useClock(): [string, number] {
  const [t, setT] = useState(() => new Date())
  useEffect(() => {
    const timer = setInterval(() => setT(new Date()), 10_000)
    return () => clearInterval(timer)
  }, [])
  return [`${t.getHours()}:${String(t.getMinutes()).padStart(2, '0')}`, t.getHours()]
}

/** 左邊收起來的側邊欄。只有「新對話」會動，其他是裝飾 */
function Rail({ brand, name, onNew, onExit }: { brand: Brand; name: string; onNew: () => void; onExit?: () => void }) {
  const deco = (icon: string) => (
    <span className="ic" aria-hidden="true">
      <Icon brand={brand} name={icon} />
    </span>
  )
  const fresh = (icon: string) => (
    <button type="button" className="ic new" aria-label="新對話" title="新對話" onClick={onNew}>
      <Icon brand={brand} name={icon} />
    </button>
  )
  return (
    <div className="rail">
      {brand === 'gpt' && (
        <>
          <Corner className="ic" onExit={onExit}>
            <Logo brand="gpt" />
          </Corner>
          {fresh('fresh')}
          {deco('search')}
          {deco('chats')}
        </>
      )}
      {brand === 'claude' && (
        <>
          <Corner className="ic" onExit={onExit}>
            <Icon brand="claude" name="side" />
          </Corner>
          {fresh('plus')}
          {deco('chats')}
          {deco('projects')}
          {deco('shapes')}
          {deco('code')}
          {deco('toolbox')}
        </>
      )}
      {brand === 'gemini' && (
        <>
          <Corner className="ic" onExit={onExit}>
            <Icon brand="gemini" name="menu" />
          </Corner>
          {fresh('fresh')}
        </>
      )}
      <span className="gap" />
      {brand === 'gemini' ? deco('settings') : <Face {...{ name, brand }} />}
    </div>
  )
}

/** 左上角的圖示：平常是裝飾，全螢幕時按了就離開 */
function Corner({ className, onExit, children }: { className: string; onExit?: () => void; children: ReactNode }) {
  return onExit ? (
    <button type="button" className={className} aria-label="離開全螢幕" title="離開全螢幕" onClick={onExit}>
      {children}
    </button>
  ) : (
    <span className={className} aria-hidden="true">
      {children}
    </span>
  )
}

const Face = ({ name, brand }: { name: string; brand: Brand }) => (
  <span className="face" aria-hidden="true">
    <span>{initials(name, brand)}</span>
  </span>
)

function Top({
  brand,
  phone,
  home,
  name,
  title,
  model,
  onNew,
  onExit,
}: {
  brand: Brand
  phone: boolean
  home: boolean
  name: string
  title: string
  model: ReactNode
  onNew: () => void
  onExit?: () => void
}) {
  const icon = (n: string) => (
    <span className="ic" aria-hidden="true">
      <Icon brand={brand} name={n} />
    </span>
  )
  if (phone)
    return (
      <div className="top">
        <Corner className="round" onExit={onExit}>
          <TwoLines />
        </Corner>
        {brand === 'gemini' ? (
          <span className="brand">Gemini {model}</span>
        ) : brand === 'gpt' ? (
          <span className="brand">
            ChatGPT
            <Icon brand="gpt" name="chevron" />
          </span>
        ) : (
          <span className="name">
            <span>{!home && title}</span>
          </span>
        )}
        {home ? (
          <span className="round" aria-hidden="true">
            {brand === 'gemini' ? <RoundPen dotted /> : <Icon brand={brand} name="temp" />}
          </span>
        ) : (
          <span className="pair">
            <button type="button" className="ic" aria-label="新對話" onClick={onNew}>
              {brand === 'gemini' ? <RoundPen /> : <Icon brand="gpt" name="fresh" />}
            </button>
            <span className="ic" aria-hidden="true">
              <Icon brand="gpt" name="more" />
            </span>
          </span>
        )}
      </div>
    )
  return (
    <div className="top">
      {brand === 'gpt' && (
        <span className="brand">
          ChatGPT
          <Icon brand="gpt" name="chevron" />
        </span>
      )}
      {brand === 'gemini' && <span className="brand">Gemini</span>}
      {brand !== 'gpt' && !home && (
        <span className="name">
          <span>{title}</span>
          <Icon brand={brand} name="chevron" />
        </span>
      )}
      <span className="gap" />
      {brand === 'gemini' ? (
        <>
          <span className="plan">PRO</span>
          <Face {...{ name, brand }} />
        </>
      ) : home ? (
        icon('temp')
      ) : (
        <>
          <span className="share" aria-hidden="true">
            <Icon brand={brand} name="share" />
            分享
          </span>
          {brand === 'gpt' && icon('more')}
        </>
      )}
    </div>
  )
}

function Mine({ line, brand, onEdit }: { line: Line; brand: Brand; onEdit: () => void }) {
  const bubble = useRef<HTMLDivElement>(null)
  // ChatGPT 的泡泡只有一行時比較扁
  useLayoutEffect(() => {
    const el = bubble.current
    if (el) el.toggleAttribute('data-tall', el.getClientRects()[0].height > 46)
  })
  return (
    <div className="mine">
      {line.pic && <img className="pic" src={line.pic} alt="附的圖片" />}
      {line.text && (
        <div className="bubble" ref={bubble}>
          {line.text}
        </div>
      )}
      <div className="acts" data-skip>
        <Copy brand={brand} text={line.text} />
        <button type="button" aria-label="改這句" title="改這句" onClick={onEdit}>
          <Icon brand={brand} name="edit" />
        </button>
      </div>
    </div>
  )
}

function Copy({ brand, text }: { brand: Brand; text: string }) {
  return (
    <button type="button" aria-label="複製" title="複製" onClick={() => void copyToClipboard(text)}>
      <Icon brand={brand} name="copy" />
    </button>
  )
}

function Reply({
  line,
  brand,
  now,
  last,
  fine,
  onAgain,
}: {
  line: Line
  brand: Brand
  now: Now | null
  last: boolean
  /** 小字直接接在最後一個回覆下面（Gemini 的 App） */
  fine: boolean
  onAgain: () => void
}) {
  const [vote, setVote] = useState<'good' | 'bad' | null>(null)
  const writing = !!now && (now.step === 'muse' || now.shown < line.text.length)
  const text = !now ? line.text : now.step === 'write' ? line.text.slice(0, now.shown) : ''
  const thumb = (which: 'good' | 'bad', label: string) => (
    <button type="button" className={vote === which ? 'on' : ''} aria-label={label} title={label} aria-pressed={vote === which} onClick={() => setVote(vote === which ? null : which)}>
      <Icon brand={brand} name={vote === which && brand !== 'gpt' ? `${which}On` : which} />
    </button>
  )
  const again = (
    <button type="button" aria-label="重新回答" title="重新回答" onClick={onAgain}>
      <Icon brand={brand} name="again" />
    </button>
  )
  const deco = (name: string) => (
    <span aria-hidden="true">
      <Icon brand={brand} name={name} />
    </span>
  )
  return (
    <div className="reply" data-writing={writing || undefined}>
      {brand === 'gemini' && <Logo brand="gemini" className="who" plain />}
      <div className="say">
        {(line.took || line.thought) && <Thought line={line} brand={brand} now={now} />}
        {line.pic && now?.step !== 'muse' && <img className="pic" src={line.pic} alt="附的圖片" />}
        {text && <Markdown text={text} brand={brand} writing={writing} />}
        {!writing && (
          <div className="acts">
            {brand === 'gemini' ? (
              <>
                {thumb('good', '答得好')}
                {thumb('bad', '答得不好')}
                {again}
                <Copy brand={brand} text={line.text} />
                {deco('more')}
              </>
            ) : (
              <>
                <Copy brand={brand} text={line.text} />
                {thumb('good', '答得好')}
                {thumb('bad', '答得不好')}
                {brand === 'gpt' && deco('share')}
                {again}
                {brand === 'gpt' && deco('more')}
              </>
            )}
          </div>
        )}
        {fine && !writing && (
          <p className="fine">
            Gemini 是 AI，可能會出錯，包括與人物相關的資訊。<u>你的隱私權與 Gemini</u>
          </p>
        )}
        {brand === 'claude' && last && <Logo brand="claude" className={writing ? 'spark on' : 'spark'} />}
      </div>
    </div>
  )
}

/** 「已思考 12 秒」，有寫思考過程的可以展開、收起來 */
function Thought({ line, brand, now }: { line: Line; brand: Brand; now: Now | null }) {
  const [open, setOpen] = useState(true)
  const info = INFO[brand]
  const musing = now?.step === 'muse'
  const text = musing ? (line.thought ?? '').slice(0, now.shown) : line.thought
  const label = musing && info.busy ? info.busy : brand === 'gemini' && open && line.thought ? '隱藏思路' : info.took(line.took || '幾秒')
  const head = (
    <>
      <span className={musing ? 'shine' : ''}>{label}</span>
      <Icon brand={brand} name="chevron" />
    </>
  )
  return (
    <div className="thought" data-open={(open && !!line.thought) || undefined}>
      {line.thought ? (
        <button type="button" className="thought-head" aria-expanded={open} onClick={() => setOpen(!open)}>
          {head}
        </button>
      ) : (
        <span className="thought-head">{head}</span>
      )}
      {open && text && <div className="thought-text">{text}</div>}
    </div>
  )
}

/** AI 還沒開口：ChatGPT 一顆會呼吸的點，Claude 的火花，Gemini 轉圈的星星。slow：這句有寫想了多久 */
function Waiting({ brand, slow }: { brand: Brand; slow: boolean }) {
  return (
    <div className="reply waiting" role="status" aria-label={`${INFO[brand].name} 正在想`}>
      {brand === 'gemini' ? (
        <span className="who orbit">
          <Logo brand="gemini" plain />
        </span>
      ) : brand === 'claude' ? (
        <Logo brand="claude" className="spark on" />
      ) : slow ? (
        <span className="shine">{INFO.gpt.busy}</span>
      ) : (
        <span className="dot" />
      )}
    </div>
  )
}

function Composer({
  brand,
  form,
  value,
  pic,
  readOnly,
  placeholder,
  label,
  model,
  action,
  onDraft,
  onPic,
  onSend,
  onStop,
}: {
  brand: Brand
  form: Form
  value: string
  pic: string | null
  /** 重播的時候字是自己跑的 */
  readOnly: boolean
  placeholder: string
  label: string
  model: ReactNode
  action: 'send' | 'stop' | 'voice'
  onDraft: (text: string) => void
  onPic: (file: File | null) => void
  onSend: () => void
  onStop: () => void
}) {
  const area = useRef<HTMLTextAreaElement>(null)
  const file = useRef<HTMLInputElement>(null)
  // 有幾行就多高。ChatGPT 只有一行時按鈕在左右兩邊，打到第二行才把按鈕排到下面；清空才變回來，不然會跳來跳去
  useLayoutEffect(() => {
    const el = area.current
    const box = el?.parentElement
    if (!el || !box) return
    const fit = () => {
      el.style.height = '0'
      let need = el.scrollHeight
      // Firefox 剛放進頁面的輸入框，第一次量到的是 0，再量一次才對
      if (!need) need = el.scrollHeight
      el.style.height = need ? `${need}px` : 'auto'
      return need
    }
    if (!value) box.removeAttribute('data-tall')
    if (fit() > 40 && !box.hasAttribute('data-tall')) {
      box.setAttribute('data-tall', '')
      fit()
    }
    el.scrollTop = el.scrollHeight
  }, [value, brand, form])

  function onKeyDown(e: KeyboardEvent) {
    // 別讓全站的快捷鍵以為沒有人在打字（事件穿出 shadow DOM 後，看起來像是按在外框上）
    if (e.key !== 'Escape') e.stopPropagation()
    // 選字時的 Enter 是確認選字；手機的 Enter 是換行，跟真的一樣
    if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing || e.keyCode === 229 || coarse) return
    e.preventDefault()
    if (action === 'send') onSend()
  }
  function onPaste(e: ClipboardEvent) {
    const found = imageFiles(e.clipboardData.files)[0]
    if (!found) return
    e.preventDefault()
    onPic(found)
  }

  return (
    <div className="box" onClick={(e) => e.target === e.currentTarget && area.current?.focus()}>
      {pic && (
        <div className="attached">
          <img src={pic} alt="要附的圖片" />
          <button type="button" aria-label="不附圖片了" onClick={() => onPic(null)}>
            <Icon brand="gpt" name="close" />
          </button>
        </div>
      )}
      <button type="button" className="add" aria-label="附一張圖片" title="附一張圖片" disabled={readOnly} onClick={() => file.current?.click()}>
        <Icon brand={brand} name="plus" />
      </button>
      <input
        ref={file}
        type="file"
        accept="image/*"
        hidden
        data-skip
        onChange={(e) => {
          onPic(e.target.files?.[0] ?? null)
          e.target.value = ''
          area.current?.focus()
        }}
      />
      {brand === 'gemini' && (
        <span className="tools" aria-hidden="true">
          <Icon brand="gemini" name="tools" />
          工具
        </span>
      )}
      <textarea
        ref={area}
        className="ask"
        rows={1}
        value={value}
        readOnly={readOnly}
        placeholder={placeholder}
        aria-label={label}
        maxLength={8000}
        onChange={(e) => onDraft(e.target.value)}
        onKeyDown={onKeyDown}
        onPaste={onPaste}
      />
      {model}
      <span className="mic" aria-hidden="true">
        <Icon brand={brand} name="mic" />
      </span>
      {action === 'voice' ? (
        <span className="go voice" aria-hidden="true">
          <Voice brand={brand} />
        </span>
      ) : (
        <button type="button" className={`go ${action}`} aria-label={action === 'send' ? '送出' : '停止'} onClick={action === 'send' ? onSend : onStop}>
          {action === 'send' ? <Icon brand={brand} name="send" /> : <span className="square" />}
        </button>
      )}
    </div>
  )
}
