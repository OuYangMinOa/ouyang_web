import type { Rng } from '../kit/random'

/** 鍵盤上每個鍵：英文和注音 */
export const ROWS: [string, string][][] = [
  [['1', 'ㄅ'], ['2', 'ㄉ'], ['3', 'ˇ'], ['4', 'ˋ'], ['5', 'ㄓ'], ['6', 'ˊ'], ['7', '˙'], ['8', 'ㄚ'], ['9', 'ㄞ'], ['0', 'ㄢ'], ['-', 'ㄦ']],
  [['q', 'ㄆ'], ['w', 'ㄊ'], ['e', 'ㄍ'], ['r', 'ㄐ'], ['t', 'ㄔ'], ['y', 'ㄗ'], ['u', 'ㄧ'], ['i', 'ㄛ'], ['o', 'ㄟ'], ['p', 'ㄣ'], ['[', '「']],
  [['a', 'ㄇ'], ['s', 'ㄋ'], ['d', 'ㄎ'], ['f', 'ㄑ'], ['g', 'ㄕ'], ['h', 'ㄘ'], ['j', 'ㄨ'], ['k', 'ㄜ'], ['l', 'ㄠ'], [';', 'ㄤ'], ["'", '、']],
  [['z', 'ㄈ'], ['x', 'ㄌ'], ['c', 'ㄏ'], ['v', 'ㄒ'], ['b', 'ㄖ'], ['n', 'ㄙ'], ['m', 'ㄩ'], [',', 'ㄝ'], ['.', 'ㄡ'], ['/', 'ㄥ'], ['⏎', '⏎']],
]
export type Mood = 'walk' | 'sit' | 'zoom'
export const MOODS = [
  { value: 'walk', label: '路過', icon: '🐈' },
  { value: 'sit', label: '坐下來', icon: '🐱' },
  { value: 'zoom', label: '半夜暴衝', icon: '😼' },
] as const satisfies readonly { value: Mood; label: string; icon: string }[]

export type Press = { row: number; col: number; text: string }

/** 貓在鍵盤上走一趟會按到哪些鍵 */
export function stomp(mood: Mood, zhuyin: boolean, rng: Rng): Press[] {
  const press = (row: number, col: number): Press => {
    const key = ROWS[row][col]
    return { row, col, text: key[0] === '⏎' ? '\n' : key[zhuyin ? 1 : 0] }
  }
  const out: Press[] = []
  const hold = (row: number, col: number, n: number) => {
    for (let i = 0; i < n; i++) out.push(press(row, col))
  }
  if (mood === 'sit') {
    // 屁股一次壓住一兩個鍵，然後不走了
    const [row, col] = [1 + rng.int(3), 1 + rng.int(8)]
    hold(row, col, 2)
    for (let i = 0; i < 10 + rng.int(16); i++) out.push(press(row, rng.chance(0.86) ? col : col + 1))
    return out
  }
  const fast = mood === 'zoom'
  const right = rng.chance(0.5)
  let row = rng.int(4)
  const steps = fast ? 16 + rng.int(10) : 6 + rng.int(5)
  let col = right ? 0 : 10
  for (let i = 0; i < steps; i++) {
    hold(row, col, fast ? 1 : rng.chance(0.3) ? 4 + rng.int(7) : 1 + rng.int(3))
    // 後腳踩在隔壁的鍵上
    if (rng.chance(0.4)) hold(Math.min(3, row + 1), col, 1)
    row = Math.max(0, Math.min(3, row + rng.pick(fast ? [-2, -1, 0, 1, 2] : [-1, 0, 0, 1])))
    col += (right ? 1 : -1) * (fast ? 1 + rng.int(3) : 1 + rng.int(2))
    if (col < 0 || col > 10) {
      if (!fast) break
      col = rng.int(11)
    }
  }
  return out
}

export const MEANINGS = ['碗是空的，已經空了十分鐘。', '你坐在我的位子上。', '這封信寫得不好，我幫你改了。', '現在是摸我的時間。', '門打開。不要，關起來。再打開。', '我剛剛沒有把杯子推下去。', '樓下那隻狗昨天看了我一眼。', '螢幕上的游標動了，我要抓。', '這個東西很溫暖，是我的了。', '今天的會議我已經替你婉拒。', '我只是路過。', '凌晨四點見。']
export const LETTERS = [
  { value: 'boss', label: '給主管', text: '主管您好：附件是這個月的報告，再麻煩您過目，如果有問題請隨時跟我說。謝謝。' },
  { value: 'sorry', label: '道歉', text: '對不起，昨天是我不對。我已經想清楚了，以後不會再把你的布丁吃掉。' },
  { value: 'love', label: '告白', text: '其實我想跟你說這件事很久了。從第一次見面開始，我就覺得你很特別。' },
  { value: 'leave', label: '請假', text: '不好意思，我今天身體不太舒服，想請假一天，緊急的事情請打我手機。' },
] as const
