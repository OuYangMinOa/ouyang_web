// 錯覺展覽館的作品：全部用程式畫，t 是秒數、truth 是「揭曉」有沒有打開。
// 畫布固定 720×480；錯覺要靠準確的明暗對比才有效，所以顏色是固定的，跟網站主題無關

export const W = 720
export const H = 480
type Ctx = CanvasRenderingContext2D
export type Exhibit = {
  id: string
  name: string
  /** 看之前的問題 */
  ask: string
  truth: string
  why: string
  /** 會動的要一直重畫 */
  moving?: boolean
  /** 需要先盯著看幾秒，看完再換成 after 的畫面 */
  stare?: number
  draw: (ctx: Ctx, t: number, truth: boolean, after: boolean) => void
}

const fill = (ctx: Ctx, color: string) => {
  ctx.fillStyle = color
  ctx.fillRect(0, 0, W, H)
}
const line = (ctx: Ctx, x1: number, y1: number, x2: number, y2: number) => {
  ctx.beginPath()
  ctx.moveTo(x1, y1)
  ctx.lineTo(x2, y2)
  ctx.stroke()
}
const disc = (ctx: Ctx, x: number, y: number, r: number) => {
  ctx.beginPath()
  ctx.arc(x, y, r, 0, 7)
  ctx.fill()
}
const RED = '#e5383b'

export const EXHIBITS: Exhibit[] = [
  {
    id: 'bar',
    name: '灰色長條',
    ask: '中間這條橫的，是不是左邊比較亮、右邊比較暗？',
    truth: '整條都是一模一樣的灰色。',
    why: '眼睛看的不是亮度，是「跟旁邊比起來」的亮度。旁邊暗，它就顯得亮。',
    draw: (ctx, _t, truth) => {
      if (truth) fill(ctx, '#ffffff')
      else {
        const g = ctx.createLinearGradient(0, 0, W, 0)
        g.addColorStop(0, '#2b2b2b')
        g.addColorStop(1, '#f2f2f2')
        ctx.fillStyle = g
        ctx.fillRect(0, 0, W, H)
      }
      ctx.fillStyle = '#8e8e8e'
      ctx.fillRect(90, 200, W - 180, 80)
    },
  },
  {
    id: 'checker',
    name: '影子裡的方格',
    ask: 'A 和 B 兩格，哪一格比較暗？',
    truth: '兩格是同一個顏色。拉一條同色的橋接起來就看得出來。',
    why: '大腦知道 B 在影子裡，就自動幫它「打光」，覺得它本來應該是白格子。這是愛德華．艾德森在 1995 年提出的錯覺。',
    draw: (ctx, _t, truth) => {
      fill(ctx, '#dfe3e6')
      const size = 78
      const [dark, light, ink] = [112, 178, 112 / 178]
      const at = (c: number, r: number) => [48 + c * size, 6 + r * size] as const
      for (let r = 0; r < 6; r++)
        for (let c = 0; c < 8; c++) {
          const [x, y] = at(c, r)
          // 影子是一條斜的帶子，邊緣慢慢變淡；影子裡的淺格剛好等於影子外的深格
          const d = Math.abs(c + 0.5 - (r + 0.5) * 0.55 - 3.35)
          const shade = d < 1.05 ? ink : d < 1.75 ? ink + (1 - ink) * ((d - 1.05) / 0.7) : 1
          const v = Math.round(((c + r) % 2 ? dark : light) * shade)
          ctx.fillStyle = `rgb(${v},${v},${v})`
          ctx.fillRect(x, y, size + 0.5, size + 0.5)
        }
      const a = at(1, 0)
      const b = at(5, 3)
      ctx.fillStyle = `rgb(${dark},${dark},${dark})`
      ctx.fillRect(a[0], a[1], size, size)
      ctx.fillRect(b[0], b[1], size, size)
      if (truth) {
        ctx.beginPath()
        ctx.moveTo(a[0] + size, a[1] + 8)
        ctx.lineTo(b[0] + size - 8, b[1])
        ctx.lineTo(b[0], b[1] + 26)
        ctx.lineTo(a[0] + size - 20, a[1] + size)
        ctx.fill()
      }
      ctx.fillStyle = '#ffffff'
      ctx.font = '700 34px sans-serif'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText('A', a[0] + size / 2, a[1] + size / 2)
      ctx.fillText('B', b[0] + size / 2, b[1] + size / 2)
    },
  },
  {
    id: 'cafe',
    name: '咖啡店的牆',
    ask: '這些橫線是斜的嗎？',
    truth: '每一條都是水平的，而且互相平行。',
    why: '黑白磚錯開，灰線夾在中間，負責看邊緣的細胞就把它看歪了。據說是有人在英國布里斯托的咖啡店牆上發現的。',
    draw: (ctx, _t, truth) => {
      fill(ctx, '#ffffff')
      const s = 60
      const offset = [0, 16, 32, 16, 0, 16, 32, 16]
      for (let r = 0; r < 8; r++)
        for (let c = -1; c < 7; c++) {
          ctx.fillStyle = truth ? '#d9d9d9' : '#111111'
          ctx.fillRect(c * s * 2 + offset[r], r * s, s, s)
        }
      ctx.lineWidth = truth ? 4 : 3
      ctx.strokeStyle = truth ? RED : '#8c8c8c'
      for (let r = 0; r <= 8; r++) line(ctx, 0, r * s, W, r * s)
    },
  },
  {
    id: 'zollner',
    name: '歪掉的平行線',
    ask: '這幾條長線有沒有平行？',
    truth: '完全平行，是上面的短線在搗亂。',
    why: '大腦會把銳角看得比實際大一點，長線就被短線往反方向推。天文學家策爾納 1860 年在一塊布料的花紋上看到的。',
    draw: (ctx, _t, truth) => {
      fill(ctx, '#f7f4ec')
      ctx.save()
      ctx.translate(W / 2, H / 2)
      ctx.rotate(-Math.PI / 4)
      ctx.lineWidth = 7
      for (let i = -4; i <= 4; i++) {
        const x = i * 72
        ctx.strokeStyle = truth ? RED : '#1b1b1b'
        line(ctx, x, -600, x, 600)
        if (truth) ctx.globalAlpha = 0.12
        ctx.strokeStyle = '#1b1b1b'
        for (let y = -600; y < 600; y += 26) line(ctx, x - 19, y - (i % 2 ? 19 : -19), x + 19, y + (i % 2 ? 19 : -19))
        ctx.globalAlpha = 1
      }
      ctx.restore()
    },
  },
  {
    id: 'muller',
    name: '哪條比較長',
    ask: '三條橫線，哪一條最長？',
    truth: '三條一樣長。',
    why: '箭頭往外張開像房間的牆角（比較遠），往內收像屋子的外角（比較近）。大腦覺得遠的東西應該更大，就把它看長了。',
    draw: (ctx, _t, truth) => {
      fill(ctx, '#fbfaf7')
      ctx.lineCap = 'round'
      const [x1, x2] = [190, 530]
      ;[110, 240, 370].forEach((y, i) => {
        ctx.strokeStyle = '#1b1b1b'
        ctx.lineWidth = 6
        line(ctx, x1, y, x2, y)
        const d = [46, -46, 0][i]
        if (d === 0) return
        ctx.globalAlpha = truth ? 0.15 : 1
        for (const s of [-1, 1]) {
          line(ctx, x1, y, x1 - d, y + 40 * s)
          line(ctx, x2, y, x2 + d, y + 40 * s)
        }
        ctx.globalAlpha = 1
      })
      if (!truth) return
      ctx.strokeStyle = RED
      ctx.lineWidth = 3
      ctx.setLineDash([10, 8])
      line(ctx, x1, 40, x1, 440)
      line(ctx, x2, 40, x2, 440)
      ctx.setLineDash([])
    },
  },
  {
    id: 'ebbinghaus',
    name: '哪顆比較大',
    ask: '兩顆橘色的圓，哪一顆比較大？',
    truth: '一樣大。',
    why: '旁邊都是大的就顯得小，旁邊都是小的就顯得大。裝菜的盤子小一點，看起來就比較多，是同一個道理。',
    draw: (ctx, _t, truth) => {
      fill(ctx, '#f4f6f8')
      const [a, b] = [205, 525]
      ctx.fillStyle = truth ? '#e3e8ec' : '#7b8fa1'
      for (let i = 0; i < 6; i++) disc(ctx, a + Math.cos((i * Math.PI) / 3) * 128, 240 + Math.sin((i * Math.PI) / 3) * 128, 58)
      for (let i = 0; i < 10; i++) disc(ctx, b + Math.cos((i * Math.PI) / 5) * 64, 240 + Math.sin((i * Math.PI) / 5) * 64, 13)
      ctx.fillStyle = '#ff7a2f'
      disc(ctx, a, 240, 40)
      disc(ctx, b, 240, 40)
      if (!truth) return
      ctx.strokeStyle = RED
      ctx.lineWidth = 3
      ctx.setLineDash([10, 8])
      line(ctx, 60, 200, 660, 200)
      line(ctx, 60, 280, 660, 280)
      ctx.setLineDash([])
    },
  },
  {
    id: 'ponzo',
    name: '鐵軌上的枕木',
    ask: '兩條黃色的線，哪一條比較長？',
    truth: '一樣長。',
    why: '兩條斜線讓大腦覺得上面比較遠。同樣的大小，放在遠處就應該是比較大的東西。',
    draw: (ctx, _t, truth) => {
      const g = ctx.createLinearGradient(0, 0, 0, H)
      g.addColorStop(0, '#9fc5dd')
      g.addColorStop(0.2, '#dfe9e2')
      g.addColorStop(0.21, '#a9b58d')
      g.addColorStop(1, '#75875b')
      ctx.fillStyle = g
      ctx.fillRect(0, 0, W, H)
      ctx.globalAlpha = truth ? 0.25 : 1
      for (let i = 0; i < 14; i++) {
        const p = (i / 13) ** 1.9
        const y = 100 + p * 370
        const half = 30 + p * 300
        ctx.strokeStyle = '#5d4a3a'
        ctx.lineWidth = 3 + p * 20
        line(ctx, 360 - half, y, 360 + half, y)
      }
      ctx.strokeStyle = '#d9dde0'
      for (const s of [-1, 1]) {
        ctx.beginPath()
        ctx.moveTo(360 + s * 24, 96)
        ctx.lineTo(360 + s * 268, 480)
        ctx.lineWidth = 10
        ctx.stroke()
      }
      ctx.globalAlpha = 1
      ctx.strokeStyle = '#ffd60a'
      ctx.lineWidth = 14
      ctx.lineCap = 'butt'
      line(ctx, 270, 150, 450, 150)
      line(ctx, 270, 360, 450, 360)
      if (!truth) return
      ctx.strokeStyle = RED
      ctx.lineWidth = 3
      ctx.setLineDash([10, 8])
      line(ctx, 270, 110, 270, 400)
      line(ctx, 450, 110, 450, 400)
      ctx.setLineDash([])
    },
  },
  {
    id: 'dots',
    name: '會閃的黑點',
    ask: '交叉點的白點裡，是不是有黑點在閃？數數看有幾個。',
    truth: '一個黑點都沒有，全部是白的。看哪一個，哪一個就不閃。',
    why: '眼角的細胞一次看一大塊，被旁邊的黑色和灰色拉來拉去，就生出了不存在的黑點。',
    draw: (ctx, _t, truth) => {
      fill(ctx, truth ? '#ffffff' : '#000000')
      ctx.strokeStyle = truth ? '#d5d5d5' : '#7d7d7d'
      ctx.lineWidth = 11
      const s = 60
      for (let x = s / 2; x < W; x += s) line(ctx, x, 0, x, H)
      for (let y = s / 2; y < H; y += s) line(ctx, 0, y, W, y)
      ctx.fillStyle = truth ? RED : '#ffffff'
      for (let x = s / 2; x < W; x += s) for (let y = s / 2; y < H; y += s) disc(ctx, x, y, 8)
    },
  },
  {
    id: 'spiral',
    name: '不存在的螺旋',
    ask: '這個漩渦一直轉到中心嗎？用手指沿著它走看看。',
    truth: '根本沒有螺旋，全部是一圈一圈的圓。',
    why: '每一小段都有一點斜，大腦把這些斜的接起來，就變成往裡面轉的漩渦。心理學家弗雷澤 1908 年畫的。',
    draw: (ctx, _t, truth) => {
      fill(ctx, '#8fa3ad')
      ctx.save()
      ctx.translate(W / 2, H / 2)
      for (let ring = 0; ring < 9; ring++) {
        const r = 28 + ring * 25
        const n = 16 + ring * 6
        for (let i = 0; i < n; i++) {
          ctx.save()
          ctx.rotate((i / n) * 2 * Math.PI)
          ctx.translate(r, 0)
          ctx.rotate(truth ? 0 : 0.32)
          ctx.strokeStyle = i % 2 ? '#ffffff' : '#101418'
          ctx.lineWidth = truth ? 4 : 8
          const half = ((2 * Math.PI * r) / n) * 0.62
          line(ctx, 0, -half, 0, half)
          ctx.restore()
        }
        if (truth) {
          ctx.strokeStyle = RED
          ctx.lineWidth = 3
          ctx.beginPath()
          ctx.arc(0, 0, r, 0, 7)
          ctx.stroke()
        }
      }
      ctx.restore()
    },
  },
  {
    id: 'steps',
    name: '左右左右',
    ask: '黃色和藍色的方塊，是不是輪流往前走，像兩隻腳？',
    truth: '它們從頭到尾都是同時、等速前進。',
    why: '黃色壓在白條上、藍色壓在黑條上的時候，對比太低，大腦看不出它在動，就以為它停下來了。',
    moving: true,
    draw: (ctx, t, truth) => {
      fill(ctx, truth ? '#9a9a9a' : '#ffffff')
      if (!truth) {
        ctx.fillStyle = '#000000'
        for (let x = 0; x < W; x += 40) ctx.fillRect(x, 0, 20, H)
      }
      const p = (t * 0.12) % 2
      const x = 20 + (p < 1 ? p : 2 - p) * (W - 120)
      ctx.fillStyle = '#ffee32'
      ctx.fillRect(x, 130, 80, 46)
      ctx.fillStyle = '#10106e'
      ctx.fillRect(x, 300, 80, 46)
    },
  },
  {
    id: 'lines',
    name: '圓圈還是直線',
    ask: '這八顆球是在繞圈圈嗎？只盯著其中一顆看看。',
    truth: '每一顆都只是沿著直線來來回回。',
    why: '八顆球照順序錯開一點點，合起來就像一個在大圓裡滾動的小圓。波斯天文學家圖西在十三世紀就發現了。',
    moving: true,
    draw: (ctx, t, truth) => {
      fill(ctx, '#1d2433')
      ctx.save()
      ctx.translate(W / 2, H / 2)
      ctx.strokeStyle = '#46506a'
      ctx.lineWidth = 3
      ctx.beginPath()
      ctx.arc(0, 0, 210, 0, 7)
      ctx.stroke()
      for (let i = 0; i < 8; i++) {
        const a = (i * Math.PI) / 8
        if (truth) {
          ctx.strokeStyle = '#7d8bb0'
          ctx.lineWidth = 2
          line(ctx, -Math.cos(a) * 210, -Math.sin(a) * 210, Math.cos(a) * 210, Math.sin(a) * 210)
        }
        const r = Math.cos(t * 1.9 + a) * 196
        ctx.fillStyle = truth && i === 0 ? '#ff5d5d' : '#f7d774'
        disc(ctx, Math.cos(a) * r, Math.sin(a) * r, 14)
      }
      ctx.restore()
    },
  },
  {
    id: 'chaser',
    name: '綠色的幽靈',
    ask: '盯著中間的十字二十秒，粉紅色的點會變成什麼？',
    truth: '沒有任何綠色的點。只是十二顆粉紅點輪流消失一下。',
    why: '看久了粉紅色，眼睛對它麻痺，粉紅色一消失就看到相反的綠色。再盯下去，連粉紅點都會全部不見。',
    moving: true,
    draw: (ctx, t, truth) => {
      fill(ctx, '#cfcfcf')
      const gap = Math.floor(t * (truth ? 1.4 : 9)) % 12
      for (let i = 0; i < 12; i++) {
        if (i === gap) continue
        const a = (i / 12) * 2 * Math.PI - Math.PI / 2
        const x = W / 2 + Math.cos(a) * 170
        const y = H / 2 + Math.sin(a) * 170
        const g = ctx.createRadialGradient(x, y, 0, x, y, 40)
        g.addColorStop(0, 'rgba(236,110,214,0.95)')
        g.addColorStop(0.35, 'rgba(236,110,214,0.75)')
        g.addColorStop(1, 'rgba(236,110,214,0)')
        ctx.fillStyle = g
        ctx.fillRect(x - 40, y - 40, 80, 80)
      }
      ctx.strokeStyle = '#000000'
      ctx.lineWidth = 3
      line(ctx, W / 2 - 9, H / 2, W / 2 + 9, H / 2)
      line(ctx, W / 2, H / 2 - 9, W / 2, H / 2 + 9)
    },
  },
  {
    id: 'melt',
    name: '牆壁在融化',
    ask: '盯著漩渦的中心，時間到之後看看旁邊的東西，或是你的手掌。',
    truth: '畫面早就停了，是你的眼睛還在往反方向轉。',
    why: '負責看「往內縮」的細胞累了，剩下看「往外擴」的細胞比較大聲，靜止的東西就開始膨脹。瀑布看久了，旁邊的石頭也會往上飄。',
    moving: true,
    stare: 20,
    draw: (ctx, t, truth, after) => {
      fill(ctx, '#ffffff')
      ctx.save()
      ctx.translate(W / 2, H / 2)
      if (after) {
        // 一面普通的磚牆，用來看殘留的錯覺
        ctx.strokeStyle = '#7a5b4c'
        ctx.lineWidth = 3
        for (let r = -6; r < 6; r++)
          for (let c = -6; c < 6; c++) {
            ctx.fillStyle = (r * 7 + c * 5) % 3 ? '#c98b6b' : '#b97a5b'
            ctx.fillRect(c * 92 + (r % 2 ? 46 : 0), r * 46, 92, 46)
            ctx.strokeRect(c * 92 + (r % 2 ? 46 : 0), r * 46, 92, 46)
          }
      } else {
        ctx.rotate(truth ? 0 : t * 2.2)
        ctx.fillStyle = '#111111'
        for (let arm = 0; arm < 3; arm++) {
          ctx.beginPath()
          const at = (k: number, extra: number) => {
            const r = k * 4.4
            const a = k * 0.115 + (arm * 2 * Math.PI) / 3 + extra
            return [Math.cos(a) * r, Math.sin(a) * r] as const
          }
          for (let k = 0; k <= 104; k++) ctx.lineTo(...at(k, 0))
          for (let k = 104; k >= 0; k--) ctx.lineTo(...at(k, Math.PI / 3))
          ctx.fill()
        }
        ctx.fillStyle = RED
        disc(ctx, 0, 0, 7)
      }
      ctx.restore()
    },
  },
]
