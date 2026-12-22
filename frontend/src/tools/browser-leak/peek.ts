// 任何網站都可以不問你、直接讀到的東西。全部只在這一頁裡用，沒有送出去

export type Fact = { label: string; value: string; why?: string }
export type Report = { place: Fact[]; machine: Fact[]; habits: Fact[]; story: string[]; id: string; points: number }

type Battery = { level: number; charging: boolean }
type Nav = Navigator & {
  deviceMemory?: number
  getBattery?: () => Promise<Battery>
  connection?: { effectiveType?: string; saveData?: boolean; type?: string; downlink?: number }
  globalPrivacyControl?: boolean
  userAgentData?: { getHighEntropyValues: (hints: string[]) => Promise<{ platform?: string; platformVersion?: string; model?: string; architecture?: string; bitness?: string }> }
}

const media = (q: string) => matchMedia(q).matches
const settle = <T,>(p: Promise<T> | undefined, fallback: T, ms = 1200): Promise<T> => Promise.race([(p ?? Promise.resolve(fallback)).catch(() => fallback), new Promise<T>((r) => setTimeout(() => r(fallback), ms))])

function gpu(): string {
  try {
    const gl = document.createElement('canvas').getContext('webgl')
    if (!gl) return ''
    const info = gl.getExtension('WEBGL_debug_renderer_info')
    const name = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER))
    gl.getExtension('WEBGL_lose_context')?.loseContext()
    // Chrome 的格式是 ANGLE (廠商, 顯示卡 驅動程式…, 版本)
    return /^ANGLE \([^,]*, ([^,]*)/.exec(name)?.[1].replace(/ (Direct3D|vs_|\(0x).*$/, '').trim() || name
  } catch {
    return ''
  }
}

/** 每台電腦畫出來的字和曲線會差一點點，差在哪裡就是指紋 */
function drawing(): string {
  const canvas = document.createElement('canvas')
  canvas.width = 260
  canvas.height = 60
  const ctx = canvas.getContext('2d')
  if (!ctx) return ''
  ctx.textBaseline = 'top'
  ctx.font = '18px Arial, sans-serif'
  ctx.fillStyle = '#f60'
  ctx.fillRect(100, 5, 80, 30)
  ctx.fillStyle = '#069'
  ctx.fillText('歐陽天地 fingerprint 🦊 ﬁ', 2, 12)
  ctx.fillStyle = 'rgba(102, 204, 0, 0.7)'
  ctx.fillText('歐陽天地 fingerprint 🦊 ﬁ', 4, 17)
  ctx.arc(210, 30, 21, 0, 5)
  ctx.stroke()
  return canvas.toDataURL()
}

const FONTS: [string, string][] = [
  ['Microsoft JhengHei', '微軟正黑體'], ['PMingLiU', '新細明體'], ['DFKai-SB', '標楷體'], ['PingFang TC', '蘋方'], ['Heiti TC', '黑體-繁'], ['Calibri', 'Calibri'], ['Cambria', 'Cambria'], ['Segoe UI', 'Segoe UI'], ['Helvetica Neue', 'Helvetica Neue'],
  ['Consolas', 'Consolas'], ['Cascadia Code', 'Cascadia Code'], ['JetBrains Mono', 'JetBrains Mono'], ['Fira Code', 'Fira Code'], ['Menlo', 'Menlo'], ['Noto Sans CJK TC', '思源黑體'], ['Source Han Sans TC', '思源黑體'], ['Roboto', 'Roboto'], ['Comic Sans MS', 'Comic Sans'], ['Impact', 'Impact'], ['Papyrus', 'Papyrus'], ['Wingdings', 'Wingdings'], ['Yu Gothic', '游ゴシック'], ['Meiryo', 'メイリオ'], ['Malgun Gothic', '맑은 고딕'], ['Ubuntu', 'Ubuntu'],
]
/** 用寬度猜字型有沒有裝：指定的字型排出來跟三種後備字型都不一樣寬，才算真的有 */
function fonts(): string[] {
  const ctx = document.createElement('canvas').getContext('2d')
  if (!ctx) return []
  const text = 'mmmmmmmmmmlli10OQ歐陽'
  const width = (font: string) => {
    ctx.font = `72px ${font}`
    return ctx.measureText(text).width
  }
  const base = ['monospace', 'serif', 'sans-serif'].map((b) => [b, width(b)] as const)
  return [...new Set(FONTS.filter(([f]) => base.some(([b, w]) => Math.abs(width(`"${f}", ${b}`) - w) > 0.5)).map(([, name]) => name))]
}

const voices = () =>
  new Promise<SpeechSynthesisVoice[]>((resolve) => {
    const s = window.speechSynthesis
    if (!s) return resolve([])
    const now = s.getVoices()
    if (now.length) return resolve(now)
    s.addEventListener('voiceschanged', () => resolve(s.getVoices()), { once: true })
    setTimeout(() => resolve(s.getVoices()), 900)
  })

async function hashOf(text: string): Promise<string> {
  const raw = new TextEncoder().encode(text)
  if (!crypto.subtle) return ''
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', raw))].slice(0, 6).map((b) => b.toString(16).padStart(2, '0')).join('')
}

function browserOf(ua: string): string {
  const v = (re: RegExp) => re.exec(ua)?.[1]
  const line = v(/ Line\/(\d+)/)
  if (line) return 'LINE 的內建瀏覽器'
  if (/FBAN|FBAV/.test(ua)) return 'Facebook 的內建瀏覽器'
  if (/Instagram/.test(ua)) return 'Instagram 的內建瀏覽器'
  const list: [string, RegExp][] = [['Edge', /Edg(?:e|A|iOS)?\/(\d+)/], ['Opera', /OPR\/(\d+)/], ['Samsung Internet', /SamsungBrowser\/(\d+)/], ['Firefox', /(?:Firefox|FxiOS)\/(\d+)/], ['Chrome', /(?:Chrome|CriOS)\/(\d+)/], ['Safari', /Version\/(\d+).*Safari/]]
  const hit = list.find(([, re]) => re.test(ua))
  return hit ? `${hit[0]} ${v(hit[1])}` : '看不出來'
}
function systemOf(ua: string, version = ''): string {
  if (/Windows/.test(ua)) return version ? (Number(version.split('.')[0]) >= 13 ? 'Windows 11' : 'Windows 10') : 'Windows'
  if (/iPhone/.test(ua)) return 'iPhone'
  // iPad 會假裝自己是 Mac，但是 Mac 沒有觸控螢幕
  if (/iPad/.test(ua) || (/Mac/.test(ua) && navigator.maxTouchPoints > 1)) return 'iPad'
  if (/Android/.test(ua)) return `Android${version ? ` ${version.split('.')[0]}` : ''}`
  if (/Mac/.test(ua)) return 'Mac'
  if (/CrOS/.test(ua)) return 'Chromebook'
  return /Linux/.test(ua) ? 'Linux' : '看不出來'
}

export async function peek(): Promise<Report> {
  const nav = navigator as Nav
  const ua = nav.userAgent
  const [more, battery, talk] = await Promise.all([
    settle(nav.userAgentData?.getHighEntropyValues(['platformVersion', 'model', 'architecture', 'bitness']), {} as { platformVersion?: string; model?: string; architecture?: string; bitness?: string }),
    settle<Battery | null>(nav.getBattery?.call(nav), null),
    voices(),
  ])
  const now = new Date()
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
  const system = systemOf(ua, more.platformVersion)
  const browser = browserOf(ua)
  const card = gpu()
  const have = fonts()
  const dark = media('(prefers-color-scheme: dark)')
  const phone = /iPhone|Android.*Mobile/.test(ua)
  const mainVoice = talk.filter((v) => /zh[-_]TW/i.test(v.lang)).map((v) => v.name.replace(/^Microsoft |Google | - .*$| Online.*$/g, ''))
  const from = (() => {
    try {
      const host = document.referrer && new URL(document.referrer).host
      return host && host !== location.host ? host : ''
    } catch {
      return ''
    }
  })()
  const fact = (label: string, value: string | number | undefined | null | false, why?: string): Fact[] => (value ? [{ label, value: String(value), why }] : [])

  const place = [
    ...fact('時區', zone, '不用定位，就大概知道你在哪個國家'),
    ...fact('你那邊的時間', now.toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit' })),
    ...fact('會看的語言', nav.languages?.join('、'), '照你喜歡的順序排的'),
    ...fact('從哪個網站過來', from),
    ...fact('這個分頁看過', `${history.length} 頁`, '只知道數量，不知道是哪些'),
  ]
  const machine = [
    ...fact('裝置', [system, more.model].filter(Boolean).join('，')),
    ...fact('瀏覽器', browser),
    ...fact('螢幕', `${Math.round(screen.width * devicePixelRatio)} × ${Math.round(screen.height * devicePixelRatio)}${media('(dynamic-range: high)') ? '，支援 HDR' : ''}${media('(color-gamut: p3)') ? '，廣色域' : ''}`),
    ...fact('視窗大小', `${innerWidth} × ${innerHeight}`, '連你有沒有放到最大都知道'),
    ...fact('處理器', nav.hardwareConcurrency && `${nav.hardwareConcurrency} 個執行緒${more.architecture ? `，${more.architecture === 'arm' ? 'ARM' : 'x86'}${more.bitness ? ` ${more.bitness} 位元` : ''}` : ''}`),
    ...fact('記憶體', nav.deviceMemory && `${nav.deviceMemory} GB 左右${nav.deviceMemory >= 8 ? '（或更多）' : ''}`),
    ...fact('顯示卡', card, '寫得這麼清楚，玩 3D 網頁遊戲用的'),
    ...fact('觸控', nav.maxTouchPoints > 0 ? `可以同時 ${nav.maxTouchPoints} 根手指` : '沒有觸控螢幕'),
    ...fact('電量', battery && `${Math.round(battery.level * 100)}%${battery.charging ? '，正在充電' : ''}`, '可以拿來跨網站認人，所以 Firefox 和 Safari 已經不給看了'),
    ...fact('網路', nav.connection?.effectiveType && `${nav.connection.effectiveType.toUpperCase()} 等級的速度${nav.connection.saveData ? '，開了省流量' : ''}`),
  ]
  const habits = [
    ...fact('深色模式', dark ? '有開' : '沒開'),
    ...fact('減少動態效果', media('(prefers-reduced-motion: reduce)') && '有開'),
    ...fact('提高對比', media('(prefers-contrast: more)') && '有開'),
    ...fact('裝了哪些字型', have.length > 0 && have.join('、'), '有 Calibri 多半裝過 Office，有 JetBrains Mono 多半是工程師'),
    ...fact('會說話的聲音', talk.length > 0 && `${talk.length} 種${mainVoice.length ? `，臺灣口音的有 ${mainVoice.slice(0, 3).join('、')}` : ''}`),
    ...fact('要求不要追蹤', nav.globalPrivacyControl || nav.doNotTrack === '1' ? '有' : '沒有', '有些網站會尊重，有些拿來當辨認你的特徵'),
    ...fact('可以用 Cookie', nav.cookieEnabled ? '可以' : '不行'),
  ]

  const h = now.getHours()
  const story = [
    `你${zone === 'Asia/Taipei' ? '人在臺灣' : `大概在 ${zone.split('/').pop()?.replaceAll('_', ' ')}`}，現在是${h < 5 ? '半夜，該睡了' : h < 11 ? '早上' : h < 14 ? '中午' : h < 18 ? '下午，正在上班或假裝上班' : h < 23 ? '晚上' : '深夜，說好的早睡呢'}。`,
    `你用的是${phone ? '手機' : system === 'iPad' ? '平板' : '電腦'}（${system}），開著 ${browser}。`,
    ...(have.some((f) => /JetBrains|Fira|Cascadia/.test(f)) && !phone ? ['你電腦裡有寫程式用的字型，所以你可能是工程師，或跟工程師借電腦。'] : []),
    ...(have.includes('Calibri') && !phone ? ['你裝過 Office，所以你可能寫過很多沒有人看的報告。'] : []),
    ...(dark ? ['你喜歡深色模式，可能是為了眼睛，也可能是為了看起來很厲害。'] : ['你用淺色模式，是個光明正大的人。']),
    ...(battery && !battery.charging && battery.level < 0.25 ? ['你快沒電了，先去找充電線，這一頁不會跑掉。'] : []),
    ...(from ? [`你是從 ${from} 點過來的。`] : []),
  ]
  const stable = [ua, more.model, more.architecture, nav.languages?.join(), zone, screen.width, screen.height, devicePixelRatio, screen.colorDepth, nav.hardwareConcurrency, nav.deviceMemory, card, nav.maxTouchPoints, have.join(), talk.map((v) => v.name).join(), drawing()]
  return { place, machine, habits, story, id: await hashOf(stable.join('|')), points: place.length + machine.length + habits.length }
}
