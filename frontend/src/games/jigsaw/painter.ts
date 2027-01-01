/**
 * 拼圖桌面的畫法（WebGL2）。
 *
 * 每一格由下往上：桌墊和底板（鋪滿畫面的一個面，圓角、縫線、凹下去的影子都用距離算）→ 放在桌上的片 → 它們貼著桌面的淡影 →
 * 拿在手上的片投在桌上的柔和影子 → 拿在手上的片。
 *
 * 幾千片也只要畫一兩次：形狀在 `mesh.ts` 做好放進顯示卡，每一片在哪裡、疊在第幾層、離桌面多高放在一張小貼圖裡（`pieces`），
 * 東西移動時只更新那張貼圖。前後順序交給深度測試，影子畫在所有片之後，所以只會落在比自己低的東西上。
 */

import type { Cut } from './cut'
import { BEVEL, buildMesh, VERTEX_BYTES } from './mesh'
import { BLUR, BODY, CAST, HALO, TABLE } from './shaders'

/** `pieces` 裡每一片有 8 個數字，著色器照這個順序讀 */
export const STRIDE = 8
/** 位移（片） */
export const X = 0
export const Y = 1
/** 前後，-1 最前面、1 最後面 */
export const DEPTH = 2
/** 0 是藏起來 */
export const SCALE = 3
/** 哪幾邊接著別片：上 1、右 2、下 4、左 8 */
export const EDGES = 4
/** 離桌面多高，1 是拿在手上 */
export const LIFT = 5
export const FLASH = 6
/** 外面那一圈：拿著的人的顏色 0xrrggbb，-1 是沒有，`CHOSEN` 是自己選起來的 */
export const RING = 7
export const CHOSEN = -2

export type Rgb = [number, number, number]

/** 桌面的顏色，從網站的風格算出來（`look.ts`） */
export type Look = {
  mat: Rgb
  tray: Rgb
  stitch: Rgb
  shade: Rgb
  /** 裱框的卡紙和木框 */
  paper: Rgb
  frame: Rgb
  /** 接上時閃的光 */
  glow: Rgb
  /** 別人的滑鼠外面那一圈；選起來的片外面也是 */
  tip: Rgb
  /** 選起來的片 */
  pick: Rgb
  /** 影子多濃 */
  dark: number
}

/** 鏡頭：中間對著哪裡（片）、一片多大（CSS 像素，長乘寬的平方根） */
export type Lens = { x: number; y: number; zoom: number }

export type Frame = {
  lens: Lens
  /** 一層一層的前後差多少，影子放在自己那一層的後面一點 */
  layer: number
  /** 放在桌上的片、拿在手上的片，編號由小到大 */
  resting: number[]
  floating: number[]
  /** 底板上淡淡的原圖 0～1 */
  ghost: number
  /** 接在一起的縫看得多清楚 0～1 */
  seam: number
  /** 掃光走到哪、多亮 */
  sweep: [at: number, strength: number]
  /** 裱框長出來多少 0～1 */
  framed: number
}

type Program = { id: WebGLProgram; at: Record<string, WebGLUniformLocation> }
type Level = { vao: WebGLVertexArrayObject; buffers: WebGLBuffer[]; body: Uint32Array; halo: Uint32Array }

/** 一片小於幾個螢幕像素時，一條邊切成幾小段；片少的時候會放得很大，最細的再細一點 */
const detailFor = ({ cols, rows, bends }: Cut): [below: number, detail: number][] => [
  [18, Math.round(8 * bends)],
  [64, Math.round(16 * bends)],
  [Infinity, Math.round((cols * rows > 900 ? 30 : 48) * bends)],
]

/** 拿起來時影子暈多開（片） */
const SOFT = 0.13
/** 拿起來時往左上浮多少（真正的長度） */
const RISE = [-0.00875, -0.035] as const

export class PainterError extends Error {}

export class Painter {
  /** 每一片的資料，改完呼叫 `draw` 就會送進顯示卡 */
  readonly pieces: Float32Array<ArrayBuffer>
  private readonly gl: WebGL2RenderingContext
  private readonly cut: Cut
  /** 一片真正的長寬，面積是 1 */
  private readonly size: [number, number]
  private readonly table: [number, number, number, number]
  private readonly programs: Record<'table' | 'body' | 'halo' | 'blur' | 'cast', Program>
  private readonly picture: WebGLTexture
  private readonly data: WebGLTexture
  private readonly dataRows: number
  private readonly grain: WebGLTexture
  private readonly blank: WebGLVertexArrayObject
  private readonly detail: [below: number, detail: number][]
  private readonly levels: (Level | null)[] = [null, null, null]
  private readonly building = new Set<number>()
  private readonly multi: WEBGL_multi_draw | null
  private counts: Int32Array
  private offsets: Int32Array
  /** 糊影子用的兩張小貼圖，拿起東西時才建立 */
  private soft: { w: number; h: number; textures: WebGLTexture[]; frames: WebGLFramebuffer[] } | null = null
  private look: Look | null = null
  private dead = false
  /** 做好更細的網格，要重畫 */
  onReady = () => {}

  constructor(canvas: HTMLCanvasElement, cut: Cut, picture: ImageBitmap, table: [number, number, number, number]) {
    const gl = canvas.getContext('webgl2', { alpha: true, antialias: true, depth: true, powerPreference: 'high-performance' })
    if (!gl) throw new PainterError('這個瀏覽器不支援 WebGL 2，沒辦法顯示拼圖。更新瀏覽器，或換一台裝置試試。')
    this.gl = gl
    this.cut = cut
    this.table = table
    this.size = pieceSize(picture.width, picture.height, cut.cols, cut.rows)
    const count = cut.cols * cut.rows
    this.detail = detailFor(cut)
    this.dataRows = Math.ceil(count / 64)
    this.pieces = new Float32Array(this.dataRows * 128 * 4)
    this.counts = new Int32Array(count)
    this.offsets = new Int32Array(count)
    this.multi = gl.getExtension('WEBGL_multi_draw')
    this.programs = {
      table: this.program(TABLE),
      body: this.program(BODY),
      halo: this.program(HALO),
      blur: this.program(BLUR),
      cast: this.program(CAST),
    }
    this.picture = this.texture(gl.LINEAR_MIPMAP_LINEAR, gl.LINEAR, gl.CLAMP_TO_EDGE)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, picture)
    gl.generateMipmap(gl.TEXTURE_2D)
    this.data = this.texture(gl.NEAREST, gl.NEAREST, gl.CLAMP_TO_EDGE)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, 128, this.dataRows, 0, gl.RGBA, gl.FLOAT, null)
    this.grain = this.texture(gl.LINEAR_MIPMAP_LINEAR, gl.LINEAR, gl.REPEAT)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, 128, 128, 0, gl.RED, gl.UNSIGNED_BYTE, noise())
    gl.generateMipmap(gl.TEXTURE_2D)
    this.blank = gl.createVertexArray()!
  }

  /** 先做最粗的網格就能開始畫；其他的看縮放到多大再做 */
  async prepare() {
    await this.build(0)
  }

  setLook(look: Look) {
    this.look = look
  }

  destroy() {
    this.dead = true
    const { gl } = this
    for (const p of Object.values(this.programs)) gl.deleteProgram(p.id)
    for (const t of [this.picture, this.data, this.grain, ...(this.soft?.textures ?? [])]) gl.deleteTexture(t)
    for (const f of this.soft?.frames ?? []) gl.deleteFramebuffer(f)
    for (const level of this.levels) {
      if (!level) continue
      gl.deleteVertexArray(level.vao)
      for (const b of level.buffers) gl.deleteBuffer(b)
    }
    gl.deleteVertexArray(this.blank)
  }

  // ---- 每一格 ----

  draw(frame: Frame, width: number, height: number, density: number) {
    const { gl, look } = this
    const zoom = frame.lens.zoom * density
    const level = this.levelFor(zoom)
    if (!look || !level || this.dead || gl.isContextLost()) return
    const [sx, sy] = this.size
    const [vx, vy] = [(sx * zoom * 2) / width, (-sy * zoom * 2) / height]
    const eye = [vx, vy, -frame.lens.x * vx, -frame.lens.y * vy] as const

    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    gl.viewport(0, 0, width, height)
    gl.disable(gl.BLEND)
    gl.disable(gl.DEPTH_TEST)
    gl.depthMask(true)
    gl.clearColor(0, 0, 0, 0)
    gl.clearDepth(1)
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)

    gl.activeTexture(gl.TEXTURE1)
    gl.bindTexture(gl.TEXTURE_2D, this.data)
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 128, this.dataRows, gl.RGBA, gl.FLOAT, this.pieces)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, this.picture)

    this.drawTable(frame, look, zoom, width, height)

    const { body, halo } = this.programs
    const { cols, rows } = this.cut
    for (const program of [body, halo]) {
      gl.useProgram(program.id)
      gl.uniform1i(program.at.uPieces, 1)
      gl.uniform4f(program.at.uView, ...eye)
      gl.uniform2f(program.at.uSize, sx, sy)
      gl.uniform1i(program.at.uCols, cols)
    }
    gl.useProgram(body.id)
    gl.uniform1i(body.at.uPicture, 0)
    gl.uniform2f(body.at.uGrid, cols, rows)
    gl.uniform1f(body.at.uBevel, Math.min(0.075, Math.max(BEVEL, 1.3 / zoom)))
    gl.uniform1f(body.at.uSeam, frame.seam)
    gl.uniform2f(body.at.uRise, ...RISE)
    gl.uniform2f(body.at.uSweep, ...frame.sweep)
    gl.uniform3f(body.at.uGlow, ...look.glow)

    // 放在桌上的
    gl.bindVertexArray(level.vao)
    gl.enable(gl.DEPTH_TEST)
    gl.depthFunc(gl.LESS)
    const resting = this.visible(frame.resting, eye)
    this.drawPieces(level.body, resting)
    gl.enable(gl.BLEND)
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
    gl.depthMask(false)
    this.shadows(level, resting, look, frame.layer, 0)
    this.rings(level, resting, look, zoom, density, frame.layer)

    // 拿在手上的
    const floating = this.visible(frame.floating, eye)
    if (floating.length) {
      this.castSoft(level, floating, look, zoom, width, height)
      gl.bindVertexArray(level.vao)
      // 剛放下、還沒完全貼到桌面的：柔和的影子淡掉，換成貼著桌面的
      this.shadows(level, floating, look, 0, 1)
      gl.depthMask(true)
      gl.clear(gl.DEPTH_BUFFER_BIT)
      gl.enable(gl.DEPTH_TEST)
      gl.useProgram(body.id)
      gl.disable(gl.BLEND)
      this.drawPieces(level.body, floating)
      gl.enable(gl.BLEND)
      gl.depthMask(false)
      this.rings(level, floating, look, zoom, density, frame.layer)
    }
    gl.depthMask(true)
    gl.bindVertexArray(null)
  }

  private drawTable(frame: Frame, look: Look, zoom: number, width: number, height: number) {
    const { gl } = this
    const { id, at } = this.programs.table
    const [sx, sy] = this.size
    const [x0, y0, x1, y1] = this.table
    const span = Math.min((x1 - x0) * sx, (y1 - y0) * sy)
    gl.useProgram(id)
    gl.uniform4f(at.uLens, frame.lens.x * sx, frame.lens.y * sy, width / 2 / zoom, height / 2 / zoom)
    gl.uniform4f(at.uTable, x0 * sx, y0 * sy, x1 * sx, y1 * sy)
    gl.uniform4f(at.uBoard, 0, 0, this.cut.cols * sx, this.cut.rows * sy)
    gl.uniform1f(at.uPixel, 1 / zoom)
    gl.uniform1f(at.uTrim, span * 0.02)
    gl.uniform3f(at.uMat, ...look.mat)
    gl.uniform3f(at.uTray, ...look.tray)
    gl.uniform3f(at.uStitch, ...look.stitch)
    gl.uniform3f(at.uShade, ...look.shade)
    gl.uniform3f(at.uPaper, ...look.paper)
    gl.uniform3f(at.uFrame, ...look.frame)
    gl.uniform1f(at.uDark, look.dark)
    gl.uniform1f(at.uGhost, frame.ghost)
    gl.uniform1f(at.uFramed, frame.framed)
    // 顆粒不管放多大都差不多一兩個像素：取兩種倍率，照縮放的程度混在一起
    const scale = Math.log2(zoom)
    const whole = 2 ** Math.floor(scale) / 128
    gl.uniform3f(at.uGrainAt, whole, whole * 2, scale - Math.floor(scale))
    gl.uniform1i(at.uPicture, 0)
    gl.uniform1i(at.uGrain, 2)
    gl.activeTexture(gl.TEXTURE2)
    gl.bindTexture(gl.TEXTURE_2D, this.grain)
    gl.bindVertexArray(this.blank)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
  }

  /** 貼著桌面的影子，微微浮起來的會寬一點；`fade` 是 1 的話越高越淡。四邊都接著的片沒有影子 */
  private shadows(level: Level, list: number[], look: Look, layer: number, fade: 0 | 1) {
    const { gl } = this
    const { id, at } = this.programs.halo
    gl.useProgram(id)
    gl.uniform2f(at.uWide, 0.075, 0.09)
    gl.uniform4f(at.uShift, 0.014, 0.026, 0.028, 0.052)
    gl.uniform1f(at.uBehind, layer / 2)
    gl.uniform4f(at.uTint, ...look.shade, look.dark)
    gl.uniform1f(at.uLiftFade, fade)
    gl.uniform2f(at.uUse, 0, 0)
    gl.uniform1f(at.uSoft, 1)
    const outer = list.filter((p) => this.pieces[p * STRIDE + EDGES] !== 15)
    this.drawPieces(level.halo, outer)
  }

  /**
   * 拼片外面的一圈。別人拿著的是他的顏色，一條實線再暈開一點；
   * 自己選起來的是強調色，外面再包一圈底色，壓在什麼顏色的圖上都看得清楚
   */
  private rings(level: Level, list: number[], look: Look, zoom: number, density: number, layer: number) {
    const { gl, pieces } = this
    const edge = list.filter((p) => pieces[p * STRIDE + RING] !== -1 && pieces[p * STRIDE + EDGES] !== 15)
    if (!edge.length) return
    const held = edge.filter((p) => pieces[p * STRIDE + RING] >= 0)
    const chosen = edge.filter((p) => pieces[p * STRIDE + RING] === CHOSEN)
    const { id, at } = this.programs.halo
    const line = Math.min(0.09, Math.max(0.022, (2.2 * density) / zoom))
    gl.useProgram(id)
    // 跟著片一起浮起來
    gl.uniform4f(at.uShift, 0, 0, ...RISE)
    gl.uniform1f(at.uBehind, layer / 2)
    gl.uniform1f(at.uLiftFade, 0)
    const draw = (who: number[], wide: number, soft: number, color: Rgb | null, alpha: number) => {
      gl.uniform2f(at.uUse, color ? 0 : 1, 0)
      gl.uniform2f(at.uWide, wide, 0)
      gl.uniform4f(at.uTint, ...(color ?? look.pick), alpha)
      gl.uniform1f(at.uSoft, soft)
      this.drawPieces(level.halo, who)
    }
    draw(held, line * 3.2, 1, null, 0.5)
    draw(held, line, 0, null, 1)
    draw(chosen, line * 2, 0, look.tip, 1)
    draw(chosen, line * 1.25, 0, look.pick, 1)
  }

  private castSoft(level: Level, list: number[], look: Look, zoom: number, width: number, height: number) {
    const { gl } = this
    const soft = this.softTarget(width, height)
    // 糊開的範圍固定大約六格，要暈得越寬就畫得越小張
    const down = Math.max(2, (SOFT * zoom) / 2.4)
    const w = Math.min(soft.w, Math.ceil(width / down))
    const h = Math.min(soft.h, Math.ceil(height / down))
    const part = [w / soft.w, h / soft.h] as const
    const limit = [(w - 0.5) / soft.w, (h - 0.5) / soft.h] as const

    gl.disable(gl.DEPTH_TEST)
    gl.viewport(0, 0, w, h)
    gl.bindFramebuffer(gl.FRAMEBUFFER, soft.frames[0])
    gl.clearColor(0, 0, 0, 0)
    gl.clear(gl.COLOR_BUFFER_BIT)
    const { halo, blur, cast } = this.programs
    gl.useProgram(halo.id)
    gl.uniform2f(halo.at.uWide, 0, 0)
    gl.uniform4f(halo.at.uShift, 0.028, 0.052, 0.056, 0.104)
    gl.uniform1f(halo.at.uBehind, 0)
    gl.uniform2f(halo.at.uUse, 0, 1)
    gl.uniform1f(halo.at.uSoft, 0)
    gl.blendEquation(gl.MAX)
    this.drawPieces(level.halo, list)
    gl.blendEquation(gl.FUNC_ADD)

    gl.disable(gl.BLEND)
    gl.bindVertexArray(this.blank)
    gl.activeTexture(gl.TEXTURE2)
    gl.useProgram(blur.id)
    gl.uniform1i(blur.at.uFrom, 2)
    gl.uniform2f(blur.at.uPart, ...part)
    gl.uniform2f(blur.at.uLimit, ...limit)
    for (const pass of [0, 1]) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, soft.frames[1 - pass])
      gl.bindTexture(gl.TEXTURE_2D, soft.textures[pass])
      gl.uniform2f(blur.at.uStep, pass ? 0 : 1 / soft.w, pass ? 1 / soft.h : 0)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    gl.viewport(0, 0, width, height)
    gl.enable(gl.BLEND)
    gl.useProgram(cast.id)
    gl.bindTexture(gl.TEXTURE_2D, soft.textures[0])
    gl.uniform1i(cast.at.uFrom, 2)
    gl.uniform2f(cast.at.uPart, ...part)
    gl.uniform2f(cast.at.uLimit, ...limit)
    gl.uniform4f(cast.at.uTint, ...look.shade, Math.min(1, look.dark * 1.05))
    gl.drawArrays(gl.TRIANGLES, 0, 3)
  }

  private softTarget(width: number, height: number) {
    const w = Math.ceil(width / 2)
    const h = Math.ceil(height / 2)
    if (this.soft?.w === w && this.soft.h === h) return this.soft
    const { gl } = this
    for (const t of this.soft?.textures ?? []) gl.deleteTexture(t)
    for (const f of this.soft?.frames ?? []) gl.deleteFramebuffer(f)
    gl.activeTexture(gl.TEXTURE2)
    const textures = [0, 1].map(() => {
      const t = this.texture(gl.LINEAR, gl.LINEAR, gl.CLAMP_TO_EDGE)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, w, h, 0, gl.RED, gl.UNSIGNED_BYTE, null)
      return t
    })
    const frames = textures.map((t) => {
      const f = gl.createFramebuffer()!
      gl.bindFramebuffer(gl.FRAMEBUFFER, f)
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0)
      return f
    })
    this.soft = { w, h, textures, frames }
    return this.soft
  }

  /** 畫面外的片不用畫 */
  private visible(list: number[], [ax, ay, bx, by]: readonly [number, number, number, number]): number[] {
    const { cols } = this.cut
    const { pieces } = this
    return list.filter((p) => {
      const at = p * STRIDE
      if (pieces[at + SCALE] < 0.01) return false
      const x = ((p % cols) + 0.5 + pieces[at + X]) * ax + bx
      const y = (Math.floor(p / cols) + 0.5 + pieces[at + Y]) * ay + by
      // 凸耳加影子最多突出去半片多一點
      return Math.abs(x) < 1 + Math.abs(ax) && Math.abs(y) < 1 + Math.abs(ay)
    })
  }

  /** 編號連在一起的合成一次畫，少叫幾次顯示卡 */
  private drawPieces(from: Uint32Array, list: number[]) {
    const { gl, counts, offsets } = this
    let n = 0
    let last = -2
    for (const p of list) {
      if (p === last + 1) {
        counts[n - 1] += from[p + 1] - from[p]
      } else {
        offsets[n] = from[p] * 4
        counts[n++] = from[p + 1] - from[p]
      }
      last = p
    }
    if (!n) return
    if (this.multi && n > 1) {
      this.multi.multiDrawElementsWEBGL(gl.TRIANGLES, counts, 0, gl.UNSIGNED_INT, offsets, 0, n)
    } else {
      for (let i = 0; i < n; i++) gl.drawElements(gl.TRIANGLES, counts[i], gl.UNSIGNED_INT, offsets[i])
    }
  }

  // ---- 準備 ----

  /** 該用哪一種細緻度；還沒做好就先用有的，做好會再畫一次 */
  private levelFor(zoom: number): Level | null {
    const want = this.detail.findIndex(([below]) => zoom < below)
    if (!this.levels[want]) void this.build(want)
    for (let i = want; i >= 0; i--) if (this.levels[i]) return this.levels[i]
    return this.levels.find((level) => level) ?? null
  }

  private async build(index: number) {
    if (this.building.has(index)) return
    this.building.add(index)
    const mesh = await buildMesh(this.cut, ...this.size, this.detail[index][1])
    const { gl } = this
    if (this.dead || gl.isContextLost()) return
    const vao = gl.createVertexArray()!
    gl.bindVertexArray(vao)
    const [vertices, indices] = [gl.createBuffer()!, gl.createBuffer()!]
    gl.bindBuffer(gl.ARRAY_BUFFER, vertices)
    gl.bufferData(gl.ARRAY_BUFFER, mesh.vertices, gl.STATIC_DRAW)
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indices)
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.indices, gl.STATIC_DRAW)
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, VERTEX_BYTES, 0)
    gl.vertexAttribPointer(1, 4, gl.BYTE, true, VERTEX_BYTES, 8)
    gl.vertexAttribIPointer(2, 1, gl.UNSIGNED_SHORT, VERTEX_BYTES, 12)
    gl.vertexAttribIPointer(3, 2, gl.UNSIGNED_BYTE, VERTEX_BYTES, 14)
    for (let i = 0; i < 4; i++) gl.enableVertexAttribArray(i)
    gl.bindVertexArray(null)
    this.levels[index] = { vao, buffers: [vertices, indices], body: mesh.body, halo: mesh.halo }
    this.onReady()
  }

  private texture(min: number, mag: number, wrap: number) {
    const { gl } = this
    const texture = gl.createTexture()!
    gl.bindTexture(gl.TEXTURE_2D, texture)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, min)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, mag)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap)
    return texture
  }

  private program([vertex, fragment]: readonly [string, string]): Program {
    const { gl } = this
    const id = gl.createProgram()!
    for (const [type, source] of [
      [gl.VERTEX_SHADER, vertex],
      [gl.FRAGMENT_SHADER, fragment],
    ] as const) {
      const shader = gl.createShader(type)!
      gl.shaderSource(shader, source)
      gl.compileShader(shader)
      gl.attachShader(id, shader)
      gl.deleteShader(shader)
    }
    gl.linkProgram(id)
    if (!gl.getProgramParameter(id, gl.LINK_STATUS) && !gl.isContextLost()) {
      const shaders = gl.getAttachedShaders(id) ?? []
      const log = [gl.getProgramInfoLog(id), ...shaders.map((s) => gl.getShaderInfoLog(s))].filter(Boolean).join('\n')
      console.error('拼圖的著色器編譯失敗', log)
      throw new PainterError('顯示卡沒辦法畫這張拼圖，換個瀏覽器試試。')
    }
    const at: Program['at'] = {}
    const n = gl.getProgramParameter(id, gl.ACTIVE_UNIFORMS) ?? 0
    for (let i = 0; i < n; i++) {
      const name = gl.getActiveUniform(id, i)!.name
      at[name] = gl.getUniformLocation(id, name)!
    }
    return { id, at }
  }
}

/** 一片的長寬，縮放成面積剛好是 1 */
export function pieceSize(width: number, height: number, cols: number, rows: number): [number, number] {
  const x = Math.sqrt(width / cols / (height / rows))
  return [x, 1 / x]
}

/** 布面的顆粒：雜訊再跟旁邊的平均一下，看起來像短短的纖維 */
function noise() {
  const n = 128
  const raw = Float32Array.from({ length: n * n }, () => Math.random())
  const at = (x: number, y: number) => raw[((y + n) % n) * n + ((x + n) % n)]
  return Uint8Array.from({ length: n * n }, (_, i) => {
    const [x, y] = [i % n, Math.floor(i / n)]
    const v = at(x, y) * 0.5 + (at(x + 1, y) + at(x - 1, y)) * 0.17 + (at(x, y + 1) + at(x + 1, y + 1)) * 0.08
    return Math.round(Math.min(1, Math.max(0, (v - 0.5) * 1.5 + 0.5)) * 255)
  })
}
