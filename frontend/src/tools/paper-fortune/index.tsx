import { useEffect, useRef, useState } from 'react'
import { hiss } from '../kit/audio'
import { cssColor, newCanvas, reducedMotion } from '../kit/canvas'
import { fitText } from '../kit/draw'
import { Chips, ImageButtons } from '../kit/ui'
import { useStored } from '../kit/store'
import './paper-fortune.css'

const DIRECTIONS = ['東', '南', '西', '北'] as const

/** 每個方位兩句：開合奇數次一句、偶數次一句，照東南西北的順序 */
const PRESETS: { value: string; label: string; texts: string[] }[] = [
  { value: 'kid', label: '🎒 國小版', texts: ['你是豬', '你會變有錢', '你偷偷喜歡同學', '你是大美女／大帥哥', '下課請大家吃糖', '考試一百分', '你昨天有尿床', '你是全班最聰明的'] },
  { value: 'lunch', label: '🍱 午餐吃什麼', texts: ['便當', '牛肉麵', '水餃', '火鍋', '早餐店', '健康餐（認真的嗎）', '壽司', '昨天的剩菜'] },
  { value: 'dare', label: '🎤 大冒險', texts: ['唱一首兒歌', '模仿一種動物', '說出最近的糗事', '打電話跟媽媽說我愛你', '做十個深蹲', '用左手寫自己的名字', '讚美右邊的人三句', '這次免費，過關'] },
  { value: 'chore', label: '🧹 誰做家事', texts: ['洗碗', '倒垃圾', '掃地', '你休息，別人做', '曬衣服', '刷馬桶', '買飲料給大家', '摸貓十分鐘'] },
  { value: 'office', label: '💼 上班族', texts: ['今天準時下班', '再開一個會', '老闆請喝飲料', '客戶說要改', '發票中兩百', '印表機卡紙', '有人幫你訂便當', '系統說密碼過期'] },
]

const isTexts = (v: unknown): v is string[] => Array.isArray(v) && v.length === 8 && v.every((t) => typeof t === 'string')

/** 0 合起來、1 左右張開、2 上下張開 */
type Pose = 0 | 1 | 2

export default function PaperFortune() {
  const [texts, setTexts] = useStored('tools:paper-fortune:texts', PRESETS[0].texts, isTexts)
  const [direction, setDirection] = useState(0)
  const [times, setTimes] = useState(7)
  const [pose, setPose] = useState<Pose>(0)
  const [left, setLeft] = useState(0)
  const [answer, setAnswer] = useState<string | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])

  function play() {
    setAnswer(null)
    const pace = reducedMotion() ? 60 : Math.max(170, 380 - times * 12)
    const step = (n: number) => {
      setLeft(times - n)
      setPose(n % 2 ? 1 : 2)
      hiss({ filter: 'highpass', freq: 3200, release: 0.07, volume: 0.1 })
      timer.current = setTimeout(() => {
        if (n < times) step(n + 1)
        else setAnswer(texts[direction * 2 + (times % 2 ? 0 : 1)])
      }, pace)
    }
    clearTimeout(timer.current)
    step(1)
  }

  const playing = left > 0
  return (
    <div className="kit">
      <div className="kit-split even">
        <div className="kit-col">
          <Paper pose={pose} direction={direction} texts={texts} open={answer !== null} />
          <p className="paper-answer" role="status">
            {answer !== null ? (
              <>
                {DIRECTIONS[direction]}邊 {times} 下：<strong>{answer || '（空白）'}</strong>
              </>
            ) : playing ? (
              `還有 ${left} 下`
            ) : (
              '東南西北，你要哪一邊？幾下？'
            )}
          </p>
        </div>
        <div className="kit-col">
          <Chips label="方位" value={String(direction)} options={DIRECTIONS.map((d, i) => ({ value: String(i), label: d }))} onPick={(v) => setDirection(Number(v))} />
          <div className="paper-times" role="group" aria-label="幾下">
            {Array.from({ length: 12 }, (_, i) => i + 1).map((n) => (
              <button key={n} type="button" className={n === times ? 'active' : ''} aria-pressed={n === times} onClick={() => setTimes(n)}>
                {n}
              </button>
            ))}
          </div>
          <button type="button" disabled={playing} onClick={play}>
            {DIRECTIONS[direction]}邊 {times} 下
          </button>
        </div>
      </div>

      <section className="kit-col">
        <h2>裡面寫什麼</h2>
        <Chips label="題目" options={PRESETS} onPick={(v) => setTexts(PRESETS.find((p) => p.value === v)!.texts)} />
        <div className="paper-texts">
          {texts.map((t, i) => (
            <label key={i}>
              {DIRECTIONS[i >> 1]}・{i % 2 ? '雙數下' : '單數下'}
              <input value={t} maxLength={16} onChange={(e) => setTexts(texts.with(i, e.target.value))} />
            </label>
          ))}
        </div>
      </section>

      <section className="kit-col">
        <h2>印出來摺</h2>
        <ol className="paper-steps">
          <li>下載圖片，印在 A4 上，沿著最外面的方框剪下正方形。</li>
          <li>有字的那面朝下，四個角往中心點摺。</li>
          <li>整張翻面，四個角再往中心點摺一次。</li>
          <li>對摺壓出摺痕，手指伸進四個口袋，撐開就完成了。</li>
        </ol>
        <ImageButtons render={() => template(texts)} name="東南西北" />
      </section>
    </div>
  )
}

/** 正上方看下去的樣子：四個口袋，張開時露出裡面的字 */
function Paper({ pose, direction, texts, open }: { pose: Pose; direction: number; texts: string[]; open: boolean }) {
  // 四個口袋的位置：東南西北放在右上、右下、左下、左上
  const spots = [
    { x: 1, y: -1 },
    { x: 1, y: 1 },
    { x: -1, y: 1 },
    { x: -1, y: -1 },
  ]
  const [dx, dy] = pose === 1 ? [30, 0] : pose === 2 ? [0, 30] : [0, 0]
  return (
    <svg viewBox="-130 -130 260 260" className="paper" role="img" aria-label="摺紙東南西北">
      {pose !== 0 && (
        <g className="paper-inside">
          <path d={pose === 1 ? 'M-34 -86 L34 -86 L34 86 L-34 86Z' : 'M-86 -34 L-86 34 L86 34 L86 -34Z'} />
          <path className="fold" d={pose === 1 ? 'M0 -86 V86 M-34 0 H34' : 'M-86 0 H86 M0 -34 V34'} />
        </g>
      )}
      {spots.map((s, i) => (
        <g key={i} className="paper-flap" style={{ transform: `translate(${s.x * dx}px, ${s.y * dy}px)` }}>
          <path d={`M0 0 L${s.x * 88} 0 L${s.x * 88} ${s.y * 88} L0 ${s.y * 88}Z`} className={i === direction ? 'on' : ''} />
          <path className="fold" d={`M0 0 L${s.x * 88} ${s.y * 88}`} />
          <text x={s.x * 46} y={s.y * 46}>
            {DIRECTIONS[i]}
          </text>
        </g>
      ))}
      {open && (
        <g className="paper-peek">
          <rect x="-112" y="-26" width="224" height="52" rx="8" />
          <text>{texts[direction * 2 + (pose === 1 ? 0 : 1)] || '（空白）'}</text>
        </g>
      )}
    </svg>
  )
}

/**
 * 列印用的展開圖。正方形的紙邊長 S，摺完之後：四個角的 S/4 方格是外面的口袋（東南西北），
 * 它旁邊的兩個三角形是撐開時看到的內面。
 */
function template(texts: string[]): HTMLCanvasElement {
  const S = 2000
  const M = 60
  const q = S / 4
  const { canvas, ctx } = newCanvas(S + M * 2, S + M * 2 + 90)
  const sans = cssColor('--sans')
  // 印在白紙上，跟網站的主題無關
  const [paper, ink, line] = ['#ffffff', '#222222', '#bbbbbb']
  ctx.fillStyle = paper
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.translate(M, M)
  ctx.strokeStyle = line
  ctx.lineWidth = 3
  ctx.setLineDash([18, 14])
  ctx.beginPath()
  // 第一次摺：四邊中點連成的菱形；第二次摺：口袋的邊和內面的邊
  ctx.moveTo(S / 2, 0)
  ctx.lineTo(S, S / 2)
  ctx.lineTo(S / 2, S)
  ctx.lineTo(0, S / 2)
  ctx.closePath()
  for (const p of [q, S - q]) {
    ctx.moveTo(p, 0)
    ctx.lineTo(p, S)
    ctx.moveTo(0, p)
    ctx.lineTo(S, p)
  }
  ctx.stroke()
  ctx.setLineDash([])
  ctx.strokeStyle = ink
  ctx.lineWidth = 4
  ctx.strokeRect(0, 0, S, S)

  ctx.fillStyle = ink
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  // 從左上角開始順時針轉四次，每次畫一個角
  DIRECTIONS.forEach((d, i) => {
    ctx.save()
    ctx.translate(S / 2, S / 2)
    ctx.rotate((i * Math.PI) / 2)
    ctx.translate(-S / 2, -S / 2)
    ctx.save()
    ctx.translate(q * 0.52, q * 0.52)
    ctx.rotate(-Math.PI / 4)
    ctx.font = `700 210px ${sans}`
    ctx.fillText(d, 0, 0)
    ctx.restore()
    const write = (text: string, x: number, y: number, angle: number) => {
      ctx.save()
      ctx.translate(x, y)
      ctx.rotate(angle)
      const { size, lines } = fitText(ctx, text, { maxWidth: 270, maxHeight: 190, max: 66, lineHeight: 1.25, font: (s) => `500 ${s}px ${sans}` })
      lines.forEach((l, k) => ctx.fillText(l, 0, (k - (lines.length - 1) / 2) * size * 1.25))
      ctx.restore()
    }
    // 直角在 (q, 0) 和 (0, q) 的兩個三角形
    write(texts[i * 2], q * 1.33, q * 0.31, 0)
    write(texts[i * 2 + 1], q * 0.31, q * 1.33, -Math.PI / 2)
    ctx.restore()
  })
  ctx.globalAlpha = 0.6
  ctx.font = `400 40px ${sans}`
  ctx.fillText('有字的面朝下，四角往中心摺 → 翻面，四角再往中心摺一次。虛線是摺線。　ouyang.app/tools/paper-fortune', S / 2, S + 78, S)
  return canvas
}
