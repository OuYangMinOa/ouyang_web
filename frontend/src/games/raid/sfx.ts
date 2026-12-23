// 音效檔 `sfx/種類-編號.mp3`：公有領域和 CC0 的錄音疊出來的（配方在 `frontend/scripts/raid-sfx.py`，來源見 README）。
// 在背景抓下來、解碼好；同一種有好幾個版本輪流播，連著聽才不會像同一個檔案一直重複。

// 小的檔案也不要塞進程式裡（no-inline）：關掉聲音的人一個都不用下載
const FILES = import.meta.glob<string>('./sfx/*.mp3', { eager: true, query: '?url&no-inline', import: 'default' })
/** 同時抓幾個：留頻寬給房間的連線 */
const LANES = 6

export type Kind =
  | 'arc' | 'bells' | 'blade' | 'blast' | 'burn' | 'clang' | 'crack' | 'crit' | 'flame' | 'frost'
  | 'gong' | 'grind' | 'growl' | 'hit' | 'hurt' | 'jet' | 'land' | 'nova' | 'roar' | 'rubble'
  | 'rumble' | 'shatter' | 'shine' | 'slam' | 'step' | 'swell' | 'sweep' | 'swish' | 'thunder' | 'wind'

/** 可以一直循環的：中間這麼多秒頭尾接得起來，前後各多 `LOOP_PAD` 秒一樣的內容（解碼器多塞的空白才不會跑進循環裡） */
export const LOOPS: Partial<Record<Kind, number>> = { burn: 4, jet: 3, wind: 9 }
export const LOOP_PAD = 0.25

export interface Take {
  buffer: AudioBuffer
  /** 第幾秒才開始有聲音：MP3 解碼後前面會多一小段空白，每個瀏覽器不一樣 */
  start: number
}

function onset(buffer: AudioBuffer): number {
  const data = buffer.getChannelData(0)
  const end = Math.min(data.length, buffer.sampleRate * 0.1)
  for (let i = 0; i < end; i++) if (Math.abs(data[i]) > 0.002) return i / buffer.sampleRate
  return 0
}

export class Bank {
  private readonly takes = new Map<string, Take[]>()
  private readonly last = new Map<Kind, Take>()
  private loading: Promise<void> | null = null
  private closed = false

  /** 開始抓；叫幾次都只抓一次 */
  load(): Promise<void> {
    this.loading ??= this.fetchAll()
    return this.loading
  }

  /** 挑一個版本，不會連續兩次一樣；還沒抓到就是 null */
  pick(kind: Kind): Take | null {
    const all = this.takes.get(kind)
    if (!all) return null
    let i = Math.floor(Math.random() * all.length)
    if (all.length > 1 && all[i] === this.last.get(kind)) i = (i + 1) % all.length
    this.last.set(kind, all[i])
    return all[i]
  }

  close() {
    this.closed = true
    this.takes.clear()
  }

  private async fetchAll() {
    // 瀏覽器沒有 Web Audio 就安安靜靜地玩
    if (typeof OfflineAudioContext === 'undefined') return
    // 解碼用離線的 context：不用等使用者點過畫面
    const decoder = new OfflineAudioContext(1, 1, 44100)
    const queue = Object.entries(FILES)
    const lane = async () => {
      for (let next = queue.shift(); next && !this.closed; next = queue.shift()) {
        const [path, url] = next
        const kind = /([a-z]+)-\d+\.mp3$/.exec(path)?.[1]
        if (!kind) continue
        try {
          const res = await fetch(url, { priority: 'low' })
          if (!res.ok) continue
          const buffer = await decoder.decodeAudioData(await res.arrayBuffer())
          if (this.closed) return
          const all = this.takes.get(kind)
          const take = { buffer, start: onset(buffer) }
          if (all) all.push(take)
          else this.takes.set(kind, [take])
        } catch {
          // 少一個檔案就少一種變化；整種都沒有的話，剩合成的那幾層
        }
      }
    }
    await Promise.all(Array.from({ length: LANES }, lane))
  }
}
