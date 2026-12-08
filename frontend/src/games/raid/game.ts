// 星穹討伐的主程式：一個 WebGL 畫面、每一格的迴圈。
//
// 自己的角色在這裡照輸入跑（移動、跳、衝刺、施法），每秒送 20 次狀態給伺服器；
// 別人的角色照收到的狀態推算；boss、地上的預告、場上的東西都照伺服器給的比賽時間畫。
// 三種畫面：選單背景（四個流派對著巨像放法術）、選流派（自己的角色特寫）、對戰。
import { NoToneMapping, PCFShadowMap, PerspectiveCamera, Scene, Vector3, WebGLRenderer, type Color } from 'three'
import { RaidAudio } from './audio'
import { Boss, type BossInput } from './boss'
import { Fx, rand } from './fx'
import { Input, type Controls, type PadAction } from './input'
import {
  bodyFromState,
  clamp,
  ClockSync,
  encodeState,
  HIT_EVERY,
  newBody,
  PING_BURST,
  PING_EVERY,
  PING_FIRST,
  RemoteHero,
  SEND_EVERY,
  wrapAngle,
  type CastEvent,
  type HeroBody,
  type HitReport,
  type RaidEvent,
  type RaidView,
  type TickEvent,
} from './online'
import { Post } from './post'
import { HeroRig } from './rig'
import {
  ARENA,
  BEAM_TIME,
  BLINK,
  BOSS_BLOCK,
  CHARGE_TIME,
  CLASS_IDS,
  CLASSES,
  ELEMENT_COLOR,
  FLAME_DASH,
  FLAME_DASH_TIME,
  MARK,
  MOVE,
  PART,
  PHASE_NAMES,
  REACTIONS,
  REVIVE_REACH,
  spawnOf,
  ULT,
  type AttackKind,
  type ClassId,
  type Quality,
} from './spec'
import { Spells } from './spells'
import { World } from './world'
import { Adds, Fields, Hazards, Tele, type Shape } from './zones'

export type Phase = 'preview' | 'showroom' | 'countdown' | 'battle' | 'ended'
export type QualitySetting = Quality | 'auto'
export type Alert = 'jump' | 'move' | 'shelter' | null

export type GameEvent =
  | { type: 'phase'; phase: Phase }
  /** 開打前的倒數（3、2、1，0 是開打） */
  | { type: 'countdown'; n: number }
  | { type: 'toast'; text: string }
  /** 畫面中間的大字（癱瘓、換階段） */
  | { type: 'banner'; title: string; sub: string; tone: 'danger' | 'good' }
  /** 手把按了選單鍵 */
  | { type: 'pad' }
  /** 觀戰時鏡頭跟著誰 */
  | { type: 'focus'; seat: number | null }
  /** 旁邊有沒有倒下的隊友可以救（觸控版要多一顆按鈕） */
  | { type: 'revive'; can: boolean }

export type Net = {
  state: (d: number[]) => void
  cast: (c: { slot: number; id: number; o: number[]; dir: number[]; p?: number[]; charged?: boolean }) => void
  hits: (hits: HitReport[]) => void
  ping: (t: number) => void
}

export type MarkKind = 'ally' | 'down' | 'safe' | 'add' | 'dew'
/** 畫面上跟著場景裡某個東西的標記（隊友的名字、倒下的人、安全結界…）；在畫面外就貼在邊緣指方向 */
export type HudMark = { on: boolean; kind: MarkKind; seat: number; x: number; y: number; off: boolean; angle: number; k: number }

export type HudSeat = { hp: number; maxHp: number; shield: number; ult: number; down: boolean; revive: number; cls: ClassId }

/** 每一格給介面的數字（同一個物件重複用，不要留著） */
export type HudFrame = {
  phase: Phase
  /** 比賽時間（毫秒） */
  clock: number
  me: number | null
  cls: ClassId
  down: boolean
  /** 還有幾秒用魂火爬起來（沒有是 -1） */
  riseIn: number
  /** 四招各還要等幾秒、冷卻總共幾秒 */
  cd: number[]
  cdMax: number[]
  dashes: number
  /** 蓄力（0～1）、焚天還剩多少（0～1） */
  charge: number
  channel: number
  /** 剛打中的閃一下（0～1）、是不是爆擊 */
  hit: number
  crit: boolean
  /** 準星對著什麼：0 沒有、1 身體、2 弱點、3 星屑 */
  aimOn: number
  alert: Alert
  /** 站在誰旁邊可以救（沒有是 -1）、救到哪了 */
  reviveSeat: number
  reviveK: number
  boss: {
    hp: number
    maxHp: number
    stagger: number
    staggerMax: number
    /** 還癱瘓幾秒（沒有是 0） */
    staggerLeft: number
    phase: number
    exposed: boolean
    immune: boolean
    atk: AttackKind | null
    atkK: number
    /** 灼燒、冰霜、感電、易傷、遲緩、雷印各還剩幾秒 */
    status: number[]
  }
  seats: HudSeat[]
  marks: HudMark[]
}

export type BattleSetup = { view: RaidView; viewAt: number; names: string[] }

type Seat = {
  cls: ClassId
  hp: number
  maxHp: number
  shield: number
  ult: number
  down: boolean
  /** 什麼時候用魂火爬起來（比賽時間）；沒有是 null */
  riseAt: number | null
  /** 被救到哪了、上次聽到是什麼時候 */
  revive: number
  reviveAt: number
  body: HeroBody
  remote: RemoteHero
  rig: HeroRig
  /** 腳下的一圈（畫在預告貼圖上） */
  ring: Shape
  /** 還要噴幾秒火（烈焰突進） */
  trail: number
}

type Num = { el: HTMLSpanElement; pos: Vector3; age: number; life: number; dx: number; dy: number; scale: number }

const PRESETS: Record<Quality, { ratio: number; shadows: boolean; density: number }> = {
  low: { ratio: 0.85, shadows: false, density: 0.55 },
  medium: { ratio: 1.25, shadows: true, density: 0.8 },
  high: { ratio: 2, shadows: true, density: 1 },
}
/** 自動畫質：太慢時一步一步降（解析度、陰影、粒子） */
const AUTO_STEPS = [
  { res: 1, shadows: true, density: 1 },
  { res: 0.85, shadows: true, density: 0.9 },
  { res: 0.72, shadows: true, density: 0.75 },
  { res: 0.72, shadows: false, density: 0.6 },
  { res: 0.6, shadows: false, density: 0.45 },
]
const MARKS = 12
const NUMBERS = 44
const FOV = 62
const CAM_DIST = 6.4
const SHOULDER = 0.95
const EYE = 1.72

function guessQuality(): Quality {
  const coarse = typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches
  const cores = navigator.hardwareConcurrency ?? 4
  if (coarse) return cores >= 8 ? 'medium' : 'low'
  return cores >= 8 ? 'high' : 'medium'
}

const r2 = (v: number) => Math.round(v * 100) / 100
const r3 = (v: number) => Math.round(v * 1000) / 1000

export class RaidGame {
  readonly input = new Input()
  /** 觸控：開火時準星會被目標吸過去一點 */
  touch = false
  private readonly host: HTMLElement
  private readonly emit: (e: GameEvent) => void
  private readonly draw: (f: HudFrame) => void
  private readonly renderer: WebGLRenderer
  private readonly scene = new Scene()
  private readonly camera = new PerspectiveCamera(FOV, 1, 0.15, 4200)
  private readonly post: Post
  private readonly tele: Tele
  private world: World
  private readonly fx: Fx
  private readonly audio: RaidAudio
  private boss: Boss
  private readonly hazards: Hazards
  private readonly fields: Fields
  private readonly adds: Adds
  private readonly spells: Spells
  private readonly layer: HTMLDivElement
  private readonly numbers: Num[] = []
  private lane = 0
  private readonly observer: ResizeObserver
  private raf = 0
  private last = performance.now()
  private time = 0
  private width = 1
  private height = 1
  private disposed = false

  // 畫質
  private setting: QualitySetting
  private quality: Quality
  private autoStep = 0
  private slowT = 0
  private slowFrames = 0
  private slowSum = 0

  // 現在是哪個畫面
  private mode: 'preview' | 'showroom' | 'battle' = 'preview'
  private phase: Phase = 'preview'
  private seats: Seat[] = []
  private names: string[] = []
  private me: number | null = null
  private focus = 0
  private view: RaidView | null = null
  private net: Net | null = null
  private clock = new ClockSync()
  private hold = false
  private stage: { x: number; w: number } | null = null
  private demoT = 0
  private showT = 0
  private countN = 99

  // 鏡頭
  private camYaw = Math.PI
  private camPitch = 0.1
  private camDist = CAM_DIST
  private readonly camTarget = new Vector3(0, EYE, 27)
  private readonly aimDir = new Vector3(0, 0, -1)
  private readonly aimPoint = new Vector3()
  private aimOn = 0
  private fov = FOV
  private orbit = 0

  // 自己的角色
  private readonly controls: Controls = { strafe: 0, forward: 0, fire: false, revive: false }
  private readonly lookDelta = { x: 0, y: 0 }
  private readonly actions: PadAction[] = []
  private jumps = 0
  private dashes: number = MOVE.dashes
  private dashT = 0
  private readonly dashDir = new Vector3()
  private burstT = 0
  private readonly burstDir = new Vector3()
  private readyAt = [0, 0, 0, 0]
  private castId = 0
  private queued = -1
  private queuedT = 0
  private fireHeld = false
  private chargeT = 0
  private chargeReady = false
  private aimT = 0
  private channelT = 0
  private reviveSeat = -1
  private couldRevive = false
  private hitT = 0
  private hitCrit = false
  private alert: Alert = null

  // 連線
  private sendT = 0
  private forceSend = false
  private hitSendT = 0
  private readonly pendingHits: HitReport[] = []
  private pingT = PING_FIRST
  private pings = 0

  // boss
  private bossHp = 1
  private bossStagger = 0
  private bossYaw = Math.PI
  private staggerHint = 0
  private deadT = -1
  private lastAtk = 0
  private readonly atkInfo = new Map<number, { kind: AttackKind; hand: number }>()
  /** 灼燒、冰霜、感電、易傷、遲緩、雷印到什麼時候（比賽時間） */
  private readonly statusUntil = [0, 0, 0, 0, 0, 0]
  private statusT = 0
  private pulse = 0
  private readonly bossInput: BossInput = {
    clock: 0,
    yaw: Math.PI,
    phase: 1,
    exposed: false,
    staggered: false,
    immune: false,
    atk: null,
    zones: [],
    awake: 1,
    dead: -1,
    chilled: false,
  }

  private readonly frameData: HudFrame = {
    phase: 'preview',
    clock: 0,
    me: null,
    cls: 'pyro',
    down: false,
    riseIn: -1,
    cd: [0, 0, 0, 0],
    cdMax: [0, 0, 0, 0],
    dashes: MOVE.dashes,
    charge: 0,
    channel: 0,
    hit: 0,
    crit: false,
    aimOn: 0,
    alert: null,
    reviveSeat: -1,
    reviveK: 0,
    boss: { hp: 1, maxHp: 1, stagger: 0, staggerMax: 1, staggerLeft: 0, phase: 1, exposed: false, immune: false, atk: null, atkK: 0, status: [0, 0, 0, 0, 0, 0] },
    seats: [],
    marks: Array.from({ length: MARKS }, () => ({ on: false, kind: 'ally' as MarkKind, seat: 0, x: 0, y: 0, off: false, angle: 0, k: 0 })),
  }

  private readonly v1 = new Vector3()
  private readonly v2 = new Vector3()
  private readonly v3 = new Vector3()
  private readonly v4 = new Vector3()
  private readonly v5 = new Vector3()
  private readonly screen = { x: 0, y: 0 }
  private readonly heroSpots: { x: number; z: number }[] = []

  constructor(host: HTMLElement, emit: (e: GameEvent) => void, draw: (f: HudFrame) => void, sound: boolean, setting: QualitySetting) {
    this.host = host
    this.emit = emit
    this.draw = draw
    this.setting = setting
    this.quality = setting === 'auto' ? guessQuality() : setting

    const renderer = new WebGLRenderer({ antialias: false, powerPreference: 'high-performance' })
    this.renderer = renderer
    // 色調對應在後製做（post.ts）
    renderer.toneMapping = NoToneMapping
    renderer.shadowMap.enabled = true
    renderer.shadowMap.type = PCFShadowMap
    renderer.domElement.className = 'raid-canvas'
    host.appendChild(renderer.domElement)
    this.layer = document.createElement('div')
    this.layer.className = 'raid-numbers'
    this.layer.setAttribute('aria-hidden', 'true')
    host.appendChild(this.layer)
    for (let i = 0; i < NUMBERS; i++) {
      const el = document.createElement('span')
      el.className = 'raid-num'
      el.style.display = 'none'
      this.layer.appendChild(el)
      this.numbers.push({ el, pos: new Vector3(), age: 1, life: 1, dx: 0, dy: 0, scale: 1 })
    }
    this.measureHost()
    this.applyPixelRatio()

    this.post = new Post(renderer)
    this.tele = new Tele(1024)
    this.world = new World(this.scene, renderer, this.quality, this.tele.texture)
    this.world.setPhase(1, true)
    this.fx = new Fx(this.scene, 9000)
    this.audio = new RaidAudio(sound)
    this.boss = new Boss(this.scene)
    this.hazards = new Hazards(this.scene, this.tele, this.fx, this.audio)
    this.hazards.onNova = () => {
      this.post.flash = 1
      this.pulse = 1
    }
    this.fields = new Fields(this.scene, this.tele, this.fx, this.audio)
    this.adds = new Adds(this.scene, this.tele, this.fx, this.audio)
    this.spells = new Spells(this.scene, this.fx, this.audio, {
      boss: () => (this.deadT < 0 ? this.boss : null),
      adds: this.adds,
      tip: (seat, out) => {
        const s = this.seats[seat]
        return s && !s.down ? s.rig.tip(out) : null
      },
      aim: (seat, out) => {
        const s = this.seats[seat]
        if (!s) return null
        if (seat === this.me && this.mode === 'battle') {
          // 自己的照準星對著的那一點
          const tip = s.rig.tip(this.v5)
          return out.copy(this.aimPoint).sub(tip).normalize()
        }
        const b = s.body
        const cp = Math.cos(b.aimPitch)
        return out.set(Math.sin(b.aimYaw) * cp, Math.sin(b.aimPitch), Math.cos(b.aimYaw) * cp)
      },
    })
    this.spells.onHit = (id, part, add) => {
      const hit: HitReport = { id }
      if (part !== null) hit.part = part
      if (add !== null) hit.add = add
      this.pendingHits.push(hit)
    }
    this.applyQuality()

    this.input.attach(renderer.domElement)
    this.observer = new ResizeObserver(() => this.resize())
    this.observer.observe(host)
    this.preview()
    this.raf = requestAnimationFrame(this.frame)
  }

  // ───────────────────────── 設定 ─────────────────────────

  unlockAudio() {
    this.audio.unlock()
  }

  setSound(on: boolean) {
    this.audio.setEnabled(on)
  }

  setSensitivity(v: number) {
    this.input.sensitivity = v
  }

  lockPointer() {
    this.input.lock()
  }

  unlockPointer() {
    this.input.unlock()
  }

  /** 選單開著：放開所有按鍵，角色站著不動 */
  setHold(on: boolean) {
    this.hold = on
    if (on) this.input.reset()
  }

  /** 場景畫在畫面的哪一塊（選單在左邊時往右移）；null 是整個畫面 */
  setStage(stage: { x: number; w: number } | null) {
    this.stage = stage
    this.applyStage()
  }

  get qualityNow(): Quality {
    return this.quality
  }

  setQuality(setting: QualitySetting) {
    const next = setting === 'auto' ? guessQuality() : setting
    this.setting = setting
    this.autoStep = 0
    if (next !== this.quality) {
      // 草的數量、陰影貼圖的大小在蓋場景時就決定了：重蓋一次
      this.quality = next
      const phase = this.view?.boss.phase ?? 1
      this.world.dispose()
      this.world = new World(this.scene, this.renderer, next, this.tele.texture)
      this.world.setPhase(phase, true)
    }
    this.applyQuality()
  }

  private applyQuality() {
    const preset = PRESETS[this.quality]
    const step = this.setting === 'auto' ? AUTO_STEPS[this.autoStep] : AUTO_STEPS[0]
    const shadows = preset.shadows && step.shadows
    this.world.setShadows(shadows)
    this.renderer.shadowMap.enabled = shadows
    this.fx.density = preset.density * step.density
    this.applyPixelRatio()
    this.post?.resize()
  }

  private applyPixelRatio() {
    const preset = PRESETS[this.quality]
    const step = this.setting === 'auto' ? AUTO_STEPS[this.autoStep] : AUTO_STEPS[0]
    let ratio = Math.min(window.devicePixelRatio || 1, preset.ratio) * step.res
    // 像素太多（4K）時再降一點
    const pixels = this.width * this.height * ratio * ratio
    if (pixels > 3.2e6) ratio *= Math.sqrt(3.2e6 / pixels)
    this.renderer.setPixelRatio(Math.max(0.5, ratio))
    this.renderer.setSize(this.width, this.height, false)
  }

  private measureHost() {
    this.width = Math.max(1, this.host.clientWidth)
    this.height = Math.max(1, this.host.clientHeight)
  }

  private resize() {
    if (this.disposed) return
    this.measureHost()
    this.applyPixelRatio()
    this.post.resize()
    this.applyStage()
  }

  private applyStage() {
    const cam = this.camera
    cam.aspect = this.width / this.height
    const s = this.mode === 'battle' ? null : this.stage
    // 很矮的畫面（橫放的手機）：下面的血條和技能列會蓋住角色，對戰時整個場景往上移一點，
    // 準星跟著移（raid.css 用 --r-lift）
    const lift = this.mode === 'battle' && this.height < 520 ? Math.round(this.height * 0.1) : 0
    if (s) cam.setViewOffset(this.width, this.height, this.width / 2 - (s.x + s.w / 2), 0, this.width, this.height)
    else if (lift) cam.setViewOffset(this.width, this.height, 0, lift, this.width, this.height)
    else cam.clearViewOffset()
    this.host.parentElement?.style.setProperty('--r-lift', `${lift}px`)
    cam.updateProjectionMatrix()
  }

  /** 太慢的話（自動畫質）降一階 */
  private measure(raw: number) {
    if (this.setting !== 'auto' || raw > 0.25) return
    this.slowT += raw
    this.slowSum += raw
    this.slowFrames++
    if (this.slowT < 2.5) return
    const avg = this.slowSum / this.slowFrames
    this.slowT = this.slowSum = this.slowFrames = 0
    if (avg > 1 / 38 && this.autoStep < AUTO_STEPS.length - 1) {
      this.autoStep++
      this.applyQuality()
    }
  }

  // ───────────────────────── 場上的角色 ─────────────────────────

  private setSeats(classes: ClassId[], place: (i: number) => [number, number, number]) {
    for (const s of this.seats) {
      s.rig.dispose()
      s.ring.dispose()
    }
    this.seats = classes.map((cls, i) => {
      const [x, z, yaw] = place(i)
      const rig = new HeroRig(cls)
      this.scene.add(rig.root)
      const ring = this.tele.shape(6, CLASSES[cls].color)
      return {
        cls,
        hp: CLASSES[cls].hp,
        maxHp: CLASSES[cls].hp,
        shield: 0,
        ult: 0,
        down: false,
        riseAt: null,
        revive: 0,
        reviveAt: 0,
        body: newBody(x, z, yaw),
        remote: new RemoteHero(),
        rig,
        ring,
        trail: 0,
      }
    })
    this.frameData.seats = this.seats.map((s) => ({ hp: s.hp, maxHp: s.maxHp, shield: 0, ult: 0, down: false, revive: 0, cls: s.cls }))
  }

  private setClass(s: Seat, cls: ClassId) {
    if (s.cls === cls) return
    s.cls = cls
    s.rig.setClass(cls)
    ;(s.ring.u.uColor.value as Color).setHex(CLASSES[cls].color)
  }

  private resetBattle() {
    this.hazards.clear()
    this.fields.clear()
    this.adds.clear()
    this.spells.clear()
    this.atkInfo.clear()
    this.pendingHits.length = 0
    this.statusUntil.fill(0)
    this.deadT = -1
    this.staggerHint = 0
    this.lastAtk = 0
    this.view = null
    this.net = null
    this.post.grey = 0
    this.audio.setMusic(false)
    this.audio.beam(0)
    this.boss.dispose()
    this.boss = new Boss(this.scene)
  }

  /** 選單的背景：四個流派站在場上對著巨像放法術，鏡頭慢慢繞 */
  preview() {
    if (this.mode === 'preview' && this.seats.length === 4 && this.phase === 'preview') return
    this.resetBattle()
    this.mode = 'preview'
    this.me = null
    this.input.capture = false
    this.input.unlock()
    this.setSeats(CLASS_IDS, (i) => {
      const [x, z] = spawnOf(i, 4)
      return [x * 1.6, z * 0.86, Math.atan2(-x, -z)]
    })
    this.world.setPhase(1)
    this.setPhase('preview')
    this.applyStage()
  }

  /** 選流派：自己的角色特寫，巨像在後面沉睡 */
  showroom(cls: ClassId) {
    if (this.mode === 'showroom') {
      const s = this.seats[0]
      if (s && s.cls !== cls) {
        this.setClass(s, cls)
        const at = s.rig.chest(this.v1)
        this.fx.explode(at, CLASSES[cls].color, 1.4, { sparks: 30 })
        this.fx.ring(this.v2.set(s.body.x, 0.2, s.body.z), 0.4, 3.2, 0.5, CLASSES[cls].color, { width: 0.25 })
        s.rig.cast('raise')
        this.showT = 0
      }
      return
    }
    this.resetBattle()
    this.mode = 'showroom'
    this.me = null
    this.input.capture = false
    this.input.unlock()
    this.setSeats([cls], () => [0, 30, 0])
    this.world.setPhase(1, true)
    this.setPhase('showroom')
    this.applyStage()
  }

  /** 開打（或重新整理後接著打、觀戰） */
  start(setup: BattleSetup, net: Net) {
    const { view, viewAt } = setup
    this.resetBattle()
    this.mode = 'battle'
    this.net = net
    this.me = view.you
    this.clock = new ClockSync()
    this.clock.seed(view.clock, viewAt)
    const n = view.players.length
    this.setSeats(
      view.players.map((p) => p.cls),
      (i) => {
        const [x, z] = spawnOf(i, n)
        return [x, z, Math.atan2(-x, -z)]
      },
    )
    const me = this.me
    if (me !== null) {
      const resumed = view.clock > 0 ? bodyFromState(view.resume) : null
      if (resumed && (resumed.x !== 0 || resumed.z !== 0)) Object.assign(this.seats[me].body, resumed)
      const b = this.seats[me].body
      this.camYaw = Math.atan2(-b.x, -b.z)
      this.camPitch = 0.16
      this.camTarget.set(b.x, EYE, b.z)
    }
    this.focus = me ?? 0
    this.jumps = 0
    this.dashes = MOVE.dashes
    this.dashT = this.burstT = 0
    this.readyAt = [0, 0, 0, 0]
    this.castId = Math.floor(Math.random() * 1e6) * 100
    this.queued = -1
    this.chargeT = 0
    this.aimT = 0
    this.channelT = 0
    this.fireHeld = false
    this.sendT = 0
    this.hitSendT = 0
    this.pingT = PING_FIRST
    this.pings = 0
    this.countN = 99
    this.hold = false
    this.couldRevive = false
    this.camDist = CAM_DIST
    this.bossHp = view.boss.hp
    this.bossStagger = view.boss.stagger
    this.bossYaw = Math.PI
    this.world.setPhase(view.boss.phase, true)
    this.input.reset()
    this.input.capture = me !== null
    this.applyStage()
    this.setPhase(view.ended ? 'ended' : view.clock < 0 ? 'countdown' : 'battle')
    this.sync(view, viewAt, setup.names)
    for (const s of this.seats) s.rig.snap(s.down)
    if (view.ended) this.deadT = view.won ? 10 : -1
    if (me === null) this.emit({ type: 'focus', seat: this.focus })
  }

  /** 觀戰：換一個人看 */
  cycleFocus(): number {
    const n = this.seats.length
    for (let i = 1; i <= n; i++) {
      const seat = (this.focus + i) % n
      if (!this.seats[seat].down) {
        this.focus = seat
        break
      }
    }
    this.emit({ type: 'focus', seat: this.focus })
    return this.focus
  }

  private setPhase(phase: Phase) {
    if (phase === this.phase) return
    this.phase = phase
    this.emit({ type: 'phase', phase })
  }

  // ───────────────────────── 伺服器來的東西 ─────────────────────────

  /** 收到新的 view */
  sync(view: RaidView, viewAt: number, names: string[]) {
    if (this.mode !== 'battle') return
    const first = this.view === null
    const before = this.view
    this.view = view
    this.names = names
    if (!view.ended) this.clock.seed(view.clock, viewAt)
    const clock = view.ended ? view.clock : this.clock.now()
    view.players.forEach((p, seat) => {
      const s = this.seats[seat]
      if (!s) return
      this.setClass(s, p.cls)
      s.hp = p.hp
      s.maxHp = p.maxHp
      s.shield = p.shield
      if (seat !== this.me || first || p.ult >= s.ult) s.ult = p.ult
      if (s.down !== p.down) {
        s.down = p.down
        if (!p.down) s.remote.reset()
      }
      s.riseAt = p.riseIn !== null ? view.clock + p.riseIn : null
    })
    const b = view.boss
    this.bossHp = b.hp
    this.bossStagger = b.stagger
    const status = [b.burn, b.chill, b.shock, b.vuln, b.slow, b.mark]
    status.forEach((left, i) => (this.statusUntil[i] = left !== null ? view.clock + left : 0))
    if (b.atk) {
      this.atkInfo.set(b.atk.id, { kind: b.atk.kind, hand: b.atk.hand })
      if (b.atk.id !== this.lastAtk) {
        this.lastAtk = b.atk.id
        if (!first) this.audio.warn()
        if (this.atkInfo.size > 60) {
          const oldest = this.atkInfo.keys().next().value
          if (oldest !== undefined) this.atkInfo.delete(oldest)
        }
      }
    }
    if (before && before.boss.phase !== b.phase) this.world.setPhase(b.phase)
    this.hazards.sync(view.zones, (a) => this.atkInfo.get(a) ?? null, clock)
    this.fields.sync(view.fields, clock)
    this.adds.sync(view.adds)
    if (view.ended && this.phase !== 'ended') this.finish(view.won)
  }

  private finish(won: boolean) {
    this.setPhase('ended')
    this.input.capture = false
    this.input.unlock()
    this.input.reset()
    this.hazards.clear()
    this.spells.clear()
    this.audio.setMusic(false)
    this.audio.beam(0)
    if (won) {
      this.deadT = 0
      this.adds.clear()
      this.audio.victory()
      this.audio.stagger()
    } else {
      this.audio.defeat()
    }
  }

  onEvent(e: RaidEvent) {
    if (this.mode !== 'battle') return
    switch (e.type) {
      case 'tick':
        this.onTick(e)
        break
      case 'cast':
        this.onCast(e)
        break
      case 'pong':
        this.clock.pong(e.t, e.clock)
        break
      case 'down': {
        const s = this.seats[e.seat]
        if (!s) break
        s.down = true
        s.revive = 0
        this.spells.stop(e.seat)
        const at = s.rig.chest(this.v1)
        this.fx.burst(at, 30, 0xff5a4a, { speed: 6, life: 0.9, up: 2 })
        this.fx.ring(this.v2.set(s.body.x, 0.2, s.body.z), 0.4, 3.5, 0.6, 0xff5a4a, { width: 0.25 })
        if (e.seat === this.me) {
          this.audio.down()
          this.dashT = this.burstT = 0
          this.channelT = 0
        } else {
          this.emit({ type: 'toast', text: `${this.nameOf(e.seat)} 倒下了！靠過去按住${this.touch ? '「救人」' : ' F '}救他` })
        }
        break
      }
      case 'rise': {
        const s = this.seats[e.seat]
        if (!s) break
        s.down = false
        s.revive = 0
        s.riseAt = null
        s.remote.reset()
        const at = this.v1.set(s.body.x, 0.2, s.body.z)
        this.fx.ring(at, 0.4, 4.5, 0.7, 0xfff0a0, { width: 0.3, glow: 3 })
        this.fx.burst(at.setY(1), 40, 0xfff0a0, { speed: 5, life: 1.1, up: 5, gravity: -2 })
        this.fx.light(at, 0xfff0a0, 160, 0.5, 20)
        this.audio.rise()
        if (e.seat === this.me) this.emit({ type: 'toast', text: e.soul ? '魂火燃起，你站起來了！' : e.by !== null ? `${this.nameOf(e.by)} 把你救起來了！` : '你站起來了！' })
        else if (e.by === this.me) this.emit({ type: 'toast', text: `你救起了 ${this.nameOf(e.seat)}！` })
        break
      }
      case 'stagger': {
        const clock = this.clock.now()
        this.staggerHint = clock + 6000
        this.hazards.cancel(clock)
        this.audio.stagger()
        this.pulse = 1
        this.post.flash = Math.max(this.post.flash, 0.5)
        const core = this.boss.core
        this.fx.explode(core, 0xffe9a8, 5, { sparks: 90, shake: 0.7 })
        this.fx.ring(this.v1.set(0, 0.4, 0), 3, 34, 0.9, 0xffe9a8, { width: 0.25, glow: 3 })
        this.emit({ type: 'banner', title: '癱瘓！', sub: '巨像動不了，全力輸出', tone: 'good' })
        break
      }
      case 'phase': {
        this.world.setPhase(e.phase)
        this.audio.phaseShift()
        this.audio.setMusic(true, e.phase)
        this.pulse = 1
        this.fx.ring(this.v1.set(0, 0.4, 0), 3, 60, 1.4, e.phase >= 3 ? 0xff4660 : 0x86b0ff, { width: 0.3, glow: 3 })
        this.fx.shake(0.6)
        this.emit({ type: 'banner', title: `第${['一', '二', '三'][e.phase - 1] ?? e.phase}階段・${PHASE_NAMES[e.phase - 1] ?? ''}`, sub: e.phase >= 3 ? '巨像陷入狂暴' : '巨像的攻勢變強了', tone: 'danger' })
        break
      }
      case 'add':
        this.adds.destroy(e.id)
        break
      case 'boom':
        this.adds.boom(e.ids, this.deadT < 0 ? this.boss : null)
        this.emit({ type: 'toast', text: '星屑爆炸了：巨像回復了一些生命' })
        break
      case 'dew': {
        const s = this.seats[e.seat]
        if (!s) break
        const at = s.rig.chest(this.v1)
        this.fx.explode(at, 0x9ff0ff, 1.2, { sparks: 24 })
        if (e.seat === this.me) {
          this.audio.pickup()
          this.emit({ type: 'toast', text: '撿到星露：回復生命' })
        }
        break
      }
    }
  }

  private nameOf(seat: number): string {
    return this.names[seat] ?? `法師 ${seat + 1}`
  }

  private onTick(e: TickEvent) {
    const now = performance.now()
    const clock = this.clock.now(now)
    for (const row of e.m) {
      const seat = row[0]
      if (seat === this.me) continue
      this.seats[seat]?.remote.push(row.slice(1), clock, now)
    }
    this.bossHp = e.b[0]
    this.bossStagger = e.b[1]
    this.bossYaw = e.b[2]
    if (e.hp) {
      e.hp.forEach((r, seat) => {
        const s = this.seats[seat]
        if (!s) return
        s.hp = r[0]
        s.shield = r[1]
        const was = s.ult
        s.ult = r[2]
        if (seat === this.me && was < ULT && s.ult >= ULT) {
          this.audio.ready()
          this.emit({ type: 'toast', text: `大招準備好了！${this.touch ? '' : '按 R 施放'}` })
        }
      })
    }
    if (e.d) for (const r of e.d) this.onDamage(r)
    if (e.h) {
      for (const [seat, amount] of e.h) {
        const s = this.seats[seat]
        if (!s) continue
        s.rig.hurt()
        const at = s.rig.chest(this.v1)
        this.fx.burst(at, 10, 0xff5a4a, { speed: 5, life: 0.4 })
        if (seat === this.me) {
          this.post.hurt = Math.min(1, this.post.hurt + 0.4 + amount / 120)
          this.fx.shake(0.3)
          this.audio.hurt()
          this.number(at.setY(at.y + 1.2), `-${Math.round(amount)}`, 'hurt mine')
        }
      }
    }
    if (e.heal) {
      for (const [seat, amount] of e.heal) {
        const s = this.seats[seat]
        if (!s || amount < 1) continue
        const at = s.rig.chest(this.v1)
        this.fx.burst(at, 6, 0x8dffa0, { speed: 2, life: 0.8, up: 2.5, gravity: -1 })
        if (seat === this.me) {
          this.audio.heal()
          this.number(at.setY(at.y + 1.2), `+${Math.round(amount)}`, 'heal mine')
        }
      }
    }
    if (e.rv) {
      for (const [seat, k] of e.rv) {
        const s = this.seats[seat]
        if (!s) continue
        s.revive = k
        s.reviveAt = now
      }
    }
  }

  /** 一筆打在 boss、星屑上的傷害：[誰, 目標, 傷害, 元素, 記號, 部位] */
  private onDamage(r: number[]) {
    const [seat, target, amount, element, mark, part] = r
    const mine = seat === this.me
    const pos = target === 0 ? this.boss.partPos(part, this.v1) : this.adds.position(target, this.v1)
    if (!pos) return
    const reaction = REACTIONS[mark]
    const big = mark === MARK.crit || mark === MARK.weak || reaction !== undefined
    if (target === 0) this.boss.flash(mark === MARK.dot ? 0.1 : 0.4)
    if (reaction !== undefined) {
      this.audio.react()
      this.fx.explode(pos, ELEMENT_COLOR[element] ?? 0xffffff, 2.4, { sparks: 36, shake: mine ? 0.2 : 0.08 })
      this.fx.ring(pos, 0.5, 6, 0.45, 0xffffff, { face: true, width: 0.2, glow: 3 })
    }
    if (mine) {
      this.hitT = 1
      this.hitCrit = big
      if (mark !== MARK.dot) this.audio.hit(big)
    } else if (!big && amount < 60) {
      // 別人的小傷害不跳數字，免得滿畫面都是
      return
    }
    if (mark === MARK.dot && !mine) return
    pos.x += rand(-1.6, 1.6)
    pos.y += rand(-0.6, 1.4) + (target === 0 && part === PART.body ? 1 : 0)
    pos.z += rand(-1.6, 1.6)
    let cls = `e${element}`
    if (mark === MARK.crit) cls += ' crit'
    else if (mark === MARK.weak) cls += ' weak'
    else if (mark === MARK.dot) cls += ' dot'
    else if (reaction !== undefined) cls += ' react'
    if (mine) cls += ' mine'
    const text = reaction !== undefined ? `${reaction} ${Math.round(amount)}` : mark === MARK.crit ? `${Math.round(amount)}!` : String(Math.round(amount))
    this.number(pos, text, cls)
  }

  private onCast(e: CastEvent) {
    const s = this.seats[e.seat]
    if (!s || e.seat === this.me) return
    const o = this.v1.fromArray(e.o)
    const dir = this.v2.fromArray(e.dir)
    if (dir.lengthSq() < 1e-6) dir.set(0, 0, 1)
    dir.normalize()
    const p = e.p ? this.v3.fromArray(e.p) : null
    // 從法杖的水晶出發比較好看（位置差不多的話）
    const tip = s.rig.tip(this.v4)
    if (tip.distanceTo(o) < 3.5 && !(s.cls === 'storm' && e.slot === 1)) o.copy(tip)
    this.perform(e.seat, s.cls, e.slot, e.id, o, dir, p, e.charged, false)
  }

  // ───────────────────────── 施法 ─────────────────────────

  /** 自己放一招；回傳放出去了沒有 */
  private cast(slot: number, clock: number, charged: boolean): boolean {
    const me = this.me
    const net = this.net
    if (me === null || !net) return false
    const s = this.seats[me]
    if (clock < this.readyAt[slot]) return false
    if (slot === 3 && s.ult < ULT) return false
    const spell = CLASSES[s.cls].spells[slot]
    const b = s.body
    const o = s.rig.tip(this.v1)
    const dir = this.v2.copy(this.aimPoint).sub(o)
    if (dir.lengthSq() < 0.5) dir.copy(this.aimDir)
    dir.normalize()
    let p: Vector3 | null = null
    if (spell.kind === 'ground') {
      // 最遠 45 公尺
      p = this.v3.set(this.aimPoint.x, 0, this.aimPoint.z)
      const dx = p.x - b.x
      const dz = p.z - b.z
      const d = Math.hypot(dx, dz)
      if (d > 45) p.set(b.x + (dx / d) * 45, 0, b.z + (dz / d) * 45)
    } else if (s.cls === 'storm' && slot === 1) {
      // 雷躍：往移動的方向閃（沒在走就往前），不能穿過巨像、不能出場
      const c = this.controls
      const sy = Math.sin(this.camYaw)
      const cy = Math.cos(this.camYaw)
      let wx = sy * c.forward - cy * c.strafe
      let wz = cy * c.forward + sy * c.strafe
      if (Math.hypot(wx, wz) < 0.2) {
        wx = sy
        wz = cy
      }
      const len = Math.hypot(wx, wz)
      dir.set(wx / len, 0, wz / len)
      o.set(b.x, b.y + 1, b.z)
      let x = b.x
      let z = b.z
      for (let i = 1; i <= 22; i++) {
        const nx = b.x + dir.x * BLINK * (i / 22)
        const nz = b.z + dir.z * BLINK * (i / 22)
        const r = Math.hypot(nx, nz)
        if (r > ARENA - 0.6 || r < BOSS_BLOCK) break
        x = nx
        z = nz
      }
      p = this.v3.set(x, b.y, z)
    } else if (s.cls === 'pyro' && slot === 2) {
      dir.set(Math.sin(this.camYaw), 0, Math.cos(this.camYaw))
    }
    const id = ++this.castId
    this.readyAt[slot] = clock + Math.max(spell.cd, slot === 3 ? 1.5 : 0) * 1000
    if (slot === 3) s.ult = 0
    net.cast({
      slot,
      id,
      o: [r2(o.x), r2(o.y), r2(o.z)],
      dir: [r3(dir.x), r3(dir.y), r3(dir.z)],
      ...(p ? { p: [r2(p.x), r2(p.y), r2(p.z)] } : {}),
      ...(charged ? { charged: true } : {}),
    })
    this.perform(me, s.cls, slot, id, o, dir, p, charged, true)
    this.aimT = slot === 0 ? 0.6 : 0.9
    if (s.cls === 'pyro' && slot === 2) {
      this.burstT = FLAME_DASH_TIME
      this.burstDir.copy(dir)
      this.dashT = 0
    } else if (s.cls === 'pyro' && slot === 3) {
      this.channelT = BEAM_TIME
    } else if (s.cls === 'storm' && slot === 1 && p) {
      b.x = p.x
      b.z = p.z
      this.camTarget.x = b.x
      this.camTarget.z = b.z
      this.forceSend = true
    }
    return true
  }

  /** 一招的畫面和聲音（自己的、別人的、電腦的都走這裡）；`local` 是自己放的，飛出去的要判定打中 */
  private perform(seat: number, cls: ClassId, slot: number, id: number, o: Vector3, dir: Vector3, p: Vector3 | null, charged: boolean, local: boolean) {
    const s = this.seats[seat]
    if (!s) return
    const def = CLASSES[cls]
    const spell = def.spells[slot]
    const fx = this.fx
    const spells = this.spells
    s.rig.cast(spell.pose, cls === 'pyro' && slot === 3 ? BEAM_TIME : 0)
    s.rig.flare = slot === 0 ? (charged ? 2.2 : 1.2) : 2.6
    this.audio.cast(cls, slot, local ? 0 : o.distanceTo(fx.listener), charged)
    const feet = this.v5.set(s.body.x, 0.25, s.body.z)
    const core = this.boss.core
    if (slot > 0) {
      fx.ring(feet, 0.4, slot === 3 ? 7 : 3.4, slot === 3 ? 0.8 : 0.45, def.color, { width: 0.25, glow: slot === 3 ? 3 : 2 })
      fx.light(this.v4.copy(o).addScaledVector(dir, 2.4), def.color, slot === 3 ? 130 : 60, 0.35, 18)
    }
    if (slot === 3) {
      fx.burst(feet.setY(1), 50, def.glow, { speed: 7, life: 1, up: 4, gravity: -1 })
      if (local) fx.shake(0.35)
    }
    switch (cls) {
      case 'pyro':
        if (slot === 0) spells.shoot(charged ? 'fireBig' : 'fire', o, dir, spell.speed ?? 55, id, local)
        else if (slot === 1 && p) {
          // 隕火：瞄準的地方先亮一下，隕石由 zones.ts 照伺服器的時間畫
          fx.flash(this.v4.set(p.x, 0.6, p.z), 5, def.color, 0.4, 2.4)
          fx.bolt(o, this.v4.set(o.x, o.y + 40, o.z), def.color, { width: 0.12, life: 0.3, jag: 0.4, glow: 3 })
        } else if (slot === 2) {
          s.trail = FLAME_DASH_TIME + 0.1
          fx.burst(feet.setY(1), 30, def.color, { speed: 9, life: 0.6, dir: this.v4.copy(dir).negate() })
        } else if (slot === 3) spells.channel(seat, id, local, BEAM_TIME)
        break
      case 'cryo':
        if (slot === 0) spells.shoot('shard', o, dir, spell.speed ?? 75, id, local)
        else if (slot === 1) spells.shoot('lance', o, dir, spell.speed ?? 62, id, local)
        else if (slot === 2) fx.burst(feet.setY(0.4), 40, 0xbff4ff, { speed: 8, life: 0.8, up: 3, gravity: 6 })
        else {
          fx.flash(core, 30, 0x9fe6ff, 0.6, 2.4, 0.5)
          fx.ring(this.v4.set(0, 0.4, 0), 2, 16, 0.9, 0x9fe6ff, { width: 0.3, glow: 3 })
        }
        break
      case 'storm':
        if (slot === 0) spells.zap(o, dir, id, local)
        else if (slot === 1) {
          const to = p ? this.v4.set(p.x, p.y + 1, p.z) : this.v4.copy(o).addScaledVector(dir, BLINK)
          fx.bolt(o, to, def.glow, { width: 0.22, life: 0.3, jag: 0.9, fork: 2, glow: 3.4 })
          fx.flash(o, 3.4, def.color, 0.25, 2.6)
          fx.flash(to, 4, def.glow, 0.3, 2.8)
          fx.burst(to, 24, def.glow, { speed: 8, life: 0.4 })
        } else if (slot === 2) {
          fx.bolt(o, core, def.color, { width: 0.2, life: 0.35, jag: 1.2, fork: 2, glow: 3.2 })
          fx.ring(core, 1, 8, 0.6, def.color, { face: true, width: 0.2, glow: 3 })
          this.boss.flash(0.8)
        } else {
          fx.flash(this.v4.set(0, 40, 0), 60, def.color, 0.7, 2.2, 0.3)
        }
        break
      case 'lumen':
        if (slot === 0) spells.shoot('arrow', o, dir, spell.speed ?? 60, id, local)
        else if (slot === 1) fx.burst(feet.setY(0.3), 40, 0x8dffa0, { speed: 6, life: 1, up: 4, gravity: -1 })
        else if (slot === 2) {
          for (const a of this.seats) {
            if (a.down || Math.hypot(a.body.x - s.body.x, a.body.z - s.body.z) > 14) continue
            const at = a.rig.chest(this.v4)
            fx.ring(at, 0.3, 2.2, 0.5, 0xffe9a8, { face: true, width: 0.25, glow: 3 })
            fx.burst(at, 14, 0xffe9a8, { speed: 3, life: 0.7 })
          }
        } else {
          // 復甦聖歌：每個人身上一道光柱
          for (const a of this.seats) {
            const at = this.v4.set(a.body.x, 0.2, a.body.z)
            fx.bolt(this.v3.set(a.body.x, 45, a.body.z), at, 0xfff3c0, { width: 0.5, life: 0.7, jag: 0.15, segs: 4, glow: 3.4 })
            fx.ring(at, 0.4, 5, 0.8, 0xfff3c0, { width: 0.3, glow: 3 })
            fx.burst(at.setY(1), 36, 0xfff3c0, { speed: 4, life: 1.2, up: 5, gravity: -2 })
          }
          fx.bolt(this.v3.set(0, 60, 0), core, 0xfff3c0, { width: 0.9, life: 0.6, jag: 0.3, segs: 5, glow: 3.6 })
          fx.explode(core, 0xfff3c0, 5, { sparks: 60 })
          this.post.flash = Math.max(this.post.flash, 0.35)
        }
        break
    }
  }

  // ───────────────────────── 每一格 ─────────────────────────

  private readonly frame = (at: number) => {
    if (this.disposed) return
    this.raf = requestAnimationFrame(this.frame)
    const raw = (at - this.last) / 1000
    this.last = at
    const dt = clamp(raw, 0.001, 0.05)
    this.time += dt
    this.measure(raw)
    this.actions.length = 0
    this.input.read(this.controls, this.lookDelta, this.actions, dt)

    const view = this.view
    const battle = this.mode === 'battle' && view !== null
    const clock = battle ? (view.ended ? view.clock : this.clock.now()) : 0

    if (battle) this.stepBattle(dt, clock, view)
    else if (this.mode === 'preview') this.stepPreview(dt)
    else this.stepShowroom(dt)

    // 角色
    const spots = this.heroSpots
    spots.length = 0
    this.seats.forEach((s, seat) => {
      const b = s.body
      s.rig.update(dt, this.time, b, s.down, s.shield > 0)
      spots.push(b)
      const ring = s.ring
      ring.mesh.position.set(b.x, 0, b.z)
      const mine = seat === this.me
      ring.mesh.scale.setScalar(s.down ? 1.7 + 0.2 * Math.sin(this.time * 5) : 1.05)
      ring.u.uAlpha.value = this.mode === 'battle' ? (s.down ? 1.2 : mine ? 0.75 : 0.45) * clamp(1 - b.y / 3, 0.25, 1) : 0.3
      if (s.trail > 0) {
        s.trail -= dt
        const color = CLASSES[s.cls].color
        for (let i = 0; i < 5; i++) {
          this.fx.spark(b.x + rand(-0.4, 0.4), b.y + rand(0.2, 1.6), b.z + rand(-0.4, 0.4), rand(-1, 1), rand(0.5, 3), rand(-1, 1), Math.random() < 0.3 ? 0xffd070 : color, rand(0.5, 1.1), rand(0.3, 0.7), -1, 1, 2)
        }
      }
    })

    // boss
    const input = this.bossInput
    input.clock = clock
    if (this.deadT >= 0) this.deadT += dt
    input.dead = this.deadT
    this.boss.update(dt, this.time, input)

    this.hazards.update(clock, dt, this.time, this.deadT < 0 ? this.boss : null)
    this.fields.update(clock, dt, this.time, this.deadT < 0 ? this.boss : null)
    this.adds.update(clock, dt, this.time, this.camera, this.deadT < 0 ? this.boss : null)
    this.spells.update(dt, this.time)

    // 鏡頭震動
    const cam = this.camera
    const shake = this.fx.trauma * this.fx.trauma
    if (shake > 0.0005) {
      cam.position.x += rand(-1, 1) * shake * 0.4
      cam.position.y += rand(-1, 1) * shake * 0.3
      cam.rotation.z += rand(-1, 1) * shake * 0.035
    }
    const fov = this.lens(this.fov)
    if (Math.abs(cam.fov - fov) > 0.05) {
      cam.fov += (fov - cam.fov) * (1 - Math.exp(-dt * 9))
      cam.updateProjectionMatrix()
    }
    cam.updateMatrixWorld()

    const scale = (this.renderer.domElement.height * 0.5) / Math.tan((cam.fov * Math.PI) / 360)
    this.fx.listener.copy(this.camTarget)
    this.fx.update(dt, cam, scale)
    this.pulse = Math.max(this.pulse * Math.exp(-dt * 3), this.fx.trauma * 0.5)
    const dread = battle ? this.dread(view, clock) : 0
    this.world.update(dt, this.time, cam, spots, this.pulse, dread, scale)

    this.post.hurt = Math.max(0, this.post.hurt - dt * 1.6)
    this.post.flash = Math.max(0, this.post.flash - dt * 1.8)
    const me = this.me !== null ? this.seats[this.me] : null
    const grey = this.mode === 'battle' && ((me?.down ?? false) || (this.phase === 'ended' && view !== null && !view.won)) ? 0.85 : 0
    this.post.grey += (grey - this.post.grey) * (1 - Math.exp(-dt * 3))

    this.tele.render(this.renderer)
    this.post.render(this.scene, cam, this.time)

    this.audio.tick()
    this.audio.beam(Math.max(this.hazards.humming, this.channelT > 0 ? 0.8 : 0))
    this.updateNumbers(dt)
    this.fillHud(clock, view)
    this.draw(this.frameData)
  }

  private stepPreview(dt: number) {
    this.orbit += dt * 0.06
    const a = this.orbit
    const cam = this.camera
    this.camTarget.set(0, 7.5, 0)
    cam.position.set(Math.sin(a) * 39, 6.5 + Math.sin(a * 0.7) * 1.5, Math.cos(a) * 39)
    cam.lookAt(0, 8.5, 0)
    this.fov = 55
    const input = this.bossInput
    input.yaw = Math.sin(this.time * 0.2) * 0.3
    input.phase = 1
    input.exposed = false
    input.staggered = false
    input.immune = false
    input.atk = null
    input.zones = []
    input.awake = 1
    input.chilled = false
    // 每隔一下子有人對著巨像放一發
    this.demoT -= dt
    if (this.demoT <= 0 && this.seats.length) {
      this.demoT = rand(0.35, 0.9)
      const seat = Math.floor(Math.random() * this.seats.length)
      const s = this.seats[seat]
      const o = s.rig.tip(this.v1)
      const to = this.boss.randomPoint(this.v2)
      const dir = to.sub(o).normalize()
      s.body.aimYaw = Math.atan2(dir.x, dir.z)
      s.body.aimPitch = Math.asin(clamp(dir.y, -1, 1))
      s.body.aiming = true
      this.perform(seat, s.cls, 0, 0, o, dir, null, s.cls === 'pyro' && Math.random() < 0.4, false)
    }
  }

  private stepShowroom(dt: number) {
    const s = this.seats[0]
    const cam = this.camera
    const sway = Math.sin(this.time * 0.35) * 0.35
    this.camTarget.set(0, 1.2, 30)
    cam.position.set(Math.sin(sway) * 4.4, 1.55, 30 + Math.cos(sway) * 4.4)
    cam.lookAt(0, 1.3, 30)
    this.fov = 46
    const input = this.bossInput
    input.yaw = 0
    input.phase = 1
    input.exposed = false
    input.staggered = false
    input.immune = false
    input.atk = null
    input.zones = []
    input.awake = 0.15
    input.chilled = false
    // 輪流擺出四招的姿勢
    this.showT += dt
    if (s && this.showT > 2.6) {
      this.showT = 0
      const spells = CLASSES[s.cls].spells
      const spell = spells[Math.floor(Math.random() * spells.length)]
      s.rig.cast(spell.pose)
      s.rig.flare = 2
      const tip = s.rig.tip(this.v1)
      this.fx.burst(tip, 14, CLASSES[s.cls].glow, { speed: 2.5, life: 0.7, size: 0.16 })
    }
  }

  private stepBattle(dt: number, clock: number, view: RaidView) {
    const now = performance.now()
    // 開打前的倒數
    if (!view.ended) {
      if (clock < 0) {
        this.setPhase('countdown')
        const n = Math.ceil(-clock / 1000)
        if (n !== this.countN) {
          this.countN = n
          if (n <= 3) {
            this.emit({ type: 'countdown', n })
            this.audio.count(false)
          }
          if (n === 2) this.audio.phaseShift()
        }
      } else if (this.phase === 'countdown' || this.countN > 0) {
        const fresh = this.phase === 'countdown'
        this.countN = 0
        this.setPhase('battle')
        this.audio.setMusic(true, view.boss.phase)
        if (fresh) {
          this.emit({ type: 'countdown', n: 0 })
          this.audio.count(true)
        }
      }
    }

    // 別人的角色
    this.seats.forEach((s, seat) => {
      if (seat === this.me) return
      if (!s.down) s.remote.apply(s.body, clock, dt)
      else {
        s.body.vx = s.body.vz = 0
        s.body.y = Math.max(0, s.body.y - dt * 6)
      }
      if (now - s.reviveAt > 400) s.revive = Math.max(0, s.revive - dt)
    })

    // boss 的狀態
    const b = view.boss
    const input = this.bossInput
    const live = !view.ended
    input.yaw = this.bossYaw
    input.phase = b.phase
    input.exposed = b.exposed && live
    input.staggered = live && ((b.staggerUntil !== null && clock < b.staggerUntil) || clock < this.staggerHint)
    if (b.staggerUntil === null && this.staggerHint - clock < 5500) this.staggerHint = 0
    input.immune = live && (clock < 0 || (b.immune && view.clock >= 0))
    input.atk = live ? b.atk : null
    input.zones = live ? view.zones : []
    input.awake = clamp(1 + (clock + 1000) / 3600, 0.15, 1)
    input.chilled = clock < this.statusUntil[4]
    if (live && clock >= 0) this.statusFx(dt, clock)

    if (this.me !== null) this.stepLocal(dt, clock, view)
    else this.stepSpectator(dt)

    // 連線
    const net = this.net
    const me = this.me
    if (net && me !== null && live) {
      const s = this.seats[me]
      this.sendT += dt
      if (!s.down && (this.sendT >= SEND_EVERY || this.forceSend)) {
        this.sendT = 0
        this.forceSend = false
        net.state(encodeState(s.body, clock))
      }
      this.hitSendT += dt
      if (this.pendingHits.length && this.hitSendT >= HIT_EVERY) {
        this.hitSendT = 0
        net.hits(this.pendingHits.splice(0, 12))
      }
    } else {
      this.pendingHits.length = 0
    }
    if (net && live) {
      this.pingT -= dt
      if (this.pingT <= 0) {
        this.pings++
        this.pingT = this.pings < PING_BURST ? PING_FIRST : PING_EVERY
        net.ping(performance.now())
      }
    }
  }

  /** boss 身上的元素：燒、結霜、觸電、雷印 */
  private statusFx(dt: number, clock: number) {
    this.statusT += dt
    if (this.statusT < 0.08) return
    this.statusT = 0
    const fx = this.fx
    const boss = this.boss
    const u = this.statusUntil
    if (clock < u[0]) {
      const p = boss.randomPoint(this.v1)
      fx.spark(p.x, p.y, p.z, rand(-0.5, 0.5), rand(2, 5), rand(-0.5, 0.5), Math.random() < 0.3 ? 0xffd070 : 0xff5a1a, rand(0.6, 1.3), rand(0.4, 0.8), -1, 1, 2)
    }
    if (clock < u[1] || clock < u[4]) {
      const p = boss.randomPoint(this.v1)
      fx.spark(p.x, p.y, p.z, rand(-0.6, 0.6), rand(-1.5, -0.3), rand(-0.6, 0.6), 0xcff4ff, rand(0.25, 0.5), rand(0.7, 1.2), 0, 0.5, 1.8)
    }
    if (clock < u[2] && Math.random() < 0.35) {
      const a = boss.randomPoint(this.v1)
      const c = boss.randomPoint(this.v2)
      fx.bolt(a, c, 0xc3a6ff, { width: 0.07, life: 0.14, jag: 0.8, glow: 3 })
    }
    if (clock < u[5] && Math.random() < 0.3) {
      fx.ring(boss.core, 4.6, 5.4, 0.5, 0xb898ff, { face: true, width: 0.28, glow: 1.4 })
    }
  }

  /** 「蝕」詠唱到哪了（天色跟著變暗） */
  private dread(view: RaidView, clock: number): number {
    if (view.ended) return 0
    for (const z of view.zones) {
      if (z.k !== 'nova') continue
      if (clock < z.t1) return clamp((clock - z.t0) / Math.max(1, z.t1 - z.t0), 0, 1)
      return clamp(1 - (clock - z.t1) / 1200, 0, 1)
    }
    return 0
  }

  private stepSpectator(dt: number) {
    const n = this.seats.length
    if (!n) return
    if (this.seats[this.focus]?.down && this.seats.some((s) => !s.down)) this.cycleFocus()
    const s = this.seats[this.focus] ?? this.seats[0]
    const b = s.body
    if (this.phase === 'ended') {
      this.orbitBoss(dt)
      return
    }
    this.camYaw = wrapAngle(this.camYaw + wrapAngle(b.aimYaw - this.camYaw) * Math.min(1, dt * 4))
    this.camPitch += (clamp(b.aimPitch, -0.3, 0.7) - this.camPitch) * Math.min(1, dt * 4)
    this.follow(dt, b, CAM_DIST + 2.5, 0)
    this.fov = FOV
    this.aimOn = 0
  }

  /** 結算：鏡頭繞著巨像 */
  private orbitBoss(dt: number) {
    this.orbit += dt * 0.12
    const k = 1 - Math.exp(-dt * 1.5)
    const cam = this.camera
    this.camTarget.lerp(this.v1.set(0, 7, 0), k)
    const a = this.orbit
    this.v2.set(Math.sin(a) * 34, 9, Math.cos(a) * 34)
    cam.position.lerp(this.v2, k)
    cam.lookAt(this.camTarget)
    this.fov = 55
  }

  /** 直的畫面左右太窄：把視角拉寬到左右至少看得到 58 度 */
  private lens(fov: number) {
    const aspect = this.width / Math.max(1, this.height)
    if (aspect >= 1) return fov
    const wide = (Math.atan(Math.tan((58 * Math.PI) / 360) / aspect) * 360) / Math.PI
    return Math.min(96, Math.max(fov, wide))
  }

  /** 鏡頭跟在角色後面：照 `camYaw`、`camPitch` 的方向看 */
  private follow(dt: number, b: HeroBody, want: number, shoulder: number) {
    const cam = this.camera
    const t = this.camTarget
    const k = 1 - Math.exp(-dt * 22)
    t.x += (b.x - t.x) * k
    t.z += (b.z - t.z) * k
    t.y += (b.y + EYE - t.y) * (1 - Math.exp(-dt * 12))
    const cp = Math.cos(this.camPitch)
    const sp = Math.sin(this.camPitch)
    const sy = Math.sin(this.camYaw)
    const cy = Math.cos(this.camYaw)
    this.aimDir.set(sy * cp, sp, cy * cp)
    // 往上看時鏡頭會往下掉：拉近一點，再往下就貼著地面走（角色滑到畫面下緣，不會整個擋在前面）
    const lift = 0.5
    const floor = 0.8
    let dist = want
    if (sp > 0.02) dist = Math.max(want * 0.72, Math.min(dist, (t.y + lift - floor) / sp))
    this.camDist += (dist - this.camDist) * (1 - Math.exp(-dt * 10))
    const d = this.camDist
    cam.position.set(t.x - this.aimDir.x * d - cy * shoulder, Math.max(floor, t.y - this.aimDir.y * d + lift), t.z - this.aimDir.z * d + sy * shoulder)
    cam.lookAt(this.v1.copy(cam.position).addScaledVector(this.aimDir, 40))
    cam.updateMatrixWorld()
  }

  /** 準星對著哪裡：巨像、星屑或地面 */
  private solveAim() {
    const cam = this.camera
    const start = this.camDist * 0.85
    const from = this.v1.copy(cam.position).addScaledVector(this.aimDir, start)
    const to = this.v2.copy(cam.position).addScaledVector(this.aimDir, 140)
    let best = 140
    let on = 0
    if (this.aimDir.y < -0.01) {
      const t = -cam.position.y / this.aimDir.y
      if (t < best) best = t
    }
    if (this.deadT < 0) {
      const part = this.boss.sweep(from, to, 0.05, this.v3)
      if (part >= 0 && this.boss.hitT + start < best) {
        best = this.boss.hitT + start
        on = part === PART.head || part === PART.core ? 2 : 1
      }
    }
    const add = this.adds.sweep(from, to, 0.05, this.v3)
    if (add >= 0 && this.adds.hitT + start < best) {
      best = this.adds.hitT + start
      on = 3
    }
    this.aimOn = on
    this.aimPoint.copy(cam.position).addScaledVector(this.aimDir, best)
  }

  /** 觸控：開火時準星往最近的目標靠過去一點 */
  private assist(dt: number, b: HeroBody) {
    let best = 0.45
    let goalYaw = 0
    let goalPitch = 0
    let found = false
    const consider = (x: number, y: number, z: number) => {
      const dx = x - b.x
      const dy = y - (b.y + EYE)
      const dz = z - b.z
      const yaw = Math.atan2(dx, dz)
      const pitch = Math.atan2(dy, Math.hypot(dx, dz))
      const off = Math.hypot(wrapAngle(yaw - this.camYaw), pitch - this.camPitch)
      if (off < best) {
        best = off
        goalYaw = yaw
        goalPitch = pitch
        found = true
      }
    }
    if (this.deadT < 0) {
      const core = this.boss.core
      consider(core.x, core.y, core.z)
      const head = this.boss.headPos
      consider(head.x, head.y, head.z)
    }
    for (const a of this.view?.adds ?? []) consider(a.x, 1.9, a.z)
    if (!found) return
    const k = Math.min(1, dt * 3.5)
    this.camYaw = wrapAngle(this.camYaw + wrapAngle(goalYaw - this.camYaw) * k)
    this.camPitch += (goalPitch - this.camPitch) * k
  }

  private stepLocal(dt: number, clock: number, view: RaidView) {
    const me = this.me
    if (me === null) return
    const s = this.seats[me]
    const b = s.body
    const c = this.controls
    const fx = this.fx
    const live = (this.phase === 'battle' || this.phase === 'countdown') && !this.hold
    const able = live && !s.down
    const color = CLASSES[s.cls].color

    if (this.phase === 'ended') {
      b.vx = b.vz = 0
      b.charging = b.dashing = b.reviving = false
      this.orbitBoss(dt)
      this.aimOn = 0
      return
    }

    // 轉頭
    if (!this.hold) {
      this.camYaw = wrapAngle(this.camYaw - this.lookDelta.x)
      this.camPitch = clamp(this.camPitch - this.lookDelta.y, -1.15, 1.3)
    }
    if (this.touch && able && c.fire) this.assist(dt, b)

    // 想往哪走
    const sy = Math.sin(this.camYaw)
    const cy = Math.cos(this.camYaw)
    let wx = 0
    let wz = 0
    if (able) {
      wx = sy * c.forward - cy * c.strafe
      wz = cy * c.forward + sy * c.strafe
    }

    // 旁邊有沒有倒下的人可以救
    this.reviveSeat = -1
    if (able) {
      let near = REVIVE_REACH
      this.seats.forEach((o, seat) => {
        if (seat === me || !o.down) return
        const d = Math.hypot(o.body.x - b.x, o.body.z - b.z)
        if (d <= near) {
          near = d
          this.reviveSeat = seat
        }
      })
    }
    if (this.reviveSeat >= 0 !== this.couldRevive) {
      this.couldRevive = this.reviveSeat >= 0
      this.emit({ type: 'revive', can: this.couldRevive })
    }
    b.reviving = this.reviveSeat >= 0 && c.revive && b.grounded && this.channelT <= 0
    this.channelT = Math.max(0, this.channelT - dt)
    const channeling = this.channelT > 0 && this.spells.channeling(me)
    if (!channeling) this.channelT = 0

    // 跳、衝刺、技能
    this.dashes = Math.min(MOVE.dashes, this.dashes + dt / MOVE.dashRecharge)
    for (const a of this.actions) {
      if (a === 'menu') {
        this.emit({ type: 'pad' })
        continue
      }
      if (!able) continue
      if (a === 'jump') {
        if (b.grounded) {
          b.vy = MOVE.jump
          b.grounded = false
          this.jumps = 1
          this.audio.jump()
        } else if (this.jumps < 2) {
          b.vy = MOVE.jump2
          this.jumps = 2
          this.audio.jump()
          fx.ring(this.v1.set(b.x, b.y + 0.1, b.z), 0.3, 1.6, 0.3, color, { width: 0.3 })
          fx.burst(this.v1, 10, color, { speed: 3, life: 0.35, gravity: 6 })
        }
      } else if (a === 'dash') {
        if (this.dashes >= 1 && this.dashT <= 0 && this.burstT <= 0) {
          this.dashes -= 1
          this.dashT = MOVE.dashTime
          const len = Math.hypot(wx, wz)
          if (len > 0.2) this.dashDir.set(wx / len, 0, wz / len)
          else this.dashDir.set(sy, 0, cy)
          b.dashing = true
          this.forceSend = true
          this.audio.dash()
          fx.ring(this.v1.set(b.x, b.y + 0.9, b.z), 0.3, 1.8, 0.28, color, { width: 0.35, normal: this.dashDir })
        }
      } else if (a === 'skill1' || a === 'skill2' || a === 'ult') {
        this.queued = a === 'skill1' ? 1 : a === 'skill2' ? 2 : 3
        this.queuedT = 0.35
      }
    }

    // 移動
    const speed = !able || b.reviving ? 0 : channeling || b.charging ? MOVE.castSpeed : MOVE.speed
    if (this.burstT > 0 && able) {
      this.burstT -= dt
      const v = FLAME_DASH / FLAME_DASH_TIME
      b.vx = this.burstDir.x * v
      b.vz = this.burstDir.z * v
      b.vy = 0
      if (this.burstT <= 0) {
        b.vx *= 0.15
        b.vz *= 0.15
        fx.ring(this.v1.set(b.x, 0.25, b.z), 0.4, 3.2, 0.4, color, { width: 0.3 })
      }
    } else if (this.dashT > 0 && able) {
      this.dashT -= dt
      b.vx = this.dashDir.x * MOVE.dash
      b.vz = this.dashDir.z * MOVE.dash
      b.vy = 0
      for (let i = 0; i < 3; i++) fx.spark(b.x + rand(-0.3, 0.3), b.y + rand(0.3, 1.5), b.z + rand(-0.3, 0.3), 0, rand(0, 1), 0, color, rand(0.3, 0.6), rand(0.2, 0.4), 0, 1, 1.8)
      if (this.dashT <= 0) {
        b.dashing = false
        b.vx *= 0.3
        b.vz *= 0.3
      }
    } else {
      this.dashT = this.burstT = 0
      b.dashing = false
      const tx = wx * speed
      const tz = wz * speed
      const acc = (b.grounded ? MOVE.accel : MOVE.airAccel) * dt
      const dx = tx - b.vx
      const dz = tz - b.vz
      const dl = Math.hypot(dx, dz)
      if (dl <= acc) {
        b.vx = tx
        b.vz = tz
      } else {
        b.vx += (dx / dl) * acc
        b.vz += (dz / dl) * acc
      }
      if (!b.grounded) b.vy -= MOVE.gravity * dt
    }
    b.x += b.vx * dt
    b.y += b.vy * dt
    b.z += b.vz * dt
    if (b.y <= 0) {
      if (!b.grounded && b.vy < -8) {
        fx.ring(this.v1.set(b.x, 0.2, b.z), 0.3, 1.8, 0.3, 0xcfd6e6, { width: 0.25, glow: 1.2 })
        fx.burst(this.v1, 6, 0x4a4656, { speed: 2.5, size: 0.9, life: 0.6, grow: 1.2, smoke: true })
      }
      b.y = 0
      b.vy = 0
      b.grounded = true
      this.jumps = 0
    }
    // 場地的邊緣、巨像的身體
    const r = Math.hypot(b.x, b.z)
    if (r > ARENA - 0.6) {
      const k = (ARENA - 0.6) / r
      b.x *= k
      b.z *= k
    } else if (r < BOSS_BLOCK) {
      if (r < 1e-3) b.z = BOSS_BLOCK
      else {
        const k = BOSS_BLOCK / r
        b.x *= k
        b.z *= k
      }
    }

    // 身體的方向：施法時朝準星，不然朝移動的方向
    this.aimT = Math.max(0, this.aimT - dt)
    const aiming = able && (this.aimT > 0 || b.charging || channeling)
    b.aiming = aiming
    const moving = Math.hypot(b.vx, b.vz) > 0.6
    const goal = aiming ? this.camYaw : moving ? Math.atan2(b.vx, b.vz) : b.yaw
    b.yaw = wrapAngle(b.yaw + wrapAngle(goal - b.yaw) * Math.min(1, dt * (aiming ? 22 : 12)))
    b.aimYaw = this.camYaw
    b.aimPitch = this.camPitch

    this.follow(dt, b, s.down ? CAM_DIST + 3 : CAM_DIST, s.down ? 0 : this.width < this.height ? SHOULDER * 0.45 : SHOULDER)
    this.fov = FOV + (this.dashT > 0 || this.burstT > 0 ? 9 : 0) + (channeling ? -4 : 0)
    this.solveAim()

    // 施法
    const canCast = able && this.phase === 'battle' && clock >= 0 && !b.reviving && !channeling && this.burstT <= 0
    if (canCast) {
      if (c.fire) {
        if (s.cls === 'pyro') {
          if (!this.fireHeld) {
            this.chargeT = 0
            this.chargeReady = false
            this.cast(0, clock, false)
          } else {
            this.chargeT += dt
            if (this.chargeT >= CHARGE_TIME && this.cast(0, clock, true)) this.chargeT = 0
          }
          b.charging = this.chargeT > 0.14
          if (b.charging) {
            // 火星往法杖聚過去
            const tip = s.rig.tip(this.v1)
            const k = this.chargeT / CHARGE_TIME
            const a = Math.random() * Math.PI * 2
            const u = Math.random() * 2 - 1
            const q = Math.sqrt(1 - u * u) * (1.2 - k * 0.6)
            fx.spark(tip.x + Math.cos(a) * q, tip.y + u * 0.8, tip.z + Math.sin(a) * q, -Math.cos(a) * q * 4, -u * 3, -Math.sin(a) * q * 4, color, rand(0.15, 0.3) + k * 0.2, 0.25, 0, 0, 2.2)
            s.rig.flare = Math.max(s.rig.flare, k * 2)
            this.aimT = 0.3
          }
        } else {
          this.cast(0, clock, false)
        }
      } else {
        this.chargeT = 0
        b.charging = false
      }
      if (this.queued >= 0) {
        this.queuedT -= dt
        if (this.cast(this.queued, clock, false) || this.queuedT <= 0) this.queued = -1
      }
    } else {
      this.chargeT = 0
      b.charging = false
      if (this.queued >= 0 && (this.queuedT -= dt) <= 0) this.queued = -1
    }
    this.fireHeld = c.fire && canCast

    this.hitT = Math.max(0, this.hitT - dt * 4)
    this.alert = able && this.phase === 'battle' ? this.danger(b, clock, view) : null
  }

  /** 腳下現在危不危險：震波快到了要跳、站在紅圈裡要走、「蝕」要躲進結界 */
  private danger(b: HeroBody, clock: number, view: RaidView): Alert {
    let alert: Alert = null
    for (const z of view.zones) {
      if (clock < z.t0 || clock > z.t2 + 100) continue
      if (z.k === 'ring') {
        if (clock < z.t1 - 200) continue
        const r = (z.v * Math.max(0, clock - z.t1)) / 1000
        if (r > z.max) continue
        const d = Math.hypot(b.x - z.x, b.z - z.z)
        const eta = (d - r) / z.v + Math.max(0, z.t1 - clock) / 1000
        if (eta > -0.08 && eta < 0.5) return 'jump'
      } else if (z.k === 'nova') {
        if (clock < z.t1 && !z.safe.some((s) => Math.hypot(b.x - s[0], b.z - s[1]) <= s[2] - 0.4)) alert = 'shelter'
      } else if (z.k === 'circle') {
        if (clock < z.t1 && alert === null && Math.hypot(b.x - z.x, b.z - z.z) < z.r + 0.2) alert = 'move'
      } else if (z.k === 'sector') {
        if (clock < z.t1 && alert === null) {
          const dx = b.x - z.x
          const dz = b.z - z.z
          const d = Math.hypot(dx, dz)
          if (d <= z.r1 && d >= z.r0 && Math.abs(wrapAngle(Math.atan2(dx, dz) - z.yaw)) <= z.half) alert = 'move'
        }
      }
    }
    return alert
  }

  // ───────────────────────── 介面 ─────────────────────────

  /** 場景裡的一點在畫面上的位置；回傳是不是在鏡頭前面 */
  private project(p: Vector3): boolean {
    const v = this.v5.copy(p).project(this.camera)
    this.screen.x = (v.x * 0.5 + 0.5) * this.width
    this.screen.y = (-v.y * 0.5 + 0.5) * this.height
    return v.z < 1
  }

  /** 跳一個數字（傷害、補血） */
  private number(pos: Vector3, text: string, cls: string) {
    let n = this.numbers[0]
    for (const x of this.numbers) {
      if (x.age >= x.life) {
        n = x
        break
      }
      if (x.age / x.life > n.age / n.life) n = x
    }
    n.pos.copy(pos)
    n.age = 0
    n.life = cls.includes('react') || cls.includes('crit') ? 1.25 : 0.9
    // 一個一個往旁邊、往上錯開，同時跳出來的數字才不會疊在一起
    this.lane = (this.lane + 1) % 6
    n.dx = (this.lane % 2 ? 1 : -1) * rand(14, 46)
    n.dy = (this.lane % 3) * 24
    n.scale = cls.includes('react') ? 1.25 : cls.includes('crit') || cls.includes('weak') ? 1.15 : 1
    n.el.textContent = text
    n.el.className = `raid-num ${cls}`
    n.el.style.display = ''
  }

  private updateNumbers(dt: number) {
    for (const n of this.numbers) {
      if (n.age >= n.life) continue
      n.age += dt
      if (n.age >= n.life) {
        n.el.style.display = 'none'
        continue
      }
      const k = n.age / n.life
      if (!this.project(n.pos)) {
        n.el.style.opacity = '0'
        continue
      }
      const pop = k < 0.12 ? 0.6 + (k / 0.12) * 0.7 : 1.3 - Math.min(1, (k - 0.12) / 0.2) * 0.3
      const x = this.screen.x + n.dx * (0.5 + 0.5 * k)
      const y = this.screen.y - n.dy - 46 * k * (2 - k)
      n.el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -50%) scale(${(pop * n.scale).toFixed(3)})`
      n.el.style.opacity = k > 0.7 ? ((1 - k) / 0.3).toFixed(2) : '1'
    }
  }

  private mark(i: number, kind: MarkKind, seat: number, pos: Vector3, k: number, edge: boolean): number {
    const marks = this.frameData.marks
    if (i >= marks.length) return i
    const front = this.project(pos)
    let { x, y } = this.screen
    const w = this.width
    const h = this.height
    const pad = 44
    const inside = front && x >= pad && x <= w - pad && y >= pad + 30 && y <= h - pad
    if (!inside && !edge) return i
    const m = marks[i]
    m.on = true
    m.kind = kind
    m.seat = seat
    m.k = k
    m.off = !inside
    if (!inside) {
      // 貼在畫面邊緣、指著那個方向
      let dx = x - w / 2
      let dy = y - h / 2
      if (!front) {
        dx = -dx
        dy = -dy
      }
      const len = Math.hypot(dx, dy) || 1
      const s = Math.min((w / 2 - pad) / Math.abs(dx / len || 1e-6), (h / 2 - pad - 20) / Math.abs(dy / len || 1e-6))
      x = w / 2 + (dx / len) * s
      y = h / 2 + (dy / len) * s
      m.angle = Math.atan2(dy, dx)
    } else {
      m.angle = 0
    }
    m.x = x
    m.y = y
    return i + 1
  }

  private fillHud(clock: number, view: RaidView | null) {
    const f = this.frameData
    f.phase = this.phase
    f.clock = clock
    f.me = this.me
    for (const m of f.marks) m.on = false
    this.seats.forEach((s, seat) => {
      const o = f.seats[seat]
      if (!o) return
      o.hp = s.hp
      o.maxHp = s.maxHp
      o.shield = s.shield
      o.ult = s.ult
      o.down = s.down
      o.revive = s.revive
      o.cls = s.cls
    })
    if (this.mode !== 'battle' || !view) return
    const me = this.me !== null ? this.seats[this.me] : null
    if (me) {
      const spells = CLASSES[me.cls].spells
      f.cls = me.cls
      f.down = me.down
      f.riseIn = me.down && me.riseAt !== null ? Math.max(0, (me.riseAt - clock) / 1000) : -1
      for (let i = 0; i < 4; i++) {
        f.cd[i] = Math.max(0, (this.readyAt[i] - clock) / 1000)
        f.cdMax[i] = spells[i].cd
      }
      f.dashes = this.dashes
      const charge = me.cls === 'pyro' ? clamp(this.chargeT / CHARGE_TIME, 0, 1) : 0
      if (charge >= 1 && !this.chargeReady) this.audio.ready()
      this.chargeReady = charge >= 1
      f.charge = charge
      f.channel = this.channelT / BEAM_TIME
      f.hit = this.hitT
      f.crit = this.hitCrit
      f.aimOn = this.aimOn
      f.alert = this.alert
      f.reviveSeat = this.reviveSeat
      f.reviveK = this.reviveSeat >= 0 ? (this.seats[this.reviveSeat]?.revive ?? 0) : me.down ? me.revive : 0
    } else {
      f.down = false
      f.riseIn = -1
      f.alert = null
      f.reviveSeat = -1
      f.hit = 0
      f.aimOn = 0
      f.charge = f.channel = 0
    }
    const b = view.boss
    const fb = f.boss
    const input = this.bossInput
    fb.hp = this.bossHp
    fb.maxHp = b.maxHp
    fb.stagger = this.bossStagger
    fb.staggerMax = b.staggerMax
    fb.staggerLeft = input.staggered ? Math.max(0.1, ((b.staggerUntil ?? this.staggerHint) - clock) / 1000) : 0
    fb.phase = b.phase
    fb.exposed = input.exposed
    fb.immune = input.immune
    fb.atk = input.atk && !input.staggered ? input.atk.kind : null
    fb.atkK = input.atk ? clamp((clock - input.atk.t0) / Math.max(1, input.atk.t1 - input.atk.t0), 0, 1) : 0
    for (let i = 0; i < 6; i++) fb.status[i] = Math.max(0, (this.statusUntil[i] - clock) / 1000)

    // 跟著場景的標記
    if (this.phase === 'ended') return
    let i = 0
    this.seats.forEach((s, seat) => {
      if (seat === this.me) return
      const pos = this.v1.set(s.body.x, s.body.y + (s.down ? 1.3 : 2.35), s.body.z)
      i = s.down ? this.mark(i, 'down', seat, pos, s.revive, true) : this.mark(i, 'ally', seat, pos, s.hp / Math.max(1, s.maxHp), false)
    })
    for (const z of view.zones) {
      if (z.k !== 'nova' || clock >= z.t1) continue
      for (const s of z.safe) i = this.mark(i, 'safe', 0, this.v1.set(s[0], 3, s[1]), clamp((z.t1 - clock) / Math.max(1, z.t1 - z.t0), 0, 1), true)
    }
    for (const a of view.adds) {
      if (!this.adds.position(a.id, this.v1)) continue
      i = this.mark(i, 'add', 0, this.v1.setY(5.4), clamp((a.boom - clock) / Math.max(1, a.boom - a.t0), 0, 1), true)
    }
    for (const d of view.fields) {
      if (d.k === 'dew' && clock < d.t1) i = this.mark(i, 'dew', 0, this.v1.set(d.x, 2.2, d.z), 1, false)
    }
  }

  dispose() {
    this.disposed = true
    cancelAnimationFrame(this.raf)
    this.host.parentElement?.style.removeProperty('--r-lift')
    this.observer.disconnect()
    this.input.detach()
    for (const s of this.seats) {
      s.rig.dispose()
      s.ring.dispose()
    }
    this.seats = []
    this.spells.dispose()
    this.hazards.dispose()
    this.fields.dispose()
    this.adds.dispose()
    this.boss.dispose()
    this.fx.dispose()
    this.world.dispose()
    this.tele.dispose()
    this.post.dispose()
    this.audio.dispose()
    this.renderer.dispose()
    this.renderer.forceContextLoss()
    this.renderer.domElement.remove()
    this.layer.remove()
  }
}
