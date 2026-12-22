// 每一項測驗的說明，和成績怎麼換算成 0～100 分。
// 分數的刻度是抓一般成年人的大概範圍（中間大約 50 分），不是正式的常模，好玩而已

export type TestId = 'reaction' | 'digits' | 'grid' | 'aim' | 'taps' | 'time' | 'stroop'
export type Test = {
  id: TestId
  name: string
  icon: string
  how: string
  unit: string
  /** 小的比較好 */
  low?: boolean
  /** 成績 → 分數的對照點，中間用直線接 */
  scale: [number, number][]
  digits?: number
  /** 規格表上的欄位名稱 */
  spec: string
}

export const TESTS: Test[] = [
  { id: 'reaction', name: '反應速度', icon: '⚡', how: '畫面變色就馬上按。做五次取中間的那一次。', unit: '毫秒', low: true, scale: [[150, 100], [200, 85], [250, 60], [300, 38], [400, 12], [600, 0]], spec: '觸控延遲' },
  { id: 'digits', name: '記數字', icon: '🔢', how: '記住出現的數字，消失之後打出來。每過一關多一位。', unit: '位', scale: [[3, 0], [5, 22], [7, 50], [9, 78], [11, 92], [14, 100]], spec: '暫存記憶體' },
  { id: 'grid', name: '記位置', icon: '🔲', how: '記住亮過的格子，全部點出來。錯三格就結束。', unit: '格', scale: [[3, 0], [5, 20], [8, 52], [11, 78], [14, 93], [18, 100]], spec: '顯示卡' },
  { id: 'aim', name: '準度', icon: '🎯', how: '一口氣點掉 20 個目標，看平均一個花多久。', unit: '毫秒', low: true, scale: [[280, 100], [400, 82], [520, 58], [700, 32], [1000, 8], [1400, 0]], spec: '滑鼠靈敏度' },
  { id: 'taps', name: '手速', icon: '👆', how: '五秒內能按幾下就按幾下。', unit: '下', scale: [[10, 0], [22, 22], [32, 50], [42, 78], [52, 94], [65, 100]], spec: '時脈' },
  { id: 'time', name: '時間感', icon: '⏳', how: '在心裡數 10 秒，覺得到了就按停。畫面不會顯示時間。', unit: '秒誤差', low: true, digits: 2, scale: [[0, 100], [0.2, 90], [0.6, 68], [1.2, 45], [2.5, 18], [5, 0]], spec: '石英震盪器' },
  { id: 'stroop', name: '別被字騙', icon: '🎨', how: '選字的「顏色」，不要管它寫什麼。20 題，答錯加一秒。', unit: '秒／題', low: true, digits: 2, scale: [[0.55, 100], [0.8, 82], [1.1, 55], [1.5, 30], [2.2, 8], [3, 0]], spec: '防詐騙模組' },
]

export type Scores = Partial<Record<TestId, number>>
export const isScores = (v: unknown): v is Scores => typeof v === 'object' && v !== null && !Array.isArray(v) && Object.entries(v).every(([k, n]) => TESTS.some((t) => t.id === k) && typeof n === 'number' && Number.isFinite(n))

export function points(test: Test, value: number): number {
  const s = test.scale
  if (value <= s[0][0]) return s[0][1]
  for (let i = 1; i < s.length; i++)
    if (value <= s[i][0]) {
      const [x0, y0] = s[i - 1]
      const [x1, y1] = s[i]
      return Math.round(y0 + ((y1 - y0) * (value - x0)) / (x1 - x0))
    }
  return s[s.length - 1][1]
}
export const better = (test: Test, a: number, b: number | undefined) => b === undefined || (test.low ? a < b : a > b)
export const show = (test: Test, value: number) => value.toLocaleString('zh-TW', { minimumFractionDigits: test.digits ?? 0, maximumFractionDigits: test.digits ?? 0 })

const REMARKS: Record<TestId, [string, string, string]> = {
  reaction: ['搶票專用機', '日常使用很順', '請先暖機'],
  digits: ['電話簿不用存', '記得住取餐號碼', '剛剛說到哪？'],
  grid: ['停車一次就找到', '大概知道車停在 B2', '車呢？'],
  aim: ['娃娃機天敵', '夾得到但會掉', '主要靠運氣'],
  taps: ['適合點餐機尖峰時段', '正常的手', '優雅，從容'],
  time: ['泡麵不用計時器', '泡麵稍微軟一點', '泡麵已經吸乾湯了'],
  stroop: ['假連結騙不到', '會多看兩眼', '建議家人代為保管提款卡'],
}
export const remark = (test: Test, score: number) => REMARKS[test.id][score >= 72 ? 0 : score >= 38 ? 1 : 2]

export function overall(scores: Scores): { score: number; name: string; note: string } | null {
  const list = TESTS.filter((t) => scores[t.id] !== undefined).map((t) => points(t, scores[t.id]!))
  if (list.length < TESTS.length) return null
  const score = Math.round(list.reduce((a, b) => a + b, 0) / list.length)
  const [name, note] = score >= 85 ? ['旗艦機', '發表會壓軸的那一台，記得多休息散熱。'] : score >= 70 ? ['高階機', '什麼都跑得動，只是下班後會自動省電。'] : score >= 50 ? ['中階機', '性價比最高，大家最愛用的款式。'] : score >= 32 ? ['實用機', '開機慢一點，但是很耐摔。'] : ['經典款', '復古風正流行，睡飽再測一次會差很多。']
  return { score, name, note }
}
