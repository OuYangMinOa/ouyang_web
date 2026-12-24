// 星穹討伐的聲音：這裡寫的是每一招、每一件事要疊哪些聲音。
// 有質感的部分（爆炸、雷、火、碎石、吼聲）是錄音（`sfx.ts`），低到胸口的低音、法術的魔法感、一路往上衝的嗡鳴和配樂
// 用 Web Audio 即時合成；音檔還沒抓完的時候先只有合成的那幾層。遠近、左右和大小聲的平衡在 `mixer.ts`。
// 瀏覽器要等使用者點過畫面才肯出聲，所以第一次按按鈕時才建立 AudioContext。
import { Mixer, type At, type Spot } from './mixer'
import { Bank, type Kind } from './sfx'
import type { AttackKind, ClassId, Foe } from './spec'

/**
 * 每個階段的配樂：速度（每分鐘幾拍）、和弦（半音，相對 A）、琶音的型、鼓有多重。
 * `tune` 是主旋律：一格半拍、`.` 是休息，`high`（撥弦，商的）和 `low`（鐘，參的）兩個聲部
 */
type Score = { bpm: number; chords: number[][]; arp: number[]; drive: number; high?: (number | null)[]; low?: (number | null)[] }
const tune = (text: string) => text.trim().split(/\s+/).map((x) => (x === '.' ? null : Number(x)))
const COLOSSUS: Score[] = [
  { bpm: 88, chords: [[0, 3, 7], [-4, 0, 3], [-9, -5, 0], [-2, 2, 5]], arp: [0, 1, 2, 1], drive: 0 },
  { bpm: 112, chords: [[0, 3, 7], [-2, 2, 5], [-4, 0, 3], [-5, -1, 2]], arp: [0, 2, 1, 2, 0, 2, 1, 2], drive: 0.6 },
  { bpm: 138, chords: [[0, 3, 7], [1, 5, 8], [-4, 0, 3], [-5, -1, 2]], arp: [0, 1, 2, 1, 2, 1, 0, 2], drive: 1 },
]
/** 參商：五聲音階。商在天是撥弦、參在天是低沉的鐘，第三段兩邊一問一答，同輝的時候疊在一起 */
const DUSK = [[0, 7, 12], [-4, 3, 8], [-2, 5, 10], [-5, 2, 7]]
const TWINS: Score[] = [
  { bpm: 92, chords: DUSK, arp: [0, 1, 2, 1], drive: 0.35, high: tune('12 . . 10 12 . 15 . 12 . 10 . 7 . . .  7 . 10 . 12 . . . 15 . 17 . 15 . 12 .  17 . . 15 17 . 19 . 17 . 15 . 12 . . .  10 . 12 . 7 . . . . . 5 . 7 . . .') },
  { bpm: 108, chords: [[0, 7, 12], [-2, 5, 10], [-4, 3, 8], [-5, 2, 7]], arp: [0, 0, 1, 0, 2, 0, 1, 0], drive: 0.7, low: tune('0 . . . 3 . 5 . 7 . . . 5 . 3 .  0 . . . -2 . 0 . 3 . . . . . . .  7 . . . 10 . 7 . 5 . . . 3 . 5 .  3 . 0 . -2 . -5 . 0 . . . . . . .') },
  {
    bpm: 134, chords: DUSK, arp: [0, 1, 2, 1, 2, 1, 0, 1], drive: 1,
    high: tune('12 . 15 . 17 . 15 . . . . . . . . .  15 . 12 . 10 . 12 . . . . . . . . .  17 . 19 . 22 . 19 . . . . . . . . .  17 . 15 . 12 . 10 . . . . . . . . .'),
    low: tune('. . . . . . . . 0 . 3 . 5 . 3 .  . . . . . . . . 3 . 0 . -2 . 0 .  . . . . . . . . 5 . 7 . 10 . 7 .  . . . . . . . . 5 . 3 . 0 . -2 .'),
  },
  {
    bpm: 152, chords: [[0, 7, 12], [3, 10, 15], [-2, 5, 10], [5, 12, 17]], arp: [0, 2, 1, 2, 0, 2, 1, 2], drive: 1,
    high: tune('12 . 12 15 17 . 15 17 19 . 17 15 17 . . .  15 . 15 17 19 . 17 19 22 . 19 17 19 . . .  17 . 17 19 22 . 19 22 24 . 22 19 22 . . .  24 . 22 . 19 . 22 . 24 . . . . . . .'),
    low: tune('0 . . . 7 . . . 5 . . . 7 . . .  3 . . . 10 . . . 7 . . . 10 . . .  -2 . . . 5 . . . 7 . . . 5 . . .  5 . . . 12 . . . 10 . . . 7 . . .'),
  },
]

/** 隊友的法術當作再遠幾公尺：四個人一起打的時候，聽得出哪些是自己的 */
export const MATE = 40

/** 爆炸是什麼炸開的 */
export type Blast = 'fire' | 'ice' | 'storm' | 'light' | 'rock' | 'meteor' | 'shard'

/** 每種爆炸疊在上面的那幾層：音檔、大小聲、倍速、晚幾秒 */
const FLAVOR: Record<Blast, [Kind, number, number, number][]> = {
  fire: [['flame', 0.7, 0.85, 0.02]],
  ice: [['shatter', 0.85, 0.95, 0]],
  storm: [['arc', 0.6, 0.9, 0], ['arc', 0.35, 0.75, 0.13]],
  light: [['shine', 0.45, 0.85, 0.02]],
  rock: [['rubble', 0.55, 0.95, 0.05]],
  meteor: [['flame', 0.6, 0.85, 0.02], ['rubble', 0.5, 0.95, 0.06]],
  shard: [['shatter', 0.55, 1.3, 0], ['shine', 0.35, 1.1, 0.03]],
}

export class RaidAudio {
  private readonly bank = new Bank()
  private mixer: Mixer | null = null
  private hum: { gain: GainNode; osc: OscillatorNode } | null = null
  private humming = false
  private enabled: boolean
  /** 同一種聲音太密時跳過 */
  private readonly last = new Map<string, number>()
  // 配樂
  private phase = 0
  private scores = COLOSSUS
  private playing = false
  private nextStep = 0
  private step = 0

  constructor(enabled: boolean) {
    this.enabled = enabled
    if (enabled) void this.bank.load()
  }

  /** 使用者點了畫面：可以出聲了。關著聲音就不建，不用在背景空轉 */
  unlock() {
    if (!this.enabled) return
    if (this.mixer) {
      // 除了瀏覽器自己暫停的，手機來電、切到別的 App 回來也要接著播
      if (this.mixer.ctx.state !== 'running') void this.mixer.ctx.resume().catch(() => {})
      return
    }
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!Ctx) return
    const ctx = new Ctx()
    this.mixer = new Mixer(ctx, this.bank, this.enabled)
    // 光束的嗡嗡聲：一直開著，有光束時才聽得到
    const osc = ctx.createOscillator()
    osc.type = 'sawtooth'
    osc.frequency.value = 70
    const lp = ctx.createBiquadFilter()
    lp.type = 'lowpass'
    lp.frequency.value = 700
    const gain = ctx.createGain()
    gain.gain.value = 0
    osc.connect(lp).connect(gain).connect(this.mixer.here.entry)
    osc.start()
    this.hum = { gain, osc }
  }

  setEnabled(on: boolean) {
    this.enabled = on
    // 關著聲音進來的人，打開的時候才開始抓音檔
    if (on) {
      void this.bank.load()
      this.unlock()
    }
    if (this.mixer) this.mixer.on = on
  }

  dispose() {
    this.bank.close()
    void this.mixer?.ctx.close().catch(() => {})
    this.mixer = null
  }

  private gate(key: string, gap: number): boolean {
    const now = performance.now()
    if (now - (this.last.get(key) ?? 0) < gap) return false
    this.last.set(key, now)
    return true
  }

  /** 現在可以出聲的混音台。音訊暫停的時候也是 null：不然那段時間的聲音全部積著，恢復的那一刻一起炸出來 */
  private get live(): Mixer | null {
    return this.enabled && this.mixer?.ctx.state === 'running' ? this.mixer : null
  }

  /** 大場面；`far` 是再當作遠幾公尺 */
  private loud(at: At, far = 0): Spot | null {
    return this.live?.spot(at, 'big', far) ?? null
  }

  /** 普通攻擊打中：大場面來的時候會讓開 */
  private plain(at: At, far = 0): Spot | null {
    return this.live?.spot(at, 'mid', far) ?? null
  }

  /** 不加殘響的大場面：好幾種石頭聲疊在一起，再加殘響會糊成引擎聲 */
  private bare(): Spot | null {
    return this.live?.bare ?? null
  }

  /** 小聲音：大場面來的時候會讓開，太多的時候有些不出聲 */
  private soft(at: At = null, far = 0): Spot | null {
    return this.live?.spot(at, 'small', far) ?? null
  }

  /** 配樂和小聲音讓開；離得遠的讓得少 */
  private duck(s: Spot, k: number, hold: number) {
    this.mixer?.duck(k * Math.min(1, s.near * 1.6), hold)
  }

  // ───────────────────────── 自己和隊友 ─────────────────────────

  /** 放法術：`slot` 0 是按住連發的那一招、1 和 2 是技能、3 是冷卻最長的大招。`at` 是 null 就是自己放的 */
  cast(cls: ClassId, slot: number, at: At) {
    if (slot === 0 && !this.gate(`cast-${cls}-${at ? 'x' : 'me'}`, at ? 70 : 0)) return
    const s = this.soft(at, at ? MATE / 2 : 0)
    if (!s) return
    // 越大的招越低沉
    const k = [0.85, 1, 1, 1.3][slot]
    const rate = [1.15, 0.9, 0.9, 0.7][slot]
    s.play('swish', 0.35 * k, { rate })
    switch (cls) {
      case 'pyro':
        s.play('flame', 0.62 * k, { rate })
        s.tone('sawtooth', 190 * rate, 70, 0.3 / rate, 0.1)
        break
      case 'cryo':
        s.play('frost', 0.75 * k, { rate })
        s.tone('triangle', 1900 * rate, 900 * rate, 0.18 / rate, 0.1)
        break
      case 'storm':
        s.play('arc', 0.6 * k, { rate })
        s.tone('square', 1500 * rate, 110, 0.13 / rate, 0.06)
        break
      case 'lumen':
        s.play('shine', 0.65 * k, { rate })
        s.tone('sine', 880, 1320, 0.26, 0.12)
        s.tone('sine', 1320, 1980, 0.32, 0.05, 0.03)
        break
    }
    if (slot === 3) {
      // 大招：先往下沉的一聲低音，再一路往上衝
      s.tone('sine', 84, 30, 0.6, 0.45)
      s.tone('sine', 110, 440, 0.9, 0.16, 0, 0.5)
      s.rise('swell', 0.45, 0.9)
    } else {
      // 每一招出手都有一聲往下沉的低音
      s.tone('sine', slot > 0 ? 120 : 140, 44, slot > 0 ? 0.3 : 0.2, slot > 0 ? 0.3 : 0.2)
    }
  }

  /** 自己的法術打中了：`crit` 是爆擊、打到弱點 */
  hit(crit: boolean) {
    if (!this.gate('hit', 40)) return
    const s = this.soft()
    if (!s) return
    s.play(crit ? 'crit' : 'hit', crit ? 0.8 : 0.6)
    s.tone('triangle', crit ? 1500 : 1100, crit ? 2400 : 700, 0.07, crit ? 0.14 : 0.06)
    if (crit) s.tone('sine', 2400, 3200, 0.12, 0.07, 0.04)
  }

  /** 元素反應：一聲清脆的碎裂 */
  react(at: At, far = 0) {
    if (!this.gate('react', 150)) return
    const s = this.plain(at, far)
    if (!s) return
    s.play('shatter', 0.7, { rate: 1.1 })
    s.play('blast', 0.6, { rate: 1.3 })
    s.tone('sine', 660, 1320, 0.25, 0.14)
    s.tone('sine', 990, 1980, 0.3, 0.09, 0.06)
    s.tone('sine', 130, 40, 0.3, 0.4)
  }

  /** 腳踩到地；`at` 是 null 就是自己的 */
  footstep(at: At) {
    this.soft(at)?.play('step', at ? 0.5 : 0.4)
  }

  /** 跳完落地：`k` 0～1 有多重 */
  land(at: At, k: number) {
    this.soft(at)?.play('land', 0.3 + 0.5 * k)
  }

  jump() {
    this.soft()?.play('swish', 0.28, { rate: 1.35 })
  }

  dash() {
    const s = this.soft()
    if (!s) return
    s.play('swish', 0.65)
    s.tone('sine', 150, 50, 0.22, 0.2)
  }

  hurt() {
    if (!this.gate('hurt', 120)) return
    const s = this.loud(null)
    if (!s) return
    s.play('hurt', 0.5)
    s.tone('sine', 120, 46, 0.2, 0.22)
  }

  down() {
    const s = this.loud(null)
    if (!s) return
    s.play('land', 0.7, { rate: 0.65 })
    s.tone('sine', 440, 110, 0.7, 0.18)
    s.tone('sine', 330, 82, 0.9, 0.12, 0.08)
  }

  rise() {
    const s = this.loud(null)
    if (!s) return
    s.play('shine', 0.45)
    for (let i = 0; i < 4; i++) s.tone('sine', 440 * 2 ** ((i * 4) / 12), 440 * 2 ** ((i * 4 + 0.3) / 12), 0.4, 0.1, i * 0.08)
  }

  heal() {
    if (!this.gate('heal', 260)) return
    const s = this.soft()
    if (!s) return
    s.play('shine', 0.22, { rate: 1.2 })
    s.tone('sine', 660, 990, 0.25, 0.08)
    s.tone('sine', 990, 1320, 0.25, 0.05, 0.07)
  }

  pickup() {
    const s = this.soft()
    if (!s) return
    s.play('shine', 0.55, { rate: 1.25 })
    s.tone('sine', 880, 1760, 0.18, 0.14)
    s.tone('sine', 1320, 2640, 0.22, 0.08, 0.07)
  }

  /** 蓄滿、大招存滿、冷卻好了 */
  ready() {
    this.soft()?.tone('sine', 1320, 1760, 0.14, 0.24)
  }

  // ───────────────────────── 爆炸和元素 ─────────────────────────

  /** 爆炸：`size` 越大越低沉（1 是普通的，2 以上是大招），`kind` 是什麼炸開的，`far` 是再當作遠幾公尺 */
  boom(at: At, size: number, kind: Blast, far = 0) {
    // 小的是普通攻擊：尾巴收短，連著打才不會糊成一片
    const heavy = size >= 1.6
    // 大小分開算：剛好有人的小火球先打中，大的也不能沒聲音
    if (!this.gate(heavy ? 'blast' : 'boom', 50)) return
    const s = heavy ? this.loud(at, far) : this.plain(at, far)
    if (!s) return
    const hold = heavy ? 0 : 0.32
    // 自己打中的再重一點
    const v = (0.15 + size * 0.5) * (heavy || far ? 1 : 1.35)
    // 脆的一聲「啪」、一團悶響、往下掉的低音，再加上這種元素自己的那幾層；大的後面還有一陣滾動
    s.play('crack', 0.3 * v, { rate: 1.05 - size * 0.12 })
    s.play('blast', v, { rate: 1.2 - size * 0.15, hold })
    s.tone('sine', 140 / size, 30, 0.4 + size * 0.12, 0.5 * v)
    for (const [layer, volume, rate, delay] of FLAVOR[kind]) s.play(layer, volume * v, { rate: rate * (1.15 - size * 0.12), delay, hold })
    if (size >= 1.8) {
      s.play('rumble', 0.6 * v, { rate: 1.1 - size * 0.06, delay: 0.04 })
      s.tone('sine', 60, 22, 0.7 + size * 0.15, 0.5 * v, 0.02)
      this.duck(s, 0.25 + size * 0.2, 0.35)
    }
  }

  /** 落雷；`brief` 是連著一直劈的，只留前半段，不然會糊成一團 */
  thunder(at: At, brief = false, far = 0) {
    if (!this.gate(brief ? 'zap' : 'thunder', 90)) return
    const s = brief ? this.plain(at, far) : this.loud(at, far)
    if (!s) return
    const v = brief ? (far ? 1 : 1.25) : 1.4
    s.play('thunder', v, brief ? { hold: 0.5 } : {})
    s.play('arc', 0.6 * v)
    s.play('arc', 0.35 * v, { rate: 0.8, delay: 0.09 })
    s.tone('sine', 90, 30, 0.5, 0.4 * v, 0.02)
    if (!brief) this.duck(s, 0.45, 0.35)
  }

  /** 焚天的法陣一層一層疊上去：第 `i` 層（越上面越高音），每一層一團火竄起來、一聲鐘一樣的響 */
  stack(i: number, at: At) {
    const s = this.loud(at)
    if (!s) return
    const f = 330 * 2 ** (i / 5)
    s.play('flame', 1.05, { rate: 0.8 + i * 0.1 })
    s.tone('triangle', f, f * 1.5, 0.34, 0.24)
    s.tone('sine', f * 2, f * 3, 0.4, 0.09, 0.02)
    s.tone('sine', 96 + i * 9, 54, 0.3, 0.45)
  }

  /** 蓄力：`seconds` 秒內一路往上衝，最後一刻最大聲（焚天的火球、巨劍、萬雷最後一道之前的那半秒） */
  charge(at: At, seconds: number) {
    if (!this.gate('charge', 300)) return
    const s = this.loud(at)
    if (!s) return
    s.rise('swell', 1.3, seconds)
    s.tone('sawtooth', 70, 420, seconds, 0.09, 0, seconds * 0.8)
    s.tone('sine', 180, 1400, seconds, 0.1, 0, seconds * 0.85)
  }

  /** 焚天的火柱砸下來：整片火往外掀（爆炸另外疊 `boom`） */
  inferno(at: At) {
    const s = this.loud(at)
    if (!s) return
    s.play('flame', 1.5, { rate: 0.5, wide: true })
    s.play('sweep', 1, { rate: 1.2 })
    s.tone('sine', 110, 24, 1.5, 0.6, 0.02)
    s.burst(700, 0.5, 'lowpass', 0.4, 2.1, 0.02, 140)
    this.duck(s, 0.8, 0.9)
  }

  /** 火在燒：燒著的時候每隔一下呼叫一次；`key` 分開不同的火，`k` 是火多大 */
  blaze(at: At, key: string, k = 1) {
    const m = this.live
    m?.sustain(`fire-${key}`, 'burn', at, 0.9 * k)
    if (k >= 1) m?.sustain(`draft-${key}`, 'jet', at, 0.55 * k, 0.75)
  }

  /** 焚天每半秒燒一下：身上又竄出一團火 */
  flare(at: At) {
    if (!this.gate('flare', 200)) return
    this.plain(at)?.play('flame', 0.55, { rate: 0.75 })
  }

  /** 炎龍捲的風：捲著的時候每隔一下呼叫一次 */
  twister(at: At, key: string) {
    const m = this.live
    m?.sustain(`twist-${key}`, 'jet', at, 0.9, 0.9)
    m?.sustain(`fire-${key}`, 'burn', at, 0.45)
  }

  /** 永冬的暴風雪：下著的時候每隔一下呼叫一次；冰晶在風裡叮叮咚咚 */
  blizzard(at: At, key: string) {
    const m = this.live
    m?.sustain(`snow-${key}`, 'wind', at, 1.3, 1.3)
    m?.sustain(`gale-${key}`, 'jet', at, 0.35, 0.65)
    this.soft(at)?.play('frost', 0.35 + Math.random() * 0.3, { delay: Math.random() * 0.3, rate: 0.8 + Math.random() * 0.4 })
  }

  /** 一陣風往外推（焚天燒完的那一下） */
  gust(at: At) {
    const s = this.loud(at)
    if (!s) return
    s.play('sweep', 1, { rate: 1.1 })
    s.play('flame', 0.7, { rate: 0.6 })
    s.tone('sine', 70, 48, 0.6, 0.22)
  }

  /** 永冬的冰劍插進去：出鞘一樣的一聲「鏘」，冰跟著裂開；`big` 是最後那把巨劍 */
  sword(at: At, big = false) {
    if (!big && !this.gate('sword', 45)) return
    const s = big ? this.loud(at) : this.plain(at)
    if (!s) return
    s.play('blade', big ? 1.1 : 0.75, { rate: big ? 0.6 : 1 })
    s.play('frost', big ? 0.8 : 0.5, { rate: big ? 0.7 : 1, delay: 0.02 })
    s.tone('sine', big ? 120 : 190, 42, big ? 0.7 : 0.16, big ? 0.7 : 0.35, 0.012)
    if (!big) return
    s.play('clang', 0.6, { rate: 0.8 })
    s.play('shatter', 1, { rate: 0.7, delay: 0.03 })
    s.tone('sine', 52, 20, 1.3, 0.55, 0.03)
    this.duck(s, 0.75, 0.7)
  }

  /** 萬雷最後那一道：劈開的一聲巨響，電還在竄，雷滾很久才散 */
  crash(at: At) {
    const s = this.loud(at)
    if (!s) return
    s.play('thunder', 1.7, { rate: 0.9, wide: true })
    s.play('crack', 0.8, { rate: 0.7 })
    for (let i = 0; i < 5; i++) s.play('arc', 0.5, { delay: 0.2 + i * 0.16 + Math.random() * 0.08 })
    s.tone('sine', 120, 22, 1.2, 0.7, 0.02)
    this.duck(s, 0.85, 1.2)
  }

  /** 聖裁的光槍從門裡射出去 */
  launch(at: At) {
    const s = this.loud(at)
    if (!s) return
    s.play('swish', 1, { rate: 0.6 })
    s.play('sweep', 0.8, { rate: 1.6 })
    s.play('shine', 0.6, { rate: 0.8 })
    s.tone('sine', 440, 1175, 0.4, 0.14)
  }

  /** 聖裁貫穿之後往外推的那一圈：一聲鐘，和一陣掃過去的風（`k` 越小越輕） */
  shockwave(at: At, k = 1) {
    const s = this.loud(at)
    if (!s) return
    s.play('bells', 0.9 * k)
    s.play('sweep', 0.7 * k, { rate: 1.3 })
    s.tone('sine', 523, 262, 1.6, 0.08 * k)
    s.tone('sine', 70, 28, 1, 0.45 * k, 0.02)
  }

  crystal(at: At) {
    const s = this.loud(at)
    if (!s) return
    s.play('shatter', 1.1, { rate: 1.2 })
    s.play('shine', 0.5, { rate: 1.1 })
    s.tone('triangle', 1800, 600, 0.22, 0.14)
  }

  // ───────────────────────── 巨像 ─────────────────────────

  /** 要出招了：喉嚨裡低低的一聲；用手打的，石頭和關節也開始磨 */
  warn(at: At, kind: AttackKind) {
    if (!this.gate('warn', 300)) return
    const s = this.loud(at)
    if (!s) return
    const doom = kind === 'nova'
    s.play('growl', doom ? 1.4 : 0.95, { rate: doom ? 0.7 : 1 })
    if (kind === 'slam' || kind === 'sweep' || kind === 'rings') s.play('grind', 0.75, { delay: 0.1 })
    s.tone('sine', 196, 147, 0.5, 0.12)
    s.tone('sawtooth', 130, 98, 0.5, 0.05)
  }

  /** 手掃過來、拍下來之前的風聲：最大聲的地方剛好在打到的那一刻（音檔裡是第 0.45 秒左右） */
  whoosh(at: At, seconds: number) {
    this.loud(at)?.play('sweep', 0.65, { rate: Math.min(1.5, 0.45 / Math.max(0.2, seconds)) })
  }

  /** 流星從天上掉下來 */
  fall(at: At, seconds: number) {
    if (!this.gate('fall', 120)) return
    const s = this.loud(at)
    if (!s) return
    s.tone('sine', 1500, 260, seconds, 0.08, 0, seconds * 0.6)
    s.rise('swell', 0.7, seconds)
  }

  /** 巨手砸地；`far` 是再當作遠幾公尺 */
  slam(at: At, far = 0) {
    const s = this.loud(at, far)
    if (!s) return
    s.play('slam', 1.6)
    s.play('crack', 0.25, { rate: 0.65 })
    s.play('rubble', 0.75, { rate: 0.8, delay: 0.12 })
    s.play('rumble', 0.55, { delay: 0.05 })
    s.tone('sine', 78, 26, 0.7, 0.85)
    s.tone('sine', 46, 20, 1.2, 0.6, 0.05)
    this.duck(s, 0.85, 0.45)
  }

  /** 橫掃：地面被刮開，碎石和火跟著飛起來（風聲是前面的 `whoosh`） */
  sweep(at: At) {
    const s = this.loud(at)
    if (!s) return
    s.play('slam', 1.15, { rate: 1.15 })
    s.play('flame', 1, { rate: 0.7 })
    s.play('rubble', 0.8, { delay: 0.06 })
    s.tone('sine', 120, 36, 0.4, 0.6)
    this.duck(s, 0.7, 0.4)
  }

  /** 震波從自己腳下掃過去 */
  tremor() {
    const s = this.loud(null)
    if (!s) return
    s.play('land', 0.6, { rate: 0.6 })
    s.play('rubble', 0.3, { rate: 1.1 })
    s.burst(300, 0.8, 'bandpass', 0.2, 0.45, 0, 1800, 0.08)
    s.tone('sine', 110, 34, 0.4, 0.35)
  }

  /** 光束的嗡嗡聲：`level` 0～1 */
  beam(level: number) {
    const m = this.mixer
    if (!m || !this.hum || (level <= 0 && !this.humming)) return
    this.humming = level > 0
    const t = m.ctx.currentTime
    const { gain, osc } = this.hum
    gain.gain.cancelScheduledValues(t)
    gain.gain.setTargetAtTime(this.enabled ? level * 0.12 : 0, t, 0.06)
    // 畫面停住（切到別的分頁）的話自己停掉
    gain.gain.setTargetAtTime(0, t + 0.5, 0.1)
    osc.frequency.setTargetAtTime(64 + level * 26, t, 0.1)
    if (this.enabled && level > 0.02) m.sustain('beam', 'jet', null, level * 0.45, 0.7, 0.4)
  }

  /** 「蝕」炸開、最後那一下 */
  nova() {
    const s = this.loud(null)
    if (!s) return
    this.mixer?.open()
    s.play('nova', 1.4, { wide: true })
    s.play('crack', 0.9, { rate: 0.7 })
    s.tone('sine', 60, 22, 1.8, 0.8)
    this.duck(s, 0.9, 1.8)
  }

  /** 癱瘓：關節整個歪掉，碎石一路往下掉 */
  stagger() {
    const s = this.bare()
    if (!s) return
    s.play('clang', 0.95)
    s.play('shatter', 0.6, { rate: 0.8 })
    s.play('slam', 0.7)
    s.play('rubble', 0.8, { delay: 0.12 })
    s.tone('sine', 70, 24, 1.2, 0.6)
    for (let i = 0; i < 5; i++) s.tone('sine', 1760 - i * 220, 880 - i * 110, 0.2, 0.07, i * 0.07)
    this.duck(s, 0.6, 0.7)
  }

  /** 巨像醒過來：地底的轟隆聲、石頭和金屬一節一節撐開，眼睛亮起來時一聲往上揚的嗡鳴 */
  wake() {
    const s = this.bare()
    if (!s) return
    s.play('rumble', 0.4)
    for (let i = 0; i < 3; i++) {
      const delay = 0.3 + i * 0.75
      s.play('rubble', 0.6 + i * 0.12, { rate: 0.9, delay })
      s.play('slam', 0.35 + i * 0.1, { rate: 0.75, delay })
    }
    s.tone('sine', 34, 58, 2.6, 0.35, 0, 1.1)
    s.tone('triangle', 196, 784, 1.1, 0.1, 0, 0.5)
    s.tone('sine', 294, 1176, 1.1, 0.06, 0.06, 0.5)
  }

  /** 巨像的吼聲 */
  roar(delay = 0) {
    const s = this.bare()
    if (!s) return
    s.play('roar', 1.45, { delay })
    s.tone('sine', 52, 30, 1.8, 0.5, delay, 0.08)
    this.duck(s, 0.75, delay + 1.6)
  }

  /** 參商的吼聲：不是野獸，是鐘和風；`low` 是參（低一點） */
  howl(delay = 0, low = false) {
    const s = this.bare()
    if (!s) return
    const k = low ? 0.72 : 1
    s.play('roar', 0.7, { rate: 1.5 * k, delay })
    s.play('gong', 0.8, { rate: 0.62 * k, delay })
    s.play('wind', 0.6, { rate: 1.3 * k, delay, hold: 1.6 })
    for (const n of [0, 7, 10]) s.tone('triangle', 196 * k * 2 ** (n / 12), 147 * k * 2 ** (n / 12), 1.7, 0.12, delay, 0.12)
    s.tone('sine', 62 * k, 34, 1.8, 0.45, delay, 0.08)
    this.duck(s, 0.7, delay + 1.5)
  }

  /** 開場：兩尊睜開眼睛，手快要碰到了 */
  stir() {
    const s = this.bare()
    if (!s) return
    s.play('shine', 0.5, { rate: 0.7 })
    for (const [n, d] of [[0, 0], [7, 0.14], [12, 0.28], [19, 0.42]] as const) s.tone('sine', 220 * 2 ** (n / 12), 220 * 2 ** (n / 12), 1.6, 0.09, d, 0.2)
    s.tone('sine', 40, 58, 1.2, 0.3, 0, 0.5)
  }

  /** 最後炸開之前：別的聲音全部安靜下來，只剩往上收成一點的這一聲 */
  implode() {
    const m = this.live
    if (!m) return
    m.hush(0.5)
    const s = m.alone
    s.rise('swell', 0.6, 0.5)
    s.tone('sine', 80, 1500, 0.5, 0.18, 0, 0.42)
    s.tone('sawtooth', 40, 420, 0.5, 0.07, 0, 0.44)
  }

  // ───────────────────────── 參商 ─────────────────────────

  /** 水晶從地裡竄出來：六道一起，只出一次聲 */
  vein(at: At) {
    if (!this.gate('vein', 200)) return
    const s = this.loud(at)
    if (!s) return
    s.play('slam', 1.2, { rate: 1.1 })
    s.play('shatter', 1.1, { rate: 0.9 })
    s.play('frost', 0.8, { rate: 0.8 })
    s.play('rubble', 0.6, { delay: 0.08 })
    s.tone('sine', 84, 28, 0.7, 0.7)
    this.duck(s, 0.7, 0.45)
  }

  /** 破掌：迎著掌心衝進去，敲鐘一樣的一聲 */
  parry(at: At) {
    const s = this.loud(at)
    if (!s) return
    s.play('gong', 0.9, { rate: 1.5 })
    s.play('clang', 0.9, { rate: 1.25 })
    s.play('shatter', 0.8, { delay: 0.03 })
    s.play('bells', 0.5, { rate: 1.2, delay: 0.05 })
    s.tone('sine', 90, 30, 0.6, 0.7)
    s.tone('triangle', 1175, 1760, 0.5, 0.14, 0.02)
    this.duck(s, 0.8, 0.5)
  }

  /** 日尋干戈打到了彼此 */
  clash(at: At) {
    const s = this.loud(at)
    if (!s) return
    this.mixer?.open()
    s.play('nova', 1, { wide: true })
    s.play('blast', 1.3, { rate: 0.75 })
    s.play('shatter', 1.2, { rate: 0.85 })
    s.play('flame', 1, { rate: 0.7 })
    s.play('gong', 0.7, { rate: 0.8, delay: 0.04 })
    s.tone('sine', 66, 22, 1.4, 0.9)
    this.duck(s, 0.95, 1.1)
  }

  /** 被兩尊鎖定：兩聲短的，後面一路往上 */
  lock() {
    const s = this.loud(null)
    if (!s) return
    for (const d of [0, 0.16]) s.tone('triangle', 659, 659, 0.12, 0.2, d)
    s.rise('swell', 0.5, 2.4)
  }

  /** 三顆星亮起來、飛上天 */
  shine(at: At) {
    const s = this.loud(at)
    if (!s) return
    s.play('shine', 0.8)
    s.play('bells', 0.45, { rate: 1.3, delay: 0.05 })
    for (let i = 0; i < 3; i++) s.tone('sine', 880 * 2 ** ((i * 5) / 12), 880 * 2 ** ((i * 5) / 12), 0.6, 0.08, i * 0.09)
  }

  /** 同輝的心跳：`k` 是時間過了幾成，越來越重 */
  pulse(k: number) {
    const s = this.loud(null)
    if (!s) return
    s.tone('sine', 72, 34, 0.26, 0.35 + 0.4 * k)
    s.tone('sine', 64, 30, 0.3, 0.25 + 0.3 * k, 0.16)
    if (k > 0.7) s.tone('triangle', 880, 880, 0.1, 0.1 + 0.12 * k)
  }

  /** 那隻眼睛碎了 */
  shatterEye() {
    const s = this.loud(null)
    if (!s) return
    this.mixer?.open()
    s.play('shatter', 1.5, { rate: 0.8 })
    s.play('nova', 0.9, { wide: true })
    s.play('bells', 0.9)
    s.tone('sine', 1568, 392, 1.6, 0.12)
    s.tone('sine', 70, 24, 1.6, 0.8)
    this.duck(s, 0.95, 1.6)
  }

  /** 額頭靠上額頭：很輕的一串，兩個聲部終於在同一個音上 */
  reunion() {
    const s = this.loud(null)
    if (!s) return
    s.rise('swell', 0.4, 1.6)
    const up = [0, 7, 12, 15, 19]
    const down = [24, 22, 19, 17, 19]
    up.forEach((n, i) => s.tone('sine', 220 * 2 ** (n / 12), 220 * 2 ** (n / 12), 2.4, 0.12, i * 0.26, 0.05))
    down.forEach((n, i) => s.tone('triangle', 220 * 2 ** (n / 12), 220 * 2 ** (n / 12), 1.8, 0.08, i * 0.26 + 0.06, 0.02))
    s.play('bells', 0.5, { delay: 1.1 })
  }

  // ───────────────────────── 一場的開始和結束 ─────────────────────────

  /** 進下一個階段：吼聲（`roar`）前面往胸口收的那一下 */
  phaseShift() {
    this.bare()?.play('slam', 0.6, { rate: 0.8 })
  }

  /** 倒數的嗶聲；`go` 是開打 */
  count(go: boolean) {
    const s = this.loud(null)
    if (!s) return
    s.tone('triangle', go ? 880 : 440, go ? 880 : 440, go ? 0.6 : 0.16, 0.24)
    if (go) s.play('gong', 0.42, { rate: 1.12 })
  }

  victory() {
    const s = this.loud(null)
    if (!s) return
    s.play('bells', 0.5)
    s.play('shine', 0.3, { delay: 0.5 })
    const notes = [0, 4, 7, 12, 16]
    notes.forEach((n, i) => s.tone('triangle', 440 * 2 ** (n / 12), 440 * 2 ** (n / 12), 0.7, 0.14, i * 0.13))
    s.tone('sine', 110, 110, 1.6, 0.2, 0.1)
  }

  defeat() {
    const s = this.loud(null)
    if (!s) return
    s.play('gong', 0.45, { rate: 0.6 })
    const notes = [7, 3, 0, -5]
    notes.forEach((n, i) => s.tone('sawtooth', 220 * 2 ** (n / 12), 220 * 2 ** ((n - 0.4) / 12), 0.8, 0.1, i * 0.22))
  }

  // ───────────────────────── 每一格、配樂 ─────────────────────────

  /** 每一格呼叫：聽的人在 `at`、照 `camera` 的方向分左右；`faint` 是自己倒下了 */
  tick(at: NonNullable<At>, camera: { matrixWorld: { elements: ArrayLike<number> } }, faint: boolean) {
    const m = this.live
    if (!m) return
    // 鏡頭的右手邊（世界矩陣的第一行）攤平在地上
    const e = camera.matrixWorld.elements
    const k = 1 / (Math.hypot(e[0], e[2]) || 1)
    m.ear.x = at.x
    m.ear.y = at.y
    m.ear.z = at.z
    m.ear.rx = e[0] * k
    m.ear.rz = e[2] * k
    m.update(faint)
    // 祭壇飄在雲上，一直有風；階段越後面越大
    m.sustain('wind', 'wind', null, 0.1 + 0.05 * this.phase, 1, 2)
    this.compose(m)
  }

  /** 開始、停止配樂；`phase` 是第幾階段（1～3，參商的 4 是同輝） */
  setMusic(on: boolean, phase = 1, foe: Foe = 'colossus') {
    this.scores = foe === 'twins' ? TWINS : COLOSSUS
    this.phase = Math.min(this.scores.length, Math.max(1, phase)) - 1
    if (on && !this.playing && this.mixer) {
      this.nextStep = this.mixer.ctx.currentTime + 0.1
      this.step = 0
    }
    this.playing = on
  }

  /** 把接下來一小段時間的音符排進去 */
  private compose({ ctx, band }: Mixer) {
    if (!this.playing) return
    const score = this.scores[this.phase]
    const stepTime = 60 / score.bpm / 2
    if (this.nextStep < ctx.currentTime - 0.5) this.nextStep = ctx.currentTime + 0.05
    while (this.nextStep < ctx.currentTime + 0.25) {
      const delay = Math.max(0, this.nextStep - ctx.currentTime)
      const bar = Math.floor(this.step / 16) % score.chords.length
      const chord = score.chords[bar]
      const beat = this.step % 16
      const hz = (semi: number, octave = 0) => 220 * 2 ** (semi / 12 + octave)
      // 和弦墊底：每小節一次，慢慢進來
      if (beat === 0) for (const n of chord) band.tone('sine', hz(n), hz(n), stepTime * 16, 0.07, delay, stepTime * 3)
      // 低音
      if (beat % 8 === 0 || (score.drive > 0 && beat % 2 === 0)) {
        const strong = beat % 8 === 0
        band.tone('triangle', hz(chord[0], -2), hz(chord[0], -2), stepTime * (strong ? 3.5 : 0.9), strong ? 0.2 : 0.11 * score.drive, delay, 0.01)
      }
      // 琶音
      const note = chord[score.arp[this.step % score.arp.length]]
      if (score.drive > 0 || beat % 2 === 0) band.tone('triangle', hz(note, 1), hz(note, 1), stepTime * 1.6, 0.05, delay, 0.01)
      // 鼓：後兩個階段才有
      if (score.drive > 0 && beat % 4 === 0) band.tone('sine', 120, 38, 0.16, 0.3 * score.drive, delay, 0.002)
      if (score.drive >= 1 && beat % 4 === 2) band.burst(6000, 1, 'highpass', 0.08, 0.05, delay)
      // 主旋律：撥弦（一開始音高一點點、馬上落下來）、鐘（上面疊一個不成整數倍的泛音）
      const high = score.high?.[this.step % score.high.length]
      if (high != null) {
        band.tone('triangle', hz(high) * 1.012, hz(high), 0.55, 0.085, delay, 0.004)
        band.tone('sine', hz(high, 1), hz(high, 1), 0.3, 0.03, delay, 0.004)
      }
      const low = score.low?.[this.step % score.low.length]
      if (low != null) {
        band.tone('sine', hz(low), hz(low), 1.5, 0.1, delay, 0.006)
        band.tone('sine', hz(low) * 2.76, hz(low) * 2.74, 0.6, 0.028, delay, 0.004)
        band.tone('triangle', hz(low, -1), hz(low, -1), 0.7, 0.07, delay, 0.01)
      }
      this.step++
      this.nextStep += stepTime
    }
  }
}
