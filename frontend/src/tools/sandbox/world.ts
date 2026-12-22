import { cssColor } from '../kit/canvas'

// 落沙：每一格是一種東西，每個畫面照規則動一次。由下往上掃，左右方向輪流，才不會往同一邊倒

export const EMPTY = 0
const SAND = 1, WATER = 2, STONE = 3, WOOD = 4, FIRE = 5, OIL = 6, PLANT = 7, ICE = 8, LAVA = 9, ACID = 10, POWDER = 11, STEAM = 12, SMOKE = 13

export const ELEMENTS: { id: number; icon: string; name: string; color: string }[] = [
  { id: SAND, icon: '🏖️', name: '沙', color: '--board' },
  { id: WATER, icon: '💧', name: '水', color: '--lot-2' },
  { id: STONE, icon: '🪨', name: '石頭', color: '--ship' },
  { id: WOOD, icon: '🪵', name: '木頭', color: '--board-line' },
  { id: FIRE, icon: '🔥', name: '火', color: '--tet-3' },
  { id: OIL, icon: '🛢️', name: '油', color: '--lot-7' },
  { id: PLANT, icon: '🌱', name: '植物', color: '--tet-5' },
  { id: ICE, icon: '🧊', name: '冰', color: '--crt-blue' },
  { id: LAVA, icon: '🌋', name: '岩漿', color: '--tet-7' },
  { id: ACID, icon: '🧪', name: '酸', color: '--crt-text' },
  { id: POWDER, icon: '🧨', name: '火藥', color: '--lot-10' },
  { id: EMPTY, icon: '🧽', name: '擦掉', color: '--crt-bg' },
]
const EXTRA = { [STEAM]: '--crt-white', [SMOKE]: '--crt-dim' }

/** 重的會沉到輕的下面；0 是空氣、固定不動的是 Infinity */
const DENSITY = [0, 5, 3, Infinity, Infinity, 0, 2, Infinity, Infinity, 4, 3.2, 5, -1, -1]
const LIQUID = new Set([WATER, OIL, LAVA, ACID])
const FLAMMABLE: Record<number, number> = { [WOOD]: 0.012, [OIL]: 0.3, [PLANT]: 0.07, [POWDER]: 0.9 }

export class World {
  readonly cells: Uint8Array
  /** 每格的小變化：火和蒸氣還能活多久、顏色深淺 */
  private readonly life: Uint8Array
  private readonly moved: Uint8Array
  private tick = 0
  private palette: [number, number, number][] = []
  readonly w: number
  readonly h: number

  constructor(w: number, h: number) {
    this.w = w
    this.h = h
    this.cells = new Uint8Array(w * h)
    this.life = new Uint8Array(w * h).map(() => Math.random() * 255)
    this.moved = new Uint8Array(w * h)
    this.recolor()
  }

  recolor() {
    const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!
    const rgb = (name: string): [number, number, number] => {
      ctx.fillStyle = cssColor(name)
      ctx.fillRect(0, 0, 1, 1)
      const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data
      return [r, g, b]
    }
    for (const e of ELEMENTS) this.palette[e.id] = rgb(e.color)
    for (const [id, name] of Object.entries(EXTRA)) this.palette[Number(id)] = rgb(name)
  }

  paint(cx: number, cy: number, radius: number, id: number) {
    for (let y = Math.max(0, cy - radius); y <= Math.min(this.h - 1, cy + radius); y++)
      for (let x = Math.max(0, cx - radius); x <= Math.min(this.w - 1, cx + radius); x++) {
        if ((x - cx) ** 2 + (y - cy) ** 2 > radius * radius + 0.5) continue
        const i = y * this.w + x
        // 散的東西撒稀一點比較自然；不蓋掉已經有的東西
        const solid = id === STONE || id === WOOD || id === EMPTY || id === ICE
        if (!solid && (this.cells[i] !== EMPTY || Math.random() < 0.45)) continue
        this.set(i, id)
      }
  }

  private set(i: number, id: number) {
    this.cells[i] = id
    this.life[i] = id === FIRE ? 60 + Math.random() * 60 : id === STEAM ? 140 + Math.random() * 110 : id === SMOKE ? 50 + Math.random() * 60 : Math.random() * 255
  }
  private swap(a: number, b: number) {
    const { cells, life, moved } = this
    ;[cells[a], cells[b]] = [cells[b], cells[a]]
    ;[life[a], life[b]] = [life[b], life[a]]
    moved[a] = moved[b] = this.tick
  }

  /** 炸開：周圍變成火，石頭以外都炸掉 */
  private explode(x: number, y: number) {
    const r = 6
    for (let dy = -r; dy <= r; dy++)
      for (let dx = -r; dx <= r; dx++) {
        const nx = x + dx
        const ny = y + dy
        if (nx < 0 || ny < 0 || nx >= this.w || ny >= this.h || dx * dx + dy * dy > r * r) continue
        const j = ny * this.w + nx
        if (this.cells[j] !== STONE && Math.random() < 0.75) this.set(j, this.cells[j] === POWDER || Math.random() < 0.55 ? FIRE : EMPTY)
      }
  }

  /** 走一步，回傳這一步有沒有爆炸 */
  step(): boolean {
    const { w, h, cells, life, moved } = this
    this.tick = (this.tick % 250) + 1
    let boom = false
    for (let row = h - 1; row >= 0; row--) {
      const leftFirst = Math.random() < 0.5
      for (let col = 0; col < w; col++) {
        const x = leftFirst ? col : w - 1 - col
        const y = row
        const i = y * w + x
        const id = cells[i]
        if (id === EMPTY || id === STONE || moved[i] === this.tick) continue

        const near = (dx: number, dy: number) => {
          const nx = x + dx
          const ny = y + dy
          return nx < 0 || ny < 0 || nx >= w || ny >= h ? -1 : ny * w + nx
        }
        const around = [near(0, -1), near(0, 1), near(-1, 0), near(1, 0)]

        if (id === FIRE) {
          if (life[i] <= 3) {
            this.set(i, Math.random() < 0.3 ? SMOKE : EMPTY)
            continue
          }
          life[i] -= 3
          for (const n of around) {
            if (n < 0) continue
            const c = cells[n]
            if (c === WATER) {
              this.set(i, STEAM)
              if (Math.random() < 0.5) this.set(n, STEAM)
              break
            }
            if (c === ICE && Math.random() < 0.2) this.set(n, WATER)
            if (FLAMMABLE[c] && Math.random() < FLAMMABLE[c]) {
              if (c === POWDER) {
                this.explode(n % w, Math.floor(n / w))
                boom = true
              } else this.set(n, FIRE)
            }
          }
          if (cells[i] !== FIRE) continue
          const up = near(Math.floor(Math.random() * 3) - 1, -1)
          if (up >= 0 && cells[up] === EMPTY && Math.random() < 0.6) this.swap(i, up)
          continue
        }

        if (id === STEAM || id === SMOKE) {
          if (life[i] <= 1) {
            this.set(i, id === STEAM && Math.random() < 0.5 ? WATER : EMPTY)
            continue
          }
          life[i] -= 1
          const up = near(Math.floor(Math.random() * 3) - 1, -1)
          const to = up >= 0 && (cells[up] === EMPTY || LIQUID.has(cells[up])) ? up : near(Math.random() < 0.5 ? -1 : 1, 0)
          if (to >= 0 && (cells[to] === EMPTY || LIQUID.has(cells[to]))) this.swap(i, to)
          continue
        }

        if (id === PLANT) {
          for (const n of around) if (n >= 0 && cells[n] === WATER && Math.random() < 0.035) this.set(n, PLANT)
          continue
        }
        if (id === ICE) {
          for (const n of around) if (n >= 0 && cells[n] === WATER && Math.random() < 0.004) this.set(n, ICE)
          continue
        }
        if (id === WOOD) continue

        if (id === LAVA)
          for (const n of around) {
            if (n < 0) continue
            const c = cells[n]
            if (c === WATER || c === ICE) {
              this.set(n, STEAM)
              this.set(i, STONE)
              break
            }
            if (c === SAND && Math.random() < 0.004) this.set(n, LAVA)
            if (c === POWDER) {
              this.explode(n % w, Math.floor(n / w))
              boom = true
            } else if (FLAMMABLE[c] && Math.random() < 0.12) this.set(n, FIRE)
            else if (c === EMPTY && Math.random() < 0.0012) this.set(n, FIRE)
          }
        if (id === ACID)
          for (const n of around) {
            if (n < 0) continue
            const c = cells[n]
            if (c !== EMPTY && c !== ACID && c !== WATER && c !== STEAM && c !== SMOKE && c !== FIRE && Math.random() < 0.05) {
              this.set(n, Math.random() < 0.1 ? SMOKE : EMPTY)
              if (Math.random() < 0.35) this.set(i, EMPTY)
              break
            }
          }
        if (cells[i] !== id) continue

        // 往下掉：下面、斜下面；液體再往旁邊流
        const weight = DENSITY[id]
        const canEnter = (n: number) => n >= 0 && DENSITY[cells[n]] < weight && moved[n] !== this.tick
        const side = Math.random() < 0.5 ? -1 : 1
        const down = near(0, 1)
        const slow = id === LAVA && Math.random() < 0.7
        if (slow) continue
        if (canEnter(down)) this.swap(i, down)
        else if (canEnter(near(side, 1)) && canEnter(near(side, 0))) this.swap(i, near(side, 1))
        else if (canEnter(near(-side, 1)) && canEnter(near(-side, 0))) this.swap(i, near(-side, 1))
        else if (LIQUID.has(id)) {
          const reach = id === LAVA ? 1 : id === OIL ? 3 : 5
          for (const s of [side, -side]) {
            let to = -1
            for (let k = 1; k <= reach; k++) {
              const n = near(s * k, 0)
              if (!canEnter(n)) break
              to = n
            }
            if (to >= 0) {
              this.swap(i, to)
              break
            }
          }
        }
      }
    }
    return boom
  }

  draw(image: ImageData) {
    const { data } = image
    for (let i = 0; i < this.cells.length; i++) {
      const id = this.cells[i]
      const [r, g, b] = this.palette[id]
      // 每一粒深淺不同，才看得出是一粒一粒的
      const shade = id === EMPTY ? 1 : id === FIRE || id === LAVA ? 0.75 + Math.random() * 0.5 : id === STEAM || id === SMOKE ? 0.35 + this.life[i] / 600 : 0.84 + (this.life[i] / 255) * 0.3
      const p = i * 4
      data[p] = r * shade
      data[p + 1] = g * shade
      data[p + 2] = b * shade
      data[p + 3] = 255
    }
  }

  clear() {
    this.cells.fill(EMPTY)
  }

  /** 開場的小風景：地面、小屋、池塘、一棵樹 */
  scene() {
    const { w, h } = this
    this.clear()
    const rect = (x: number, y: number, ww: number, hh: number, id: number) => {
      for (let j = Math.floor(y * h); j < Math.min(h, (y + hh) * h); j++) for (let i = Math.floor(x * w); i < Math.min(w, (x + ww) * w); i++) this.set(j * w + i, id)
    }
    rect(0, 0.93, 1, 0.07, STONE)
    rect(0, 0.88, 0.34, 0.05, SAND)
    rect(0.58, 0.83, 0.02, 0.1, STONE)
    rect(0.9, 0.83, 0.02, 0.1, STONE)
    rect(0.6, 0.86, 0.3, 0.07, WATER)
    rect(0.4, 0.68, 0.025, 0.25, WOOD)
    rect(0.52, 0.68, 0.025, 0.25, WOOD)
    rect(0.38, 0.65, 0.185, 0.03, WOOD)
    rect(0.13, 0.7, 0.02, 0.18, WOOD)
    for (let k = 0; k < 160; k++) {
      const a = Math.random() * 7
      const r = Math.sqrt(Math.random())
      this.set(Math.floor((0.66 + Math.sin(a) * r * 0.11) * h) * w + Math.floor((0.14 + Math.cos(a) * r * 0.075) * w), PLANT)
    }
  }
}
