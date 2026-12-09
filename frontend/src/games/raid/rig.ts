// 法師的模型和動作。模型用基本形狀拼出來（大帽子、斗篷、長袍、法杖上浮著一顆水晶），
// 動作全部照當下的狀態算（跑步、跳躍、衝刺、各種施法姿勢、蓄力、被打、倒下、救人），不用事先做好的動畫檔。
import {
  AdditiveBlending,
  BoxGeometry,
  BufferGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  IcosahedronGeometry,
  LatheGeometry,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  OctahedronGeometry,
  PlaneGeometry,
  ShaderMaterial,
  SphereGeometry,
  TorusGeometry,
  Vector2,
  Vector3,
  type Material,
  type Object3D,
} from 'three'
import { clamp, wrapAngle, type HeroBody } from './online'
import { CLASSES, type ClassId, type SpellDef } from './spec'

type Pose = SpellDef['pose']

/** 每種施法動作播多久（秒） */
const POSE_TIME: Record<Pose, number> = { thrust: 0.38, rapid: 0.22, raise: 0.7, sweep: 0.55, float: 1.1, lance: 0.6 }

/** 讓角色的輪廓在暗的場景裡亮一圈（背光也看得清楚） */
export function rim(material: MeshStandardMaterial, color: number | Color, power = 1) {
  // 傳 Color 進來的話直接用那一個（之後改它的值，輪廓光就跟著變）
  const value = typeof color === 'number' ? new Color(color).multiplyScalar(power) : color
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uRim = { value }
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uRim;')
      .replace(
        '#include <emissivemap_fragment>',
        '#include <emissivemap_fragment>\ntotalEmissiveRadiance += uRim * pow( 1.0 - clamp( dot( normalize( vViewPosition ), normal ), 0.0, 1.0 ), 2.4 );',
      )
  }
}

// 護盾：一顆一片一片切面拼起來的晶殼（圓滑的球殼看起來像肥皂泡）。切面的稜線是亮的，每一片各自一明一滅
const shieldVertex = /* glsl */ `
  attribute vec3 bary;
  attribute float face;
  varying vec3 vN;
  varying vec3 vV;
  varying vec3 vB;
  varying float vF;
  void main() {
    vN = normalize( normalMatrix * normal );
    vec4 mv = modelViewMatrix * vec4( position, 1.0 );
    vV = normalize( -mv.xyz );
    vB = bary;
    vF = face;
    gl_Position = projectionMatrix * mv;
  }
`
const shieldFragment = /* glsl */ `
  uniform vec3 uColor;
  uniform float uAlpha;
  uniform float uTime;
  varying vec3 vN;
  varying vec3 vV;
  varying vec3 vB;
  varying float vF;
  void main() {
    float f = pow( clamp( 1.0 - abs( dot( normalize( vN ), normalize( vV ) ) ), 0.0, 1.0 ), 2.0 );
    float e = min( vB.x, min( vB.y, vB.z ) );
    float line = 1.0 - smoothstep( 0.0, fwidth( e ) * 1.5 + 0.012, e );
    float blink = pow( 0.5 + 0.5 * sin( uTime * 2.6 + vF * 6.2832 ), 4.0 );
    float a = line * ( 0.22 + 0.78 * f ) * 0.85 + ( 0.03 + 0.3 * blink ) * ( 0.25 + 0.75 * f );
    // 背面那一半淡一點：前後兩層稜線疊在一起太花
    if ( ! gl_FrontFacing ) a *= 0.35;
    gl_FragColor = vec4( uColor, a * uAlpha );
  }
`

/** 斗篷、圍巾：一塊從上緣掛著的布，照速度往後飄 */
class Cloth {
  readonly mesh: Mesh
  private readonly base: Float32Array
  private readonly rows: number
  private readonly cols: number
  private readonly length: number

  constructor(width: number, length: number, material: Material, cols = 3, rows = 5) {
    const geometry = new PlaneGeometry(width, length, cols, rows)
    geometry.translate(0, -length / 2, 0)
    this.base = Float32Array.from(geometry.getAttribute('position').array)
    this.rows = rows
    this.cols = cols
    this.length = length
    this.mesh = new Mesh(geometry, material)
    this.mesh.castShadow = true
  }

  /** `flow` 0～1 往後飄多少，`lift` 往上掀多少 */
  update(time: number, flow: number, lift: number) {
    const p = this.mesh.geometry.getAttribute('position')
    const base = this.base
    for (let r = 0; r <= this.rows; r++) {
      const t = r / this.rows
      for (let c = 0; c <= this.cols; c++) {
        const i = r * (this.cols + 1) + c
        const wave = Math.sin(time * 7 + t * 4 + c * 0.9) * t * (0.02 + flow * 0.07)
        const back = t * (0.1 + t * (0.16 + flow * 0.85)) * this.length
        p.setXYZ(i, base[i * 3] * (1 + t * 0.25), base[i * 3 + 1] * (1 - flow * 0.35 * t) + t * t * lift * this.length, -back + wave)
      }
    }
    p.needsUpdate = true
    this.mesh.geometry.computeVertexNormals()
  }
}

type Arm = { upper: Group; fore: Group }

export class HeroRig {
  /** 腳底在原點、面向 +z；位置和方向由 `update` 照 `HeroBody` 設定 */
  readonly root = new Group()
  /** 法杖上那顆水晶額外的亮度（蓄力、施法時變亮） */
  flare = 0
  private cls: ClassId
  private readonly body = new Group()
  private readonly hips = new Group()
  private readonly torso = new Group()
  private readonly skirt = new Group()
  private readonly head = new Group()
  private readonly legL = new Group()
  private readonly legR = new Group()
  private armL!: Arm
  private armR!: Arm
  private readonly staff = new Group()
  private readonly crystal: Mesh
  private readonly crystalMaterial = new MeshBasicMaterial({ color: 0xffffff })
  private readonly halo: Mesh
  private readonly shield: Mesh
  private readonly shieldMaterial: ShaderMaterial
  private cape: Cloth | null = null
  private headgear: Group | null = null
  private readonly materials: Material[] = []
  private readonly geometries: BufferGeometry[] = []
  private readonly glow = new Color()
  // 動作的狀態
  private stride = 0
  private pose: Pose | null = null
  private poseT = 0
  private poseHold = 0
  private hurtT = 1
  private downK = 0
  private airK = 0
  private runK = 0
  private dashK = 0
  private chargeK = 0
  private reviveK = 0
  private shieldK = 0

  constructor(cls: ClassId) {
    this.cls = cls
    this.root.add(this.body)
    this.body.add(this.hips, this.torso)
    this.hips.position.y = 0.55
    this.torso.position.y = 0.55
    this.hips.add(this.legL, this.legR)
    this.legL.position.set(0.1, 0, 0)
    this.legR.position.set(-0.1, 0, 0)
    this.torso.add(this.skirt, this.head)
    this.head.position.y = 0.6

    this.crystal = new Mesh(this.geo(new OctahedronGeometry(0.095, 0)), this.crystalMaterial)
    this.crystal.scale.set(1, 1.5, 1)
    this.halo = new Mesh(
      this.geo(new SphereGeometry(0.2, 12, 8)),
      this.mat(new MeshBasicMaterial({ color: 0xffffff, blending: AdditiveBlending, transparent: true, opacity: 0.35, depthWrite: false })),
    )
    this.shieldMaterial = new ShaderMaterial({
      vertexShader: shieldVertex,
      fragmentShader: shieldFragment,
      uniforms: { uColor: { value: new Color(0xffb020).multiplyScalar(1.5) }, uAlpha: { value: 0 }, uTime: { value: 0 } },
      blending: AdditiveBlending,
      transparent: true,
      depthWrite: false,
      side: DoubleSide,
    })
    // 每個三角形三個角各給 (1,0,0)、(0,1,0)、(0,0,1)：片段著色器靠它知道離邊多遠，畫得出稜線
    const shell = new IcosahedronGeometry(1.08, 1)
    const corners = shell.getAttribute('position').count
    const bary = new Float32Array(corners * 3)
    const face = new Float32Array(corners)
    for (let i = 0; i < corners; i += 3) {
      const id = Math.random()
      for (let j = 0; j < 3; j++) {
        bary[(i + j) * 3 + j] = 1
        face[i + j] = id
      }
    }
    shell.setAttribute('bary', new Float32BufferAttribute(bary, 3))
    shell.setAttribute('face', new Float32BufferAttribute(face, 1))
    this.shield = new Mesh(this.geo(shell), this.shieldMaterial)
    this.shield.position.y = 0.95
    this.shield.visible = false
    this.root.add(this.shield)
    this.build()
  }

  private geo<T extends BufferGeometry>(g: T): T {
    this.geometries.push(g)
    return g
  }

  private mat<T extends Material>(m: T): T {
    this.materials.push(m)
    return m
  }

  /** 換流派：衣服的顏色、帽子、水晶都換掉 */
  setClass(cls: ClassId) {
    if (cls === this.cls) return
    this.cls = cls
    this.build()
  }

  private build() {
    // 留下骨架，換掉掛在上面的模型
    for (const group of [this.legL, this.legR, this.skirt, this.head, this.staff]) group.clear()
    for (const child of [...this.torso.children]) if (child !== this.skirt && child !== this.head) this.torso.remove(child)
    const def = CLASSES[this.cls]
    this.glow.setHex(def.color)
    const robe = this.mat(new MeshStandardMaterial({ color: def.robe, roughness: 0.78 }))
    const robeDark = this.mat(new MeshStandardMaterial({ color: new Color(def.robe).multiplyScalar(0.62), roughness: 0.82, side: DoubleSide }))
    const trim = this.mat(new MeshStandardMaterial({ color: def.trim, roughness: 0.4, metalness: 0.55 }))
    const skin = this.mat(new MeshStandardMaterial({ color: 0xf3cba9, roughness: 0.7 }))
    const dark = this.mat(new MeshStandardMaterial({ color: 0x2b2336, roughness: 0.75 }))
    const wood = this.mat(new MeshStandardMaterial({ color: 0x6b4a33, roughness: 0.7 }))
    for (const m of [robe, robeDark, trim, skin, dark, wood]) rim(m, def.color, 0.5)
    const add = (parent: Object3D, mesh: Mesh, x = 0, y = 0, z = 0) => {
      mesh.position.set(x, y, z)
      mesh.castShadow = true
      parent.add(mesh)
      return mesh
    }

    // 腿和靴子
    const legGeometry = this.geo(new CylinderGeometry(0.065, 0.055, 0.42, 7))
    legGeometry.translate(0, -0.21, 0)
    const bootGeometry = this.geo(new BoxGeometry(0.15, 0.13, 0.27))
    for (const leg of [this.legL, this.legR]) {
      add(leg, new Mesh(legGeometry, dark))
      add(leg, new Mesh(bootGeometry, trim), 0, -0.47, 0.05)
    }

    // 長袍：上半身和會擺動的下襬
    add(
      this.torso,
      new Mesh(this.geo(new LatheGeometry([new Vector2(0.2, 0.0), new Vector2(0.205, 0.12), new Vector2(0.245, 0.36), new Vector2(0.2, 0.5), new Vector2(0.1, 0.57)], 14)), robe),
    )
    add(this.skirt, new Mesh(this.geo(new LatheGeometry([new Vector2(0.38, -0.34), new Vector2(0.3, -0.16), new Vector2(0.215, 0.0), new Vector2(0.2, 0.04)], 14)), robeDark))
    add(this.skirt, new Mesh(this.geo(new TorusGeometry(0.378, 0.022, 6, 20)), trim), 0, -0.33, 0).rotation.x = Math.PI / 2
    add(this.torso, new Mesh(this.geo(new TorusGeometry(0.212, 0.035, 6, 18)), trim), 0, 0.06, 0).rotation.x = Math.PI / 2
    add(this.torso, new Mesh(this.geo(new OctahedronGeometry(0.05, 0)), this.crystalMaterial), 0, 0.06, 0.235)
    // 披肩
    add(this.torso, new Mesh(this.geo(new ConeGeometry(0.34, 0.24, 12, 1, true)), trim), 0, 0.5, 0)

    // 手臂
    const upperGeometry = this.geo(new CylinderGeometry(0.06, 0.075, 0.26, 8))
    upperGeometry.translate(0, -0.13, 0)
    const foreGeometry = this.geo(new CylinderGeometry(0.075, 0.125, 0.27, 8))
    foreGeometry.translate(0, -0.135, 0)
    const handGeometry = this.geo(new SphereGeometry(0.062, 8, 6))
    const arm = (x: number): Arm => {
      const upper = new Group()
      upper.position.set(x, 0.45, 0)
      const fore = new Group()
      fore.position.y = -0.26
      add(upper, new Mesh(upperGeometry, robe))
      add(fore, new Mesh(foreGeometry, robe))
      add(fore, new Mesh(handGeometry, skin), 0, -0.3, 0)
      upper.add(fore)
      this.torso.add(upper)
      return { upper, fore }
    }
    this.armL = arm(0.255)
    this.armR = arm(-0.255)

    // 法杖：握在右手，頂端一彎新月托著浮在上面的水晶
    this.staff.position.set(0, -0.3, 0)
    this.armR.fore.add(this.staff)
    const shaft = this.geo(new CylinderGeometry(0.02, 0.027, 1.6, 6))
    shaft.translate(0, 0.33, 0)
    add(this.staff, new Mesh(shaft, wood))
    const crescent = add(this.staff, new Mesh(this.geo(new TorusGeometry(0.13, 0.024, 6, 14, Math.PI * 1.45)), trim), 0, 1.24, 0)
    crescent.rotation.z = Math.PI * 0.775 + Math.PI / 2
    this.crystal.position.set(0, 1.25, 0)
    this.halo.position.copy(this.crystal.position)
    this.staff.add(this.crystal, this.halo)

    // 頭
    add(this.head, new Mesh(this.geo(new SphereGeometry(0.21, 14, 12)), skin), 0, 0.2, 0)
    const eye = this.geo(new SphereGeometry(0.034, 8, 6))
    for (const x of [0.078, -0.078]) add(this.head, new Mesh(eye, dark), x, 0.21, 0.19).scale.set(1, 1.45, 0.5)
    const hairColor = { pyro: 0x5a2416, cryo: 0xdfeeff, storm: 0x2a2140, lumen: 0xe9c873 }[this.cls]
    const hair = this.mat(new MeshStandardMaterial({ color: hairColor, roughness: 0.85 }))
    rim(hair, def.color, 0.4)
    add(this.head, new Mesh(this.geo(new SphereGeometry(0.225, 12, 10, 0, Math.PI * 2, 0, Math.PI * 0.62)), hair), 0, 0.215, -0.03).rotation.x = -0.5
    this.headgear = new Group()
    this.head.add(this.headgear)
    const hatMaterial = this.mat(new MeshStandardMaterial({ color: new Color(def.robe).multiplyScalar(this.cls === 'lumen' ? 1 : 0.75), roughness: 0.8, side: DoubleSide }))
    rim(hatMaterial, def.color, 0.55)
    if (this.cls === 'cryo') {
      // 兜帽：毛邊、頭上兩根冰角
      add(this.headgear, new Mesh(this.geo(new SphereGeometry(0.26, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.6)), hatMaterial), 0, 0.2, -0.04).rotation.x = -0.75
      const fur = this.mat(new MeshStandardMaterial({ color: 0xf2f7ff, roughness: 1 }))
      add(this.headgear, new Mesh(this.geo(new TorusGeometry(0.215, 0.05, 6, 16)), fur), 0, 0.25, 0.06).rotation.x = 0.35
      const horn = this.geo(new ConeGeometry(0.045, 0.24, 5))
      for (const x of [0.12, -0.12]) add(this.headgear, new Mesh(horn, this.crystalMaterial), x, 0.47, 0).rotation.z = -x * 2.2
    } else if (this.cls === 'storm') {
      // 沒戴帽子：豎起來的頭髮、護目鏡、長圍巾
      const spike = this.geo(new ConeGeometry(0.075, 0.26, 5))
      for (let i = 0; i < 5; i++) {
        const s = add(this.headgear, new Mesh(spike, hair), (i - 2) * 0.07, 0.42 - Math.abs(i - 2) * 0.03, -0.03 - Math.abs(i - 2) * 0.02)
        s.rotation.set(-0.55, 0, (2 - i) * 0.28)
      }
      add(this.headgear, new Mesh(this.geo(new TorusGeometry(0.212, 0.026, 6, 18)), dark), 0, 0.27, 0).rotation.x = Math.PI / 2 - 0.12
      const lens = this.geo(new SphereGeometry(0.052, 8, 6))
      for (const x of [0.08, -0.08]) add(this.headgear, new Mesh(lens, this.crystalMaterial), x, 0.31, 0.175).scale.z = 0.5
    } else {
      // 尖帽子：帽尖往後彎，尖端掛一顆小水晶；聖詠者的帽簷比較寬、頭上有光環
      const wide = this.cls === 'lumen'
      const height = wide ? 0.5 : 0.7
      const cone = this.geo(new ConeGeometry(0.235, height, 12, 5, true))
      cone.translate(0, height / 2, 0)
      const p = cone.getAttribute('position')
      const bend = wide ? 0.25 : 0.62
      for (let i = 0; i < p.count; i++) {
        const t = p.getY(i) / height
        p.setZ(i, p.getZ(i) - t * t * bend * height)
        p.setY(i, p.getY(i) - t * t * t * 0.18 * height)
      }
      cone.computeVertexNormals()
      const tilt = new Group()
      tilt.position.set(0, 0.33, -0.01)
      tilt.rotation.x = -0.16
      this.headgear.add(tilt)
      add(tilt, new Mesh(this.geo(new CylinderGeometry(wide ? 0.56 : 0.47, wide ? 0.6 : 0.51, 0.035, 20)), hatMaterial))
      add(tilt, new Mesh(cone, hatMaterial))
      add(tilt, new Mesh(this.geo(new TorusGeometry(0.236, 0.036, 6, 18)), trim), 0, 0.05, 0).rotation.x = Math.PI / 2
      add(tilt, new Mesh(this.geo(new OctahedronGeometry(0.05, 0)), this.crystalMaterial), 0, height * 0.83, -bend * height - 0.02)
      if (wide) add(tilt, new Mesh(this.geo(new TorusGeometry(0.2, 0.018, 6, 24)), this.crystalMaterial), 0, height + 0.1, -0.12).rotation.x = Math.PI / 2 - 0.2
    }

    // 斗篷（雷行者是圍巾）
    const clothMaterial = this.mat(new MeshStandardMaterial({ color: this.cls === 'storm' ? def.trim : new Color(def.robe).multiplyScalar(0.85), roughness: 0.85, side: DoubleSide }))
    rim(clothMaterial, def.color, 0.45)
    this.cape = this.cls === 'storm' ? new Cloth(0.17, 0.95, clothMaterial, 1, 6) : new Cloth(0.56, 0.86, clothMaterial)
    this.geometries.push(this.cape.mesh.geometry)
    this.cape.mesh.position.set(this.cls === 'storm' ? 0.08 : 0, 0.5, -0.17)
    this.torso.add(this.cape.mesh)
  }

  /** 播一個施法動作；`hold` 是做完後維持幾秒（持續的光束） */
  cast(pose: Pose, hold = 0) {
    this.pose = pose
    this.poseT = 0
    this.poseHold = hold
  }

  hurt() {
    this.hurtT = 0
  }

  /** 馬上換成站好或倒下的樣子（開局、重新整理） */
  snap(down: boolean) {
    this.downK = down ? 1 : 0
    this.pose = null
  }

  /** 法杖頂端水晶的位置（世界座標） */
  tip(out: Vector3): Vector3 {
    return this.crystal.getWorldPosition(out)
  }

  /** `shield` 是護盾還有沒有 */
  update(dt: number, time: number, b: HeroBody, down: boolean, shield: boolean) {
    const def = CLASSES[this.cls]
    const k = 1 - Math.exp(-dt * 12)
    const fast = 1 - Math.exp(-dt * 24)
    this.root.position.set(b.x, b.y, b.z)
    this.root.rotation.y = b.yaw

    const speed = Math.hypot(b.vx, b.vz)
    // 速度相對於身體方向的角度：往前、往旁邊、往後
    const moveAngle = speed > 0.3 ? wrapAngle(Math.atan2(b.vx, b.vz) - b.yaw) : 0
    const backward = Math.abs(moveAngle) > 2
    const forward = Math.cos(moveAngle) * Math.min(1, speed / 7)
    const side = Math.sin(moveAngle) * Math.min(1, speed / 7)
    const running = b.grounded && speed > 0.4 && !down
    this.runK += ((running ? Math.min(1, speed / 6.5) : 0) - this.runK) * k
    this.airK += ((b.grounded || down ? 0 : 1) - this.airK) * k
    this.dashK += ((b.dashing && !down ? 1 : 0) - this.dashK) * fast
    this.chargeK += ((b.charging && !down ? 1 : 0) - this.chargeK) * k
    this.reviveK += ((b.reviving && !down ? 1 : 0) - this.reviveK) * k
    this.downK += ((down ? 1 : 0) - this.downK) * (1 - Math.exp(-dt * (down ? 7 : 5)))
    this.shieldK += ((shield && !down ? 1 : 0) - this.shieldK) * k
    this.hurtT = Math.min(1, this.hurtT + dt * 3.5)
    this.stride += dt * speed * 2.5 * (backward ? -1 : 1) * (b.grounded ? 1 : 0.3)
    const s = Math.sin(this.stride)
    const run = this.runK
    const air = this.airK
    const pitch = clamp(b.aimPitch, -0.7, 1.1)

    // 目標姿勢：先算一般的（站、跑、跳），施法、蓄力、救人、倒下再蓋上去
    let legL = -s * 0.95 * run
    let legR = s * 0.95 * run
    let lean = 0.2 * forward * run + this.dashK * 0.55
    let roll = -side * 0.16 * run
    let twist = 0
    let lift = Math.abs(Math.cos(this.stride)) * 0.055 * run + Math.sin(time * 1.9) * 0.008
    let armLx = s * 0.65 * run + 0.08
    let armLz = 0.12
    let foreL = -0.35 - run * 0.55
    let armRx = -0.32 - s * 0.1 * run
    let armRz = -0.1
    let foreR = -0.92
    let staff = 0.14 + Math.sin(time * 1.3) * 0.03 + run * 0.12
    let headX = -pitch * 0.35
    let snappy = false
    let flare = 0

    if (air > 0.01) {
      const rising = clamp(b.vy / 8, -1, 1)
      legL += (-0.75 - legL) * air
      legR += (0.35 - rising * 0.3 - legR) * air
      armLz += (0.9 + rising * 0.5) * air
      armLx += (-0.3 - armLx) * air
      lean += -rising * 0.12 * air
    }
    // 瞄準中（連發、剛放完招）：法杖一直指著準星
    if (b.aiming) {
      armRx = -1.3 - pitch
      foreR = -0.14
      staff = 1.25 - pitch
      twist = 0.28
      armLx = 0.25
    }
    if (this.chargeK > 0.01) {
      const c = this.chargeK
      armRx += (-0.75 - pitch * 0.5 - armRx) * c
      foreR += (-1.35 - foreR) * c
      staff += (0.75 - pitch * 0.5 - staff) * c
      armLx += (-0.9 - armLx) * c
      foreL += (-1.1 - foreL) * c
      twist += (-0.2 - twist) * c
      flare = c * (1.2 + 0.4 * Math.sin(time * 22))
    }
    if (this.pose) {
      const duration = POSE_TIME[this.pose]
      this.poseT += dt
      const t = Math.min(1, this.poseT / duration)
      const holding = this.poseT < duration + this.poseHold
      // 0→1 很快上去、後段退掉；持續施法時停在 1
      const env = holding && t >= 0.3 ? 1 : t < 0.3 ? t / 0.3 : 0
      const out = holding ? env : Math.max(0, 1 - (this.poseT - duration - this.poseHold) / 0.22)
      const e = t < 1 ? Math.max(env, t < 0.3 ? env : 1 - (t - 0.3) / 0.7) : out
      snappy = true
      switch (this.pose) {
        case 'thrust':
        case 'rapid': {
          const kick = this.pose === 'rapid' ? (1 - t) ** 2 * 0.3 : Math.sin(Math.min(1, t * 2.2) * Math.PI) * 0.25
          armRx = -1.38 - pitch + kick * 0.6
          foreR = -0.1 - kick * 0.5
          staff = 1.3 - pitch + kick
          twist = 0.34 * e
          armLx = 0.45 * e
          lean += 0.06 * e
          flare = 1.6 * (1 - t)
          break
        }
        case 'raise': {
          // 兩手舉高，後段往下揮
          const up = t < 0.55 ? Math.min(1, t / 0.25) : 1 - (t - 0.55) / 0.45
          const slam = t < 0.55 ? 0 : Math.sin(((t - 0.55) / 0.45) * Math.PI * 0.5)
          armRx = -2.75 * up - 1.25 * slam
          foreR = -0.15
          staff = -0.15 * up + 0.95 * slam
          armLx = -2.5 * up - 0.4 * slam
          armLz = 0.25
          foreL = -0.2
          lift += Math.sin(Math.PI * Math.min(1, t / 0.6)) * 0.14
          lean += -0.12 * up + 0.2 * slam
          flare = 2 * up
          break
        }
        case 'sweep': {
          const swing = t * t * (3 - 2 * t)
          twist = 0.75 - swing * 1.5
          armRx = -1.35 - pitch * 0.5
          foreR = -0.2
          staff = 1.2
          armLz = 0.9 * e
          armLx = 0.1
          lean += 0.08
          flare = 1.5 * Math.sin(Math.PI * t)
          break
        }
        case 'float': {
          // 浮起來、雙手張開
          const up = holding ? Math.min(1, this.poseT / 0.3) : out
          lift += 0.55 * up + Math.sin(time * 3) * 0.04
          armRx = -1.95 * up
          foreR = -0.25
          staff = 0
          armLz = 1.75 * up
          armLx = -0.25 * up
          foreL = -0.2
          legL = -0.22 * up
          legR = 0.3 * up
          lean += -0.1 * up
          headX += -0.3 * up
          flare = 2.4 * up
          break
        }
        case 'lance': {
          // 先往後拉，再往前刺；持續施法時維持刺出去的姿勢、微微發抖
          const wind = t < 0.4 ? Math.sin((t / 0.4) * Math.PI * 0.5) : 0
          const push = t < 0.4 ? 0 : Math.min(1, (t - 0.4) / 0.18)
          const shake = holding && t >= 1 ? Math.sin(time * 48) * 0.025 : 0
          armRx = 0.55 * wind + (-1.42 - pitch) * push * e + shake
          foreR = -1.1 * wind - 0.08 * push
          staff = 1.45 - pitch * push + shake
          twist = -0.55 * wind + 0.42 * push * e
          armLx = -0.9 * wind + 0.5 * push
          lean += -0.08 * wind + 0.14 * push * e
          flare = 1.2 * wind + 2.4 * push * e
          break
        }
      }
      if (!holding && this.poseT > duration + this.poseHold + 0.22) this.pose = null
    }
    if (this.reviveK > 0.01) {
      const r = this.reviveK
      lean += 0.5 * r
      lift -= 0.24 * r
      legL += (-1.1 - legL) * r
      legR += (0.7 - legR) * r
      armLx += (-1.15 - armLx) * r
      foreL += (-0.3 - foreL) * r
      flare = Math.max(flare, r * (0.8 + 0.3 * Math.sin(time * 9)))
    }
    if (this.hurtT < 1) {
      const h = (1 - this.hurtT) ** 2
      lean -= 0.3 * h
      headX -= 0.25 * h
      armLz += 0.5 * h
    }
    if (this.downK > 0.01) {
      const d = this.downK
      legL += (0.15 - legL) * d
      legR += (-0.1 - legR) * d
      armLx += (-0.2 - armLx) * d
      armLz += (1.3 - armLz) * d
      armRx += (0.2 - armRx) * d
      armRz += (-1.2 - armRz) * d
      foreR += (-0.2 - foreR) * d
      staff += (1.2 - staff) * d
      twist *= 1 - d
      lean *= 1 - d
      flare *= 1 - d
    }

    const j = snappy ? fast : k
    const to = (object: Object3D, x: number, y: number, z: number, rate = j) => {
      const r = object.rotation
      r.x += (x - r.x) * rate
      r.y += (y - r.y) * rate
      r.z += (z - r.z) * rate
    }
    // 倒下：整個人往後躺平
    this.body.rotation.x = -1.42 * this.downK
    this.body.position.y = lift * (1 - this.downK) + 0.2 * this.downK
    this.body.position.z = -0.5 * this.downK
    // 側著跑時下半身轉向跑的方向
    const hipsYaw = running ? clamp(backward ? wrapAngle(moveAngle - Math.PI) : moveAngle, -0.9, 0.9) * run : 0
    to(this.hips, 0, hipsYaw, 0, k)
    to(this.legL, legL, 0, 0)
    to(this.legR, legR, 0, 0)
    to(this.torso, lean, twist, roll)
    to(this.skirt, -lean * 0.5 - forward * run * 0.22 + air * 0.2, 0, s * 0.05 * run, k)
    to(this.head, headX, -twist * 0.7, 0)
    to(this.armL.upper, armLx, 0, armLz)
    to(this.armL.fore, foreL, 0, 0)
    to(this.armR.upper, armRx, 0, armRz)
    to(this.armR.fore, foreR, 0, 0)
    // 法杖的角度是相對身體的（0 是直立、π/2 是指向正前方），扣掉手臂已經轉的
    this.staff.rotation.x += (staff - (this.armR.upper.rotation.x + this.armR.fore.rotation.x) - this.staff.rotation.x) * j
    this.staff.rotation.z = -this.armR.upper.rotation.z

    this.cape?.update(time, clamp(run * 0.8 + air * 0.5 + this.dashK, 0, 1.4), air * 0.25 + this.dashK * 0.2)

    // 水晶：慢慢轉、上下浮，施法時變亮變大
    this.flare += (flare - this.flare) * fast
    const glow = 1.7 + this.flare * 1.3 + Math.sin(time * 3.1) * 0.25
    this.crystalMaterial.color.copy(this.glow).lerp(this.tmpColor.setHex(def.glow), 0.35 + 0.3 * Math.min(1, this.flare)).multiplyScalar(glow * (1 - this.downK * 0.8))
    this.crystal.rotation.y = time * 1.6
    this.crystal.position.y = 1.25 + Math.sin(time * 2.3) * 0.022
    const size = 1 + Math.min(2, this.flare) * 0.3 + this.chargeK * 0.7
    this.crystal.scale.set(size, size * 1.5, size)
    this.halo.scale.setScalar(0.8 + Math.min(2, this.flare) * 0.45 + this.chargeK * 0.7)
    ;(this.halo.material as MeshBasicMaterial).color.copy(this.glow).multiplyScalar(0.4 + 0.35 * Math.min(2, this.flare))
    ;(this.halo.material as MeshBasicMaterial).opacity = 0.2 + 0.1 * Math.min(1, this.flare)

    this.shield.visible = this.shieldK > 0.02
    if (this.shield.visible) {
      this.shieldMaterial.uniforms.uAlpha.value = this.shieldK
      this.shieldMaterial.uniforms.uTime.value = time
      // 套上去的時候從外面一圈收進來，之後慢慢地轉
      const grow = 1 + (1 - this.shieldK) * 0.5
      this.shield.scale.set(grow, grow * 1.1, grow)
      this.shield.rotation.y = time * 0.45
    }
  }

  private readonly tmpColor = new Color()

  /** 角色中心（胸口）的位置 */
  chest(out: Vector3): Vector3 {
    return out.copy(this.root.position).setY(this.root.position.y + 1)
  }

  dispose() {
    for (const g of this.geometries) g.dispose()
    for (const m of this.materials) m.dispose()
    this.crystalMaterial.dispose()
    this.shieldMaterial.dispose()
    this.root.removeFromParent()
  }
}
