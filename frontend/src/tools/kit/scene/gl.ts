// 寫實場景（壁爐、老電視、煎培根）共用的 WebGL2 小工具：著色器、貼圖、畫到貼圖、畫滿整張。
// 這幾個場景大多是「整張畫面算一次」，用不到 three.js 的場景圖，所以直接寫 WebGL2，只多十幾 kB。

export type GL = WebGL2RenderingContext

/** 貼圖的格式。`half`：一格 16 位元的浮點數，可以存比 1 亮的光 */
export type Format = 'rgba8' | 'srgb8' | 'r8' | 'half4' | 'half2' | 'half1' | 'light' | 'full4'

const FORMATS = (gl: GL): Record<Format, [internal: number, format: number, type: number]> => ({
  rgba8: [gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE],
  srgb8: [gl.SRGB8_ALPHA8, gl.RGBA, gl.UNSIGNED_BYTE],
  r8: [gl.R8, gl.RED, gl.UNSIGNED_BYTE],
  half4: [gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT],
  half2: [gl.RG16F, gl.RG, gl.HALF_FLOAT],
  half1: [gl.R16F, gl.RED, gl.HALF_FLOAT],
  // 沒有透明度的亮度圖，比 half4 省一半
  light: [gl.R11F_G11F_B10F, gl.RGB, gl.HALF_FLOAT],
  // 只拿來放資料（火星的位置），不能內插也不能畫上去
  full4: [gl.RGBA32F, gl.RGBA, gl.FLOAT],
})

export interface Tex {
  tex: WebGLTexture
  width: number
  height: number
}

export interface Target extends Tex {
  fbo: WebGLFramebuffer
}

/** 反鋸齒的畫布：畫完用 `resolve` 壓成一張普通的貼圖 */
export interface Multi {
  fbo: WebGLFramebuffer
  width: number
  height: number
  drop(): void
}

export interface Mesh {
  vao: WebGLVertexArrayObject
  count: number
  type: number
}

type Value = number | boolean | readonly number[] | Float32Array | Int32Array | Tex | null | undefined
export type Uniforms = Record<string, Value>

interface Slot {
  at: WebGLUniformLocation
  type: number
  size: number
  /** 貼圖綁在第幾格 */
  unit: number
}

const VERT = `#version 300 es
out vec2 uv;
void main() {
  vec2 p = vec2(gl_VertexID == 1 ? 3. : -1., gl_VertexID == 2 ? 3. : -1.);
  uv = p * .5 + .5;
  gl_Position = vec4(p, 0., 1.);
}`

const HEAD = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
`

export class Shader {
  readonly program: WebGLProgram
  private slots = new Map<string, Slot>()
  private gl: GL
  private parts: WebGLShader[]
  private linked = false
  private name: string

  constructor(gl: GL, name: string, frag: string, vert = VERT) {
    this.gl = gl
    this.name = name
    const part = (kind: number, text: string) => {
      const s = gl.createShader(kind)!
      gl.shaderSource(s, text)
      gl.compileShader(s)
      return s
    }
    this.program = gl.createProgram()!
    this.parts = [part(gl.VERTEX_SHADER, vert), part(gl.FRAGMENT_SHADER, HEAD + frag)]
    for (const s of this.parts) gl.attachShader(this.program, s)
    gl.linkProgram(this.program)
  }

  /** 真的要用時才去問編好了沒：一次送出去好幾個，驅動可以同時編 */
  private ready() {
    if (this.linked) return
    this.linked = true
    const { gl, program } = this
    if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost()) {
      const log = this.parts.map((s) => gl.getShaderInfoLog(s)).join('\n') + (gl.getProgramInfoLog(program) ?? '')
      throw new Error(`著色器 ${this.name}：${log}`)
    }
    for (const s of this.parts) gl.deleteShader(s)
    let unit = 0
    const count = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS) as number
    for (let i = 0; i < count; i++) {
      const info = gl.getActiveUniform(program, i)!
      const at = gl.getUniformLocation(program, info.name)
      if (!at) continue
      const sampler = info.type === gl.SAMPLER_2D || info.type === gl.SAMPLER_3D || info.type === gl.SAMPLER_CUBE || info.type === gl.SAMPLER_2D_ARRAY
      this.slots.set(info.name.replace(/\[0\]$/, ''), { at, type: info.type, size: info.size, unit: sampler ? unit++ : -1 })
    }
  }

  use(values: Uniforms) {
    this.ready()
    const { gl } = this
    gl.useProgram(this.program)
    for (const [name, v] of Object.entries(values)) {
      const slot = this.slots.get(name)
      // 沒用到的變數會被驅動拿掉，不算錯
      if (!slot || v === undefined) continue
      if (slot.unit >= 0) {
        gl.activeTexture(gl.TEXTURE0 + slot.unit)
        gl.bindTexture(gl.TEXTURE_2D, (v as Tex | null)?.tex ?? null)
        gl.uniform1i(slot.at, slot.unit)
        continue
      }
      this.set(slot, v as number | boolean | readonly number[] | Float32Array)
    }
  }

  private set(slot: Slot, v: number | boolean | readonly number[] | Float32Array | Int32Array) {
    const { gl } = this
    const list = typeof v === 'number' || typeof v === 'boolean' ? [Number(v)] : v
    switch (slot.type) {
      case gl.FLOAT:
        return gl.uniform1fv(slot.at, list)
      case gl.FLOAT_VEC2:
        return gl.uniform2fv(slot.at, list)
      case gl.FLOAT_VEC3:
        return gl.uniform3fv(slot.at, list)
      case gl.FLOAT_VEC4:
        return gl.uniform4fv(slot.at, list)
      case gl.INT:
      case gl.BOOL:
        return gl.uniform1iv(slot.at, list)
      case gl.INT_VEC2:
        return gl.uniform2iv(slot.at, list)
      case gl.INT_VEC3:
        return gl.uniform3iv(slot.at, list)
      case gl.INT_VEC4:
        return gl.uniform4iv(slot.at, list)
      case gl.FLOAT_MAT3:
        return gl.uniformMatrix3fv(slot.at, false, list)
      case gl.FLOAT_MAT4:
        return gl.uniformMatrix4fv(slot.at, false, list)
    }
  }
}

/** 一個 WebGL2 畫布，加上這幾個場景會用到的東西 */
export class Kit {
  readonly gl: GL
  /** 能不能畫到浮點數的貼圖（光比 1 亮、流體的速度都要）；不行的話場景只能給靜態的照片 */
  readonly float: boolean
  private empty: WebGLVertexArrayObject
  private made: (() => void)[] = []

  constructor(canvas: HTMLCanvasElement, options: WebGLContextAttributes = {}) {
    const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, stencil: false, powerPreference: 'high-performance', preserveDrawingBuffer: false, ...options })
    if (!gl) throw new Error('這個瀏覽器沒有 WebGL2')
    this.gl = gl
    this.float = !!gl.getExtension('EXT_color_buffer_float') || !!gl.getExtension('EXT_color_buffer_half_float')
    gl.getExtension('OES_texture_float_linear')
    this.empty = gl.createVertexArray()!
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE)
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)
  }

  shader(name: string, frag: string, vert?: string) {
    const s = new Shader(this.gl, name, frag, vert)
    this.made.push(() => this.gl.deleteProgram(s.program))
    return s
  }

  /** 開一張貼圖。`mips`：之後要用縮小版 */
  texture(width: number, height: number, format: Format, options: { linear?: boolean; repeat?: boolean; mips?: boolean; data?: ArrayBufferView | null } = {}): Tex {
    const { gl } = this
    const { linear = true, repeat = false, mips = false, data = null } = options
    const tex = gl.createTexture()!
    gl.bindTexture(gl.TEXTURE_2D, tex)
    const [internal, form, type] = FORMATS(gl)[format]
    const levels = mips ? Math.floor(Math.log2(Math.max(width, height))) + 1 : 1
    gl.texStorage2D(gl.TEXTURE_2D, levels, internal, width, height)
    if (data) gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, width, height, form, type, data)
    this.sampling(linear, repeat, mips)
    this.made.push(() => gl.deleteTexture(tex))
    return { tex, width, height }
  }

  private sampling(linear: boolean, repeat: boolean, mips: boolean) {
    const { gl } = this
    const wrap = repeat ? gl.REPEAT : gl.CLAMP_TO_EDGE
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, linear ? gl.LINEAR : gl.NEAREST)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mips ? gl.LINEAR_MIPMAP_LINEAR : linear ? gl.LINEAR : gl.NEAREST)
  }

  /** 圖片 → 貼圖。第一列在上面（uv 的 y = 0 是圖片的上緣） */
  picture(image: TexImageSource, options: { color?: boolean; repeat?: boolean; mips?: boolean; linear?: boolean } = {}): Tex {
    const { gl } = this
    const { color = false, repeat = false, mips = true, linear = true } = options
    const size = image as { width: number; height: number; videoWidth?: number; videoHeight?: number }
    const width = size.videoWidth || size.width
    const height = size.videoHeight || size.height
    const tex = gl.createTexture()!
    gl.bindTexture(gl.TEXTURE_2D, tex)
    gl.texImage2D(gl.TEXTURE_2D, 0, color ? gl.SRGB8_ALPHA8 : gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, image)
    if (mips) gl.generateMipmap(gl.TEXTURE_2D)
    this.sampling(linear, repeat, mips)
    this.made.push(() => gl.deleteTexture(tex))
    return { tex, width, height }
  }

  target(width: number, height: number, format: Format, options: { linear?: boolean; repeat?: boolean; mips?: boolean; depth?: boolean } = {}): Target {
    const { gl } = this
    const t = this.texture(width, height, format, options)
    const fbo = gl.createFramebuffer()!
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t.tex, 0)
    if (options.depth) {
      const depth = gl.createRenderbuffer()!
      gl.bindRenderbuffer(gl.RENDERBUFFER, depth)
      gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, width, height)
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth)
      this.made.push(() => gl.deleteRenderbuffer(depth))
    }
    gl.viewport(0, 0, width, height)
    gl.clearColor(0, 0, 0, 0)
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
    this.made.push(() => gl.deleteFramebuffer(fbo))
    return { ...t, fbo }
  }

  /** 反鋸齒的畫布（一定有深度）；`samples` 是一點取幾次 */
  multi(width: number, height: number, samples: number, format: 'half4' | 'rgba8' = 'half4'): Multi {
    const { gl } = this
    const n = Math.min(samples, gl.getParameter(gl.MAX_SAMPLES) as number)
    const internal = FORMATS(gl)[format][0]
    const fbo = gl.createFramebuffer()!
    const parts = [internal, gl.DEPTH_COMPONENT24].map((kind) => {
      const b = gl.createRenderbuffer()!
      gl.bindRenderbuffer(gl.RENDERBUFFER, b)
      gl.renderbufferStorageMultisample(gl.RENDERBUFFER, n, kind, width, height)
      return b
    })
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo)
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, parts[0])
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, parts[1])
    const drop = () => {
      for (const b of parts) gl.deleteRenderbuffer(b)
      gl.deleteFramebuffer(fbo)
    }
    this.made.push(drop)
    return { fbo, width, height, drop }
  }

  resolve(from: Multi, to: Target) {
    const { gl } = this
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, from.fbo)
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, to.fbo)
    gl.blitFramebuffer(0, 0, from.width, from.height, 0, 0, to.width, to.height, gl.COLOR_BUFFER_BIT, gl.NEAREST)
    gl.invalidateFramebuffer(gl.READ_FRAMEBUFFER, [gl.COLOR_ATTACHMENT0, gl.DEPTH_ATTACHMENT])
  }

  /** 模型。`layout`：每個屬性幾個數字、什麼型別、離這一點的開頭幾個位元組；照順序是 location 0、1、2… */
  mesh(data: BufferSource, stride: number, layout: readonly { size: number; type: 'f32' | 'u16' | 'i8' | 'u8' | 'f16'; at: number }[], index: Uint16Array | Uint32Array, dynamic = false): Mesh & { buffer: WebGLBuffer } {
    const { gl } = this
    const vao = gl.createVertexArray()!
    gl.bindVertexArray(vao)
    const buffer = gl.createBuffer()!
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
    gl.bufferData(gl.ARRAY_BUFFER, data, dynamic ? gl.DYNAMIC_DRAW : gl.STATIC_DRAW)
    const types = { f32: gl.FLOAT, u16: gl.UNSIGNED_SHORT, i8: gl.BYTE, u8: gl.UNSIGNED_BYTE, f16: gl.HALF_FLOAT }
    layout.forEach((l, i) => {
      gl.enableVertexAttribArray(i)
      gl.vertexAttribPointer(i, l.size, types[l.type], l.type !== 'f32' && l.type !== 'f16', stride, l.at)
    })
    const order = gl.createBuffer()!
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, order)
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, index, gl.STATIC_DRAW)
    gl.bindVertexArray(null)
    this.made.push(() => {
      gl.deleteVertexArray(vao)
      gl.deleteBuffer(buffer)
      gl.deleteBuffer(order)
    })
    return { vao, buffer, count: index.length, type: index instanceof Uint16Array ? gl.UNSIGNED_SHORT : gl.UNSIGNED_INT }
  }

  /** 畫一個模型到現在綁著的畫布（先用 `bind` 或 `bindFramebuffer` 指定） */
  draw(shader: Shader, mesh: Mesh, values: Uniforms, copies = 1) {
    const { gl } = this
    shader.use(values)
    gl.bindVertexArray(mesh.vao)
    if (copies === 1) gl.drawElements(gl.TRIANGLES, mesh.count, mesh.type, 0)
    else gl.drawElementsInstanced(gl.TRIANGLES, mesh.count, mesh.type, 0, copies)
  }

  /** 一張貼圖不要了（換尺寸的時候），馬上還給顯示卡 */
  drop(t: Tex | Target | null | undefined) {
    if (!t) return
    this.gl.deleteTexture(t.tex)
    if ('fbo' in t) this.gl.deleteFramebuffer(t.fbo)
  }

  bind(to: Target | Multi | null) {
    const { gl } = this
    gl.bindFramebuffer(gl.FRAMEBUFFER, to?.fbo ?? null)
    if (to) gl.viewport(0, 0, to.width, to.height)
    else gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight)
  }

  /** 整張畫一次；`to` 是 null 就畫到螢幕，`box` 是只畫其中一塊（左、下、寬、高，像素） */
  fill(shader: Shader, to: Target | Multi | null, values: Uniforms, blend?: 'add' | 'over', box?: readonly [number, number, number, number]) {
    const { gl } = this
    this.bind(to)
    if (box) gl.viewport(...box)
    shader.use(values)
    gl.bindVertexArray(this.empty)
    gl.disable(gl.DEPTH_TEST)
    if (blend) {
      gl.enable(gl.BLEND)
      gl.blendFunc(gl.ONE, blend === 'add' ? gl.ONE : gl.ONE_MINUS_SRC_ALPHA)
    } else gl.disable(gl.BLEND)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
  }

  /** 畫 `count` 份沒有頂點資料的圖形（位置在頂點著色器用 gl_VertexID、gl_InstanceID 算） */
  many(shader: Shader, to: Target | Multi | null, values: Uniforms, vertices: number, count: number, mode: 'strip' | 'triangles' = 'strip') {
    if (count <= 0) return
    const { gl } = this
    this.bind(to)
    shader.use(values)
    gl.bindVertexArray(this.empty)
    gl.drawArraysInstanced(mode === 'strip' ? gl.TRIANGLE_STRIP : gl.TRIANGLES, 0, vertices, count)
  }

  /** 關掉分頁或換工具時把東西全部還回去 */
  dispose() {
    for (const undo of this.made.splice(0)) undo()
    this.gl.deleteVertexArray(this.empty)
    this.gl.getExtension('WEBGL_lose_context')?.loseContext()
  }
}

/** 兩張輪流用的貼圖：讀 `from`、寫 `to`，寫完交換 */
export class Pair {
  from: Target
  to: Target
  constructor(kit: Kit, width: number, height: number, format: Format, options: { linear?: boolean } = {}) {
    this.from = kit.target(width, height, format, options)
    this.to = kit.target(width, height, format, options)
  }
  swap() {
    const t = this.from
    this.from = this.to
    this.to = t
  }
}
