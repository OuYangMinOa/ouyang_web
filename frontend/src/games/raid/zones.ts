// 地上的預告和場上的東西。
//
// 預告（紅圈、扇形、往外擴的震波、光束掃過的路徑、「蝕」的安全結界）不是一片片貼在地上的模型，
// 而是先從正上方畫進一張貼圖（`Tele`），地板和草的著色器再把那張貼圖疊上去發光：不會被草擋住、也不會和地面閃爍。
// 立體的部分（落下的流星、震波的牆、光束、結界的罩子、星屑水晶）才是場景裡的模型。
// 所有時間都照伺服器給的比賽時間算，所以每個人看到的都同步。
import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Color,
  CylinderGeometry,
  DoubleSide,
  Group,
  HalfFloatType,
  IcosahedronGeometry,
  LinearFilter,
  Mesh,
  MeshBasicMaterial,
  OctahedronGeometry,
  OrthographicCamera,
  PlaneGeometry,
  Scene,
  ShaderMaterial,
  SphereGeometry,
  Vector3,
  Vector4,
  WebGLRenderTarget,
  type Camera,
  type Texture,
  type WebGLRenderer,
} from 'three'
import type { RaidAudio } from './audio'
import type { Boss } from './boss'
import { Beam, rand, type Fx } from './fx'
import { clamp, type Add, type Field, type FieldKind, type Zone } from './online'
import type { AttackKind } from './spec'
import { ISLAND, TELE_SPAN } from './world'

const teleVertex = /* glsl */ `
  varying vec2 vP;
  void main() {
    vP = position.xz;
    gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
  }
`
const teleFragment = /* glsl */ `
  uniform int uMode;
  uniform vec3 uColor;
  uniform float uProgress;
  uniform float uFlash;
  uniform float uAlpha;
  uniform float uTime;
  uniform vec4 uA;
  uniform vec4 uB;
  varying vec2 vP;
  void main() {
    float d = length( vP );
    float a = 0.0;
    if ( uMode == 0 ) {
      // 圓：外框、從中心往外長的填色（長到邊就是打下去的時候）
      float inside = step( d, 1.0 );
      float edge = smoothstep( 1.0 - uA.x * 2.0, 1.0 - uA.x, d ) * inside;
      float fill = step( d, uProgress );
      float front = smoothstep( uProgress - 0.09, uProgress, d ) * fill;
      float stripes = 0.5 + 0.5 * sin( d * uA.y - uTime * 7.0 );
      a = inside * ( 0.13 + 0.07 * stripes ) + edge * 1.25 + fill * 0.3 + front * 0.7 + uFlash * inside * 1.8;
    } else if ( uMode == 1 ) {
      // 扇形：uA.x 是半角、uA.y 是內圈半徑的比例
      float ang = abs( atan( vP.x, vP.y ) );
      float inside = step( d, 1.0 ) * step( uA.y, d ) * step( ang, uA.x );
      float edgeR = smoothstep( 0.95, 0.985, d );
      float edgeA = smoothstep( uA.x - 0.03 / max( d, 0.08 ), uA.x, ang );
      float fill = step( d, uProgress );
      float front = smoothstep( uProgress - 0.06, uProgress, d ) * fill;
      a = inside * ( 0.15 + max( edgeR, edgeA ) * 1.1 + fill * 0.3 + front * 0.7 + uFlash * 1.8 );
    } else if ( uMode == 2 ) {
      // 往外擴的環：uA.x 現在的半徑、uA.y 半寬（都是相對最大半徑）；還沒開始時中心一塊閃動的預告
      float band = smoothstep( uA.y * 1.5, uA.y * 0.4, abs( d - uA.x ) );
      float warn = smoothstep( uB.x * 1.15, uB.x * 0.8, d ) * ( 0.2 + 0.5 * uProgress ) * ( 0.6 + 0.4 * sin( uTime * 12.0 ) );
      a = band * 2.0 * uB.y + warn * ( 1.0 - uB.y );
    } else if ( uMode == 3 ) {
      // 長條（光束、光柱）：uA.x 是 0 預告、1 正在發射
      float across = abs( vP.x );
      float core = smoothstep( 1.0, 0.3, across );
      float edge = smoothstep( 0.72, 0.95, across );
      float dashes = 0.55 + 0.45 * sin( vP.y * 26.0 - uTime * 12.0 );
      a = mix( 0.14 + edge * 0.75 * dashes, core * 2.4, uA.x ) * smoothstep( 1.0, 0.97, abs( vP.y ) );
    } else if ( uMode == 4 ) {
      // 蝕：整個場地都是危險的，除了安全結界（uA、uB 的 xy 是位置、z 是半徑）
      float safe = length( vP - uA.xy ) - uA.z;
      if ( uB.z > 0.0 ) safe = min( safe, length( vP - uB.xy ) - uB.z );
      float danger = step( 0.0, safe ) * step( d, 1.0 );
      float pulse = 0.5 + 0.5 * sin( uTime * ( 3.0 + uProgress * 16.0 ) - d * 16.0 );
      a = danger * ( ( 0.08 + uProgress * 0.5 ) * ( 0.5 + 0.5 * pulse ) + uFlash * 2.4 );
    } else if ( uMode == 5 ) {
      // 自己人放的陣：柔和的圓、一圈轉動的短線
      float inside = step( d, 1.0 );
      float edge = smoothstep( 0.9, 0.955, d ) * inside;
      float ang = atan( vP.x, vP.y );
      float dash = step( 0.5, fract( ang * uA.x / 6.2832 + uTime * 0.1 ) );
      float inner = smoothstep( 0.66, 0.69, d ) * smoothstep( 0.74, 0.71, d ) * dash;
      a = inside * ( 0.09 + 0.07 * sin( d * 11.0 - uTime * 2.6 ) ) + edge * 0.85 + inner * 0.6 + uFlash * inside;
    } else {
      // 角色腳下的一圈
      a = smoothstep( 0.62, 0.78, d ) * smoothstep( 1.0, 0.86, d ) * 0.8 + smoothstep( 1.0, 0.0, d ) * 0.12;
    }
    gl_FragColor = vec4( uColor * a * uAlpha, 1.0 );
  }
`

type ShapeUniforms = {
  uMode: { value: number }
  uColor: { value: Color }
  uProgress: { value: number }
  uFlash: { value: number }
  uAlpha: { value: number }
  uTime: { value: number }
  uA: { value: Vector4 }
  uB: { value: Vector4 }
}

/** 畫進預告貼圖的一塊：位置、大小、方向照一般的 3D 物件設定（y 沒有用） */
export class Shape {
  readonly mesh: Mesh
  readonly u: ShapeUniforms

  constructor(geometry: BufferGeometry, mode: number, color: Color | number) {
    this.u = {
      uMode: { value: mode },
      uColor: { value: typeof color === 'number' ? new Color(color) : color },
      uProgress: { value: 0 },
      uFlash: { value: 0 },
      uAlpha: { value: 1 },
      uTime: { value: 0 },
      uA: { value: new Vector4(0.05, 12, 0, 0) },
      uB: { value: new Vector4() },
    }
    this.mesh = new Mesh(
      geometry,
      new ShaderMaterial({ vertexShader: teleVertex, fragmentShader: teleFragment, uniforms: this.u, blending: AdditiveBlending, transparent: true, depthTest: false, depthWrite: false, side: DoubleSide }),
    )
    this.mesh.frustumCulled = false
  }

  dispose() {
    ;(this.mesh.material as ShaderMaterial).dispose()
    this.mesh.removeFromParent()
  }
}

/** 從正上方看下去的預告貼圖 */
export class Tele {
  readonly texture: Texture
  private readonly target: WebGLRenderTarget
  private readonly scene = new Scene()
  private readonly camera: OrthographicCamera
  private readonly quad: BufferGeometry

  constructor(size: number) {
    this.target = new WebGLRenderTarget(size, size, { type: HalfFloatType, minFilter: LinearFilter, magFilter: LinearFilter, depthBuffer: false })
    this.texture = this.target.texture
    const half = TELE_SPAN / 2
    this.camera = new OrthographicCamera(-half, half, half, -half, 0.1, 100)
    // 往下看、畫面的上方是 -z：貼圖的 u 對 x、v 對 -z
    this.camera.position.set(0, 50, 0)
    this.camera.up.set(0, 0, -1)
    this.camera.lookAt(0, 0, 0)
    this.quad = new BufferGeometry()
    this.quad.setAttribute('position', new BufferAttribute(new Float32Array([-1, 0, -1, 1, 0, -1, 1, 0, 1, -1, 0, 1]), 3))
    this.quad.setIndex([0, 2, 1, 0, 3, 2])
  }

  /** 做一塊預告；`mode` 見著色器（0 圓、1 扇形、2 環、3 長條、4 蝕、5 我方的陣、6 腳下的圈） */
  shape(mode: number, color: Color | number): Shape {
    const shape = new Shape(this.quad, mode, color)
    this.scene.add(shape.mesh)
    return shape
  }

  render(renderer: WebGLRenderer) {
    const before = renderer.getRenderTarget()
    renderer.setRenderTarget(this.target)
    renderer.setClearColor(0x000000, 1)
    renderer.clear()
    renderer.render(this.scene, this.camera)
    renderer.setRenderTarget(before)
  }

  dispose() {
    this.target.dispose()
    this.quad.dispose()
  }
}

const domeVertex = /* glsl */ `
  varying vec3 vN;
  varying vec3 vV;
  varying vec3 vP;
  varying float vDepth;
  void main() {
    vN = normalize( normalMatrix * normal );
    vec4 mv = modelViewMatrix * vec4( position, 1.0 );
    vV = normalize( -mv.xyz );
    vP = position;
    vDepth = length( mv.xyz );
    gl_Position = projectionMatrix * mv;
  }
`
const domeFragment = /* glsl */ `
  uniform vec3 uColor;
  uniform float uAlpha;
  uniform float uTime;
  varying vec3 vN;
  varying vec3 vV;
  varying vec3 vP;
  varying float vDepth;
  void main() {
    float f = pow( 1.0 - abs( dot( normalize( vN ), normalize( vV ) ) ), 2.6 );
    vec2 q = vec2( atan( vP.x, vP.z ) * 5.0, vP.y * 7.0 );
    vec2 g = abs( fract( q + vec2( 0.0, floor( q.x ) * 0.5 ) ) - 0.5 );
    float cell = smoothstep( 0.4, 0.5, max( g.x, g.y ) );
    float sweep = 0.55 + 0.45 * sin( vP.y * 9.0 - uTime * 3.0 );
    float base = smoothstep( 0.1, 0.0, vP.y ) * 0.5;
    // 站在裡面、貼著看的時候淡掉，不要整片白
    float near = 0.2 + 0.8 * smoothstep( 2.0, 14.0, vDepth );
    gl_FragColor = vec4( uColor, ( f * 0.5 + cell * 0.26 * sweep + base + 0.02 ) * uAlpha * near );
  }
`
const curtainVertex = /* glsl */ `
  varying vec2 vUv;
  varying float vDepth;
  void main() {
    vUv = uv;
    vec4 mv = modelViewMatrix * vec4( position, 1.0 );
    vDepth = length( mv.xyz );
    gl_Position = projectionMatrix * mv;
  }
`
const curtainFragment = /* glsl */ `
  uniform vec3 uColor;
  uniform float uAlpha;
  uniform float uTime;
  varying vec2 vUv;
  varying float vDepth;
  void main() {
    float up = 1.0 - vUv.y;
    float streak = 0.7 + 0.3 * sin( vUv.x * 90.0 + uTime * 5.0 );
    float near = 0.15 + 0.85 * smoothstep( 2.0, 16.0, vDepth );
    gl_FragColor = vec4( uColor, up * up * streak * uAlpha * near );
  }
`
const barVertex = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
  }
`
const barFragment = /* glsl */ `
  uniform vec3 uColor;
  uniform float uFill;
  varying vec2 vUv;
  void main() {
    float inside = step( 0.03, vUv.x ) * step( vUv.x, 0.97 ) * step( 0.18, vUv.y ) * step( vUv.y, 0.82 );
    vec3 c = mix( vec3( 0.03 ), uColor, step( vUv.x, 0.03 + 0.94 * uFill ) * inside );
    gl_FragColor = vec4( c, 0.85 );
  }
`

/** 立體特效共用的形狀和材質工廠 */
class Kit {
  readonly dome = new SphereGeometry(1, 28, 12, 0, Math.PI * 2, 0, Math.PI / 2)
  readonly tube: CylinderGeometry
  readonly rock = new IcosahedronGeometry(1, 1)
  readonly gem = new OctahedronGeometry(1, 0)
  readonly orb = new SphereGeometry(1, 12, 8)
  readonly bar = new PlaneGeometry(2.6, 0.3)
  readonly hot = new MeshBasicMaterial({ color: new Color(3.4, 1.3, 0.45) })

  constructor() {
    this.tube = new CylinderGeometry(1, 1, 1, 40, 1, true)
    this.tube.translate(0, 0.5, 0)
  }

  domeMesh(color: number, glow = 1.8): Mesh {
    const mesh = new Mesh(
      this.dome,
      new ShaderMaterial({
        vertexShader: domeVertex,
        fragmentShader: domeFragment,
        uniforms: { uColor: { value: new Color(color).multiplyScalar(glow) }, uAlpha: { value: 0 }, uTime: { value: 0 } },
        blending: AdditiveBlending,
        transparent: true,
        depthWrite: false,
        side: DoubleSide,
      }),
    )
    mesh.renderOrder = 5
    return mesh
  }

  /** 一圈往上淡掉的光幕（震波的牆、結界的光柱） */
  curtain(color: Color | number, glow = 2): Mesh {
    const mesh = new Mesh(
      this.tube,
      new ShaderMaterial({
        vertexShader: curtainVertex,
        fragmentShader: curtainFragment,
        uniforms: { uColor: { value: (typeof color === 'number' ? new Color(color) : color.clone()).multiplyScalar(glow) }, uAlpha: { value: 0 }, uTime: { value: 0 } },
        blending: AdditiveBlending,
        transparent: true,
        depthWrite: false,
        side: DoubleSide,
      }),
    )
    mesh.renderOrder = 5
    mesh.frustumCulled = false
    return mesh
  }

  dispose() {
    for (const g of [this.dome, this.tube, this.rock, this.gem, this.orb, this.bar]) g.dispose()
    this.hot.dispose()
  }
}

function setAlpha(mesh: Mesh, alpha: number, time: number) {
  const u = (mesh.material as ShaderMaterial).uniforms
  u.uAlpha.value = alpha
  u.uTime.value = time
}

function drop(mesh: Mesh) {
  ;(mesh.material as ShaderMaterial).dispose()
  mesh.removeFromParent()
}

type ZoneVis = {
  zone: Zone
  kind: AttackKind | null
  hand: number
  shapes: Shape[]
  meshes: Mesh[]
  beams: Beam[]
  faller: Mesh | null
  fired: boolean
  trail: number
}

const tmpA = new Vector3()
const tmpB = new Vector3()
const tmpC = new Vector3()

/** boss 的招式：預告和打下去的特效 */
export class Hazards {
  /** 危險區的顏色 */
  readonly danger = new Color(0xff3a1c)
  /** 「蝕」炸開的那一刻（整個畫面白一下） */
  onNova: (() => void) | null = null
  /** 光束有多強（0～1，給嗡嗡聲用） */
  humming = 0
  private readonly scene: Scene
  private readonly tele: Tele
  private readonly fx: Fx
  private readonly audio: RaidAudio
  private readonly kit = new Kit()
  private readonly live = new Map<number, ZoneVis>()
  private readonly retired = new Set<number>()
  private readonly sanctuary = 0x4dffd9

  constructor(scene: Scene, tele: Tele, fx: Fx, audio: RaidAudio) {
    this.scene = scene
    this.tele = tele
    this.fx = fx
    this.audio = audio
  }

  /** 收到新的 view：沒看過的預告區做出來；`info` 查這一區是哪一招放的、用哪隻手 */
  sync(zones: Zone[], info: (attack: number) => { kind: AttackKind; hand: number } | null, clock: number) {
    for (const zone of zones) {
      const old = this.live.get(zone.id)
      if (old) {
        old.zone = zone
        continue
      }
      if (this.retired.has(zone.id)) continue
      const atk = info(zone.a)
      this.live.set(zone.id, this.make(zone, atk?.kind ?? null, atk?.hand ?? 0, clock))
    }
    if (this.retired.size > 400) this.retired.clear()
  }

  private make(zone: Zone, kind: AttackKind | null, hand: number, clock: number): ZoneVis {
    const v: ZoneVis = { zone, kind, hand, shapes: [], meshes: [], beams: [], faller: null, fired: false, trail: 0 }
    // 太晚才看到的（重新整理、剛連上）：打下去的特效就不補了
    if (clock > zone.t1 + 300) v.fired = true
    const add = (mesh: Mesh) => {
      this.scene.add(mesh)
      v.meshes.push(mesh)
      return mesh
    }
    switch (zone.k) {
      case 'circle': {
        const shape = this.tele.shape(0, this.danger)
        shape.mesh.position.set(zone.x, 0, zone.z)
        shape.mesh.scale.setScalar(zone.r)
        shape.u.uA.value.set(0.22 / zone.r, zone.r * 3.2, 0, 0)
        v.shapes.push(shape)
        if (kind === 'meteors') {
          v.faller = new Mesh(this.kit.rock, this.kit.hot)
          v.faller.scale.setScalar(1.15)
          v.faller.visible = false
          this.scene.add(v.faller)
        }
        break
      }
      case 'sector': {
        const shape = this.tele.shape(1, this.danger)
        shape.mesh.position.set(zone.x, 0, zone.z)
        shape.mesh.scale.setScalar(zone.r1)
        shape.mesh.rotation.y = zone.yaw
        shape.u.uA.value.set(zone.half, zone.r0 / zone.r1, 0, 0)
        v.shapes.push(shape)
        break
      }
      case 'ring': {
        const shape = this.tele.shape(2, this.danger)
        shape.mesh.position.set(zone.x, 0, zone.z)
        shape.mesh.scale.setScalar(zone.max)
        v.shapes.push(shape)
        const wall = add(this.kit.curtain(this.danger, 2.4))
        wall.position.set(zone.x, 0, zone.z)
        break
      }
      case 'beam': {
        // 光束會掃過的範圍（淡淡的扇形）和光束本身
        const arc = this.tele.shape(1, this.danger)
        arc.mesh.position.set(zone.x, 0, zone.z)
        arc.mesh.scale.setScalar(zone.len)
        arc.mesh.rotation.y = (zone.yaw0 + zone.yaw1) / 2
        arc.u.uA.value.set(Math.abs(zone.yaw1 - zone.yaw0) / 2, 0.16, 0, 0)
        const ray = this.tele.shape(3, this.danger)
        v.shapes.push(arc, ray)
        for (let i = 0; i < 2; i++) {
          const beam = new Beam(0xff5a2a, 1.9)
          this.scene.add(beam.group)
          v.beams.push(beam)
        }
        break
      }
      case 'spokes': {
        for (let i = 0; i < zone.n; i++) {
          v.shapes.push(this.tele.shape(3, this.danger))
          const beam = new Beam(0xff4a6a, 1.7)
          this.scene.add(beam.group)
          v.beams.push(beam)
        }
        break
      }
      case 'nova': {
        const shape = this.tele.shape(4, this.danger)
        shape.mesh.scale.setScalar(ISLAND)
        const a = zone.safe[0]
        const b = zone.safe[1]
        shape.u.uA.value.set(a[0] / ISLAND, a[1] / ISLAND, a[2] / ISLAND, 0)
        if (b) shape.u.uB.value.set(b[0] / ISLAND, b[1] / ISLAND, b[2] / ISLAND, 0)
        v.shapes.push(shape)
        for (const s of zone.safe) {
          const ring = this.tele.shape(5, this.sanctuary)
          ring.mesh.position.set(s[0], 0, s[1])
          ring.mesh.scale.setScalar(s[2])
          ring.u.uA.value.x = 14
          v.shapes.push(ring)
          const dome = add(this.kit.domeMesh(this.sanctuary, 2))
          dome.position.set(s[0], 0, s[1])
          dome.scale.setScalar(s[2])
          const pillar = add(this.kit.curtain(this.sanctuary, 1.6))
          pillar.position.set(s[0], 0, s[1])
          pillar.scale.set(s[2] * 0.85, 46, s[2] * 0.85)
        }
        break
      }
    }
    return v
  }

  private remove(v: ZoneVis) {
    for (const s of v.shapes) s.dispose()
    for (const m of v.meshes) drop(m)
    for (const b of v.beams) b.dispose()
    v.faller?.removeFromParent()
    this.live.delete(v.zone.id)
    this.retired.add(v.zone.id)
  }

  /** 全部拿掉（boss 癱瘓、倒下、換一局） */
  clear() {
    for (const v of [...this.live.values()]) this.remove(v)
  }

  /** boss 癱瘓了：還沒打下去的招式取消 */
  cancel(clock: number) {
    for (const v of [...this.live.values()]) if (clock < v.zone.t1 || v.zone.k === 'beam' || v.zone.k === 'spokes') this.remove(v)
  }

  update(clock: number, dt: number, time: number, boss: Boss | null) {
    const fx = this.fx
    let hum = 0
    for (const v of [...this.live.values()]) {
      const z = v.zone
      const p = clamp((clock - z.t0) / Math.max(1, z.t1 - z.t0), 0, 1)
      const fadeIn = clamp((clock - z.t0) / 160, 0, 1)
      const since = clock - z.t1
      for (const s of v.shapes) s.u.uTime.value = time
      switch (z.k) {
        case 'circle':
        case 'sector': {
          const shape = v.shapes[0]
          shape.u.uProgress.value = p
          shape.u.uFlash.value = since >= 0 ? Math.max(0, 1 - since / 380) : 0
          shape.u.uAlpha.value = since >= 0 ? shape.u.uFlash.value : fadeIn
          if (v.faller && z.k === 'circle') {
            // 流星：最後 0.8 秒從天上掉下來
            const k = 1 - clamp(-since / 800, 0, 1)
            v.faller.visible = since < 0 && k > 0
            if (v.faller.visible) {
              const e = k * k
              v.faller.position.set(z.x + (1 - e) * 16, 0.5 + (1 - e) * 58, z.z - (1 - e) * 9)
              v.faller.rotation.set(time * 5, time * 3, 0)
              v.trail += dt
              while (v.trail > 0.012) {
                v.trail -= 0.012
                const q = v.faller.position
                fx.spark(q.x + rand(-0.5, 0.5), q.y + rand(-0.5, 0.5), q.z + rand(-0.5, 0.5), rand(-1, 1), rand(0, 2), rand(-1, 1), 0xff7a2a, rand(0.5, 1.1), rand(0.3, 0.6), 0, 1, 2)
              }
            }
          }
          if (since >= 0 && !v.fired) {
            v.fired = true
            this.fire(v, boss)
          }
          if (since > 400) this.remove(v)
          break
        }
        case 'ring': {
          const shape = v.shapes[0]
          const wall = v.meshes[0]
          const active = since >= 0 && clock <= z.t2
          const r = Math.min(z.max, (z.v * Math.max(0, since)) / 1000)
          const fade = active ? clamp((z.max - r) / 3, 0, 1) : 0
          shape.u.uProgress.value = p
          shape.u.uA.value.set(r / z.max, z.w / 2 / z.max, 0, 0)
          shape.u.uB.value.set((z.w * 1.6) / z.max, active ? 1 : 0, 0, 0)
          shape.u.uAlpha.value = active ? fade : fadeIn
          wall.visible = active
          wall.scale.set(r, 1.25, r)
          setAlpha(wall, fade * 0.85, time)
          if (active && r > 0.5) {
            // 震波前緣揚起的塵
            for (let i = 0; i < 3; i++) {
              const a = Math.random() * Math.PI * 2
              fx.spark(z.x + Math.sin(a) * r, 0.15, z.z + Math.cos(a) * r, Math.sin(a) * 2, rand(1, 3), Math.cos(a) * 2, 0xff6a3a, rand(0.25, 0.5), 0.5, 4, 1, 1.6)
            }
          }
          if (since >= 0 && !v.fired) {
            v.fired = true
            this.fire(v, boss)
          }
          if (clock > z.t2 + 150) this.remove(v)
          break
        }
        case 'beam': {
          const [arc, ray] = v.shapes
          const firing = since >= 0 && clock <= z.t2
          const k = clamp(since / Math.max(1, z.t2 - z.t1), 0, 1)
          const yaw = z.yaw0 + (z.yaw1 - z.yaw0) * k
          const out = clamp((z.t2 + 250 - clock) / 250, 0, 1)
          arc.u.uProgress.value = 0
          arc.u.uAlpha.value = fadeIn * (firing ? 0.35 : 0.6) * out
          ray.mesh.position.set(z.x + Math.sin(yaw) * (z.len / 2), 0, z.z + Math.cos(yaw) * (z.len / 2))
          ray.mesh.rotation.y = yaw
          ray.mesh.scale.set(firing ? z.w : 0.5, 1, z.len / 2)
          ray.u.uA.value.x = firing ? 1 : 0
          ray.u.uAlpha.value = fadeIn * out
          // 核心 → 當稜鏡的那隻手 → 沿著地面射出去
          const lens = boss ? tmpA.copy(boss.handPos(v.hand)).setY(1.7) : tmpA.set(z.x + Math.sin(yaw) * 7, 1.7, z.z + Math.cos(yaw) * 7)
          const end = tmpB.set(z.x + Math.sin(yaw) * z.len, 1.4, z.z + Math.cos(yaw) * z.len)
          const power = firing ? clamp(since / 150, 0, 1) * out : 0
          v.beams[0].set(lens, end, firing ? z.w * 0.78 : 0.09, firing ? power : fadeIn * 0.5 * out, time)
          if (boss) v.beams[1].set(boss.core, lens, firing ? 0.7 : 0.12, firing ? power : p * 0.6 * out, time)
          if (firing) {
            hum = Math.max(hum, power)
            for (let i = 0; i < 4; i++) {
              const t = Math.random()
              fx.spark(lens.x + (end.x - lens.x) * t, 0.3, lens.z + (end.z - lens.z) * t, rand(-2, 2), rand(2, 7), rand(-2, 2), 0xff8a3a, rand(0.25, 0.6), rand(0.3, 0.7), 5, 1, 2)
            }
            v.trail += dt
            if (v.trail > 0.1) {
              v.trail = 0
              fx.light(tmpC.lerpVectors(lens, end, 0.3), 0xff6a2a, 140, 0.16, 26)
              fx.shake(0.05, lens)
            }
          } else if (since < 0 && boss && Math.random() < 0.5) {
            // 蓄力：光點往核心聚過去
            const c = boss.core
            const a = Math.random() * Math.PI * 2
            fx.spark(c.x + Math.cos(a) * 7, c.y + rand(-4, 4), c.z + Math.sin(a) * 7, -Math.cos(a) * 9, 0, -Math.sin(a) * 9, 0xffb060, 0.4, 0.6, 0, 0.6, 2.2)
          }
          if (since >= 0 && !v.fired) {
            v.fired = true
            this.audio.boom(lens.distanceTo(fx.listener), 1.4)
          }
          if (clock > z.t2 + 250) this.remove(v)
          break
        }
        case 'spokes': {
          const firing = since >= 0 && clock <= z.t2
          const out = clamp((z.t2 + 250 - clock) / 250, 0, 1)
          const base = z.yaw0 + (z.av * Math.max(0, since)) / 1000
          const power = firing ? clamp(since / 200, 0, 1) * out : 0
          for (let i = 0; i < z.n; i++) {
            const yaw = base + (i / z.n) * Math.PI * 2
            const sin = Math.sin(yaw)
            const cos = Math.cos(yaw)
            const ray = v.shapes[i]
            ray.mesh.position.set(z.x + sin * (z.len / 2), 0, z.z + cos * (z.len / 2))
            ray.mesh.rotation.y = yaw
            ray.mesh.scale.set(firing ? z.w : 0.45, 1, z.len / 2)
            ray.u.uA.value.x = firing ? 1 : 0
            ray.u.uAlpha.value = fadeIn * out
            const from = tmpA.set(z.x + sin * 7, 1.3, z.z + cos * 7)
            const to = tmpB.set(z.x + sin * z.len, 1.3, z.z + cos * z.len)
            v.beams[i].set(from, to, firing ? z.w * 0.72 : 0.08, firing ? power : fadeIn * 0.45 * out, time)
            if (firing && Math.random() < 0.6) {
              const t = Math.random()
              fx.spark(from.x + (to.x - from.x) * t, 0.3, from.z + (to.z - from.z) * t, rand(-1.5, 1.5), rand(2, 6), rand(-1.5, 1.5), 0xff6a8a, rand(0.25, 0.5), rand(0.3, 0.6), 5, 1, 2)
            }
          }
          if (firing) hum = Math.max(hum, power * 0.7)
          if (clock > z.t2 + 250) this.remove(v)
          break
        }
        case 'nova': {
          const shape = v.shapes[0]
          shape.u.uProgress.value = p
          shape.u.uFlash.value = since >= 0 ? Math.max(0, 1 - since / 700) : 0
          shape.u.uAlpha.value = since >= 0 ? shape.u.uFlash.value : fadeIn
          const hold = since < 0 ? fadeIn : Math.max(0, 1 - since / 900)
          for (let i = 1; i < v.shapes.length; i++) v.shapes[i].u.uAlpha.value = hold * 1.4
          for (let i = 0; i < v.meshes.length; i++) {
            // 人站在結界裡的時候淡掉，不然整個畫面都是結界的顏色
            const s = z.safe[i >> 1]
            const inside = 0.3 + 0.7 * clamp((Math.hypot(fx.listener.x - s[0], fx.listener.z - s[1]) / s[2] - 0.9) / 0.5, 0, 1)
            setAlpha(v.meshes[i], hold * (i % 2 ? 0.3 : 0.9) * inside, time)
          }
          if (since < 0) {
            // 結界裡往上飄的光點，遠遠就看得到
            for (const s of z.safe) {
              const a = Math.random() * Math.PI * 2
              const r = Math.sqrt(Math.random()) * s[2]
              fx.spark(s[0] + Math.cos(a) * r, 0.1, s[1] + Math.sin(a) * r, 0, rand(2, 5), 0, this.sanctuary, rand(0.2, 0.45), rand(0.8, 1.4), 0, 0.3, 2.2)
            }
          }
          if (since >= 0 && !v.fired) {
            v.fired = true
            this.fire(v, boss)
          }
          if (since > 900) this.remove(v)
          break
        }
      }
    }
    this.humming = hum
  }

  /** 打下去的那一刻 */
  private fire(v: ZoneVis, boss: Boss | null) {
    const fx = this.fx
    const z = v.zone
    if (z.k === 'circle') {
      const at = tmpA.set(z.x, 0.3, z.z)
      const d = at.distanceTo(fx.listener)
      if (v.kind === 'slam') {
        fx.ring(at, 1.5, z.r * 1.5, 0.5, 0xffb070, { width: 0.3, glow: 2.6 })
        fx.burst(at, 26, 0x4a4656, { speed: 9, size: 2, life: 1.3, drag: 2, grow: 1.5, up: 2.5, smoke: true })
        fx.burst(at, 40, 0xffa050, { speed: 16, size: 0.4, life: 0.7, gravity: 14, drag: 1.4, up: 6 })
        fx.debris(at, 16, 9)
        fx.light(at, 0xff9a50, 320, 0.4, 34)
        fx.shake(0.75, at)
        this.audio.slam(d)
      } else if (v.kind === 'meteors') {
        fx.explode(at.setY(0.8), 0xff6a2a, 2.6, { smoke: true, shake: 0.35, sparks: 30 })
        fx.ring(tmpB.set(z.x, 0.25, z.z), 1, z.r * 1.25, 0.45, 0xff7a3a, { width: 0.3 })
        fx.debris(at, 6, 7)
        this.audio.boom(d, 1.6)
      } else {
        // 星矢：從 boss 頭上打下來的一道光
        const from = boss ? tmpB.copy(boss.headPos).setY(boss.headPos.y + 3) : tmpB.set(z.x, 30, z.z)
        fx.bolt(from, at, 0xffd080, { width: 0.2, life: 0.22, jag: 0.5, glow: 3.4 })
        fx.explode(at.setY(0.7), 0xffc060, 1.5, { shake: 0.12, sparks: 14 })
        fx.ring(tmpB.set(z.x, 0.25, z.z), 0.6, z.r * 1.2, 0.35, 0xffc060)
        this.audio.boom(d, 0.7)
      }
    } else if (z.k === 'sector') {
      // 橫掃：沿著扇形揚起一排塵和火花
      for (let i = 0; i < 22; i++) {
        const a = z.yaw + rand(-z.half, z.half)
        const r = rand(6, z.r1)
        tmpA.set(z.x + Math.sin(a) * r, 0.5, z.z + Math.cos(a) * r)
        fx.burst(tmpA, 3, 0xffa060, { speed: 7, size: 0.4, life: 0.5, gravity: 10, up: 4 })
        if (i % 3 === 0) fx.burst(tmpA, 2, 0x4a4656, { speed: 4, size: 1.8, life: 1, grow: 1.4, up: 1.5, smoke: true })
      }
      const mid = tmpA.set(z.x + Math.sin(z.yaw) * 13, 1.5, z.z + Math.cos(z.yaw) * 13)
      fx.light(mid, 0xff9050, 260, 0.35, 40)
      fx.shake(0.45, mid)
      this.audio.sweep(mid.distanceTo(fx.listener))
    } else if (z.k === 'ring') {
      const at = tmpA.set(z.x, 0.3, z.z)
      fx.burst(at, 20, 0x4a4656, { speed: 8, size: 1.8, life: 1.1, drag: 2, grow: 1.4, up: 2, smoke: true })
      fx.light(at.setY(2), 0xff8a50, 240, 0.4, 36)
      fx.shake(0.4, at)
      this.audio.slam(at.distanceTo(fx.listener) + 12)
    } else if (z.k === 'nova') {
      const at = tmpA.set(0, 4, 0)
      fx.ring(tmpB.set(0, 0.4, 0), 4, 70, 1.1, 0xffffff, { width: 0.2, glow: 4 })
      fx.ring(tmpB.set(0, 0.5, 0), 2, 60, 1.5, this.danger.getHex(), { width: 0.4, glow: 3 })
      fx.flash(at.setY(9), 60, 0xffffff, 0.7, 4, 0.4)
      fx.shake(1)
      this.audio.nova()
      this.onNova?.()
    }
  }

  dispose() {
    this.clear()
    this.kit.dispose()
  }
}

type FieldVis = {
  field: Field
  kind: FieldKind
  shape: Shape
  meshes: Mesh[]
  faller: Mesh | null
  /** 還在名單上沒有（不在了就淡掉） */
  alive: boolean
  fade: number
  tick: number
}

const FIELD_COLOR: Record<FieldKind, number> = {
  meteor: 0xff8a30,
  fire: 0xff6a20,
  dome: 0x6fe0ff,
  blizzard: 0x9fe6ff,
  tempest: 0xb08aff,
  heal: 0x8dffa0,
  dew: 0x9ff0ff,
}

/** 玩家放在場上的東西（隕火、火海、結界、暴風雪、雷暴、癒光陣）和星露 */
export class Fields {
  private readonly scene: Scene
  private readonly tele: Tele
  private readonly fx: Fx
  private readonly audio: RaidAudio
  private readonly kit = new Kit()
  private readonly live = new Map<number, FieldVis>()

  constructor(scene: Scene, tele: Tele, fx: Fx, audio: RaidAudio) {
    this.scene = scene
    this.tele = tele
    this.fx = fx
    this.audio = audio
  }

  sync(fields: Field[], clock: number) {
    for (const v of this.live.values()) v.alive = false
    for (const field of fields) {
      let v = this.live.get(field.id)
      if (v && v.kind !== field.k) {
        // 隕火砸下來了：換成火海
        if (field.k === 'fire' && clock < field.t0 + 600) this.impact(field)
        this.remove(v)
        v = undefined
      }
      if (!v) {
        v = this.make(field)
        this.live.set(field.id, v)
      }
      v.field = field
      v.alive = true
    }
  }

  private make(field: Field): FieldVis {
    const color = FIELD_COLOR[field.k]
    const shape = this.tele.shape(field.k === 'meteor' ? 0 : field.k === 'dew' ? 6 : 5, color)
    shape.mesh.position.set(field.x, 0, field.z)
    shape.mesh.scale.setScalar(field.k === 'dew' ? 1.6 : field.r)
    if (field.k === 'meteor') shape.u.uA.value.set(0.2 / field.r, field.r * 2.4, 0, 0)
    else shape.u.uA.value.x = Math.round(field.r * 2.2)
    const v: FieldVis = { field, kind: field.k, shape, meshes: [], faller: null, alive: true, fade: 0, tick: 0 }
    const add = (mesh: Mesh) => {
      this.scene.add(mesh)
      v.meshes.push(mesh)
      return mesh
    }
    if (field.k === 'meteor') {
      v.faller = new Mesh(this.kit.rock, this.kit.hot)
      v.faller.scale.setScalar(2)
      this.scene.add(v.faller)
    } else if (field.k === 'dome') {
      const dome = add(this.kit.domeMesh(color, 1.7))
      dome.position.set(field.x, 0, field.z)
      dome.scale.setScalar(field.r)
    } else if (field.k === 'dew') {
      const orb = add(new Mesh(this.kit.orb, new MeshBasicMaterial({ color: new Color(color).multiplyScalar(2.6) })))
      orb.position.set(field.x, 1.1, field.z)
      orb.scale.setScalar(0.34)
    } else if (field.k === 'heal') {
      const pillar = add(this.kit.curtain(color, 1.1))
      pillar.position.set(field.x, 0, field.z)
      pillar.scale.set(field.r, 5, field.r)
    }
    return v
  }

  private impact(field: Field) {
    const at = tmpA.set(field.x, 1, field.z)
    this.fx.explode(at, 0xff6a20, 4, { smoke: true, shake: 0.5, sparks: 60 })
    this.fx.ring(tmpB.set(field.x, 0.3, field.z), 1, field.r * 1.3, 0.55, 0xff9a40, { width: 0.3, glow: 3 })
    this.fx.debris(at, 10, 9)
    this.audio.boom(at.distanceTo(this.fx.listener), 2)
  }

  private remove(v: FieldVis) {
    v.shape.dispose()
    for (const m of v.meshes) {
      const material = m.material as ShaderMaterial | MeshBasicMaterial
      material.dispose()
      m.removeFromParent()
    }
    v.faller?.removeFromParent()
    this.live.delete(v.field.id)
  }

  clear() {
    for (const v of [...this.live.values()]) this.remove(v)
  }

  update(clock: number, dt: number, time: number, boss: Boss | null) {
    const fx = this.fx
    for (const v of [...this.live.values()]) {
      const f = v.field
      const gone = !v.alive || clock > f.t1 + 200
      v.fade += ((gone ? 0 : 1) - v.fade) * (1 - Math.exp(-dt * (gone ? 9 : 6)))
      if (gone && v.fade < 0.03) {
        this.remove(v)
        continue
      }
      const u = v.shape.u
      u.uTime.value = time
      u.uAlpha.value = v.fade * (v.kind === 'dew' ? 0.8 : 1)
      v.tick += dt
      switch (v.kind) {
        case 'meteor': {
          const span = Math.max(1, f.t1 - f.t0)
          const p = clamp((clock - f.t0) / span, 0, 1)
          u.uProgress.value = p
          if (v.faller) {
            const e = p * p
            v.faller.position.set(f.x - (1 - e) * 14, 1 + (1 - e) * 60, f.z + (1 - e) * 10)
            v.faller.rotation.set(time * 4, time * 2.5, 0)
            v.faller.visible = v.alive
            const q = v.faller.position
            for (let i = 0; i < 4; i++) {
              fx.spark(q.x + rand(-1, 1), q.y + rand(-1, 1), q.z + rand(-1, 1), rand(-2, 2), rand(0, 3), rand(-2, 2), 0xff7a2a, rand(0.8, 1.6), rand(0.4, 0.8), 0, 1, 2.2)
            }
          }
          break
        }
        case 'fire': {
          // 火海：到處冒火、偶爾一股煙
          const n = Math.ceil(f.r * 0.9 * fx.density)
          for (let i = 0; i < n; i++) {
            const a = Math.random() * Math.PI * 2
            const r = Math.sqrt(Math.random()) * f.r
            fx.spark(f.x + Math.cos(a) * r, 0.1, f.z + Math.sin(a) * r, rand(-0.5, 0.5), rand(2.5, 6), rand(-0.5, 0.5), Math.random() < 0.3 ? 0xffd070 : 0xff5a1a, rand(0.5, 1.2), rand(0.35, 0.8), -1.5, 1, 1.9 * v.fade)
          }
          if (v.tick > 0.25) {
            v.tick = 0
            const a = Math.random() * Math.PI * 2
            const r = Math.sqrt(Math.random()) * f.r
            fx.spark(f.x + Math.cos(a) * r, 1, f.z + Math.sin(a) * r, 0, 2.5, 0, 0x2a2228, 2.2, 1.6, -0.5, 0.5, 1, 1.5, true)
            fx.light(tmpA.set(f.x, 2, f.z), 0xff6a20, 110 * v.fade, 0.4, 24)
          }
          break
        }
        case 'dome': {
          setAlpha(v.meshes[0], v.fade, time)
          v.meshes[0].scale.setScalar(f.r * (0.6 + 0.4 * v.fade))
          if (Math.random() < 0.4) {
            const a = Math.random() * Math.PI * 2
            fx.spark(f.x + Math.cos(a) * f.r, rand(0, 3), f.z + Math.sin(a) * f.r, 0, rand(0.5, 1.5), 0, 0xbff4ff, rand(0.15, 0.3), 1, 0, 0, 1.8)
          }
          break
        }
        case 'blizzard': {
          // 繞著 boss 轉的雪
          const n = Math.ceil(6 * fx.density)
          for (let i = 0; i < n; i++) {
            const a = Math.random() * Math.PI * 2
            const r = rand(4, f.r)
            const speed = 13
            fx.spark(Math.cos(a) * r, rand(0.3, 17), Math.sin(a) * r, -Math.sin(a) * speed, rand(-2, 0.5), Math.cos(a) * speed, Math.random() < 0.5 ? 0xffffff : 0x9fe6ff, rand(0.18, 0.4), rand(0.5, 1), 0, 0.4, 1.7 * v.fade)
          }
          if (v.tick > 0.5 && boss) {
            v.tick = 0
            fx.flash(boss.randomPoint(tmpA), 5, 0x9fe6ff, 0.35, 1.6)
          }
          break
        }
        case 'tempest': {
          // 每 0.25 秒一道落雷打在 boss 身上
          if (v.tick > 0.25 && boss && v.alive) {
            v.tick = 0
            const to = boss.randomPoint(tmpA)
            const from = tmpB.set(to.x + rand(-7, 7), 46, to.z + rand(-7, 7))
            fx.bolt(from, to, 0xc8a8ff, { width: 0.32, life: 0.22, jag: 2.2, segs: 12, fork: 4, glow: 3.6 })
            fx.explode(to, 0xc8a8ff, 1.6, { sparks: 16 })
            fx.light(to, 0xb898ff, 420, 0.2, 60)
            fx.shake(0.14, to)
            boss.flash(0.6)
            this.audio.thunder(to.distanceTo(fx.listener))
          }
          break
        }
        case 'heal': {
          setAlpha(v.meshes[0], v.fade * 0.22, time)
          for (let i = 0; i < 2; i++) {
            const a = Math.random() * Math.PI * 2
            const r = Math.sqrt(Math.random()) * f.r
            fx.spark(f.x + Math.cos(a) * r, 0.1, f.z + Math.sin(a) * r, 0, rand(1, 2.4), 0, Math.random() < 0.5 ? 0x8dffa0 : 0xfff0a0, rand(0.15, 0.35), rand(0.9, 1.5), 0, 0.2, 1.8 * v.fade)
          }
          break
        }
        case 'dew': {
          const orb = v.meshes[0]
          orb.position.y = 1.1 + Math.sin(time * 2.4 + f.id) * 0.18
          orb.scale.setScalar(0.34 * v.fade * (1 + 0.12 * Math.sin(time * 5)))
          if (Math.random() < 0.3) fx.spark(f.x + rand(-0.4, 0.4), orb.position.y + rand(-0.3, 0.3), f.z + rand(-0.4, 0.4), 0, rand(0.4, 1.2), 0, 0xbff8ff, rand(0.12, 0.25), 0.9, 0, 0, 2)
          break
        }
      }
    }
  }

  dispose() {
    this.clear()
    this.kit.dispose()
  }
}

type AddVis = {
  add: Add
  group: Group
  crystal: Mesh
  material: MeshBasicMaterial
  bar: Mesh
  shape: Shape
  tether: Beam
  /** 畫面上的血（慢慢追上伺服器的） */
  hp: number
  hurt: number
}

/** 星屑：boss 召喚的水晶，時間到之前要打掉 */
export class Adds {
  /** 上一次 `sweep` 碰到的距離 */
  hitT = 0
  private readonly scene: Scene
  private readonly tele: Tele
  private readonly fx: Fx
  private readonly audio: RaidAudio
  private readonly kit = new Kit()
  private readonly live = new Map<number, AddVis>()
  private readonly color = 0xff5ad8

  constructor(scene: Scene, tele: Tele, fx: Fx, audio: RaidAudio) {
    this.scene = scene
    this.tele = tele
    this.fx = fx
    this.audio = audio
  }

  get count(): number {
    return this.live.size
  }

  sync(adds: Add[]) {
    const seen = new Set<number>()
    for (const add of adds) {
      seen.add(add.id)
      const v = this.live.get(add.id)
      if (v) {
        if (add.hp < v.add.hp) v.hurt = 1
        v.add = add
      } else {
        this.live.set(add.id, this.make(add))
      }
    }
    // 名單上沒有了（重新整理後才發現的）：靜靜拿掉
    for (const v of [...this.live.values()]) if (!seen.has(v.add.id)) this.remove(v)
  }

  private make(add: Add): AddVis {
    const group = new Group()
    group.position.set(add.x, 0, add.z)
    const material = new MeshBasicMaterial({ color: 0xffffff })
    const crystal = new Mesh(this.kit.gem, material)
    crystal.scale.set(1.05, 1.9, 1.05)
    crystal.position.y = 1.9
    const core = new Mesh(this.kit.gem, new MeshBasicMaterial({ color: 0x1a0a22 }))
    core.scale.setScalar(0.55)
    crystal.add(core)
    const bar = new Mesh(
      this.kit.bar,
      new ShaderMaterial({
        vertexShader: barVertex,
        fragmentShader: barFragment,
        uniforms: { uColor: { value: new Color(this.color).multiplyScalar(1.6) }, uFill: { value: 1 } },
        transparent: true,
        depthTest: false,
        depthWrite: false,
      }),
    )
    bar.position.y = 4.6
    bar.renderOrder = 9
    group.add(crystal, bar)
    this.scene.add(group)
    const shape = this.tele.shape(0, this.color)
    shape.mesh.position.set(add.x, 0, add.z)
    shape.mesh.scale.setScalar(2.6)
    shape.u.uA.value.set(0.08, 8, 0, 0)
    const tether = new Beam(this.color, 1.6)
    this.scene.add(tether.group)
    this.fx.burst(tmpA.set(add.x, 0.4, add.z), 18, this.color, { speed: 6, up: 5, gravity: 8, life: 0.8 })
    return { add, group, crystal, material, bar, shape, tether, hp: add.hp, hurt: 0 }
  }

  private remove(v: AddVis) {
    v.shape.dispose()
    v.tether.dispose()
    v.material.dispose()
    ;(v.bar.material as ShaderMaterial).dispose()
    v.group.removeFromParent()
    this.live.delete(v.add.id)
  }

  /** 被打掉了：碎掉 */
  destroy(id: number) {
    const v = this.live.get(id)
    if (!v) return
    const at = tmpA.set(v.add.x, 1.9, v.add.z)
    this.fx.explode(at, this.color, 2.2, { sparks: 40, shake: 0.2 })
    this.fx.burst(at, 30, 0xffffff, { speed: 12, size: 0.3, life: 0.9, gravity: 16, drag: 1 })
    this.audio.crystal(at.distanceTo(this.fx.listener))
    this.remove(v)
  }

  /** 時間到爆炸了：炸開，一團光飛回 boss 身上 */
  boom(ids: number[], boss: Boss | null) {
    for (const id of ids) {
      const v = this.live.get(id)
      if (!v) continue
      const at = tmpA.set(v.add.x, 1.9, v.add.z)
      this.fx.explode(at, this.color, 4, { sparks: 50, smoke: true, shake: 0.5 })
      this.fx.ring(tmpB.set(v.add.x, 0.3, v.add.z), 1, 14, 0.6, this.color, { width: 0.3 })
      if (boss) this.fx.bolt(at, boss.core, 0x8dffa0, { width: 0.25, life: 0.5, jag: 1.4, glow: 3 })
      this.audio.boom(at.distanceTo(this.fx.listener), 1.8)
      this.remove(v)
    }
  }

  clear() {
    for (const v of [...this.live.values()]) this.remove(v)
  }

  /** 位置（傷害數字用）；沒有這顆是 null */
  position(id: number, out: Vector3): Vector3 | null {
    const v = this.live.get(id)
    return v ? out.set(v.add.x, 2.6, v.add.z) : null
  }

  /** 半徑 `r` 的球從 `a` 飛到 `b` 先碰到哪一顆（回傳 id，沒有是 -1）；距離記在 `hitT` */
  sweep(a: Vector3, b: Vector3, r: number, out: Vector3): number {
    const d = tmpB.subVectors(b, a)
    const len = d.length()
    if (len < 1e-6) return -1
    d.divideScalar(len)
    let best = Infinity
    let id = -1
    for (const v of this.live.values()) {
      const m = tmpC.set(a.x - v.add.x, a.y - 1.9, a.z - v.add.z)
      const bq = m.dot(d)
      const cq = m.lengthSq() - (1.7 + r) ** 2
      if (cq > 0 && bq > 0) continue
      const disc = bq * bq - cq
      if (disc < 0) continue
      const t = Math.max(0, -bq - Math.sqrt(disc))
      if (t <= len && t < best) {
        best = t
        id = v.add.id
      }
    }
    if (id >= 0) {
      out.copy(a).addScaledVector(d, best)
      this.hitT = best
    }
    return id
  }

  update(clock: number, dt: number, time: number, camera: Camera, boss: Boss | null) {
    for (const v of this.live.values()) {
      const a = v.add
      const born = clamp((clock - a.t0) / 700, 0, 1)
      const left = clamp((a.boom - clock) / Math.max(1, a.boom - a.t0), 0, 1)
      // 越接近爆炸閃得越快
      const pulse = 0.5 + 0.5 * Math.sin(time * (3 + (1 - left) * 22))
      v.hurt = Math.max(0, v.hurt - dt * 5)
      v.hp += (a.hp - v.hp) * Math.min(1, dt * 12)
      v.crystal.position.y = -1.5 + 3.4 * born * (2 - born) + Math.sin(time * 1.7 + a.id) * 0.15
      v.crystal.rotation.y = time * (0.8 + (1 - left) * 3) + a.id
      v.material.color.setHex(this.color).multiplyScalar(1.3 + pulse * (0.6 + (1 - left) * 2.2) + v.hurt * 3)
      v.bar.quaternion.copy(camera.quaternion)
      ;(v.bar.material as ShaderMaterial).uniforms.uFill.value = clamp(v.hp / a.maxHp, 0, 1)
      v.shape.u.uTime.value = time
      v.shape.u.uProgress.value = 1 - left
      v.shape.u.uAlpha.value = born * 0.8
      if (boss) v.tether.set(tmpA.set(a.x, v.crystal.position.y, a.z), boss.core, 0.1 + (1 - left) * 0.12, born * (0.25 + 0.35 * pulse), time)
      if (Math.random() < 0.25) {
        this.fx.spark(a.x + rand(-1, 1), v.crystal.position.y + rand(-1.5, 1.5), a.z + rand(-1, 1), 0, rand(0.5, 2), 0, this.color, rand(0.15, 0.3), 0.8, 0, 0, 1.8)
      }
    }
  }

  dispose() {
    this.clear()
    this.kit.dispose()
  }
}
