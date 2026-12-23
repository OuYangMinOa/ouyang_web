// 一個會自己一直做事的假 Claude Code。只管「現在演到哪裡」，不管畫面：
// Claude Code 那一幕開一個，Orca 那一幕同時開好幾個，元件用 useSession 訂閱
import { useEffect, useSyncExternalStore } from 'react'
import { freshRng } from '../../kit/random'
import { diffRows, type DiffRow } from '../code'
import { DONE_VERBS, PLAYLIST, taskFor, VERBS, type Step, type Task } from './script'

type Content =
  | { kind: 'user'; text: string }
  | { kind: 'say'; text: string }
  /** 搜尋和讀檔併成一行；now 是正在看的那個 */
  | { kind: 'look'; find: string[]; read: string[]; now: string }
  | { kind: 'bash'; command: string; lines: string[]; more: number }
  | { kind: 'edit'; path: string; rows: DiffRow[] }
  | { kind: 'write'; path: string; rows: DiffRow[]; total: number }
  /** 做完了（✻ Cooked for 1m 12s），花了幾秒 */
  | { kind: 'end'; text: string; seconds: number }
  /** 斜線指令的結果、被打斷 */
  | { kind: 'note'; lines: string[] }
export type Edit = Extract<Content, { kind: 'edit' | 'write' }>
/** 畫面上的一段。since 是開始的時間，還在跑的指令要顯示幾秒了 */
export type Block = Content & { id: number; state: 'run' | 'ok' | 'bad'; since: number }

export const MODES = ['edit', 'plan', 'bypass', 'ask'] as const
export type Mode = (typeof MODES)[number]

export type View = {
  blocks: readonly Block[]
  /** 正在忙：動詞、從什麼時候開始、每秒大約幾個 token、是不是在想；閒著是 null */
  busy: { verb: string; since: number; rate: number; thinking: boolean } | null
  plan: readonly { text: string; state: 'todo' | 'doing' | 'done' }[]
  /** 輸入框裡的字 */
  draft: string
  /** 輸入框裡灰色的建議，直接按 Enter 就送出 */
  hint: string
  /** 忙的時候送出的話，排隊等著 */
  queued: readonly string[]
  /** 等使用者准許的指令 */
  ask: { command: string; why: string } | null
  mode: Mode
  /** 對話還能塞多少（%），太少會自己壓縮 */
  room: number
  /** 現在（或剛才）在做的事 */
  title: string
  /** 上一件事做完的時間；從沒做完過是 0 */
  finished: number
  added: number
  removed: number
  /** 改過的檔案，舊的在前；對話壓縮掉了也還在 */
  edits: readonly Edit[]
}

/** 這一輪不演了：元件拆掉、使用者按了 Ctrl+C */
class Stopped extends Error {}

type Options = {
  /** 會自己演的任務，照順序輪流 */
  deck?: readonly Task[]
  /** 沒人打字時，隔幾毫秒自己打下一句 */
  idle?: number
  /** 開場先空等多久 */
  delay?: number
  mode?: Mode
  /** 一打開就已經做完幾個任務 */
  done?: number
  /** 開場馬上開始做下一個；false 是等人打字（或等 idle 到） */
  busy?: boolean
}

export type Session = ReturnType<typeof createSession>

/** 這一步做完之後畫面上的樣子；想事情、打勾沒有東西可看，是 null */
function outcome(step: Step): Content | null {
  if ('say' in step) return { kind: 'say', text: fill(step.say) }
  if ('bash' in step) return { kind: 'bash', command: step.bash, lines: fill(step.out).split('\n'), more: step.more ?? 0 }
  if ('edit' in step) return { kind: 'edit', path: step.edit, rows: diffRows(step.diff, step.at) }
  if ('write' in step) {
    const rows = step.code.replace(/\n$/, '').split('\n').map((text, i): DiffRow => ({ no: i + 1, kind: '+', text }))
    return { kind: 'write', path: step.write, rows, total: rows.length + (step.more ?? 0) }
  }
  return 'find' in step || 'read' in step ? { kind: 'look', find: step.find ?? [], read: step.read ?? [], now: '' } : null
}

export function createSession({ deck = PLAYLIST, idle = 6500, delay = 900, mode = 'edit', done = 0, busy = true }: Options = {}) {
  const rng = freshRng()
  const listeners = new Set<() => void>()
  let view: View = {
    blocks: [],
    busy: null,
    plan: [],
    draft: '',
    hint: deck[0].prompt,
    queued: [],
    ask: null,
    mode,
    room: 100,
    title: deck[0].prompt,
    finished: 0,
    added: 0,
    removed: 0,
    edits: [],
  }
  let nextId = 0
  let nextTask = 0
  /** 換一輪就加一，舊的那輪醒來發現號碼不對就收工 */
  let run = 0
  let speed = 1
  let opening = busy
  let touched = 0
  /** 在等使用者的時候，叫醒等待的那一輪 */
  let wake = () => {}
  let answer: ((yes: boolean) => void) | null = null

  function set(patch: Partial<View>) {
    view = { ...view, ...patch }
    for (const fn of listeners) fn()
  }
  function push(content: Content, state: Block['state'] = 'ok') {
    const id = nextId++
    set({ blocks: [...view.blocks, { ...content, id, state, since: Date.now() }].slice(-90) })
    return id
  }
  const change = (id: number, patch: Partial<Content> & { state?: Block['state'] }) => set({ blocks: view.blocks.map((b) => (b.id === id ? ({ ...b, ...patch } as Block) : b)) })

  async function sleep(ms: number, mine: number) {
    await new Promise((resolve) => setTimeout(resolve, ms / speed))
    if (mine !== run) throw new Stopped()
  }

  async function think(seconds: number, mine: number) {
    if (view.busy) set({ busy: { ...view.busy, thinking: true } })
    await sleep(seconds * 1000, mine)
    if (view.busy) set({ busy: { ...view.busy, thinking: false } })
  }

  const end = (seconds: number) => push({ kind: 'end', text: `${rng.pick(DONE_VERBS)} for ${duration(seconds)}`, seconds })

  /** 把做完的那一段放上去，順便算改了幾行 */
  function finish(content: Content, state: Block['state'] = 'ok') {
    push(content, state)
    if (content.kind !== 'edit' && content.kind !== 'write') return
    const more = content.kind === 'write' ? content.total - content.rows.length : 0
    set({
      added: view.added + more + content.rows.filter((r) => r.kind === '+').length,
      removed: view.removed + content.rows.filter((r) => r.kind === '-').length,
      edits: [...view.edits, content].slice(-40),
    })
  }

  /** 演一步。使用者不准的話回傳 false，後面就不演了 */
  async function play(step: Step, mine: number): Promise<boolean> {
    const result = outcome(step)
    if ('think' in step) await think(step.think, mine)
    else if ('plan' in step) {
      set({ plan: step.plan.map((text, i) => ({ text, state: i === 0 ? 'doing' : 'todo' })) })
      await sleep(700, mine)
    } else if ('tick' in step) {
      const at = view.plan.findIndex((p) => p.state === 'doing')
      set({ plan: view.plan.map((p, i) => (i === at ? { ...p, state: 'done' } : i === at + 1 ? { ...p, state: 'doing' } : p)) })
    } else if (result?.kind === 'say') {
      // 一次吐幾個字，像串流一樣
      const chars = [...result.text]
      const id = push({ kind: 'say', text: '' }, 'run')
      for (let i = 0; i < chars.length; ) {
        i += 1 + rng.int(4)
        change(id, { text: chars.slice(0, i).join('') })
        await sleep(rng.range(28, 90), mine)
      }
      change(id, { state: 'ok' })
    } else if (result?.kind === 'look') {
      const { find, read } = result
      const id = push({ kind: 'look', find: [], read: [], now: '' }, 'run')
      for (const [i, item] of [...find, ...read].entries()) {
        change(id, { find: find.slice(0, i + 1), read: read.slice(0, Math.max(0, i + 1 - find.length)), now: i < find.length ? `"${item}"` : item })
        await sleep(rng.range(500, 1300), mine)
      }
      change(id, { state: 'ok' })
    } else if ('bash' in step && result) {
      const id = push({ ...result, lines: [], more: 0 } as Content, 'run')
      if (step.ask && view.mode !== 'bypass' && !(await askFirst(step.bash, step.ask, mine))) {
        change(id, { state: 'bad' })
        push({ kind: 'note', lines: ['Interrupted · What should Claude do instead?'] })
        return false
      }
      await sleep((step.seconds ?? 1.2) * 1000 * rng.range(0.8, 1.2), mine)
      change(id, { ...result, state: step.fail ? 'bad' : 'ok' })
    } else if (result) {
      // 改檔案之前都要先想一下
      await think(rng.range(1.5, 3.5), mine)
      finish(result)
    }
    return true
  }

  /** 沒人回答就自己答應，不然畫面會停在這裡 */
  function askFirst(command: string, why: string, mine: number) {
    return new Promise<boolean>((resolve, reject) => {
      const timer = setTimeout(() => reply(true), 12_000)
      const reply = (yes: boolean) => {
        clearTimeout(timer)
        answer = null
        if (mine !== run) return reject(new Stopped())
        set({ ask: null })
        resolve(yes)
      }
      answer = reply
      set({ ask: { command, why } })
    })
  }

  async function perform(task: Task, mine: number) {
    const start = Date.now()
    push({ kind: 'user', text: task.prompt })
    set({ title: task.prompt, hint: '', plan: [], busy: { verb: rng.pick(VERBS), since: start, rate: rng.range(28, 90), thinking: false } })
    await sleep(rng.range(900, 1800), mine)
    for (const step of task.steps) {
      if (!(await play(step, mine))) break
      await sleep(rng.range(250, 900), mine)
      if (rng.chance(0.25) && view.busy) set({ busy: { ...view.busy, verb: rng.pick(VERBS) } })
    }
    end((Date.now() - start) / 1000)
    set({ busy: null, plan: [], finished: Date.now(), room: Math.max(0, view.room - 9 - rng.int(9)) })
    if (view.room < 12) await compact(mine)
  }

  async function compact(mine: number) {
    set({ busy: { verb: 'Compacting conversation', since: Date.now(), rate: 0, thinking: false } })
    await sleep(5200, mine)
    set({ blocks: [], busy: null, room: 86 })
    push({ kind: 'end', text: 'Conversation compacted (ctrl+o for history)', seconds: 5 })
  }

  /** 等下一句：使用者送出的優先；太久沒人動，就自己把建議的那句打進去 */
  async function nextPrompt(mine: number): Promise<string> {
    const wait = (ms: number) =>
      new Promise<void>((resolve, reject) => {
        const go = () => {
          clearTimeout(timer)
          wake = () => {}
          if (mine === run) resolve()
          else reject(new Stopped())
        }
        const timer = setTimeout(go, ms)
        wake = go
      })
    const hint = deck[nextTask % deck.length].prompt
    set({ hint })
    let since = Date.now()
    while (view.queued.length === 0) {
      await wait(200)
      since = Math.max(since, touched)
      // 字打到一半就不管了：再久一點就幫忙送出去，畫面才不會停在這裡
      if (view.draft && Date.now() - since > 20_000) {
        const text = view.draft
        set({ draft: '' })
        return text
      }
      if (view.draft || Date.now() - since < idle / speed) continue
      nextTask++
      const mark = touched
      for (let i = 1; i <= hint.length; i++) {
        set({ draft: hint.slice(0, i) })
        await wait(rng.range(50, 150) / speed)
        if (touched !== mark || view.queued.length > 0) break
      }
      if (view.draft !== hint || touched !== mark) continue
      await wait(350)
      if (touched !== mark) continue
      set({ draft: '' })
      return hint
    }
    const [first, ...rest] = view.queued
    set({ queued: rest })
    return first
  }

  async function loop(mine: number) {
    try {
      await sleep(delay, mine)
      if (opening && view.queued.length === 0) {
        opening = false
        await perform(deck[nextTask++ % deck.length], mine)
      }
      for (;;) {
        const prompt = await nextPrompt(mine)
        await perform(deck.find((t) => t.prompt === prompt) ?? taskFor(prompt), mine)
      }
    } catch (e) {
      if (!(e instanceof Stopped)) throw e
    }
  }

  const restart = () => void loop(++run)

  // 一打開就已經做了一陣子的樣子
  for (const task of deck.slice(0, done)) {
    push({ kind: 'user', text: task.prompt })
    for (const step of task.steps) {
      const result = outcome(step)
      if (result) finish(result, 'fail' in step && step.fail ? 'bad' : 'ok')
    }
    end(rng.range(40, 400))
    nextTask++
    set({ title: task.prompt, finished: Date.now() - rng.int(9) * 60_000, room: view.room - 14 })
  }

  function command(name: string) {
    const typed = push({ kind: 'user', text: name })
    if (name === '/clear') set({ blocks: view.blocks.filter((b) => b.id === typed), room: 100, plan: [] })
    push({ kind: 'note', lines: COMMAND_OUTPUT[name]?.(view) ?? [`Unknown command: ${name}`] })
    if (name === '/boss') speed = speed === 1 ? 3 : 1
    if (name === '/compact' && !view.busy) set({ room: 86 })
  }

  return {
    subscribe(fn: () => void) {
      listeners.add(fn)
      return () => {
        listeners.delete(fn)
      }
    },
    view: () => view,
    start: restart,
    stop() {
      run++
      wake()
      answer?.(false)
    },
    /** 輸入框的字改了 */
    type(draft: string) {
      touched = Date.now()
      set({ draft })
    },
    submit(text: string) {
      const prompt = text.trim() || view.hint
      touched = Date.now()
      set({ draft: '' })
      if (!prompt) return
      if (prompt.startsWith('/')) command(prompt.split(/\s/)[0])
      else if (prompt === view.hint) {
        nextTask++
        set({ queued: [...view.queued, prompt] })
      } else set({ queued: [...view.queued, prompt.slice(0, 300)] })
      wake()
    },
    answer: (yes: boolean) => answer?.(yes),
    /** 按上：把排隊的那句拿回來改，沒有的話拿出上一句 */
    recall() {
      const last = view.blocks.findLast((b) => b.kind === 'user')
      const draft = view.queued.length > 0 ? view.queued.join('\n') : last?.kind === 'user' ? last.text : ''
      touched = Date.now()
      if (draft) set({ draft, queued: [] })
    },
    nextMode: () => set({ mode: MODES[(MODES.indexOf(view.mode) + 1) % MODES.length] }),
    /** Ctrl+C：正在忙就停下來 */
    interrupt() {
      if (!view.busy) return false
      const running = view.blocks.map((b) => (b.state === 'run' ? { ...b, state: 'bad' as const } : b))
      set({ blocks: running, busy: null, plan: [], ask: null })
      push({ kind: 'note', lines: ['Interrupted · What should Claude do instead?'] })
      answer?.(false)
      touched = Date.now()
      restart()
      return true
    },
  }
}

export const useSession = (session: Session) => useSyncExternalStore(session.subscribe, session.view)

/** 只要其中一個值的時候用這個：串流時內容一秒變很多次，值沒變就不用重畫。pick 要回傳文字或數字 */
export const useSessionValue = <T extends string | number>(session: Session, pick: (view: View) => T) => useSyncExternalStore(session.subscribe, () => pick(session.view()))
export const statusOf = (view: View) => (view.ask ? 'ask' : view.busy ? 'busy' : 'done')

/** 元件在畫面上的時候讓它一直演 */
export function useRunning(session: Session) {
  useEffect(() => {
    session.start()
    return session.stop
  }, [session])
}

export function duration(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds))
  return s < 60 ? `${s}s` : s < 3600 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`
}

/** 劇本裡要看現在幾點才知道的句子 */
function fill(text: string): string {
  if (!text.includes('{')) return text
  const now = new Date()
  const left = 18 * 60 - (now.getHours() * 60 + now.getMinutes())
  const weekend = now.getDay() === 0 || now.getDay() === 6
  return text
    .replace('{now}', now.toLocaleString('zh-TW', { dateStyle: 'full', timeStyle: 'medium' }))
    .replace(
      '{offwork}',
      weekend ? '今天是週末，你為什麼在這裡？' : left <= 0 ? '已經過了下班時間。你現在做的事情叫做「貢獻」。' : `離六點還有 ${Math.floor(left / 60)} 小時 ${left % 60} 分鐘，大約可以再編譯 ${Math.ceil(left / 7)} 次。`,
    )
}

const COMMAND_OUTPUT: Record<string, (view: View) => string[]> = {
  '/boss': () => ['Boss mode toggled。畫面會跑快三倍，再打一次恢復。'],
  '/clear': () => ['(no content)'],
  '/compact': (v) => [v.busy ? '現在很忙，等一下再說。' : 'Compacted. 剛才的對話已經濃縮成一句：「差不多了」。'],
  '/cost': (v) => ['Total cost:            $0.00', 'Total duration (API):  0s', `Total code changes:    ${v.added} lines added, ${v.removed} lines removed`, 'Usage:                 全部都是演的'],
  '/doctor': () => ['Diagnostics', ' └ Currently running: pretend (2.1.355)', ' └ 老闆的位置: 未知', ' └ 咖啡: 不足', ' └ 真的有在工作: No'],
  '/help': (v) => ['打什麼都可以，我會很認真地演。試試：', ' └ 幫我寫週報、正式站好慢、我想下班、幫我加薪', ' └ 直接按 Enter 會送出灰色的建議', ` └ 現在的模式：${v.mode}，按 Shift+Tab 切換`],
  '/model': () => ['Set model to Opus 5.6 (default)。選哪個都一樣，這裡沒有真的模型。'],
}
