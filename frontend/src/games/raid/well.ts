// 星井：祭壇中間破了一個洞，底下是兩條星河捲在一起。井緣一圈二十八宿，一半紅、一半藍。
import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  CircleGeometry,
  Color,
  DoubleSide,
  Group,
  LatheGeometry,
  Mesh,
  OctahedronGeometry,
  CylinderGeometry,
  ShaderMaterial,
  TorusGeometry,
  Vector2,
  type MeshStandardMaterial,
  type Texture,
} from 'three'
import type { StoneMaps } from './stone'
import { KIND, twinLook, twinMaterial, type TwinLook } from './twinmat'
import { twinModel } from './twinmodel'

/** 井口半徑；井緣最外面到 8.5（`spec.ts` 的 `BOSS_BLOCK`），人走不進去 */
export const WELL = 6.9
/** 本體的材質是照人的大小做的：先縮小做，再整個放大 */
export const SIZE = 12
const TAU = Math.PI * 2

export type Part = { geometry: BufferGeometry; tint: [number, number, number, number]; look: [number, number, number, number] }

/** 幾塊合成一個網格，料寫在頂點上 */
export function join(parts: Part[]): BufferGeometry {
  const flat = parts.map((p) => (p.geometry.index ? p.geometry.toNonIndexed() : p.geometry))
  const n = flat.reduce((s, g) => s + g.getAttribute('position').count, 0)
  const position = new Float32Array(n * 3)
  const normal = new Float32Array(n * 3)
  const tint = new Uint8Array(n * 4)
  const look = new Uint8Array(n * 4)
  let at = 0
  flat.forEach((g, i) => {
    const p = g.getAttribute('position')
    position.set(p.array as Float32Array, at * 3)
    normal.set(g.getAttribute('normal').array as Float32Array, at * 3)
    for (let k = 0; k < p.count; k++) {
      tint.set(parts[i].tint, (at + k) * 4)
      look.set(parts[i].look, (at + k) * 4)
    }
    at += p.count
    parts[i].geometry.dispose()
    g.dispose()
  })
  const out = new BufferGeometry()
  out.setAttribute('position', new BufferAttribute(position, 3))
  out.setAttribute('normal', new BufferAttribute(normal, 3))
  out.setAttribute('uv', new BufferAttribute(new Float32Array(n * 2), 2))
  out.setAttribute('tint', new BufferAttribute(tint, 4, true))
  out.setAttribute('look', new BufferAttribute(look, 4))
  return out
}

const swirlVertex = /* glsl */ `
  varying vec3 vW;
  void main() {
    vec4 w = modelMatrix * vec4( position, 1.0 );
    vW = w.xyz;
    gl_Position = projectionMatrix * viewMatrix * w;
  }
`
// 井裡的漩渦：一臂紅、一臂藍。照看的方向往下找到真的深度，所以從旁邊看有立體感
const swirlFragment = /* glsl */ `
  uniform sampler2D tDetail;
  uniform sampler2D tCracks;
  uniform float uTime;
  uniform float uFire;
  uniform float uIce;
  uniform float uTurn;
  uniform float uPower;
  varying vec3 vW;
  const float R = ${(WELL - 0.1).toFixed(2)};
  void main() {
    vec3 d = normalize( vW - cameraPosition );
    float slope = 1.0 / max( -d.y, 0.1 );
    float h = 1.1;
    vec2 q = vW.xz;
    float r = 0.0;
    for ( int i = 0; i < 4; i++ ) {
      q = vW.xz + d.xz * h * slope;
      r = length( q ) / R;
      h = 0.9 + 4.6 * pow( max( 0.0, 1.0 - r ), 2.0 );
    }
    float wall = smoothstep( 0.98, 1.04, r );
    float m = length( q );
    float a = atan( q.y, q.x ) + log( m + 0.4 ) * 2.6 - uTime * 0.5;
    vec2 s = vec2( cos( a ), sin( a ) );
    float n1 = texture2D( tDetail, s * 0.42 + m * 0.05 ).b;
    float n2 = texture2D( tDetail, s * 1.1 + m * 0.11 + 0.4 ).b;
    float cloud = smoothstep( 0.36, 0.74, n1 * 0.72 + n2 * 0.34 );
    float arm = cos( a + uTurn ) * 0.5 + 0.5;
    vec3 warm = mix( vec3( 0.3, 0.015, 0.015 ), vec3( 1.0, 0.42, 0.12 ), cloud ) * uFire;
    vec3 cold = mix( vec3( 0.01, 0.03, 0.3 ), vec3( 0.25, 0.65, 1.0 ), cloud ) * uIce;
    vec3 c = mix( cold, warm, smoothstep( 0.3, 0.7, arm + n2 * 0.3 - 0.15 ) );
    vec4 pit = texture2D( tCracks, q * 0.16 );
    float star = smoothstep( 0.4, 0.95, pit.a ) * 6.0;
    float core = pow( smoothstep( 3.4, 0.0, m ), 2.0 ) * 2.0;
    vec3 light = c * ( 0.22 + cloud * 1.7 + core ) + mix( cold, warm, 0.5 ) * star + core * 0.12;
    // 井壁：越深越暗，被底下的光照亮一點
    vec3 side = mix( cold, warm, 0.5 ) * 0.1;
    gl_FragColor = vec4( mix( light * smoothstep( 1.0, 0.8, r ), side, wall ) * uPower, 1.0 );
  }
`
const hazeVertex = /* glsl */ `
  varying vec3 vP;
  varying vec3 vN;
  varying vec3 vV;
  void main() {
    vP = position;
    vec4 mv = modelViewMatrix * vec4( position, 1.0 );
    vN = normalMatrix * normal;
    vV = -mv.xyz;
    gl_Position = projectionMatrix * mv;
  }
`
const hazeFragment = /* glsl */ `
  uniform sampler2D tDetail;
  uniform float uTime;
  uniform float uFire;
  uniform float uIce;
  uniform float uPower;
  varying vec3 vP;
  varying vec3 vN;
  varying vec3 vV;
  void main() {
    float a = atan( vP.x, vP.z );
    float n = texture2D( tDetail, vec2( a * 0.4775, vP.y * 0.035 - uTime * 0.05 ) ).b * 0.6 + texture2D( tDetail, vec2( a * 0.9549 + 0.3, vP.y * 0.07 - uTime * 0.11 ) ).b * 0.4;
    float fade = exp( -vP.y * 0.34 ) * smoothstep( 0.0, 0.6, vP.y );
    float face = abs( dot( normalize( vN ), normalize( vV ) ) );
    float side = vP.x / length( vP.xz );
    vec3 c = mix( vec3( 1.0, 0.3, 0.08 ) * uFire, vec3( 0.16, 0.5, 1.0 ) * uIce, smoothstep( -0.35, 0.35, side ) );
    gl_FragColor = vec4( c * smoothstep( 0.4, 0.75, n ) * fade * ( 0.25 + 0.75 * face ) * 0.27 * uPower, 1.0 );
  }
`

export class Well {
  readonly group = new Group()
  /** 井緣的材質：燈架也用這一份（`twinzones.ts`） */
  readonly material: MeshStandardMaterial
  private readonly look: TwinLook
  private readonly swirl: ShaderMaterial
  private readonly haze: ShaderMaterial
  private readonly trash: { dispose(): void }[] = []
  private readonly glow: { fire: number; ice: number; power: number } = { fire: 0, ice: 0, power: 0 }

  constructor(maps: StoneMaps, fine: boolean) {
    const s = 1 / SIZE
    const turns = fine ? 128 : 72
    const parts: Part[] = []
    const stone: Part['look'] = [KIND.stone, 0.36 * 255, 0.7 * 255, 0]
    const rim = [[-0.4, 0], [-0.34, 0.22], [-0.2, 0.42], [0.05, 0.6], [0.4, 0.66], [0.55, 0.52], [0.95, 0.46], [1.08, 0.24], [1.48, 0.18], [1.58, -0.05]]
    parts.push({ geometry: new LatheGeometry(rim.map(([r, y]) => new Vector2((WELL + r) * s, y * s)), turns), tint: [58, 56, 74, 255], look: stone })
    const gold: Part['look'] = [KIND.metal, 0.24 * 255, 0, 0]
    for (const [r, y, w] of [[0.06, 0.64, 0.055], [0.48, 0.6, 0.045], [1.02, 0.38, 0.05], [1.53, 0.1, 0.05]]) {
      const ring = new TorusGeometry((WELL + r) * s, w * s, 6, turns)
      ring.rotateX(Math.PI / 2)
      ring.translate(0, y * s, 0)
      parts.push({ geometry: ring, tint: [236, 176, 92, 235], look: gold })
    }
    // 二十八宿：每一宿一塊金座、一顆星
    for (let i = 0; i < 28; i++) {
      const a = ((i + 0.5) / 28) * TAU
      const put = (g: BufferGeometry, y: number) => {
        g.rotateY(a)
        return g.translate(Math.sin(a) * (WELL + 0.76) * s, y * s, Math.cos(a) * (WELL + 0.76) * s)
      }
      const seat = new CylinderGeometry(0.19 * s, 0.24 * s, 0.12 * s, 6)
      parts.push({ geometry: put(seat, 0.52), tint: [236, 176, 92, 220], look: gold })
      const gem = new OctahedronGeometry(0.1 * s)
      gem.scale(1, 1.9, 1)
      const warm = Math.sin(a) < 0
      parts.push({ geometry: put(gem, 0.72), tint: warm ? [255, 118, 44, 255] : [96, 170, 255, 255], look: [KIND.glow, (3.2 / 8) * 255, 0, 0] })
    }
    const model = twinModel('shen')
    this.look = twinLook('shen', model.map, maps, null as unknown as Texture, null as unknown as Texture)
    this.look.uVeinColor.value = new Color(0.95, 0.66, 0.3)
    this.look.uCrackColor.value = new Color(0.9, 0.55, 0.4)
    this.look.uCrack.value = 0.12
    this.look.uFill.value.setRGB(0.5, 0.48, 0.6)
    this.material = twinMaterial(this.look, 'body', fine)
    const ring = new Mesh(join(parts), this.material)
    ring.scale.setScalar(SIZE)
    ring.receiveShadow = true
    ring.castShadow = false
    this.group.add(ring)

    this.swirl = new ShaderMaterial({
      vertexShader: swirlVertex,
      fragmentShader: swirlFragment,
      uniforms: { tDetail: { value: maps.detail }, tCracks: { value: maps.cracks }, uTime: { value: 0 }, uFire: { value: 1 }, uIce: { value: 1 }, uTurn: { value: 0 }, uPower: { value: 1 } },
    })
    const disc = new Mesh(new CircleGeometry(WELL - 0.1, 64), this.swirl)
    disc.rotation.x = -Math.PI / 2
    disc.position.y = 0.07
    this.group.add(disc)
    this.haze = new ShaderMaterial({
      vertexShader: hazeVertex,
      fragmentShader: hazeFragment,
      uniforms: { tDetail: { value: maps.detail }, uTime: { value: 0 }, uFire: { value: 1 }, uIce: { value: 1 }, uPower: { value: 1 } },
      blending: AdditiveBlending,
      transparent: true,
      depthWrite: false,
      side: DoubleSide,
    })
    const smoke = new Mesh(new CylinderGeometry(WELL + 0.5, WELL - 0.35, 11, 64, 1, true).translate(0, 5.6, 0), this.haze)
    smoke.renderOrder = 2
    this.group.add(smoke)
    this.trash.push(ring.geometry, this.material, disc.geometry, this.swirl, smoke.geometry, this.haze)
  }

  /** `fire`、`ice` 是兩條星河各多亮，`power` 是整口井 */
  update(dt: number, time: number, fire: number, ice: number, power: number) {
    const k = 1 - Math.exp(-dt * 1.6)
    const g = this.glow
    g.fire += (fire - g.fire) * k
    g.ice += (ice - g.ice) * k
    g.power += (power - g.power) * k
    for (const m of [this.swirl, this.haze]) {
      m.uniforms.uTime.value = time
      m.uniforms.uFire.value = g.fire
      m.uniforms.uIce.value = g.ice
      m.uniforms.uPower.value = g.power
    }
    this.look.uTime.value = time
  }

  wear(maps: StoneMaps) {
    for (const u of [this.look, this.swirl.uniforms, this.haze.uniforms]) {
      if (u.tDetail) u.tDetail.value = maps.detail
      if (u.tCracks) u.tCracks.value = maps.cracks
    }
  }

  dispose() {
    for (const d of this.trash) d.dispose()
    this.group.removeFromParent()
  }
}
