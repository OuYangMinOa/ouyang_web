// 「複製檔案」背後的假工作：對話框上每一個數字都從這裡算出來，沒有真的檔案。
// 流程跟真的一樣：探索項目 → 前面有快取很快 → 突然掉下來 → 最後卡在 99%
import type { Rng } from '../../kit/random'

const GB = 1024 ** 3
const MB = 1024 ** 2

/** 速度圖的寬度（真品的繪圖區就是 391 點），每一直條記一個速度 */
export const TRACE = 391

/** 跟 Windows 一樣的寫法：三位有效數字、後面直接捨去，滿 1000 就換下一個單位（1023 KB 會寫成 0.99 MB） */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${Math.floor(bytes)} 個位元組`
  const units = ['KB', 'MB', 'GB', 'TB']
  let value = bytes / 1024
  while (value >= 1000 && units.length > 1) {
    value /= 1024
    units.shift()
  }
  const digits = value >= 100 ? 0 : value >= 10 ? 1 : 2
  const scale = 10 ** digits
  return `${(Math.floor(value * scale) / scale).toFixed(digits)} ${units[0]}`
}

/** 剩餘時間的寫法也照 Windows；超過一天的部分它其實只會說「超過 1 天」 */
export function formatEta(seconds: number): string {
  if (seconds < 60) return `大約 ${Math.max(5, Math.ceil(seconds / 5) * 5)} 秒`
  const minutes = Math.round(seconds / 60)
  if (minutes < 60) return `大約 ${minutes} 分鐘`
  const hours = Math.floor(minutes / 60)
  if (hours >= 24) return '超過 1 天'
  const rest = Math.round((minutes % 60) / 5) * 5
  return rest > 0 && rest < 60 ? `大約 ${hours} 小時又 ${rest} 分鐘` : `大約 ${hours} 小時`
}

/** 真的算出來的時間之外，偶爾出現的 */
const WILD_ETA = ['大約 5 秒', '大約 5 秒', '超過 1 天', '大約 7 年', '大約 1 個下午', '計算中...', '大約到你下班', '大約 1 秒，這次是真的']

const ERRANDS = [
  { from: '下載', to: '桌面' },
  { from: '新增資料夾 (27)', to: '備份的備份' },
  { from: '桌面', to: '不要刪' },
  { from: '2019 尾牙照片', to: '隨身碟 (E:)' },
  { from: '客戶給的東西', to: '客戶給的東西 - 複製' },
  { from: '老電腦', to: '新電腦' },
  { from: '最終版', to: '真的最終版' },
]

const STEMS = [
  '最終版', '最終版_修改', '最終版_真的最終', '最終版_真的最終_給老闆', '會議記錄', '會議記錄_沒有結論', '報價單_v18', '報價單_v18_降價', '週報', '週報_跟上週一樣',
  '客戶說改回第一版', '不要刪', '先不要動', '未命名', '新文件', '備份的備份', '年度計畫', '年度計畫_其實是去年的', '尾牙節目表', '履歷_2026', '請假單', '加班費', '咖啡機說明書',
  '採購清單', '教育訓練', '需求規格書', '需求規格書_又改了', '專案時程', '專案時程_不可能', '團購', '午餐投票', '老闆的老闆要看的',
]
const KINDS = [
  { ext: 'docx', type: 'Microsoft Word 文件', max: 6 },
  { ext: 'xlsx', type: 'Microsoft Excel 工作表', max: 9 },
  { ext: 'pptx', type: 'Microsoft PowerPoint 簡報', max: 140 },
  { ext: 'pdf', type: 'PDF 檔案', max: 30 },
  { ext: 'jpg', type: 'JPG 檔案', max: 8 },
  { ext: 'psd', type: 'PSD 檔案', max: 900 },
  { ext: 'zip', type: '壓縮的 (zipped) 資料夾', max: 2600 },
  { ext: 'mp4', type: 'MP4 檔案', max: 3800 },
  { ext: 'txt', type: '文字文件', max: 0.02 },
] as const

export type FakeFile = { id: number; name: string; ext: string; type: string; size: number; date: Date }

export type CopyJob = {
  from: string
  to: string
  files: number
  bytes: number
  /** scan 探索項目、copy 複製中、clash 有同名的檔案、stop 正在取消、end 這一輪結束 */
  phase: 'scan' | 'copy' | 'clash' | 'stop' | 'end'
  /** 這個階段過了幾秒 */
  clock: number
  /** 0–1 */
  done: number
  speed: number
  /** 進度走到每一條直線時的速度；還沒走到的是 0 */
  trace: number[]
  peak: number
  eta: string
  file: FakeFile
  /** 剛複製好的幾個檔案，新的在前面，檔案總管要列出來 */
  recent: FakeFile[]
  clashes: number
}

/** 進度走到這裡時，會問同名的檔案怎麼辦 */
const CLASH_AT = [0.115, 0.47, 0.82]

export function createCopy(rng: Rng, nth: number) {
  let fileId = 0
  let last = ''
  const nextFile = (): FakeFile => {
    const kind = rng.pick(KINDS)
    let stem = rng.pick(STEMS)
    if (stem === last) stem = `${stem} (${2 + rng.int(8)})`
    last = stem
    return {
      id: fileId++,
      name: `${stem}.${kind.ext}`,
      ext: kind.ext,
      type: kind.type,
      size: kind.max * MB * (0.05 + rng.next() ** 2 * 0.95),
      date: new Date(Date.now() - rng.next() ** 3 * 400 * 86_400_000),
    }
  }

  const job: CopyJob = {
    ...ERRANDS[nth % ERRANDS.length],
    files: 0,
    bytes: 0,
    phase: 'scan',
    clock: 0,
    done: 0,
    speed: 0,
    trace: Array<number>(TRACE).fill(0),
    peak: 0,
    eta: '計算中...',
    file: nextFile(),
    recent: Array.from({ length: 24 }, nextFile),
    clashes: 0,
  }
  const files = 3000 + rng.int(48_000)
  const bytes = (38 + rng.next() * 30) * GB
  const waiting = [...CLASH_AT]
  // 速度慢慢往目標靠近，目標過一陣子換一次，圖形才會有大起伏也有小抖動
  let goal = 0
  let goalFor = 0
  let etaFor = 0
  let fileFor = 0
  let resting = 0

  /** 進度到這裡時大概多快（MB/秒） */
  function pace(p: number): number {
    if (p < 0.16) return rng.range(400, 520)
    if (p < 0.9) return rng.chance(0.16) ? rng.range(18, 60) : rng.chance(0.2) ? rng.range(300, 380) : rng.range(130, 260)
    if (p < 0.97) return rng.range(30, 90)
    return p < 0.99 ? rng.range(3, 12) : 0
  }

  function estimate() {
    etaFor = rng.range(3, 9)
    if (job.speed < MB / 50) {
      job.eta = rng.pick(['大約 5 秒', '大約 5 秒', '計算中...'])
      return
    }
    if (rng.chance(0.24)) {
      job.eta = rng.pick(WILD_ETA)
      return
    }
    job.eta = formatEta(((job.bytes * (1 - job.done)) / job.speed) * rng.pick([0.05, 0.4, 0.8, 1, 1, 1.3, 6, 40]))
  }

  function advance(dt: number) {
    job.clock += dt
    if (job.phase === 'scan') {
      const p = Math.min(1, job.clock / 2.6)
      job.files = Math.floor(files * p ** 1.6)
      job.bytes = bytes * p ** 1.3
      if (p === 1) move('copy')
      return
    }
    if (job.phase === 'stop') {
      if (job.clock > 1.3) move('end')
      return
    }
    if (job.phase !== 'copy') return

    goalFor -= dt
    if (goalFor <= 0) {
      goal = pace(job.done) * MB
      goalFor = job.done < 0.16 ? rng.range(0.8, 2) : rng.range(1.5, 7)
    }
    // 真品的線是平滑的，只有一點點抖動
    job.speed += (goal - job.speed) * Math.min(1, dt * 0.7)
    job.speed = Math.max(0, job.speed * (1 + (rng.next() - 0.5) * 0.016))
    if (goal === 0 && job.speed < MB / 100) job.speed = 0
    job.peak = Math.max(job.peak, job.speed)

    const from = Math.floor(job.done * TRACE)
    job.done = Math.min(0.992, job.done + (job.speed * dt) / job.bytes)
    const to = Math.floor(job.done * TRACE)
    for (let i = from; i <= to; i++) job.trace[i] = job.speed

    fileFor -= dt
    if (fileFor <= 0 && job.speed > 0) {
      job.recent = [{ ...job.file, date: new Date() }, ...job.recent].slice(0, 40)
      job.file = nextFile()
      fileFor = rng.range(0.15, 1.6)
    }
    etaFor -= dt
    if (etaFor <= 0) estimate()

    if (waiting.length > 0 && job.done >= waiting[0]) {
      waiting.shift()
      job.clashes = 12 + rng.int(900)
      move('clash')
    }
    // 卡在 99% 一陣子才放人走
    if (job.speed === 0) resting += dt
    if (resting > 75) move('end')
  }

  function move(phase: CopyJob['phase']) {
    job.phase = phase
    job.clock = 0
    if (phase === 'copy' && job.eta !== '計算中...') etaFor = 0
  }

  return {
    job,
    /** 往前走 dt 秒 */
    advance,
    /** 選好同名的檔案怎麼處理，繼續複製 */
    answer: () => job.phase === 'clash' && move('copy'),
    cancel: () => job.phase !== 'end' && move('stop'),
  }
}

export type Copy = ReturnType<typeof createCopy>

// 顯示的百分比走到 99 就停住，所以剩下的量也以 0.99 當終點：最後會是「1 (0 個位元組)」，跟真的一樣氣人
const left = (job: CopyJob) => Math.max(0, 1 - job.done / 0.99)
export const bytesLeft = (job: CopyJob) => job.bytes * left(job)
/** 檔案有大有小，項目數跟大小不會剛好同一個比例 */
export const itemsLeft = (job: CopyJob) => Math.max(1, Math.round(job.files * left(job) ** 1.12))
