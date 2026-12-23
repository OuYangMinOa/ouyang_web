// 假 Orca 裡的專案、工作樹、機器人和開發伺服器的紀錄
import { createSession, type Session } from '../claude/session'
import { PLAYLIST, type Task } from '../claude/script'

export type AgentKind = 'claude' | 'duck' | 'intern'
export type Agent = { id: string; kind: AgentKind; model: string; session: Session }
export type Worktree = { id: string; project: string; name: string; branch: string; agents: Agent[]; /** 剛按下新增，還在準備 */ creating?: boolean }
export type Bot = { id: string; name: string; /** 清單上的那一行 */ line: string; ago: string; session: Session }

const MODELS: Record<AgentKind, string> = { claude: 'opus-5.6', duck: 'rubber-duck-1', intern: 'intern-mini' }
let nextId = 0

/** 從第 from 個任務開始輪流做，每個代理做的事才不會一樣 */
const deckFrom = (from: number) => [...PLAYLIST.slice(from), ...PLAYLIST.slice(0, from)]
const agent = (kind: AgentKind, from: number, options: Parameters<typeof createSession>[0] = {}): Agent => ({
  id: `agent-${nextId++}`,
  kind,
  model: MODELS[kind],
  session: createSession({ deck: deckFrom(from), mode: 'bypass', idle: 9000, ...options }),
})
const tree = (project: string, name: string, branch: string, agents: Agent[]): Worktree => ({ id: `tree-${nextId++}`, project, name, branch, agents })

export const PROJECTS = ['final-final-v3', '公司內網（別動）']
export const createWorktrees = (): Worktree[] => [
  tree(PROJECTS[0], '按鈕右移 2px', 'fix/button-2px', [agent('claude', 7, { done: 1 }), agent('duck', 5, { done: 1, delay: 5000 })]),
  tree(PROJECTS[0], '讓 CI 變綠', 'fix/ci-timezone', [agent('claude', 1, { delay: 2600 })]),
  tree(PROJECTS[1], '首頁少等 8 秒', 'perf/slow-query', [agent('claude', 2, { done: 1, delay: 1500 }), agent('intern', 4, { done: 1, busy: false, idle: 60_000 })]),
]

/** 按 + 或過一陣子自己多出來的工作樹 */
const EXTRA: [name: string, branch: string, task: number][] = [
  ['產品要有 AI', 'feature/add-sparkles', 3],
  ['清掉 console.log', 'chore/remove-here2', 4],
  ['這週的週報', 'docs/weekly-report', 6],
  ['把 TODO 做完', 'chore/tomorrow', 5],
  ['星期五不要部署', 'ops/no-friday', 8],
  ['重灌 node_modules', 'chore/reinstall', 9],
]
export function createWorktree(nth: number): Worktree {
  const [name, branch, task] = EXTRA[nth % EXTRA.length]
  return { ...tree(PROJECTS[nth % 3 === 2 ? 1 : 0], name, branch, [agent('claude', task, { delay: 300 })]), creating: true }
}

const talk = (prompt: string, read: string[], say: string): Task => ({ prompt, steps: [{ read }, { say }] })
const bot = (id: string, name: string, line: string, ago: string, task: Task, busy = false): Bot => ({
  id,
  name,
  line,
  ago,
  // 只聊過一次，之後等使用者找它；busy 的那幾個還在做
  session: createSession({ deck: busy ? [task, ...PLAYLIST] : [task], done: busy ? 0 : 1, busy, idle: busy ? 20_000 : Infinity, mode: 'bypass' }),
})
export const createBots = (): Bot[] => [
  bot(
    'fish',
    '摸魚 Bot',
    '4 件事剩 1 件',
    '1m',
    talk('今天有什麼要做的？', ['calendar.ics', 'inbox/*.eml'], '有 4 件事，其中 3 件放到明天會自動消失。\n\n剩下的那件我先標成「進行中」，狀態看起來很好。'),
  ),
  bot(
    'owl',
    '審查 Bot',
    '正在審查 PR #418',
    '1m',
    {
      prompt: '幫我看一下 PR #418',
      steps: [
        { read: ['pr/418.diff', 'src/checkout/total.ts', 'src/checkout/promo.ts', 'src/checkout/everything-else.ts'] },
        { think: 6 },
        { say: '一共改了 37 個檔案、2,048 行，標題是「小修改」。' },
        { bash: 'gh pr checks 418', out: 'build   pass  1m12s\ntest    pass  3m40s\nvibes   fail  0s', seconds: 5 },
        { think: 5 },
        { say: '我的意見：`LGTM`。\n\n（十行的 PR 我會找出十個問題，兩千行的 PR 我覺得沒有問題。）' },
      ],
    },
    true,
  ),
  bot('riceball', '值班 Bot', '錯誤恢復正常了', '6m', talk('昨晚有發生什麼事嗎？', ['logs/2026-12-23.log'], '03:12 伺服器掛了，03:13 自己好了。\n\n我沒有動它，它也沒有解釋。')),
  bot(
    'bubble',
    '會議 Bot',
    '已婉拒 3 場會議',
    '12m',
    talk('下午那場會可以不要去嗎？', ['meetings/下午.md'], '查過了，那場會議的目的是決定下一場會議的時間。\n\n我派了一個會點頭的 Bot 代替你。'),
  ),
  bot('book', '文件 Bot', '更新了安裝說明', '2h', talk('說明文件有更新嗎？', ['docs/README.md', 'docs/安裝說明.md'], '有。「即將推出」改成「即將推出（2027）」。\n\n安裝說明的第 3 步是「問學長」，學長離職了，我改成「祝你好運」。')),
]

export type ServerLine = { id: number; kind: '' | 'ok' | 'warn' | 'dim' | 'bad'; text: string }
export const SERVER_START: Omit<ServerLine, 'id'>[] = [
  { kind: 'warn', text: '▲ Almost.js 16.2.1 (Turbo)' },
  { kind: 'dim', text: '- Local:    http://localhost:3000' },
  { kind: 'dim', text: '- Network:  找不到，但是可以用' },
  { kind: 'ok', text: '✓ Ready in 731ms' },
]
/** 狀態碼都是真的 */
export const REQUESTS = [
  'GET /login 200',
  'GET /checkout 200',
  'GET /api/cart 200',
  'GET /api/salary 304  Not Modified',
  'GET /api/raise 501  Not Implemented',
  'GET /api/coffee 418  I’m a teapot',
  'POST /api/meeting 429  Too Many Requests',
  'GET /api/holiday 410  Gone',
  'GET /api/budget 402  Payment Required',
  'GET /weekend 307  → /overtime',
  'GET /api/boss 503  Service Unavailable',
  'GET /api/deadline 408  Request Timeout',
  'GET /lunch 206  Partial Content',
  'POST /api/idea 202  Accepted',
  'GET /api/reason 204  No Content',
  'PATCH /api/requirements 409  Conflict',
  'DELETE /api/monday 403  Forbidden',
  'GET /favicon.ico 404  Not Found',
]
