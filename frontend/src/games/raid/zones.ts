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
  LinearFilter,
  Mesh,
  MeshBasicMaterial,
  type Object3D,
  OctahedronGeometry,
  OrthographicCamera,
  PlaneGeometry,
  Quaternion,
  Scene,
  ShaderMaterial,
  SphereGeometry,
  Sprite,
  SpriteMaterial,
  Vector2,
  Vector3,
  Vector4,
  WebGLRenderTarget,
  type Camera,
  type Texture,
  type WebGLRenderer,
} from 'three'
import type { RaidAudio } from './audio'
import type { Body } from './body'
import { Beam, rand, type Fx, type Trail } from './fx'
import { clamp, type Add, type Field, type FieldKind, type Zone } from './online'
import type { Post } from './post'
import { ARENA, CORE_Y, HEAD_Y, INFERNO_DELAY, INFERNO_EVERY, SWORD_EVERY, SWORDS_TIME, TEMPEST_EVERY, TEMPEST_HUSH, type AttackKind } from './spec'
import { DUST, FIRE, FROST, HEAL, ICE, LIGHT, LOOK, ROCK, RUIN, SHARD, SMOKE, STEAM, STORM, VOID, WARD, type Look, type Palette, type Twister, type Vfx } from './vfx'
import { ISLAND, TELE_SPAN } from './floor'
import { prime } from './gpu'
import { theMagic } from './magic'
import { cometMaterial, cometMesh, Dragon, HexShell, iceMaterial, Lotus, magmaMaterial, relicMaterial } from './props'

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
    // 預告蓋住這裡幾成（寫在透明度，地板照這個關掉反光）；角色腳下的圈不算
    float cover = 0.0;
    // 細長的東西（環、光柱）中間一條白熱的芯：遠遠看只剩一兩個像素寬，光靠紅色跳不出來
    float hot = 0.0;
    if ( uMode == 0 ) {
      // 圓：外框、從中心往外長的填色（長到邊就是打下去的時候）
      float inside = step( d, 1.0 );
      float edge = smoothstep( 1.0 - uA.x * 2.0, 1.0 - uA.x, d ) * inside;
      float fill = step( d, uProgress );
      float front = smoothstep( uProgress - 0.09, uProgress, d ) * fill;
      float stripes = 0.5 + 0.5 * sin( d * uA.y - uTime * 7.0 );
      cover = smoothstep( 1.0, 0.97, d );
      a = inside * ( 0.13 + 0.07 * stripes ) + edge * 1.25 + fill * 0.3 + front * 0.7 + uFlash * inside * 1.8;
    } else if ( uMode == 1 ) {
      // 扇形：uA.x 是半角、uA.y 是內圈半徑的比例
      float ang = abs( atan( vP.x, vP.y + 1e-5 ) );
      float inside = step( d, 1.0 ) * step( uA.y, d ) * step( ang, uA.x );
      float edgeR = smoothstep( 0.95, 0.985, d );
      float edgeA = smoothstep( uA.x - 0.03 / max( d, 0.08 ), uA.x, ang );
      float fill = step( d, uProgress );
      float front = smoothstep( uProgress - 0.06, uProgress, d ) * fill;
      cover = inside;
      a = inside * ( 0.15 + max( edgeR, edgeA ) * 1.1 + fill * 0.3 + front * 0.7 + uFlash * 1.8 );
    } else if ( uMode == 2 ) {
      // 往外擴的環：uA.x 現在的半徑、uA.y 半寬（都是相對最大半徑）；還沒開始時中心一塊閃動的預告
      float band = smoothstep( uA.y * 1.5, uA.y * 0.4, abs( d - uA.x ) );
      float warn = smoothstep( uB.x * 1.15, uB.x * 0.8, d ) * ( 0.2 + 0.5 * uProgress ) * ( 0.6 + 0.4 * sin( uTime * 12.0 ) );
      // 線的兩側染一片紅：離得遠的時候線只剩一兩個像素，靠這一片才跳得出來
      float side = exp( -abs( d - uA.x ) / ( uA.y * 2.4 ) ) * uB.y;
      cover = max( max( band, side * 0.7 ) * uB.y, smoothstep( uB.x * 1.15, uB.x * 0.95, d ) * ( 1.0 - uB.y ) );
      hot = smoothstep( uA.y * 1.2, uA.y * 0.3, abs( d - uA.x ) ) * uB.y * 1.7;
      a = band * 2.8 * uB.y + side * 1.1 + warn * ( 1.0 - uB.y );
    } else if ( uMode == 3 ) {
      // 長條（光束、光柱）：uA.x 是 0 預告、1 正在發射
      float across = abs( vP.x );
      float core = smoothstep( 1.0, 0.3, across );
      float edge = smoothstep( 0.72, 0.95, across );
      float dashes = 0.55 + 0.45 * sin( vP.y * 26.0 - uTime * 12.0 );
      cover = smoothstep( 1.0, 0.9, across ) * smoothstep( 1.0, 0.97, abs( vP.y ) );
      hot = smoothstep( 0.75, 0.15, across ) * uA.x * smoothstep( 1.0, 0.97, abs( vP.y ) );
      a = mix( 0.14 + edge * 0.75 * dashes, core * 3.0, uA.x ) * smoothstep( 1.0, 0.97, abs( vP.y ) );
    } else if ( uMode == 4 ) {
      // 蝕：整個場地都是危險的，除了安全結界（uA、uB 的 xy 是位置、z 是半徑）
      float safe = length( vP - uA.xy ) - uA.z;
      if ( uB.z > 0.0 ) safe = min( safe, length( vP - uB.xy ) - uB.z );
      float danger = step( 0.0, safe ) * step( d, 1.0 );
      cover = smoothstep( 0.0, 0.01, safe ) * step( d, 1.0 ) * ( 0.35 + 0.65 * uProgress );
      float pulse = 0.5 + 0.5 * sin( uTime * ( 3.0 + uProgress * 16.0 ) - d * 16.0 );
      a = danger * ( ( 0.08 + uProgress * 0.5 ) * ( 0.5 + 0.5 * pulse ) + uFlash * 2.4 );
    } else if ( uMode == 5 ) {
      // 自己人放的陣：柔和的圓、一圈轉動的短線
      float inside = step( d, 1.0 );
      float edge = smoothstep( 0.9, 0.955, d ) * inside;
      float ang = atan( vP.x, vP.y + 1e-5 );
      float dash = step( 0.5, fract( ang * uA.x / 6.2832 + uTime * 0.1 ) );
      float inner = smoothstep( 0.66, 0.69, d ) * smoothstep( 0.74, 0.71, d ) * dash;
      cover = inside * 0.7;
      a = inside * ( 0.09 + 0.07 * sin( d * 11.0 - uTime * 2.6 ) ) + edge * 0.85 + inner * 0.6 + uFlash * inside;
    } else {
      // 角色腳下的一圈
      a = smoothstep( 0.62, 0.78, d ) * smoothstep( 1.0, 0.86, d ) * 0.8 + smoothstep( 1.0, 0.0, d ) * 0.12;
    }
    gl_FragColor = vec4( ( uColor * a + ( uColor * 0.4 + vec3( 0.75, 0.6, 0.5 ) ) * hot * 1.6 ) * uAlpha, cover * min( 1.0, uAlpha ) );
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
      new ShaderMaterial({ vertexShader: teleVertex, fragmentShader: teleFragment, uniforms: this.u, blending: AdditiveBlending, premultipliedAlpha: true, transparent: true, depthTest: false, depthWrite: false, side: DoubleSide }),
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

  /**
   * 先把畫進這張貼圖的著色器準備好（`RaidGame.warm`）。
   * 預告區留一份藏起來的樣本：最後一個預告收掉時著色器才不會跟著被刪，下一個又要當場重編
   */
  warm(renderer: WebGLRenderer) {
    this.shape(0, 0xffffff).mesh.visible = false
    prime(renderer, this.scene, this.camera, this.target)
  }

  /** 把別人做的東西也畫進這張貼圖（vfx.ts 的法陣） */
  attach(mesh: Mesh) {
    this.scene.add(mesh)
  }

  render(renderer: WebGLRenderer) {
    const before = renderer.getRenderTarget()
    renderer.setRenderTarget(this.target)
    renderer.setClearColor(0x000000, 0)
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
    float f = pow( clamp( 1.0 - abs( dot( normalize( vN ), normalize( vV ) ) ), 0.0, 1.0 ), 2.6 );
    vec2 q = vec2( atan( vP.x, vP.z + 1e-5 ) * 5.0, vP.y * 7.0 );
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
    // 一根根長短不一的光絲往上竄（不是一整片往上淡掉的霧）
    float t = 0.5 + 0.27 * sin( vUv.x * 151.0 + uTime * 6.0 ) + 0.23 * sin( vUv.x * 61.0 - uTime * 3.4 );
    float tooth = smoothstep( 0.0, 0.14, up - ( 1.0 - t ) * 0.8 );
    float near = 0.15 + 0.85 * smoothstep( 2.0, 16.0, vDepth );
    gl_FragColor = vec4( uColor, tooth * ( 0.3 + 0.7 * up * up ) * uAlpha * near );
  }
`
// 會發光的實心小東西（星露、星屑的水晶）：邊緣亮、正對鏡頭的那一面暗一階，看得出是一顆有厚度的東西。
// 以前是一整顆超亮的純色，鏡頭從旁邊擦過去的時候半個畫面是一團白：貼著鏡頭的整顆暗下來、用網點透過去
const jewelVertex = /* glsl */ `
  uniform vec2 uNear;
  varying vec3 vN;
  varying vec3 vV;
  varying float vNear;
  void main() {
    vec4 mv = modelViewMatrix * vec4( position, 1.0 );
    vN = normalize( normalMatrix * normal );
    vV = normalize( -mv.xyz );
    // 照整顆的中心離鏡頭多遠算（不是一個面一個面各淡各的）
    vNear = smoothstep( uNear.x, uNear.y, length( modelViewMatrix[ 3 ].xyz ) );
    gl_Position = projectionMatrix * mv;
  }
`
const jewelFragment = /* glsl */ `
  uniform vec3 uColor;
  uniform float uCore;
  varying vec3 vN;
  varying vec3 vV;
  varying float vNear;
  void main() {
    float f = 1.0 - clamp( abs( dot( normalize( vN ), normalize( vV ) ) ), 0.0, 1.0 );
    float keep = 0.3 + 0.7 * vNear;
    if ( keep < fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) ) ) discard;
    gl_FragColor = vec4( uColor * mix( uCore, 1.0, f ) * ( 0.35 + 0.65 * vNear ), 1.0 );
  }
`
/** `core` 是正對鏡頭的那一面剩幾成亮；離鏡頭 `near0` 公尺以內最淡、`near1` 以外照原樣 */
function jewel(color: Color, core: number, near0: number, near1: number): ShaderMaterial {
  return new ShaderMaterial({
    vertexShader: jewelVertex,
    fragmentShader: jewelFragment,
    uniforms: { uColor: { value: color }, uCore: { value: core }, uNear: { value: new Vector2(near0, near1) } },
  })
}
/** 光槍的槍尖、槍尾在模型裡的 z（槍尖朝 +z） */
const LANCE_TIP = 14
const LANCE_TAIL = -20
/** 永冬的冰劍：劍尖在模型裡的 z（劍尖朝 +z，護手在原點） */
const SWORD_TIP = 7.2
type LanceUniforms = { uShow: { value: number }; uTime: { value: number } }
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
export class Kit {
  readonly dome = new SphereGeometry(1, 28, 12, 0, Math.PI * 2, 0, Math.PI / 2)
  readonly tube: CylinderGeometry
  readonly gem = new OctahedronGeometry(1, 0)
  readonly orb = new SphereGeometry(1, 20, 14)
  readonly bar = new PlaneGeometry(2.6, 0.3)
  /** 流星的石頭、外面兩層往後掃的火（玩家的隕火是橘的，巨像的流星偏紅） */
  private readonly fires = new Map<Palette, [ShaderMaterial, ShaderMaterial, ShaderMaterial]>()
  private readonly halo: SpriteMaterial

  constructor(fx: Fx) {
    this.tube = new CylinderGeometry(1, 1, 1, 40, 1, true)
    this.tube.translate(0, 0.5, 0)
    this.halo = new SpriteMaterial({ map: fx.texture, color: new Color(0xff5a10).multiplyScalar(0.6), blending: AdditiveBlending, transparent: true, depthWrite: false })
  }

  /** 一顆從天上砸下來的火流星：裂縫裡是岩漿的石頭，外面兩層往後掃的火。整個朝 +z 飛，`size` 是石頭的半徑；
   * 同一種顏色的共用材質（方向也一樣） */
  meteor(pal: Palette, size: number, heading: Vector3): Group {
    let set = this.fires.get(pal)
    if (!set) {
      set = [magmaMaterial(pal, heading), cometMaterial(pal, { heat: 1.16, hollow: 0.35, rag: 1.5, near: [3, 14] }), cometMaterial(pal, { heat: 1.3, hollow: 0.1, rag: 1.25, near: [3, 14] })]
      this.fires.set(pal, set)
    }
    ;(set[0].uniforms.uHeading.value as Vector3).copy(heading).normalize()
    const node = new Group()
    const rock = new Mesh(theMagic().props.meteor, set[0])
    rock.scale.setScalar(size)
    const halo = new Sprite(this.halo)
    halo.scale.set(size * 3.4, size * 3.4, 1)
    node.add(rock, cometMesh(set[1], size * 1.34, size * 2.9, -size * 0.06), cometMesh(set[2], size * 1.08, size * 2.1, 0), halo)
    node.quaternion.setFromUnitVectors(FORWARD, heading)
    node.visible = false
    return node
  }

  /** 紋路會動的共用材質現在幾秒 */
  tick(time: number) {
    for (const set of this.fires.values()) for (const m of set) m.uniforms.uTime.value = time
  }

  /** 聖裁的光槍（槍尖朝 +z）；材質每一根自己一份，用完要丟 */
  lance(): Mesh {
    const material = relicMaterial('holy', LIGHT, [3, 13])
    material.uniforms.uShow.value = 0
    const mesh = new Mesh(theMagic().props.pike, material)
    mesh.frustumCulled = false
    return mesh
  }

  /** 永冬的冰劍（劍尖朝 +z）；材質每一把自己一份，用完要丟 */
  sword(): Mesh {
    const material = iceMaterial({ glow: 1.5, frost: 0.3, bright: 1.08 })
    material.uniforms.uShow.value = 0
    const mesh = new Mesh(theMagic().props.sword, material)
    mesh.frustumCulled = false
    return mesh
  }

  /** 萬雷最後那一道的金剛杵（一頭朝 +z） */
  vajra(): Mesh {
    const mesh = new Mesh(theMagic().props.vajra, relicMaterial('thunder', STORM, [3, 14]))
    mesh.frustumCulled = false
    return mesh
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
    for (const g of [this.dome, this.tube, this.gem, this.orb, this.bar]) g.dispose()
    this.halo.dispose()
    for (const set of this.fires.values()) for (const m of set) m.dispose()
  }
}

/** 星屑頭上的血條 */
function healthBar(color: number): ShaderMaterial {
  return new ShaderMaterial({
    vertexShader: barVertex,
    fragmentShader: barFragment,
    uniforms: { uColor: { value: new Color(color).multiplyScalar(1.6) }, uFill: { value: 1 } },
    transparent: true,
    depthTest: false,
    depthWrite: false,
  })
}

export function setAlpha(mesh: Mesh, alpha: number, time: number) {
  const u = (mesh.material as ShaderMaterial).uniforms
  u.uAlpha.value = alpha
  u.uTime.value = time
}

export function drop(mesh: Mesh) {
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
  faller: Group | null
  ribbon: Trail | null
  fired: boolean
  /** 打下來之前的風聲出過了 */
  heard: boolean
  trail: number
  tick: number
  tick2: number
}

const tmpA = new Vector3()
const tmpB = new Vector3()
const tmpC = new Vector3()
const tmpTint = new Color()
/** 聖裁的槍尖現在在哪（`pierce` 會用到上面那幾個暫存的向量，所以另外放） */
const lanceTip = new Vector3()
const FORWARD = new Vector3(0, 0, 1)
const DOWN = new Vector3(0, -1, 0)
/** 流星、隕火砸下來的方向（和它們每一格的位置算法一致） */
const BOSS_METEOR = new Vector3(-16, -58, 9).normalize()
const HERO_METEOR = new Vector3(14, -60, -10).normalize()
/** 暴風雪裡橫著飛的雪、萬雷的烏雲 */
const SNOW: Look = { ...LOOK.streak, gravity: 1.5, drag: 0.2, stretch: 0.07 }
const CLOUD: Palette = { ...STORM, hot: new Color(0x53427e), dark: new Color(0x130d26) }
/** 炎龍捲有多高（公尺） */
const TORNADO_HEIGHT = 26
/** 永冬的雪牆：整片都是藍的（白的留給雪花） */
const SNOWALL: Palette = { ...FROST, hot: FROST.mid }
/** 被吸進核心的光：不往下掉、越飛越快的一絲 */
const SUCK: Look = { ...LOOK.streak, gravity: 0, drag: 0, stretch: 0.05 }
/**
 * 聖裁的光槍走的那條線，全部是「離巨像的核心幾公尺」（沿著那條線往回量）：
 * 法陣門開在 `LANCE_GATE`，槍從門裡滑出來、槍尖停在 `LANCE_AIM`，往後拉 `LANCE_PULL` 蓄力，然後一口氣穿過核心 `LANCE_THROUGH`。
 * 鏡頭很低、只看得到巨像頭上十幾公尺，所以這條線是斜的（仰角 `LANCE_TILT`）、從施法的人的右手邊來（`LANCE_TURN`，
 * 從巨像指向他的方向往他的右手邊轉）：從他的鏡頭看，門在畫面右上角，槍橫過半個畫面插進巨像，整根都看得到
 */
const LANCE_GATE = 26
const LANCE_AIM = 8.8
const LANCE_PULL = 2.4
const LANCE_THROUGH = 10.5
const LANCE_TILT = 0.64
const LANCE_TURN = 1.5
/** 滑出來、蓄力各佔全部時間的幾成（剩下的是出手） */
const LANCE_EMERGE = 0.5
const LANCE_DRAW = 0.845
/** 槍尖一路穿過的兩道小法陣：離核心幾公尺、多大 */
const LANCE_RINGS = [
  [18.5, 5.2],
  [7.6, 3.4],
]
/** 貫穿之後還插在巨像身上多久（秒），然後花多久從槍尾燒到槍尖 */
const LANCE_STAY = 2.3
const LANCE_BURN = 1.2
/** 插著的那段時間，傷口每隔多久往外盪一圈光（秒） */
const LANCE_PULSE = 0.55
/** 從背後噴出去的那一道光：芯是白金色的 */
const WHITE_GOLD: Palette = { ...LIGHT, mid: LIGHT.hot }
/** 被光槍吸過去的光：不往下掉的一絲 */
const DRAWN: Look = { ...LOOK.streak, gravity: 0, drag: 0, stretch: 0.06 }
/**
 * 焚天：巨像頭上一層一層疊上去的法陣，由下往上、越上面越大（高度、半徑、幾邊形）。
 * 施放後 `INFERNO_FIRST` 秒亮第一層，之後每 `INFERNO_STEP` 秒一層；疊完之後最上面那顆火球越脹越大，
 * 然後火柱花 `INFERNO_FALL` 秒從 `INFERNO_SKY` 砸到地上：到地上的那一刻就是伺服器扣血的那一刻（`INFERNO_DELAY`）
 */
const INFERNO_RINGS = [
  [23.4, 5.4, 3],
  [24.9, 7, 6],
  [26.5, 8.6, 4],
  [28.1, 10.2, 6],
  [29.8, 12, 5],
  [31.6, 13.8, 8],
]
const INFERNO_FIRST = 0.2
const INFERNO_STEP = 0.32
const INFERNO_FALL = 0.16
const INFERNO_SKY = 64
/** 最上面那顆火球在多高 */
const INFERNO_ORB = 34
/** 砸下來的火柱多粗（公尺）、花幾秒收成之後一直燒著的那一根細的 */
const INFERNO_WIDE = 5.6
const INFERNO_THIN = 1.7
const INFERNO_NARROW = 1.3
/** 圍著巨像轉的火龍：幾條、離中心多遠 */
const INFERNO_COILS = 3
const INFERNO_COIL_R = 10
/** 火牆有多高：鏡頭很低，牆太高會把巨像整個擋住 */
const INFERNO_WALL = 4.2
/** 場上另外幾處著火的地方（整個場地都燒起來） */
const INFERNO_PATCHES = 14
/** 火柱的芯、最外面那圈暗紅的火 */
const EMBER_FIRE: Palette = { ...FIRE, hot: FIRE.mid, mid: FIRE.dark }
/**
 * 永冬最後的冰劍：伺服器算幾下（每一下左右各一把同時插進去，最後一下是從天上直直插下來的巨劍）。
 * 每一把在插進去之前 `SWORD_SHOW` 毫秒出現在離目標 `SWORD_HOVER` 公尺的地方、往後拉 `SWORD_PULL` 公尺蓄力，最後 `SWORD_FLY` 毫秒刺進去；
 * 插進去的那一刻就是伺服器扣血的那一刻。暴風雪收掉之後，插滿冰劍的樣子再留 `SWORD_REST` 毫秒才一起碎掉
 */
const SWORDS = Math.round(SWORDS_TIME / SWORD_EVERY)
const SWORD_SHOW = 460
const SWORD_HOVER = 15
const SWORD_PULL = 1.5
const SWORD_FLY = 90
const GIANT_SHOW = 950
const GIANT_HOVER = 25
const GIANT_FLY = 130
const GIANT_SIZE = 2.7
const SWORD_REST = 700
/** 萬雷：最後那一道之前，電光聚在巨像頭上多高的地方 */
const TEMPEST_ORB = 40
/** 萬雷最後那一道留下來的光柱一開始多粗（公尺） */
const LAST_BEAM = 4
/**
 * 萬雷的金剛杵：放大幾倍（原本十公尺長）、插進巨像之後中心在多高、蓄力的那半秒過了幾成才往下掉。
 * 從第一道雷開始就在天上的法陣底下一點一點凝出來，中心從 `VAJRA_PATH` 的第一個高度慢慢降到第二個；蓄力的時候再降到第三個
 * （尖端就懸在巨像頭頂上，站得近、看不到天上的法陣也看得到它）；劈中之後在光柱裡 `VAJRA_BURN` 秒燒光（插著不走的話，看起來像巨像戴了一頂帽子）
 */
const VAJRA_SIZE = 2.1
const VAJRA_REST = CORE_Y - 1.5 + 5 * VAJRA_SIZE
const VAJRA_DROP = 0.72
const VAJRA_PATH = [TEMPEST_ORB + 2, 37, HEAD_Y + 2.6 + 5 * VAJRA_SIZE]
const VAJRA_BURN = 0.7
/** 離得越遠，畫面的反應越小（0～1） */
export const nearness = (fx: Fx, at: Vector3, reach: number) => 1 / (1 + at.distanceTo(fx.listener) / reach)

/** 查一區是哪一招放的、用哪隻手、什麼時候開始、拉長幾倍 */
export type AttackInfo = { kind: AttackKind; hand: number; t0: number; w: number; yaw: number }
/** 首領的招式畫在場上的樣子：巨像的是 `Hazards`、參商的是 `TwinHazards`（`twinzones.ts`） */
export interface Perils {
  /** 光束有多強（0～1，給嗡嗡聲用） */
  readonly humming: number
  /** 整個場地炸開的那一刻（整個畫面白一下） */
  onNova: (() => void) | null
  sync(zones: Zone[], info: (attack: number) => AttackInfo | null, clock: number): void
  clear(): void
  cancel(clock: number): void
  update(clock: number, dt: number, time: number, boss: Body | null): void
  dispose(): void
}

/** boss 的招式：預告和打下去的特效 */
export class Hazards implements Perils {
  /** 危險區的顏色 */
  readonly danger = new Color(0xff3a1c)
  /** 「蝕」炸開的那一刻（整個畫面白一下） */
  onNova: (() => void) | null = null
  /** 光束有多強（0～1，給嗡嗡聲用） */
  humming = 0
  private readonly scene: Scene
  private readonly tele: Tele
  private readonly fx: Fx
  private readonly vfx: Vfx
  private readonly post: Post
  private readonly audio: RaidAudio
  private readonly kit: Kit
  private readonly live = new Map<number, ZoneVis>()
  private readonly retired = new Set<number>()
  private readonly sanctuary = 0x4dffd9

  constructor(scene: Scene, tele: Tele, fx: Fx, vfx: Vfx, post: Post, audio: RaidAudio) {
    this.scene = scene
    this.tele = tele
    this.fx = fx
    this.vfx = vfx
    this.post = post
    this.audio = audio
    this.kit = new Kit(fx)
  }

  /** 收到新的 view：沒看過的預告區做出來；`info` 查這一區是哪一招放的、用哪隻手 */
  sync(zones: Zone[], info: (attack: number) => AttackInfo | null, clock: number) {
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
    const v: ZoneVis = { zone, kind, hand, shapes: [], meshes: [], beams: [], faller: null, ribbon: null, fired: false, heard: false, trail: 0, tick: 0, tick2: 0 }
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
          v.faller = this.kit.meteor(RUIN, 1.5, BOSS_METEOR)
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
          const beam = new Beam(0xff4a1c, 1.9, i === 0, i === 0)
          this.scene.add(beam.group)
          v.beams.push(beam)
        }
        break
      }
      case 'spokes': {
        for (let i = 0; i < zone.n; i++) {
          v.shapes.push(this.tele.shape(3, this.danger))
          const beam = new Beam(0xff2a50, 1.7, false, true)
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
          const pillar = add(this.kit.curtain(this.sanctuary, 1.1))
          pillar.position.set(s[0], 0, s[1])
          pillar.scale.set(s[2] * 0.6, 26, s[2] * 0.6)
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
    v.ribbon?.end()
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

  update(clock: number, dt: number, time: number, boss: Body | null) {
    const fx = this.fx
    const vfx = this.vfx
    this.kit.tick(time)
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
            // 流星：最後 0.8 秒從天上掉下來，後面拖著一道火
            const k = 1 - clamp(-since / 800, 0, 1)
            v.faller.visible = since < 0 && k > 0
            if (v.faller.visible) {
              const e = k * k
              const q = v.faller.position.set(z.x + (1 - e) * 16, 0.5 + (1 - e) * 58, z.z - (1 - e) * 9)
              v.faller.children[0].rotation.set(time * 5, time * 3, 0)
              if (!v.ribbon) v.ribbon = fx.trail(3.2, 0xff5a22, 2.6, 0.36, 1)
              v.ribbon.move(q)
              v.trail += dt
              while (v.trail > 0.016) {
                v.trail -= 0.016
                vfx.sprite(LOOK.boom, q.x + rand(-0.5, 0.5) + 0.8, q.y + rand(0, 1) + 2.4, q.z + rand(-0.5, 0.5) - 0.4, rand(-1, 1), rand(-4, 0), rand(-1, 1), rand(1.8, 2.4), rand(2.8, 3.6), rand(0.4, 0.65), RUIN.hot, RUIN.mid)
                fx.spark(q.x + rand(-0.5, 0.5), q.y + rand(-0.5, 0.5), q.z + rand(-0.5, 0.5), rand(-1, 1), rand(0, 2), rand(-1, 1), 0xff7a2a, rand(0.5, 1.1), rand(0.3, 0.6), 0, 1, 2)
              }
            }
          }
          if (since < 0 && !v.heard && since > (v.kind === 'meteors' ? -800 : -420)) {
            // 打下來之前先聽到：手掃過來、拍下來的風聲，流星往下掉的呼嘯
            v.heard = true
            const mid = z.k === 'sector' ? (z.r0 + z.r1) / 2 : 0
            const yaw = z.k === 'sector' ? z.yaw : 0
            const at = tmpA.set(z.x + Math.sin(yaw) * mid, 2, z.z + Math.cos(yaw) * mid)
            if (v.kind === 'meteors') this.audio.fall(at, -since / 1000)
            else if (v.kind !== 'bolts') this.audio.whoosh(at, -since / 1000)
          }
          if (since >= 0 && !v.fired) {
            v.fired = true
            v.ribbon?.move(tmpA.set(z.x, 0.3, z.z))
            v.ribbon?.end()
            v.ribbon = null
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
          wall.scale.set(r, 3.2, r)
          setAlpha(wall, fade * 0.9, time)
          // 震波的紅光掃過地板：還沒推到腳下就看得到它過來了
          if (active) fx.spill.ring(z.x, z.z, r, 1.6, this.danger, fade * 0.5)
          if (active && r > 0.5 && fade > 0.05) {
            // 震波的前緣：碎石從地裡竄出來又縮回去，火舌和塵土翻起來
            v.trail += dt
            while (v.trail > 0.028) {
              v.trail -= 0.028
              for (let i = 0; i < 2; i++) {
                const a = Math.random() * Math.PI * 2
                const sin = Math.sin(a)
                const cos = Math.cos(a)
                tmpA.set(z.x + sin * r, 0, z.z + cos * r)
                vfx.spike(ROCK, tmpA, tmpB.set(sin * 0.6, 1, cos * 0.6).normalize(), rand(1.1, 2.2) * fade, rand(0.5, 0.85), 0, 0.07, 0.16, 0.3)
                fx.spark(tmpA.x, 0.15, tmpA.z, sin * 2, rand(1, 3), cos * 2, 0xff6a3a, rand(0.25, 0.5), 0.5, 4, 1, 1.6)
                if (i === 0) vfx.sprite(LOOK.flame, tmpA.x, 0.6, tmpA.z, sin * 2, rand(2, 4), cos * 2, rand(1.2, 1.8), rand(2.2, 3), rand(0.3, 0.45), RUIN.hot, RUIN.mid)
                else if (Math.random() < 0.5) vfx.sprite(LOOK.smoke, tmpA.x, 0.5, tmpA.z, sin * 3, rand(0.5, 1.5), cos * 3, 0.9, 2, rand(0.6, 0.9), DUST.hot, DUST.dark)
              }
            }
            // 震波掃過自己腳下的那一下：地面一震
            const gap = Math.hypot(fx.listener.x - z.x, fx.listener.z - z.z) - r
            if (v.tick2 === 0 && gap < 0.5) {
              v.tick2 = 1
              if (gap > -3) {
                tmpA.copy(fx.listener).setY(0.3)
                fx.shake(0.42, tmpA)
                this.post.jolt(0.2, 0.2, tmpA)
                this.audio.tremor()
              }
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
          const lens = boss ? tmpA.copy(boss.handPos(v.hand)).setY(2.3) : tmpA.set(z.x + Math.sin(yaw) * 8.6, 2.3, z.z + Math.cos(yaw) * 8.6)
          const end = tmpB.set(z.x + Math.sin(yaw) * z.len, 1.4, z.z + Math.cos(yaw) * z.len)
          const power = firing ? clamp(since / 150, 0, 1) * out : 0
          v.beams[0].set(lens, end, firing ? z.w * 0.78 : 0.09, firing ? power : fadeIn * 0.5 * out, time, fx.spill)
          if (boss) v.beams[1].set(boss.core, lens, firing ? 0.7 : 0.12, firing ? power : p * 0.6 * out, time, fx.spill)
          if (firing) {
            hum = Math.max(hum, power)
            fx.rumble = Math.max(fx.rumble, 0.2 * power * nearness(fx, lens, 24))
            // 光束掃過的地面燒起來
            v.trail += dt
            while (v.trail > 0.03) {
              v.trail -= 0.03
              const t = Math.random()
              const x = lens.x + (end.x - lens.x) * t
              const zz = lens.z + (end.z - lens.z) * t
              vfx.sprite(LOOK.flame, x + rand(-1, 1), 0.05, zz + rand(-1, 1), rand(-1, 1), rand(1.5, 4.5), rand(-1, 1), rand(1.1, 1.7), rand(1.9, 2.8), rand(0.4, 0.75), RUIN.hot, RUIN.mid)
              fx.spark(x, 0.3, zz, rand(-2, 2), rand(2, 7), rand(-2, 2), 0xff8a3a, rand(0.25, 0.6), rand(0.3, 0.7), 5, 1, 2)
              if (Math.random() < 0.4) vfx.sprite(LOOK.streak, x, 0.6, zz, rand(-8, 8), rand(4, 14), rand(-8, 8), 0.22, 0.08, rand(0.3, 0.6), RUIN.spark, RUIN.mid)
            }
            v.tick += dt
            if (v.tick > 0.2) {
              v.tick = 0
              const t = rand(0.1, 1)
              vfx.decal('scorch', lens.x + (end.x - lens.x) * t, lens.z + (end.z - lens.z) * t, z.w * 0.95, 4.5, RUIN.mid, RUIN.dark, { heat: 1.4 })
              fx.light(tmpC.lerpVectors(lens, end, 0.3), 0xff6a2a, 150, 0.2, 26)
              // 手上的稜鏡不停往外炸
              vfx.shock(lens, { r0: 0.6, r1: 2.6, life: 0.3, pal: RUIN, fill: 1, d0: 0.2, d1: 1.2, bump: 0.5 })
              fx.shake(0.06, lens)
            }
          } else if (since < 0 && boss && Math.random() < 0.5) {
            // 蓄力：光點往核心聚過去
            const c = boss.core
            const a = Math.random() * Math.PI * 2
            fx.spark(c.x + Math.cos(a) * 7, c.y + rand(-4, 4), c.z + Math.sin(a) * 7, -Math.cos(a) * 9, 0, -Math.sin(a) * 9, 0xffb060, 0.4, 0.6, 0, 0.6, 2.2)
          }
          if (since >= 0 && !v.fired) {
            v.fired = true
            vfx.pop(lens, 6.5, RUIN, 0.36)
            fx.ring(lens, 0.6, 7, 0.4, 0xff8a3a, { face: true, width: 0.3, glow: 3 })
            vfx.sparks(lens, 20, 16, RUIN, 0.24, 0.3)
            this.post.ripple(lens, 16, 0.5, 0.6)
            fx.shake(0.4, lens)
            this.audio.boom(lens, 1.4, 'fire')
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
            v.beams[i].set(from, to, firing ? z.w * 0.72 : 0.08, firing ? power : fadeIn * 0.45 * out, time, fx.spill)
            if (firing && Math.random() < 0.7) {
              const t = Math.random()
              const x = from.x + (to.x - from.x) * t
              const zz = from.z + (to.z - from.z) * t
              fx.spark(x, 0.3, zz, rand(-1.5, 1.5), rand(2, 6), rand(-1.5, 1.5), 0xff6a8a, rand(0.25, 0.5), rand(0.3, 0.6), 5, 1, 2)
              if (Math.random() < 0.5) vfx.sprite(LOOK.flame, x, 0.05, zz, rand(-0.6, 0.6), rand(1.5, 3.5), rand(-0.6, 0.6), rand(0.9, 1.4), rand(1.5, 2.2), rand(0.35, 0.6), VOID.hot, VOID.mid)
            }
          }
          if (firing) {
            hum = Math.max(hum, power * 0.7)
            fx.rumble = Math.max(fx.rumble, 0.08 * power)
          }
          if (since >= 0 && !v.fired) {
            v.fired = true
            const at = tmpA.set(z.x, 1.3, z.z)
            vfx.wave(tmpB.set(z.x, 0.3, z.z), 3, 20, 0.55, VOID, { height: 4.5 })
            fx.shake(0.35, at)
          }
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
            setAlpha(v.meshes[i], hold * (i % 2 ? 0.16 : 0.9) * inside, time)
          }
          if (since < 0) {
            // 結界裡往上飄的光點，遠遠就看得到
            for (const s of z.safe) {
              const a = Math.random() * Math.PI * 2
              const r = Math.sqrt(Math.random()) * s[2]
              fx.spark(s[0] + Math.cos(a) * r, 0.1, s[1] + Math.sin(a) * r, 0, rand(2, 5), 0, this.sanctuary, rand(0.2, 0.45), rand(0.8, 1.4), 0, 0.3, 2.2)
            }
            // 四面八方的光被吸進核心，越接近爆發吸得越快；核心外面一顆越脹越大的暗紅色的球，整個場地跟著抖
            const core = boss ? boss.core : tmpA.set(0, CORE_Y, 0)
            v.trail += dt
            const every = 0.05 / (0.25 + p * 1.5)
            while (v.trail > every) {
              v.trail -= every
              const u = Math.random() * 1.4 - 0.4
              const a = Math.random() * Math.PI * 2
              const q = Math.sqrt(Math.max(0, 1 - u * u))
              const reach = rand(18, 30)
              const life = rand(0.45, 0.7)
              const speed = reach / life
              vfx.sprite(SUCK, core.x + q * Math.cos(a) * reach, Math.max(0.3, core.y + u * reach), core.z + q * Math.sin(a) * reach, -q * Math.cos(a) * speed, -u * speed, -q * Math.sin(a) * speed, 0.34, 0.12, life, VOID.spark, VOID.mid)
            }
            v.tick += dt
            if (v.tick > 0.22) {
              v.tick = 0
              vfx.shock(core, { r0: 2.4 + p * 5.5, r1: 1.8 + p * 4.5, life: 0.4, pal: VOID, fill: 1, d0: 0.3, d1: 0.62, bump: 0.5, rise: 1.4 })
              fx.ring(core, 10 + p * 10, 3, 0.45, 0xff3058, { face: true, width: 0.3, glow: 1.5 + p * 2 })
            }
            fx.rumble = Math.max(fx.rumble, p * p * 0.2)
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
  private fire(v: ZoneVis, boss: Body | null) {
    const fx = this.fx
    const vfx = this.vfx
    const post = this.post
    const z = v.zone
    if (z.k === 'circle') {
      const at = tmpA.set(z.x, 0.3, z.z)
      const near = nearness(fx, at, 20)
      if (v.kind === 'slam') {
        // 天掌：地面被拍裂、一圈岩刺竄出來，塵土和碎石炸開
        vfx.decal('crack', z.x, z.z, z.r * 1.45, 10, RUIN.mid, RUIN.dark, { sides: 9, heat: 1.6 })
        vfx.spikeRing(ROCK, z.x, z.z, z.r * 0.82, 13, 3.6, 1.35, { wave: 0.1, hold: 1.5, lean: 0.6 })
        vfx.spikeRing(ROCK, z.x, z.z, z.r * 0.45, 7, 2.2, 1, { wave: 0.06, hold: 1.2, lean: 0.4 })
        vfx.blast(tmpB.set(z.x, 1, z.z), z.r * 0.5, RUIN, { ground: true, scorch: false, pillar: false, debris: false })
        vfx.wave(at, z.r * 0.3, z.r * 1.9, 0.6, RUIN, { height: 4.5 })
        vfx.dust(at, z.r * 0.55, 16)
        fx.ring(at, 1.5, z.r * 1.7, 0.5, 0xffb070, { width: 0.3, glow: 2.6 })
        fx.burst(at, 40, 0xffa050, { speed: 16, size: 0.4, life: 0.7, gravity: 14, drag: 1.4, up: 6 })
        fx.debris(at, 30, 12, { size: 1.5 })
        fx.light(at, 0xff9a50, 340, 0.4, 36)
        fx.shake(0.9, at)
        fx.quake(0.5, 0.7, at)
        post.ripple(at, z.r * 2.6, 0.5, 0.5 + near * 0.5)
        post.jolt(0.55 * near, 0.4 * near, at)
        if (near > 0.5) fx.freeze(0.07)
        this.audio.slam(at)
      } else if (v.kind === 'meteors') {
        vfx.blast(tmpB.set(z.x, 0.9, z.z), z.r * 0.62, RUIN, { ground: true, pillar: true, shake: 0.4 })
        fx.ring(at, 1, z.r * 1.3, 0.45, 0xff7a3a, { width: 0.3 })
        vfx.decal('crack', z.x, z.z, z.r, 7, RUIN.mid, RUIN.dark, { sides: 7, heat: 1.4 })
        fx.debris(at, 10, 9, { size: 1.2 })
        post.jolt(0.3 * near, 0.25 * near, at)
        this.audio.boom(at, 1.6, 'meteor')
      } else {
        // 星矢：巨像頭上射下來的一道光柱
        const from = boss ? tmpB.copy(boss.headPos).setY(boss.headPos.y + 3) : tmpB.set(z.x, 30, z.z)
        fx.bolt(from, at, 0xffd080, { width: 0.22, life: 0.24, jag: 0.5, glow: 3.4 })
        vfx.pillar(tmpC.set(z.x, 0, z.z), { r0: z.r * 0.5, r1: z.r * 0.9, h0: 40, h1: 40, life: 0.42, pal: RUIN, pow: 1.8, rag: 0.7, cut: 0.34, tile: [2, 1.4], scroll: [0, 5], ends: [0, 0.5], fadeIn: 0.03, fadePow: 1.8, alpha: 0.8, occlude: 0.6 })
        vfx.blast(tmpC.set(z.x, 0.7, z.z), z.r * 0.5, RUIN, { ground: true, smoke: false, pillar: false, shake: 0.14 })
        fx.ring(at, 0.6, z.r * 1.25, 0.35, 0xffc060, { width: 0.26, glow: 2.6 })
        this.audio.boom(at, 0.7, 'storm')
      }
    } else if (z.k === 'sector') {
      // 橫掃：一道弧形的斬擊貼著地面掃出去，沿路的地面炸起火、碎石和塵土
      const mid = (z.r0 + z.r1) / 2
      const n = 9
      for (let i = 0; i < n; i++) {
        const a = z.yaw + (i / (n - 1) - 0.5) * 2 * z.half
        const sin = Math.sin(a)
        const cos = Math.cos(a)
        for (const r of [z.r0 + (z.r1 - z.r0) * 0.35, z.r1 * 0.94]) {
          tmpA.set(z.x + sin * r, 0.4, z.z + cos * r)
          vfx.flames(tmpA, 2, 1.7, RUIN, 0.9, 5, 0.8)
          fx.burst(tmpA, 3, 0xffa060, { speed: 7, size: 0.4, life: 0.5, gravity: 10, up: 4 })
        }
        if (i % 2 === 0) {
          tmpA.set(z.x + sin * mid, 0.4, z.z + cos * mid)
          vfx.sprite(LOOK.smoke, tmpA.x, 1, tmpA.z, sin * 3, rand(1, 2.5), cos * 3, 1.6, 3.4, rand(0.9, 1.3), DUST.hot, DUST.dark)
          fx.debris(tmpA, 3, 9, { size: 1.1 })
        }
        if (i < n - 1) {
          // 斬擊留下的弧光
          const b = z.yaw + ((i + 1) / (n - 1) - 0.5) * 2 * z.half
          tmpA.set(z.x + sin * z.r1 * 0.9, 1.8, z.z + cos * z.r1 * 0.9)
          tmpB.set(z.x + Math.sin(b) * z.r1 * 0.9, 1.8, z.z + Math.cos(b) * z.r1 * 0.9)
          fx.bolt(tmpA, tmpB, 0xff7a30, { width: 0.36, life: 0.34, jag: 0.35, glow: 2.4 })
        }
      }
      for (const k of [-0.6, 0, 0.6]) {
        const a = z.yaw + k * z.half
        vfx.decal('crack', z.x + Math.sin(a) * mid, z.z + Math.cos(a) * mid, (z.r1 - z.r0) * 0.42, 7, RUIN.mid, RUIN.dark, { sides: 6, heat: 1.4 })
      }
      const at = tmpA.set(z.x + Math.sin(z.yaw) * mid, 1.5, z.z + Math.cos(z.yaw) * mid)
      const near = nearness(fx, at, 22)
      vfx.wave(at, 2, z.r1 * 0.6, 0.5, RUIN, { height: 4 })
      fx.light(at, 0xff9050, 280, 0.35, 40)
      fx.shake(0.55, at)
      post.ripple(at, z.r1 * 0.9, 0.5, 0.4 + near * 0.4)
      post.jolt(0.4 * near, 0.3 * near, at)
      this.audio.sweep(at)
    } else if (z.k === 'ring') {
      const at = tmpA.set(z.x, 0.3, z.z)
      vfx.dust(at, 4, 14)
      vfx.decal('crack', z.x, z.z, 9, 7, RUIN.mid, RUIN.dark, { sides: 8, heat: 1.3 })
      vfx.wave(at, 2, 15, 0.55, RUIN, { height: 5 })
      vfx.spikeRing(ROCK, z.x, z.z, 6.5, 11, 2.8, 1.1, { wave: 0.08, hold: 0.9, lean: 0.7 })
      fx.debris(at, 18, 11, { size: 1.3 })
      fx.light(tmpB.set(z.x, 2, z.z), 0xff8a50, 240, 0.4, 36)
      fx.shake(0.55, at)
      fx.quake(0.35, 0.9, at)
      post.ripple(at, 20, 0.5, 0.5)
      this.audio.slam(at, 12)
    } else if (z.k === 'nova') {
      // 蝕：整個場地被一圈暗紅色的衝擊波吞掉，只有結界擋得住
      const core = new Vector3().copy(boss ? boss.core : tmpA.set(0, CORE_Y, 0))
      const ground = new Vector3(0, 0.5, 0)
      vfx.wave(ground, 4, 64, 1.25, VOID, { height: 12, alpha: 0.8 })
      vfx.later(0.14, () => vfx.wave(ground, 4, 56, 1.15, RUIN, { height: 7, alpha: 0.55 }))
      vfx.blast(core, 9, VOID, { ground: false, smoke: false, pillar: false })
      vfx.pillar(tmpB.set(0, 0, 0), { r0: 6, r1: 12, h0: 40, h1: 84, life: 1.7, pal: VOID, pow: 1.1, rag: 0.9, cut: 0.4, tile: [3, 1.5], scroll: [1.2, 2.4], top: 1.6, ends: [0, 0.6], alpha: 0.55 })
      vfx.decal('crack', 0, 0, 34, 12, VOID.mid, VOID.dark, { sides: 13, heat: 1.3 })
      fx.debris(ground, 50, 18, { size: 1.5 })
      vfx.sparks(core, 50, 30, VOID, 0.34, 0.2)
      fx.ring(tmpB.set(0, 0.4, 0), 4, 70, 1.1, 0xff7a5a, { width: 0.2, glow: 4 })
      fx.ring(tmpB.set(0, 0.5, 0), 2, 60, 1.5, this.danger.getHex(), { width: 0.4, glow: 3 })
      fx.flash(tmpB.copy(core), 46, 0xff3058, 0.4, 3, 0.4)
      for (const s of z.safe) {
        // 結界擋下來了：罩子亮一下、邊緣濺出火花
        tmpB.set(s[0], 0.2, s[1])
        vfx.shock(tmpB, { r0: s[2] * 0.98, r1: s[2] * 1.14, life: 0.7, pal: WARD, rim: 1.7, dome: true, tile: 6 })
        vfx.sparks(tmpB.setY(2), 20, 12, WARD, 0.2, 0.6)
      }
      post.ripple(core, 90, 1.2, 1)
      post.jolt(0.9, 0.7, core)
      post.impact(0xff3058)
      post.white(0.4)
      fx.shake(1)
      fx.freeze(0.14)
      fx.quake(0.9, 2.2)
      this.audio.nova()
      this.onNova?.()
    }
  }

  dispose() {
    this.clear()
    this.kit.dispose()
  }
}

/** 火龍走的路：每公尺一個點，從地底下 `DIVE` 公尺的地方開始；一秒游幾公尺 */
type Track = Vector3[]
const DIVE = 36
const DRAGON_SPEED = 22
/** 走了 `s` 公尺的地方（小於 0 是還在地底下） */
function along(track: Track, s: number, out: Vector3) {
  const x = clamp(s + DIVE, 0, track.length - 1.001)
  const i = Math.floor(x)
  out.lerpVectors(track[i], track[i + 1], x - i)
}
/** 繞著 (x, z) 往上盤的一條路：走了 s 公尺時離中心 `radius(s)`、高度 `height(s)`；`turn` 是往哪邊轉 */
function winding(x: number, z: number, start: number, turn: number, length: number, radius: (s: number) => number, height: (s: number) => number): Track {
  const track: Track = []
  let a = start
  for (let i = 0; i <= length + DIVE; i++) {
    const s = i - DIVE
    const r = radius(s)
    a += turn / r
    // 剛鑽出地面的那一段斜斜往上
    track.push(new Vector3(x + Math.cos(a) * r, s < 0 ? s * 0.62 : height(s), z + Math.sin(a) * r))
  }
  return track
}

type FieldVis = {
  field: Field
  kind: FieldKind
  shape: Shape
  meshes: Mesh[]
  faller: Group | null
  ribbon: Trail | null
  twister: Twister | null
  lance: Lance | null
  /** 還在名單上沒有（不在了就淡掉） */
  alive: boolean
  /** 收尾的那一下演過了沒有 */
  ended: boolean
  fade: number
  tick: number
  tick2: number
  tick3: number
  tick4: number
  /** 照伺服器的時間排好的演出做到第幾下了（焚天的法陣、之後每半秒的那一燒；萬雷的第幾道雷） */
  step: number
  /** 演到哪一段：焚天 0 疊法陣、1 火柱正在砸下來、2 燒；萬雷 1 是最後那一道之前的蓄力開始了 */
  stage: number
  /** 焚天從天上灌下來的那一道火、萬雷最後留下來的光柱 */
  beam: Beam | null
  /** 炎龍捲、焚天的火龍：走的路、一秒走幾公尺、走了幾秒 */
  dragons: { dragon: Dragon; track: Track; age: number }[]
  /** 霜壁結界的罩子、癒光陣的蓮花、萬雷的金剛杵 */
  shell: HexShell | null
  lotus: Lotus | null
  vajra: Mesh | null
  /** 永冬的冰劍（先排好每一把從哪裡來、什麼時候插進去，要出現的時候才做出來） */
  blades: Blade[]
}

/** 永冬的一把冰劍 */
type Blade = {
  /** 伺服器在哪一刻算這一把的傷害（毫秒） */
  at: number
  /** 飛的方向、插進去之後劍尖在哪 */
  dir: Vector3
  to: Vector3
  quat: Quaternion
  size: number
  big: boolean
  /** 做出來之後才有：整把劍（原點在劍尖，插進去之後繞著劍尖顫） */
  node: Group | null
  u: LanceUniforms | null
  struck: boolean
  /** 插進去之後過了幾秒 */
  after: number
}

/** 聖裁的那一根光槍：槍尖要到哪、朝哪個方向飛，演到哪了 */
type Lance = {
  to: Vector3
  dir: Vector3
  mesh: Mesh
  u: LanceUniforms
  /** 包在槍桿外面那一層往前衝的光 */
  beam: Beam
  /** 槍尖現在離核心幾公尺（穿過去之後是負的） */
  d: number
  /** 穿過幾道小法陣了、出手的那一下演過了沒有 */
  rings: number
  loosed: boolean
  /** 伺服器把它收掉時已經快到了（不是被取消的）、貫穿的那一下演過了沒有、之後過了幾秒 */
  due: boolean
  struck: boolean
  after: number
  /** 插著的時候傷口盪出第幾圈光了、最後燒完的那一下演過了沒有 */
  pulses: number
  spent: boolean
}

const FIELD_COLOR: Record<FieldKind, number> = {
  meteor: 0xff8a30,
  fire: 0xff6a20,
  tornado: 0xff5a14,
  inferno: 0xff4a10,
  dome: 0x40c4ff,
  blizzard: 0x58c8ff,
  tempest: 0x9460ff,
  heal: 0x4dff80,
  verdict: 0xffb428,
  dew: 0x9ff0ff,
}

/** 玩家放在場上的東西（天隕、火海、炎龍捲、焚天、結界、暴風雪、雷暴、癒光陣、聖裁的光槍）和星露 */
export class Fields {
  /** 某個座位的人站在哪（聖裁的法陣門開在他右手邊的天上）；不知道就回傳 null */
  origin: ((seat: number, out: Vector3) => Vector3 | null) | null = null
  private readonly scene: Scene
  private readonly tele: Tele
  private readonly fx: Fx
  private readonly vfx: Vfx
  private readonly post: Post
  private readonly audio: RaidAudio
  private readonly kit: Kit
  private readonly live = new Map<number, FieldVis>()
  /** 風雪停到這一刻（伺服器的時間）、已經吹散的（名單上還有也不再做出來）：見 `part` */
  private calm = -Infinity
  private readonly parted = new Set<number>()

  constructor(scene: Scene, tele: Tele, fx: Fx, vfx: Vfx, post: Post, audio: RaidAudio) {
    this.scene = scene
    this.tele = tele
    this.fx = fx
    this.vfx = vfx
    this.post = post
    this.audio = audio
    this.kit = new Kit(fx)
  }

  /**
   * 參商換階段，`until` 之前都打不動：圍著祂們的冰晶碎掉，火龍捲、焚天、永冬也吹散，才看得到兩尊在換位子。
   * 只收畫面，伺服器照算：打得動之後永冬剩下的風雪和冰劍照樣演
   */
  part(until: number) {
    this.vfx.thaw(17, 0.45)
    this.calm = until
    for (const v of this.live.values()) {
      if (v.kind === 'tornado' || v.kind === 'inferno') {
        // 場上的東西沒變的話伺服器不會再送名單來（`sync`）：這裡就先收掉
        this.parted.add(v.field.id)
        v.alive = false
      } else if (v.kind === 'blizzard') {
        this.shatter(v)
        v.blades = v.blades.filter((b) => b.at >= until)
      }
    }
  }

  sync(fields: Field[], clock: number) {
    for (const v of this.live.values()) v.alive = false
    for (const field of fields) {
      let v = this.live.get(field.id)
      if (v && v.kind !== field.k) {
        // 隕石砸下來了：換成火海
        if (field.k === 'fire' && clock < field.t0 + 600) this.impact(field)
        this.remove(v)
        v = undefined
      }
      if (!v) {
        if (this.parted.has(field.id)) continue
        v = this.make(field, clock)
        this.live.set(field.id, v)
      }
      v.field = field
      v.alive = !this.parted.has(field.id)
    }
  }

  private make(field: Field, clock: number): FieldVis {
    const vfx = this.vfx
    const color = FIELD_COLOR[field.k]
    const falling = field.k === 'meteor' || field.k === 'verdict'
    const shape = this.tele.shape(falling ? 0 : field.k === 'dew' ? 6 : 5, color)
    shape.mesh.position.set(field.x, 0, field.z)
    shape.mesh.scale.setScalar(field.k === 'dew' ? 1.6 : field.r)
    if (falling) shape.u.uA.value.set(0.2 / field.r, field.r * 2.4, 0, 0)
    else shape.u.uA.value.x = Math.round(field.r * 2.2)
    const v: FieldVis = { field, kind: field.k, shape, meshes: [], faller: null, ribbon: null, twister: null, lance: null, alive: true, ended: false, fade: 0, tick: 0, tick2: 0, tick3: 0, tick4: 0, step: 0, stage: 0, beam: null, dragons: [], shell: null, lotus: null, vajra: null, blades: [] }
    const add = (mesh: Mesh) => {
      this.scene.add(mesh)
      v.meshes.push(mesh)
      return mesh
    }
    // 還剩幾秒；太晚才看到的（重新整理、剛連上）就不補一開始的演出了
    const left = (field.t1 - clock) / 1000
    const fresh = clock < field.t0 + 700 && left > 1
    const { x, z, r } = field
    if (field.k === 'meteor') {
      v.faller = this.kit.meteor(FIRE, 3.6, HERO_METEOR)
      this.scene.add(v.faller)
    } else if (field.k === 'verdict') {
      this.raiseLance(v, left)
    } else if (field.k === 'tornado') {
      // 炎龍捲：整根火漏斗在 vfx.ts，這裡只管它什麼時候開始、什麼時候收
      if (left > 0.4) v.twister = vfx.twister(x, z, r, TORNADO_HEIGHT, left, FIRE)
      // 一條火龍從地底下鑽出來，繞著它往上盤；收掉的時候剛好盤到頂
      if (left > 1.5) {
        const climb = (TORNADO_HEIGHT * 0.86) / ((left - 0.4) * DRAGON_SPEED)
        this.release(v, 0.92, 0.35, winding(x, z, Math.random() * 6.283, 1, (left + 1.5) * DRAGON_SPEED, (q) => r * 0.42 * (1 + 3.76 * (Math.max(0, q * climb) / TORNADO_HEIGHT) ** 0.9) + 2, (q) => 1.4 + q * climb))
      }
    } else if (field.k === 'inferno') {
      // 焚天：之後砸下來的那一道火先做好（藏著）
      v.beam = new Beam(0xff4a00, 2.4, true, true)
      this.scene.add(v.beam.group)
      const wait = (field.t0 + INFERNO_DELAY - clock) / 1000
      if (wait < 0) {
        // 太晚才看到（重新整理、剛連上）：法陣和火柱不補了，直接從燒著的樣子開始
        v.stage = 2
        v.step = Math.floor(-wait / (INFERNO_EVERY / 1000))
        this.ignite(v, clock)
      } else if (fresh) {
        // 地上一個大法陣把巨像圈起來，一條細細的光從天上指著牠
        vfx.decal('sigil', x, z, r * 1.04, wait + 0.3, FIRE.hot, FIRE.mid, { sides: 8, spin: 0.7, reveal: 0.6, alpha: 0.9 })
        vfx.decal('glow', x, z, r * 1.3, wait, FIRE.mid, FIRE.mid, { alpha: 0.35 })
        vfx.pillar(tmpA.set(x, 0, z), { r0: 0.2, r1: 0.4, h0: INFERNO_SKY, h1: INFERNO_SKY, life: wait, pal: FIRE, pow: 2.6, rag: 0.3, ends: [0, 0.3], alpha: 0.5, fadeIn: 0.5, fadePow: 0.6 })
      }
    } else if (field.k === 'dome') {
      const shell = (v.shell = new HexShell(FROST, { detail: 4, dome: true, flake: 1, near: [2, 13] }))
      shell.mesh.position.set(x, 0, z)
      shell.mesh.scale.setScalar(r)
      this.scene.add(shell.mesh)
      if (fresh) {
        // 霜壁結界：六根冰柱和一圈冰牆從地裡竄出來圍住，一道寒氣的牆往外推；結界收掉時整圈碎掉
        vfx.spikeRing(ICE, x, z, r * 1.02, 6, 5.2, 1.2, { wave: 0.3, hold: left - 0.4, lean: 0.14, jitter: 0 })
        vfx.spikeRing(ICE, x, z, r * 1.02, 18, 3, 0.8, { wave: 0.4, hold: left - 0.45, lean: 0.26 })
        vfx.spikeRing(ICE, x, z, r * 1.14, 16, 2, 0.55, { wave: 0.5, delay: 0.15, hold: left - 0.7, lean: 0.6 })
        vfx.wave(tmpA.set(x, 0.2, z), r * 0.6, r * 2.6, 0.7, FROST, { height: 4.5 })
        vfx.decal('frost', x, z, r * 1.6, left + 1, FROST.hot, FROST.mid)
        vfx.decal('sigil', x, z, r * 0.94, left, FROST.hot, FROST.mid, { sides: 6, spin: 0.35, reveal: 0.5, alpha: 0.7 })
        this.fx.debris(tmpA, 10, 9, { color: 0xcfeeff, size: 0.55 })
      }
    } else if (field.k === 'dew') {
      const orb = add(new Mesh(this.kit.orb, jewel(new Color(color).multiplyScalar(2.3), 0.42, 1.5, 5.5)))
      orb.position.set(x, 1.1, z)
      orb.scale.setScalar(0.34)
    } else if (field.k === 'heal') {
      const lotus = (v.lotus = new Lotus(HEAL, r * 0.5))
      lotus.mesh.position.set(x, 0.04, z)
      this.scene.add(lotus.mesh)
      if (fresh) {
        // 癒光陣：兩圈反方向轉的法陣
        vfx.decal('sigil', x, z, r, left, HEAL.mid, HEAL.mid, { sides: 8, spin: 0.5, reveal: 0.5, alpha: 0.95, shade: 0.5 })
        vfx.decal('sigil', x, z, r * 0.56, left, LIGHT.mid, LIGHT.mid, { sides: 4, spin: -0.9, reveal: 0.7, alpha: 0.6, shade: 0 })
      }
    } else if (field.k === 'blizzard' && fresh) {
      // 永冬：一圈巨大的冰晶把巨像圍起來，地上結一大片霜、一個雪花形的法陣
      vfx.decal('frost', x, z, r * 1.3, left + 1.5, FROST.hot, FROST.mid)
      vfx.decal('sigil', x, z, r * 1.06, left, FROST.hot, FROST.mid, { sides: 6, spin: 0.25, reveal: 0.7 })
      vfx.spikeRing(ICE, x, z, 10.6, 10, 12, 2.3, { wave: 0.5, hold: left - 0.6, lean: 0.42 })
      vfx.spikeRing(ICE, x, z, 12.4, 14, 6, 1.4, { wave: 0.55, delay: 0.1, hold: left - 0.7, lean: 0.6 })
      vfx.spikeRing(ICE, x, z, r, 20, 3.4, 0.9, { wave: 0.6, delay: 0.2, hold: left - 0.9, lean: 0.36 })
      vfx.wave(tmpA.set(x, 0.2, z), 6, r * 1.9, 0.9, FROST, { height: 6 })
    } else if (field.k === 'tempest' && fresh) {
      // 萬雷：天上兩圈巨大的法陣，地上也烙一個
      vfx.sigil(tmpA.set(x, 43, z), DOWN, 27, left + 0.5, STORM, { sides: 6, spin: 0.8, reveal: 0.5 })
      vfx.sigil(tmpA.set(x, 39, z), DOWN, 16, left + 0.4, STORM, { sides: 3, spin: -1.4, reveal: 0.6 })
      vfx.decal('sigil', x, z, r * 1.05, left + 0.3, STORM.hot, STORM.mid, { sides: 6, spin: -0.6, reveal: 0.6, alpha: 0.8 })
    }
    if (field.k === 'blizzard') this.planSwords(v)
    if (field.k === 'tempest') {
      // 萬雷最後那一道留下來的光柱（劈下去之前藏著）
      v.beam = new Beam(0xa070ff, 2.6, true, true)
      this.scene.add(v.beam.group)
      // 和那一道一起劈下來的金剛杵
      const vajra = (v.vajra = add(this.kit.vajra()))
      vajra.rotation.order = 'YXZ'
      vajra.rotation.x = Math.PI / 2
      vajra.scale.set(VAJRA_SIZE * 1.7, VAJRA_SIZE * 1.7, VAJRA_SIZE)
      vajra.visible = false
    }
    return v
  }

  /**
   * 用到時才做出來、用完連材質一起丟掉的東西各一份樣本（光槍、冰劍、金剛杵、火龍、蓮花、結界、光幕、星露和星屑的水晶、星屑的血條、隕石、光束）。
   * `RaidGame.warm` 開場把它們藏在場景裡先編好著色器，而且一直留著：最後一個用某個著色器的材質丟掉時 three.js 會連著色器一起刪，
   * 下一次用到又要當場重編，那一格會停一兩百毫秒
   */
  samples(): Object3D[] {
    const kit = this.kit
    return [
      kit.lance(),
      kit.sword(),
      kit.vajra(),
      new Dragon(FIRE, 1).mesh,
      new Lotus(HEAL, 1).mesh,
      new HexShell(FROST, { detail: 4, dome: true }).mesh,
      kit.domeMesh(0xffffff),
      kit.curtain(0xffffff),
      new Mesh(kit.orb, jewel(new Color(0xffffff), 0.4, 1.5, 5.5)),
      new Mesh(kit.bar, healthBar(0xffffff)),
      kit.meteor(FIRE, 1, FORWARD),
      new Beam(0xffffff).group,
    ]
  }

  /** 這個座位放的永冬正演到最後的冰劍（鏡頭再往後拉一次，看得到整把巨劍插下來） */
  climax(seat: number, clock: number): boolean {
    for (const v of this.live.values()) {
      const f = v.field
      if (v.kind === 'blizzard' && f.seat === seat && clock > f.t1 - SWORDS_TIME - 600 && clock < f.t1 + SWORD_REST + 200) return true
    }
    return false
  }

  /** 放一條火龍出來走 `track` 這條路，`wait` 秒後才鑽出地面；`thick` 是身體的半徑 */
  private release(v: FieldVis, thick: number, wait: number, track: Track, pal: Palette = FIRE) {
    const dragon = new Dragon(pal, thick)
    this.scene.add(dragon.mesh)
    v.dragons.push({ dragon, track, age: -wait })
  }

  /** 火龍往前游：身體沿著頭走過的路跟上來，頭兩側甩出火星 */
  private dragons(v: FieldVis, dt: number, time: number) {
    const vfx = this.vfx
    for (const d of v.dragons) {
      d.age += dt
      const s = d.age * DRAGON_SPEED
      const mesh = d.dragon.mesh
      mesh.visible = s > -2 && v.fade > 0.02
      if (!mesh.visible) continue
      d.dragon.pose(time, (back, out) => along(d.track, s - back, out))
      d.dragon.u.uFade.value = v.alive ? 1 : v.fade
      const head = d.dragon.path[0]
      this.fx.spill.point(head.x, head.y, head.z, 1.6, tmpTint.setHex(0xff6a20), 26 * v.fade)
      if (Math.random() < 0.5 * this.fx.density) vfx.sprite(LOOK.streak, head.x, head.y, head.z, rand(-6, 6), rand(-1, 7), rand(-6, 6), 0.26, 0.08, rand(0.3, 0.6), FIRE.spark, FIRE.mid)
      // 剛鑽出地面：碎石和火往外噴
      if (s > 0 && s < 14 && Math.random() < 0.5) {
        along(d.track, 0, tmpA)
        vfx.sprite(LOOK.boom, tmpA.x + rand(-1, 1), 0.8, tmpA.z + rand(-1, 1), rand(-2, 2), rand(1, 4), rand(-2, 2), 1.6, 3, rand(0.4, 0.6), FIRE.hot, FIRE.mid)
      }
    }
  }

  /** 天隕砸下來的那一下：一朵蕈狀雲（vfx.ts 的 `nuke`），整個場地跟著震 */
  private impact(field: Field) {
    const fx = this.fx
    const post = this.post
    const { x, z, r } = field
    const at = tmpA.set(x, 1.2, z)
    const near = nearness(fx, at, 28)
    this.vfx.nuke(at, r * 1.15, FIRE)
    this.vfx.pillar(tmpC.set(x, 0, z), { r0: 0.8, r1: 1.7, h0: 18, h1: 50, life: 0.5, pal: FIRE, pow: 2.2, rag: 0.5, scroll: [0, 5], ends: [0, 0.45], alpha: 0.7 })
    fx.shake(1, at)
    post.jolt(0.75 * near, 0.55 * near, at)
    if (!(near > 0.4 && post.impact(0xffb060))) post.glare(0xff8a30, 0.34 * near)
    if (near > 0.3) fx.freeze(0.1)
    fx.quake(0.7, 1.3, at)
    this.audio.boom(at, 2.6, 'fire')
  }

  /**
   * 聖裁的光槍：施法的人右上方的天上開一道法陣門，槍尖對著巨像的核心從門裡滑出來。
   * 門、瞄準的那條光、一路上的兩道小法陣、地上的陣都在開始的那一下排好，之後的動作在 `update`
   */
  private raiseLance(v: FieldVis, left: number) {
    const f = v.field
    const vfx = this.vfx
    const who = this.origin?.(f.seat, tmpA) ?? null
    let ox = who ? who.x - f.x : 0
    let oz = who ? who.z - f.z : 0
    const far = Math.hypot(ox, oz)
    if (far < 1) {
      // 不知道是誰放的（或他就站在正中間）：照編號挑一個方向
      ox = Math.cos(f.id * 2.4)
      oz = Math.sin(f.id * 2.4)
    } else {
      ox /= far
      oz /= far
    }
    const c = Math.cos(LANCE_TURN) * Math.cos(LANCE_TILT)
    const s = Math.sin(LANCE_TURN) * Math.cos(LANCE_TILT)
    const to = new Vector3(f.x, CORE_Y, f.z)
    // 從核心指回法陣門的方向，反過來就是槍飛的方向
    const back = new Vector3(ox * c + oz * s, Math.sin(LANCE_TILT), oz * c - ox * s)
    const dir = back.clone().negate()
    const mesh = this.kit.lance()
    const node = new Group()
    node.add(mesh)
    node.quaternion.setFromUnitVectors(FORWARD, dir)
    node.visible = false
    this.scene.add(node)
    const beam = new Beam(0xffa820, 2.1, false, true)
    this.scene.add(beam.group)
    v.faller = node
    v.meshes.push(mesh)
    v.lance = { to, dir, mesh, u: (mesh.material as ShaderMaterial).uniforms as LanceUniforms, beam, d: LANCE_GATE, rings: 0, loosed: false, due: false, struck: false, after: 0, pulses: 0, spent: false }
    if (left < 0.25) return
    // 法陣門：兩層反方向轉的大法陣，中間一團光；往巨像的方向兩道越來越小的法陣，一條細光從門指到核心
    const gate = tmpC.copy(to).addScaledVector(back, LANCE_GATE)
    const open = Math.min(0.22, left * 0.3)
    vfx.sigil(gate, back, 8.6, left + 0.35, LIGHT, { sides: 8, spin: 1.5, reveal: open })
    vfx.sigil(tmpB.copy(gate).addScaledVector(back, 0.7), back, 11.5, left + 0.3, LIGHT, { sides: 4, spin: -0.8, reveal: open + 0.1, alpha: 0.75 })
    LANCE_RINGS.forEach(([d, radius], i) => {
      vfx.sigil(tmpB.copy(to).addScaledVector(back, d), back, radius, left + 0.1, LIGHT, { sides: i ? 3 : 6, spin: i ? 3.2 : -2.2, reveal: open + 0.12 + i * 0.1 })
    })
    this.fx.flash(gate, 15, 0xffc860, 0.5, 2.6, 0.5)
    this.fx.ring(gate, 1.5, 12, 0.5, 0xffd070, { normal: dir, width: 0.3, glow: 3 })
    vfx.sparks(gate, 22, 14, LIGHT, 0.26, 0.2)
    vfx.pillar(to, { r0: 0.2, r1: 0.34, h0: LANCE_GATE, h1: LANCE_GATE, life: left, pal: LIGHT, pow: 2.6, rag: 0.3, ends: [0, 0.2], alpha: 0.6, fadeIn: 0.4, fadePow: 0.6, dir: back })
    vfx.decal('sigil', f.x, f.z, f.r * 1.1, left + 0.5, LIGHT.hot, LIGHT.mid, { sides: 8, spin: 0.9, reveal: Math.min(0.4, left * 0.5), alpha: 0.85 })
  }

  /** 蓄滿、出手的那一下：門炸開一圈，整個畫面往前衝 */
  private loose(l: Lance) {
    l.loosed = true
    const fx = this.fx
    const gate = tmpB.copy(l.to).addScaledVector(l.dir, -LANCE_GATE)
    const near = nearness(fx, l.to, 34)
    fx.ring(gate, 3, 21, 0.45, 0xffe9a8, { normal: l.dir, width: 0.42, glow: 3.2 })
    fx.ring(gate, 2, 13, 0.34, 0xffc848, { normal: l.dir, width: 0.3, glow: 3 })
    fx.flash(gate, 20, 0xffd890, 0.22, 3, 0.4)
    this.vfx.sparks(gate, 30, 26, LIGHT, 0.28, 0.2)
    this.post.jolt(0.42 * near, 0.3 * near, l.to)
    fx.shake(0.45, l.to)
    this.audio.launch(gate)
  }

  /**
   * 聖裁貫穿巨像的那一下：槍從這一邊插進去、從另一邊穿出來，一道光順著槍的方向從背後噴出去、炸在後面的地上；
   * 核心炸開一朵聖光，和槍垂直劃開一道橫的光（合起來是一個斜的十字），兩圈牆往外推，最後周圍一圈光柱一根接一根落下來
   */
  private pierce(v: FieldVis, l: Lance, boss: Body | null) {
    l.struck = true
    const fx = this.fx
    const vfx = this.vfx
    const post = this.post
    const f = v.field
    const dir = l.dir
    const core = new Vector3().copy(l.to)
    const ground = new Vector3(f.x, 0.4, f.z)
    // 穿出去之後打在地上的那一點
    const exit = new Vector3().copy(core).addScaledVector(dir, core.y / Math.max(0.3, -dir.y))
    exit.y = 0.3
    const near = nearness(fx, core, 34)
    // 核心那一下不要太大團：巨像和插在上面的槍要看得到
    vfx.holy(tmpA.set(f.x, 0, f.z), 2, { height: 70, life: 0.6, shake: 0.8 })
    vfx.blast(core, 4.8, LIGHT, { ground: false, smoke: false, pillar: false })
    vfx.pop(core, 13, LIGHT, 0.3)
    // 從背後噴出去的那一道：一路噴到地上，碎光跟著往那邊灑；慢一拍在地上炸開，竄起一根火柱
    vfx.pillar(core, { r0: 1.1, r1: 2.6, h0: 12, h1: 26, life: 0.5, pal: WHITE_GOLD, pow: 1.9, rag: 0.5, cut: 0.4, tile: [3, 2], scroll: [0.3, 7], ends: [0, 0.6], fadeIn: 0.02, fadePow: 1.5, alpha: 0.95, dir: dir.clone() })
    const spray = Math.round(46 * fx.density)
    for (let i = 0; i < spray; i++) {
      const speed = rand(24, 62)
      vfx.sprite(LOOK.streak, core.x + dir.x * 3, core.y + dir.y * 3, core.z + dir.z * 3, dir.x * speed + rand(-9, 9), dir.y * speed + rand(-9, 9), dir.z * speed + rand(-9, 9), rand(0.3, 0.5), 0.1, rand(0.3, 0.6), LIGHT.spark, LIGHT.mid, Math.random() * 0.08)
    }
    vfx.later(0.07, () => {
      vfx.blast(exit, 4.4, LIGHT, { ground: true, smoke: false, pillar: true, scorch: false, shake: 0.4 })
      vfx.decal('crack', exit.x, exit.z, 10, 12, LIGHT.mid, LIGHT.dark, { sides: 7, heat: 1.6 })
      fx.debris(exit, 30, 17, { size: 1.4 })
    })
    // 十字的那一橫：和槍垂直、對著鏡頭橫過去
    const side = tmpB.subVectors(core, fx.eye).cross(dir)
    if (side.lengthSq() < 1e-4) side.set(dir.z, 0, -dir.x)
    side.normalize()
    for (const k of [1, -1]) {
      vfx.pillar(core, { r0: 0.8, r1: 1.7, h0: 11, h1: 19, life: 0.5, pal: LIGHT, pow: 2.2, rag: 0.2, ends: [0, 0.6], fadeIn: 0.03, fadePow: 1.6, alpha: 0.8, dir: new Vector3().copy(side).multiplyScalar(k) })
    }
    // 往外推的衝擊波：兩圈貼地推出去的光牆（不能太高：推過鏡頭的時候不能把巨像整個擋住）、一顆往外脹的光殼，
    // 和槍垂直的一圈光環、地上一圈光一路擴到場地邊緣
    vfx.wave(ground, 3, 50, 1.15, LIGHT, { height: 3.6, alpha: 0.55 })
    vfx.later(0.14, () => vfx.wave(ground, 2, 36, 0.95, LIGHT, { height: 2.4, alpha: 0.35 }))
    // 和槍垂直的那一圈只擴到巨像周圍：擴太大會從鏡頭旁邊掃過去，一道很亮的弧糊在畫面上
    fx.ring(core, 3, 22, 0.7, 0xffe9a8, { normal: dir, width: 0.5, glow: 3.2 })
    fx.ring(ground, 3, 66, 1.3, 0xffd070, { width: 0.5, glow: 3 })
    this.audio.shockwave(core)
    post.afterglow(0xffd890, 0.1 * near, 1.4)
    vfx.decal('crack', f.x, f.z, 15, 12, LIGHT.mid, LIGHT.dark, { sides: 9, heat: 1.6 })
    vfx.decal('sigil', f.x, f.z, 15, 2.2, LIGHT.hot, LIGHT.mid, { sides: 4, spin: 2, reveal: 0.1, alpha: 0.9 })
    vfx.sparks(core, 44, 28, LIGHT, 0.3, 0.4)
    fx.burst(core, 70, LIGHT.glow, { speed: 22, size: 0.3, life: 1, gravity: 6, up: 5 })
    fx.ring(ground, 2, 52, 1, 0xffc848, { width: 0.3, glow: 3 })
    // 插進去的那一面、穿出來的那一面各一圈
    fx.ring(tmpA.copy(core).addScaledVector(dir, -4), 1, 19, 0.5, 0xffe9a8, { normal: dir, width: 0.4, glow: 3.2 })
    fx.ring(tmpA.copy(core).addScaledVector(dir, 5), 1, 11, 0.4, 0xffc848, { normal: dir, width: 0.34, glow: 3 })
    const feathers = Math.round(26 * fx.density)
    for (let i = 0; i < feathers; i++) {
      vfx.sprite(LOOK.petal, core.x + rand(-3, 3), core.y + rand(-3, 4), core.z + rand(-3, 3), rand(-9, 9), rand(2, 12), rand(-9, 9), rand(0.34, 0.6), 0.2, rand(1, 1.9), LIGHT.hot, LIGHT.mid, Math.random() * 0.2)
    }
    post.ripple(core, 72, 1.1, 1)
    post.jolt(0.9 * near, 0.7 * near, core)
    if (!(near > 0.4 && post.impact(0xffe9a8))) post.glare(0xffe9a8, 0.34 * near)
    if (near > 0.3) fx.freeze(0.09)
    fx.shake(1, core)
    fx.quake(0.7, 1.3, core)
    boss?.flash(1)
    boss?.jolt(1, dir.x, dir.z)
    this.audio.boom(core, 2.6, 'light')
    const start = Math.random() * 6.283
    for (let i = 0; i < 8; i++) {
      const a = start + (i / 8) * 6.283
      vfx.later(0.14 + i * 0.07, () => vfx.holy(new Vector3(f.x + Math.cos(a) * 17, 0, f.z + Math.sin(a) * 17), 1.8, { height: 60, life: 0.8, sigil: false }))
    }
  }

  private remove(v: FieldVis) {
    v.shape.dispose()
    for (const m of v.meshes) {
      const material = m.material as ShaderMaterial | MeshBasicMaterial
      material.dispose()
      m.removeFromParent()
    }
    v.faller?.removeFromParent()
    v.lance?.beam.dispose()
    v.beam?.dispose()
    for (const d of v.dragons) d.dragon.dispose()
    v.shell?.dispose()
    v.lotus?.dispose()
    for (const b of v.blades) b.node?.removeFromParent()
    v.ribbon?.end()
    v.twister?.end()
    this.live.delete(v.field.id)
  }

  clear() {
    for (const v of [...this.live.values()]) this.remove(v)
    this.parted.clear()
    this.calm = -Infinity
  }

  /** 時間到了、收掉的那一下 */
  private finale(v: FieldVis, boss: Body | null) {
    const fx = this.fx
    const vfx = this.vfx
    const f = v.field
    if (v.kind === 'tornado') {
      // 炎龍捲散掉：最後一圈火往外炸
      v.twister?.end()
      v.twister = null
      const at = tmpA.set(f.x, 1.5, f.z)
      vfx.blast(at, f.r * 0.7, FIRE, { ground: true, pillar: false, scorch: false, shake: 0.3 })
      vfx.flames(at, 20, 2.2, FIRE, f.r * 0.5, 9, 1)
      vfx.smoke(tmpB.set(f.x, 8, f.z), 8, 3, SMOKE, f.r * 0.6, 3)
      this.audio.boom(at, 1.4, 'fire')
    } else if (v.kind === 'inferno') {
      // 焚天燒完：火牆往外倒、熄掉，剩一團往上冒的黑煙
      this.quench(v)
      const at = tmpA.set(f.x, 0.2, f.z)
      vfx.wave(at, f.r * 0.9, f.r * 2.3, 0.8, FIRE, { height: 5, alpha: 0.5 })
      vfx.flames(at, 22, 2.4, FIRE, f.r * 0.8, 9, 1)
      vfx.smoke(tmpB.set(f.x, 6, f.z), 12, 4, SMOKE, f.r * 0.7, 4)
      fx.ring(at, f.r, f.r * 2.6, 0.8, 0xff8a30, { width: 0.3, glow: 2.6 })
      this.audio.gust(at)
    } else if (v.kind === 'tempest') {
      // 萬雷：伺服器在收掉的這一刻算最後那一道
      this.lastBolt(v, boss)
    } else if (v.kind === 'blizzard') {
      // 永冬結束：插在巨像身上的冰劍、圍著牠的冰晶一起碎掉，一圈寒氣往外推
      const at = tmpA.copy(boss ? boss.core : tmpB.set(f.x, CORE_Y, f.z))
      const near = nearness(fx, at, 34)
      this.shatter(v)
      vfx.frost(at, 6.5, { ground: false, spikes: 26, hold: 0.5, shake: 0.6 })
      vfx.wave(tmpB.set(f.x, 0.2, f.z), 5, f.r * 2.2, 0.8, FROST, { height: 6 })
      fx.debris(tmpB, 24, 14, { color: 0xcfeeff, size: 1.2 })
      this.post.ripple(at, 44, 0.7, 0.8)
      this.post.jolt(0.4 * near, 0.3 * near, at)
      this.post.glare(0x9fe6ff, 0.22 * near)
      fx.quake(0.4, 0.7, at)
      boss?.flash(0.9)
      this.audio.boom(at, 2, 'ice')
    } else if (v.kind === 'dome') {
      vfx.wave(tmpA.set(f.x, 0.2, f.z), f.r * 0.8, f.r * 1.8, 0.5, FROST, { height: 2.5, alpha: 0.4 })
      vfx.glints(tmpA.setY(2), 10, f.r, FROST, 0.9)
    } else if (v.lance) {
      // 聖裁：伺服器已經算過那一下了；等槍尖真的到了才演（`update`）
      v.lance.due = true
    }
  }

  /** 聖裁的光槍插著的時候，傷口一下一下往外盪光（第 `n` 下，越來越弱） */
  private pulse(v: FieldVis, l: Lance, n: number, boss: Body | null) {
    const fx = this.fx
    const vfx = this.vfx
    const f = v.field
    const k = Math.max(0.35, 1 - n * 0.16)
    const ground = tmpB.set(f.x, 0.3, f.z)
    vfx.wave(ground, 2, 34 * k, 0.8, LIGHT, { height: 3 * k, alpha: 0.5 })
    fx.ring(ground, 1.5, 30 * k, 0.7, 0xffc848, { width: 0.34, glow: 3 })
    fx.ring(l.to, 1, 20 * k, 0.55, 0xffe9a8, { normal: l.dir, width: 0.45, glow: 3.2 })
    vfx.blast(l.to, 2.4 * k, LIGHT, { ground: false, smoke: false, pillar: false })
    vfx.pop(l.to, 8 * k, LIGHT, 0.3)
    vfx.sparks(l.to, Math.round(20 * k), 18, LIGHT, 0.28, 0.4)
    fx.flash(l.to, 12 * k, 0xffd890, 0.22, 2.4, 0.5)
    this.post.ripple(l.to, 30 * k, 0.5, 0.6 * k)
    fx.shake(0.25 * k, l.to)
    boss?.flash(0.5 * k)
    boss?.jolt(0.3 * k, l.dir.x, l.dir.z)
    this.audio.shockwave(l.to, 0.5 * k)
  }

  /** 聖裁的光槍燒完的那一下：巨像身上最後炸開一朵聖光，一道光柱、一圈光往外推 */
  private spend(v: FieldVis, l: Lance, boss: Body | null) {
    l.spent = true
    const fx = this.fx
    const vfx = this.vfx
    const f = v.field
    const at = tmpB.copy(l.to)
    const near = nearness(fx, at, 34)
    vfx.holy(tmpA.set(f.x, 0, f.z), 3, { height: 70, life: 0.9, sigil: false })
    vfx.blast(at, 3.4, LIGHT, { ground: false, smoke: false, pillar: false })
    vfx.wave(tmpA.set(f.x, 0.3, f.z), 2, 44, 0.9, LIGHT, { height: 3.6, alpha: 0.6 })
    fx.ring(at, 1, 26, 0.6, 0xffe9a8, { normal: l.dir, width: 0.5, glow: 3.2 })
    const feathers = Math.round(30 * fx.density)
    for (let i = 0; i < feathers; i++) {
      vfx.sprite(LOOK.petal, at.x + rand(-3, 3), at.y + rand(-3, 4), at.z + rand(-3, 3), rand(-10, 10), rand(2, 13), rand(-10, 10), rand(0.34, 0.6), 0.2, rand(1.1, 2), LIGHT.hot, LIGHT.mid, Math.random() * 0.15)
    }
    this.post.glare(0xffe9a8, 0.18 * near)
    this.post.ripple(at, 44, 0.7, 0.9)
    fx.shake(0.5, at)
    boss?.flash(0.8)
    this.audio.shockwave(at, 0.8)
    this.audio.boom(at, 1.6, 'light')
  }

  /**
   * 焚天（照伺服器的時間演）：巨像頭上的法陣一層一層疊上去（`stage` 0），疊完最上面一顆火球越脹越大；
   * 火柱從天上砸下來、一路穿過那幾層法陣（1），砸到地上的那一刻伺服器扣血（`slam`，之後是 2）：一圈火牆把巨像圍起來，
   * 三條火龍繞著牠轉，圈裡的火舌、火柱一直竄，牠身上一直燒，整個場地到處著火、畫面邊緣燒起來；伺服器每半秒燒一下，牠身上就炸一團火
   */
  private inferno(v: FieldVis, clock: number, time: number, boss: Body | null) {
    const fx = this.fx
    const vfx = this.vfx
    const post = this.post
    const f = v.field
    const s = (clock - f.t0) / 1000
    const slam = INFERNO_DELAY / 1000
    const centre = tmpC.set(f.x, CORE_Y, f.z)
    const near = nearness(fx, centre, 40)
    // 整個場地都燒起來：站得再遠也看得到（越近越強）
    const around = clamp(1.2 - Math.hypot(fx.listener.x - f.x, fx.listener.z - f.z) / 40, 0.45, 1)
    if (v.stage === 0) {
      const rings = INFERNO_RINGS.length
      while (v.step < rings && s >= INFERNO_FIRST + v.step * INFERNO_STEP) {
        const i = v.step++
        // 太晚才看到的那幾層不補演
        if (s - (INFERNO_FIRST + i * INFERNO_STEP) > 0.4) continue
        const [y, radius, sides] = INFERNO_RINGS[i]
        const below = i ? INFERNO_RINGS[i - 1][0] : HEAD_Y
        const left = slam - s + 0.1
        const c = tmpA.set(f.x, y, f.z)
        vfx.sigil(c, DOWN, radius, left, FIRE, { sides, spin: (i % 2 ? -1 : 1) * (0.8 + i * 0.22), reveal: 0.2 })
        fx.ring(c, radius * 0.3, radius * 1.25, 0.42, 0xffa040, { normal: DOWN, width: 0.32, glow: 3 })
        fx.flash(c, radius * 1.8, 0xff8a30, 0.3, 2.4, 0.5)
        vfx.sparks(c, 14 + i * 3, 9 + i * 2, FIRE, 0.24, 0.1)
        // 把這一層和下面那一層（第一層是巨像的頭）接起來的一段火
        vfx.pillar(tmpB.set(f.x, below, f.z), { r0: 0.5 + i * 0.18, r1: 0.8 + i * 0.25, h0: y - below, h1: y - below, life: left, pal: FIRE, pow: 1.5, rag: 0.9, cut: 0.42, tile: [2, 1], scroll: [0.7, 3.4], ends: [0.15, 0.15], alpha: 0.7, fadeIn: 0.15, fadePow: 0.8 })
        fx.shake(0.1 + i * 0.04, c)
        post.ripple(c, radius * 2.2, 0.4, 0.4)
        boss?.flash(0.2 + i * 0.05)
        this.audio.stack(i, c)
        if (i === rings - 1) this.audio.charge(c, Math.max(0.2, slam - s))
      }
      // 地上的法陣往上冒火星；火繞著疊起來的那一柱往上捲；已經亮起來的每一層，圓周上都在燒
      const top = v.step > 0 ? INFERNO_RINGS[v.step - 1][0] : HEAD_Y
      const every = 0.02 / Math.max(0.45, fx.density)
      while (v.tick > every) {
        v.tick -= every
        for (let i = 0; i < v.step; i++) {
          const [ry, rr] = INFERNO_RINGS[i]
          const c = Math.random() * 6.283
          const spin = (i % 2 ? -1 : 1) * rr * 1.2
          vfx.sprite(LOOK.flame, f.x + Math.cos(c) * rr, ry, f.z + Math.sin(c) * rr, -Math.sin(c) * spin, rand(1, 3), Math.cos(c) * spin, rand(0.9, 1.4) + rr * 0.06, 0.4, rand(0.25, 0.4), FIRE.hot, FIRE.mid)
        }
        const a = Math.random() * 6.283
        const r = rand(3, f.r)
        vfx.sprite(LOOK.ember, f.x + Math.cos(a) * r, 0.3, f.z + Math.sin(a) * r, rand(-0.5, 0.5), rand(6, 14), rand(-0.5, 0.5), 0.26, 0.1, rand(0.9, 1.6), FIRE.spark, FIRE.mid)
        const b = time * 5 + Math.random() * 6.283
        const h = rand(HEAD_Y, top)
        const w = 2.5 + (h - HEAD_Y) * 0.25
        vfx.sprite(LOOK.flame, f.x + Math.cos(b) * w, h, f.z + Math.sin(b) * w, -Math.sin(b) * 6, rand(4, 8), Math.cos(b) * 6, rand(1, 1.6), 0.5, rand(0.3, 0.5), FIRE.hot, FIRE.mid)
      }
      // 疊完了：最上面那顆火球越脹越大，四周的火被吸進去
      const full = INFERNO_FIRST + (INFERNO_RINGS.length - 1) * INFERNO_STEP
      if (s > full && v.tick2 > 0.03) {
        v.tick2 = 0
        const k = clamp((s - full) / (slam - INFERNO_FALL - full), 0, 1)
        vfx.sprite(LOOK.flare, f.x, INFERNO_ORB, f.z, 0, 0, 0, 5 + k * 12, 4 + k * 10, 0.1, FIRE.hot, FIRE.mid)
        for (let i = 0; i < 3; i++) {
          const a = Math.random() * 6.283
          const e = rand(-0.6, 0.8)
          const r = rand(9, 16)
          const sx = Math.cos(a) * Math.cos(e) * r
          const sy = Math.sin(e) * r
          const sz = Math.sin(a) * Math.cos(e) * r
          const life = rand(0.18, 0.3)
          vfx.sprite(SUCK, f.x + sx, INFERNO_ORB + sy, f.z + sz, -sx / life, -sy / life, -sz / life, 0.4, 0.12, life, FIRE.spark, FIRE.mid)
        }
        fx.light(tmpA.set(f.x, INFERNO_ORB, f.z), 0xff6a20, 200 + k * 400, 0.12, 40)
      }
      fx.rumble = Math.max(fx.rumble, (0.06 + 0.3 * clamp(s / slam, 0, 1)) * near)
      post.dim = Math.max(post.dim, 0.4 * clamp(s * 2, 0, 1) * v.fade)
      post.tone(1.14, 0.94, 0.78, 0.8 * near * v.fade)
      post.heat = Math.max(post.heat, 0.3 * clamp(s / slam, 0, 1) * around)
      if (s >= slam - INFERNO_FALL) {
        v.stage = 1
        v.step = INFERNO_RINGS.length - 1
      }
    }
    if (v.stage === 1) {
      // 火柱從天上砸下來，一路穿過那幾層法陣：穿過一層炸一層
      const k = clamp((s - (slam - INFERNO_FALL)) / INFERNO_FALL, 0, 1)
      const tip = INFERNO_SKY * (1 - k * k)
      v.beam?.set(tmpA.set(f.x, INFERNO_SKY, f.z), tmpB.set(f.x, tip, f.z), INFERNO_WIDE * 0.7, 1, time, fx.spill)
      while (v.step >= 0 && tip <= INFERNO_RINGS[v.step][0]) {
        const [y, radius] = INFERNO_RINGS[v.step--]
        const c = tmpA.set(f.x, y, f.z)
        fx.ring(c, radius * 0.5, radius * 2.2, 0.36, 0xffd070, { normal: DOWN, width: 0.42, glow: 3.2 })
        vfx.pop(c, radius * 0.9, FIRE, 0.26)
        vfx.sparks(c, 16, 22, FIRE, 0.28, 0)
      }
      fx.rumble = Math.max(fx.rumble, 0.5 * near)
      if (s >= slam) this.slam(v, clock, boss)
    }
    if (v.stage !== 2) return

    const since = s - slam
    // 最後半秒整片火慢慢小下去
    const live = clamp((f.t1 - clock) / 500, 0, 1) * v.fade
    // 伺服器每半秒燒一下
    while (f.t0 + INFERNO_DELAY + INFERNO_EVERY * (v.step + 1) < f.t1 && clock >= f.t0 + INFERNO_DELAY + INFERNO_EVERY * (v.step + 1)) {
      const k = ++v.step
      if (clock - (f.t0 + INFERNO_DELAY + INFERNO_EVERY * k) < 300) this.burn(v, boss)
    }
    // 從天上灌下來的那一道火：砸下來時最粗，很快收成一根細的，一直燒到最後
    const narrow = clamp(since / INFERNO_NARROW, 0, 1)
    const width = INFERNO_THIN + (INFERNO_WIDE - INFERNO_THIN) * (1 - narrow) ** 2
    v.beam?.set(tmpA.set(f.x, INFERNO_SKY, f.z), tmpB.set(f.x, 0, f.z), width * (1 + 0.1 * Math.sin(time * 11)), live, time, fx.spill)
    // 圈裡的火海（越靠近火牆越高）、巨像身上一直往上竄的火
    const every = 0.012 / Math.max(0.45, fx.density)
    while (v.tick > every) {
      v.tick -= every
      if (live < 0.02) {
        v.tick = 0
        break
      }
      const a = Math.random() * 6.283
      const r = rand(7, f.r)
      const x = f.x + Math.cos(a) * r
      const z = f.z + Math.sin(a) * r
      const k = (r - 7) / (f.r - 7)
      // 站在火圈裡：鏡頭旁邊幾公尺不畫，不然一團火糊在鏡頭上、看不到地上的預告
      if (Math.hypot(x - fx.eye.x, z - fx.eye.z) < 5) continue
      vfx.sprite(LOOK.flame, x, 0.1, z, rand(-0.4, 0.4), rand(2, 5), rand(-0.4, 0.4), (1.3 + k * 1.2) * live, (2.2 + k * 1.8) * live, rand(0.45, 0.8), FIRE.hot, FIRE.mid)
      if (Math.random() < 0.3) fx.spark(x, 0.2, z, rand(-0.6, 0.6), rand(3, 8), rand(-0.6, 0.6), Math.random() < 0.3 ? 0xffd070 : 0xff5a1a, rand(0.5, 1.2), rand(0.4, 0.9), -1.5, 1, 2)
      if (boss && Math.random() < 0.5) {
        const p = boss.randomPoint(tmpA)
        vfx.sprite(LOOK.flame, p.x, p.y, p.z, rand(-1, 1), rand(3, 7), rand(-1, 1), rand(1.4, 2.2) * live, 0.6, rand(0.35, 0.6), FIRE.hot, FIRE.mid)
      }
    }
    if (v.tick2 > 0.42 && live > 0.3) {
      v.tick2 = 0
      // 火牆：一圈尖齒狀的火圍著巨像（矮的：鏡頭很低，太高會把牠擋住），裡面貼著牠的腳再一圈高一點的
      vfx.pillar(tmpA.set(f.x, 0, f.z), { r0: f.r * 0.98, r1: f.r * 1.02, h0: INFERNO_WALL, h1: INFERNO_WALL * 1.25, life: 1, pal: FIRE, pow: 0.4, rag: 1, cut: 0.45, tile: [16, 0.7], scroll: [0.3, 2.4], top: 1.05, ends: [0, 0.12], alpha: 0.95, fadeIn: 0.25, fadePow: 1, crisp: 1, occlude: 0.65, teeth: 1 })
      vfx.pillar(tmpA, { r0: 7.4, r1: 7.8, h0: 6.5, h1: 8.5, life: 1, pal: FIRE, pow: 0.4, rag: 1, cut: 0.48, tile: [9, 0.8], scroll: [-0.4, 2.8], top: 0.9, ends: [0, 0.15], alpha: 0.85, fadeIn: 0.25, fadePow: 1, crisp: 1, occlude: 0.6, teeth: 1 })
      // 黑煙往上冒（暗的煙讓火看起來更亮，不會整片糊成白的）
      for (let i = 0; i < 2; i++) {
        const a = Math.random() * 6.283
        const r = rand(2, f.r)
        vfx.sprite(LOOK.smoke, f.x + Math.cos(a) * r, rand(15, 22), f.z + Math.sin(a) * r, rand(-1, 1), rand(2, 4), rand(-1, 1), 6, 13, rand(1.8, 2.6), SMOKE.hot, SMOKE.dark)
      }
      fx.light(tmpA.set(f.x, 4, f.z), 0xff5a10, 300 * live, 0.5, 46)
    }
    if (v.tick3 > 0.2 && live > 0.5) {
      // 圈裡一根一根往上噴的火柱
      v.tick3 = 0
      const a = Math.random() * 6.283
      const r = rand(8, f.r - 1)
      const p = tmpA.set(f.x + Math.cos(a) * r, 0, f.z + Math.sin(a) * r)
      vfx.pillar(p, { r0: 0.7, r1: 1.4, h0: 3, h1: rand(9, 15), life: 0.65, pal: FIRE, pow: 1, rag: 1, cut: 0.4, tile: [2, 1], scroll: [0.3, 3], top: 0.5, ends: [0.02, 0.35], occlude: 0.9, crisp: 1, lick: 1, sway: 0.5 })
      vfx.flames(p.setY(0.4), 6, 1.5, FIRE, 0.8, 8, 1)
    }
    // 整個場地到處著火：固定幾處（照編號排好位置）一直冒火；離鏡頭太近的不畫，不然一團火糊在鏡頭上
    if (v.tick4 > 0.04) {
      v.tick4 = 0
      for (let n = 0; n < 4; n++) {
        const p = this.patch(f, Math.floor(Math.random() * INFERNO_PATCHES), tmpA)
        if (Math.hypot(p.x - fx.eye.x, p.z - fx.eye.z) < 7) continue
        vfx.sprite(LOOK.flame, p.x + rand(-1.6, 1.6), 0.1, p.z + rand(-1.6, 1.6), rand(-0.3, 0.3), rand(1.5, 3.5), rand(-0.3, 0.3), rand(1.3, 2) * live, rand(2.2, 3.2) * live, rand(0.5, 0.9), FIRE.hot, FIRE.mid)
        if (Math.random() < 0.3) vfx.sprite(LOOK.ember, p.x, 0.5, p.z, rand(-1, 1), rand(3, 7), rand(-1, 1), 0.22, 0.1, rand(0.8, 1.4), FIRE.spark, FIRE.mid)
      }
    }
    // 畫面：砸下來的那一下邊緣的火最大，之後一直燒著；整個畫面偏暖、周圍壓暗、地面一直抖
    const spike = Math.max(0, 1 - since / 0.9)
    post.heat = Math.max(post.heat, (0.62 + 0.38 * spike) * around * live)
    post.dim = Math.max(post.dim, 0.3 * live)
    post.tone(1.18, 0.9, 0.7, 0.85 * nearness(fx, centre, 50) * live)
    fx.rumble = Math.max(fx.rumble, (0.14 + 0.3 * spike) * near * live)
  }

  /** 焚天燒起來時場上第 `j` 處著火的地方（照編號排好，每一格算出來的都一樣） */
  private patch(f: Field, j: number, out: Vector3): Vector3 {
    const a = j * 2.399 + f.id
    const r = 15 + ((j * 0.618 + f.id * 0.31) % 1) * (ARENA - 18)
    return out.set(f.x + Math.cos(a) * r, 0, f.z + Math.sin(a) * r)
  }

  /** 焚天的火柱砸到地上（伺服器扣血的那一刻）：一顆貼地的火球炸開、兩道火牆往外推，整個畫面重重一震 */
  private slam(v: FieldVis, clock: number, boss: Body | null) {
    const fx = this.fx
    const vfx = this.vfx
    const post = this.post
    const f = v.field
    const ground = new Vector3(f.x, 0.2, f.z)
    const core = new Vector3(f.x, CORE_Y, f.z)
    const near = nearness(fx, core, 34)
    // 砸下來的那一柱：外面一層往下灌的火、裡面白熱的芯
    vfx.pillar(tmpB.set(f.x, 0, f.z), { r0: INFERNO_WIDE * 0.9, r1: INFERNO_WIDE * 1.6, h0: INFERNO_SKY, h1: INFERNO_SKY, life: 0.9, pal: FIRE, pow: 1, rag: 1, cut: 0.42, tile: [4, 3], scroll: [0.5, -8], ends: [0, 0.25], fadeIn: 0.02, fadePow: 1.6, crisp: 1, occlude: 0.85 })
    vfx.pillar(tmpB, { r0: INFERNO_WIDE * 0.4, r1: INFERNO_WIDE * 0.6, h0: INFERNO_SKY, h1: INFERNO_SKY, life: 0.4, pal: FIRE, pow: 2, rag: 0.6, scroll: [0, -12], ends: [0, 0.3], fadeIn: 0.02, fadePow: 1.4, alpha: 0.7 })
    // 貼地的火球、兩道火牆
    vfx.boom(tmpB.set(f.x, 1, f.z), 8.5, FIRE, 0, true, 1.5)
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * 6.283 + rand(-0.25, 0.25)
      const r = f.r * rand(0.5, 0.85)
      const p = new Vector3(f.x + Math.cos(a) * r, 0.3, f.z + Math.sin(a) * r)
      vfx.later(0.02 + i * 0.03, () => vfx.boom(p, rand(3, 4.4), FIRE, 0, true, rand(1, 1.4)))
    }
    vfx.wave(ground, 5, 46, 1.1, FIRE, { height: 6 })
    vfx.later(0.14, () => vfx.wave(ground, 4, 32, 0.9, EMBER_FIRE, { height: 4, alpha: 0.5 }))
    fx.flash(core, 34, 0xffffff, 0.09, 6)
    fx.flash(core, 50, 0xff8a30, 0.5, 2.4, 0.4)
    vfx.sprite(LOOK.flare, core.x, core.y, core.z, 0, 0, 0, 28, 42, 0.24, FIRE.hot, FIRE.mid)
    vfx.sprite(LOOK.burst, core.x, core.y, core.z, 0, 0, 0, 20, 38, 0.34, FIRE.hot, FIRE.mid)
    vfx.decal('scorch', f.x, f.z, f.r * 1.5, 14, FIRE.mid, FIRE.dark, { heat: 1.8 })
    vfx.decal('crack', f.x, f.z, f.r * 1.3, 12, FIRE.mid, FIRE.dark, { sides: 12, heat: 2 })
    fx.debris(ground, 40, 24, { size: 1.6 })
    fx.burst(ground, 90, FIRE.glow, { speed: 30, size: 0.4, life: 1.3, gravity: 9, drag: 1.2, up: 7 })
    vfx.sparks(core, 60, 30, FIRE, 0.36, 0.5)
    vfx.flames(ground, 36, 3, FIRE, f.r * 0.7, 12, 0.7)
    vfx.smoke(tmpB.set(f.x, 10, f.z), 12, 5, SMOKE, f.r * 0.6, 5, 0.3)
    fx.ring(ground, 3, 60, 1.1, 0xff8a30, { width: 0.4, glow: 3 })
    fx.ring(ground, 2, 36, 0.7, 0xffe0a0, { width: 0.26, glow: 3.4 })
    fx.light(core, 0xff6a20, 900, 1, 80)
    post.ripple(core, 64, 0.9, 1)
    post.jolt(0.95 * near, 0.75 * near, core)
    if (!(near > 0.35 && post.impact(0xffb060))) post.glare(0xff8a30, 0.32 * near)
    post.afterglow(0xff6a20, 0.2 * near, 1.2)
    if (near > 0.3) fx.freeze(0.11)
    fx.shake(1.2, core)
    fx.quake(0.8, 1.6, core)
    boss?.flash(1)
    boss?.jolt(1.2, rand(-1, 1), rand(-1, 1))
    this.audio.inferno(core)
    this.audio.boom(core, 2.8, 'fire')
    this.ignite(v, clock)
  }

  /** 焚天開始燒：火龍、地上的法陣和火光、場上那幾處著火的焦痕 */
  private ignite(v: FieldVis, clock: number) {
    const f = v.field
    const vfx = this.vfx
    const left = Math.max(0.3, (f.t1 - clock) / 1000)
    v.stage = 2
    // 三條火龍從地底下鑽出來，繞著巨像往上盤，忽高忽低
    for (let i = 0; i < INFERNO_COILS; i++) {
      const top = 7 + i * 3.6
      this.release(v, 1.05, 0.15 + i * 0.22, winding(f.x, f.z, (i / INFERNO_COILS) * 6.283 + f.id, i === 1 ? -1 : 1, (left + 1.5) * DRAGON_SPEED, (q) => INFERNO_COIL_R + i * 1.7 + Math.sin(q * 0.045 + i * 2), (q) => 0.4 + (top - 0.4) * (1 - Math.exp(-q / 16)) + Math.sin(q * 0.11 + i * 2) * 2.4 * Math.min(1, q / 20)))
    }
    vfx.decal('sigil', f.x, f.z, f.r * 1.02, left, FIRE.hot, FIRE.mid, { sides: 8, spin: -0.5, reveal: 0.3, alpha: 0.75 })
    vfx.decal('glow', f.x, f.z, f.r * 1.5, left, FIRE.mid, FIRE.mid, { alpha: 0.5, pop: false })
    for (let j = 0; j < INFERNO_PATCHES; j++) {
      const p = this.patch(f, j, tmpA)
      vfx.decal('scorch', p.x, p.z, rand(2, 3), left + 3, FIRE.mid, FIRE.dark, { heat: 1.4 })
    }
  }

  /** 焚天每半秒燒一下（伺服器扣血的那一刻）：巨像身上炸一團火，地上一圈火光往外盪 */
  private burn(v: FieldVis, boss: Body | null) {
    const fx = this.fx
    const vfx = this.vfx
    const f = v.field
    const p = boss ? boss.randomPoint(tmpA) : tmpA.set(f.x, CORE_Y, f.z)
    vfx.blast(p, 2.6, FIRE, { ground: false, smoke: false, pillar: false })
    vfx.flames(p, 10, 2, FIRE, 1.4, 8, 0.8)
    fx.ring(tmpB.set(f.x, 0.25, f.z), 3, f.r * 1.05, 0.5, 0xff7a20, { width: 0.3, glow: 2.6 })
    boss?.flash(0.55)
    boss?.jolt(0.2, rand(-1, 1), rand(-1, 1))
    fx.shake(0.18, p)
    this.audio.flare(p)
    this.audio.blaze(tmpB.set(f.x, 3, f.z), String(f.id))
  }

  /** 灌下來的那道火藏起來（焚天燒完或被取消）；火龍從尾巴燒回來（`dragons`） */
  private quench(v: FieldVis) {
    v.beam?.hide()
    if (v.kind === 'inferno') v.stage = 3
  }

  /**
   * 永冬最後的冰劍：每一把從哪裡來、什麼時候插進去，開始的時候就排好（照編號，每個人看到的一樣）。
   * 大多從施法的人那一側來（他看得到劍插進去的那一面），最後一把是從天上直直插下來的巨劍
   */
  private planSwords(v: FieldVis) {
    const f = v.field
    let seed = (f.id * 7919 + 13) % 2147483647 || 1
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647
    const who = this.origin?.(f.seat, tmpA) ?? null
    const face = who && Math.hypot(who.x - f.x, who.z - f.z) > 1 ? Math.atan2(who.z - f.z, who.x - f.x) : f.id * 2.4
    for (let i = 0; i < SWORDS; i++) {
      const big = i === SWORDS - 1
      // 每一下左右各一把（最後那把巨劍只有一把）；越後面的越往上
      for (const side of big ? [0] : [-1, 1]) {
        const n = new Vector3()
        if (big) n.set(rnd() * 0.3 - 0.15, 1, rnd() * 0.3 - 0.15).normalize()
        else {
          const a = face + side * (0.2 + rnd() * 1.8)
          const e = -0.15 + rnd() * 0.5 + (i / SWORDS) * 0.45
          n.set(Math.cos(a) * Math.cos(e), Math.sin(e), Math.sin(a) * Math.cos(e))
        }
        const dir = n.clone().negate()
        v.blades.push({
          at: f.t1 - SWORDS_TIME + i * SWORD_EVERY,
          dir,
          to: n.clone().multiplyScalar(big ? 1.5 : 1 + rnd() * 1.2),
          quat: new Quaternion().setFromUnitVectors(FORWARD, dir),
          size: big ? GIANT_SIZE : 1.25 + rnd() * 0.35,
          big,
          node: null,
          u: null,
          struck: false,
          after: 0,
        })
      }
    }
  }

  /** 做出一把冰劍（原點在劍尖）；`dist` 是劍尖離插進去的地方多遠，大於 0 的話在那裡開一個小法陣讓劍從裡面長出來 */
  private forge(v: FieldVis, b: Blade, dist: number, core: Vector3) {
    const mesh = this.kit.sword()
    mesh.scale.setScalar(b.size)
    mesh.position.z = -SWORD_TIP * b.size
    const node = new Group()
    node.add(mesh)
    this.scene.add(node)
    v.meshes.push(mesh)
    b.node = node
    b.u = (mesh.material as ShaderMaterial).uniforms as LanceUniforms
    if (dist <= 0) return
    const guard = tmpB.copy(core).add(b.to).addScaledVector(b.dir, -dist - SWORD_TIP * b.size * 0.6)
    const life = (b.big ? GIANT_SHOW : SWORD_SHOW) / 1000
    this.vfx.sigil(guard, b.dir, (b.big ? 2.3 : 1.5) * b.size, life, FROST, { sides: 6, spin: b.big ? 2 : 5, reveal: 0.12 })
    this.fx.ring(guard, 0.4, b.big ? 9 : 3.2, 0.3, 0xbff4ff, { normal: b.dir, width: 0.26, glow: 3 })
    this.vfx.sparks(guard, b.big ? 24 : 6, b.big ? 14 : 7, FROST, 0.2, 0)
    if (b.big) this.audio.charge(guard, life)
  }

  /** 永冬的冰劍：照排好的時間一把一把出現、往後拉、刺進去，插在巨像身上（跟著牠動）一直到暴風雪收掉 */
  private swords(v: FieldVis, clock: number, dt: number, time: number, boss: Body | null) {
    const f = v.field
    const vfx = this.vfx
    const core = boss ? boss.core : tmpC.set(f.x, CORE_Y, f.z)
    const glint = v.tick4 > 0.05
    if (glint) v.tick4 = 0
    for (const b of v.blades) {
      const show = b.big ? GIANT_SHOW : SWORD_SHOW
      const fly = b.big ? GIANT_FLY : SWORD_FLY
      const hover = b.big ? GIANT_HOVER : SWORD_HOVER
      const pull = SWORD_PULL * (b.big ? 2.4 : 1)
      const u = clock - (b.at - show)
      if (u < 0) continue
      if (!b.node) {
        // 太晚才看到（重新整理、剛連上）：已經插進去的直接插著，不演飛過去
        this.forge(v, b, u < show ? hover : 0, core)
        if (u >= show) b.struck = true
      }
      const node = b.node
      const bu = b.u
      if (!node || !bu) continue
      const tip = tmpA.copy(core).add(b.to)
      let dist = 0
      let charge = 0
      if (clock < b.at - fly) {
        charge = clamp(u / (show - fly), 0, 1)
        dist = hover + pull * charge * charge * (3 - 2 * charge)
      } else if (clock < b.at) {
        const k = (clock - (b.at - fly)) / fly
        dist = (hover + pull) * (1 - k * k)
      }
      if (!b.struck && clock >= b.at) {
        b.struck = true
        this.stab(v, b, tip, boss)
      }
      node.position.copy(tip).addScaledVector(b.dir, -dist)
      node.quaternion.copy(b.quat)
      bu.uShow.value = clamp(u / (b.big ? 320 : 150), 0, 1)
      bu.uTime.value = time
      if (b.struck) {
        // 插進去之後繞著劍尖顫；每插進一把新的，插著的全部跟著顫一下
        b.after += dt
        const w = Math.exp(-b.after * 6) * (b.big ? 0.03 : 0.08)
        node.rotateX(Math.sin(b.after * 44) * w)
        node.rotateY(Math.cos(b.after * 37) * w)
      } else if (clock >= b.at - fly) {
        // 飛出去：後面拖一道冰霧
        const tail = tmpB.copy(node.position).addScaledVector(b.dir, -SWORD_TIP * b.size * 0.5)
        for (let i = 0; i < 3; i++) {
          const speed = rand(8, 20)
          vfx.sprite(LOOK.streak, tail.x + rand(-0.5, 0.5), tail.y + rand(-0.5, 0.5), tail.z + rand(-0.5, 0.5), -b.dir.x * speed, -b.dir.y * speed, -b.dir.z * speed, 0.3 * b.size, 0.1, rand(0.2, 0.35), FROST.hot, FROST.mid)
        }
      } else {
        // 蓄力：整把在抖，劍尖一點寒光越來越亮
        node.position.addScaledVector(tmpB.set(rand(-1, 1), rand(-1, 1), rand(-1, 1)), 0.06 * charge * (b.big ? 2 : 1))
        if (glint) vfx.sprite(LOOK.flare, node.position.x, node.position.y, node.position.z, 0, 0, 0, (0.8 + charge * 1.6) * b.size, 0.4, 0.12, FROST.hot, FROST.mid)
      }
    }
  }

  /** 一把冰劍插進巨像（伺服器扣血的那一刻）：插進去的地方炸開一叢冰晶，一聲「鏘」；最後那把巨劍是整個畫面重重一震 */
  private stab(v: FieldVis, b: Blade, tip: Vector3, boss: Body | null) {
    const fx = this.fx
    const vfx = this.vfx
    const post = this.post
    const f = v.field
    const back = new Vector3().copy(b.dir).negate()
    const entry = new Vector3().copy(tip).addScaledVector(back, b.big ? 4 : 2.4)
    const near = nearness(fx, entry, 30)
    for (const o of v.blades) if (o !== b && o.struck) o.after = Math.min(o.after, 0.1)
    const spray = Math.round((b.big ? 40 : 12) * fx.density)
    for (let i = 0; i < spray; i++) {
      const speed = rand(8, b.big ? 30 : 18)
      vfx.sprite(LOOK.shard, entry.x, entry.y, entry.z, back.x * speed + rand(-6, 6), back.y * speed + rand(-2, 8), back.z * speed + rand(-6, 6), rand(0.2, 0.42) * (b.big ? 1.6 : 1), 0.08, rand(0.4, 0.8), FROST.hot, FROST.mid)
    }
    if (!b.big) {
      vfx.frost(entry, 1.5, { normal: back, ground: false, spikes: 5, hold: 0.6 })
      fx.ring(entry, 0.6, 4.6, 0.26, 0xbff4ff, { normal: back, width: 0.3, glow: 3 })
      fx.flash(entry, 6, 0x9fe6ff, 0.14, 2.6, 0.5)
      fx.shake(0.22, entry)
      post.jolt(0.14 * near, 0.1 * near, entry)
      boss?.flash(0.45)
      boss?.jolt(0.3, b.dir.x, b.dir.z)
      this.audio.sword(entry)
      return
    }
    const ground = new Vector3(f.x, 0.2, f.z)
    vfx.frost(entry, 5.5, { normal: back, ground: false, spikes: 28, hold: 1 })
    vfx.spikeRing(ICE, f.x, f.z, 9.5, 18, 9, 1.8, { wave: 0.25, hold: 0.9, lean: 0.5 })
    vfx.wave(ground, 4, 40, 0.9, FROST, { height: 6 })
    fx.debris(ground, 24, 16, { color: 0xcfeeff, size: 1.3 })
    fx.ring(entry, 1, 22, 0.6, 0xbff4ff, { normal: back, width: 0.5, glow: 3 })
    fx.flash(entry, 26, 0xffffff, 0.08, 5)
    fx.flash(entry, 34, 0x58c8ff, 0.45, 2.4, 0.4)
    post.ripple(entry, 50, 0.8, 1)
    post.jolt(0.85 * near, 0.65 * near, entry)
    if (!(near > 0.35 && post.impact(0x9fe6ff))) post.glare(0x9fe6ff, 0.3 * near)
    if (near > 0.3) fx.freeze(0.12)
    fx.shake(1.1, entry)
    fx.quake(0.7, 1.3, entry)
    boss?.flash(1)
    boss?.jolt(1.2, rand(-1, 1), rand(-1, 1))
    this.audio.sword(entry, true)
    this.audio.boom(entry, 2.4, 'ice')
  }

  /** 暴風雪收掉：插在巨像身上的冰劍全部碎掉 */
  private shatter(v: FieldVis) {
    const fx = this.fx
    const vfx = this.vfx
    for (const b of v.blades) {
      if (!b.node) continue
      const c = tmpB.copy(b.node.position).addScaledVector(b.dir, -SWORD_TIP * b.size * 0.5)
      const n = Math.round((b.big ? 40 : 10) * fx.density)
      for (let i = 0; i < n; i++) {
        const along = rand(-0.5, 0.5) * SWORD_TIP * b.size
        vfx.sprite(LOOK.shard, c.x + b.dir.x * along, c.y + b.dir.y * along, c.z + b.dir.z * along, rand(-9, 9), rand(-2, 10), rand(-9, 9), rand(0.2, 0.45) * (b.big ? 1.5 : 1), 0.08, rand(0.5, 1), FROST.hot, FROST.mid)
      }
      fx.flash(c, 3 * b.size, 0x9fe6ff, 0.18, 2.4)
      fx.debris(c, b.big ? 16 : 3, 8, { color: 0xcfeeff, size: 0.7 * b.size })
      b.node.removeFromParent()
      b.node = null
    }
  }

  /**
   * 萬雷（照伺服器的時間演）：每 0.25 秒一道雷劈在巨像身上，一道比一道大；最後半秒天上的電全部往巨像頭上聚、越來越暗（`stage` 1），
   * 收掉的那一刻劈下最大的一道（`lastBolt`），之後留一根慢慢散掉的光柱，地上、牠身上的電還在亂竄（2）
   */
  private tempest(v: FieldVis, clock: number, dt: number, time: number, boss: Body | null) {
    const fx = this.fx
    const vfx = this.vfx
    const post = this.post
    const f = v.field
    // 天上的烏雲、雲裡的閃電
    if (v.tick2 > 0.1 && v.alive && v.stage < 2) {
      v.tick2 = 0
      const a = Math.random() * Math.PI * 2
      const r = Math.sqrt(Math.random()) * 26
      vfx.sprite(LOOK.smoke, f.x + Math.cos(a) * r, rand(44, 50), f.z + Math.sin(a) * r, -Math.sin(a) * 3, 0.6, Math.cos(a) * 3, 11, 17, rand(1.4, 2), CLOUD.hot, CLOUD.dark)
      if (Math.random() < 0.5) fx.bolt(tmpA.set(f.x + Math.cos(a) * r, 43, f.z + Math.sin(a) * r), tmpB.set(f.x + rand(-20, 20), rand(40, 44), f.z + rand(-20, 20)), 0xc8a8ff, { width: 0.12, life: 0.18, jag: 1.6, glow: 3.2 })
    }
    post.dim = Math.max(post.dim, (v.stage === 1 ? 0.68 : 0.5) * v.fade)
    post.tone(0.84, 0.8, 1.1, v.fade)
    const count = Math.round((f.t1 - f.t0 - TEMPEST_HUSH) / TEMPEST_EVERY)
    while (v.step < count && clock >= f.t0 + TEMPEST_EVERY * (v.step + 1)) {
      const k = v.step++
      if (boss && clock - (f.t0 + TEMPEST_EVERY * (k + 1)) < 300) this.strike(v, k / Math.max(1, count - 1), boss)
    }
    if (v.stage === 0 && v.step >= count && clock >= f.t1 - TEMPEST_HUSH && clock < f.t1) {
      // 最後那一道之前停一下：一條細細的光從那團電指著巨像的頭
      v.stage = 1
      const orb = tmpA.set(f.x, TEMPEST_ORB, f.z)
      this.audio.charge(orb, Math.max(0.15, (f.t1 - clock) / 1000))
      vfx.pillar(tmpB.set(f.x, HEAD_Y, f.z), { r0: 0.25, r1: 0.5, h0: TEMPEST_ORB - HEAD_Y, h1: TEMPEST_ORB - HEAD_Y, life: TEMPEST_HUSH / 1000, pal: STORM, pow: 2.4, rag: 0.6, ends: [0.1, 0.1], alpha: 0.6, fadeIn: 0.7, fadePow: 0.5 })
    }
    if (v.stage === 1 && v.tick3 > 0.03) {
      // 天上的電全部往巨像頭上那一團聚，地上的電往牠腳下爬
      v.tick3 = 0
      const k = clamp(1 - (f.t1 - clock) / TEMPEST_HUSH, 0, 1)
      const orb = tmpA.set(f.x, TEMPEST_ORB, f.z)
      vfx.sprite(LOOK.zap, orb.x, orb.y, orb.z, 0, 0, 0, 4 + k * 12, 3 + k * 10, 0.08, STORM.hot, STORM.mid)
      vfx.sprite(LOOK.flare, orb.x, orb.y, orb.z, 0, 0, 0, 6 + k * 10, 5 + k * 8, 0.1, STORM.hot, STORM.mid)
      const a = Math.random() * 6.283
      const r = rand(14, 26)
      fx.bolt(tmpB.set(f.x + Math.cos(a) * r, rand(TEMPEST_ORB + 2, TEMPEST_ORB + 8), f.z + Math.sin(a) * r), orb, 0xc8a8ff, { width: 0.16 + 0.22 * k, life: 0.12, jag: 1.5, glow: 3.4, fork: 1 })
      const b = Math.random() * 6.283
      const far = rand(14, 22)
      fx.bolt(tmpB.set(f.x + Math.cos(b) * far, 0.25, f.z + Math.sin(b) * far), tmpC.set(f.x + Math.cos(b) * 6, 0.25, f.z + Math.sin(b) * 6), STORM.hex, { width: 0.12, life: 0.14, jag: 0.9, glow: 3 })
      for (let i = 0; i < 3; i++) {
        const c = Math.random() * 6.283
        const e = rand(-0.8, 0.6)
        const rr = rand(8, 14)
        const sx = Math.cos(c) * Math.cos(e) * rr
        const sy = Math.sin(e) * rr
        const sz = Math.sin(c) * Math.cos(e) * rr
        const life = rand(0.14, 0.24)
        vfx.sprite(SUCK, orb.x + sx, orb.y + sy, orb.z + sz, -sx / life, -sy / life, -sz / life, 0.4, 0.12, life, STORM.spark, STORM.mid)
      }
      if (v.tick2 > 0.09) {
        v.tick2 = 0
        fx.ring(orb, 16 - k * 6, 1, 0.22, 0xc8a8ff, { normal: DOWN, width: 0.3, glow: 3 })
      }
      if (boss) {
        const p = boss.randomPoint(tmpB)
        fx.bolt(p, boss.randomPoint(tmpC), 0xd9c4ff, { width: 0.1 + 0.1 * k, life: 0.1, jag: 0.8, glow: 3.2 })
      }
      boss?.flash(0.15 + 0.3 * k)
      fx.rumble = Math.max(fx.rumble, (0.15 + 0.4 * k) * nearness(fx, orb, 40))
    }
    if (v.stage < 2 && clock >= f.t1) this.lastBolt(v, boss)
    const vajra = v.vajra
    if (vajra) {
      // 每劈一道雷就多凝出一截、降低一點；最後停住的那半秒懸在巨像頭上，一瞬間砸下來插進去
      const k = v.stage === 1 ? clamp(1 - (f.t1 - clock) / TEMPEST_HUSH, 0, 1) : v.stage ? 1 : 0
      const drop = clamp((k - VAJRA_DROP) / (1 - VAJRA_DROP), 0, 1)
      const grown = clamp((clock - f.t0) / Math.max(1, f.t1 - TEMPEST_HUSH - f.t0), 0, 1)
      const burnt = v.stage === 2 ? clamp(v.tick4 / VAJRA_BURN, 0, 1) : 0
      vajra.visible = burnt < 1 && (v.stage === 2 || v.alive)
      const hang = VAJRA_PATH[0] + (VAJRA_PATH[1] - VAJRA_PATH[0]) * grown + (VAJRA_PATH[2] - VAJRA_PATH[1]) * Math.sin(Math.min(1, k / VAJRA_DROP) * 1.571)
      vajra.position.set(f.x, hang + (VAJRA_REST - hang) * drop * drop, f.z)
      if (v.stage < 2) vajra.rotation.z += dt * (1.2 + 3 * grown + 14 * k)
      const u = (vajra.material as ShaderMaterial).uniforms
      u.uTime.value = time
      u.uShow.value = v.stage === 2 ? 1 - burnt : grown
      u.uPower.value = v.stage === 2 ? 1.7 : 0.45 + 0.3 * grown + 0.8 * k
    }
    if (v.stage !== 2) return
    // 劈完之後：光柱慢慢散掉，巨像身上、地上的電還在亂竄
    const t = v.tick4
    const fade = clamp(1 - t / 1.7, 0, 1)
    v.beam?.set(tmpA.set(f.x, TEMPEST_ORB + 12, f.z), tmpB.set(f.x, 0, f.z), LAST_BEAM * (0.35 + 0.65 * fade ** 0.6), fade ** 0.8, time, fx.spill)
    if (t < 1.4 && v.tick3 > 0.05) {
      v.tick3 = 0
      if (boss) {
        const p = boss.randomPoint(tmpA)
        fx.bolt(p, tmpB.copy(p).add(tmpC.set(rand(-3, 3), rand(-3, 3), rand(-3, 3))), STORM.hex, { width: 0.12, life: 0.12, jag: 0.8, glow: 3.2 })
      }
      const a = Math.random() * 6.283
      const r0 = rand(4, 10)
      const b = a + rand(-0.4, 0.4)
      const r1 = r0 + rand(5, 12)
      fx.bolt(tmpA.set(f.x + Math.cos(a) * r0, 0.25, f.z + Math.sin(a) * r0), tmpB.set(f.x + Math.cos(b) * r1, 0.25, f.z + Math.sin(b) * r1), STORM.hex, { width: 0.14, life: 0.16, jag: 0.9, glow: 3 })
      vfx.sparks(tmpB, 4, 8, STORM, 0.2, 0.4)
    }
  }

  /** 萬雷照時間劈下來的一道（`k` 0～1：第幾道，越後面越大） */
  private strike(v: FieldVis, k: number, boss: Body) {
    const vfx = this.vfx
    const f = v.field
    const to = boss.randomPoint(tmpA)
    const from = tmpB.set(to.x + rand(-9, 9), 50, to.z + rand(-9, 9))
    vfx.thunder(to, 2.1 + k * 1.2 + rand(0, 0.3), { from, shake: 0.26 + k * 0.14, scar: false })
    // 一道岔出去打在地上
    const a = Math.random() * Math.PI * 2
    const r = rand(9.5, f.r)
    vfx.thunder(tmpC.set(f.x + Math.cos(a) * r, 0.1, f.z + Math.sin(a) * r), 1.1 + k * 0.4, { from })
    boss.flash(0.6)
    boss.jolt(0.22 + k * 0.1, rand(-1, 1), rand(-1, 1))
    this.audio.thunder(to, true)
  }

  /** 萬雷最後那一道：從聚在巨像頭上的那團電直直劈穿牠、劈進地裡；很粗，閃很久，整個場地都在跳電 */
  private lastBolt(v: FieldVis, boss: Body | null) {
    if (v.stage >= 2) return
    v.stage = 2
    v.tick4 = 0
    const fx = this.fx
    const vfx = this.vfx
    const post = this.post
    const f = v.field
    const x = boss ? boss.core.x : f.x
    const z = boss ? boss.core.z : f.z
    const sky = new Vector3(f.x, TEMPEST_ORB, f.z)
    const head = new Vector3(x, HEAD_Y + 1.5, z)
    const ground = new Vector3(x, 0.1, z)
    const near = nearness(fx, head, 40)
    // 主幹：粗的是那根光柱（`v.beam`）；閃電本身不能太粗，光暈會把整個畫面糊成一片淡紫（量過：關掉閃電平均亮度從 142 掉到 107）。
    // 劈進地裡的那一段（落點的電球、牆、裂痕、往外爬的電弧）是 megabolt
    for (let i = 0; i < 2; i++) fx.bolt(sky, head, STORM.hex, { width: 0.8 - i * 0.2, life: 0.6, jag: 2.6, fork: 5, glow: 2.8 })
    fx.bolt(sky, head, 0xffffff, { width: 0.3, life: 0.4, jag: 1.4, glow: 3.2 })
    vfx.megabolt(ground, 3.4, { from: sky })
    v.beam?.set(tmpA.set(f.x, TEMPEST_ORB + 12, f.z), tmpB.set(x, 0, z), LAST_BEAM, 1, 0, fx.spill)
    // 閃光收斂在巨像身上（整個畫面亮一下由 afterglow 管，慢慢退）：大團的疊加光會把整個畫面洗成一片淡紫
    fx.flash(head, 18, 0xffffff, 0.08, 5)
    vfx.sprite(LOOK.zap, head.x, head.y, head.z, 0, 0, 0, 12, 22, 0.4, STORM.hot, STORM.mid)
    vfx.pop(head, 12, STORM, 0.4)
    // 往外推的兩道牆、一圈電光的殼、地上一圈光
    vfx.wave(ground, 4, 52, 1.05, STORM, { height: 6.5 })
    vfx.later(0.16, () => vfx.wave(ground, 3, 36, 0.85, STORM, { height: 4, alpha: 0.5 }))
    fx.ring(ground, 3, 66, 1.2, 0xc8a8ff, { width: 0.5, glow: 3 })
    // 電沿著地面往四面八方爬出去，爬一秒多
    const start = Math.random() * 6.283
    for (let i = 0; i < 16; i++) {
      const a = start + i * 2.39
      vfx.later(0.05 + i * 0.07, () => {
        const r0 = rand(6, 12)
        const r1 = r0 + rand(10, 22)
        const b = a + rand(-0.3, 0.3)
        const to = new Vector3(ground.x + Math.cos(b) * r1, 0.25, ground.z + Math.sin(b) * r1)
        fx.bolt(new Vector3(ground.x + Math.cos(a) * r0, 0.25, ground.z + Math.sin(a) * r0), to, STORM.hex, { width: 0.28, life: 0.3, jag: 1, fork: 2, glow: 3.2 })
        vfx.sprite(LOOK.zap, to.x, 0.6, to.z, 0, 0, 0, 2.4, 4.4, 0.24, STORM.hot, STORM.mid)
      })
    }
    // 同一道雷再閃兩下（隔 0.4 秒以上：閃光不會太密）
    for (const t of [0.45, 0.95]) {
      vfx.later(t, () => {
        fx.bolt(sky, head, STORM.hex, { width: 0.6, life: 0.32, jag: 2.4, fork: 3, glow: 3 })
        fx.bolt(sky, head, 0xffffff, { width: 0.22, life: 0.2, jag: 1.2, glow: 3.2 })
        fx.flash(head, 24, 0xb48cff, 0.3, 2.4, 0.3)
        fx.shake(0.35, head)
        this.audio.thunder(head, true)
      })
    }
    post.ripple(head, 72, 1.1, 1)
    post.jolt(near, 0.8 * near, head)
    if (!(near > 0.35 && post.impact(0xc8a8ff))) post.glare(0xc8a8ff, 0.32 * near)
    post.afterglow(0x8a60ff, 0.18 * (0.4 + 0.6 * near), 2)
    if (near > 0.25) fx.freeze(0.13)
    fx.shake(1.3, head)
    fx.quake(0.9, 2.2, head)
    boss?.flash(1)
    boss?.jolt(1.4, rand(-1, 1), rand(-1, 1))
    this.audio.crash(head)
    this.audio.boom(head, 2.8, 'storm')
  }

  update(clock: number, dt: number, time: number, boss: Body | null) {
    const fx = this.fx
    const vfx = this.vfx
    this.kit.tick(time)
    for (const v of [...this.live.values()]) {
      const f = v.field
      // 永冬照時間收掉之後，插滿冰劍的樣子再留一下才碎
      const resting = v.kind === 'blizzard' && clock > f.t1 - 400 && clock < f.t1 + SWORD_REST
      const gone = !resting && (!v.alive || clock > f.t1 + 200)
      if (gone && !v.ended) {
        v.ended = true
        // 換一局、重新整理時整批不見的不演（那時候 t1 還沒到）
        if (clock > f.t1 - 400 && !(v.kind === 'blizzard' && clock < this.calm)) this.finale(v, boss)
        else {
          v.twister?.end()
          v.twister = null
          this.quench(v)
        }
      }
      // 聖裁的光槍貫穿之後還插在巨像身上一下子，再從槍尾燒到槍尖（半路被取消的照平常的速度收掉）
      const l = v.lance
      if (l?.struck) {
        l.after += dt
        v.fade = clamp(1 - (l.after - LANCE_STAY) / LANCE_BURN, 0, 1)
        if (!l.spent && v.fade < 0.04) this.spend(v, l, boss)
      } else if (v.kind === 'tempest' && v.stage === 2) v.fade = clamp(1.4 - v.tick4 / 1.3, 0, 1)
      else if (!(gone && l?.due)) v.fade += ((gone ? 0 : 1) - v.fade) * (1 - Math.exp(-dt * (gone ? 9 : 6)))
      if (gone && v.fade < 0.03) {
        this.remove(v)
        continue
      }
      const u = v.shape.u
      u.uTime.value = time
      u.uAlpha.value = v.lance?.struck ? 0 : v.fade * (v.kind === 'dew' ? 0.8 : 1)
      v.tick += dt
      v.tick2 += dt
      v.tick3 += dt
      v.tick4 += dt
      switch (v.kind) {
        case 'meteor': {
          const span = Math.max(1, f.t1 - f.t0)
          const p = clamp((clock - f.t0) / span, 0, 1)
          u.uProgress.value = p
          if (v.faller) {
            // 一顆拖著長長火尾的隕石：越近越快，整個畫面跟著抖
            const e = p * p
            const q = v.faller.position.set(f.x - (1 - e) * 14, 1.6 + (1 - e) * 60, f.z + (1 - e) * 10)
            v.faller.children[0].rotation.set(time * 4, time * 2.5, 0)
            v.faller.visible = v.alive
            if (v.alive) {
              if (!v.ribbon) v.ribbon = fx.trail(3.2, 0xe03c08, 1.2, 0.42, 0)
              v.ribbon.move(q)
              while (v.tick > 0.014) {
                v.tick -= 0.014
                if (Math.random() < 0.62) vfx.sprite(LOOK.boom, q.x - 1.4 + rand(-1.2, 1.2), q.y + 6 + rand(-1, 1.5), q.z + 1 + rand(-1.2, 1.2), rand(-2, 2), rand(-9, -2), rand(-2, 2), rand(4, 5.4), rand(6, 8), rand(0.6, 0.95), FIRE.hot, FIRE.mid)
                vfx.sprite(LOOK.streak, q.x, q.y, q.z, rand(-9, 9), rand(-2, 10), rand(-9, 9), 0.3, 0.1, rand(0.4, 0.8), FIRE.spark, FIRE.mid)
                fx.spark(q.x + rand(-1, 1), q.y + rand(-1, 1), q.z + rand(-1, 1), rand(-2, 2), rand(0, 3), rand(-2, 2), 0xff7a2a, rand(0.8, 1.6), rand(0.4, 0.8), 0, 1, 2.2)
              }
              fx.rumble = Math.max(fx.rumble, p * p * p * 0.3 * nearness(fx, tmpA.set(f.x, 0, f.z), 26))
            } else if (v.ribbon) {
              v.ribbon.end()
              v.ribbon = null
            }
          }
          break
        }
        case 'verdict': {
          const l = v.lance
          const node = v.faller
          if (!l || !node) break
          const p = clamp((clock - f.t0) / Math.max(1, f.t1 - f.t0), 0, 1)
          u.uProgress.value = p
          // 槍尖離核心多遠：從門裡滑出來（越來越慢）→ 往後拉、蓄力 → 一口氣穿過去
          const drawn = clamp((p - LANCE_EMERGE) / (LANCE_DRAW - LANCE_EMERGE), 0, 1)
          const shot = clamp((p - LANCE_DRAW) / (1 - LANCE_DRAW), 0, 1)
          if (p < LANCE_EMERGE) l.d = LANCE_GATE + (LANCE_AIM - LANCE_GATE) * (1 - (1 - p / LANCE_EMERGE) ** 3)
          else if (shot <= 0) l.d = LANCE_AIM + LANCE_PULL * drawn * drawn * (3 - 2 * drawn)
          else l.d = LANCE_AIM + LANCE_PULL - (LANCE_AIM + LANCE_PULL + LANCE_THROUGH) * shot ** 2.4
          const dir = l.dir
          const tip = lanceTip.copy(l.to).addScaledVector(dir, -l.d)
          const centre = node.position.copy(tip).addScaledVector(dir, -LANCE_TIP)
          // 蓄力的時候整根在抖
          if (!l.struck && shot <= 0 && drawn > 0) centre.addScaledVector(tmpC.set(rand(-1, 1), rand(-1, 1), rand(-1, 1)), 0.11 * drawn)
          node.visible = true
          // 繞著自己的軸轉：出手之後像鑽頭一樣，插進去就停住
          if (!l.struck) l.mesh.rotation.z = p * 1.6 + shot * shot * 11
          const length = LANCE_TIP - LANCE_TAIL
          // 還在門後面的那一段不畫；貫穿之後從槍尾燒到槍尖
          const out = clamp((LANCE_GATE - l.d) / length, 0, 1)
          const show = l.struck ? v.fade : Math.min(out, clamp(v.fade * 1.7, 0, 1))
          l.u.uTime.value = time
          l.u.uShow.value = show
          if (!l.struck && clock >= f.t1 && (v.alive || l.due)) this.pierce(v, l, boss)
          // 槍桿外面那一層光：從還看得到的最後面到護手
          const rear = LANCE_TIP - length * show
          // 出手的那一瞬間才包滿：平常要看得到槍本身
          const wrap = l.struck ? Math.max(0, 1 - l.after / 0.35) : 0.16 + 0.84 * shot
          if (show > 0.02 && rear < 0 && wrap > 0.02) l.beam.set(tmpA.copy(centre).addScaledVector(dir, rear), tmpB.copy(centre).addScaledVector(dir, 1.2), 1.1 + shot * 0.7, clamp(show * 4, 0, 1) * wrap, time, fx.spill)
          else l.beam.hide()
          if (l.struck) {
            while (l.after < LANCE_STAY && l.pulses < Math.floor(l.after / LANCE_PULSE)) this.pulse(v, l, ++l.pulses, boss)
          }
          if (l.struck || !v.alive) {
            // 燒到哪，那裡就撒星芒和羽毛；還插著的時候，傷口那裡一直噴光
            const at = tmpB.copy(centre).addScaledVector(dir, rear)
            if (show < 0.98 && show > 0.03) {
              for (let i = 0; i < 2; i++) fx.spark(at.x + rand(-1, 1), at.y + rand(-1, 1), at.z + rand(-1, 1), rand(-3, 3), rand(1, 6), rand(-3, 3), Math.random() < 0.5 ? 0xffe08a : 0xffb428, rand(0.3, 0.6), rand(0.5, 1), 2, 1, 2.2)
              if (v.tick2 > 0.05) {
                v.tick2 = 0
                vfx.sprite(LOOK.petal, at.x + rand(-1, 1), at.y, at.z + rand(-1, 1), rand(-2, 2), rand(1, 4), rand(-2, 2), rand(0.34, 0.56), 0.18, rand(0.8, 1.4), LIGHT.hot, LIGHT.mid)
                vfx.sprite(LOOK.flare, at.x, at.y, at.z, 0, 0, 0, 3.4, 1.2, 0.26, LIGHT.hot, LIGHT.mid)
              }
            }
            if (l.struck && show > 0.3 && v.tick3 > 0.03) {
              v.tick3 = 0
              const q = tmpA.copy(l.to).addScaledVector(dir, rand(-4.5, 5))
              vfx.sprite(LOOK.streak, q.x, q.y, q.z, rand(-14, 14), rand(-4, 16), rand(-14, 14), 0.32, 0.1, rand(0.3, 0.6), LIGHT.spark, LIGHT.mid)
            }
            if (v.ribbon) {
              v.ribbon.end()
              v.ribbon = null
            }
            break
          }
          const warm = nearness(fx, l.to, 46) * v.fade
          this.post.dim = Math.max(this.post.dim, 0.3 * v.fade)
          this.post.tone(1.1, 1, 0.8, 0.7 * warm)
          // 槍尖穿過小法陣：那一圈炸開（滑出來的時候是輕輕一圈，出手之後是一聲爆）
          while (l.rings < LANCE_RINGS.length && l.d <= LANCE_RINGS[l.rings][0]) {
            const [d, radius] = LANCE_RINGS[l.rings++]
            const at = tmpB.copy(l.to).addScaledVector(dir, -d)
            const hard = shot > 0 ? 1 : 0.5
            fx.ring(at, radius * 0.5, radius * (1.6 + hard * 1.6), 0.4, 0xffc848, { normal: dir, width: 0.4, glow: 3 })
            if (hard === 1) fx.ring(at, radius * 0.3, radius * 2, 0.3, 0xffe9a8, { normal: dir, width: 0.25, glow: 3.2 })
            vfx.pop(at, radius * (0.5 + hard * 0.6), LIGHT, 0.24)
            vfx.sparks(at, Math.round(8 + hard * 12), 10 + hard * 10, LIGHT, 0.24, 0.2)
          }
          if (shot <= 0) {
            // 滑出來、蓄力：四面八方的光被吸到露出來的那一段槍身上，瞄準的那條線上的光點往門那邊流，地上的光往上飄
            const every = 0.016 / Math.max(0.45, fx.density)
            while (v.tick > every) {
              v.tick -= every
              const along = rand(Math.max(LANCE_TAIL, rear), LANCE_TIP)
              const a = Math.random() * 6.283
              const r = rand(6, 11)
              const sx = Math.cos(a) * r
              const sy = rand(-1, 1) * r
              const sz = Math.sin(a) * r
              const life = rand(0.2, 0.34)
              vfx.sprite(DRAWN, centre.x + dir.x * along + sx, centre.y + dir.y * along + sy, centre.z + dir.z * along + sz, -sx / life, -sy / life, -sz / life, 0.3, 0.1, life, LIGHT.spark, LIGHT.mid)
            }
            if (v.tick2 > 0.06) {
              v.tick2 = 0
              const k = rand(1, Math.max(2, l.d - 1))
              vfx.sprite(LOOK.flare, l.to.x - dir.x * k, l.to.y - dir.y * k, l.to.z - dir.z * k, -dir.x * 14, -dir.y * 14, -dir.z * 14, rand(0.8, 1.5), 0.3, rand(0.3, 0.5), LIGHT.hot, LIGHT.mid)
              const a = Math.random() * 6.283
              fx.spark(f.x + Math.cos(a) * rand(6, f.r), 0.2, f.z + Math.sin(a) * rand(6, f.r), 0, rand(4, 9), 0, 0xffd070, rand(0.2, 0.4), rand(0.6, 1), -2, 0.3, 2)
            }
            if (drawn > 0 && v.tick3 > 0.11) {
              // 蓄力：一圈一圈的光往槍尖縮，槍尖那一點越來越亮
              v.tick3 = 0
              fx.ring(tip, 6.5, 1, 0.26, 0xffd070, { normal: dir, width: 0.22, glow: 2.6 + drawn })
              vfx.sprite(LOOK.flare, tip.x, tip.y, tip.z, 0, 0, 0, 2 + drawn * 3, 1, 0.2, LIGHT.hot, LIGHT.mid)
            }
            fx.rumble = Math.max(fx.rumble, (0.06 + 0.14 * drawn) * nearness(fx, l.to, 30))
            break
          }
          // 出手：門炸開，後面拖一條光、甩出一絲一絲的星芒
          if (!l.loosed) this.loose(l)
          if (!v.ribbon) v.ribbon = fx.trail(2.8, 0xff9a18, 1.4, 0.3, 0.15)
          v.ribbon.move(tmpA.copy(centre).addScaledVector(dir, 2))
          while (v.tick > 0.01) {
            v.tick -= 0.01
            const q = tmpB.copy(centre).addScaledVector(dir, rand(Math.max(LANCE_TAIL, rear), 6))
            vfx.sprite(LOOK.streak, q.x + rand(-1.8, 1.8), q.y + rand(-1.8, 1.8), q.z + rand(-1.8, 1.8), -dir.x * rand(10, 30) + rand(-5, 5), -dir.y * rand(10, 30) + rand(-5, 5), -dir.z * rand(10, 30) + rand(-5, 5), 0.34, 0.1, rand(0.3, 0.6), LIGHT.spark, LIGHT.mid)
            vfx.sprite(LOOK.flare, q.x + rand(-1, 1), q.y + rand(-1, 1), q.z + rand(-1, 1), 0, 0, 0, rand(1.6, 2.8), 0.5, rand(0.2, 0.34), LIGHT.hot, LIGHT.mid)
          }
          fx.rumble = Math.max(fx.rumble, (0.2 + shot * 0.3) * nearness(fx, l.to, 30))
          break
        }
        case 'fire': {
          // 火海：一片有高有低的火舌（中間的最高），黑煙和火星往上竄，火光照亮地面
          const every = 0.016 / Math.max(0.45, fx.density)
          while (v.tick > every) {
            v.tick -= every
            const a = Math.random() * Math.PI * 2
            const d = Math.sqrt(Math.random())
            const k = (1 - d) * v.fade
            vfx.sprite(LOOK.flame, f.x + Math.cos(a) * d * f.r, 0.05, f.z + Math.sin(a) * d * f.r, rand(-0.4, 0.4), rand(1.5, 4), rand(-0.4, 0.4), (rand(1.1, 1.7) + k * 0.9) * v.fade, (rand(1.8, 2.7) + k * 1.5) * v.fade, rand(0.45, 0.85), FIRE.hot, FIRE.mid)
            if (Math.random() < 0.35) fx.spark(f.x + Math.cos(a) * d * f.r, 0.1, f.z + Math.sin(a) * d * f.r, rand(-0.5, 0.5), rand(2.5, 6), rand(-0.5, 0.5), Math.random() < 0.3 ? 0xffd070 : 0xff5a1a, rand(0.5, 1.2), rand(0.35, 0.8), -1.5, 1, 1.9 * v.fade)
          }
          if (v.tick2 > 0.2) {
            v.tick2 = 0
            const a = Math.random() * Math.PI * 2
            const d = Math.sqrt(Math.random()) * f.r * 0.8
            vfx.sprite(LOOK.smoke, f.x + Math.cos(a) * d, 2.6, f.z + Math.sin(a) * d, rand(-0.5, 0.5), rand(2, 3.2), rand(-0.5, 0.5), 1.6, 3.8, rand(1.2, 1.8), SMOKE.hot, SMOKE.dark)
            for (let i = 0; i < 3; i++) {
              const b = Math.random() * Math.PI * 2
              const e = Math.sqrt(Math.random()) * f.r
              vfx.sprite(LOOK.ember, f.x + Math.cos(b) * e, 0.5, f.z + Math.sin(b) * e, rand(-1, 1), rand(3, 7), rand(-1, 1), 0.24, 0.1, rand(0.8, 1.5), FIRE.spark, FIRE.mid)
            }
            vfx.decal('glow', f.x, f.z, f.r * 1.4, 0.5, FIRE.mid, FIRE.mid, { alpha: 0.45 * v.fade, pop: false })
            fx.light(tmpA.set(f.x, 2, f.z), 0xff6a20, 130 * v.fade, 0.4, 26)
            if (v.alive) this.audio.blaze(tmpA, String(f.id), 0.6)
          }
          break
        }
        case 'inferno': {
          this.inferno(v, clock, time, boss)
          this.dragons(v, dt, time)
          break
        }
        case 'tornado': {
          this.dragons(v, dt, time)
          // 火漏斗本身在 vfx.ts；這裡是風聲、地面的震動、捲到巨像時身上竄出來的火
          const at = tmpA.set(f.x, 2, f.z)
          const near = nearness(fx, at, 22)
          fx.rumble = Math.max(fx.rumble, 0.16 * near * v.fade)
          this.post.dim = Math.max(this.post.dim, 0.22 * v.fade)
          // 整個畫面被火光染成暖色
          this.post.tone(1.14, 0.93, 0.74, 0.7 * nearness(fx, at, 46) * v.fade)
          if (v.tick2 > 0.5 && v.alive) {
            v.tick2 = 0
            this.audio.twister(at, String(f.id))
            if (boss && Math.hypot(f.x - boss.core.x, f.z - boss.core.z) < f.r + 7) {
              const p = boss.randomPoint(tmpB)
              vfx.flames(p, 7, 1.7, FIRE, 1.2, 6, 0.6)
              vfx.sparks(p, 6, 10, FIRE, 0.22, 0.5)
              boss.flash(0.3)
            }
          }
          break
        }
        case 'dome': {
          if (v.shell) {
            const su = v.shell.u
            su.uTime.value = time
            su.uShow.value = clamp((clock - f.t0) / 850, 0, 1)
            su.uBreak.value = v.alive ? 0 : 1 - v.fade
          }
          if (Math.random() < 0.4) {
            const a = Math.random() * Math.PI * 2
            fx.spark(f.x + Math.cos(a) * f.r, rand(0, 3), f.z + Math.sin(a) * f.r, 0, rand(0.5, 1.5), 0, 0xbff4ff, rand(0.15, 0.3), 1, 0, 0, 1.8)
          }
          if (v.tick2 > 0.35) {
            v.tick2 = 0
            const a = Math.random() * Math.PI * 2
            vfx.sprite(LOOK.mist, f.x + Math.cos(a) * f.r, 0.5, f.z + Math.sin(a) * f.r, 0, 0.5, 0, 1.6, 3, 1.4, STEAM.hot, FROST.mid)
            vfx.sprite(LOOK.flare, f.x + Math.cos(a + 2) * f.r, rand(0.5, 3.5), f.z + Math.sin(a + 2) * f.r, 0, 0, 0, 0.9, 0.3, 0.3, FROST.hot, FROST.mid)
          }
          break
        }
        case 'blizzard': {
          this.swords(v, clock, dt, time, boss)
          if (clock < this.calm) break
          // 收掉之後（插滿冰劍的樣子留著的那一下）風雪就停了
          if (clock < f.t1) {
            // 繞著 boss 轉的風雪：雪花、橫著飛的雪絲、一層一層的雪幕；冰晶不時在巨像身上炸開
            const n = Math.ceil(6 * fx.density)
            const speed = 13
            for (let i = 0; i < n; i++) {
              const a = Math.random() * Math.PI * 2
              const r = rand(4, f.r)
              fx.spark(f.x + Math.cos(a) * r, rand(0.3, 17), f.z + Math.sin(a) * r, -Math.sin(a) * speed, rand(-2, 0.5), Math.cos(a) * speed, Math.random() < 0.5 ? 0xffffff : 0x9fe6ff, rand(0.18, 0.4), rand(0.5, 1), 0, 0.4, 1.7 * v.fade)
            }
            const every = 0.012 / Math.max(0.45, fx.density)
            while (v.tick > every) {
              v.tick -= every
              const a = Math.random() * Math.PI * 2
              const r = rand(6, f.r + 2)
              const w = 24 - r * 0.6
              vfx.sprite(SNOW, f.x + Math.cos(a) * r, rand(0.5, 21), f.z + Math.sin(a) * r, -Math.sin(a) * w, rand(-4, 0), Math.cos(a) * w, rand(0.22, 0.4), 0.1, rand(0.4, 0.8), FROST.hot, FROST.mid)
              if (Math.random() < 0.05) vfx.sprite(LOOK.mist, f.x + Math.cos(a) * r, rand(0.5, 10), f.z + Math.sin(a) * r, -Math.sin(a) * 9, 0, Math.cos(a) * 9, 2.6, 5, rand(0.9, 1.4), FROST.hot, FROST.mid)
              if (Math.random() < 0.12) vfx.sprite(LOOK.shard, f.x + Math.cos(a) * r, rand(8, 20), f.z + Math.sin(a) * r, -Math.sin(a) * 12, rand(-9, -4), Math.cos(a) * 12, rand(0.3, 0.6), 0.2, rand(0.7, 1.1), FROST.hot, FROST.mid)
            }
            if (v.tick2 > 0.4 && v.alive) {
              v.tick2 = 0
              this.audio.blizzard(tmpA.set(f.x, 6, f.z), String(f.id))
              // 兩層反方向捲的雪牆
              vfx.pillar(tmpA.set(f.x, 0, f.z), { r0: f.r * 0.95, r1: f.r * 1.08, h0: 22, h1: 27, life: 1.1, pal: SNOWALL, pow: 1.5, rag: 1, cut: 0.48, tile: [3, 1], scroll: [1.5, 0.3], top: 1.4, ends: [0.03, 0.7], alpha: 0.62 * v.fade, fadeIn: 0.3, fadePow: 1 })
              vfx.pillar(tmpA, { r0: f.r * 0.5, r1: f.r * 0.62, h0: 16, h1: 22, life: 1.1, pal: FROST, pow: 1.2, rag: 1, cut: 0.6, tile: [2, 0.7], scroll: [1.9, 0.6], top: 2.1, ends: [0.03, 0.7], alpha: 0.4 * v.fade, fadeIn: 0.3, fadePow: 1, crisp: 1 })
              if (boss) {
                const at = boss.randomPoint(tmpA)
                vfx.frost(at, 2.4, { ground: false, spikes: 9, hold: 0.7 })
                boss.flash(0.3)
              }
              // 地上不停竄出一叢一叢的冰晶；自己就站在裡面的話，避開腳邊（不然整個畫面都是冰）
              const clear = (x: number, z: number) => Math.hypot(x - fx.listener.x, z - fx.listener.z) > 8
              const a = Math.random() * Math.PI * 2
              const r = rand(5.5, f.r - 1)
              tmpB.set(f.x + Math.cos(a) * r, 0.1, f.z + Math.sin(a) * r)
              if (clear(tmpB.x, tmpB.z)) vfx.frost(tmpB, rand(1.9, 2.7), { ground: true, spikes: 7, hold: 1.3 })
              // 天上掉下來的冰錐：插進地裡、碎掉
              const b2 = Math.random() * Math.PI * 2
              const r2 = rand(9, f.r + 3)
              const ix = f.x + Math.cos(b2) * r2
              const iz = f.z + Math.sin(b2) * r2
              if (clear(ix, iz)) {
                vfx.spike(ICE, tmpC.set(ix, 17, iz), DOWN, 17, 1.5, 0, 0.16, 0.3)
                vfx.later(0.15, () => {
                  const hit = new Vector3(ix, 0.1, iz)
                  vfx.frost(hit, 3, { ground: true, spikes: 10, hold: 0.9 })
                  fx.debris(hit, 5, 8, { color: 0xcfeeff, size: 0.9 })
                })
              }
            }
          }
          this.post.dim = Math.max(this.post.dim, 0.42 * v.fade)
          this.post.tone(0.78, 0.92, 1.12, v.fade)
          // 人在暴風雪附近：畫面邊緣結霜
          const d = Math.hypot(fx.listener.x - f.x, fx.listener.z - f.z)
          this.post.frost = Math.max(this.post.frost, v.fade * 0.6 * clamp(1 - (d - f.r * 0.7) / 12, 0, 1))
          break
        }
        case 'tempest': {
          this.tempest(v, clock, dt, time, boss)
          break
        }
        case 'heal': {
          if (v.lotus) {
            v.lotus.u.uTime.value = time
            v.lotus.u.uOpen.value = clamp((clock - f.t0) / 1100, 0, 1)
            // 開的那一下最亮，之後淡下來
            v.lotus.u.uAlpha.value = v.fade * (0.62 + 0.75 * Math.exp(-Math.max(0, clock - f.t0 - 700) / 900))
            v.lotus.mesh.rotation.y = time * 0.12
          }
          for (let i = 0; i < 2; i++) {
            const a = Math.random() * Math.PI * 2
            const r = Math.sqrt(Math.random()) * f.r
            fx.spark(f.x + Math.cos(a) * r, 0.1, f.z + Math.sin(a) * r, 0, rand(1, 2.4), 0, Math.random() < 0.5 ? 0x30f070 : 0xffc040, rand(0.15, 0.35), rand(0.9, 1.5), 0, 0.2, 1.5 * v.fade)
          }
          if (v.tick2 > 0.12) {
            v.tick2 = 0
            const a = Math.random() * Math.PI * 2
            const r = Math.sqrt(Math.random()) * f.r
            vfx.sprite(LOOK.petal, f.x + Math.cos(a) * r, 0.2, f.z + Math.sin(a) * r, rand(-0.4, 0.4), rand(1.5, 3.5), rand(-0.4, 0.4), rand(0.28, 0.46), 0.18, rand(1.1, 1.8), HEAL.hot, HEAL.mid)
          }
          if (v.tick3 > 1 && v.alive) {
            // 每秒一圈光從中心盪出去，外圍一道往上飄的光牆
            v.tick3 = 0
            vfx.pillar(tmpA.set(f.x, 0, f.z), { r0: f.r * 0.97, r1: f.r, h0: 5, h1: 8, life: 1.5, pal: HEAL, pow: 0.6, rag: 1, cut: 0.5, tile: [5, 1], scroll: [0.08, 0.7], ends: [0, 0.9], alpha: 0.34 * v.fade, fadeIn: 0.3, fadePow: 1 })
            // 陣裡每秒降下一道細細的聖光
            const ha = Math.random() * Math.PI * 2
            const hr = Math.sqrt(Math.random()) * f.r * 0.8
            vfx.pillar(tmpB.set(f.x + Math.cos(ha) * hr, 0, f.z + Math.sin(ha) * hr), { r0: 0.5, r1: 1, h0: 40, h1: 40, life: 0.9, pal: HEAL, pow: 1.6, rag: 0.6, cut: 0.36, tile: [2, 1.4], scroll: [0.1, 3], ends: [0, 0.5], alpha: 0.42 * v.fade, fadeIn: 0.15, fadePow: 1.4 })
            fx.ring(tmpA.set(f.x, 0.2, f.z), 0.5, f.r, 0.8, 0x20e060, { width: 0.3, glow: 1.5 })
            vfx.glints(tmpA.setY(1.4), 5, f.r * 0.8, HEAL, 0.8)
          }
          break
        }
        case 'dew': {
          const orb = v.meshes[0]
          orb.position.y = 1.1 + Math.sin(time * 2.4 + f.id) * 0.18
          orb.scale.setScalar(0.34 * v.fade * (1 + 0.12 * Math.sin(time * 5)))
          if (Math.random() < 0.3) fx.spark(f.x + rand(-0.4, 0.4), orb.position.y + rand(-0.3, 0.3), f.z + rand(-0.4, 0.4), 0, rand(0.4, 1.2), 0, 0xbff8ff, rand(0.12, 0.25), 0.9, 0, 0, 2)
          if (v.tick2 > 0.5) {
            v.tick2 = 0
            vfx.sprite(LOOK.flare, f.x, orb.position.y, f.z, 0, 0, 0, 1.6, 0.6, 0.4, HEAL.hot, FROST.mid)
          }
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
  material: ShaderMaterial
  /** 水晶現在的顏色（`material` 用的就是這一個） */
  glow: Color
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
  private readonly vfx: Vfx
  private readonly post: Post
  private readonly audio: RaidAudio
  private readonly kit: Kit
  private readonly live = new Map<number, AddVis>()
  private readonly color = 0xff5ad8

  constructor(scene: Scene, tele: Tele, fx: Fx, vfx: Vfx, post: Post, audio: RaidAudio) {
    this.scene = scene
    this.tele = tele
    this.fx = fx
    this.vfx = vfx
    this.post = post
    this.audio = audio
    this.kit = new Kit(fx)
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
    const glow = new Color(this.color)
    const material = jewel(glow, 0.5, 2.5, 7.5)
    const crystal = new Mesh(this.kit.gem, material)
    crystal.scale.set(1.05, 1.9, 1.05)
    crystal.position.y = 1.9
    const core = new Mesh(this.kit.gem, new MeshBasicMaterial({ color: 0x1a0a22 }))
    core.scale.setScalar(0.55)
    crystal.add(core)
    const bar = new Mesh(this.kit.bar, healthBar(this.color))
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
    // 從地裡破土而出：一道光柱、地面裂開
    this.fx.burst(tmpA.set(add.x, 0.4, add.z), 18, this.color, { speed: 6, up: 5, gravity: 8, life: 0.8 })
    this.vfx.pillar(tmpA.set(add.x, 0, add.z), { r0: 0.8, r1: 1.8, h0: 8, h1: 22, life: 0.7, pal: SHARD, pow: 1.6, rag: 0.7, scroll: [0.2, 3], ends: [0, 0.5], alpha: 0.7 })
    this.vfx.decal('crack', add.x, add.z, 3.4, 8, SHARD.mid, SHARD.dark, { sides: 6, heat: 1.4 })
    this.vfx.pop(tmpA.setY(0.3), 4.5, SHARD, 0.36)
    this.fx.debris(tmpA, 8, 7, { size: 0.9 })
    return { add, group, crystal, material, glow, bar, shape, tether, hp: add.hp, hurt: 0 }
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
    this.vfx.blast(at, 2.3, SHARD, { ground: false, smoke: false, pillar: false, shake: 0.22 })
    this.fx.burst(at, 30, 0xffffff, { speed: 12, size: 0.3, life: 0.9, gravity: 16, drag: 1 })
    this.fx.debris(at, 14, 11, { color: 0xff8ae6, size: 0.9 })
    for (let i = 0; i < 16; i++) this.vfx.sprite(LOOK.shard, at.x, at.y + rand(-1, 1), at.z, rand(-10, 10), rand(0, 12), rand(-10, 10), rand(0.25, 0.5), 0.1, rand(0.6, 1.1), SHARD.hot, SHARD.mid)
    this.vfx.glints(at, 6, 2.4, SHARD, 0.9)
    this.audio.crystal(at)
    this.remove(v)
  }

  /** 時間到爆炸了：炸開，一團光飛回 boss 身上 */
  boom(ids: number[], boss: Body | null) {
    for (const id of ids) {
      const v = this.live.get(id)
      if (!v) continue
      const at = tmpA.set(v.add.x, 1.9, v.add.z)
      this.vfx.blast(at, 4.4, SHARD, { ground: true, shake: 0.5 })
      this.fx.ring(tmpB.set(v.add.x, 0.3, v.add.z), 1, 14, 0.6, this.color, { width: 0.3 })
      this.post.glare(this.color, 0.14 * nearness(this.fx, at, 24))
      if (boss) {
        this.fx.bolt(at, boss.core, 0x8dffa0, { width: 0.3, life: 0.55, jag: 1.4, fork: 2, glow: 3 })
        this.vfx.pop(boss.core, 7.5, HEAL, 0.4)
      }
      this.audio.boom(at, 1.8, 'shard')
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

  update(clock: number, dt: number, time: number, camera: Camera, boss: Body | null) {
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
      v.glow.setHex(this.color).multiplyScalar(1.3 + pulse * (0.6 + (1 - left) * 2.2) + v.hurt * 3)
      v.bar.quaternion.copy(camera.quaternion)
      ;(v.bar.material as ShaderMaterial).uniforms.uFill.value = clamp(v.hp / a.maxHp, 0, 1)
      v.shape.u.uTime.value = time
      v.shape.u.uProgress.value = 1 - left
      v.shape.u.uAlpha.value = born * 0.8
      if (boss) v.tether.set(tmpA.set(a.x, v.crystal.position.y, a.z), boss.core, 0.1 + (1 - left) * 0.12, born * (0.25 + 0.35 * pulse), time, this.fx.spill)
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
