import { useEffect, useRef, useState } from 'react'
import { audio } from '../kit/audio'
import { cssColor, fitCanvas, useFrame } from '../kit/canvas'
import { Fullscreen, Stats } from '../kit/ui'

// ---- 壞點 ----

/** 要檢查的就是這幾個純色，跟網站主題無關 */
const PURE = ['#ff0000', '#00ff00', '#0000ff', '#ffffff', '#000000', '#808080']
export function Pixels() {
  const [at, setAt] = useState<number | null>(null)
  return (
    <>
      <p>整個螢幕會變成純色，點一下換下一個。看到顏色不一樣的小點就是壞點，邊緣特別亮的是漏光。先把螢幕擦乾淨，不然你會以為灰塵是壞點。</p>
      <button type="button" onClick={() => setAt(0)}>
        開始看
      </button>
      {at !== null && (
        <Fullscreen label="純色畫面" onClose={() => setAt(null)}>
          <button type="button" className="dc-pure" style={{ background: PURE[at] }} aria-label="換下一個顏色" autoFocus onClick={() => setAt(at + 1 < PURE.length ? at + 1 : null)}>
            {at === 0 && <span>點畫面換下一個顏色，看完 {PURE.length} 個就會離開</span>}
          </button>
        </Fullscreen>
      )}
    </>
  )
}

// ---- 觸控 ----

export function Touch() {
  const [open, setOpen] = useState(false)
  const [result, setResult] = useState<{ left: number; fingers: number } | null>(null)
  return (
    <>
      <p>用手指把整個螢幕塗滿，塗不到的格子就是觸控死角。順便把五根手指都放上去，看看一次認得幾根。電腦用滑鼠也可以玩。</p>
      <button type="button" onClick={() => setOpen(true)}>
        開始塗
      </button>
      {result && (
        <p role="status">
          {result.left === 0 ? '全部塗滿了，沒有死角。' : `還有 ${result.left} 格沒碰到。`}同時最多 {result.fingers} 根手指。
        </p>
      )}
      {open && (
        <Fullscreen label="觸控測試" className="dc-touch" onClose={() => setOpen(false)}>
          <TouchField
            onDone={(r) => {
              setResult(r)
              setOpen(false)
            }}
          />
        </Fullscreen>
      )}
    </>
  )
}

const CELL = 44
function TouchField({ onDone }: { onDone: (r: { left: number; fingers: number }) => void }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const hit = useRef(new Set<number>())
  const down = useRef(new Map<number, { x: number; y: number }>())
  const most = useRef(0)
  const [left, setLeft] = useState(-1)
  const grid = () => ({ cols: Math.ceil(innerWidth / CELL), rows: Math.ceil(innerHeight / CELL) })

  useFrame(() => {
    const canvas = ref.current
    if (!canvas) return
    const { cols, rows } = grid()
    const ctx = fitCanvas(canvas, innerWidth, innerHeight)
    const [bg, on, line] = ['--surface', '--accent', '--border'].map((n) => cssColor(n))
    const [w, h] = [innerWidth / cols, innerHeight / rows]
    for (let i = 0; i < cols * rows; i++) {
      ctx.fillStyle = hit.current.has(i) ? on : bg
      ctx.fillRect((i % cols) * w, Math.floor(i / cols) * h, w, h)
      ctx.strokeStyle = line
      ctx.strokeRect((i % cols) * w, Math.floor(i / cols) * h, w, h)
    }
    ctx.strokeStyle = cssColor('--text-h')
    ctx.lineWidth = 3
    for (const p of down.current.values()) {
      ctx.beginPath()
      ctx.arc(p.x, p.y, 46, 0, 7)
      ctx.stroke()
    }
    ctx.lineWidth = 1
    setLeft(cols * rows - hit.current.size)
  })
  const mark = (e: React.PointerEvent) => {
    const { cols, rows } = grid()
    const events = e.nativeEvent.getCoalescedEvents?.() ?? []
    for (const p of events.length ? events : [e]) {
      const [x, y] = [Math.floor(p.clientX / (innerWidth / cols)), Math.floor(p.clientY / (innerHeight / rows))]
      if (x >= 0 && y >= 0 && x < cols && y < rows) hit.current.add(y * cols + x)
    }
    if (down.current.has(e.pointerId) || e.type === 'pointerdown') down.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    most.current = Math.max(most.current, down.current.size)
  }
  const up = (e: React.PointerEvent) => down.current.delete(e.pointerId)
  return (
    <>
      <canvas ref={ref} onPointerDown={mark} onPointerMove={mark} onPointerUp={up} onPointerCancel={up} />
      <button type="button" className="dc-end" onClick={() => onDone({ left: Math.max(0, left), fingers: most.current })}>
        {left === 0 ? '塗滿了！' : `剩 ${Math.max(0, left)} 格`}，結束
      </button>
    </>
  )
}

// ---- 鍵盤 ----

/** 每一排的鍵：code、顯示的字、寬度（一般的鍵是 1） */
const KEYS: [string, string, number?][][] = [
  [['Escape', 'Esc', 1.2], ...Array.from({ length: 12 }, (_, i): [string, string] => [`F${i + 1}`, `F${i + 1}`])],
  [['Backquote', '`'], ...[...'1234567890'].map((d): [string, string] => [`Digit${d}`, d]), ['Minus', '-'], ['Equal', '='], ['Backspace', '⌫', 1.8]],
  [['Tab', 'Tab', 1.5], ...[...'QWERTYUIOP'].map((c): [string, string] => [`Key${c}`, c]), ['BracketLeft', '['], ['BracketRight', ']'], ['Backslash', '\\', 1.3]],
  [['CapsLock', 'Caps', 1.8], ...[...'ASDFGHJKL'].map((c): [string, string] => [`Key${c}`, c]), ['Semicolon', ';'], ['Quote', "'"], ['Enter', 'Enter', 2]],
  [['ShiftLeft', 'Shift', 2.3], ...[...'ZXCVBNM'].map((c): [string, string] => [`Key${c}`, c]), ['Comma', ','], ['Period', '.'], ['Slash', '/'], ['ShiftRight', 'Shift', 2.5]],
  [['ControlLeft', 'Ctrl', 1.4], ['MetaLeft', '◆', 1.2], ['AltLeft', 'Alt', 1.2], ['Space', '空白鍵', 5.4], ['AltRight', 'Alt', 1.2], ['ArrowLeft', '←'], ['ArrowUp', '↑'], ['ArrowDown', '↓'], ['ArrowRight', '→']],
]
const TOTAL = KEYS.flat().length
export function Keyboard() {
  const [on, setOn] = useState(false)
  const [held, setHeld] = useState<string[]>([])
  const [seen, setSeen] = useState<string[]>([])
  const [most, setMost] = useState(0)
  useEffect(() => {
    if (!on) return
    const now = new Set<string>()
    const down = (e: KeyboardEvent) => {
      e.preventDefault()
      now.add(e.code)
      setHeld([...now])
      setSeen((s) => (s.includes(e.code) ? s : [...s, e.code]))
      setMost((m) => Math.max(m, now.size))
    }
    const up = (e: KeyboardEvent) => {
      e.preventDefault()
      now.delete(e.code)
      setHeld([...now])
    }
    const clear = () => {
      now.clear()
      setHeld([])
    }
    addEventListener('keydown', down)
    addEventListener('keyup', up)
    addEventListener('blur', clear)
    return () => {
      removeEventListener('keydown', down)
      removeEventListener('keyup', up)
      removeEventListener('blur', clear)
    }
  }, [on])
  const known = KEYS.flat().filter(([code]) => seen.includes(code)).length
  return (
    <>
      <p>把每個鍵都按一遍，亮過的就是好的。也可以一次按很多個，看鍵盤最多認得幾個。手機要接外接鍵盤才有用。</p>
      <div className="kit-actions">
        <button
          type="button"
          onClick={(e) => {
            e.currentTarget.blur()
            setOn(!on)
            setHeld([])
          }}
        >
          {on ? '結束（用滑鼠按）' : '開始按'}
        </button>
        {seen.length > 0 && (
          <button type="button" className="secondary" onClick={() => (setSeen([]), setMost(0))}>
            重來
          </button>
        )}
      </div>
      <div className={`dc-keys${on ? ' on' : ''}`} aria-hidden="true">
        {KEYS.map((row, i) => (
          <div key={i}>
            {row.map(([code, label, size]) => (
              <span key={code} className={held.includes(code) ? 'held' : seen.includes(code) ? 'seen' : ''} style={{ flexGrow: size ?? 1 }}>
                {label}
              </span>
            ))}
          </div>
        ))}
      </div>
      <Stats
        items={[
          { label: '按過', value: `${known}／${TOTAL}` },
          { label: '同時最多', value: `${most} 個鍵` },
          { label: '最後按的', value: seen.at(-1) ?? '—' },
        ]}
      />
    </>
  )
}

// ---- 喇叭 ----

export function Speakers() {
  const [now, setNow] = useState('')
  useEffect(() => {
    if (!now) return
    const timer = setTimeout(() => setNow(''), now === 'sweep' ? 6000 : 1300)
    return () => clearTimeout(timer)
  }, [now])
  const play = (side: 'left' | 'right' | 'sweep') => {
    const a = audio()
    if (!a) return
    setNow(side)
    const t = a.ctx.currentTime + 0.03
    const pan = a.ctx.createStereoPanner()
    pan.connect(a.out)
    const osc = a.ctx.createOscillator()
    const gain = a.ctx.createGain()
    osc.connect(gain).connect(pan)
    osc.start(t)
    if (side === 'sweep') {
      osc.frequency.setValueAtTime(40, t)
      osc.frequency.exponentialRampToValueAtTime(12000, t + 5.8)
      gain.gain.setValueAtTime(0.0001, t)
      gain.gain.linearRampToValueAtTime(0.2, t + 0.1)
      gain.gain.setValueAtTime(0.2, t + 5.5)
      gain.gain.linearRampToValueAtTime(0.0001, t + 5.8)
      osc.stop(t + 5.9)
      return
    }
    pan.pan.value = side === 'left' ? -1 : 1
    // 左邊兩聲、右邊三聲，沒看畫面也分得出來
    const beeps = side === 'left' ? 2 : 3
    osc.frequency.value = side === 'left' ? 440 : 660
    gain.gain.setValueAtTime(0, t)
    for (let i = 0; i < beeps; i++) {
      gain.gain.setTargetAtTime(0.25, t + i * 0.35, 0.01)
      gain.gain.setTargetAtTime(0, t + i * 0.35 + 0.18, 0.03)
    }
    osc.stop(t + beeps * 0.35 + 0.3)
  }
  return (
    <>
      <p>左邊會叫兩聲、右邊會叫三聲。如果反了，就是耳機戴反或線接反了。滑音從很低到很高，中間忽然沒聲音或沙沙叫，喇叭可能破了。</p>
      <div className="dc-speakers">
        {(
          [
            ['left', '🔊 左邊'],
            ['right', '右邊 🔊'],
            ['sweep', '低音到高音'],
          ] as const
        ).map(([side, label]) => (
          <button key={side} type="button" className={now === side ? 'on' : 'secondary'} onClick={() => play(side)}>
            {label}
          </button>
        ))}
      </div>
    </>
  )
}

// ---- 麥克風 ----

export function Mic() {
  const [stream, setStream] = useState<MediaStream | null>(null)
  const [error, setError] = useState('')
  const [level, setLevel] = useState(0)
  const [peak, setPeak] = useState(0)
  const analyser = useRef<AnalyserNode | null>(null)
  useEffect(() => {
    const a = audio()
    if (!stream || !a) return
    const source = a.ctx.createMediaStreamSource(stream)
    const node = a.ctx.createAnalyser()
    node.fftSize = 1024
    source.connect(node)
    analyser.current = node
    return () => {
      analyser.current = null
      source.disconnect()
      stream.getTracks().forEach((t) => t.stop())
    }
  }, [stream])
  useFrame(() => {
    const node = analyser.current
    if (!node) return
    const data = new Float32Array(node.fftSize)
    node.getFloatTimeDomainData(data)
    const db = 20 * Math.log10(Math.sqrt(data.reduce((s, v) => s + v * v, 0) / data.length) + 1e-6)
    const v = Math.max(0, Math.min(1, (db + 62) / 56))
    setLevel((old) => Math.max(v, old * 0.9))
    setPeak((p) => Math.max(p, v))
  }, !!stream)
  const start = async () => {
    setError('')
    setPeak(0)
    try {
      setStream(await navigator.mediaDevices.getUserMedia({ audio: true }))
    } catch {
      setError('沒有拿到麥克風。可能是你按了不允許，或是沒有接麥克風。')
    }
  }
  return (
    <>
      <p>對著麥克風講話，格子會跳就代表收得到音。聲音只在這一頁裡算大小，不會錄下來。</p>
      <div className="dc-meter" role="meter" aria-label="音量" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(level * 100)}>
        {Array.from({ length: 24 }, (_, i) => (
          <i key={i} className={`${i < level * 24 ? 'on' : ''}${i > 19 ? ' hot' : ''}${Math.floor(peak * 23.9) === i && peak > 0 ? ' peak' : ''}`} />
        ))}
      </div>
      {error && <p className="error">{error}</p>}
      <div className="kit-actions">
        {stream ? (
          <button type="button" className="secondary" onClick={() => (setStream(null), setLevel(0))}>
            關掉麥克風
          </button>
        ) : (
          <button type="button" onClick={() => void start()}>
            打開麥克風
          </button>
        )}
        {stream && <span role="status">{peak > 0.35 ? '聽得到你' : '好安靜，說句話吧'}</span>}
      </div>
    </>
  )
}

// ---- 滑鼠 ----

const BUTTONS = ['左鍵', '中鍵', '右鍵', '上一頁鍵', '下一頁鍵']
export function Mouse() {
  const [log, setLog] = useState<{ button: number; gap: number | null }[]>([])
  const [wheel, setWheel] = useState({ up: 0, down: 0 })
  const last = useRef<Record<number, number>>({})
  const pad = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = pad.current
    if (!el) return
    // React 的 onWheel 不能取消捲動，要自己掛
    const turn = (e: WheelEvent) => {
      e.preventDefault()
      setWheel((w) => (e.deltaY < 0 ? { ...w, up: w.up + 1 } : { ...w, down: w.down + 1 }))
    }
    el.addEventListener('wheel', turn, { passive: false })
    return () => el.removeEventListener('wheel', turn)
  }, [])
  const bad = log.filter((c) => c.gap !== null && c.gap < 60).length
  return (
    <>
      <p>滑鼠最常見的病是「連點」：明明只按一下，卻變成兩下。在下面一下一下慢慢點二十次，如果出現不到 0.06 秒的間隔，就是微動開關老了。</p>
      <div
        ref={pad}
        className="dc-pad"
        role="application"
        aria-label="在這裡點滑鼠"
        onPointerDown={(e) => {
          e.preventDefault()
          const t = performance.now()
          const before = last.current[e.button]
          last.current[e.button] = t
          setLog((l) => [{ button: e.button, gap: before === undefined ? null : t - before }, ...l].slice(0, 60))
        }}
        onContextMenu={(e) => e.preventDefault()}
        onAuxClick={(e) => e.preventDefault()}
      >
        {log.length === 0 ? '在這裡點一點、滾一滾' : log.slice(0, 5).map((c, i) => (
          <span key={log.length - i} className={c.gap !== null && c.gap < 60 ? 'bad' : ''}>
            {BUTTONS[c.button] ?? `第 ${c.button} 鍵`}
            {c.gap !== null && c.gap < 3000 && `，隔 ${(c.gap / 1000).toFixed(3)} 秒`}
          </span>
        ))}
      </div>
      <Stats
        items={[
          { label: '點了', value: `${log.length} 下` },
          { label: '可疑的連點', value: `${bad} 次`, hint: log.length < 20 ? '點滿 20 下比較準' : bad ? '該換滑鼠了' : '很健康' },
          { label: '滾輪', value: `↑${wheel.up} ↓${wheel.down}`, hint: '一直往上滾卻出現 ↓，就是滾輪髒了' },
        ]}
      />
    </>
  )
}

// ---- 更新率 ----

export function Refresh() {
  const ref = useRef<HTMLCanvasElement>(null)
  const gaps = useRef<number[]>([])
  const last = useRef(0)
  const [hz, setHz] = useState(0)
  const xs = useRef([0, 0, 0])
  useFrame((_, t) => {
    const now = performance.now()
    if (last.current) gaps.current.push(now - last.current)
    last.current = now
    if (gaps.current.length >= 60) {
      const sorted = gaps.current.toSorted((a, b) => a - b)
      setHz(1000 / sorted[30])
      gaps.current = gaps.current.slice(20)
    }
    const canvas = ref.current
    if (!canvas?.clientWidth) return
    const [w, h] = [canvas.clientWidth, canvas.clientHeight]
    const ctx = fitCanvas(canvas, w, h)
    ctx.clearRect(0, 0, w, h)
    ctx.font = `14px ${cssColor('--sans')}`
    ctx.textBaseline = 'middle'
    ;[0, 30, 12].forEach((fps, i) => {
      // 三顆球走一樣快，只有更新的次數不同
      const at = fps ? Math.floor(t * fps) / fps : t
      const y = (h / 3) * (i + 0.5)
      xs.current[i] = 20 + ((at * 260) % (w - 40))
      ctx.fillStyle = cssColor('--accent')
      ctx.beginPath()
      ctx.arc(xs.current[i], y, 13, 0, 7)
      ctx.fill()
      ctx.fillStyle = cssColor('--text')
      ctx.fillText(fps ? `每秒 ${fps} 次` : '你的螢幕', 8, y - 22)
    })
  })
  const known = [24, 30, 48, 50, 60, 72, 75, 90, 100, 120, 144, 165, 180, 240, 360].reduce((a, b) => (Math.abs(b - hz) < Math.abs(a - hz) ? b : a))
  return (
    <>
      <p>畫面一秒更新幾次。買了高更新率的螢幕卻只有 60，多半是忘了在系統設定裡打開。</p>
      <p className="kit-hero dc-hz">{hz ? `${known} Hz` : '量測中'}</p>
      <p className="muted">{hz ? `實際量到每秒 ${hz.toFixed(1)} 次。開了省電模式會變低。` : '請等一秒'}</p>
      <canvas ref={ref} className="dc-balls" aria-hidden="true" />
    </>
  )
}

// ---- 擦螢幕 ----

const HOLD = 1.6
export function Wipe() {
  const [open, setOpen] = useState(false)
  return (
    <>
      <p>整個畫面變黑，灰塵和指紋一清二楚，而且怎麼按、怎麼抹都不會有反應，鍵盤也一起鎖住，擦的時候不會不小心傳訊息給主管。</p>
      <button type="button" onClick={() => setOpen(true)}>
        開始擦
      </button>
      {open && (
        <Fullscreen label="擦螢幕模式" className="dc-wipe" onClose={() => setOpen(false)}>
          <WipeScreen onDone={() => setOpen(false)} />
        </Fullscreen>
      )}
    </>
  )
}
function WipeScreen({ onDone }: { onDone: () => void }) {
  const holding = useRef(false)
  const [p, setP] = useState(0)
  useEffect(() => {
    const stop = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') e.preventDefault()
    }
    addEventListener('keydown', stop, true)
    return () => removeEventListener('keydown', stop, true)
  }, [])
  useFrame((dt) => {
    const next = holding.current ? p + dt / HOLD : Math.max(0, p - dt * 2)
    if (next !== p) setP(next)
    if (next >= 1) onDone()
  })
  const release = () => (holding.current = false)
  return (
    <button type="button" className="dc-hold" style={{ '--p': p } as React.CSSProperties} onPointerDown={() => (holding.current = true)} onPointerUp={release} onPointerLeave={release} onPointerCancel={release} onContextMenu={(e) => e.preventDefault()}>
      擦好了，按住兩秒離開
    </button>
  )
}

// ---- 水平 ----

type Orient = typeof DeviceOrientationEvent & { requestPermission?: () => Promise<string> }
export function Level() {
  const [tilt, setTilt] = useState<{ x: number; y: number } | null>(null)
  const [on, setOn] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    if (!on) return
    let got = false
    const move = (e: DeviceOrientationEvent) => {
      if (e.beta === null || e.gamma === null) return
      got = true
      setTilt({ x: e.gamma, y: e.beta })
    }
    addEventListener('deviceorientation', move)
    const timer = setTimeout(() => {
      if (!got) setError('讀不到方向感測器。電腦通常沒有，請用手機開這一頁。')
    }, 1500)
    return () => {
      clearTimeout(timer)
      removeEventListener('deviceorientation', move)
    }
  }, [on])
  const start = async () => {
    setError('')
    // iPhone 要先問使用者
    const ask = (window.DeviceOrientationEvent as Orient | undefined)?.requestPermission
    if (ask && (await ask().catch(() => 'denied')) !== 'granted') return setError('你沒有允許使用動作感測器。')
    setOn(true)
  }
  const off = tilt ? Math.hypot(tilt.x, tilt.y) : 0
  const clamp = (v: number) => Math.max(-1, Math.min(1, v / 20)) * 36
  return (
    <>
      <p>把手機平放在桌上，看看桌子有沒有歪。泡泡會往高的那一邊跑。</p>
      <div className={`dc-level${tilt && off < 1 ? ' flat' : ''}`} role="img" aria-label={tilt ? `傾斜 ${off.toFixed(1)} 度` : '還沒開始'}>
        <i style={{ transform: tilt ? `translate(${clamp(-tilt.x)}cqw, ${clamp(-tilt.y)}cqw)` : undefined }} />
      </div>
      {tilt && <p role="status">{off < 1 ? '很平！' : `歪了 ${off.toFixed(1)} 度`}</p>}
      {error && <p className="error">{error}</p>}
      {!on && (
        <button type="button" onClick={() => void start()}>
          開始量
        </button>
      )}
    </>
  )
}
