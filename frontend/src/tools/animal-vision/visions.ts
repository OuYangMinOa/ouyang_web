import { newCanvas } from '../kit/canvas'

type Canvas = HTMLCanvasElement
export type Vision = { id: string; name: string; icon: string; group: '動物' | '人'; title: string; facts: string[]; run: (source: Canvas) => Canvas }

const ctxOf = (c: Canvas) => c.getContext('2d', { willReadFrequently: true })!
const TO_LINEAR = Float32Array.from({ length: 256 }, (_, i) => (i / 255 <= 0.04045 ? i / 255 / 12.92 : ((i / 255 + 0.055) / 1.055) ** 2.4))
const toByte = (v: number) => (v <= 0 ? 0 : v >= 1 ? 255 : (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055) * 255)

type Matrix = readonly [number, number, number, number, number, number, number, number, number]
// 色覺模擬的矩陣：Machado、Oliveira、Fernandes（2009），在線性 RGB 裡算
const PROTAN: Matrix = [0.152286, 1.052583, -0.204868, 0.114503, 0.786281, 0.099216, -0.003882, -0.048116, 1.051998]
const DEUTAN: Matrix = [0.367322, 0.860646, -0.227968, 0.280085, 0.672501, 0.047413, -0.01182, 0.04294, 0.968881]
const TRITAN: Matrix = [1.255528, -0.076749, -0.178779, -0.078411, 0.930809, 0.147602, 0.004733, 0.691367, 0.3039]

/** 每個像素換顏色；拿到的是線性的 0～1 */
function recolor(source: Canvas, fn: (r: number, g: number, b: number, x: number, y: number) => [number, number, number]): Canvas {
  const { width, height } = source
  const image = ctxOf(source).getImageData(0, 0, width, height)
  const d = image.data
  for (let y = 0, i = 0; y < height; y++)
    for (let x = 0; x < width; x++, i += 4) {
      const [r, g, b] = fn(TO_LINEAR[d[i]], TO_LINEAR[d[i + 1]], TO_LINEAR[d[i + 2]], x / width, y / height)
      d[i] = toByte(r)
      d[i + 1] = toByte(g)
      d[i + 2] = toByte(b)
    }
  const { canvas, ctx } = newCanvas(width, height, true)
  ctx.putImageData(image, 0, 0)
  return canvas
}
const matrix = (source: Canvas, m: Matrix, gain = 1) => recolor(source, (r, g, b) => [(m[0] * r + m[1] * g + m[2] * b) * gain, (m[3] * r + m[4] * g + m[5] * b) * gain, (m[6] * r + m[7] * g + m[8] * b) * gain])

/** 模糊：連續縮小再放大。不用 ctx.filter，iPhone 的 Safari 沒有 */
function blur(source: Canvas, radius: number): Canvas {
  let w = source.width
  let h = source.height
  let c = source
  const target = Math.max(1, radius)
  const steps: [number, number][] = []
  let k = 1
  while (k < target) {
    const next = Math.min(target, k * 2)
    w = Math.max(2, Math.round((source.width * 1) / next))
    h = Math.max(2, Math.round((source.height * 1) / next))
    const { canvas, ctx } = newCanvas(w, h, true)
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(c, 0, 0, w, h)
    steps.push([c.width, c.height])
    c = canvas
    k = next
  }
  for (const [sw, sh] of steps.reverse()) {
    const { canvas, ctx } = newCanvas(sw, sh, true)
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(c, 0, 0, sw, sh)
    c = canvas
  }
  return c
}

/** 清楚的圖和模糊的圖混在一起；amount 是每一點要多模糊（0～1） */
function mix(sharp: Canvas, soft: Canvas, amount: (x: number, y: number) => number): Canvas {
  const { width, height } = sharp
  const a = ctxOf(sharp).getImageData(0, 0, width, height)
  const b = ctxOf(soft).getImageData(0, 0, width, height).data
  for (let y = 0, i = 0; y < height; y++)
    for (let x = 0; x < width; x++, i += 4) {
      const t = Math.max(0, Math.min(1, amount(x / width, y / height)))
      for (let k = 0; k < 3; k++) a.data[i + k] += (b[i + k] - a.data[i + k]) * t
    }
  const { canvas, ctx } = newCanvas(width, height, true)
  ctx.putImageData(a, 0, 0)
  return canvas
}

/** 六角形的格子，每格一個顏色：複眼真正的樣子 */
function hexes(source: Canvas, size: number, back: string): Canvas {
  const { width: W, height: H } = source
  const small = newCanvas(W / size, H / size, true)
  small.ctx.imageSmoothingQuality = 'high'
  small.ctx.drawImage(source, 0, 0, small.canvas.width, small.canvas.height)
  const { width: sw, height: sh } = small.canvas
  const d = small.ctx.getImageData(0, 0, sw, sh).data
  const { canvas, ctx } = newCanvas(W, H, true)
  ctx.fillStyle = back
  ctx.fillRect(0, 0, W, H)
  const r = size / Math.sqrt(3)
  for (let row = 0; row * r * 1.5 < H + r; row++)
    for (let x = (row % 2) * (size / 2); x < W + size; x += size) {
      const y = row * r * 1.5
      const i = (Math.min(sh - 1, Math.floor(y / size)) * sw + Math.min(sw - 1, Math.floor(x / size))) * 4
      ctx.fillStyle = `rgb(${d[i]},${d[i + 1]},${d[i + 2]})`
      ctx.beginPath()
      for (let k = 0; k < 6; k++) ctx.lineTo(x + Math.cos((k * Math.PI) / 3 + Math.PI / 6) * r * 0.94, y + Math.sin((k * Math.PI) / 3 + Math.PI / 6) * r * 0.94)
      ctx.fill()
    }
  return canvas
}

const luma = (r: number, g: number, b: number) => 0.2126 * r + 0.7152 * g + 0.0722 * b
const unit = (c: Canvas) => Math.max(c.width, c.height) / 1000

/** 熱像儀的配色：深藍 → 紫 → 橘 → 黃白 */
function thermal(t: number): [number, number, number] {
  const stops = [[0, 0.004, 0.06], [0.09, 0.01, 0.24], [0.45, 0.02, 0.2], [0.9, 0.2, 0.01], [1, 0.62, 0.08], [1, 0.98, 0.8]]
  const p = Math.max(0, Math.min(0.9999, t)) * (stops.length - 1)
  const i = Math.floor(p)
  return [0, 1, 2].map((k) => stops[i][k] + (stops[i + 1][k] - stops[i][k]) * (p - i)) as [number, number, number]
}

export const VISIONS: Vision[] = [
  { id: 'dog', name: '狗', icon: '🐶', group: '動物', title: '紅色的球在綠草地上，對牠來說都是土黃色', facts: ['只有兩種視錐細胞，分得出藍色和黃色，紅色跟綠色看起來差不多。', '清晰度大約是人的四分之一到五分之一，但是很會看「會動的東西」。', '所以丟球給牠，藍色的比紅色的好找。'], run: (s) => mix(matrix(s, DEUTAN), blur(matrix(s, DEUTAN), 9 * unit(s)), () => 0.85) },
  { id: 'cat', name: '貓', icon: '🐱', group: '動物', title: '遠的看不清楚，暗的看得一清二楚', facts: ['比人類更近視：六公尺外的東西，人在三十公尺外就看得到。', '顏色比較淡，偏藍和黃綠。', '在昏暗的地方，需要的光大約只要人的六分之一。'], run: (s) => { const c = recolor(matrix(s, DEUTAN), (r, g, b) => { const l = luma(r, g, b); const lift = (v: number) => ((l + (v - l) * 0.55) * 1.25) ** 0.82; return [lift(r), lift(g), lift(b)] }); return blur(c, 14 * unit(s)) } },
  { id: 'bee', name: '蜜蜂', icon: '🐝', group: '動物', title: '花瓣上有人類看不到的跑道', facts: ['看不到紅色，但是看得到紫外線。很多花有紫外線的圖案，指著花蜜的方向。', '一隻眼睛大約由五千多個小眼組成，一個小眼只負責一個點。', '這張是示意：照片裡沒有紫外線，只能用黃色和白色的地方來猜。'], run: (s) => hexes(recolor(s, (r, g, b) => [g * 0.95, b * 0.9 + g * 0.15, Math.max(0, Math.min(r, g) - b * 0.5) * 1.1 + b * 0.35]), 11 * unit(s), '#0c0a14') },
  { id: 'fly', name: '蒼蠅', icon: '🪰', group: '動物', title: '很模糊，但你的拖鞋是慢動作', facts: ['每個小眼看到一個點，合起來是一張很粗的圖，不是電影裡那種一百個一樣的小畫面。', '一秒大約可以分辨 250 次閃爍，人類大約 60 次，所以很難打到牠。', '看不到紅色。'], run: (s) => hexes(recolor(s, (r, g, b) => [r * 0.12 + g * 0.55, g, b * 1.05]), 22 * unit(s), '#101410') },
  { id: 'snake', name: '響尾蛇', icon: '🐍', group: '動物', title: '看到的是溫度', facts: ['眼睛和鼻孔中間有感熱的小洞，晚上也能「看」到一公尺外的老鼠。', '熱的影像很粗，會和眼睛看到的疊在一起。', '這張是示意：照片裡沒有溫度，用「紅黃色和亮的地方比較熱」來猜。'], run: (s) => blur(recolor(blur(s, 6 * unit(s)), (r, g, b) => thermal(Math.sqrt(Math.max(0, r * 0.72 + g * 0.3 - b * 0.34)) * 1.12)), 7 * unit(s)) },
  { id: 'horse', name: '馬', icon: '🐴', group: '動物', title: '幾乎一整圈都看得到，就是看不到自己的額頭正前方', facts: ['眼睛長在兩側，視野大約 350 度。', '正前方很近的地方和正後方是死角，所以不要從後面嚇牠。', '分得出藍色和黃色，看不出紅色。'], run: (s) => { const c = matrix(s, PROTAN); return recolor(mix(c, blur(c, 10 * unit(s)), () => 0.7), (r, g, b, x, y) => { const d = Math.abs(x - 0.5) / (0.035 + (1 - y) * 0.03); const k = Math.min(1, Math.max(0.02, d * d * 0.55)); return [r * k, g * k, b * k] }) } },
  { id: 'eagle', name: '老鷹', icon: '🦅', group: '動物', title: '遠處的兔子，別躲了', facts: ['清晰度大約是人的兩倍多，是量過的動物裡最好的。', '眼睛有兩個中央窩，可以同時看清楚正前方和側面。', '有四種視錐細胞，人類只有三種，所以分得出更多顏色。'], run: (s) => {
    const { width: W, height: H } = s
    const vivid = recolor(s, (r, g, b) => { const l = luma(r, g, b); return [l + (r - l) * 1.5, l + (g - l) * 1.5, l + (b - l) * 1.55].map((v) => (Math.max(0, v) - 0.18) * 1.18 + 0.18) as [number, number, number] })
    const { canvas, ctx } = newCanvas(W, H, true)
    ctx.drawImage(vivid, 0, 0)
    const r = Math.min(W, H) * 0.3
    ctx.save()
    ctx.beginPath()
    ctx.arc(W / 2, H / 2, r, 0, 7)
    ctx.clip()
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(vivid, W / 2 - r / 3, H / 2 - r / 3, (r * 2) / 3, (r * 2) / 3, W / 2 - r, H / 2 - r, r * 2, r * 2)
    ctx.restore()
    ctx.strokeStyle = 'rgba(255,255,255,0.85)'
    ctx.lineWidth = 4 * unit(s)
    ctx.beginPath()
    ctx.arc(W / 2, H / 2, r, 0, 7)
    ctx.stroke()
    return canvas
  } },
  { id: 'mouse', name: '老鼠', icon: '🐭', group: '動物', title: '一片糊，靠鬍鬚走路', facts: ['清晰度大約只有人的百分之一到二，幾公分外就糊了。', '看不到紅色，所以養老鼠的人晚上用紅光觀察牠。', '看得到人類看不到的紫外線（不用羨慕）。'], run: (s) => blur(recolor(s, (r, g, b) => [r * 0.03 + g * 0.6, g * 0.92, b * 1.1]), 34 * unit(s)) },
  { id: 'whale', name: '鯨魚', icon: '🐋', group: '動物', title: '藍色的大海，在牠眼裡是灰的', facts: ['鯨魚和海豹只剩一種視錐細胞，基本上沒有色覺。', '在海裡看到的不是藍色，而是很亮的灰色背景。'], run: (s) => recolor(s, (r, g, b) => { const l = r * 0.06 + g * 0.62 + b * 0.32; return [l * 0.96, l, l * 1.04] }) },
  { id: 'scallop', name: '扇貝', icon: '🐚', group: '動物', title: '有兩百顆眼睛，看到的大概是這樣', facts: ['貝殼邊緣有一整排眼睛，最多大約兩百顆，用鏡子一樣的結構反射光線。', '看不清楚細節，但是有黑影靠近就會拍著殼逃走。'], run: (s) => recolor(blur(s, 60 * unit(s)), (r, g, b) => { const l = luma(r, g, b); return [l * 0.7, l * 0.95, l] }) },
  { id: 'near', name: '近視 500 度', icon: '👓', group: '人', title: '眼鏡放在哪裡？要先戴上眼鏡才找得到', facts: ['超過二十公分的東西就開始模糊。', '臺灣的大學生大約有八、九成近視。'], run: (s) => blur(s, 24 * unit(s)) },
  { id: 'astig', name: '散光', icon: '🌃', group: '人', title: '晚上的每一盞燈都像仙女棒', facts: ['角膜的弧度不一樣，光線沒辦法集中成一個點，會往某個方向拖出去。', '夜景這張範例圖最有感覺。'], run: (s) => {
    const { width: W, height: H } = s
    const { canvas, ctx } = newCanvas(W, H, true)
    ctx.drawImage(blur(s, 3 * unit(s)), 0, 0)
    const bright = recolor(s, (r, g, b) => { const k = Math.max(0, luma(r, g, b) - 0.32) * 1.5; return [r * k, g * k, b * k] })
    ctx.globalCompositeOperation = 'lighter'
    for (let i = -14; i <= 14; i++) {
      ctx.globalAlpha = 0.16 * (1 - Math.abs(i) / 15)
      ctx.drawImage(bright, i * 3.4 * unit(s), i * 2 * unit(s))
      ctx.drawImage(bright, i * 1.4 * unit(s), -i * 1.9 * unit(s))
    }
    return canvas
  } },
  { id: 'protan', name: '紅色盲', icon: '🔴', group: '人', title: '紅色變暗，跟綠色分不出來', facts: ['看不到長波長的光，紅色會變成很暗的土色。', '臺灣男生大約每二十個就有一個色覺異常。'], run: (s) => matrix(s, PROTAN) },
  { id: 'deutan', name: '綠色盲', icon: '🟢', group: '人', title: '最常見的色覺異常', facts: ['紅色和綠色都變成黃褐色，亮度還是正常的。', '做圖表時不要只用紅色和綠色區分，加上文字或圖案，大家都看得懂。'], run: (s) => matrix(s, DEUTAN) },
  { id: 'tritan', name: '藍色盲', icon: '🔵', group: '人', title: '藍變綠、黃變粉紅', facts: ['非常少見，大約一萬人才有一個。', '藍色看起來偏綠，黃色看起來像淡粉紅或灰色。'], run: (s) => matrix(s, TRITAN) },
  { id: 'cataract', name: '白內障', icon: '🌫️', group: '人', title: '像隔著一片霧面玻璃', facts: ['水晶體變濁變黃，顏色變淡、怕光、看東西霧霧的。', '六十歲以上很常見，手術就能治好。長輩抱怨「看不清楚」的時候，帶他們去檢查。'], run: (s) => recolor(blur(s, 13 * unit(s)), (r, g, b) => [r * 0.62 + 0.24, g * 0.6 + 0.21, b * 0.45 + 0.12]) },
  { id: 'glaucoma', name: '青光眼', icon: '🔦', group: '人', title: '從旁邊開始，一點一點看不見', facts: ['視野從周圍慢慢縮小，自己很難發現，被發現時常常已經很嚴重。', '看不見的地方不是黑的，大腦會自己補一片模糊上去。', '四十歲以後，每年檢查一次眼睛。'], run: (s) => { const soft = recolor(blur(s, 40 * unit(s)), (r, g, b) => [r * 0.3, g * 0.3, b * 0.3]); return mix(s, soft, (x, y) => (Math.hypot((x - 0.5) * 1.1, y - 0.5) - 0.17) * 6) } },
  { id: 'floaters', name: '飛蚊症', icon: '🦟', group: '人', title: '伸手去抓，牠就飄走', facts: ['玻璃體裡的小雜質投影在視網膜上，看天空或白牆時最明顯。', '多半不用理它；如果突然變很多、還有閃光，要趕快看醫生。'], run: (s) => {
    const { width: W, height: H } = s
    const { canvas, ctx } = newCanvas(W, H, true)
    ctx.drawImage(s, 0, 0)
    const u = unit(s)
    ctx.lineCap = 'round'
    for (let i = 0; i < 9; i++) {
      let x = W * (0.12 + ((i * 0.37) % 0.8))
      let y = H * (0.15 + ((i * 0.53) % 0.7))
      let a = i * 2.1
      ctx.strokeStyle = `rgba(40,40,50,${0.16 + (i % 3) * 0.07})`
      ctx.lineWidth = (5 + (i % 4) * 2) * u
      ctx.beginPath()
      ctx.moveTo(x, y)
      for (let k = 0; k < 26; k++) {
        a += Math.sin(k * 0.7 + i) * 0.5
        x += Math.cos(a) * 8 * u
        y += Math.sin(a) * 8 * u
        ctx.lineTo(x, y)
      }
      ctx.stroke()
      if (i % 2) {
        ctx.beginPath()
        ctx.arc(x, y, 12 * u, 0, 7)
        ctx.stroke()
      }
    }
    return canvas
  } },
]
