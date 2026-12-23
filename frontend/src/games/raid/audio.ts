// 星穹討伐的聲音全部用 Web Audio 即時合成：四種元素的法術、boss 的招式、打中、被打、倒下和站起來，
// 還有跟著階段越來越緊湊的配樂（低音、和弦、琶音，照拍子排進去）。遠處的聲音照距離變小。
// 瀏覽器要等使用者點過畫面才肯出聲，所以第一次按按鈕時才建立 AudioContext。
import type { ClassId } from './spec'

/** 每個階段的配樂：速度（每分鐘幾拍）、和弦（半音，相對 A）、琶音的型 */
const SCORES = [
  { bpm: 88, chords: [[0, 3, 7], [-4, 0, 3], [-9, -5, 0], [-2, 2, 5]], arp: [0, 1, 2, 1], drive: 0 },
  { bpm: 112, chords: [[0, 3, 7], [-2, 2, 5], [-4, 0, 3], [-5, -1, 2]], arp: [0, 2, 1, 2, 0, 2, 1, 2], drive: 0.6 },
  { bpm: 138, chords: [[0, 3, 7], [1, 5, 8], [-4, 0, 3], [-5, -1, 2]], arp: [0, 1, 2, 1, 2, 1, 0, 2], drive: 1 },
]

export class RaidAudio {
  private ctx: AudioContext | null = null
  private master: GainNode | null = null
  private music: GainNode | null = null
  private noise: AudioBuffer | null = null
  private hum: { gain: GainNode; osc: OscillatorNode } | null = null
  private enabled: boolean
  /** 同一種聲音太密時跳過 */
  private readonly last = new Map<string, number>()
  // 配樂
  private phase = 0
  private playing = false
  private nextStep = 0
  private step = 0

  constructor(enabled: boolean) {
    this.enabled = enabled
  }

  unlock() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume().catch(() => {})
      return
    }
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!Ctx) return
    const ctx = new Ctx()
    this.ctx = ctx
    this.master = ctx.createGain()
    this.master.gain.value = this.enabled ? 0.55 : 0
    const comp = ctx.createDynamicsCompressor()
    comp.threshold.value = -14
    comp.ratio.value = 6
    this.master.connect(comp).connect(ctx.destination)
    // 整個場地的殘響：爆炸、落雷的後面拖一段越來越悶的尾巴，聲音才有「大」的感覺
    const verb = ctx.createConvolver()
    const tail = ctx.createBuffer(2, Math.floor(ctx.sampleRate * 2.4), ctx.sampleRate)
    for (let c = 0; c < 2; c++) {
      const d = tail.getChannelData(c)
      let low = 0
      for (let i = 0; i < d.length; i++) {
        const t = i / d.length
        low += (Math.random() * 2 - 1 - low) * (0.6 - 0.45 * t)
        d[i] = low * (1 - t) ** 2.6
      }
    }
    verb.buffer = tail
    const wet = ctx.createGain()
    wet.gain.value = 0.28
    this.master.connect(verb).connect(wet).connect(comp)
    this.music = ctx.createGain()
    this.music.gain.value = 0.5
    this.music.connect(this.master)
    const length = ctx.sampleRate
    this.noise = ctx.createBuffer(1, length, ctx.sampleRate)
    const data = this.noise.getChannelData(0)
    for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1
    // 光束的嗡嗡聲：一直開著，有光束時才聽得到
    const osc = ctx.createOscillator()
    osc.type = 'sawtooth'
    osc.frequency.value = 70
    const lp = ctx.createBiquadFilter()
    lp.type = 'lowpass'
    lp.frequency.value = 700
    const gain = ctx.createGain()
    gain.gain.value = 0
    osc.connect(lp).connect(gain).connect(this.master)
    osc.start()
    this.hum = { gain, osc }
  }

  setEnabled(on: boolean) {
    this.enabled = on
    if (this.master && this.ctx) this.master.gain.setTargetAtTime(on ? 0.55 : 0, this.ctx.currentTime, 0.05)
  }

  dispose() {
    void this.ctx?.close().catch(() => {})
    this.ctx = null
  }

  /** 距離 `d` 公尺的音量 */
  private vol(d: number) {
    return 1 / (1 + d / 28)
  }

  private gate(key: string, gap: number): boolean {
    const now = performance.now()
    if (now - (this.last.get(key) ?? 0) < gap) return false
    this.last.set(key, now)
    return true
  }

  private burst(dur: number, freq: number, q: number, type: BiquadFilterType, volume: number, decay: number, delay = 0, sweepTo = 0) {
    const ctx = this.ctx
    if (!ctx || !this.master || !this.noise || !this.enabled || volume <= 0.001) return
    const t = ctx.currentTime + delay
    const src = ctx.createBufferSource()
    src.buffer = this.noise
    // 雜訊只有一秒：比它長的聲音要接著播，不然尾巴會被切掉
    src.loop = true
    src.playbackRate.value = 0.8 + Math.random() * 0.4
    const filter = ctx.createBiquadFilter()
    filter.type = type
    filter.frequency.setValueAtTime(freq, t)
    if (sweepTo > 0) filter.frequency.exponentialRampToValueAtTime(sweepTo, t + decay)
    filter.Q.value = q
    const gain = ctx.createGain()
    gain.gain.setValueAtTime(volume, t)
    gain.gain.exponentialRampToValueAtTime(0.0008, t + decay)
    src.connect(filter).connect(gain).connect(this.master)
    src.start(t, Math.random() * 0.5, dur)
  }

  private tone(type: OscillatorType, from: number, to: number, dur: number, volume: number, delay = 0, out: AudioNode | null = this.master, attack = 0.004) {
    const ctx = this.ctx
    if (!ctx || !out || !this.enabled || volume <= 0.001) return
    const t = ctx.currentTime + delay
    const osc = ctx.createOscillator()
    osc.type = type
    osc.frequency.setValueAtTime(from, t)
    osc.frequency.exponentialRampToValueAtTime(Math.max(1, to), t + dur)
    const gain = ctx.createGain()
    gain.gain.setValueAtTime(0.0008, t)
    gain.gain.exponentialRampToValueAtTime(volume, t + attack)
    gain.gain.exponentialRampToValueAtTime(0.0008, t + dur)
    osc.connect(gain).connect(out)
    osc.start(t)
    osc.stop(t + dur + 0.03)
  }

  /** 放法術：`slot` 0 是按住連發的那一招、1 和 2 是技能、3 是冷卻最長的大招 */
  cast(cls: ClassId, slot: number, d: number) {
    const v = this.vol(d)
    if (slot === 0 && !this.gate(`cast-${cls}-${d < 1 ? 'me' : 'x'}`, d < 1 ? 0 : 70)) return
    const k = slot === 0 ? 1.5 : slot === 3 ? 2.2 : 1.7
    switch (cls) {
      case 'pyro':
        this.burst(0.3 * k, 900, 0.7, 'bandpass', 0.5 * v, 0.22 * k, 0, 200)
        this.tone('sawtooth', 220 / k, 70, 0.2 * k, 0.16 * v)
        break
      case 'cryo':
        this.tone('triangle', 1900, 900 / k, 0.12 * k, 0.16 * v)
        this.burst(0.12 * k, 5200, 3, 'highpass', 0.2 * v, 0.1 * k)
        break
      case 'storm':
        this.burst(0.12 * k, 2600, 1.2, 'bandpass', 0.42 * v, 0.1 * k)
        this.tone('square', 1500, 110, 0.09 * k, 0.1 * v)
        break
      case 'lumen':
        this.tone('sine', 880, 1320, 0.16 * k, 0.16 * v)
        this.tone('sine', 1320, 1980, 0.2 * k, 0.07 * v, 0.03)
        break
    }
    if (slot === 3) {
      // 大招：先往下沉的一聲低音，再一路往上衝
      this.tone('sine', 84, 30, 0.6, 0.45 * v)
      this.tone('sine', 110, 440, 0.9, 0.22 * v)
      this.burst(1.1, 400, 0.6, 'lowpass', 0.4 * v, 1, 0, 3000)
    } else {
      // 每一招出手都有一聲往下沉的低音
      this.tone('sine', slot > 0 ? 120 : 140, 44, slot > 0 ? 0.3 : 0.2, (slot > 0 ? 0.3 : 0.2) * v)
    }
  }

  /** 龍捲的風聲：一陣一陣由低往高捲上去 */
  gust(d: number) {
    if (!this.gate('gust', 300)) return
    const v = this.vol(d)
    this.burst(0.8, 260, 0.8, 'bandpass', 0.5 * v, 0.7, 0, 1100)
    this.burst(0.6, 120, 0.5, 'lowpass', 0.4 * v, 0.55)
    this.tone('sine', 70, 48, 0.6, 0.22 * v)
  }

  /** 自己的法術打中了：`crit` 是爆擊、打到弱點 */
  hit(crit: boolean) {
    if (!this.gate('hit', 40)) return
    this.tone('triangle', crit ? 1500 : 1100, crit ? 2400 : 700, 0.07, crit ? 0.2 : 0.11)
    // 打在東西上的「咚」：少了這一下聽起來像打在空氣上
    this.tone('sine', crit ? 210 : 170, 60, crit ? 0.12 : 0.08, crit ? 0.3 : 0.18)
    this.burst(0.04, 2000, 0.8, 'bandpass', crit ? 0.22 : 0.12, 0.035)
    if (crit) this.tone('sine', 2400, 3200, 0.12, 0.1, 0.04)
  }

  /** 元素反應：一聲清脆的碎裂 */
  react() {
    if (!this.gate('react', 150)) return
    this.burst(0.3, 3200, 2, 'bandpass', 0.35, 0.26)
    this.tone('sine', 660, 1320, 0.25, 0.16)
    this.tone('sine', 990, 1980, 0.3, 0.1, 0.06)
    this.tone('sine', 130, 40, 0.3, 0.4)
    this.burst(0.25, 500, 0.6, 'lowpass', 0.4, 0.22)
  }

  /** 爆炸：`size` 越大越低沉 */
  boom(d: number, size = 1) {
    if (!this.gate('boom', 50)) return
    const v = this.vol(d) * Math.min(1.4, 0.6 + size * 0.3)
    // 先是脆的一聲「啪」，再是往下掉的低音和一團悶響；大的爆炸後面還有一陣碎石落地的沙沙聲
    this.burst(0.05, 2600, 0.7, 'highpass', 0.45 * v, 0.04)
    this.burst(0.5 + size * 0.2, 420 / size, 0.6, 'lowpass', 0.8 * v, 0.4 + size * 0.2)
    this.tone('sine', 150 / size, 30, 0.4 + size * 0.12, 0.55 * v)
    if (size >= 1.2) {
      this.tone('sine', 62, 24, 0.7 + size * 0.15, 0.45 * v, 0.02)
      this.burst(0.7, 1400, 0.8, 'bandpass', 0.16 * v, 0.6, 0.09, 500)
    }
  }

  /** 巨手砸地 */
  slam(d: number) {
    const v = this.vol(d)
    this.burst(0.06, 1800, 0.7, 'highpass', 0.5 * v, 0.05)
    this.burst(0.9, 260, 0.5, 'lowpass', 1.1 * v, 0.8)
    this.tone('sine', 78, 26, 0.7, 0.8 * v)
    this.tone('sine', 46, 20, 1.2, 0.55 * v, 0.05)
    this.burst(0.4, 2400, 0.8, 'bandpass', 0.25 * v, 0.3, 0.02)
    // 餘震：地面還在抖
    this.burst(1.6, 90, 0.5, 'lowpass', 0.5 * v, 1.4, 0.12)
  }

  /** 橫掃：一陣風切聲 */
  sweep(d: number) {
    const v = this.vol(d)
    this.burst(0.5, 500, 1.2, 'bandpass', 0.7 * v, 0.42, 0, 3200)
    this.tone('sine', 120, 36, 0.4, 0.5 * v, 0.05)
    this.burst(0.6, 200, 0.5, 'lowpass', 0.5 * v, 0.5, 0.06)
  }

  /** 預告：招式開始時低沉的一聲 */
  warn() {
    if (!this.gate('warn', 300)) return
    this.tone('sawtooth', 130, 98, 0.5, 0.14)
    this.tone('sine', 196, 147, 0.5, 0.14)
  }

  thunder(d: number) {
    if (!this.gate('thunder', 90)) return
    const v = this.vol(d)
    // 劈下來的那一聲脆響，緊接著炸開，然後是滾得很遠的悶雷
    this.burst(0.05, 4200, 0.6, 'highpass', 0.55 * v, 0.04)
    this.burst(0.16, 3000, 0.8, 'highpass', 0.5 * v, 0.14, 0.015)
    this.burst(0.8, 240, 0.5, 'lowpass', 0.7 * v, 0.7, 0.03)
    this.tone('sine', 90, 30, 0.5, 0.4 * v, 0.02)
    this.burst(1.8, 110, 0.5, 'lowpass', 0.4 * v, 1.6, 0.22)
  }

  /** 焚天的法陣一層一層疊上去：第 `i` 層（越上面越高音），每一層一聲鐘一樣的響和一聲悶的「嗡」 */
  stack(i: number, d: number) {
    const v = this.vol(d)
    const f = 330 * 2 ** (i / 5)
    this.tone('triangle', f, f * 1.5, 0.34, 0.2 * v)
    this.tone('sine', f * 2, f * 3, 0.4, 0.08 * v, 0.02)
    this.tone('sine', 96 + i * 9, 54, 0.3, 0.3 * v)
    this.burst(0.22, 1400 + i * 260, 1.4, 'bandpass', 0.18 * v, 0.2, 0, 3600)
  }

  /** 蓄力：`seconds` 秒內一路往上衝的嗡鳴（焚天的火球、萬雷最後一道之前的那半秒） */
  charge(d: number, seconds: number) {
    if (!this.gate('charge', 300)) return
    const v = this.vol(d)
    this.tone('sawtooth', 70, 420, seconds, 0.12 * v, 0, this.master, seconds * 0.8)
    this.tone('sine', 180, 1400, seconds, 0.12 * v, 0, this.master, seconds * 0.85)
    this.burst(seconds + 0.1, 500, 0.8, 'bandpass', 0.3 * v, seconds, 0, 5200)
  }

  /** 焚天的火柱砸下來：先一聲撕開空氣的尖嘯，再是很長的一聲轟 */
  inferno(d: number) {
    const v = this.vol(d)
    this.burst(0.3, 5200, 0.8, 'bandpass', 0.5 * v, 0.26, 0, 500)
    this.burst(2.4, 700, 0.5, 'lowpass', 1 * v, 2.1, 0.02, 140)
    this.tone('sine', 110, 24, 1.5, 0.7 * v, 0.02)
    this.tone('sawtooth', 160, 40, 0.9, 0.2 * v, 0.03)
    this.burst(1.8, 2600, 0.9, 'bandpass', 0.22 * v, 1.6, 0.1, 700)
  }

  /** 大火在燒：一陣一陣的呼呼聲，夾著劈啪響（燒著的時候每隔一下呼叫一次） */
  blaze(d: number) {
    if (!this.gate('blaze', 380)) return
    const v = this.vol(d)
    this.burst(0.7, 320, 0.6, 'lowpass', 0.55 * v, 0.62, 0, 900)
    this.burst(0.6, 900, 0.9, 'bandpass', 0.22 * v, 0.5, 0.08, 1800)
    this.tone('sine', 58, 44, 0.6, 0.25 * v)
    for (let i = 0; i < 3; i++) this.burst(0.03, 2400 + Math.random() * 3000, 2, 'bandpass', 0.14 * v, 0.03, Math.random() * 0.5)
  }

  /** 永冬的冰劍插進去：出鞘一樣的一聲「鏘」，接著插進硬東西裡的一聲悶響；`big` 是最後那把巨劍 */
  sword(d: number, big = false) {
    if (!big && !this.gate('sword', 45)) return
    const v = this.vol(d) * (big ? 1.5 : 1)
    const pitch = big ? 0.55 : 0.85 + Math.random() * 0.4
    // 金屬的顫音：兩個不成倍數的高音疊在一起，後面拖一點尾巴
    this.tone('triangle', 2900 * pitch, 2500 * pitch, big ? 0.7 : 0.26, 0.15 * v)
    this.tone('sine', 4350 * pitch, 3900 * pitch, big ? 0.55 : 0.2, 0.09 * v, 0.004)
    this.tone('square', 1830 * pitch, 1700 * pitch, big ? 0.4 : 0.12, 0.035 * v)
    this.burst(big ? 0.3 : 0.11, 7000, 1.2, 'highpass', 0.3 * v, big ? 0.26 : 0.09, 0, 2600)
    // 插進去
    this.tone('sine', (big ? 120 : 190) * pitch, 42, big ? 0.7 : 0.16, (big ? 0.8 : 0.4) * v, 0.012)
    this.burst(big ? 0.7 : 0.1, big ? 300 : 900, 0.7, 'lowpass', (big ? 0.9 : 0.34) * v, big ? 0.6 : 0.09, 0.012)
    // 冰碎掉的沙沙聲
    this.burst(big ? 0.9 : 0.16, 4600, 2.4, 'bandpass', (big ? 0.3 : 0.12) * v, big ? 0.8 : 0.14, 0.03)
    if (big) this.tone('sine', 52, 20, 1.3, 0.6 * v, 0.03)
  }

  /** 萬雷最後那一道：劈開的一聲巨響，後面滾很久的雷 */
  crash(d: number) {
    const v = this.vol(d)
    this.burst(0.07, 5200, 0.6, 'highpass', 0.75 * v, 0.06)
    this.burst(0.3, 3000, 0.8, 'highpass', 0.6 * v, 0.26, 0.02)
    this.burst(1.6, 320, 0.5, 'lowpass', 1.1 * v, 1.4, 0.03)
    this.tone('sine', 120, 22, 1.2, 0.75 * v, 0.02)
    this.tone('sawtooth', 240, 50, 0.5, 0.16 * v, 0.02)
    // 滾遠的悶雷：一陣比一陣小
    this.burst(2.6, 120, 0.5, 'lowpass', 0.6 * v, 2.4, 0.3)
    this.burst(1.2, 200, 0.6, 'lowpass', 0.35 * v, 1, 0.9)
    this.burst(1.4, 150, 0.6, 'lowpass', 0.25 * v, 1.2, 1.6)
    for (let i = 0; i < 5; i++) this.burst(0.06, 3600 + Math.random() * 2000, 1, 'highpass', 0.2 * v, 0.05, 0.2 + i * 0.16 + Math.random() * 0.08)
  }

  /** 聖裁貫穿之後往外推的那一圈：一聲很寬的鐘響，和一陣掃過去的風（`k` 越小越輕） */
  shockwave(d: number, k = 1) {
    const v = this.vol(d) * k
    this.tone('sine', 523, 262, 1.6, 0.2 * v)
    this.tone('sine', 784, 392, 1.8, 0.12 * v, 0.02)
    this.tone('sine', 1047, 523, 2, 0.07 * v, 0.04)
    this.burst(1.2, 300, 0.6, 'bandpass', 0.6 * v, 1.1, 0.03, 2400)
    this.tone('sine', 70, 28, 1, 0.5 * v, 0.02)
  }

  /** 光束的嗡嗡聲：`level` 0～1 */
  beam(level: number) {
    if (!this.hum || !this.ctx) return
    this.hum.gain.gain.setTargetAtTime(this.enabled ? level * 0.2 : 0, this.ctx.currentTime, 0.06)
    this.hum.osc.frequency.setTargetAtTime(64 + level * 26, this.ctx.currentTime, 0.1)
  }

  /** 「蝕」炸開 */
  nova() {
    this.burst(2.2, 180, 0.4, 'lowpass', 1.4, 2)
    this.tone('sine', 60, 22, 1.8, 1)
    this.burst(1.2, 5000, 0.5, 'highpass', 0.35, 1)
  }

  stagger() {
    this.burst(0.06, 3000, 0.7, 'highpass', 0.6, 0.05)
    this.burst(1.2, 1800, 0.7, 'bandpass', 0.7, 1, 0, 200)
    this.tone('sawtooth', 320, 40, 1.1, 0.3)
    this.tone('sine', 70, 24, 1.2, 0.7)
    for (let i = 0; i < 5; i++) this.tone('sine', 1760 - i * 220, 880 - i * 110, 0.2, 0.09, i * 0.07)
  }

  /** 巨像醒過來：地底的轟隆聲、石頭和金屬一節一節撐開，眼睛亮起來時一聲往上揚的嗡鳴 */
  wake() {
    this.burst(2.8, 90, 0.6, 'lowpass', 0.8, 2.6, 0, 240)
    this.tone('sine', 34, 58, 2.6, 0.5, 0, this.master, 1.1)
    this.tone('triangle', 196, 784, 1.1, 0.12, 0, this.master, 0.5)
    this.tone('sine', 294, 1176, 1.1, 0.07, 0.06, this.master, 0.5)
    for (let i = 0; i < 6; i++) this.burst(0.16, 700 + Math.random() * 1500, 4, 'bandpass', 0.24, 0.13, 0.35 + i * 0.36 + Math.random() * 0.12)
  }

  /** 巨像的吼聲：幾個差一點點的低音疊在一起會打拍子，聽起來像喉嚨在抖 */
  roar(delay = 0) {
    for (const hz of [58, 61.5, 87, 92.5]) this.tone('sawtooth', hz * 1.5, hz * 0.72, 1.7, 0.13, delay, this.master, 0.14)
    this.burst(1.7, 620, 1.1, 'bandpass', 0.75, 1.5, delay, 170)
    this.burst(1.2, 2200, 0.8, 'bandpass', 0.16, 0.9, delay + 0.05, 700)
    this.tone('sine', 52, 30, 1.8, 0.6, delay, this.master, 0.08)
  }

  /** 最後炸開之前：所有的聲音往上收成一點 */
  implode() {
    this.tone('sine', 80, 1500, 0.5, 0.26, 0, this.master, 0.42)
    this.tone('sawtooth', 40, 420, 0.5, 0.1, 0, this.master, 0.44)
  }

  phaseShift() {
    for (let i = 0; i < 4; i++) this.tone('sawtooth', 55 * 2 ** (i / 4), 55 * 2 ** (i / 4) * 2, 1.6, 0.14, i * 0.05)
    this.burst(1.8, 300, 0.5, 'lowpass', 0.5, 1.6, 0, 4000)
  }

  hurt() {
    if (!this.gate('hurt', 120)) return
    this.burst(0.2, 240, 0.7, 'lowpass', 0.8, 0.18)
    this.tone('square', 180, 70, 0.16, 0.16)
  }

  down() {
    this.tone('sine', 440, 110, 0.7, 0.3)
    this.tone('sine', 330, 82, 0.9, 0.2, 0.08)
  }

  rise() {
    for (let i = 0; i < 4; i++) this.tone('sine', 440 * 2 ** ((i * 4) / 12), 440 * 2 ** ((i * 4 + 0.3) / 12), 0.4, 0.14, i * 0.08)
  }

  heal() {
    if (!this.gate('heal', 260)) return
    this.tone('sine', 660, 990, 0.25, 0.09)
    this.tone('sine', 990, 1320, 0.25, 0.06, 0.07)
  }

  pickup() {
    this.tone('sine', 880, 1760, 0.18, 0.16)
    this.tone('sine', 1320, 2640, 0.22, 0.1, 0.07)
  }

  dash() {
    this.burst(0.22, 1400, 0.8, 'bandpass', 0.35, 0.18, 0, 400)
  }

  jump() {
    this.burst(0.1, 700, 1, 'bandpass', 0.14, 0.09)
  }

  /** 蓄滿、大招存滿、冷卻好了 */
  ready() {
    this.tone('sine', 1320, 1760, 0.14, 0.12)
  }

  /** 倒數的嗶聲；`go` 是開打 */
  count(go: boolean) {
    this.tone('square', go ? 880 : 440, go ? 880 : 440, go ? 0.5 : 0.14, 0.14)
  }

  crystal(d: number) {
    const v = this.vol(d)
    this.burst(0.3, 4200, 2, 'bandpass', 0.45 * v, 0.26)
    this.tone('triangle', 1800, 600, 0.22, 0.12 * v)
  }

  victory() {
    const notes = [0, 4, 7, 12, 16]
    notes.forEach((n, i) => this.tone('triangle', 440 * 2 ** (n / 12), 440 * 2 ** (n / 12), 0.7, 0.2, i * 0.13))
    this.tone('sine', 110, 110, 1.6, 0.25, 0.1)
  }

  defeat() {
    const notes = [7, 3, 0, -5]
    notes.forEach((n, i) => this.tone('sawtooth', 220 * 2 ** (n / 12), 220 * 2 ** ((n - 0.4) / 12), 0.8, 0.12, i * 0.22))
  }

  /** 開始、停止配樂；`phase` 是第幾階段（1～3） */
  setMusic(on: boolean, phase = 1) {
    this.phase = Math.min(3, Math.max(1, phase)) - 1
    if (on && !this.playing && this.ctx) {
      this.nextStep = this.ctx.currentTime + 0.1
      this.step = 0
    }
    this.playing = on
  }

  /** 每一格呼叫：把接下來一小段時間的音符排進去 */
  tick() {
    const ctx = this.ctx
    if (!ctx || !this.music || !this.playing || !this.enabled) return
    const score = SCORES[this.phase]
    const stepTime = 60 / score.bpm / 2
    if (this.nextStep < ctx.currentTime - 0.5) this.nextStep = ctx.currentTime + 0.05
    while (this.nextStep < ctx.currentTime + 0.25) {
      const delay = Math.max(0, this.nextStep - ctx.currentTime)
      const bar = Math.floor(this.step / 16) % score.chords.length
      const chord = score.chords[bar]
      const beat = this.step % 16
      const hz = (semi: number, octave = 0) => 220 * 2 ** (semi / 12 + octave)
      // 和弦墊底：每小節一次，慢慢進來
      if (beat === 0) for (const n of chord) this.tone('sine', hz(n), hz(n), stepTime * 16, 0.07, delay, this.music, stepTime * 3)
      // 低音
      if (beat % 8 === 0 || (score.drive > 0 && beat % 2 === 0)) {
        const strong = beat % 8 === 0
        this.tone('triangle', hz(chord[0], -2), hz(chord[0], -2), stepTime * (strong ? 3.5 : 0.9), strong ? 0.2 : 0.11 * score.drive, delay, this.music, 0.01)
      }
      // 琶音
      const note = chord[score.arp[this.step % score.arp.length]]
      if (score.drive > 0 || beat % 2 === 0) this.tone('triangle', hz(note, 1), hz(note, 1), stepTime * 1.6, 0.05, delay, this.music, 0.01)
      // 鼓：後兩個階段才有
      if (score.drive > 0 && beat % 4 === 0) this.kick(delay, 0.3 * score.drive)
      if (score.drive >= 1 && beat % 4 === 2) this.tick2(delay)
      this.step++
      this.nextStep += stepTime
    }
  }

  private kick(delay: number, volume: number) {
    this.tone('sine', 120, 38, 0.16, volume, delay, this.music, 0.002)
  }

  private tick2(delay: number) {
    const ctx = this.ctx
    if (!ctx || !this.music || !this.noise) return
    const t = ctx.currentTime + delay
    const src = ctx.createBufferSource()
    src.buffer = this.noise
    const filter = ctx.createBiquadFilter()
    filter.type = 'highpass'
    filter.frequency.value = 6000
    const gain = ctx.createGain()
    gain.gain.setValueAtTime(0.08, t)
    gain.gain.exponentialRampToValueAtTime(0.0008, t + 0.05)
    src.connect(filter).connect(gain).connect(this.music)
    src.start(t, Math.random() * 0.5, 0.06)
  }
}
