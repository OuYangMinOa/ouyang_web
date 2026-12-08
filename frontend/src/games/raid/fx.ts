// 特效：粒子（位置在顯示卡上照初速、重力、阻力算，一個 draw call）、擴散的光環、閃光、閃電、光束、碎石、短暫的光源。
// 所有東西都是事先做好一池子重複用，打起來不會一直配置記憶體。
import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  Color,
  CylinderGeometry,
  DodecahedronGeometry,
  DoubleSide,
  DynamicDrawUsage,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  NormalBlending,
  PlaneGeometry,
  PointLight,
  Points,
  Quaternion,
  ShaderMaterial,
  Sprite,
  SpriteMaterial,
  Vector3,
  type Camera,
  type Scene,
} from 'three'

const UP = new Vector3(0, 1, 0)
const tmpColor = new Color()
const tmpA = new Vector3()
const tmpB = new Vector3()
const tmpC = new Vector3()
const tmpQ = new Quaternion()
const tmpM = new Matrix4()
const tmpS = new Vector3()

export const rand = (lo: number, hi: number) => lo + Math.random() * (hi - lo)

const particleVertex = /* glsl */ `
  attribute vec3 aVel;
  attribute vec3 aColor;
  attribute vec4 aMisc;
  attribute vec2 aExtra;
  uniform float uTime;
  uniform float uScale;
  varying vec3 vColor;
  varying float vFade;
  void main() {
    float age = uTime - aMisc.x;
    float k = age / aMisc.y;
    if ( age < 0.0 || k >= 1.0 ) {
      gl_Position = vec4( 2.0, 2.0, 2.0, 1.0 );
      gl_PointSize = 0.0;
      vFade = 0.0;
      vColor = vec3( 0.0 );
      return;
    }
    float drag = aExtra.x;
    float travel = drag > 0.001 ? ( 1.0 - exp( -drag * age ) ) / drag : age;
    vec3 p = position + aVel * travel + vec3( 0.0, -0.5 * aMisc.w * age * age, 0.0 );
    vec4 mv = modelViewMatrix * vec4( p, 1.0 );
    gl_Position = projectionMatrix * mv;
    gl_PointSize = aMisc.z * ( 1.0 + aExtra.y * k ) * uScale / max( 0.1, -mv.z );
    vFade = smoothstep( 0.0, 0.06, k ) * pow( 1.0 - k, 1.4 );
    vColor = aColor;
  }
`
const particleFragment = /* glsl */ `
  uniform float uSoft;
  varying vec3 vColor;
  varying float vFade;
  void main() {
    float d = length( gl_PointCoord - 0.5 ) * 2.0;
    float a = smoothstep( 1.0, 0.0, d );
    a = mix( a * a, a, uSoft );
    gl_FragColor = vec4( vColor, a * vFade * mix( 1.0, 0.55, uSoft ) );
  }
`

class Particles {
  readonly points: Points
  private readonly n: number
  private cursor = 0
  private readonly pos: BufferAttribute
  private readonly vel: BufferAttribute
  private readonly col: BufferAttribute
  private readonly misc: BufferAttribute
  private readonly extra: BufferAttribute
  private readonly material: ShaderMaterial
  private lo = Infinity
  private hi = -1
  private wrapped = false

  constructor(n: number, additive: boolean) {
    this.n = n
    const geometry = new BufferGeometry()
    const attr = (size: number) => {
      const a = new BufferAttribute(new Float32Array(n * size), size)
      a.setUsage(DynamicDrawUsage)
      return a
    }
    this.pos = attr(3)
    this.vel = attr(3)
    this.col = attr(3)
    this.misc = attr(4)
    this.extra = attr(2)
    // 還沒用過的粒子：出生時間很久以前
    for (let i = 0; i < n; i++) this.misc.setXYZW(i, -1e6, 1, 0, 0)
    geometry.setAttribute('position', this.pos)
    geometry.setAttribute('aVel', this.vel)
    geometry.setAttribute('aColor', this.col)
    geometry.setAttribute('aMisc', this.misc)
    geometry.setAttribute('aExtra', this.extra)
    this.material = new ShaderMaterial({
      vertexShader: particleVertex,
      fragmentShader: particleFragment,
      uniforms: { uTime: { value: 0 }, uScale: { value: 600 }, uSoft: { value: additive ? 0 : 1 } },
      blending: additive ? AdditiveBlending : NormalBlending,
      transparent: true,
      depthWrite: false,
    })
    this.points = new Points(geometry, this.material)
    this.points.frustumCulled = false
    this.points.renderOrder = additive ? 6 : 5
  }

  emit(
    time: number,
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    r: number,
    g: number,
    b: number,
    size: number,
    life: number,
    gravity: number,
    drag: number,
    grow: number,
  ) {
    const i = this.cursor
    this.cursor = (i + 1) % this.n
    if (this.cursor === 0) this.wrapped = true
    this.pos.setXYZ(i, x, y, z)
    this.vel.setXYZ(i, vx, vy, vz)
    this.col.setXYZ(i, r, g, b)
    this.misc.setXYZW(i, time, life, size, gravity)
    this.extra.setXY(i, drag, grow)
    if (i < this.lo) this.lo = i
    if (i > this.hi) this.hi = i
  }

  flush(time: number, scale: number) {
    this.material.uniforms.uTime.value = time
    this.material.uniforms.uScale.value = scale
    if (this.hi < 0) return
    const lo = this.wrapped ? 0 : this.lo
    const hi = this.wrapped ? this.n - 1 : this.hi
    for (const a of [this.pos, this.vel, this.col, this.misc, this.extra]) {
      a.clearUpdateRanges()
      a.addUpdateRange(lo * a.itemSize, (hi - lo + 1) * a.itemSize)
      a.needsUpdate = true
    }
    this.lo = Infinity
    this.hi = -1
    this.wrapped = false
  }

  dispose() {
    this.points.geometry.dispose()
    this.material.dispose()
  }
}

const ringVertex = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
  }
`
const ringFragment = /* glsl */ `
  uniform vec3 uColor;
  uniform float uAlpha;
  uniform float uWidth;
  varying vec2 vUv;
  void main() {
    float d = length( vUv - 0.5 ) * 2.0;
    float ring = smoothstep( 1.0 - uWidth, 1.0 - uWidth * 0.45, d ) * smoothstep( 1.0, 1.0 - uWidth * 0.12, d );
    float inner = d * d * 0.16 * step( d, 1.0 - uWidth * 0.45 );
    gl_FragColor = vec4( uColor, ( ring + inner ) * uAlpha );
  }
`

type Ring = { mesh: Mesh; material: ShaderMaterial; age: number; life: number; r0: number; r1: number; face: boolean; alpha: number }
type Flash = { sprite: Sprite; age: number; life: number; size: number; grow: number; alpha: number }
type Glow = { light: PointLight; age: number; life: number; power: number }
type Bolt = {
  a: Vector3
  b: Vector3
  color: Color
  width: number
  age: number
  life: number
  jag: number
  segs: number
  pts: Float32Array
  next: number
  fork: number
}
type Rock = { x: number; y: number; z: number; vx: number; vy: number; vz: number; spin: number; axis: Vector3; size: number; age: number; life: number }

function glowTexture(): CanvasTexture {
  const size = 128
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const g = canvas.getContext('2d')!
  const grad = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2)
  grad.addColorStop(0, 'rgba(255,255,255,1)')
  grad.addColorStop(0.18, 'rgba(255,255,255,0.75)')
  grad.addColorStop(0.45, 'rgba(255,255,255,0.22)')
  grad.addColorStop(1, 'rgba(255,255,255,0)')
  g.fillStyle = grad
  g.fillRect(0, 0, size, size)
  return new CanvasTexture(canvas)
}

const MAX_SEGMENTS = 360

export type BurstOptions = {
  /** 往外飛的速度（公尺／秒）、隨機的比例 */
  speed?: number
  /** 往上多飛一點 */
  up?: number
  size?: number
  life?: number
  gravity?: number
  drag?: number
  grow?: number
  /** 亮度倍數（超過 1 會泛光） */
  glow?: number
  /** 一開始散開的半徑 */
  spread?: number
  /** 煙（不發光、會擋住後面） */
  smoke?: boolean
  /** 只往這個方向的半球飛 */
  dir?: Vector3
}

export class Fx {
  readonly group = new Group()
  /** 鏡頭震動（0～1，自己會退） */
  trauma = 0
  private readonly calm = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
  /** 聽的人（鏡頭看著的地方）：離得遠的爆炸震得小 */
  readonly listener = new Vector3()
  private time = 0
  private readonly glowing: Particles
  private readonly smoke: Particles
  private readonly rings: Ring[] = []
  private readonly flashes: Flash[] = []
  private readonly glows: Glow[] = []
  private readonly bolts: Bolt[] = []
  private readonly boltMesh: InstancedMesh
  private readonly rocks: Rock[] = []
  private readonly rockMesh: InstancedMesh
  /** 一團柔和的光（別的地方做發光的小圖也用這張） */
  readonly texture = glowTexture()
  private readonly ringGeometry = new PlaneGeometry(2, 2)
  /** 粒子數量的倍數（畫質低時少一點） */
  density = 1

  constructor(scene: Scene, particles: number) {
    scene.add(this.group)
    this.glowing = new Particles(particles, true)
    this.smoke = new Particles(Math.round(particles / 4), false)
    this.group.add(this.smoke.points, this.glowing.points)

    for (let i = 0; i < 40; i++) {
      const material = new ShaderMaterial({
        vertexShader: ringVertex,
        fragmentShader: ringFragment,
        uniforms: { uColor: { value: new Color() }, uAlpha: { value: 0 }, uWidth: { value: 0.25 } },
        blending: AdditiveBlending,
        transparent: true,
        depthWrite: false,
        side: DoubleSide,
      })
      const mesh = new Mesh(this.ringGeometry, material)
      mesh.visible = false
      mesh.renderOrder = 4
      this.group.add(mesh)
      this.rings.push({ mesh, material, age: 0, life: 0, r0: 0, r1: 1, face: false, alpha: 1 })
    }
    for (let i = 0; i < 40; i++) {
      const material = new SpriteMaterial({ map: this.texture, blending: AdditiveBlending, transparent: true, depthWrite: false })
      const sprite = new Sprite(material)
      sprite.visible = false
      sprite.renderOrder = 7
      this.group.add(sprite)
      this.flashes.push({ sprite, age: 0, life: 0, size: 1, grow: 0.6, alpha: 1 })
    }
    for (let i = 0; i < 5; i++) {
      const light = new PointLight(0xffffff, 0, 30, 1.6)
      this.group.add(light)
      this.glows.push({ light, age: 0, life: 0, power: 0 })
    }

    const segment = new CylinderGeometry(1, 1, 1, 5, 1, true)
    segment.translate(0, 0.5, 0)
    this.boltMesh = new InstancedMesh(
      segment,
      new MeshBasicMaterial({ color: 0xffffff, blending: AdditiveBlending, transparent: true, depthWrite: false, side: DoubleSide }),
      MAX_SEGMENTS,
    )
    this.boltMesh.instanceMatrix.setUsage(DynamicDrawUsage)
    this.boltMesh.count = 0
    this.boltMesh.frustumCulled = false
    this.boltMesh.renderOrder = 7
    this.boltMesh.setColorAt(0, tmpColor.setRGB(1, 1, 1))
    this.group.add(this.boltMesh)

    this.rockMesh = new InstancedMesh(
      new DodecahedronGeometry(1, 0),
      new MeshStandardMaterial({ color: 0x6a6f82, roughness: 0.95, flatShading: true }),
      70,
    )
    this.rockMesh.instanceMatrix.setUsage(DynamicDrawUsage)
    this.rockMesh.count = 0
    this.rockMesh.frustumCulled = false
    this.rockMesh.castShadow = true
    this.group.add(this.rockMesh)
  }

  /** 一顆粒子；`color` 是 0xRRGGBB，`glow` 是亮度倍數 */
  spark(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    color: number,
    size: number,
    life: number,
    gravity = 0,
    drag = 0,
    glow = 1.6,
    grow = 0,
    smoke = false,
  ) {
    tmpColor.setHex(color)
    const k = smoke ? 1 : glow
    ;(smoke ? this.smoke : this.glowing).emit(this.time, x, y, z, vx, vy, vz, tmpColor.r * k, tmpColor.g * k, tmpColor.b * k, size, life, gravity, drag, grow)
  }

  /** 從一點炸開的一團粒子 */
  burst(at: Vector3, count: number, color: number, o: BurstOptions = {}) {
    const n = Math.max(1, Math.round(count * this.density))
    const speed = o.speed ?? 6
    const size = o.size ?? 0.35
    const life = o.life ?? 0.6
    const spread = o.spread ?? 0
    tmpColor.setHex(color)
    const k = o.smoke ? 1 : (o.glow ?? 1.8)
    const r = tmpColor.r * k
    const g = tmpColor.g * k
    const b = tmpColor.b * k
    const set = o.smoke ? this.smoke : this.glowing
    for (let i = 0; i < n; i++) {
      // 球面上均勻的方向
      const u = Math.random() * 2 - 1
      const a = Math.random() * Math.PI * 2
      const s = Math.sqrt(1 - u * u)
      let dx = s * Math.cos(a)
      let dy = u
      let dz = s * Math.sin(a)
      if (o.dir && dx * o.dir.x + dy * o.dir.y + dz * o.dir.z < 0) {
        dx = -dx
        dy = -dy
        dz = -dz
      }
      const v = speed * (0.35 + Math.random() * 0.65)
      set.emit(
        this.time,
        at.x + dx * spread,
        at.y + dy * spread,
        at.z + dz * spread,
        dx * v,
        dy * v + (o.up ?? 0),
        dz * v,
        r,
        g,
        b,
        size * (0.6 + Math.random() * 0.8),
        life * (0.6 + Math.random() * 0.8),
        o.gravity ?? 0,
        o.drag ?? 2.5,
        o.grow ?? 0,
      )
    }
  }

  /** 擴散的光環：平貼地面，或 `face` 是 true 時永遠面向鏡頭 */
  ring(at: Vector3, r0: number, r1: number, life: number, color: number, o: { width?: number; face?: boolean; glow?: number; normal?: Vector3 } = {}) {
    let ring = this.rings[0]
    for (const r of this.rings) {
      if (!r.mesh.visible) {
        ring = r
        break
      }
      if (r.life - r.age < ring.life - ring.age) ring = r
    }
    ring.age = 0
    ring.life = life
    ring.r0 = r0
    ring.r1 = r1
    ring.face = o.face === true
    ring.alpha = 1
    ring.mesh.visible = true
    ring.mesh.position.copy(at)
    if (o.normal) ring.mesh.quaternion.setFromUnitVectors(tmpA.set(0, 0, 1), o.normal)
    else if (!ring.face) ring.mesh.rotation.set(-Math.PI / 2, 0, 0)
    ring.mesh.scale.setScalar(r0)
    ;(ring.material.uniforms.uColor.value as Color).setHex(color).multiplyScalar(o.glow ?? 2.2)
    ring.material.uniforms.uWidth.value = o.width ?? 0.28
    ring.material.uniforms.uAlpha.value = 1
  }

  /** 一團光（面向鏡頭），很快變大變淡 */
  flash(at: Vector3, size: number, color: number, life = 0.22, glow = 3, grow = 0.7) {
    let flash = this.flashes[0]
    for (const f of this.flashes) {
      if (!f.sprite.visible) {
        flash = f
        break
      }
      if (f.life - f.age < flash.life - flash.age) flash = f
    }
    flash.age = 0
    flash.life = life
    flash.size = size
    flash.grow = grow
    flash.sprite.visible = true
    flash.sprite.position.copy(at)
    flash.sprite.scale.setScalar(size)
    flash.sprite.material.color.setHex(color).multiplyScalar(glow)
    flash.sprite.material.opacity = 1
  }

  /** 短暫的光源：照亮附近的地面和角色 */
  light(at: Vector3, color: number, power: number, life: number, distance = 30) {
    let glow = this.glows[0]
    for (const g of this.glows) {
      if (g.life - g.age <= 0) {
        glow = g
        break
      }
      if (g.power * (1 - g.age / g.life) < glow.power * (1 - glow.age / glow.life)) glow = g
    }
    // 光源離表面太近會整塊曝掉：亮度收斂、位置抬高一點
    power *= 0.4
    glow.age = 0
    glow.life = life
    glow.power = power
    glow.light.position.copy(at)
    glow.light.position.y = Math.max(2.4, at.y + 0.6)
    glow.light.color.setHex(color)
    glow.light.distance = distance
    glow.light.intensity = power
  }

  /** 一道閃電：`jag` 是彎折的幅度（公尺），`fork` 是分岔的數量 */
  bolt(a: Vector3, b: Vector3, color: number, o: { width?: number; life?: number; jag?: number; segs?: number; glow?: number; fork?: number } = {}) {
    if (this.bolts.length >= 28) this.bolts.shift()
    const segs = o.segs ?? Math.max(4, Math.min(14, Math.round(a.distanceTo(b) / 2.2)))
    this.bolts.push({
      a: a.clone(),
      b: b.clone(),
      color: new Color(color).multiplyScalar(o.glow ?? 3.2),
      width: o.width ?? 0.1,
      age: 0,
      life: o.life ?? 0.2,
      jag: o.jag ?? 0.9,
      segs,
      pts: new Float32Array((segs + 1) * 3),
      next: 0,
      fork: o.fork ?? 0,
    })
  }

  /** 飛出去的碎石 */
  debris(at: Vector3, count: number, speed: number) {
    const n = Math.round(count * this.density)
    for (let i = 0; i < n; i++) {
      if (this.rocks.length >= 70) this.rocks.shift()
      const a = Math.random() * Math.PI * 2
      const v = speed * (0.3 + Math.random() * 0.7)
      this.rocks.push({
        x: at.x + Math.cos(a) * 0.6,
        y: at.y + 0.2,
        z: at.z + Math.sin(a) * 0.6,
        vx: Math.cos(a) * v,
        vy: speed * (0.6 + Math.random() * 0.9),
        vz: Math.sin(a) * v,
        spin: rand(2, 9),
        axis: new Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize(),
        size: rand(0.12, 0.42),
        age: 0,
        life: rand(1.2, 2.2),
      })
    }
  }

  /** 震一下；`at` 有給的話離得遠就震得小 */
  shake(amount: number, at?: Vector3) {
    // 系統設定了「減少動態效果」就不晃鏡頭
    if (this.calm) return
    const k = at ? 1 / (1 + at.distanceTo(this.listener) / 22) : 1
    this.trauma = Math.min(1, this.trauma + amount * k)
  }

  /** 爆炸：閃光、光環、火花、光源（各種法術打中、流星落地共用） */
  explode(at: Vector3, color: number, size: number, o: { sparks?: number; smoke?: boolean; ring?: boolean; shake?: number } = {}) {
    this.flash(at, size * 3.2, color, 0.24, 3.2)
    this.flash(at, size * 1.3, 0xffffff, 0.12, 4)
    if (o.ring !== false) this.ring(at, size * 0.3, size * 2.2, 0.35, color, { face: true, width: 0.35 })
    this.burst(at, o.sparks ?? 14 + size * 8, color, { speed: 5 + size * 5, size: 0.22 + size * 0.1, life: 0.5 + size * 0.12, gravity: 6, drag: 2.2 })
    if (o.smoke) this.burst(at, 5 + size * 3, 0x2a2630, { speed: 2 + size, size: 1.2 + size * 0.6, life: 1.1, drag: 1.6, grow: 1.6, up: 1.5, smoke: true })
    this.light(at, color, 50 + size * 60, 0.3, 14 + size * 8)
    if (o.shake) this.shake(o.shake, at)
  }

  update(dt: number, camera: Camera, scale: number) {
    this.time += dt
    this.trauma = Math.max(0, this.trauma - dt * 1.7)
    this.glowing.flush(this.time, scale)
    this.smoke.flush(this.time, scale)

    for (const r of this.rings) {
      if (!r.mesh.visible) continue
      r.age += dt
      const k = r.age / r.life
      if (k >= 1) {
        r.mesh.visible = false
        continue
      }
      const e = 1 - (1 - k) ** 3
      r.mesh.scale.setScalar(r.r0 + (r.r1 - r.r0) * e)
      r.material.uniforms.uAlpha.value = (1 - k) ** 1.5
      if (r.face) r.mesh.quaternion.copy(camera.quaternion)
    }
    for (const f of this.flashes) {
      if (!f.sprite.visible) continue
      f.age += dt
      const k = f.age / f.life
      if (k >= 1) {
        f.sprite.visible = false
        continue
      }
      const size = f.size * (1 + f.grow * k)
      f.sprite.scale.setScalar(size)
      // 佔掉太多畫面的閃光自己變淡，幾個人的招式疊在一起也不會整片發白
      const cover = size / Math.max(2, f.sprite.position.distanceTo(camera.position))
      f.sprite.material.opacity = (1 - k) ** 2 * Math.min(1, 0.42 / cover)
    }
    for (const g of this.glows) {
      if (g.life <= 0) continue
      g.age += dt
      const k = g.age / g.life
      g.light.intensity = k >= 1 ? 0 : g.power * (1 - k) ** 2
      if (k >= 1) g.life = 0
    }
    this.updateBolts(dt)
    this.updateRocks(dt)
  }

  private updateBolts(dt: number) {
    let n = 0
    const put = (ax: number, ay: number, az: number, bx: number, by: number, bz: number, width: number, color: Color, fade: number) => {
      if (n >= MAX_SEGMENTS) return
      tmpA.set(ax, ay, az)
      tmpB.set(bx - ax, by - ay, bz - az)
      const len = tmpB.length()
      if (len < 1e-4) return
      tmpQ.setFromUnitVectors(UP, tmpB.divideScalar(len))
      tmpM.compose(tmpA, tmpQ, tmpS.set(width, len, width))
      this.boltMesh.setMatrixAt(n, tmpM)
      this.boltMesh.setColorAt(n, tmpColor.copy(color).multiplyScalar(fade))
      n++
    }
    for (let i = this.bolts.length - 1; i >= 0; i--) {
      const b = this.bolts[i]
      b.age += dt
      if (b.age >= b.life) {
        this.bolts.splice(i, 1)
        continue
      }
      // 每隔一下重新抖一次，才有電的感覺
      if (b.age >= b.next) {
        b.next = b.age + 0.045
        tmpC.subVectors(b.b, b.a)
        const len = tmpC.length() || 1
        tmpC.divideScalar(len)
        // 兩個和閃電垂直的方向
        tmpA.set(tmpC.y, -tmpC.x, 0)
        if (tmpA.lengthSq() < 0.01) tmpA.set(1, 0, 0)
        tmpA.normalize()
        tmpB.crossVectors(tmpC, tmpA)
        for (let s = 0; s <= b.segs; s++) {
          const t = s / b.segs
          const amp = Math.sin(Math.PI * t) * b.jag
          const ja = (Math.random() - 0.5) * 2 * amp
          const jb = (Math.random() - 0.5) * 2 * amp
          b.pts[s * 3] = b.a.x + (b.b.x - b.a.x) * t + tmpA.x * ja + tmpB.x * jb
          b.pts[s * 3 + 1] = b.a.y + (b.b.y - b.a.y) * t + tmpA.y * ja + tmpB.y * jb
          b.pts[s * 3 + 2] = b.a.z + (b.b.z - b.a.z) * t + tmpA.z * ja + tmpB.z * jb
        }
      }
      const fade = (1 - b.age / b.life) ** 1.2
      const p = b.pts
      for (let s = 0; s < b.segs; s++) {
        put(p[s * 3], p[s * 3 + 1], p[s * 3 + 2], p[s * 3 + 3], p[s * 3 + 4], p[s * 3 + 5], b.width, b.color, fade)
      }
      // 分岔：從中間幾個點往旁邊岔出去一小段
      for (let f = 0; f < b.fork; f++) {
        const s = 1 + ((f * 3 + 2) % Math.max(1, b.segs - 2))
        const x = p[s * 3]
        const y = p[s * 3 + 1]
        const z = p[s * 3 + 2]
        const k = b.jag * 1.6
        const sx = Math.sin(f * 12.9 + b.next * 40)
        const sy = Math.sin(f * 7.3 + b.next * 31)
        const sz = Math.sin(f * 4.1 + b.next * 53)
        put(x, y, z, x + sx * k, y + sy * k - k * 0.4, z + sz * k, b.width * 0.55, b.color, fade * 0.7)
      }
    }
    this.boltMesh.count = n
    if (n > 0) {
      this.boltMesh.instanceMatrix.needsUpdate = true
      if (this.boltMesh.instanceColor) this.boltMesh.instanceColor.needsUpdate = true
    }
  }

  private updateRocks(dt: number) {
    let n = 0
    for (let i = this.rocks.length - 1; i >= 0; i--) {
      const r = this.rocks[i]
      r.age += dt
      if (r.age >= r.life) {
        this.rocks.splice(i, 1)
        continue
      }
      r.vy -= 24 * dt
      r.x += r.vx * dt
      r.y += r.vy * dt
      r.z += r.vz * dt
      if (r.y < r.size * 0.5 && r.vy < 0) {
        r.y = r.size * 0.5
        r.vy *= -0.32
        r.vx *= 0.55
        r.vz *= 0.55
        r.spin *= 0.5
      }
    }
    for (const r of this.rocks) {
      const fade = Math.min(1, (r.life - r.age) / 0.35)
      tmpQ.setFromAxisAngle(r.axis, r.age * r.spin)
      tmpM.compose(tmpA.set(r.x, r.y, r.z), tmpQ, tmpS.setScalar(r.size * fade))
      this.rockMesh.setMatrixAt(n++, tmpM)
    }
    this.rockMesh.count = n
    if (n > 0) this.rockMesh.instanceMatrix.needsUpdate = true
  }

  dispose() {
    this.glowing.dispose()
    this.smoke.dispose()
    for (const r of this.rings) r.material.dispose()
    for (const f of this.flashes) f.sprite.material.dispose()
    this.ringGeometry.dispose()
    this.texture.dispose()
    this.boltMesh.geometry.dispose()
    ;(this.boltMesh.material as MeshBasicMaterial).dispose()
    this.rockMesh.geometry.dispose()
    ;(this.rockMesh.material as MeshStandardMaterial).dispose()
    this.group.removeFromParent()
  }
}

const beamVertex = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vN;
  varying vec3 vV;
  varying float vDepth;
  void main() {
    vUv = uv;
    vN = normalize( normalMatrix * normal );
    vec4 mv = modelViewMatrix * vec4( position, 1.0 );
    vV = normalize( -mv.xyz );
    vDepth = length( mv.xyz );
    gl_Position = projectionMatrix * mv;
  }
`
const beamFragment = /* glsl */ `
  uniform vec3 uColor;
  uniform float uAlpha;
  uniform float uTime;
  uniform float uLen;
  uniform float uPow;
  varying vec2 vUv;
  varying vec3 vN;
  varying vec3 vV;
  varying float vDepth;
  void main() {
    // 圓柱正對鏡頭的地方最亮、邊緣淡掉，看起來像一道有厚度的光
    float f = abs( dot( normalize( vN ), normalize( vV ) ) );
    float body = pow( f, uPow );
    float streak = sin( vUv.y * uLen * 1.7 - uTime * 34.0 + sin( vUv.x * 18.85 ) * 2.4 ) * 0.5 + 0.5;
    float ends = smoothstep( 0.0, 0.02, vUv.y ) * smoothstep( 1.0, 0.985, vUv.y );
    // 貼著鏡頭的那一段淡掉：光束掃過自己時不會整個畫面發白
    float near = 0.1 + 0.9 * smoothstep( 2.0, 14.0, vDepth );
    gl_FragColor = vec4( uColor * ( 0.8 + 0.5 * streak ), body * ends * uAlpha * near );
  }
`

/** 一道光束：外面一層有顏色的光、裡面一條白熱的芯。呼叫的人每一格給兩端的位置 */
export class Beam {
  readonly group = new Group()
  private readonly outer: ShaderMaterial
  private readonly core: ShaderMaterial
  private readonly geometry: CylinderGeometry
  private readonly outerMesh: Mesh
  private readonly coreMesh: Mesh

  constructor(color: number, glow = 2.4) {
    this.geometry = new CylinderGeometry(1, 1, 1, 20, 1, true)
    this.geometry.translate(0, 0.5, 0)
    const make = (c: Color, pow: number) =>
      new ShaderMaterial({
        vertexShader: beamVertex,
        fragmentShader: beamFragment,
        uniforms: { uColor: { value: c }, uAlpha: { value: 1 }, uTime: { value: 0 }, uLen: { value: 1 }, uPow: { value: pow } },
        blending: AdditiveBlending,
        transparent: true,
        depthWrite: false,
        side: DoubleSide,
      })
    this.outer = make(new Color(color).multiplyScalar(glow), 1.6)
    this.core = make(new Color(color).lerp(new Color(0xffffff), 0.75).multiplyScalar(glow * 1.35), 2.6)
    this.outerMesh = new Mesh(this.geometry, this.outer)
    this.coreMesh = new Mesh(this.geometry, this.core)
    this.outerMesh.renderOrder = 6
    this.coreMesh.renderOrder = 7
    this.outerMesh.frustumCulled = this.coreMesh.frustumCulled = false
    this.group.add(this.outerMesh, this.coreMesh)
    this.group.visible = false
  }

  setColor(color: number, glow = 2.4) {
    ;(this.outer.uniforms.uColor.value as Color).setHex(color).multiplyScalar(glow)
    ;(this.core.uniforms.uColor.value as Color).setHex(color).lerp(tmpColor.setRGB(1, 1, 1), 0.75).multiplyScalar(glow * 1.35)
  }

  /** `radius` 是外層的半徑，`alpha` 0～1，`time` 是秒 */
  set(from: Vector3, to: Vector3, radius: number, alpha: number, time: number) {
    tmpB.subVectors(to, from)
    const len = tmpB.length()
    if (len < 1e-3 || alpha <= 0.001) {
      this.group.visible = false
      return
    }
    this.group.visible = true
    this.group.position.copy(from)
    this.group.quaternion.setFromUnitVectors(UP, tmpB.divideScalar(len))
    this.outerMesh.scale.set(radius, len, radius)
    this.coreMesh.scale.set(radius * 0.36, len, radius * 0.36)
    for (const m of [this.outer, this.core]) {
      m.uniforms.uAlpha.value = alpha
      m.uniforms.uTime.value = time
      m.uniforms.uLen.value = len
    }
  }

  hide() {
    this.group.visible = false
  }

  dispose() {
    this.geometry.dispose()
    this.outer.dispose()
    this.core.dispose()
    this.group.removeFromParent()
  }
}
