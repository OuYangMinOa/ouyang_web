// 星穹討伐的主程式：一個 WebGL 畫面、每一格的迴圈。
//
// 自己的角色在這裡照輸入跑（移動、跳、衝刺、施法），每秒送 20 次狀態給伺服器；
// 別人的角色照收到的狀態推算；boss、地上的預告、場上的東西都照伺服器給的比賽時間畫。
// 三種畫面：選單背景（四個流派對著巨像放法術）、選流派（自己的角色特寫）、對戰。
import { Color, Group, NoToneMapping, PCFShadowMap, PerspectiveCamera, Quaternion, Scene, Vector3, WebGLRenderer, type Object3D } from 'three'
import { MATE, RaidAudio } from './audio'
import type { Body, BossInput } from './body'
import { Boss, bossSamples, FALL_TIME } from './boss'
import {
  behind,
  BLAST_CRANE,
  BLAST_PANEL,
  BLAST_TITLE,
  FALL,
  FALL_CLOSE,
  film,
  LOST_PANEL,
  LOST_TITLE,
  REST,
  REST_AWAY,
  REST_CLEAR,
  REST_CLOSE,
  REST_HURRY,
  SKIP_LOCK,
  WAKE,
  WAKE_END,
  WAKE_EYES,
  WAKE_HOME,
  WAKE_ROAR,
  WAKE_TWINS,
} from './cine'
import { Colossus, type Detail } from './colossus'
import { Fx, rand } from './fx'
import { compiled, guessQuality } from './gpu'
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
  type Field,
  type FieldKind,
  type HeroBody,
  type HitReport,
  type RaidEvent,
  type RaidView,
  type TickEvent,
  type TwinsView,
  type Zone,
} from './online'
import { Post } from './post'
import { NO_MIRROR } from './mirror'
import { cutFragment } from './ornament'
import { canopy, crest, Drums, wings } from './relics'
import { HeroRig, heroSamples } from './rig'
import { SKY_PAINT } from './sky'
import { Spill } from './spill'
import {
  ARENA,
  BLINK,
  BOSS_BLOCK,
  CLASS_IDS,
  CLASSES,
  INFERNO_DELAY,
  LYING,
  MARK_TIME,
  MARK,
  MOVE,
  PART,
  FOES,
  REACTIONS,
  REVIVE_REACH,
  spawnOf,
  SPOT_REACH,
  ULT_READY,
  WALL_W,
  type AttackKind,
  type ClassId,
  type Foe,
  type Quality,
} from './spec'
import { Spells } from './spells'
import { paintAhead, STONE_PAINT } from './stone'
import { Twins } from './twins'
import { loadTwins } from './twinmodel'
import { TwinHazards } from './twinzones'
import { ELEMENTS, FIRE, FROST, HEAL, LIGHT, LOOK, RUIN, SMOKE, STEAM, STORM, VOID, Vfx, type Palette } from './vfx'
import { BLOCKERS, World } from './world'
import { Adds, Fields, Hazards, Tele, type AttackInfo, type Perils, type Shape } from './zones'

export type Phase = 'preview' | 'showroom' | 'countdown' | 'battle' | 'ended'
export type QualitySetting = Quality | 'auto'
/** 畫面中間的警告：跳、離開紅圈、躲進結界；參商的：擠到燈下、往掌心衝、站到中間、衝出去、一直跑、打眼睛 */
export type Alert = 'jump' | 'move' | 'shelter' | 'lamp' | 'palm' | 'mid' | 'out' | 'run' | 'eye' | null

export type GameEvent =
  | { type: 'phase'; phase: Phase }
  /** 開打前的倒數（3、2、1，0 是開打） */
  | { type: 'countdown'; n: number }
  | { type: 'toast'; text: string }
  /** 畫面中間的大字（癱瘓、換階段） */
  | { type: 'banner'; title: string; sub: string; tone: 'danger' | 'good' }
  /** 有人放了大招：招式的名字橫過畫面（`who` 是隊友的名字，自己放的是 null） */
  | { type: 'ult'; cls: ClassId; name: string; who: string | null }
  /** 手把按了選單鍵 */
  | { type: 'pad' }
  /** 觀戰時鏡頭跟著誰 */
  | { type: 'focus'; seat: number | null }
  /** 旁邊有沒有倒下的隊友可以救（觸控版要多一顆按鈕） */
  | { type: 'revive'; can: boolean }
  /** 用滾輪或兩指把鏡頭拉近、拉遠了：現在離角色幾公尺 */
  | { type: 'zoom'; dist: number }
  /** 運鏡（開場、結尾）開始、結束：這段時間收起儀表、上下加黑邊 */
  | { type: 'cine'; on: boolean }
  /** 結尾的大字 */
  | { type: 'title'; title: string; sub: string; won: boolean }
  /** 結尾演完了（或跳過了）：可以出結算面板 */
  | { type: 'finale' }

export type Net = {
  state: (d: number[]) => void
  cast: (c: { slot: number; id: number; o: number[]; dir: number[]; p?: number[] }) => void
  hits: (hits: HitReport[]) => void
  ping: (t: number) => void
  /** 木樁模式：四招的冷卻歸零 */
  reset: () => void
}

export type MarkKind = 'ally' | 'down' | 'safe' | 'lamp' | 'add' | 'dew' | 'weak' | 'eye'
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
    /** 弱點打開了：韌性條上寫什麼（沒有是空的） */
    open: string
    /** 參環上三顆星各剩幾成、打得痛不痛；不是參商的話是 null */
    stars: number[] | null
    starsOpen: boolean
    atk: AttackKind | null
    atkK: number
    /** 這一招還剩幾秒（同輝、今夕何夕才倒數，其他是 -1） */
    left: number
    /** 灼燒、冰霜、感電、易傷、遲緩、雷印各還剩幾秒 */
    status: number[]
  }
  seats: HudSeat[]
  marks: HudMark[]
  /**
   * 木樁模式的統計（只算自己打的這一輪）：總共、每秒、最重的一下、打了幾秒；`live` 是這一輪還在算
   * （隔幾秒沒打就停住，下一下從頭算）。不是木樁模式時 `on` 是 false
   */
  dummy: { on: boolean; total: number; dps: number; top: number; secs: number; live: boolean }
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
}

type Num = { el: HTMLSpanElement; pos: Vector3; age: number; life: number; dx: number; dy: number; scale: number }

/** 三檔畫質。`samples` 是反鋸齒每個像素取幾個樣（1080p 的內顯上，4 個要 8 毫秒）、`rich` 是地板倒影、接觸陰影和月亮的光束 */
const PRESETS: Record<Quality, { ratio: number; shadows: boolean; density: number; samples: number; rich: boolean }> = {
  low: { ratio: 0.85, shadows: false, density: 0.55, samples: 2, rich: false },
  medium: { ratio: 1.25, shadows: true, density: 0.8, samples: 2, rich: false },
  high: { ratio: 2, shadows: true, density: 1, samples: 4, rich: true },
}
/** 火光的光照圖一邊幾個像素（`spill.ts`） */
const SPILL_SIZES: Record<Quality, number> = { low: 128, medium: 192, high: 256 }
/** 換畫面時舊的角色、巨像留幾秒才收（見 `retire`） */
const RETIRE = 2.5
/** 巨像捏得多細 */
const SCULPT: Record<Quality, Detail> = {
  low: { size: 1024, directions: 96, depth: 512, fine: false, mesh: 0.55 },
  medium: { size: 1024, directions: 160, depth: 1024, fine: true, mesh: 0.75 },
  high: { size: 2048, directions: 256, depth: 1024, fine: true, mesh: 1 },
}
/** 自動畫質：太慢時一步一步降（倒影和接觸陰影、解析度、陰影、粒子，最後連泛光和反鋸齒都關掉） */
const AUTO_STEPS = [
  { res: 1, shadows: true, density: 1, rich: true, bare: false },
  { res: 1, shadows: true, density: 1, rich: false, bare: false },
  { res: 0.85, shadows: true, density: 0.9, rich: false, bare: false },
  { res: 0.72, shadows: true, density: 0.75, rich: false, bare: false },
  { res: 0.72, shadows: false, density: 0.6, rich: false, bare: false },
  { res: 0.6, shadows: false, density: 0.45, rich: false, bare: true },
]
/** 吼叫的動作：先往胸口收幾秒、整個多長 */
const ROAR_PULL = 0.26
const ROAR_TIME = 1.75
/** 跳過開場時鏡頭花幾秒回到自己背後 */
const SKIP_BACK = 0.5
const MARKS = 12
const NUMBERS = 44
/** 「早就過了」的比賽時間：倒數時的比賽時間是負的，用 0 的話會被當成還沒到 */
const NEVER = -1e9
/** 木樁模式：隔多久（毫秒）沒打到就算下一輪；「冷卻歸零」最快多久按一次（伺服器是 0.3 秒，留寬一點） */
const TALLY_GAP = 5000
const RESET_EVERY = 700
const FOV = 62
/** 鏡頭平常離角色幾公尺（一開始的值）；滾輪、兩指、選單的滑桿可以調到多近、多遠 */
export const CAM_DIST = 6.4
export const CAM_MIN = 3.6
export const CAM_MAX = 16
/** 鏡頭拉得比平常遠的時候，每多拉一公尺順便升高多少：看得到角色腳邊的地面，角色也不會擋在巨像前面 */
const CRANE = 0.3
/**
 * 鏡頭往後退的路上有巨像（當成這麼粗的圓柱）、石柱擋著：停在它前面，最近收到離角色這麼近（水平）。
 * 還沒擋到、只是從旁邊擦過（夾角差不到 `CAM_SOFT`，弧度）就先收一點，視角轉過去時鏡頭是滑過去的，不會跳
 */
const BOSS_CAM = 7
const CAM_TIGHT = 1.5
const CAM_SOFT = 0.3
/**
 * 放大招時鏡頭往後拉，看得到整個場面：至少拉到 `ULT_DIST`，本來就拉得很遠的再多拉 `ULT_MORE`；視角也拉寬幾度。
 * 演完用 `ULT_BACK` 秒回來。系統設定了「減少動態效果」的話只拉 `ULT_CALM` 成、視角不變
 */
const ULT_DIST = 16
const ULT_MORE = 5
const ULT_FOV = 8
const ULT_BACK = 1
const ULT_CALM = 0.35
/**
 * 各流派的大招鏡頭拉遠幾秒：演到最大的那一下之後再看一下子（焚天的火柱砸下來、萬雷最後一道、聖裁貫穿後光槍還插著），加上回來的時間。
 * 永冬最大的那一段在最後（冰劍），到時候再拉一次（`Fields.climax`）
 */
const ULT_VIEW: Record<ClassId, number> = { pyro: INFERNO_DELAY / 1000 + 1.8 + ULT_BACK, cryo: 3.2, storm: 4.9, lumen: 4.6 }
/**
 * 參商換階段是一整招的演出，伺服器要整招演完才算進下一階段；看得到的跟著演出走（毫秒）：
 * 什麼時候換天色和配樂（商摔到地上／兩尊一起升起來）、什麼時候報名字（參仰天一吼），鏡頭拉遠幾秒
 */
const TURN: Partial<Record<AttackKind, { to: number; sky: number; name: number; look: number }>> = {
  swap: { to: 2, sky: 2350, name: 3750, look: 4.4 },
  night: { to: 3, sky: 450, name: 1000, look: 1.4 },
}
/** 焚天：法陣疊上去的這段時間施法的人一直浮著（浮起來的動作本身 1.1 秒） */
const INFERNO_HOLD = INFERNO_DELAY / 1000 - 1.1
/** 跟著場景的標記離畫面邊緣至少這麼遠（像素） */
const MARK_PAD = 44
/** 首領的血條那一排佔到這裡（離畫面上緣幾像素）：傷害數字不要疊上去，躲在它後面的標記不算看得到 */
const HUD_TOP = 74
const SHOULDER = 0.95
const EYE = 1.72

/** 每個流派的顏色、腳下法陣的多邊形有幾個邊 */
const PAL: Record<ClassId, Palette> = { pyro: FIRE, cryo: FROST, storm: STORM, lumen: LIGHT }
const SIDES: Record<ClassId, number> = { pyro: 5, cryo: 6, storm: 4, lumen: 8 }
const DOWN = new Vector3(0, -1, 0)
/** 沒有在打的時候（選單背景、選流派）參商的狀態 */
const QUIET: TwinsView = { lay: 2.4, stars: [1, 1, 1], chest: 1, star: 1, dawn: null }
/** 站在水晶牆、倒下的那一尊裡面的人每秒被推出去幾公尺 */
const SHOVE = 15
/** 永冬罩住巨像的那根寒氣：整根都是藍的（白的留給雪） */
const SNOW_PILLAR: Palette = { ...FROST, hot: FROST.mid }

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
  private readonly spill: Spill
  private world: World
  private readonly fx: Fx
  private vfx!: Vfx
  private readonly audio: RaidAudio
  /** 場上那一隻：巨像或參商 */
  private boss: Body
  private foe: Foe = 'colossus'
  /** 巨像的模型：開場做一次，每一場共用 */
  private titan: Colossus
  /** 參商：有人選了才下載、做一次，每一場共用（`prepare`） */
  private pair: Twins | null = null
  private preparing: Promise<void> | null = null
  // 這幾樣和 `vfx` 要用到下載的模型和貼圖，`begin` 才做
  private hazards!: Perils
  private perils!: Hazards
  private trials: TwinHazards | null = null
  private fields!: Fields
  private adds!: Adds
  private spells!: Spells
  private readonly layer: HTMLDivElement
  private readonly numbers: Num[] = []
  private lane = 0
  private readonly observer: ResizeObserver
  private raf = 0
  private last = performance.now()
  private time = 0
  private width = 1
  private height = 1
  /** 橫放的手機把整個場景往上移幾個像素（`applyStage`） */
  private lift = 0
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
  /** 選單背景的示範：下一場大招什麼時候演、演到第幾場、場上自己模擬的東西（隕火、暴風雪…） */
  private actT = 2.5
  private act = 0
  private readonly demoFields: Field[] = []
  private demoId = 0
  private showT = 0
  private countN = 99

  // 鏡頭
  private camYaw = Math.PI
  private camPitch = 0.1
  /** 鏡頭現在離角色多遠；沒有多拉的話會在多遠（準星照這個位置算，見 `follow`） */
  private camDist = CAM_DIST
  private camNear = CAM_DIST
  /** 平常鏡頭離角色多遠（玩家自己調的）；調完隔一下才告訴介面（還要幾秒，沒有在等是 0） */
  private zoom = CAM_DIST
  private zoomT = 0
  private readonly camTarget = new Vector3(0, EYE, 27)
  /** `camYaw`、`camPitch` 指的方向；鏡頭實際看的方向（升高時會往下壓一點，準星是照這個算的） */
  private readonly aimDir = new Vector3(0, 0, -1)
  private readonly lookDir = new Vector3(0, 0, -1)
  private readonly aimPoint = new Vector3()
  private aimOn = 0
  private fov = FOV
  private baseFov = FOV
  private orbit = 0
  /** 自己放大招的演出還剩幾秒（鏡頭拉遠）、現在拉了幾成、周圍還要暗幾秒、暗多少 */
  private ultT = 0
  private ultK = 0
  private dimT = 0
  private dimK = 0
  /** 大招把整個畫面染成某個色調：還剩幾秒、染成什麼 */
  private moodT = 0
  private readonly moodTo = new Color(1, 1, 1)

  // 自己的角色
  private readonly controls: Controls = { strafe: 0, forward: 0, fire: false, revive: false }
  private readonly lookDelta = { x: 0, y: 0 }
  private readonly actions: PadAction[] = []
  private jumps = 0
  private dashes: number = MOVE.dashes
  private dashT = 0
  private readonly dashDir = new Vector3()
  private readyAt = [0, 0, 0, 0]
  /** 木樁模式：自己這一輪打了多少、最重的一下、第一下和最後一下的比賽時間；上次把冷卻歸零的時間（真實時間） */
  private readonly tally = { total: 0, top: 0, first: -1, last: -1 }
  private resetAt = -1e9
  private castId = 0
  private queued = -1
  private queuedT = 0
  /** 第四招上一格好了沒有（剛好的那一刻響一聲） */
  private ultReady = true
  private aimT = 0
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
  private staggerHint = NEVER
  private deadT = -1
  /** 巨像倒下的演出：下一次爆炸是什麼時候、最後那一下炸了沒（炸之前先靜半秒） */
  private deathNext = 0
  private deathHush = false
  private deathDone = false
  /** 吼叫的動作還剩幾秒（開打、換階段） */
  private roarT = 0
  /** 參商換階段的演出播到哪一階段了、在播的是哪一招（`TURN`） */
  private turned = 1
  private turning = -1
  // 運鏡（cine.ts）：現在在演哪一段；鏡頭有幾成是運鏡的（開場演到最後慢慢變 0）；開場演到幾秒；按了跳過沒
  private cine: 'wake' | 'end' | null = null
  private cineK = 0
  private cineT = 0
  private cineSkip = false
  /** 開場演到哪了：0 還在睡、1 眼睛亮了、2 吼過了 */
  private wakeStep = 2
  /** 打完了幾秒（不演或演完了是 -1）、炸開之後幾秒：都是真實的時間；鏡頭站在誰背後、從巨像的哪一邊拍、大字和歡呼做過了沒 */
  private endT = -1
  private blastT = 0
  private endSeat = 0
  private endSide = 1
  private endStep = 0
  private markSeed = 0
  private markT = 0
  /** 雷印：巨像背後那一圈雷鼓（第一次有人烙印才做） */
  private drums: Drums | null = null
  private readonly atkInfo = new Map<number, AttackInfo>()
  /** 灼燒、冰霜、感電、易傷、遲緩、雷印到什麼時候（比賽時間） */
  private readonly statusUntil = [NEVER, NEVER, NEVER, NEVER, NEVER, NEVER]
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
    roar: 0,
    chilled: false,
    hp: 1,
    side: null,
    twins: null,
    seat: (seat) => {
      const b = this.seats[seat]?.body
      return b ? this.seatAt.set(b.x, b.y, b.z) : null
    },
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
    hit: 0,
    crit: false,
    aimOn: 0,
    alert: null,
    reviveSeat: -1,
    reviveK: 0,
    boss: { hp: 1, maxHp: 1, stagger: 0, staggerMax: 1, staggerLeft: 0, phase: 1, exposed: false, immune: false, open: '', stars: null, starsOpen: false, atk: null, atkK: 0, left: -1, status: [0, 0, 0, 0, 0, 0] },
    seats: [],
    marks: Array.from({ length: MARKS }, () => ({ on: false, kind: 'ally' as MarkKind, seat: 0, x: 0, y: 0, off: false, angle: 0, k: 0 })),
    dummy: { on: false, total: 0, dps: 0, top: 0, secs: 0, live: false },
  }

  private readonly seatAt = new Vector3()
  private readonly v1 = new Vector3()
  private readonly v2 = new Vector3()
  private readonly v3 = new Vector3()
  private readonly v4 = new Vector3()
  private readonly v5 = new Vector3()
  private readonly v6 = new Vector3()
  private readonly v7 = new Vector3()
  private readonly quat = new Quaternion()
  private readonly screen = { x: 0, y: 0 }
  private readonly heroSpots: { x: number; z: number }[] = []
  /** 角色的補光：跟著場景的天光走 */
  private readonly heroLight = new Color(0.2, 0.21, 0.25)

  /**
   * 開場分兩段做：這裡蓋場景和巨像、把它們的著色器送去編，都用不到下載的檔案，所以可以跟下載同時進行；
   * 角色和特效的檔案都到了（`loadHeroes`、`loadMagic`）再叫 `begin` 做完剩下的，開始畫
   */
  constructor(host: HTMLElement, emit: (e: GameEvent) => void, draw: (f: HudFrame) => void, sound: boolean, setting: QualitySetting) {
    this.host = host
    this.emit = emit
    this.draw = draw
    this.setting = setting

    const renderer = new WebGLRenderer({ antialias: false, powerPreference: 'high-performance' })
    this.renderer = renderer
    this.quality = this.pickQuality(setting)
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
    this.spill = new Spill(SPILL_SIZES[this.quality])
    const painted = paintAhead(renderer, [...STONE_PAINT, ...SKY_PAINT, cutFragment])
    this.world = new World(this.scene, renderer, this.quality, this.tele.texture)
    this.world.setPhase(1, true)
    this.fx = new Fx(this.scene, 9000, this.spill)
    this.audio = new RaidAudio(sound)
    this.titan = new Colossus(renderer, this.world.maps, SCULPT[this.quality])
    painted()
    this.boss = new Boss(this.scene, this.titan)
    this.camera.layers.enable(NO_MIRROR)
    this.applyQuality()
    this.post.ahead(this.scene, this.camera)
    this.input.attach(renderer.domElement)
    this.observer = new ResizeObserver(() => this.resize())
    this.observer.observe(host)
  }

  /** 開場的後半段：特效、法術、四個角色，把所有的著色器準備好，開始畫 */
  begin() {
    this.vfx = new Vfx(this.scene, this.fx, this.post, this.tele)
    this.perils = new Hazards(this.scene, this.tele, this.fx, this.vfx, this.post, this.audio)
    this.perils.onNova = () => {
      this.pulse = 1
    }
    this.hazards = this.perils
    this.fields = new Fields(this.scene, this.tele, this.fx, this.vfx, this.post, this.audio)
    this.fields.origin = (seat, out) => {
      const s = this.seats[seat]
      return s ? out.set(s.body.x, s.body.y, s.body.z) : null
    }
    this.adds = new Adds(this.scene, this.tele, this.fx, this.vfx, this.post, this.audio)
    this.spells = new Spells(this.scene, this.fx, this.vfx, this.post, this.audio, {
      boss: () => (this.deadT < 0 ? this.boss : null),
      adds: this.adds,
    })
    this.spells.onHit = (id, part, add) => {
      const hit: HitReport = { id }
      if (part !== null) hit.part = part
      if (add !== null) hit.add = add
      this.pendingHits.push(hit)
    }
    // 四個角色先站上場再準備：他們的著色器才會跟大家一起編，不用等第一格畫面時一個一個來
    this.preview()
    this.warm()
    this.raf = requestAnimationFrame(this.frame)
  }

  /**
   * 開場先把特效的著色器準備好（`prime`）：第一次用到某個特效時才編的話，那一格會停一兩百毫秒（第一次放大招最明顯，一次用到好幾種）。
   * 效果池裡的東西本來就在場景裡（藏著）；用到時才做的各拿一份樣本藏在場景裡一直留著（`Fields.samples`、`Spells.samples`）。
   * 場景、預告和光照圖各畫進不同的貼圖，所以各自對著自己那一張準備（`Post.warm`、`Tele.warm`、`Spill.warm`）
   */
  private warm() {
    const keep = new Group()
    keep.visible = false
    keep.add(...this.fields.samples(), ...bossSamples(), ...heroSamples())
    this.scene.add(keep)
    const shots = this.spells.samples()
    keep.add(...shots)
    this.post.warm(this.scene, this.camera)
    this.tele.warm(this.renderer)
    this.spill.warm(this.renderer)
    // 彈的材質大家共用、一直都在：樣本編完放回備用的池子就好
    for (const node of shots) node.removeFromParent()
  }

  /**
   * 參商上場之前：下載模型、把祂們和招式的著色器先編好。挑了祂們（或房間選了祂們）就叫，開打時才不用等。
   * 著色器在背景編，這段時間畫面照動。下載不到會丟出錯誤，之後可以再叫一次
   */
  prepare(): Promise<void> {
    this.preparing ??= this.makeReady().finally(() => (this.preparing = null))
    return this.preparing
  }

  private async makeReady() {
    await loadTwins()
    while (!this.disposed && !this.pair) {
      const { quality } = this
      const pair = this.makePair()
      this.rehearse(pair, () => this.post.ahead(this.scene, this.camera))
      await compiled(this.renderer, () => this.disposed)
      if (this.disposed || quality !== this.quality) {
        // 編到一半換了畫質（石頭的貼圖、網格的粗細都不一樣）：重來
        pair.dispose()
        continue
      }
      this.rehearse(pair, () => this.post.warm(this.scene, this.camera))
      this.pair = pair
    }
  }

  private makePair(): Twins {
    const pair = new Twins(this.world.maps, this.quality !== 'low')
    if (!this.trials) {
      this.trials = new TwinHazards(this.scene, this.tele, this.fx, this.vfx, this.post, this.audio)
      this.trials.onNova = this.perils.onNova
    }
    this.trials.wear(pair)
    return pair
  }

  /**
   * 這一對暫時站進場景做 `run`（編著色器）。場上那一隻連同牠的燈先藏起來：
   * 燈的數目要跟真的上場時一樣，不然編出來的是另一個版本，上場那一刻又要從頭編、停兩秒
   */
  private rehearse(pair: Twins, run: () => void) {
    const here = this.boss.group
    const { visible } = here
    here.visible = false
    this.scene.add(pair.group)
    run()
    pair.group.removeFromParent()
    here.visible = visible
  }

  /** 換 `foe` 上場；參商還沒準備好的話先放巨像 */
  private summon(foe: Foe) {
    const old = this.boss
    if (old === this.pair) old.group.removeFromParent()
    else this.retire(old.group, () => old.dispose())
    const pair = foe === 'twins' ? this.pair : null
    if (pair) {
      pair.reset()
      this.scene.add(pair.group)
      this.boss = pair
      this.hazards = this.trials!
    } else {
      this.boss = new Boss(this.scene, this.titan)
      this.hazards = this.perils
    }
    this.foe = pair ? 'twins' : 'colossus'
    this.world.setFoe(this.foe)
  }

  /** 場上是參商的話就是祂們，不然是 null */
  private get twins(): Twins | null {
    return this.foe === 'twins' ? this.pair : null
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

  /** 平常鏡頭離角色幾公尺 */
  setZoom(dist: number) {
    this.zoom = clamp(Number.isFinite(dist) ? dist : CAM_DIST, CAM_MIN, CAM_MAX)
  }

  lockPointer() {
    this.input.lock()
  }

  unlockPointer() {
    this.input.unlock()
  }

  /** 選單開著：放開所有按鍵和游標（要點選單），角色站著不動 */
  setHold(on: boolean) {
    this.hold = on
    if (on) {
      this.input.reset()
      this.input.unlock()
    }
  }

  /** 場景畫在畫面的哪一塊（選單在左邊時往右移）；null 是整個畫面 */
  setStage(stage: { x: number; w: number } | null) {
    this.stage = stage
    this.applyStage()
  }

  get qualityNow(): Quality {
    return this.quality
  }

  /** 「自動」是看顯示卡挑一檔 */
  private pickQuality(setting: QualitySetting): Quality {
    return setting === 'auto' ? guessQuality(this.renderer.getContext()) : setting
  }

  setQuality(setting: QualitySetting) {
    const next = this.pickQuality(setting)
    this.setting = setting
    this.autoStep = 0
    if (next !== this.quality) {
      // 草的數量、陰影貼圖的大小在蓋場景時就決定了：重蓋一次
      this.quality = next
      const mood = this.world.phase
      this.world.dispose()
      this.world = new World(this.scene, this.renderer, next, this.tele.texture)
      this.world.setFoe(this.foe)
      this.world.setPhase(mood, true)
      const old = this.titan
      this.titan = new Colossus(this.renderer, this.world.maps, SCULPT[next])
      if (this.boss instanceof Boss) this.boss.wear(this.titan)
      old.dispose()
      if (this.pair) {
        // 細的和粗的是兩份網格：重做一尊
        const before = this.pair
        const here = this.boss === before
        before.group.removeFromParent()
        this.pair = this.makePair()
        this.rehearse(this.pair, () => this.post.warm(this.scene, this.camera))
        if (here) {
          this.scene.add(this.pair.group)
          this.boss = this.pair
          this.pair.face(before.yaw)
        }
        before.dispose()
      }
      this.spill.resize(SPILL_SIZES[next])
    }
    this.applyQuality()
  }

  /** 照畫質（和自動降了幾步）設定畫面。`soft` 是打到一半自動降的：影子等著色器在背景編好才關 */
  private applyQuality(soft = false) {
    const preset = PRESETS[this.quality]
    const step = this.setting === 'auto' ? AUTO_STEPS[this.autoStep] : AUTO_STEPS[0]
    const shadows = preset.shadows && step.shadows
    if (soft && shadows !== this.renderer.shadowMap.enabled) void this.swapShadows(shadows)
    else this.castShadows(shadows)
    this.fx.density = preset.density * step.density
    this.applyPixelRatio()
    this.post.glow = !step.bare
    this.post.samples = step.bare ? 0 : preset.samples
    this.post.rich = preset.rich && step.rich
    this.world.setMirror(preset.rich && step.rich)
    this.post.resize()
    this.outlines()
  }

  private castShadows(on: boolean) {
    this.world.setShadows(on)
    this.renderer.shadowMap.enabled = on
  }

  /**
   * 開打之後關掉（打開）影子。有沒有影子，每個吃光的材質是兩支不同的著色器，當場換的話整批重編、畫面停兩秒多：
   * 先送另一份去背景編，這段時間照原來的畫，編好了再換
   */
  private async swapShadows(on: boolean) {
    const { quality } = this
    const ahead = () => this.post.ahead(this.scene, this.camera)
    this.castShadows(on)
    ahead()
    if (this.pair && !this.twins) this.rehearse(this.pair, ahead)
    this.castShadows(!on)
    await compiled(this.renderer, () => this.disposed)
    // 等的時候又改了畫質：照新的，這裡不管了
    if (!this.disposed && this.setting === 'auto' && quality === this.quality) this.castShadows(on)
  }

  /** 角色的描邊要多畫一次整個人：低畫質不畫 */
  private outlines() {
    const step = this.setting === 'auto' ? AUTO_STEPS[this.autoStep] : AUTO_STEPS[0]
    for (const s of this.seats) s.rig.outline(this.quality !== 'low' && !step.bare)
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
    // 準星跟著移（raid.css 用 --r-lift）；運鏡的時候沒有儀表，不用讓（`filmWake`）
    const lift = this.mode === 'battle' && !this.view?.ended && this.height < 520 ? Math.round(this.height * 0.1) : 0
    this.lift = lift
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
      // 本來就沒有倒影可關的畫質，第一步等於沒降：直接到下一步
      if (this.autoStep === 1 && !PRESETS[this.quality].rich) this.autoStep++
      this.applyQuality(true)
    }
  }

  // ───────────────────────── 場上的角色 ─────────────────────────

  private setSeats(classes: ClassId[], place: (i: number) => [number, number, number]) {
    for (const s of this.seats) {
      this.retire(s.rig.root, () => s.rig.dispose())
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
        ult: ULT_READY,
        down: false,
        riseAt: null,
        revive: 0,
        reviveAt: 0,
        body: newBody(x, z, yaw),
        remote: new RemoteHero(),
        rig,
        ring,
      }
    })
    this.outlines()
    this.frameData.seats = this.seats.map((s) => ({ hp: s.hp, maxHp: s.maxHp, shield: 0, ult: 0, down: false, revive: 0, cls: s.cls }))
  }

  private setClass(s: Seat, cls: ClassId) {
    if (s.cls === cls) return
    s.cls = cls
    s.rig.setClass(cls)
    ;(s.ring.u.uColor.value as Color).setHex(CLASSES[cls].color)
  }

  private resetBattle(foe: Foe) {
    this.hazards.clear()
    this.fields.clear()
    this.adds.clear()
    this.spells.clear()
    this.vfx.clear()
    this.atkInfo.clear()
    this.pendingHits.length = 0
    this.statusUntil.fill(NEVER)
    this.drums?.hide()
    this.deadT = -1
    this.deathNext = 0
    this.deathHush = this.deathDone = false
    this.roarT = 0
    this.turned = 1
    this.turning = -1
    this.wakeStep = 2
    this.endT = -1
    this.roll(null)
    this.ultT = this.ultK = this.dimT = this.moodT = 0
    this.demoFields.length = 0
    this.actT = 2.5
    this.staggerHint = NEVER
    this.view = null
    this.net = null
    this.post.grey = 0
    this.audio.setMusic(false)
    this.audio.beam(0)
    this.summon(foe)
  }

  /** 選單的背景：四個流派站在場上對著首領放法術，鏡頭慢慢繞 */
  preview(foe: Foe = 'colossus') {
    if (this.mode === 'preview' && this.seats.length === 4 && this.phase === 'preview') {
      if (foe === this.foe) return
      this.summon(foe)
      this.world.setPhase(foe === 'twins' ? 3 : 1, true)
      return
    }
    this.resetBattle(foe)
    this.mode = 'preview'
    this.me = null
    this.input.capture = this.input.scroll = false
    this.input.unlock()
    this.setSeats(CLASS_IDS, (i) => {
      const [x, z] = spawnOf(i, 4)
      return [x * 1.6, z * 0.86, Math.atan2(-x, -z)]
    })
    this.world.setPhase(this.foe === 'twins' ? 3 : 1)
    this.setPhase('preview')
    this.applyStage()
  }

  /** 選流派：自己的角色特寫，首領在後面沉睡 */
  showroom(cls: ClassId, foe: Foe = 'colossus') {
    if (this.mode === 'showroom') {
      if (foe !== this.foe) {
        this.summon(foe)
        this.world.setPhase(1, true)
      }
      const s = this.seats[0]
      if (s && s.cls !== cls) {
        this.setClass(s, cls)
        const at = s.rig.chest(this.v1)
        const pal = PAL[cls]
        this.fx.explode(at, CLASSES[cls].color, 1.4, { sparks: 30 })
        this.vfx.pop(at, 2.8, pal, 0.4)
        this.vfx.castCircle(s.body.x, s.body.z, pal, SIDES[cls], false)
        this.vfx.glints(at, 6, 1.6, pal, 0.7)
        this.fx.ring(this.v2.set(s.body.x, 0.2, s.body.z), 0.4, 3.2, 0.5, CLASSES[cls].color, { width: 0.25 })
        s.rig.cast('raise')
        this.showT = 0
      }
      return
    }
    this.resetBattle(foe)
    this.mode = 'showroom'
    this.me = null
    this.input.capture = this.input.scroll = false
    this.input.unlock()
    this.setSeats([cls], () => [0, 30, 0])
    this.world.setPhase(1, true)
    this.setPhase('showroom')
    this.applyStage()
  }

  /** 開打（或重新整理後接著打、觀戰） */
  start(setup: BattleSetup, net: Net) {
    const { view, viewAt } = setup
    this.resetBattle(view.foe)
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
    this.dashT = 0
    this.readyAt = [0, 0, 0, 0]
    this.ultReady = true
    this.tally.first = -1
    this.tally.total = this.tally.top = 0
    const left = me !== null && view.clock > 0 ? view.players[me]?.cd : undefined
    if (left) {
      // 重新整理後接著打：四招的冷卻照伺服器說的各還剩多久接著算
      for (let i = 0; i < 4; i++) this.readyAt[i] = view.clock + (left[i] ?? 0)
      this.ultReady = (left[3] ?? 0) <= 0
    }
    this.castId = Math.floor(Math.random() * 1e6) * 100
    this.queued = -1
    this.aimT = 0
    this.sendT = 0
    this.hitSendT = 0
    this.pingT = PING_FIRST
    this.pings = 0
    this.countN = 99
    this.hold = false
    this.couldRevive = false
    this.camDist = this.zoom
    this.camNear = CAM_DIST
    this.bossHp = view.boss.hp
    this.bossStagger = view.boss.stagger
    // 開打前牠面對出生點；已經打到一半的話下一則 tick 就會說牠面向哪裡
    this.bossYaw = view.boss.atk?.yaw ?? 0
    this.boss.face(this.bossYaw)
    this.world.setPhase(this.moodOf(view), true)
    this.turned = view.boss.phase
    this.input.reset()
    this.input.capture = me !== null
    // 觀戰的人也可以用滾輪調鏡頭
    this.input.scroll = !view.ended
    this.applyStage()
    this.setPhase(view.ended ? 'ended' : view.clock < 0 ? 'countdown' : 'battle')
    this.sync(view, viewAt, setup.names)
    for (const s of this.seats) s.rig.snap(s.down)
    if (view.ended) {
      this.deadT = view.won ? 10 : -1
      this.emit({ type: 'finale' })
    } else if (view.clock < 0) {
      // 開場從睡著的地方演起；晚進來的人（重新整理）從還沒過的地方接
      this.wakeStep = view.clock < WAKE_EYES + 500 ? 0 : view.clock < WAKE_ROAR + 300 ? 1 : 2
      if (this.wakeStep === 0 && !this.fx.calm) this.roll('wake')
    }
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
      const swapped = !first && s.cls !== p.cls
      this.setClass(s, p.cls)
      if (swapped) this.onSwap(seat, s)
      s.hp = p.hp
      s.maxHp = p.maxHp
      s.shield = p.shield
      s.ult = p.ult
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
    status.forEach((left, i) => (this.statusUntil[i] = left !== null ? view.clock + left : NEVER))
    for (const atk of [b.atk, b.side]) {
      if (!atk || this.atkInfo.has(atk.id)) continue
      this.atkInfo.set(atk.id, { kind: atk.kind, hand: atk.hand, t0: atk.t0, w: atk.w, yaw: atk.yaw })
      if (!first) {
        this.audio.warn(this.boss.headPos, atk.kind)
        if (atk.kind === 'dawn') this.emit({ type: 'banner', title: '同輝', sub: '兩顆星合在一起，睜開了同一隻眼', tone: 'danger' })
      }
      if (this.atkInfo.size > 60) {
        const oldest = this.atkInfo.keys().next().value
        if (oldest !== undefined) this.atkInfo.delete(oldest)
      }
    }
    // 同輝開始、沒打碎又退回去：天色和配樂跟著換
    const mood = this.moodOf(view)
    if (before && mood !== this.moodOf(before)) {
      this.world.setPhase(mood)
      if (this.phase === 'battle' && !view.ended) this.audio.setMusic(true, mood, this.foe)
    }
    if (view.ended) {
      // 打完了：場上的東西在 `finish` 收掉，之後不再擺回來
      if (this.phase !== 'ended') this.finish(view.won)
      return
    }
    this.hazards.sync(view.zones, (a) => this.atkInfo.get(a) ?? null, clock)
    this.fields.sync(view.fields, clock)
    this.adds.sync(view.adds)
  }

  /** 天色：照階段；參商放同輝、打贏之後天亮了 */
  private moodOf(view: RaidView): number {
    if (view.foe === 'twins') {
      if (view.ended && view.won) return 5
      if (view.boss.twins?.dawn) return 4
    }
    return view.boss.phase
  }

  private finish(won: boolean) {
    this.setPhase('ended')
    this.applyStage()
    this.input.capture = this.input.scroll = false
    this.input.unlock()
    this.input.reset()
    this.hazards.clear()
    this.fields.clear()
    this.adds.clear()
    this.spells.clear()
    this.audio.setMusic(false)
    this.audio.beam(0)
    this.ultT = this.ultK = 0
    this.roll('end')
    this.endT = this.blastT = 0
    this.endStep = 0
    // 鏡頭站在自己（觀戰的話是跟著的那個人）背後；自己倒著的話換一個還站著的
    const from = this.me ?? this.focus
    const up = this.seats.findIndex((s) => !s.down)
    this.endSeat = this.seats[from]?.down && up >= 0 ? up : from
    const b = this.seats[this.endSeat]?.body
    if (b) this.endSide = wrapAngle(Math.atan2(b.x, b.z) - this.boss.yaw) < 0 ? -1 : 1
    if (won) {
      // 最後一擊：整個畫面停住半秒，插一兩格黑白
      this.deadT = 0
      const fx = this.fx
      const post = this.post
      fx.freeze(0.5, 0.05)
      fx.shake(0.9)
      post.ripple(this.boss.core, 40, 0.8, 1)
      post.jolt(0.8, 0.6, this.boss.core)
      // 參商的聲音和眼睛碎掉的樣子在 `TwinHazards.stage`
      if (this.foe === 'twins') return
      if (!post.impact(0xffe9a8)) post.white(0.5)
      this.darken(0.4, 1.6)
      this.audio.stagger()
      this.audio.boom(null, 2.2, 'rock')
    } else {
      this.roarT = ROAR_TIME
      this.audio.defeat()
      if (this.foe === 'twins') this.audio.howl(0.4)
      else this.audio.roar(0.4)
    }
  }

  /** 開始（或停掉）一段運鏡，介面跟著收起來、擺回來 */
  private roll(cine: 'wake' | 'end' | null) {
    if (cine === this.cine) return
    this.cine = cine
    this.cineK = 1
    this.cineSkip = false
    this.emit({ type: 'cine', on: cine !== null })
  }

  /** 跳過正在演的運鏡（按了鍵、點了畫面） */
  skip() {
    if (this.cine === 'wake' && !this.cineSkip) {
      this.cineSkip = true
      this.emit({ type: 'cine', on: false })
    } else if (this.cine === 'end' && this.endT > SKIP_LOCK) {
      this.curtain()
    }
  }

  /** 結尾演完了：鏡頭改成慢慢繞著巨像，換結算面板出場 */
  private curtain() {
    const cam = this.camera.position
    this.endT = -1
    this.orbit = Math.atan2(cam.x, cam.z)
    this.roll(null)
    this.emit({ type: 'finale' })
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
        const at = s.rig.chest(this.v1)
        this.fx.burst(at, 30, 0xff5a4a, { speed: 6, life: 0.9, up: 2 })
        this.fx.ring(this.v2.set(s.body.x, 0.2, s.body.z), 0.4, 3.5, 0.6, 0xff5a4a, { width: 0.25 })
        this.vfx.pop(at, 3.2, VOID, 0.45)
        this.vfx.smoke(at, 5, 1, SMOKE, 0.6, 1.4)
        this.vfx.sparks(at, 12, 9, VOID, 0.18, 0.4)
        if (e.seat === this.me) {
          this.audio.down()
          this.dashT = 0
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
        this.fx.ring(at, 0.4, 4.5, 0.7, 0xffc848, { width: 0.3, glow: 3 })
        this.vfx.holy(at, 1.2, { height: 32, life: 1 })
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
        if (this.twins) this.trials?.broken(this.twins, this.view?.boss.phase ?? 1)
        else this.breakFx()
        this.emit({ type: 'banner', title: FOES[this.foe].stagger[0], sub: FOES[this.foe].stagger[1], tone: 'good' })
        break
      }
      case 'phase':
        if (this.foe === 'twins') {
          // 演出（`stepTurn`）已經換過了；剛好在那一招的中間連上來的人在這裡補
          if (this.turned < e.phase) {
            this.turnSky(e.phase)
            this.namePhase(e.phase)
          }
          break
        }
        this.turnSky(e.phase)
        // 先往胸口一收，再甩開手吼出來；玩家還在打，鏡頭只拉遠一點、不搶
        this.roarT = ROAR_TIME
        this.audio.roar(ROAR_PULL)
        this.vfx.later(ROAR_PULL, () => this.roarFx(e.phase))
        if (this.me !== null) this.ultT = Math.max(this.ultT, ULT_BACK + 1.1)
        this.namePhase(e.phase)
        break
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
        this.vfx.pop(at, 2.4, HEAL, 0.4)
        this.vfx.glints(at, 5, 1.4, HEAL, 0.6)
        if (e.seat === this.me) {
          this.audio.pickup()
          this.emit({ type: 'toast', text: '撿到星露：回復生命' })
        }
        break
      }
      case 'refill': {
        // 木樁的血打完了：一圈綠光、補滿（血量跟著下一個 tick 來）
        const core = this.boss.core
        this.boss.flash(0.6)
        this.vfx.pop(core, 9, HEAL, 0.5)
        this.fx.ring(this.v1.set(core.x, 0.4, core.z), 2, 26, 0.8, 0x4dff80, { width: 0.3, glow: 2.4 })
        this.emit({ type: 'toast', text: '血打完了：補滿' })
        break
      }
      case 'star':
        this.trials?.star(this.boss.partPos(PART.star + e.i, this.v1))
        if (this.phase === 'battle') this.emit({ type: 'toast', text: e.seat === this.me ? '你打碎了一顆星！' : `${this.nameOf(e.seat)} 打碎了一顆星！` })
        break
      case 'parry':
        this.trials?.parry(e.x, e.z, this.boss)
        this.emit({ type: 'banner', title: '破掌！', sub: e.seat === this.me ? '你把祂震開了' : `${this.nameOf(e.seat)} 把祂震開了`, tone: 'good' })
        break
      case 'clash':
        this.trials?.clash(e.x, e.z, this.boss)
        this.pulse = 1
        this.emit({ type: 'banner', title: '打到彼此了！', sub: '弱點全開，全力輸出', tone: 'good' })
        break
      case 'lamp':
        this.trials?.lamp(e.in >= e.of)
        this.emit({ type: 'toast', text: e.in >= e.of ? '大家都在燈下，完全擋住了！' : e.in > 0 ? `還有 ${e.of - e.in} 個人在燈外，燈下的人也受了傷` : '沒有人躲到燈下…' })
        break
      case 'dawn':
        this.trials?.dawn(this.boss)
        this.emit({ type: 'banner', title: '同輝落下', sub: '沒有打碎那隻眼睛，祂們又恢復了一些生命', tone: 'danger' })
        break
    }
  }

  /** 換階段：天色、配樂一起換，地上的刻紋亮一下 */
  private turnSky(phase: number) {
    this.turned = phase
    this.world.setPhase(phase)
    this.world.surge()
    this.audio.phaseShift()
    this.audio.setMusic(true, phase, this.foe)
    this.pulse = 1
  }

  private namePhase(phase: number) {
    const def = FOES[this.foe]
    this.emit({ type: 'banner', title: `第${['一', '二', '三'][phase - 1] ?? phase}階段・${def.phases[phase - 1] ?? ''}`, sub: def.shift[Math.min(1, Math.max(0, phase - 2))], tone: 'danger' })
  }

  /** 參商換階段的那一招（`TURN`）：鏡頭拉遠看完，天色和名字跟著演出換 */
  private stepTurn(clock: number, view: RaidView) {
    const atk = view.boss.atk
    const turn = atk ? TURN[atk.kind] : undefined
    if (!atk || !turn || view.boss.phase >= turn.to) return
    const t = clock - atk.t0
    if (this.turning !== atk.id && t >= 0) {
      this.turning = atk.id
      this.fields.part(atk.t1)
      if (this.me !== null) this.ultT = Math.max(this.ultT, ULT_BACK + turn.look)
    }
    if (this.turned >= turn.to || t < turn.sky) return
    this.turnSky(turn.to)
    this.vfx.later((turn.name - turn.sky) / 1000, () => {
      if (this.phase === 'battle') this.namePhase(turn.to)
    })
  }

  /** 木樁模式開打後有人換了流派：身上炸一圈新流派的光；自己的話冷卻、統計都重來 */
  private onSwap(seat: number, s: Seat) {
    const cls = s.cls
    const pal = PAL[cls]
    const at = s.rig.chest(this.v1)
    this.fx.explode(at, CLASSES[cls].color, 1.4, { sparks: 30 })
    this.vfx.pop(at, 2.8, pal, 0.4)
    this.vfx.castCircle(s.body.x, s.body.z, pal, SIDES[cls], false)
    this.vfx.glints(at, 6, 1.6, pal, 0.7)
    this.fx.ring(this.v2.set(s.body.x, 0.2, s.body.z), 0.4, 3.2, 0.5, CLASSES[cls].color, { width: 0.25 })
    s.rig.cast('raise')
    if (seat !== this.me) return
    this.readyAt = [0, 0, 0, 0]
    this.ultReady = true
    this.queued = -1
    this.tally.first = -1
    this.tally.total = this.tally.top = 0
    this.emit({ type: 'toast', text: `換成${CLASSES[cls].name}：${CLASSES[cls].spells.map((x) => x.name).join('、')}` })
  }

  /** 木樁模式：四招的冷卻歸零、統計重來；回傳有沒有做（不是木樁模式、按太快都不做） */
  resetCooldowns(): boolean {
    const me = this.me
    const now = performance.now()
    if (this.mode !== 'battle' || this.phase !== 'battle' || me === null || !this.net || !this.view?.dummy || now - this.resetAt < RESET_EVERY) return false
    this.resetAt = now
    this.net.reset()
    this.readyAt = [0, 0, 0, 0]
    this.ultReady = true
    this.tally.first = -1
    this.tally.total = this.tally.top = 0
    const s = this.seats[me]
    const pal = PAL[s.cls]
    this.fx.ring(this.v1.set(s.body.x, 0.2, s.body.z), 0.4, 3.4, 0.45, CLASSES[s.cls].color, { width: 0.25, glow: 2.4 })
    this.vfx.glints(s.rig.chest(this.v2), 6, 1.6, pal, 0.7)
    this.audio.ready()
    this.emit({ type: 'toast', text: '冷卻歸零' })
    return true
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
        if (r[1] < s.shield && r[1] > 0) s.rig.ripple(this.boss.core.x, this.boss.core.z)
        s.shield = r[1]
        s.ult = r[2]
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
        this.vfx.sparks(at, 5, 8, RUIN, 0.16, 0.4)
        if (seat === this.me) {
          this.post.hurt = Math.min(1, this.post.hurt + 0.4 + amount / 120)
          this.fx.shake(0.3 + Math.min(0.3, amount / 90))
          this.post.jolt(0.2 + Math.min(0.25, amount / 120), 0.35)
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
    if (e.s) {
      // 追著人跑的光：直接改手上這份 view 的位置（下一份 view 來之前，畫面、警告都照這個）
      for (const [id, x, z] of e.s) {
        const spot = this.view?.zones.find((q) => q.id === id)
        if (spot?.k === 'spot') {
          spot.x = x
          spot.z = z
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
    if (mine && this.view?.dummy) {
      // 木樁模式的統計：隔太久沒打到就從頭算
      const t = this.tally
      const clock = this.clock.now()
      if (t.first < 0 || clock - t.last > TALLY_GAP) {
        t.first = clock
        t.total = t.top = 0
      }
      t.total += amount
      t.top = Math.max(t.top, amount)
      t.last = clock
    }
    const pos = target === 0 ? this.boss.partPos(part, this.v1) : this.adds.position(target, this.v1)
    if (!pos) return
    const hitter = this.seats[seat]?.body
    if (target === 0 && hitter) {
      // 特效長在面對出手那個人的表面上：放在正中心的話整個被首領自己擋住
      const out = this.v7.set(hitter.x - pos.x, 1.5 - pos.y, hitter.z - pos.z)
      if (out.lengthSq() > 1) pos.addScaledVector(out.normalize(), part === PART.core || part === PART.body ? this.boss.bulk : 1.5)
    }
    const reaction = REACTIONS[mark]
    const big = mark === MARK.crit || mark === MARK.weak || reaction !== undefined
    if (target === 0) {
      this.boss.flash(mark === MARK.dot ? 0.1 : 0.4)
      // 打得夠重的話巨像往後晃一下
      const weight = reaction !== undefined ? 0.5 : mark === MARK.crit || mark === MARK.weak ? 0.22 : amount >= 150 ? 0.3 : amount >= 60 ? 0.12 : 0
      const from = this.seats[seat]?.body
      if (weight > 0 && from) this.boss.jolt(weight, -from.x, -from.z)
    }
    if (reaction !== undefined) {
      this.audio.react(pos, mine ? 0 : MATE)
      this.reactFx(mark, pos, element, mine)
    } else if (mark === MARK.crit) {
      // 爆擊：雷行者的是一道落雷，聖詠者的是一道聖光，其他的是一圈炸開的光
      const pal = ELEMENTS[element] ?? LIGHT
      if (element === 2) {
        this.vfx.thunder(pos, 1.3, { shake: mine ? 0.24 : 0.08, scar: false })
        this.audio.thunder(pos, true, mine ? 14 : 14 + MATE)
      } else if (element === 3) {
        this.vfx.holy(pos, 1.2, { height: 38, life: 0.6, sigil: false })
        this.fx.ring(pos, 0.4, 4.6, 0.4, pal.hex, { face: true, width: 0.24, glow: 3 })
        if (mine) this.fx.shake(0.16)
      } else {
        this.vfx.pop(pos, 3.6, pal, 0.3)
        this.vfx.sprite(LOOK.flare, pos.x, pos.y, pos.z, 0, 0, 0, 3, 5, 0.25, pal.hot, pal.mid)
      }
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
    this.perform(e.seat, s.cls, e.slot, e.id, o, dir, p, false)
  }

  // ───────────────────────── 施法 ─────────────────────────

  /** 自己放一招；回傳放出去了沒有 */
  private cast(slot: number, clock: number): boolean {
    const me = this.me
    const net = this.net
    if (me === null || !net) return false
    const s = this.seats[me]
    if (clock < this.readyAt[slot]) return false
    const spell = CLASSES[s.cls].spells[slot]
    const b = s.body
    const o = s.rig.tip(this.v1)
    const dir = this.v2.copy(this.aimPoint).sub(o)
    if (dir.lengthSq() < 0.5) dir.copy(this.lookDir)
    dir.normalize()
    let p: Vector3 | null = null
    if (spell.kind === 'ground') {
      // 離自己最遠 `SPOT_REACH` 公尺
      p = this.v3.set(this.aimPoint.x, 0, this.aimPoint.z)
      const dx = p.x - b.x
      const dz = p.z - b.z
      const d = Math.hypot(dx, dz)
      if (d > SPOT_REACH) p.set(b.x + (dx / d) * SPOT_REACH, 0, b.z + (dz / d) * SPOT_REACH)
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
      for (let i = 1; i <= 26; i++) {
        const nx = b.x + dir.x * BLINK * (i / 26)
        const nz = b.z + dir.z * BLINK * (i / 26)
        const r = Math.hypot(nx, nz)
        if (r > ARENA - 0.6 || r < BOSS_BLOCK) break
        x = nx
        z = nz
      }
      p = this.v3.set(x, b.y, z)
    }
    const id = ++this.castId
    this.readyAt[slot] = clock + spell.cd * 1000
    net.cast({
      slot,
      id,
      o: [r2(o.x), r2(o.y), r2(o.z)],
      dir: [r3(dir.x), r3(dir.y), r3(dir.z)],
      ...(p ? { p: [r2(p.x), r2(p.y), r2(p.z)] } : {}),
    })
    this.perform(me, s.cls, slot, id, o, dir, p, true)
    this.aimT = slot === 0 ? 0.6 : 0.9
    if (s.cls === 'storm' && slot === 1 && p) {
      b.x = p.x
      b.z = p.z
      this.camTarget.x = b.x
      this.camTarget.z = b.z
      this.forceSend = true
    }
    return true
  }

  /** 周圍暗下來 `seconds` 秒（暗 `k` 成），放出來的東西才顯眼 */
  private darken(k: number, seconds: number) {
    this.dimK = Math.max(this.dimT > 0 ? this.dimK : 0, k)
    this.dimT = Math.max(this.dimT, seconds)
  }

  /**
   * 一招的畫面和聲音（自己的、別人的、電腦的都走這裡）；`local` 是自己放的，飛出去的要判定打中。
   * 每一招都是大招的份量；冷卻最長的那一招（第四招）演出最大：鏡頭拉遠、周圍暗下來。
   */
  private perform(seat: number, cls: ClassId, slot: number, id: number, o: Vector3, dir: Vector3, p: Vector3 | null, local: boolean) {
    const s = this.seats[seat]
    if (!s) return
    const def = CLASSES[cls]
    const spell = def.spells[slot]
    const fx = this.fx
    const vfx = this.vfx
    const post = this.post
    const spells = this.spells
    const pal = PAL[cls]
    const big = slot === 3
    s.rig.cast(spell.pose, cls === 'pyro' && big ? INFERNO_HOLD : 0)
    s.rig.flare = slot === 0 ? 2 : 2.8
    this.audio.cast(cls, slot, local ? null : o)
    const bx = s.body.x
    const bz = s.body.z
    const feet = this.v5.set(bx, 0.25, bz)
    const core = this.boss.core
    if (slot > 0) {
      // 腳下亮起法陣，一圈光往外推
      vfx.castCircle(bx, bz, pal, SIDES[cls], big)
      fx.ring(feet, 0.4, big ? 10 : 5.5, big ? 0.8 : 0.5, def.color, { width: 0.25, glow: big ? 3 : 2.4 })
      fx.light(this.v4.copy(o).addScaledVector(dir, 2.4), def.color, big ? 180 : 110, 0.35, 20)
    }
    if (big) {
      // 第四招：一道光沖上天、周圍暗下來，自己放的話鏡頭往後拉
      const chest = s.rig.chest(this.v4)
      fx.burst(this.v6.set(bx, 1, bz), 60, def.glow, { speed: 8, life: 1, up: 4, gravity: -1 })
      // 自己放的時候這些就在鏡頭正前方：細一點、淡一點，不然整個畫面蒙上一層光
      vfx.sprite(LOOK.burst, chest.x, chest.y, chest.z, 0, 0, 0, local ? 3 : 4, local ? 6 : 9, 0.32, pal.hot, pal.mid)
      vfx.pillar(this.v6.set(bx, 0, bz), { r0: 1, r1: local ? 1.5 : 2.2, h0: 14, h1: 48, life: 1, pal, pow: 1.6, rag: 0.85, cut: 0.36, tile: [3, 1.2], scroll: [0.4, 3.2], ends: [0, 0.55], alpha: local ? 0.36 : 0.6, occlude: 0.4 })
      vfx.wave(this.v6.set(bx, 0.2, bz), 1, 9, 0.6, pal, { height: 3 })
      vfx.glints(chest, 10, 3.6, pal, 1)
      vfx.sparks(chest, 22, 14, pal, 0.24, 0.6)
      post.ripple(chest, 12, 0.5, 0.6)
      this.darken(local ? 0.62 : 0.3, cls === 'pyro' ? INFERNO_DELAY / 1000 : 1.1)
      if (this.mode === 'battle') this.emit({ type: 'ult', cls, name: CLASSES[cls].spells[3].name, who: local ? null : this.nameOf(seat) })
      if (local) {
        fx.shake(0.45)
        fx.recoil(0.3, 0.5)
        post.jolt(0.42, 0.36)
        this.ultT = ULT_VIEW[cls]
      } else {
        fx.shake(0.16, chest)
      }
    }
    switch (cls) {
      case 'pyro':
        if (slot === 0) spells.shoot('fire', o, dir, spell.speed ?? 55, id, local)
        else if (slot === 1 && p) {
          // 天隕：法杖往天上射一道火，瞄準的地方上空張開三層法陣、一道細細的火線標出隕石要走的路；
          // 隕石和蕈狀雲由 zones.ts 照伺服器的時間畫
          fx.bolt(o, this.v4.set(o.x, o.y + 50, o.z), def.color, { width: 0.14, life: 0.3, jag: 0.7, glow: 2.4 })
          vfx.pillar(this.v4.copy(o), { r0: 0.16, r1: 0.42, h0: 50, h1: 50, life: 0.36, pal: { ...FIRE, hot: FIRE.mid }, pow: 1.6, rag: 1, cut: 0.4, tile: [2, 3], scroll: [0.3, 6], ends: [0, 0.4], alpha: 0.6, occlude: 0.7 })
          // 隕石從 (-14, +60, +10) 的方向砸下來，法陣擋在路上、正對著它
          vfx.sigil(this.v4.set(p.x - 7.9, 34, p.z + 5.7), this.v6.set(14, -60, -10).normalize(), 13, 1.6, FIRE, { sides: 5, spin: 1.4, reveal: 0.35 })
          vfx.sigil(this.v4.set(p.x - 5.4, 23, p.z + 3.8), this.v6, 8, 1.5, FIRE, { sides: 3, spin: -2.2, reveal: 0.45 })
          vfx.sigil(this.v4.set(p.x - 3, 13, p.z + 2.2), this.v6, 4.6, 1.3, FIRE, { sides: 5, spin: 3, reveal: 0.5 })
          vfx.pillar(this.v4.set(p.x, 0, p.z), { r0: 0.25, r1: 0.5, h0: 62, h1: 62, life: 1.1, pal, pow: 2.4, rag: 0.4, scroll: [0, -6], ends: [0, 0.5], alpha: 0.5, dir: this.v7.set(-14, 60, 10).normalize() })
          vfx.decal('sigil', p.x, p.z, 8, 1.3, FIRE.hot, FIRE.mid, { sides: 5, spin: -1.2, reveal: 0.5 })
          vfx.decal('glow', p.x, p.z, 11, 1.2, FIRE.mid, FIRE.mid, { alpha: 0.4 })
          fx.flash(this.v4.set(p.x, 0.6, p.z), 7, def.color, 0.4, 2.4)
          this.darken(local ? 0.4 : 0.2, 1.3)
          if (local) fx.recoil(0.2, 0.36)
        } else if (slot === 2 && p) {
          // 炎龍捲：法杖一掃，一道火貼著地面燒到瞄準的地方，地上一個急轉的法陣、天上一個；
          // 龍捲本身由 zones.ts 照伺服器的時間畫
          const n = 7
          for (let i = 1; i <= n; i++) {
            const k = i / n
            const x = bx + (p.x - bx) * k
            const z = bz + (p.z - bz) * k
            vfx.later(k * 0.16, () => {
              vfx.flames(new Vector3(x, 0.3, z), 4, 1.5, FIRE, 0.5, 4, 1)
              vfx.decal('scorch', x, z, 1.5, 5, FIRE.mid, FIRE.dark, { heat: 1.3 })
            })
          }
          fx.bolt(o, this.v4.set(p.x, 1, p.z), def.color, { width: 0.2, life: 0.3, jag: 1.2, fork: 2, glow: 3.2 })
          vfx.decal('sigil', p.x, p.z, 6.5, 1.6, FIRE.hot, FIRE.mid, { sides: 5, spin: 5, reveal: 0.25 })
          vfx.sigil(this.v4.set(p.x, 31, p.z), DOWN, 9, 1.6, FIRE, { sides: 5, spin: -3, reveal: 0.4 })
          fx.flash(this.v4.set(p.x, 1, p.z), 8, def.color, 0.4, 2.6)
          this.darken(local ? 0.34 : 0.16, 1)
          if (local) {
            fx.recoil(0.3, 0.4)
            post.jolt(0.3, 0.26)
          }
        } else if (slot === 3) {
          // 焚天：法杖往巨像頭上射一道火，整個場地染紅、開始抖。
          // 一層一層疊上去的法陣、砸下來的火柱、之後的火海由 zones.ts 照伺服器的時間畫，每個人看到的才會同步
          const top = this.v4.set(0, 18, 0)
          fx.bolt(o, top, def.color, { width: 0.3, life: 0.45, jag: 0.8, fork: 2, glow: 3.2 })
          fx.bolt(o, top, 0xffe0a0, { width: 0.1, life: 0.25, jag: 0.4, glow: 3.4 })
          fx.flash(top, 12, def.color, 0.5, 2.4, 0.4)
          vfx.sparks(top, 26, 16, FIRE, 0.26, 0.3)
          fx.quake(0.3, INFERNO_DELAY / 1000)
          this.moodT = INFERNO_DELAY / 1000 + 0.4
          this.moodTo.setRGB(1.14, 0.94, 0.78)
        }
        break
      case 'cryo':
        if (slot === 0) spells.shoot('lance', o, dir, spell.speed ?? 75, id, local)
        else if (slot === 1) {
          spells.shoot('glacier', o, dir, spell.speed ?? 62, id, local)
          this.darken(local ? 0.3 : 0.14, 0.8)
        } else if (slot === 2) {
          // 霜壁結界：一圈寒氣的牆往外推、腳下一根冷光沖上去（冰柱、冰牆和罩子由 zones.ts 照伺服器的時間畫）
          vfx.wave(this.v4.set(bx, 0.2, bz), 1, 10, 0.65, pal, { height: 4 })
          vfx.pillar(this.v4.set(bx, 0, bz), { r0: 2, r1: 5.6, h0: 14, h1: 34, life: 1, pal, pow: 0.9, rag: 1, cut: 0.48, tile: [4, 1.4], scroll: [0.3, 2.4], ends: [0, 0.6], alpha: 0.5 })
          vfx.smoke(this.v4.setY(0.4), 10, 1.8, STEAM, 3.4, 0.8, 0, LOOK.mist)
          vfx.glints(this.v4.setY(1.5), 10, 6, pal, 0.9)
          fx.burst(this.v4.setY(0.4), 50, 0xbff4ff, { speed: 9, life: 0.8, up: 3, gravity: 6 })
          post.ripple(this.v4, 16, 0.5, 0.6)
          fx.quake(0.3, 0.5, this.v4)
          if (local) fx.shake(0.4)
        } else {
          // 永冬：巨像頭上張開兩層雪花的法陣，一根寒氣的柱子把牠整個罩住，腳下炸開兩圈冰牆（暴風雪由 zones.ts 畫）
          fx.flash(core, 24, 0x58d0ff, 0.5, 2.2, 0.5)
          vfx.sigil(this.v4.set(0, 36, 0), DOWN, 24, 2.6, FROST, { sides: 6, spin: 0.5, reveal: 0.6 })
          vfx.sigil(this.v4.set(0, 31, 0), DOWN, 13, 2.4, FROST, { sides: 3, spin: -1.1, reveal: 0.5 })
          vfx.pillar(this.v4.set(0, 0, 0), { r0: 8, r1: 13, h0: 30, h1: 56, life: 1.5, pal: SNOW_PILLAR, pow: 0.7, rag: 1, cut: 0.52, tile: [4, 1.4], scroll: [0.5, 2], ends: [0, 0.5], alpha: 0.45 })
          vfx.wave(this.v4.set(0, 0.5, 0), 3, 30, 1, pal, { height: 7 })
          vfx.later(0.14, () => vfx.wave(this.v4.set(0, 0.5, 0), 2, 20, 0.85, pal, { height: 4.5, alpha: 0.45 }))
          post.ripple(this.v4.set(0, 4, 0), 40, 0.8, 0.8)
          post.glare(0x9fe6ff, 0.24)
          fx.quake(0.45, 1)
          this.boss.flash(0.8)
        }
        break
      case 'storm':
        if (slot === 0) spells.zap(o, dir, id, local)
        else if (slot === 1) {
          // 雷躍：原地一道雷把人劈成電光，沿路一道接一道的落雷追過去，落點再劈下最粗的一道、炸開一圈電牆。
          // 落點就在自己的鏡頭前面：亮的東西分散在一路上，不全部疊在同一點（疊在一起整個畫面會白掉）
          const to = p ? this.v4.set(p.x, p.y + 1, p.z) : this.v4.copy(o).addScaledVector(dir, BLINK)
          fx.bolt(o, to, def.glow, { width: 0.2, life: 0.34, jag: 1, fork: 2, glow: 2.6 })
          fx.bolt(o, to, 0xffffff, { width: 0.07, life: 0.2, jag: 0.5, glow: 3 })
          vfx.thunder(this.v6.set(o.x, Math.max(0.1, o.y - 1), o.z), 1.2, { shake: local ? 0.2 : 0.1 })
          const ox = o.x
          const oz = o.z
          const end = new Vector3(to.x, Math.max(0.1, to.y - 1), to.z)
          this.afterimages(s, new Vector3(ox, o.y - 1, oz), end)
          for (let i = 1; i <= 3; i++) {
            const k = i / 4
            vfx.later(i * 0.03, () => vfx.thunder(new Vector3(ox + (end.x - ox) * k, 0.1, oz + (end.z - oz) * k), 1.1))
          }
          vfx.later(0.1, () => {
            const low = end.y < 2
            vfx.thunder(end, 1.7, { shake: local ? 0.3 : 0.14 })
            if (low) {
              vfx.wave(end, 0.6, 8, 0.5, pal, { height: 3 })
              vfx.decal('crack', end.x, end.z, 4, 10, pal.mid, pal.dark, { sides: 8, heat: 1.5 })
              vfx.dust(end, 1.6, 8)
              fx.debris(end, 10, 9, { size: 1 })
            }
            post.ripple(end, 14, 0.4, 0.7)
          })
          this.audio.thunder(local ? null : to)
          if (local) {
            fx.recoil(0, 0.7)
            fx.shake(0.5)
            post.jolt(0.36, 0.4)
            fx.freeze(0.04)
          } else {
            fx.shake(0.2, to)
          }
        } else if (slot === 2) {
          // 雷印：巨像頭上一個三角的法陣，一道天雷穿過它劈在核心上，烙下一圈轉動的印（印在 statusFx 裡照伺服器的時間畫）
          const d = core.distanceTo(fx.listener)
          const near = 1 / (1 + d / 30)
          fx.bolt(o, core, def.color, { width: 0.24, life: 0.4, jag: 1.3, fork: 3, glow: 3.4 })
          vfx.sigil(this.v4.set(core.x, core.y + 22, core.z), DOWN, 12, 1.4, STORM, { sides: 3, spin: 2.4, reveal: 0.2 })
          vfx.megabolt(core, 3, { from: this.v4.set(core.x, core.y + 44, core.z) })
          vfx.sprite(LOOK.zap, core.x, core.y, core.z, 0, 0, 0, 8, 14, 0.4, pal.hot, pal.mid)
          vfx.pop(core, 12, pal, 0.4)
          fx.ring(core, 1, 12, 0.6, def.color, { face: true, width: 0.2, glow: 3 })
          this.boss.flash(1)
          this.boss.jolt(0.6, -bx, -bz)
          this.markSeed = Math.random() * 10
          fx.shake(0.6, core)
          post.jolt(0.45 * near, 0.36 * near, core)
          post.glare(0xb898ff, 0.2 * near)
          fx.quake(0.35, 0.6, core)
          if (local) fx.freeze(0.05)
          this.audio.thunder(core)
          this.audio.boom(core, 1.8, 'storm')
        } else {
          // 萬雷：法杖往天上劈一道雷，整片天亮一下（烏雲、法陣和落雷由 zones.ts 照伺服器的時間畫）
          fx.bolt(o, this.v4.set(o.x * 0.5, 50, o.z * 0.5), def.color, { width: 0.4, life: 0.5, jag: 2, fork: 4, glow: 3.6 })
          fx.flash(this.v4.set(0, 46, 0), 80, def.color, 0.7, 2.4, 0.3)
          post.glare(0xb898ff, 0.2)
          fx.quake(0.35, 1)
        }
        break
      case 'lumen':
        if (slot === 0) spells.shoot('spear', o, dir, spell.speed ?? 60, id, local)
        else if (slot === 1) {
          // 癒光陣：一道粗的聖光落在腳下，頭上一個法陣、一圈綠光的牆往外推（陣本身由 zones.ts 畫）
          vfx.holy(this.v4.set(bx, 0, bz), 3.2, { pal: HEAL, height: 52, life: 1.2, sigil: false, shake: local ? 0.3 : 0.1 })
          vfx.wave(this.v4.set(bx, 0.2, bz), 1, 9, 0.7, HEAL, { height: 3 })
          vfx.sigil(this.v4.set(bx, 24, bz), DOWN, 8, 1.6, HEAL, { sides: 8, spin: 1.2, reveal: 0.4 })
          fx.burst(this.v4.set(bx, 0.3, bz), 60, 0x30f070, { speed: 7, life: 1.1, up: 5, gravity: -1 })
          post.ripple(this.v4, 14, 0.5, 0.5)
        } else if (slot === 2) {
          // 聖盾：一面帶翅膀的大盾徽在隊伍前面亮出來，金色的六角格子從地上一格一格拼成大罩子、再碎開；
          // 每個隊友身上落下一道光、一道光弧連過去
          const out = new Vector3(-bx, 0, -bz)
          if (out.lengthSq() < 4) out.set(dir.x, 0, dir.z)
          out.normalize()
          crest(vfx, fx, this.v4.set(bx + out.x * 5, 6.2, bz + out.z * 5), 1.15)
          vfx.sigil(this.v4.set(bx + out.x * 5.6, 6.2, bz + out.z * 5.6), out, 2.9, 1.5, pal, { sides: 8, spin: 0.6, reveal: 0.25, alpha: 0.4 })
          canopy(vfx, bx, bz, 14)
          fx.ring(feet, 0.5, 16, 0.6, 0xffc040, { width: 0.3, glow: 2.8 })
          vfx.wave(feet, 1, 14, 0.6, pal, { height: 2, alpha: 0.5 })
          post.ripple(feet, 16, 0.5, 0.5)
          fx.quake(0.25, 0.5, feet)
          const from = s.rig.chest(this.v6)
          for (const ally of this.seats) {
            if (ally.down || Math.hypot(ally.body.x - bx, ally.body.z - bz) > 14) continue
            const at = ally.rig.chest(this.v4)
            if (ally !== s) fx.bolt(from, at, 0xffb020, { width: 0.12, life: 0.34, jag: 0.25, glow: 2 })
            // 腳邊一圈尖齒狀的光竄上來、身上炸一朵光（罩子本身是角色身上那顆六角格子的光罩，見 rig.ts）
            vfx.holy(this.v7.set(at.x, 0, at.z), 0.8, { height: 24, life: 0.55, sigil: false })
            vfx.wave(this.v7.set(at.x, 0.1, at.z), 0.5, 2.4, 0.42, pal, { height: 3 })
            vfx.sprite(LOOK.flare, at.x, at.y, at.z, 0, 0, 0, ally === s && local ? 1.4 : 2.4, ally === s && local ? 2 : 3.6, 0.26, pal.hot, pal.mid)
            fx.burst(at, 14, 0xffc040, { speed: 3, life: 0.7 })
            vfx.glints(at, 5, 1.6, pal, 0.7)
          }
          if (local) fx.shake(0.3)
        } else this.verdict(s)
        break
    }
  }

  /** 雷躍：人化成電光衝過去，沿路留下幾個當時姿勢的殘影，從後面的開始一個接一個散掉。`from`、`to` 是腳的位置 */
  private afterimages(s: Seat, from: Vector3, to: Vector3) {
    const root = new Vector3(s.body.x, s.body.y, s.body.z).copy(s.rig.root.position)
    const n = this.fx.density > 0.5 ? 4 : 2
    for (let i = 0; i < n; i++) {
      const { node, u, free } = s.rig.ghost(STORM)
      const k = i / n
      node.position.copy(from).sub(root).addScaledVector(this.v1.subVectors(to, from), k)
      const life = 0.42 + k * 0.3
      this.vfx.act(node, life, (p, age) => {
        u.uAlpha.value = 1 - p * p
        u.uTime.value = age + i
      }, free)
    }
  }

  /**
   * 聖裁出手的那一下：施法的人背後張開一對光翼，巨像頭上亮起一圈巨大的法陣，整個場地染上一層金色。
   * 光槍本身（從法陣門滑出來、蓄力、貫穿巨像）由 zones.ts 照伺服器的時間畫，每個人看到的才會同步
   */
  private verdict(s: Seat) {
    const fx = this.fx
    const vfx = this.vfx
    const pal = LIGHT
    vfx.sigil(this.v4.set(0, 44, 0), DOWN, 34, 2.6, pal, { sides: 8, spin: 0.6, reveal: 0.6, alpha: 0.7 })
    this.moodT = 1.8
    this.moodTo.setRGB(1.08, 1, 0.84)
    // 光翼從背後往外張開一下就收（自己的鏡頭就在背後，張太大、太久會把巨像和光槍整個擋住），掉幾根羽毛
    const b = s.body
    const back = this.v4.set(b.x - Math.sin(b.yaw) * 0.35, b.y + 1.45, b.z - Math.cos(b.yaw) * 0.35)
    wings(vfx, (out) => (out.set(b.x, b.y, b.z), b.yaw), 0.92, 2.1)
    for (let i = 0; i < 12; i++) vfx.sprite(LOOK.petal, back.x + rand(-1.4, 1.4), back.y + rand(-0.4, 1), back.z + rand(-0.5, 0.5), rand(-2, 2), rand(0.5, 3), rand(-2, 2), rand(0.2, 0.34), 0.14, rand(1, 1.8), LIGHT.hot, LIGHT.mid, Math.random() * 0.3)
    fx.ring(this.v6.set(0, 0.4, 0), 3, 54, 1.2, 0xffc848, { width: 0.3, glow: 3 })
    vfx.decal('glow', 0, 0, 46, 1.6, pal.mid, pal.mid, { alpha: 0.1 })
    this.post.glare(0xffe9a8, 0.12)
  }

  /** 元素反應：每一種炸得不一樣 */
  private reactFx(mark: number, pos: Vector3, element: number, mine: boolean) {
    const fx = this.fx
    const vfx = this.vfx
    const post = this.post
    const pal = ELEMENTS[element] ?? LIGHT
    fx.ring(pos, 0.6, 8.5, 0.38, pal.hex, { face: true, width: 0.3, glow: 3 })
    vfx.pop(pos, 5.2, pal, 0.3)
    switch (mark) {
      case MARK.melt:
        // 融解：火球裡噴出一大團蒸氣和碎冰
        vfx.blast(pos, 3.8, FIRE, { ground: false, smoke: false })
        vfx.smoke(pos, 10, 2.4, STEAM, 1.5, 3.2, 0.05)
        for (let i = 0; i < 18; i++) vfx.sprite(LOOK.shard, pos.x, pos.y, pos.z, rand(-13, 13), rand(0, 13), rand(-13, 13), rand(0.26, 0.52), 0.08, rand(0.5, 0.9), FROST.hot, FROST.mid)
        break
      case MARK.vapor:
        // 蒸發：一大片白霧炸開
        vfx.shock(pos, { r0: 0.8, r1: 7, life: 0.55, pal: STEAM, fill: 1, d0: 0.15, d1: 1.2, bump: 0.6, occlude: 0.8, tile: 2 })
        vfx.smoke(pos, 16, 2.8, STEAM, 2.2, 3.8, 0)
        vfx.pop(pos, 8.5, FROST, 0.34)
        fx.burst(pos, 36, 0x9fe0ff, { speed: 15, size: 0.3, life: 0.6, drag: 2 })
        break
      case MARK.overload:
        // 超載：火球加上往四面八方竄的電弧
        vfx.blast(pos, 4.2, FIRE, { ground: false, smoke: false })
        vfx.sprite(LOOK.zap, pos.x, pos.y, pos.z, 0, 0, 0, 7, 13, 0.34, STORM.hot, STORM.mid)
        for (let i = 0; i < 8; i++) fx.bolt(pos, this.v6.set(pos.x + rand(-11, 11), Math.max(0.2, pos.y + rand(-7, 9)), pos.z + rand(-11, 11)), 0xa070ff, { width: 0.16, life: 0.3, jag: 1, fork: 1, glow: 3.6 })
        vfx.sparks(pos, 22, 19, STORM, 0.24, 0.3)
        break
      case MARK.shatter: {
        // 碎冰：一大叢冰晶從打中的地方朝外瞬間長出來又碎掉
        const out = this.v6.copy(pos).sub(this.boss.core)
        if (out.lengthSq() < 1) out.set(0, 1, 0)
        else out.normalize().setY(out.y + 0.5).normalize()
        vfx.frost(pos, 6, { ground: false, normal: out, spikes: 22, hold: 0.75 })
        fx.debris(pos, 24, 14, { color: 0xcfeeff, size: 1.1 })
        break
      }
      case MARK.conduct:
        // 超導：一圈寒氣裡竄著電
        vfx.frost(pos, 2.6, { ground: false, spikes: 9, hold: 0.45 })
        vfx.sprite(LOOK.zap, pos.x, pos.y, pos.z, 0, 0, 0, 6, 12, 0.34, STORM.hot, FROST.mid)
        for (let i = 0; i < 7; i++) fx.bolt(pos, this.v6.set(pos.x + rand(-10, 10), Math.max(0.2, pos.y + rand(-6, 8)), pos.z + rand(-10, 10)), 0x58c8ff, { width: 0.18, life: 0.3, jag: 1, fork: 1, glow: 3.6 })
        vfx.glints(pos, 10, 5, FROST, 1)
        break
      case MARK.resonate:
        // 共鳴：一圈一圈的光往外盪
        vfx.blast(pos, 3.2, LIGHT, { ground: false, smoke: false, pillar: false })
        vfx.holy(pos, 1.5, { height: 34, life: 0.55, sigil: false })
        for (let i = 0; i < 3; i++) vfx.later(i * 0.09, () => fx.ring(pos, 0.8, 7 + i * 3, 0.45, 0xffc040, { face: true, width: 0.3, glow: 3 }))
        vfx.glints(pos, 12, 5.5, LIGHT, 1)
        vfx.sparks(pos, 18, 15, LIGHT, 0.22, 0.3)
        break
      case MARK.detonate: {
        // 雷印引爆：八面雷鼓一起往核心劈，一道巨雷打穿巨像，旁邊再落好幾道
        const at = pos.clone()
        this.drums?.strike(this.boss.core, fx, vfx)
        vfx.thunder(at, 3.2, { shake: 0.6, scar: false })
        vfx.wave(this.v6.set(at.x, 0.2, at.z), 2, 22, 0.6, STORM, { height: 5 })
        vfx.blast(at, 5, STORM, { ground: false, smoke: false, pillar: false })
        for (let i = 0; i < 5; i++) vfx.later(0.06 + i * 0.07, () => vfx.thunder(new Vector3(at.x + rand(-9, 9), rand(0.1, 12), at.z + rand(-9, 9)), 1.5, { scar: false }))
        post.ripple(at, 34, 0.7, 0.9)
        post.jolt(mine ? 0.5 : 0.22, mine ? 0.45 : 0.2, at)
        if (!(mine && post.impact(0xc8a8ff))) post.glare(0xc8a8ff, mine ? 0.26 : 0.1)
        if (mine) fx.freeze(0.07)
        fx.quake(0.4, 0.7, at)
        this.audio.thunder(at)
        this.audio.boom(at, 1.8, 'storm')
        return
      }
      default:
        fx.explode(pos, pal.hex, 2.4, { sparks: 36 })
    }
    fx.light(pos, pal.hex, 240, 0.3, 30)
    post.ripple(pos, 16, 0.45, 0.6)
    fx.shake(mine ? 0.36 : 0.12, pos)
    if (mine) {
      post.jolt(0.22, 0.2, pos)
      fx.freeze(0.05)
    }
  }

  /** 巨像被打到癱瘓：外殼炸開、整個畫面慢下來 */
  private breakFx() {
    const fx = this.fx
    const vfx = this.vfx
    const post = this.post
    const core = this.boss.core
    vfx.blast(core, 6.5, LIGHT, { ground: false, smoke: false, pillar: false })
    vfx.pop(core, 15, LIGHT, 0.5)
    fx.debris(core, 44, 17, { color: 0x8a8fa8, size: 1.7 })
    vfx.sparks(core, 44, 24, LIGHT, 0.3, 0.3)
    for (let i = 0; i < 7; i++) fx.bolt(core, this.boss.randomPoint(this.v6), 0xffe9a8, { width: 0.14, life: 0.4, jag: 1.2, fork: 1, glow: 3.6 })
    vfx.wave(this.v1.set(0, 0.4, 0), 3, 38, 0.9, LIGHT, { height: 6.5, alpha: 0.7 })
    fx.ring(core, 2, 22, 0.6, 0xffd060, { face: true, width: 0.26, glow: 3.4 })
    vfx.dust(this.v1.set(0, 0.3, 0), 6, 12)
    post.ripple(core, 44, 0.85, 1)
    post.jolt(0.7, 0.5, core)
    if (!post.impact(0xffe9a8)) post.white(0.45)
    fx.shake(0.8)
    fx.freeze(0.55, 0.2)
    fx.quake(0.5, 1.3)
    this.boss.jolt(1.4, 0.3, 1)
  }

  /** 換階段：巨像朝四面八方吼出三圈衝擊波，地面裂開、碎石震起來 */
  private roarFx(phase: number) {
    const fx = this.fx
    const vfx = this.vfx
    const post = this.post
    const pal = phase >= 3 ? VOID : RUIN
    const color = phase >= 3 ? 0xff4660 : 0x86b0ff
    const core = this.boss.core
    const ground = new Vector3(0, 0.4, 0)
    for (let i = 0; i < 3; i++) {
      vfx.later(i * 0.22, () => {
        vfx.wave(ground, 4, 60, 1.15, pal, { height: 9 - i * 2, alpha: 0.7 - i * 0.14, ring: color })
        post.ripple(core, 62, 1, 0.9 - i * 0.2)
      })
    }
    vfx.pillar(new Vector3(0, 0, 0), { r0: 7, r1: 11, h0: 30, h1: 70, life: 1.8, pal, pow: 1.1, rag: 0.9, cut: 0.4, tile: [3, 1.4], scroll: [0.7, 2.2], top: 1.5, ends: [0, 0.6], alpha: 0.5 })
    vfx.decal('crack', 0, 0, 30, 10, pal.mid, pal.dark, { sides: 11, heat: 1.6 })
    vfx.spikeRing(1, 0, 0, 12, 16, 4.5, 1.6, { wave: 0.3, hold: 2.2, lean: 0.6 })
    fx.debris(ground, 50, 15, { size: 1.5 })
    vfx.dust(ground, 7, 14)
    vfx.sparks(core, 40, 26, pal, 0.3, 0.3)
    post.jolt(0.6, 0.5, core)
    post.glare(color, 0.22)
    fx.shake(0.8)
    fx.quake(0.7, 1.8)
    this.boss.jolt(1, 0, 1)
  }

  /** 巨像倒下：全身接連爆炸、光從裂縫裡射出來，最後整個炸開 */
  private deathFx() {
    const fx = this.fx
    const vfx = this.vfx
    const post = this.post
    const boss = this.boss
    const t = this.deadT
    const core = boss.core
    if (this.foe === 'twins') {
      // 怎麼散的在 `TwinHazards.stage`；這裡只管什麼時候算演完、天跟著亮
      if (t >= REST_AWAY && !this.deathDone) {
        this.deathDone = true
        this.world.surge()
      }
      return
    }
    if (t < FALL_TIME) {
      const left = FALL_TIME - t
      fx.rumble = Math.max(fx.rumble, 0.1 + t * 0.16)
      if (left < 0.5) {
        // 炸開前的半秒：爆炸停下來、周圍暗掉，光點全部往核心吸進去
        if (!this.deathHush) {
          this.deathHush = true
          this.audio.implode()
        }
        this.darken(0.6, 0.12)
        for (let i = 0; i < 5; i++) {
          this.v7.set(rand(-1, 1), rand(-0.8, 1), rand(-1, 1)).normalize()
          const q = rand(5, 14)
          const v = -q / (left + 0.1)
          fx.spark(core.x + this.v7.x * q, core.y + this.v7.y * q, core.z + this.v7.z * q, this.v7.x * v, this.v7.y * v, this.v7.z * v, 0xffe08a, rand(0.3, 0.7), left + 0.06, 0, 0, 2.6)
        }
      } else if (t >= this.deathNext) {
        this.deathNext = t + Math.max(0.09, 0.3 - t * 0.09)
        const at = boss.randomPoint(this.v6)
        const pal = Math.random() < 0.5 ? LIGHT : RUIN
        // 特寫的時候鏡頭就在旁邊，炸小一點才不會整個畫面都是火
        vfx.blast(at, this.endT >= 0 && this.endT < FALL_CLOSE ? rand(1, 1.9) : rand(1.8, 3.6), pal, { ground: false, smoke: Math.random() < 0.4, pillar: false })
        // 從核心射出來的一道光
        this.v7.set(rand(-1, 1), rand(-0.2, 1), rand(-1, 1)).normalize()
        vfx.pillar(core, { r0: 0.25, r1: 0.9, h0: 46, h1: 60, life: 0.7, pal: LIGHT, pow: 2.2, rag: 0.3, scroll: [0, 6], ends: [0, 0.5], dir: this.v7, fadeIn: 0.04 })
        fx.debris(at, 5, 10, { color: 0x8a8fa8, size: 1.2 })
        this.audio.boom(at, 0.9 + t * 0.3, 'rock', 6)
      }
    } else if (!this.deathDone) {
      this.deathDone = true
      const ground = new Vector3(0, 0.4, 0)
      // 天空再暗一下子，這一炸才亮得起來
      this.darken(0.45, 1.3)
      vfx.blast(core, 12, LIGHT, { ground: false, pillar: false, smoke: false })
      vfx.blast(core, 7, FIRE, { ground: false, pillar: false })
      vfx.pop(core, 22, LIGHT, 0.6)
      vfx.wave(ground, 4, 56, 1.2, LIGHT, { height: 10, alpha: 0.75 })
      vfx.later(0.16, () => vfx.wave(ground, 3, 44, 1.05, FIRE, { height: 6, alpha: 0.55 }))
      vfx.holy(ground, 6, { height: 90, life: 3.2, sigil: false })
      vfx.decal('sigil', 0, 0, 24, 5, LIGHT.hot, LIGHT.mid, { sides: 8, spin: 0.5, reveal: 0.8 })
      vfx.decal('scorch', 0, 0, 20, 30, RUIN.mid, RUIN.dark, { heat: 1.6 })
      fx.debris(core, 70, 22, { color: 0x8a8fa8, size: 1.8 })
      vfx.sparks(core, 60, 30, LIGHT, 0.34, 0.3)
      vfx.dust(ground, 9, 16)
      for (let i = 0; i < 3; i++) vfx.later(i * 0.16, () => fx.ring(ground, 3, 64, 1.3, i ? 0xffc040 : 0xffe08a, { width: 0.3, glow: 3.4 }))
      post.ripple(core, 80, 1.2, 1)
      post.jolt(0.9, 0.6, core)
      if (!post.impact(0xffe9a8)) post.white(0.6)
      post.white(0.5)
      fx.shake(1)
      fx.freeze(1.1, 0.22)
      fx.quake(0.8, 2.4)
      this.audio.nova()
      this.audio.boom(null, 2.6, 'light')
    } else if (t < 7 && t >= this.deathNext) {
      // 之後好一陣子：光點和羽毛慢慢飄下來
      this.deathNext = t + 0.07
      const a = Math.random() * Math.PI * 2
      const r = Math.sqrt(Math.random()) * 26
      this.vfx.sprite(Math.random() < 0.5 ? LOOK.petal : LOOK.flare, Math.cos(a) * r, rand(8, 26), Math.sin(a) * r, rand(-0.5, 0.5), rand(-3.2, -1.2), rand(-0.5, 0.5), rand(0.3, 0.6), 0.25, rand(1.6, 2.6), LIGHT.hot, LIGHT.mid)
    }
  }

  // ───────────────────────── 每一格 ─────────────────────────

  /**
   * 換畫面時舊的角色、巨像先離開場景，過一下子才真的收掉：新的那一份第一次畫的時候舊的還在，
   * 同樣的著色器就直接拿來用（馬上收的話每次換畫面都要重編七、八個，那一格會停 100 毫秒以上）
   */
  private readonly retired: { left: number; dispose: () => void }[] = []
  private retire(root: Object3D, dispose: () => void) {
    root.removeFromParent()
    this.retired.push({ left: RETIRE, dispose })
  }

  private readonly frame = (at: number) => {
    if (this.disposed) return
    this.raf = requestAnimationFrame(this.frame)
    const raw = (at - this.last) / 1000
    this.last = at
    const dt = clamp(raw, 0.001, 0.05)
    this.time += dt
    this.measure(raw)
    // 開場的運鏡裡自己的角色還沒進到畫面：舊的那一份留到鏡頭拉回來再收
    if (this.cine !== 'wake') for (const r of this.retired) r.left -= dt
    while (this.retired.length && this.retired[0].left <= 0) this.retired.shift()!.dispose()
    const fx = this.fx
    const vfx = this.vfx
    const post = this.post
    // 震動、後座力、閃光照真實的時間退；定格（重擊的那一瞬間）時特效和動作的時間走得很慢
    fx.tick(dt)
    post.tick(dt)
    // 選單的背景不定格、衝擊收斂一點
    post.quiet = this.mode !== 'battle'
    if (post.quiet) fx.hold = 0
    const vdt = dt * fx.pace
    this.actions.length = 0
    this.input.read(this.controls, this.lookDelta, this.actions, dt)
    this.wheel(this.input.takeZoom(), dt)

    const view = this.view
    const battle = this.mode === 'battle' && view !== null
    // 選單的背景自己演：時間照畫面的走
    const clock = battle ? (view.ended ? view.clock : this.clock.now()) : this.mode === 'preview' ? this.time * 1000 : 0

    if (battle) {
      this.stepBattle(dt, clock, view)
      if (this.cine === 'wake') this.filmWake(dt, clock)
    } else if (this.mode === 'preview') this.stepPreview(dt, clock)
    else this.stepShowroom(dt)

    // 角色
    const spots = this.heroSpots
    spots.length = 0
    this.seats.forEach((s, seat) => {
      const b = s.body
      // 打中時的定格不停角色：身體照真實的時間在走，動作停下來的話看起來像卡住、在地上滑
      s.rig.light(this.heroLight)
      s.rig.update(dt, this.time, b, s.down, s.shield > 0)
      // 腳步和落地：隊友的要在旁邊才聽得到
      if (s.rig.stepped || s.rig.landed > 0) {
        const at = seat === this.me ? null : this.v1.set(b.x, 0, b.z)
        if (!at || at.distanceTo(this.camTarget) < 14) {
          if (s.rig.landed > 0) this.audio.land(at, s.rig.landed)
          else this.audio.footstep(at)
        }
      }
      spots.push(b)
      const ring = s.ring
      ring.mesh.position.set(b.x, 0, b.z)
      const mine = seat === this.me
      ring.mesh.scale.setScalar(s.down ? 1.7 + 0.2 * Math.sin(this.time * 5) : 1.05)
      ring.u.uAlpha.value = this.mode === 'battle' ? (s.down ? 1.2 : mine ? 0.75 : 0.45) * clamp(1 - b.y / 3, 0.25, 1) : 0.3
    })

    // boss
    const input = this.bossInput
    input.clock = clock
    if (this.deadT >= 0) {
      this.deadT += vdt
      this.deathFx()
    }
    input.dead = this.deadT
    this.roarT = Math.max(0, this.roarT - vdt)
    input.roar = this.roarPose()
    this.boss.update(vdt, this.time, input)

    this.hazards.update(clock, vdt, this.time, this.deadT < 0 ? this.boss : null)
    if (this.twins) this.trials?.stage(vdt, this.time, input, this.twins)
    this.fields.update(clock, vdt, this.time, this.deadT < 0 ? this.boss : null)
    this.adds.update(clock, vdt, this.time, this.camera, this.deadT < 0 ? this.boss : null)
    this.spells.update(vdt)

    // 鏡頭的震動：幾個頻率疊起來的平滑晃動（位置和角度都晃），比每一格亂跳的自然
    const cam = this.camera
    const amp = Math.min(1.5, fx.shaking) * (this.mode === 'battle' ? 1 : 0.3)
    if (amp > 0.0004) {
      const t = this.time
      const nx = Math.sin(t * 41.3) + Math.sin(t * 67.9 + 1.7) * 0.6
      const ny = Math.sin(t * 47.1 + 4.1) + Math.sin(t * 73.3 + 0.4) * 0.6
      const nz = Math.sin(t * 37.7 + 2.3) + Math.sin(t * 59.9 + 5.2) * 0.6
      cam.position.x += nx * amp * 0.17
      cam.position.y += ny * amp * 0.15
      cam.rotateX(ny * amp * 0.013)
      cam.rotateY(nx * amp * 0.013)
      cam.rotateZ(nz * amp * 0.02)
    }
    // 後座力：往後退一點、微微上揚
    if (fx.kick > 0.002 && this.mode === 'battle') {
      cam.translateZ(fx.kick * 1.15)
      cam.rotateX(fx.kick * 0.04)
    }
    this.baseFov += (this.lens(this.fov) - this.baseFov) * (1 - Math.exp(-dt * 9))
    const fov = this.baseFov + fx.punch * 13
    if (Math.abs(cam.fov - fov) > 0.02) {
      cam.fov = fov
      cam.updateProjectionMatrix()
    }
    cam.updateMatrixWorld()
    this.twins?.look(cam)

    const scale = (this.renderer.domElement.height * 0.5) / Math.tan((cam.fov * Math.PI) / 360)
    fx.listener.copy(this.camTarget)
    fx.update(vdt, cam, scale)
    vfx.update(this.foe === 'twins' && this.deadT >= 0 && this.deadT < REST_CLEAR ? vdt * REST_HURRY : vdt)
    this.pulse = Math.max(this.pulse * Math.exp(-dt * 3), fx.trauma * 0.5)
    const dread = battle ? this.dread(view, clock) : 0
    // `post.dim` 是上一格的：大招（自己的、場上正在演的）要周圍暗多少
    this.world.update(dt, this.time, cam, spots, this.pulse, dread, scale, Math.min(1, post.dim * 2))

    post.hurt = Math.max(0, post.hurt - dt * 1.6)
    post.flash = Math.max(0, post.flash - dt * 1.8)
    post.frost *= Math.exp(-dt * 2.2)
    post.heat *= Math.exp(-dt * 2.2)
    this.ultT = Math.max(0, this.ultT - dt)
    // 自己的永冬演到最後的冰劍：鏡頭再拉遠一次
    if (this.mode === 'battle' && this.me !== null && this.fields.climax(this.me, clock)) this.ultT = Math.max(this.ultT, ULT_BACK + 0.05)
    this.dimT = Math.max(0, this.dimT - dt)
    if (this.moodT > 0) {
      this.moodT -= dt
      post.tone(this.moodTo.r, this.moodTo.g, this.moodTo.b, Math.min(1, this.moodT * 2))
    }
    post.dim += ((this.dimT > 0 ? this.dimK : 0) - post.dim) * (1 - Math.exp(-dt * (this.dimT > 0 ? 9 : 4)))
    const me = this.me !== null ? this.seats[this.me] : null
    const grey = this.mode === 'battle' && ((me?.down ?? false) || (this.phase === 'ended' && view !== null && !view.won)) ? 0.85 : 0
    post.grey += (grey - post.grey) * (1 - Math.exp(-dt * 3))

    this.tele.render(this.renderer)
    this.spill.render(this.renderer)
    this.world.reflect(this.camera)
    post.moon = this.world.moon
    post.render(this.scene, cam, this.time)

    this.audio.tick(this.camTarget, cam, battle && !view.ended && (me?.down ?? false))
    this.audio.beam(this.hazards.humming)
    this.updateNumbers(dt)
    this.fillHud(clock, view)
    this.draw(this.frameData)
  }

  private stepPreview(dt: number, clock: number) {
    this.orbit += dt * 0.06
    const a = this.orbit
    const cam = this.camera
    this.camTarget.set(0, 7.5, 0)
    cam.position.set(Math.sin(a) * 45, 6.5 + Math.sin(a * 0.7) * 1.5, Math.cos(a) * 45)
    cam.lookAt(0, 8.5, 0)
    this.fov = 55
    const input = this.bossInput
    input.yaw = Math.sin(this.time * 0.2) * 0.3
    // 參商：兩尊一起浮在天上
    input.phase = this.foe === 'twins' ? 3 : 1
    input.hp = 1
    input.side = null
    input.twins = QUIET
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
      this.demoT = rand(0.5, 1.1)
      const seat = Math.floor(Math.random() * this.seats.length)
      this.demoCast(seat, 0)
    }
    // 每隔幾秒輪流演一場大招
    this.actT -= dt
    if (this.actT <= 0 && this.seats.length === 4) {
      this.actT = this.demoAct(this.act, clock)
      this.act = (this.act + 1) % 10
    }
    // 自己模擬的場地：隕石砸下來變火海，時間到的拿掉
    const fields = this.demoFields
    for (let i = fields.length - 1; i >= 0; i--) {
      const f = fields[i]
      if (clock < f.t1) continue
      if (f.k === 'meteor') fields[i] = { ...f, k: 'fire', t0: f.t1, t1: f.t1 + 4000 }
      else fields.splice(i, 1)
    }
    this.fields.sync(fields, clock)
  }

  /** 示範：`seat` 對著巨像放第 `slot` 招（`p` 是放在地上的位置） */
  private demoCast(seat: number, slot: number, p: Vector3 | null = null) {
    const s = this.seats[seat]
    if (!s) return
    const o = s.rig.tip(this.v1)
    const to = slot === 0 ? this.boss.randomPoint(this.v2) : this.v2.copy(this.boss.core)
    const dir = to.sub(o).normalize()
    s.body.aimYaw = Math.atan2(dir.x, dir.z)
    s.body.aimPitch = Math.asin(clamp(dir.y, -1, 1))
    s.body.aiming = true
    this.perform(seat, s.cls, slot, 0, o, dir, p, false)
  }

  private demoField(k: FieldKind, seat: number, x: number, z: number, r: number, clock: number, ms: number) {
    this.demoFields.push({ id: ++this.demoId, k, seat, x, z, r, t0: clock, t1: clock + ms })
  }

  /** 示範的第 `n` 場；回傳幾秒後演下一場 */
  private demoAct(n: number, clock: number): number {
    const seats = this.seats
    const at = (seat: number) => seats[seat].body
    switch (n) {
      case 0: {
        // 炎術士：天隕砸在巨像腳邊
        const b = at(0)
        const k = 10.5 / Math.hypot(b.x, b.z)
        const p = this.v3.set(b.x * k, 0, b.z * k)
        this.demoCast(0, 1, p)
        this.demoField('meteor', 0, p.x, p.z, 7, clock, 1100)
        return 4.6
      }
      case 1:
        // 霜語者：貫星冰槍
        this.demoCast(1, 1)
        return 2.4
      case 2:
        // 雷行者：雷印，接著萬雷
        this.demoCast(2, 2)
        return 1.3
      case 3:
        this.demoCast(2, 3)
        this.demoField('tempest', 2, 0, 0, 12, clock, 3000)
        return 4.2
      case 4: {
        // 聖詠者：癒光陣、聖盾
        const b = at(3)
        this.demoCast(3, 1)
        this.demoField('heal', 3, b.x, b.z, 7, clock, 7000)
        return 1.4
      }
      case 5:
        this.demoCast(3, 2)
        return 1.6
      case 6:
        // 炎術士：焚天
        this.demoCast(0, 3)
        this.demoField('inferno', 0, 0, 0, 13, clock, INFERNO_DELAY + 5000)
        return 8
      case 7: {
        // 霜語者：霜壁結界，接著永冬
        const b = at(1)
        this.demoCast(1, 2)
        this.demoField('dome', 1, b.x, b.z, 6, clock, 6000)
        this.demoCast(1, 3)
        this.demoField('blizzard', 1, 0, 0, 14, clock, 8000)
        return 5
      }
      case 8:
        // 聖詠者：聖裁
        this.demoCast(3, 3)
        this.demoField('verdict', 3, 0, 0, 12, clock, 1200)
        return 4.6
      default: {
        // 炎術士：炎龍捲捲在巨像另一邊的腳邊
        const b = at(0)
        const k = 11 / Math.hypot(b.x, b.z)
        const p = this.v3.set((b.x * 0.8 - b.z * 0.6) * k, 0, (b.z * 0.8 + b.x * 0.6) * k)
        this.demoCast(0, 2, p)
        this.demoField('tornado', 0, p.x, p.z, 5.5, clock, 6000)
        return 6.6
      }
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
    input.hp = 1
    input.side = null
    input.twins = QUIET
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
        }
        this.stepWake(dt, clock)
      } else if (this.phase === 'countdown' || this.countN > 0) {
        const fresh = this.phase === 'countdown'
        this.countN = 0
        this.setPhase('battle')
        this.audio.setMusic(true, this.moodOf(view), this.foe)
        if (fresh) {
          this.emit({ type: 'countdown', n: 0 })
          this.audio.count(true)
        }
      }
    }

    // 打完了：大家停下來、落到地上、轉過去看巨像
    if (view.ended) {
      for (const s of this.seats) {
        const o = s.body
        o.vx = o.vz = 0
        o.dashing = o.reviving = o.aiming = false
        o.vy = o.y > 0 ? o.vy - MOVE.gravity * dt : 0
        o.y = Math.max(0, o.y + o.vy * dt)
        o.grounded = o.y <= 0
        if (!s.down) o.yaw = wrapAngle(o.yaw + wrapAngle(Math.atan2(-o.x, -o.z) - o.yaw) * Math.min(1, dt * 5))
      }
    }

    // 別人的角色
    this.seats.forEach((s, seat) => {
      if (seat === this.me || view.ended) return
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
    if (b.staggerUntil === null && this.staggerHint - clock < 5500) this.staggerHint = NEVER
    input.immune = live && (clock < 0 || (b.immune && view.clock >= 0))
    input.atk = live ? b.atk : null
    input.side = live ? (b.side ?? null) : null
    input.twins = b.twins ?? null
    input.hp = this.bossHp / Math.max(1, b.maxHp)
    input.zones = live ? view.zones : []
    input.awake = clamp(1 + (clock + 1000) / 3600, 0.15, 1)
    input.chilled = clock < this.statusUntil[4]
    if (live && clock >= 0) this.statusFx(dt, clock)
    if (live && this.foe === 'twins') this.stepTurn(clock, view)
    this.stepDrums(dt, clock)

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

  /** 雷印的雷鼓：印走到第幾格就亮到第幾面 */
  private stepDrums(dt: number, clock: number) {
    const left = this.statusUntil[5] - clock
    if (left > 0 && !this.drums) this.scene.add((this.drums = new Drums()).node)
    this.drums?.update(dt, this.boss.core, left > 0 ? clamp(1 - left / MARK_TIME, 0, 1) : -1, this.fx, this.vfx)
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
    if (clock < u[5]) {
      // 雷印：核心外面一圈轉動的印（每隔一下重畫一次，圖案和角度接著上一次的）；背後那一圈雷鼓在 `stepDrums`
      this.markT -= 0.08
      if (this.markT <= 0) {
        this.markT = 0.3
        const core = boss.core
        const t = this.time
        this.v1.set(this.camera.position.x - core.x, 0, this.camera.position.z - core.z).normalize()
        this.vfx.sigil(core, this.v1, 5.6, 0.55, STORM, { sides: 3, spin: 1.3, seed: this.markSeed, phase: t * 1.3, pop: false, reveal: 0.01, alpha: 0.7 })
      }
      if (Math.random() < 0.25) fx.bolt(boss.randomPoint(this.v1), boss.randomPoint(this.v2), 0xc8a8ff, { width: 0.06, life: 0.14, jag: 0.8, glow: 3 })
    }
  }

  /** 「蝕」「今夕何夕」詠唱到哪了（天色跟著變暗） */
  private dread(view: RaidView, clock: number): number {
    if (view.ended) return 0
    for (const z of view.zones) {
      if (z.k !== 'nova' && z.k !== 'lamp') continue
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
      this.stepEnding(dt)
      return
    }
    this.camYaw = wrapAngle(this.camYaw + wrapAngle(b.aimYaw - this.camYaw) * Math.min(1, dt * 4))
    this.camPitch += (clamp(b.aimPitch, -0.3, 0.7) - this.camPitch) * Math.min(1, dt * 4)
    this.follow(dt, b, this.zoom + 2.5, 0, this.zoom - CAM_DIST)
    this.fov = FOV
    this.aimOn = 0
  }

  /**
   * 滾輪、兩指縮放：鏡頭離角色的距離變成 `ratio` 倍；選單開著、打完了就不動。
   * 一路滾的時候每一格都在變，停下來一下子才告訴介面（記起來、選單的滑桿跟著動）
   */
  private wheel(ratio: number, dt: number) {
    if (ratio !== 1 && this.mode === 'battle' && !this.hold && this.phase !== 'ended') {
      const next = clamp(this.zoom * ratio, CAM_MIN, CAM_MAX)
      if (next !== this.zoom) {
        this.zoom = next
        this.zoomT = 0.3
        return
      }
    }
    if (this.zoomT > 0 && (this.zoomT -= dt) <= 0) this.emit({ type: 'zoom', dist: this.zoom })
  }

  /** 吼叫的動作做到哪了（`BossInput.roar`）：先收、甩開、慢慢放下來 */
  private roarPose(): number {
    if (this.roarT <= 0) return 0
    const t = ROAR_TIME - this.roarT
    return t < ROAR_PULL ? -1 : Math.min(1, (t - ROAR_PULL) / 0.12, this.roarT / 0.45)
  }

  /** 倒數的時候巨像醒過來：眼睛亮起來、身上的灰和碎石往下掉，快開打時吼一聲 */
  private stepWake(dt: number, clock: number) {
    const fx = this.fx
    const vfx = this.vfx
    const boss = this.boss
    if (this.twins && this.trials) {
      if (clock < WAKE_EYES) this.darken(0.34, 0.1)
      this.trials.wake(dt, clock, this.twins, this.view?.boss.twins?.lay ?? 0)
      if (this.wakeStep < 2 && clock >= WAKE_ROAR) {
        this.wakeStep = 2
        this.roarT = ROAR_TIME
        this.pulse = 1
        this.audio.howl(ROAR_PULL)
      }
      return
    }
    if (clock < WAKE_EYES) this.darken(0.3, 0.1)
    if (this.wakeStep === 0 && clock >= WAKE_EYES) {
      this.wakeStep = 1
      this.audio.wake()
      const eyes = this.v1.copy(boss.headPos)
      eyes.x += Math.sin(boss.yaw) * 1.6
      eyes.z += Math.cos(boss.yaw) * 1.6
      fx.flash(eyes, 5, 0xffd890, 0.55, 1.6)
      fx.light(eyes, 0xffd890, 120, 0.8, 20)
      fx.quake(0.26, 2.6)
      vfx.decal('sigil', 0, 0, 22, 5.5, LIGHT.hot, LIGHT.mid, { sides: 8, spin: 0.25, reveal: 1.4 })
      vfx.dust(this.v2.set(0, 0.3, 0), 6, 7)
    }
    if (this.wakeStep === 1) {
      // 醒來的路上一直掉灰塵和小石頭
      this.statusT += dt
      while (this.statusT > 0.045) {
        this.statusT -= 0.045
        const p = boss.randomPoint(this.v1)
        if (Math.random() < 0.5) fx.debris(p, 1, 1.2, { size: rand(0.4, 0.9), color: 0x8f8a86, up: 0.1 })
        fx.spark(p.x, p.y, p.z, rand(-0.4, 0.4), rand(-3, -1), rand(-0.4, 0.4), 0xffd9a0, rand(0.12, 0.3), rand(0.7, 1.3), 2, 0.6, 1.4)
      }
      if (clock >= WAKE_ROAR) {
        this.wakeStep = 2
        this.statusT = 0
        this.roarT = ROAR_TIME
        this.audio.roar(ROAR_PULL)
        vfx.later(ROAR_PULL, () => {
          const ground = new Vector3(0, 0.4, 0)
          vfx.dust(ground, 8, 18)
          fx.debris(ground, 34, 13, { size: 1.2 })
          vfx.sparks(this.boss.core, 30, 22, LIGHT, 0.24, 0.3)
          this.post.ripple(this.boss.core, 62, 1, 0.9)
          this.post.jolt(0.5, 0.45, this.boss.core)
          fx.shake(0.6)
          fx.quake(0.45, 1.3)
          this.pulse = 1
        })
      }
    }
  }

  /** 開場的鏡頭：平常的鏡頭（自己背後）已經擺好了，這裡蓋過去；演到最後、或按了跳過，慢慢交還 */
  private filmWake(dt: number, clock: number) {
    const cam = this.camera
    // 跳過之後停在那一格往回收，不然收到一半剛好碰到換鏡頭會跳一下
    const t = (this.cineT = this.cineSkip ? this.cineT : clock / 1000)
    const shown = this.cineK > 0.5 && !this.cineSkip
    this.cineK = this.cineSkip ? this.cineK - dt / SKIP_BACK : 1 - clamp((t - WAKE_HOME) / (WAKE_END - WAKE_HOME), 0, 1)
    // 拉到一半儀表就先擺回來，到自己背後時剛好可以動手
    if (shown && this.cineK <= 0.5) this.emit({ type: 'cine', on: false })
    if (this.cineK <= 0) {
      this.cine = null
      this.applyStage()
      return
    }
    const k = this.cineK * this.cineK * (3 - 2 * this.cineK)
    if (this.lift) cam.setViewOffset(this.width, this.height, 0, this.lift * (1 - k), this.width, this.height)
    const home = this.v4.copy(cam.position)
    const turn = this.quat.copy(cam.quaternion)
    // 前兩個鏡頭照巨像面對的方向拍，最後一個往自己這邊拉
    const fov = film(cam, this.foe === 'twins' ? WAKE_TWINS : WAKE, t, t < WAKE_HOME ? this.boss.yaw : Math.atan2(home.x, home.z))
    cam.position.lerp(home, 1 - k)
    cam.quaternion.slerp(turn, 1 - k)
    this.fov = fov + (this.fov - fov) * (1 - k)
    if (this.cineK >= 1) this.baseFov = this.lens(this.fov)
    cam.updateMatrixWorld()
  }

  /**
   * 打完了：先演完才輪到結算面板。打倒的話是特寫 → 低低地在自己背後看牠炸開 → 鏡頭升起來；全滅的話巨像吼一聲。
   * 系統設定了「減少動態效果」就不切鏡頭，只慢慢繞
   */
  private stepEnding(dt: number) {
    if (this.endT < 0) {
      this.orbitBoss(dt)
      return
    }
    this.endT += dt
    if (this.deathDone) this.blastT += dt
    const t = this.endT
    const cam = this.camera
    const won = this.deadT >= 0
    const b = this.seats[this.endSeat]?.body
    const pair = this.foe === 'twins'
    const close = pair ? REST_CLOSE : FALL_CLOSE
    if (won && !this.fx.calm && b && t < close) {
      this.fov = film(cam, pair ? REST : FALL, t, this.boss.yaw, this.endSide)
      this.baseFov = this.lens(this.fov)
      cam.updateMatrixWorld()
    } else if (won && !this.fx.calm && b && this.blastT < BLAST_CRANE) {
      const r = Math.max(0.001, Math.hypot(b.x, b.z))
      const want = 4.6 + r * 0.05
      const back = this.clearBack(b.x, b.z, b.x / r, b.z / r, want)
      // 炸開的那一下鏡頭被往後推（參商是散成光，只慢慢退）
      const kick = pair ? Math.min(1, this.blastT * 0.2) : 1 - Math.exp(-this.blastT * 3.4)
      const cut = t - dt < close
      this.fov = behind(cam, b.x, b.z, back - (this.deathDone ? 0 : (t - close) * 0.5), 2.5 * Math.min(1, this.width / this.height / 1.3) * this.endSide, kick, t)
      if (cut) {
        this.baseFov = this.lens(this.fov)
        // 牠最後可能在看別人，手會擋在臉前面：趁換鏡頭把牠整尊轉過來面對這邊
        this.boss.turn(Math.atan2(b.x, b.z))
      }
      cam.updateMatrixWorld()
      this.camTarget.set(0, 9, 0)
      this.orbit = Math.atan2(cam.position.x, cam.position.z)
    } else {
      if (t - dt <= 0) this.orbit = Math.atan2(cam.position.x, cam.position.z)
      this.orbitBoss(dt)
    }
    if (this.endStep === 0 && (won ? this.blastT > BLAST_TITLE : t > LOST_TITLE)) {
      this.endStep = 1
      this.emit(won ? { type: 'title', title: '討伐成功', sub: FOES[this.foe].won, won } : { type: 'title', title: '討伐失敗', sub: FOES[this.foe].lost, won })
      if (won) {
        this.audio.victory()
        // 還站著的人舉起法杖
        this.seats.forEach((s, i) => {
          if (!s.down) this.vfx.later(i * 0.14, () => s.rig.cast('raise', 1.4))
        })
      }
    }
    if (won ? this.blastT > BLAST_PANEL : t > LOST_PANEL) this.curtain()
  }

  /** 結算：鏡頭繞著巨像 */
  private orbitBoss(dt: number) {
    this.orbit += dt * 0.12
    const k = 1 - Math.exp(-dt * 1.5)
    const cam = this.camera
    // 牠還站著的話鏡頭放低、看高一點，整尊都在畫面裡
    const stands = this.deadT < 0
    this.camTarget.lerp(this.v1.set(0, stands ? 10.5 : 7, 0), k)
    const a = this.orbit
    this.v2.set(Math.sin(a) * (stands ? 38 : 34), stands ? 5 : 9, Math.cos(a) * (stands ? 38 : 34))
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

  /**
   * 鏡頭跟在角色後面 `want` 公尺：照 `camYaw`、`camPitch` 的方向看。`extra` 是其中比平常多拉（正的）或少拉的幾公尺
   * （滾輪調的、放大招拉的）。
   *
   * 多拉的那一段鏡頭順著往後退、同時升高（`CRANE`）：看得到角色腳邊的地面，角色留在畫面下方、不會擋住巨像；
   * 後面有巨像或石柱擋著就停在它前面（`clearBack`）。
   * 鏡頭不管拉到哪裡，看的都是「平常那個位置的準星」對著的那一點（算在巨像那麼遠的地方，往下看先碰到地面就是地面），
   * 所以拉遠、拉近、放大招的時候準星不會從目標上滑開；沒有多拉的時候和照 `aimDir` 直直看出去一模一樣
   */
  private follow(dt: number, b: HeroBody, want: number, shoulder: number, extra: number) {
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
    const aim = this.aimDir.set(sy * cp, sp, cy * cp)
    const lift = 0.5
    const floor = 0.8
    // 往上看時鏡頭會往下掉：拉近一點，再往下就貼著地面走（角色滑到畫面下緣，不會整個擋在前面）
    const reach = (dist: number) => (sp > 0.02 ? Math.max(dist * 0.72, Math.min(dist, (t.y + lift - floor) / sp)) : dist)
    const more = Math.max(0, extra)
    const ease = 1 - Math.exp(-dt * 10)
    this.camNear += (reach(want - extra) - this.camNear) * ease
    const near = this.camNear
    // 角色旁邊、鏡頭繞著轉的那一點
    const px = t.x - cy * shoulder
    const pz = t.z + sy * shoulder
    // 想退到 `goal`，後面有東西擋著只能到 `clear`：擋到了馬上收（不然會穿進去），其他時候慢慢過去
    const goal = reach(want - more) + more
    const clear = this.clearBack(px, pz, -sy, -cy, goal * cp) / cp
    this.camDist = clear < Math.min(goal, this.camDist) ? clear : this.camDist + (clear - this.camDist) * ease
    const d = this.camDist
    // 平常那個位置的鏡頭有多高；從那裡照 `aimDir` 看出去，對著的那一點離它多遠
    const eye = Math.max(floor, t.y - aim.y * near + lift)
    const boss = near + clamp(Math.hypot(b.x, b.z) - 5, 8, 70)
    const focus = Math.max(near + 1.5, aim.y < -0.02 ? Math.min(boss, eye / -aim.y) : boss)
    const at = this.v1.set(px + aim.x * (focus - near), eye + aim.y * focus, pz + aim.z * (focus - near))
    cam.position.set(px - aim.x * d, Math.max(floor, t.y - aim.y * d + lift) + Math.max(0, d - near) * CRANE, pz - aim.z * d)
    cam.lookAt(at)
    this.lookDir.copy(at).sub(cam.position).normalize()
    cam.updateMatrixWorld()
  }

  /**
   * 鏡頭從 (px, pz) 往 (hx, hz) 退 `want` 公尺（水平）的路上有沒有巨像、石柱擋著：回傳最遠可以退到哪裡。
   * 正對著就停在它前面；從旁邊擦過的話，差得越少收得越多，剛好擦到時停在擦到的那一點（兩邊接得起來）
   */
  private clearBack(px: number, pz: number, hx: number, hz: number, want: number): number {
    let best = want
    const check = (x: number, z: number, r: number) => {
      const qx = x - px
      const qz = z - pz
      const dist = Math.hypot(qx, qz)
      if (dist - r >= best) return
      const along = qx * hx + qz * hz
      const side = Math.abs(qx * hz - qz * hx)
      // 退的方向和它差幾度；扣掉它本身佔的寬度，小於 0 就是正對著
      const off = Math.atan2(side, along) - Math.asin(Math.min(1, r / dist))
      if (off >= CAM_SOFT) return
      let stop = along - Math.sqrt(Math.max(0, r * r - side * side))
      if (off > 0) {
        const k = off / CAM_SOFT
        const graze = Math.sqrt(Math.max(0, dist * dist - r * r))
        stop = graze + (want - graze) * k * k * (3 - 2 * k)
      }
      if (stop < best) best = stop
    }
    if (this.deadT < 0) check(0, 0, BOSS_CAM)
    const lay = this.layAt()
    if (lay !== null) check(Math.sin(lay) * LYING.far, Math.cos(lay) * LYING.far, LYING.r - 1)
    for (const b of BLOCKERS) check(b.x, b.z, b.r)
    return Math.min(want, Math.max(CAM_TIGHT, best))
  }

  /** 準星對著哪裡：巨像、星屑或地面 */
  private solveAim() {
    const cam = this.camera
    const dir = this.lookDir
    const start = this.camDist * 0.85
    const from = this.v1.copy(cam.position).addScaledVector(dir, start)
    const to = this.v2.copy(cam.position).addScaledVector(dir, 140)
    let best = 140
    let on = 0
    if (dir.y < -0.01) {
      const t = -cam.position.y / dir.y
      if (t < best) best = t
    }
    if (this.deadT < 0) {
      const part = this.boss.sweep(from, to, 0.05, this.v3)
      if (part >= 0 && this.boss.hitT + start < best) {
        best = this.boss.hitT + start
        on = this.weakPart(part) ? 2 : 1
      }
    }
    const add = this.adds.sweep(from, to, 0.05, this.v3)
    if (add >= 0 && this.adds.hitT + start < best) {
      best = this.adds.hitT + start
      on = 3
    }
    this.aimOn = on
    this.aimPoint.copy(cam.position).addScaledVector(dir, best)
  }

  /** 打這裡會不會比打身體痛 */
  private weakPart(part: number): boolean {
    const tw = this.bossInput.twins
    if (this.foe !== 'twins' || !tw) return part === PART.head || part === PART.core
    return part >= PART.star ? tw.star > 1 : part === PART.core ? tw.chest > 1 || tw.dawn !== null : part === PART.head
  }

  /** 參商現在打得痛的地方，一個一個交給 `each`；換階段打不動的時候不指（同輝一開始也打不動，但要先讓人看到往哪裡瞄） */
  private weakSpots(each: (at: Vector3) => void) {
    const pair = this.twins
    const tw = this.bossInput.twins
    if (!pair || !tw || this.mode !== 'battle' || (this.bossInput.immune && !tw.dawn)) return
    if (tw.chest > 1 || tw.dawn) each(pair.partPos(PART.core, this.v3))
    if (tw.star > 1) for (let i = 0; i < 3; i++) if (tw.stars[i] > 0) each(pair.partPos(PART.star + i, this.v3))
  }

  /** 觸控：開火時準星往最近的目標靠過去一點 */
  private assist(dt: number, b: HeroBody) {
    let best = 0.45
    let goalYaw = 0
    let goalPitch = 0
    let found = false
    const consider = (x: number, y: number, z: number, weight = 1) => {
      const dx = x - b.x
      const dy = y - (b.y + EYE)
      const dz = z - b.z
      const yaw = Math.atan2(dx, dz)
      const pitch = Math.atan2(dy, Math.hypot(dx, dz))
      const off = Math.hypot(wrapAngle(yaw - this.camYaw), pitch - this.camPitch) * weight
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
      // 同輝的眼睛很高，站得近的時候在畫面外面：離得比較遠也往上帶
      const reach = this.bossInput.twins?.dawn ? 0.4 : 0.65
      this.weakSpots((p) => consider(p.x, p.y, p.z, reach))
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
      this.stepEnding(dt)
      this.aimOn = 0
      return
    }

    // 開場還在演：一動手就跳過（轉滑鼠不算）
    if (this.cine === 'wake' && (c.fire || Math.hypot(c.strafe, c.forward) > 0.3 || this.actions.some((a) => a !== 'menu'))) this.skip()

    // 轉頭
    if (!this.hold && (this.cine !== 'wake' || this.cineSkip)) {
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
    b.reviving = this.reviveSeat >= 0 && c.revive && b.grounded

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
        if (this.dashes >= 1 && this.dashT <= 0) {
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
    const speed = !able || b.reviving ? 0 : MOVE.speed
    if (this.dashT > 0 && able) {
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
      this.dashT = 0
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
    const px = b.x
    const pz = b.z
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
    if (this.twins) this.shove(b, px, pz, clock, view, dt)
    // 場地的邊緣、首領的身體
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
    const aiming = able && this.aimT > 0
    b.aiming = aiming
    const moving = Math.hypot(b.vx, b.vz) > 0.6
    const goal = aiming ? this.camYaw : moving ? Math.atan2(b.vx, b.vz) : b.yaw
    b.yaw = wrapAngle(b.yaw + wrapAngle(goal - b.yaw) * Math.min(1, dt * (aiming ? 22 : 12)))
    b.aimYaw = this.camYaw
    b.aimPitch = this.camPitch

    // 放大招時鏡頭往後拉、視角拉寬，看得到整個場面；快演完時慢慢回來
    const back = clamp(this.ultT / ULT_BACK, 0, 1)
    this.ultK += (back * back * (3 - 2 * back) - this.ultK) * (1 - Math.exp(-dt * 6))
    const near = s.down ? this.zoom + 3 : this.zoom
    const pull = (Math.max(near + ULT_MORE, ULT_DIST) - near) * this.ultK * (fx.calm ? ULT_CALM : 1)
    this.follow(dt, b, near + pull, s.down ? 0 : this.width < this.height ? SHOULDER * 0.45 : SHOULDER, this.zoom - CAM_DIST + pull)
    this.fov = FOV + (this.dashT > 0 ? 9 : 0) + (fx.calm ? 0 : ULT_FOV * this.ultK)
    this.solveAim()

    // 施法
    const canCast = able && this.phase === 'battle' && clock >= 0 && !b.reviving
    if (canCast) {
      if (c.fire) {
        this.cast(0, clock)
        // 按著的時候，下一發快好了：光點往法杖聚過去，法杖越來越亮
        const left = (this.readyAt[0] - clock) / 1000
        if (left > 0 && left < 0.45) {
          const k = 1 - left / 0.45
          const tip = s.rig.tip(this.v1)
          const a = Math.random() * Math.PI * 2
          const u = Math.random() * 2 - 1
          const q = Math.sqrt(1 - u * u) * (1.3 - k * 0.6)
          fx.spark(tip.x + Math.cos(a) * q, tip.y + u * 0.9, tip.z + Math.sin(a) * q, -Math.cos(a) * q * 4, -u * 3, -Math.sin(a) * q * 4, color, rand(0.15, 0.3) + k * 0.2, 0.25, 0, 0, 2.2)
          s.rig.flare = Math.max(s.rig.flare, k * 1.6)
          this.aimT = Math.max(this.aimT, 0.3)
        }
      }
      if (this.queued >= 0) {
        this.queuedT -= dt
        if (this.cast(this.queued, clock) || this.queuedT <= 0) this.queued = -1
      }
    } else if (this.queued >= 0 && (this.queuedT -= dt) <= 0) {
      this.queued = -1
    }

    this.hitT = Math.max(0, this.hitT - dt * 4)
    this.alert = able && this.phase === 'battle' ? (this.twins ? this.dangerTwins(b, clock, view) : this.danger(b, clock, view)) : null
  }

  /** 倒在井邊的那一尊躺在哪個方向；沒有（最後一段、正在換位）是 null。落下來的那一尊著地了才算 */
  private layAt(): number | null {
    const { twins, phase, atk, clock, dead } = this.bossInput
    if (!this.twins || !twins || phase >= 3 || dead >= 0 || this.mode !== 'battle') return null
    if (atk?.kind === 'swap' && clock < atk.t0 + 3700) return null
    return twins.lay
  }

  /** 參商場上擋路的東西：星脈的水晶牆、倒在井邊的那一尊。從外面走不進去；它落在自己身上的話很快地推出去 */
  private shove(b: HeroBody, px: number, pz: number, clock: number, view: RaidView, dt: number) {
    const most = SHOVE * dt
    for (const z of view.zones) {
      if (z.k !== 'strip' || !z.wall || clock < z.t1 || clock > z.t2) continue
      const sin = Math.sin(z.yaw)
      const cos = Math.cos(z.yaw)
      const half = WALL_W / 2 + 0.45
      const far = (b.x - z.x) * sin + (b.z - z.z) * cos
      const off = (b.x - z.x) * cos - (b.z - z.z) * sin
      if (far <= 0 || far >= z.len || Math.abs(off) >= half) continue
      const before = (px - z.x) * cos - (pz - z.z) * sin
      const was = (px - z.x) * sin + (pz - z.z) * cos
      const inside = Math.abs(before) < half - 0.02 && was > 0 && was < z.len
      const side = inside ? Math.sign(off) || 1 : Math.sign(before) || 1
      const push = inside ? Math.min(most, half - Math.abs(off)) * side : side * half - off
      b.x += cos * push
      b.z -= sin * push
    }
    const lay = this.layAt()
    if (lay === null) return
    const cx = Math.sin(lay) * LYING.far
    const cz = Math.cos(lay) * LYING.far
    const d = Math.hypot(b.x - cx, b.z - cz)
    if (d >= LYING.r) return
    const need = LYING.r - d
    const push = Math.hypot(px - cx, pz - cz) < LYING.r - 0.02 ? Math.min(most, need) : need
    // 剛好壓在正中間：往場外推
    const ux = d > 0.01 ? (b.x - cx) / d : Math.sin(lay)
    const uz = d > 0.01 ? (b.z - cz) / d : Math.cos(lay)
    b.x += ux * push
    b.z += uz * push
  }

  /** 參商的招式：現在該做什麼 */
  private dangerTwins(b: HeroBody, clock: number, view: RaidView): Alert {
    let alert: Alert = null
    const tw = view.boss.twins
    const duel = view.boss.atk?.kind === 'clash' ? view.boss.atk : null
    // 被日尋干戈鎖定：先站到兩尊中間（從自己看過去，兩邊夾成一百度以上），最後一刻再衝出去
    if (duel && duel.target === this.me && clock < duel.t0 + 3000 * duel.w && clock > duel.t0 + 500) {
      const [p, q] = [-0.85, 0.85].map((s) => Math.atan2(Math.sin(duel.yaw + s) * 17 - b.x, Math.cos(duel.yaw + s) * 17 - b.z))
      if (Math.abs(wrapAngle(p - q)) < (100 * Math.PI) / 180) alert = 'mid'
    }
    for (const z of view.zones) {
      if (clock < z.t0 || clock > z.t2 + 100) continue
      const dx = b.x - ('x' in z ? z.x : 0)
      const dz = b.z - ('z' in z ? z.z : 0)
      const d = Math.hypot(dx, dz)
      const left = z.t1 - clock
      if (z.k === 'blade') {
        // 劍掃到身邊之前跳
        const from = Math.hypot(b.x, b.z)
        if (from < z.r0 - 0.5 || from > z.r1 + 0.5 || b.y > 1) continue
        const way = Math.sign(z.yaw1 - z.yaw0)
        const k = (wrapAngle(Math.atan2(b.x, b.z) - (z.yaw0 + z.yaw1) / 2) * way) / Math.abs(z.yaw1 - z.yaw0) + 0.5
        const eta = z.t1 + (z.t2 - z.t1) * k - clock
        if (k >= -0.02 && k <= 1.02 && eta > -40 && eta < 420) return 'jump'
      } else if (z.k === 'circle') {
        if (left <= -100 || d > z.r + (z.p === 1 ? 2.5 : 0.2)) continue
        if (z.p === 1 && left < 420 && this.dashes >= 1) alert = 'palm'
        else if (z.p === 2 && duel?.target === this.me) alert = left < 520 ? 'out' : alert
        else if (left > 0 && d < z.r + 0.2) alert ??= 'move'
      } else if (z.k === 'strip') {
        const far = dx * Math.sin(z.yaw) + dz * Math.cos(z.yaw)
        const off = dx * Math.cos(z.yaw) - dz * Math.sin(z.yaw)
        if (left > 0 && far > -0.5 && far < z.len + 0.5 && Math.abs(off) < z.w / 2 + 0.3) alert ??= 'move'
      } else if (z.k === 'spot') {
        if (z.seat === this.me && clock > z.t1 - 500) alert ??= 'run'
        else if (d < z.r + 0.6) alert ??= 'move'
      } else if (z.k === 'pillar') {
        const walk = Math.max(0, clock - z.t1 - z.go) / 1000
        if (Math.hypot(dx - z.vx * walk, dz - z.vz * walk) < z.r + 0.6) alert ??= 'move'
      } else if (z.k === 'lamp') {
        if (left > 0 && d > z.r - 0.4) alert = 'lamp'
      } else if (z.k === 'ring') {
        const wave = this.waveIn(b, clock, z)
        if (wave) return 'jump'
      }
    }
    // 那隻眼睛不在畫面裡才講：看得到的時候這行大字會擋在它前面
    if (alert === null && tw?.dawn && clock > tw.dawn[0] && !this.inView(this.project(this.boss.partPos(PART.core, this.v3)))) return 'eye'
    return alert
  }

  /** 往外擴的震波快到腳邊了沒 */
  private waveIn(b: HeroBody, clock: number, z: Extract<Zone, { k: 'ring' }>): boolean {
    if (clock < z.t1 - 200) return false
    const r = (z.v * Math.max(0, clock - z.t1)) / 1000
    if (r > z.max) return false
    const eta = (Math.hypot(b.x - z.x, b.z - z.z) - r) / z.v + Math.max(0, z.t1 - clock) / 1000
    return eta > -0.08 && eta < 0.5
  }

  /** 腳下現在危不危險：震波快到了要跳、站在紅圈裡要走、「蝕」要躲進結界 */
  private danger(b: HeroBody, clock: number, view: RaidView): Alert {
    let alert: Alert = null
    for (const z of view.zones) {
      if (clock < z.t0 || clock > z.t2 + 100) continue
      if (z.k === 'ring') {
        if (this.waveIn(b, clock, z)) return 'jump'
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
      // 飄到血條下面就停住（一個一個停在不同的高度）；打中的地方在畫面上緣外面的不顯示
      const y = Math.max(this.screen.y - n.dy - 46 * k * (2 - k), HUD_TOP + 14 + n.dy * 0.8)
      const seen = clamp(1 + this.screen.y / 60, 0, 1)
      n.el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -50%) scale(${(pop * n.scale).toFixed(3)})`
      n.el.style.opacity = (seen * (k > 0.7 ? (1 - k) / 0.3 : 1)).toFixed(2)
    }
  }

  /** 剛投影完的那一點（`project`）看不看得到：貼著邊緣的、藏在上面那排儀表後面的不算 */
  private inView(front: boolean): boolean {
    const { x, y } = this.screen
    return front && x >= MARK_PAD && x <= this.width - MARK_PAD && y >= HUD_TOP && y <= this.height - MARK_PAD
  }

  private mark(i: number, kind: MarkKind, seat: number, pos: Vector3, k: number, edge: boolean): number {
    const marks = this.frameData.marks
    if (i >= marks.length) return i
    const front = this.project(pos)
    let { x, y } = this.screen
    const w = this.width
    const h = this.height
    const pad = MARK_PAD
    const inside = this.inView(front)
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
    const d = f.dummy
    d.on = false
    if (this.mode !== 'battle' || !view) return
    const me = this.me !== null ? this.seats[this.me] : null
    if (me && view.dummy) {
      const t = this.tally
      d.on = true
      d.total = t.total
      d.top = t.top
      d.secs = t.first < 0 ? 0 : Math.max(1, (t.last - t.first) / 1000)
      d.dps = t.first < 0 ? 0 : t.total / d.secs
      d.live = t.first >= 0 && clock - t.last <= TALLY_GAP
    }
    if (me) {
      const spells = CLASSES[me.cls].spells
      f.cls = me.cls
      f.down = me.down
      f.riseIn = me.down && me.riseAt !== null ? Math.max(0, (me.riseAt - clock) / 1000) : -1
      // 開打前的倒數（時間是負的）不算冷卻：四招開場就是好的
      const now = Math.max(0, clock)
      for (let i = 0; i < 4; i++) {
        f.cd[i] = Math.max(0, (this.readyAt[i] - now) / 1000)
        f.cdMax[i] = spells[i].cd
      }
      f.dashes = this.dashes
      // 冷卻最長的那一招剛好的那一刻：響一聲、提醒一下。首領正打不到（換階段）就等打得到再說，不要叫人白放
      if (f.cd[3] > 0) this.ultReady = false
      else if (!this.ultReady && !this.bossInput.immune) {
        this.ultReady = true
        if (!me.down && this.phase === 'battle') {
          this.audio.ready()
          this.emit({ type: 'toast', text: `${spells[3].name}好了！${this.touch ? '' : '按 R 施放'}` })
        }
      }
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
    const tw = this.foe === 'twins' ? input.twins : null
    fb.stars = tw ? tw.stars : null
    fb.starsOpen = tw !== null && tw.star > 1
    fb.open = this.phase === 'ended' ? '' : tw ? (tw.dawn ? '打碎那隻眼睛！' : tw.chest >= 2 && tw.star >= 2 ? '弱點全開！' : tw.chest >= 2 ? '胸口打開了！' : '') : input.exposed ? '核心露出來了！' : ''
    // 同輝、今夕何夕：血條下面倒數
    const lamp = fb.atk === 'night' ? view.zones.find((z) => z.k === 'lamp') : undefined
    const end = fb.atk === 'dawn' ? tw?.dawn?.[1] : lamp?.t1
    fb.left = end !== undefined && clock < end ? (end - clock) / 1000 : -1
    if (fb.left >= 0 && tw?.dawn) fb.atkK = clamp((clock - tw.dawn[0]) / Math.max(1, tw.dawn[1] - tw.dawn[0]), 0, 1)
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
      if (clock >= z.t1) continue
      const left = clamp((z.t1 - clock) / Math.max(1, z.t1 - z.t0), 0, 1)
      if (z.k === 'nova') for (const s of z.safe) i = this.mark(i, 'safe', 0, this.v1.set(s[0], 3, s[1]), left, true)
      else if (z.k === 'lamp') {
        // 已經站在燈下就不用再指：標記會疊到上面的提示
        const me = this.me === null ? null : this.seats[this.me].body
        if (!me || Math.hypot(me.x - z.x, me.z - z.z) > z.r) i = this.mark(i, 'lamp', 0, this.v1.set(z.x, 5.6, z.z), left, true)
      }
    }
    // 參商打得痛的地方；同輝的那隻眼睛在畫面外也要指
    if (this.me !== null) this.weakSpots((p) => (i = tw?.dawn ? this.mark(i, 'eye', 0, this.v1.copy(p), 1, true) : this.mark(i, 'weak', 0, this.v1.copy(p), 1, false)))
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
    for (const r of this.retired) r.dispose()
    this.retired.length = 0
    // 檔案還沒到就離開頁面：後半段（`begin`）的東西都還沒做
    if (this.vfx) {
      this.spells.dispose()
      this.perils.dispose()
      this.trials?.dispose()
      this.fields.dispose()
      this.adds.dispose()
      this.vfx.dispose()
    }
    this.drums?.dispose()
    this.boss.dispose()
    if (this.pair !== this.boss) this.pair?.dispose()
    this.titan.dispose()
    this.fx.dispose()
    this.world.dispose()
    this.tele.dispose()
    this.spill.dispose()
    this.post.dispose()
    this.audio.dispose()
    this.renderer.dispose()
    this.renderer.forceContextLoss()
    this.renderer.domElement.remove()
    this.layer.remove()
  }
}
