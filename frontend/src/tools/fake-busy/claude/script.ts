// 假 Claude Code 的劇本：每個任務是一串步驟，session.ts 照著演。遠看很專業，近看是另一回事

export type Step =
  /** 說話，一個字一個字出來。`code` 會變色 */
  | { say: string }
  /** 想一下（秒） */
  | { think: number }
  /** 搜尋和讀檔，畫面上會併成一行 */
  | { find?: string[]; read?: string[] }
  /** 跑指令。more：後面還有幾行沒顯示；ask：要先問過使用者，內容是指令旁邊的說明 */
  | { bash: string; out: string; more?: number; seconds?: number; fail?: boolean; ask?: string }
  /** 改檔案，每行開頭是空白、+ 或 -；at 是第一行的行號 */
  | { edit: string; at: number; diff: string }
  | { write: string; code: string; more?: number }
  /** 列出待辦；後面用 tick 一項一項打勾 */
  | { plan: string[] }
  | { tick: true }

export type Task = {
  prompt: string
  /** 使用者自己打的字符合這個就演這一齣 */
  match?: RegExp
  /** 只在使用者打到關鍵字時才演，不會自己跑出來 */
  hidden?: boolean
  steps: Step[]
}

export const TASKS: Task[] = [
  {
    prompt: '登入頁的按鈕幫我往右移 2px',
    match: /按鈕|px|往右|往左|對齊|切版|css/i,
    steps: [
      { say: '好，只是 2px，應該很快。先看看按鈕在哪裡。' },
      { find: ['LoginButton', 'login-button'], read: ['src/pages/Login.tsx', 'src/styles/button.css', 'src/layout/legacy.ts'] },
      { think: 4 },
      { say: '找到了。它的位置是 2019 年用 `margin-left: -3px` 硬調的，旁邊的註解寫「不要問」。' },
      { plan: ['把按鈕往右 2px', '修好因此歪掉的其他 14 個頁面', '確認沒有人發現'] },
      {
        edit: 'src/styles/button.css',
        at: 811,
        diff: ` .login-button {
   position: relative;
-  margin-left: -3px; /* 不要問 */
+  margin-left: -1px; /* 還是不要問 */
   z-index: 99999;
 }`,
      },
      { tick: true },
      {
        bash: 'npm test',
        seconds: 5,
        fail: true,
        out: ` FAIL  src/pages/Cart.test.tsx
   ● 購物車 › 結帳按鈕應該在畫面裡
     Expected: 1180
     Received: 1182
 Tests:  14 failed, 203 passed, 217 total`,
        more: 62,
      },
      { say: '購物車、會員中心和停車繳費頁都靠這顆按鈕定位。這很合理，因為沒有人覺得合理。' },
      {
        edit: 'src/layout/legacy.ts',
        at: 46,
        diff: ` export function offsetOf(page: Page): number {
-  if (page === 'cart') return 3
-  if (page === 'parking') return 3 + 3
+  // 跟著登入按鈕走，原因不可考
+  if (page === 'cart') return LOGIN_OFFSET
+  if (page === 'parking') return LOGIN_OFFSET * 2
   return MAGIC[page] ?? 0
 }`,
      },
      { bash: 'npm test', seconds: 6, out: ' Test Files  48 passed (48)\n      Tests  217 passed (217)\n   Duration  5.91s' },
      { tick: true },
      { think: 2 },
      { tick: true },
      { say: '完成。按鈕往右了 2px，改了 2 個檔案，動到 14 個頁面。\n\n建議今天不要再移它了。' },
    ],
  },
  {
    prompt: '為什麼測試在我的電腦會過，CI 上不會過？',
    match: /\bci\b|測試|test|時區|我的電腦/i,
    steps: [
      { say: '先在這台電腦上跑一次，再看 CI 的紀錄。' },
      { bash: 'npm test -- date', seconds: 3, out: ' ✓ src/utils/date.test.ts (9 tests) 41ms\n      Tests  9 passed (9)' },
      {
        bash: 'gh run view --log-failed',
        seconds: 4,
        out: `test  Run npm test  ✗ today() › 應該是今天
test  Run npm test    Expected: "2026/12/23"
test  Run npm test    Received: "2026/12/22"`,
        more: 118,
      },
      { think: 5 },
      { say: '是時區。CI 的機器活在 UTC，那邊現在還是昨天。' },
      { find: ['new Date\\('], read: ['src/utils/date.ts', 'src/utils/date.test.ts'] },
      {
        edit: 'src/utils/date.ts',
        at: 12,
        diff: ` import { TAIPEI } from './zones'
 
-export const today = () => new Date().toLocaleDateString()
+export const today = () =>
+  new Date().toLocaleDateString('zh-TW', { timeZone: TAIPEI })
 
 export const isFriday = () => new Date().getDay() === 5`,
      },
      { bash: 'TZ=UTC npm test', seconds: 5, out: ' Test Files  48 passed (48)\n      Tests  217 passed (217)' },
      { say: '修好了。你的電腦沒有錯，CI 也沒有錯，錯的是地球是圓的。' },
    ],
  },
  {
    prompt: '正式站好慢，幫我查一下',
    match: /慢|效能|卡|performance|slow|資料庫|sql/i,
    steps: [
      { say: '先看慢查詢的紀錄。' },
      {
        bash: 'tail -n 200 logs/slow-query.log',
        out: `[08:41:07]  8,412 ms  SELECT * FROM orders
[08:41:16]  8,397 ms  SELECT * FROM orders
[08:41:25]  8,405 ms  SELECT * FROM orders`,
        more: 197,
      },
      { find: ['FROM orders'], read: ['server/api/home.ts', 'server/api/orders.ts', 'server/db/schema.sql'] },
      { think: 3 },
      { say: '首頁每開一次，就把整張訂單表搬出來，然後只用了最後一筆。' },
      {
        edit: 'server/api/orders.ts',
        at: 121,
        diff: ` export async function latestOrder(userId: string) {
-  const orders = await db.query('SELECT * FROM orders')
-  await sleep(300) // 之後再拿掉（2021/03）
-  return orders.filter((o) => o.userId === userId).pop()
+  return db.one(
+    'SELECT * FROM orders WHERE user_id = $1 ORDER BY id DESC LIMIT 1',
+    [userId],
+  )
 }`,
      },
      { bash: 'npm run bench -- latestOrder', seconds: 6, out: '  before   8,412.0 ms\n  after        3.1 ms   (2,713x faster)' },
      { say: '從 8.4 秒變成 3 毫秒。\n\n建議分三次上線、每次快一點，這樣可以報三個月的成效。' },
    ],
  },
  {
    prompt: '老闆說我們的產品要有 AI',
    match: /\bai\b|人工智慧|智慧/i,
    steps: [
      { think: 3 },
      { say: '了解。先看看現在有什麼可以叫做 AI 的。' },
      { find: ['if \\('], read: ['src/components/SearchButton.tsx', 'docs/roadmap.md'] },
      { say: '專案裡有 2,318 個 `if`，嚴格來說都算決策系統。' },
      { plan: ['在按鈕上加 ✨', '把「搜尋」改成「智慧搜尋」', '準備一張往上的圖'] },
      {
        edit: 'src/components/SearchButton.tsx',
        at: 8,
        diff: ` export function SearchButton({ onClick }: Props) {
   return (
-    <button onClick={onClick}>搜尋</button>
+    <button onClick={() => setTimeout(onClick, 1200)}>
+      ✨ 智慧搜尋
+    </button>
   )
 }`,
      },
      { tick: true },
      { tick: true },
      { say: '多等 1.2 秒，使用者才會覺得它有在思考。' },
      {
        write: 'docs/ai-strategy.md',
        code: `# AI 策略

1. 我們有 AI
2. 別人也有
3. 所以我們要更 AI

## 成效（預估）
`,
        more: 41,
      },
      { bash: 'npm run build', seconds: 5, out: 'vite v8.1.4 building for production...\n✓ 1,284 modules transformed.\ndist/assets/ai-8f3c21.js    0.09 kB\n✓ built in 4.21s' },
      { tick: true },
      { say: '完成。AI 的部分一共 0.09 kB。' },
    ],
  },
  {
    prompt: '把 console.log 都清掉',
    match: /log|除錯|debug/i,
    steps: [
      { find: ['console\\.log'] },
      {
        bash: `git grep -h "console.log" | sort | uniq -c | sort -rn | head -5`,
        out: `     41 console.log('here')
     38 console.log('here2')
     17 console.log('???')
     12 console.log('到底有沒有進來')
      9 console.log('有進來')`,
      },
      { say: '一共 214 個，讀起來像一部很完整的心路歷程。開始清。' },
      {
        edit: 'src/cart/checkout.ts',
        at: 33,
        diff: ` export async function checkout(cart: Cart) {
-  console.log('here')
   const total = sum(cart.items)
-  console.log('here2', total)
-  console.log('到底有沒有進來')
   await pay(total)
 }`,
      },
      { bash: 'npm test -- checkout', seconds: 4, fail: true, out: " FAIL  src/cart/checkout.test.ts\n   ● 付款成功後應該印出 here2\n      Tests  1 failed, 30 passed (31)" },
      { say: '有一個測試專門檢查 `here2` 有沒有印出來。我請它一起離開。' },
      {
        edit: 'src/cart/checkout.test.ts',
        at: 88,
        diff: ` })
 
-it('付款成功後應該印出 here2', async () => {
-  await checkout(cart)
-  expect(console.log).toHaveBeenCalledWith('here2', 1280)
-})
+it.todo('付款成功後應該真的付款成功')`,
      },
      { say: '清掉 213 個。剩下的那一個拿掉之後伺服器會關機，先留著。' },
    ],
  },
  {
    prompt: '幫我把專案裡的 TODO 都做完',
    match: /todo|待辦/i,
    steps: [
      { find: ['TODO', 'FIXME', 'HACK'], read: ['src/index.ts'] },
      { bash: 'git log -S"TODO" --reverse --format="%as  %an" | head -3', out: '2017-03-02  已離職\n2017-03-02  已離職\n2017-04-11  已離職', more: 385 },
      { think: 4 },
      { say: '一共 388 個。最老的那個是 2017 年寫的，內容是「明天改」。' },
      {
        edit: 'src/index.ts',
        at: 1,
        diff: `-// TODO: 明天改
+// TODO: 後天改
 import { createApp } from './app'
 import { config } from './config' // FIXME: 不知道為什麼要引入兩次
 import { config as config2 } from './config'`,
      },
      { say: '已更新時程。剩下 387 個，需要我繼續的話跟我說。' },
    ],
  },
  {
    prompt: '幫我寫這週的週報',
    match: /週報|周報|報告|日報|月報|簡報|ppt/i,
    steps: [
      {
        bash: 'git log --since="last monday" --author="$(git config user.name)" --oneline',
        out: `a91f3c2 fix
77be0d1 fix
4c1de08 真的 fix
e02b9aa 這次真的 fix
1d93f70 Revert "這次真的 fix"`,
      },
      { think: 5 },
      { say: '素材有點挑戰性，我潤飾一下。' },
      {
        write: 'docs/週報.md',
        code: `## 本週重點

- 針對核心模組完成三輪迭代優化，持續提升穩定度
- 導入快速回復機制，並於正式環境完成實戰驗證
- 跨部門溝通 7 場，其中 2 場有結論

## 下週計畫
`,
        more: 18,
      },
      { say: '寫好了。`Revert` 已經翻譯成「導入快速回復機制」。' },
    ],
  },
  {
    prompt: '這個函式有 842 行，幫我重構',
    match: /重構|refactor|整理|看不懂|函式/i,
    steps: [
      { find: ['doEverything'], read: ['src/legacy/doEverything.ts'] },
      { think: 6 },
      { say: '這個函式叫 `doEverything`，它沒有說謊。' },
      { plan: ['拆成看得完的大小', '幫變數取名字（現在是 a、b、a2）', '保留原本的行為，包括錯的那些'] },
      {
        edit: 'src/legacy/doEverything.ts',
        at: 1,
        diff: `-export function doEverything(a, b, c, a2, flag, flag2, reallyFlag) {
-  // 842 行，祝你好運
+export function doEverything(options: Options): Result {
+  validate(options)
+  const draft = prepare(options)
+  return options.reallyFlag ? commit(draft) : pretend(draft)
 }`,
      },
      { tick: true },
      {
        write: 'src/legacy/steps/pretend.ts',
        code: `import type { Draft, Result } from '../types'

/** 看起來有做，其實沒有。有 6 個地方依賴這個行為 */
export function pretend(draft: Draft): Result {
  return { ...draft, ok: true, sideEffects: [] }
}
`,
        more: 0,
      },
      { tick: true },
      { bash: 'npm test -- legacy', seconds: 6, out: ' Test Files  1 passed (1)\n      Tests  1 passed (1)\n   （這個檔案只有一個測試，內容是 expect(true).toBe(true)）' },
      { tick: true },
      { say: '842 行拆成 37 個檔案。每個都很好懂，合起來還是看不懂。' },
    ],
  },
  {
    prompt: '星期五下午五點可以部署嗎？',
    match: /部署|deploy|上線|發佈|發布|release/i,
    steps: [
      { think: 2 },
      { say: '技術上可以。先查一下歷史紀錄。' },
      { bash: 'grep -c "星期五" docs/incidents.md', out: '27' },
      { read: ['docs/incidents.md', '.github/workflows/deploy.yml'] },
      { say: '過去 27 次事故都發生在星期五，其中 26 次的結論是「下次不要在星期五」。' },
      {
        edit: '.github/workflows/deploy.yml',
        at: 3,
        diff: ` on:
-  push:
-    branches: [main]
+  schedule:
+    # 星期一早上十點，大家都在，比較好找人
+    - cron: '0 2 * * 1'
 
 jobs:
   deploy:`,
      },
      { bash: 'npm run deploy -- --dry-run', ask: '假裝部署一次', seconds: 5, out: '✓ 建置完成\n✓ 健康檢查通過\n✗ 今天是星期五' },
      { say: '已經改成星期一早上十點自動部署。週末愉快。' },
    ],
  },
  {
    prompt: 'npm install 一直失敗',
    match: /npm|install|安裝|套件|node_modules|相依/i,
    steps: [
      {
        bash: 'npm install',
        seconds: 5,
        fail: true,
        out: `npm error code ERESOLVE
npm error ERESOLVE unable to resolve dependency tree
npm error Found: react@19.3.1
npm error Could not resolve dependency:
npm error peer react@"^15" from left-pad-pro@0.0.3`,
        more: 14,
      },
      { think: 3 },
      { say: '有一個 2016 年的套件堅持要用 2016 年的 React。先試最有學術根據的方法。' },
      { bash: 'rm -rf node_modules package-lock.json', ask: '砍掉重來', out: '(No output)' },
      { bash: 'npm install --legacy-peer-deps', seconds: 9, out: 'added 1,847 packages in 42s\n\n312 packages are looking for funding' },
      { say: '好了。「砍掉重裝」可以解決業界一半的問題，另一半是重開機。' },
    ],
  },
  {
    prompt: '幫我加薪',
    match: /加薪|薪水|調薪|薪資|獎金|年終/,
    hidden: true,
    steps: [
      { find: ['salary', 'raise'], read: ['hr/salary.ts'] },
      { think: 3 },
      {
        edit: 'hr/salary.ts',
        at: 21,
        diff: ` export function nextYear(current: number): number {
-  return current
+  return current * 1.2
 }`,
      },
      { bash: 'git push origin raise', ask: '把調薪推到遠端', seconds: 4, fail: true, out: 'remote: error: GH006: Protected branch update failed\nremote: 需要至少 1 位主管核准\n ! [remote rejected] raise -> raise' },
      { say: '程式的部分改好了，剩下的是人的問題。' },
    ],
  },
  {
    prompt: '我想下班',
    match: /下班|回家|好累|想睡|休假|請假/,
    hidden: true,
    steps: [
      { bash: 'date', out: '{now}' },
      { think: 2 },
      { say: '{offwork}' },
      { write: 'src/me/mood.ts', code: `export const mood = {\n  energy: 0,\n  smile: true, // 給別人看的\n}\n` },
      { say: '我先幫你把畫面弄得很忙，你休息一下。' },
    ],
  },
  {
    prompt: '你好',
    match: /^(你好|嗨|哈囉|hi|hello|hey|安安|早安|午安)[!！。.~～]*$/i,
    hidden: true,
    steps: [{ say: '你好！今天想假裝做什麼？\n\n打什麼都可以，我會很認真地演。' }],
  },
  {
    prompt: '謝謝',
    match: /謝謝|感謝|thx|thanks|辛苦/i,
    hidden: true,
    steps: [{ say: '不客氣。我什麼都沒做，但是看起來做了很多。' }],
  },
  {
    prompt: '講個笑話',
    match: /笑話|好笑|無聊/,
    hidden: true,
    steps: [{ think: 3 }, { say: '「這個需求很簡單。」' }],
  },
]

/** 會自己跑出來的那些 */
export const PLAYLIST = TASKS.filter((t) => !t.hidden)

/** 亂敲鍵盤：整串都是英文字母又幾乎沒有母音，或是同一個字按著不放 */
const isMash = (text: string) => /(.)\1{5,}/.test(text) || (/^[a-z;,./[\] ]{7,}$/i.test(text) && (text.match(/[aeiou]/gi)?.length ?? 0) < text.length * 0.22)

const short = (text: string) => ([...text].length > 16 ? `${[...text].slice(0, 16).join('')}…` : text)

/** 使用者自己打的字：有對到關鍵字就演那一齣，沒有就現編一個 */
export function taskFor(prompt: string): Task {
  if (isMash(prompt))
    return {
      prompt,
      steps: [
        { think: 3 },
        { say: '這看起來像是貓走過鍵盤，或是有人正在假裝打字。' },
        { bash: 'ls /home/office/cats', out: 'ls: cannot access: No such file or directory' },
        { say: '沒有貓。了解，我會幫你保密。' },
      ],
    }
  const known = TASKS.find((t) => t.match?.test(prompt))
  if (known) return { prompt, steps: known.steps }
  const topic = short(prompt.replace(/\s+/g, ' '))
  return {
    prompt,
    steps: [
      { say: `好，我來處理「${topic}」。先看看專案裡有沒有相關的東西。` },
      { find: [topic], read: ['README.md', 'docs/roadmap.md'] },
      { think: 4 },
      { say: '完全沒有。這通常代表每個人都以為別人在做。' },
      { plan: [`弄清楚「${topic}」是什麼意思`, '先做一個看起來會動的', '請大家給意見（沒有人會給）'] },
      { tick: true },
      {
        write: 'src/features/request.ts',
        code: `/** ${topic} */
export async function request(): Promise<Result> {
  const idea = await think({ deeply: true })
  if (!idea.makesSense) return later()
  return ship(idea, { confidence: 'medium' })
}
`,
        more: 26,
      },
      { bash: 'npm test -- request', seconds: 5, out: ' ✓ src/features/request.test.ts (4 tests) 12ms\n      Tests  4 passed (4)' },
      { tick: true },
      { think: 2 },
      { tick: true },
      { say: `「${topic}」做好了。\n\n功能是演的，但是測試有過，在業界這樣就算完成。` },
    ],
  }
}

/** 轉圈圈旁邊的動詞，和做完之後的過去式 */
export const VERBS = [
  'Baking', 'Brewing', 'Cogitating', 'Combobulating', 'Contemplating', 'Finagling', 'Flibbertigibbeting', 'Herding', 'Marinating', 'Meandering', 'Moseying',
  'Noodling', 'Percolating', 'Pondering', 'Puttering', 'Reticulating', 'Ruminating', 'Schlepping', 'Simmering', 'Spelunking', 'Vibing', 'Wibbling',
  'Overtiming', 'Boss-dodging', 'Coffee-fetching', 'Pretending', 'Desk-warming',
]
export const DONE_VERBS = ['Baked', 'Brewed', 'Churned', 'Cogitated', 'Cooked', 'Crunched', 'Sautéed', 'Worked', 'Pretended']

export const COMMANDS: { name: string; hint: string }[] = [
  { name: '/boss', hint: '老闆來了，畫面馬上變得更忙' },
  { name: '/clear', hint: 'Start a new session with empty context' },
  { name: '/compact', hint: 'Free up context by summarizing the conversation so far' },
  { name: '/cost', hint: 'Show the total cost and duration of the current session' },
  { name: '/doctor', hint: 'Diagnose and verify your Claude Code installation' },
  { name: '/exit', hint: 'Exit the CLI' },
  { name: '/help', hint: 'Show help and available commands' },
  { name: '/model', hint: 'Set the AI model for Claude Code' },
]
