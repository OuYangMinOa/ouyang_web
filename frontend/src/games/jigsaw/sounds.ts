/**
 * 拼圖的聲音。每接上一片就往下奏一個音，用的是整張拼圖接上幾片，所以同一桌的人聽到的是同一段旋律：
 * 巴哈〈耶穌，吾民仰望的喜悅〉（BWV 147，公有領域）的三連音，拼得越順，曲子就越連貫。
 */

import type { Synth } from '../shared/sfx'
import { pingSound } from './pingsound'
import type { TableSound } from './table'

/** `wake` 沒有聲音，只是趁使用者在操作的時候讓瀏覽器准許出聲 */
export type Sound = { kind: TableSound | 'burst' | 'done' | 'ping' | 'chat' | 'wake'; mine: boolean; joined: number; gained: number }

const MELODY = `G4 A4 B4 D5 C5 C5 E5 D5 D5 G5 F#5 G5 D5 B4 G4 A4 B4 C5 D5 E5 D5 C5 B4 A4 B4 G4 F#4 G4 A4 D4 F#4 A4 C5 B4 A4
B4 G4 A4 B4 D5 C5 C5 E5 D5 D5 G5 F#5 G5 D5 B4 G4 A4 B4 E4 D5 C5 B4 A4 G4 D4 G4 F#4 G4 B4 D5`.split(/\s+/)

const STEPS: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }

function frequency(note: string) {
  const [, letter, sharp, octave] = /^([A-G])(#?)(\d)$/.exec(note)!
  return 440 * 2 ** ((STEPS[letter] + (sharp ? 1 : 0) + (Number(octave) - 4) * 12 - 9) / 12)
}

/** 音樂盒：基音加兩個很快就消失的泛音 */
function chime(synth: Synth, note: string, at: number, volume: number) {
  const f = frequency(note)
  synth.tone('sine', f, f, at, 0.9, volume)
  synth.tone('sine', f * 2, f * 2, at, 0.42, volume * 0.34)
  synth.tone('sine', f * 4.02, f * 4.02, at, 0.12, volume * 0.16)
}

/** 紙板碰到桌面、卡進去的那一下 */
function tock(synth: Synth, at: number, volume: number, pitch: number) {
  synth.noise(2400 * pitch, 900 * pitch, at, 0.035, volume, 0.9)
  synth.tone('sine', 210 * pitch, 120 * pitch, at, 0.07, volume * 0.7)
}

export function render(synth: Synth, sound: Sound) {
  // 打開網址先看別人拼，一直沒碰過畫面也很常見
  if (sound.kind !== 'wake') synth.soon(() => strike(synth, sound))
}

function strike(synth: Synth, { kind, mine, joined, gained }: Sound) {
  const v = mine ? 1 : 0.42
  switch (kind) {
    case 'pick':
      // 一次拿好幾組就連著幾聲，像把一疊紙板掃起來
      for (let i = 0; i < Math.min(4, Math.max(1, gained)); i++) {
        synth.noise(1500 + i * 170, 2600 + i * 240, i * 0.034, 0.04, 0.09 * v * 0.82 ** i, 1.2)
      }
      break
    case 'put':
      tock(synth, 0, 0.16 * v, 0.8)
      break
    case 'snap':
    case 'lock': {
      tock(synth, 0, 0.3 * v, 1.25)
      if (kind === 'lock') tock(synth, 0.05, 0.2 * v, 1.6)
      // 一次接上好幾片就連奏幾個音
      const notes = Math.min(5, gained)
      for (let i = 0; i < notes; i++) {
        chime(synth, MELODY[(((joined - notes + i) % MELODY.length) + MELODY.length) % MELODY.length], 0.03 + i * 0.13, 0.2 * v)
      }
      break
    }
    case 'join':
      chime(synth, 'D5', 0, 0.07)
      chime(synth, 'G5', 0.1, 0.06)
      break
    case 'ping':
      // 自己點的、別人點的一樣大聲：就是要讓人聽見
      void pingSound().then((buffer) => synth.sample(buffer, 0.55), () => {})
      break
    case 'chat':
      synth.tone('sine', 700, 1050, 0, 0.09, 0.05)
      synth.tone('sine', 1400, 1400, 0.05, 0.12, 0.018)
      break
    case 'burst':
      for (let i = 0; i < 22; i++) tock(synth, 0.08 + Math.random() * 1.1, 0.03 + Math.random() * 0.07, 0.8 + Math.random() * 0.9)
      synth.noise(300, 1400, 0, 0.9, 0.07, 0.5)
      break
    case 'done':
      ;['G4', 'B4', 'D5', 'G5', 'B5', 'D5', 'G5', 'B5', 'D6'].forEach((note, i) => chime(synth, note, 0.25 + i * 0.13, 0.17))
      ;['G3', 'D4', 'G4', 'B4'].forEach((note) => chime(synth, note, 0.25 + 9 * 0.13, 0.15))
      break
  }
}
