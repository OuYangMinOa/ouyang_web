import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { Range } from '../image-kit/controls'
import { downloadBlob } from '../image-kit/files'
import { audio, toWav } from '../kit/audio'
import { freshRng } from '../kit/random'
import { Chips, CopyButton } from '../kit/ui'
import { decodeSong, DRUMS, EMPTY, encodeSong, isOn, NOTES, paint, playStep, PRESETS, randomSong, renderSong, ROWS, SCALES, STEPS, stepSeconds, VOICES, type Song } from './song'
import './music-grid.css'

const fromLink = () => decodeSong(location.hash.slice(1))

export default function MusicGrid() {
  const [song, setSong] = useState<Song>(() => fromLink() ?? PRESETS[0].song)
  const [playing, setPlaying] = useState(false)
  const [now, setNow] = useState(-1)
  /** 手機一次只顯示一半 */
  const [half, setHalf] = useState(0)
  const [busy, setBusy] = useState(false)
  const latest = useRef(song)
  /** 按住拖過去的時候，是在點亮還是擦掉；last 是剛剛經過的格子 */
  const stroke = useRef<{ on: boolean; last: string } | null>(null)
  useEffect(() => {
    latest.current = song
  })

  // 打開別人傳來的連結
  useEffect(() => {
    const change = () => {
      const s = fromLink()
      if (s) setSong(s)
    }
    window.addEventListener('hashchange', change)
    return () => window.removeEventListener('hashchange', change)
  }, [])

  useEffect(() => {
    if (!playing) return
    const a = audio()
    if (!a) return
    let step = 0
    let at = a.ctx.currentTime + 0.08
    const queue: { step: number; at: number }[] = []
    // 計時器不準，所以每次先把接下來 0.15 秒要彈的排進去
    const timer = setInterval(() => {
      while (at < a.ctx.currentTime + 0.15) {
        playStep(a.ctx, a.out, latest.current, step, at)
        queue.push({ step, at })
        at += stepSeconds(latest.current)
        step = (step + 1) % STEPS
      }
    }, 25)
    let raf = requestAnimationFrame(function show() {
      let due: number | null = null
      while (queue.length && queue[0].at <= a.ctx.currentTime) due = queue.shift()!.step
      if (due !== null) setNow(due)
      raf = requestAnimationFrame(show)
    })
    return () => {
      clearInterval(timer)
      cancelAnimationFrame(raf)
      setNow(-1)
    }
  }, [playing])

  /** 按下去先聽一下是什麼聲音 */
  function preview(next: Song, row: number, step: number) {
    const a = audio()
    if (a && !playing) playStep(a.ctx, a.out, { ...next, rows: next.rows.map((_, r) => (r === row ? 0xffff : 0)) }, step, a.ctx.currentTime + 0.01)
  }
  function set(row: number, step: number, on: boolean) {
    if (isOn(song, row, step) === on) return
    const next = paint(latest.current, row, step, on)
    latest.current = next
    setSong(next)
    if (on) preview(next, row, step)
  }

  const cellAt = (e: PointerEvent) => {
    const el = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>('[data-cell]')
    return el?.dataset.cell
  }
  const down = (e: PointerEvent) => {
    const id = cellAt(e)
    if (!id || e.button > 0) return
    const [row, step] = id.split(',').map(Number)
    const on = !isOn(song, row, step)
    stroke.current = { on, last: id }
    set(row, step, on)
  }
  const move = (e: PointerEvent) => {
    const s = stroke.current
    const id = s && cellAt(e)
    if (!s || !id || id === s.last) return
    s.last = id
    const [row, step] = id.split(',').map(Number)
    set(row, step, s.on)
  }

  const load = (next: Song) => {
    setSong(next)
    setHalf(0)
  }
  const link = () => `${location.origin}/tools/music-grid#${encodeSong(song)}`
  const scale = SCALES[song.scale]
  const isEmpty = song.rows.every((r) => !r)

  return (
    <div className="kit">
      <div className="kit-actions">
        <button type="button" aria-pressed={playing} onClick={() => setPlaying(!playing)}>
          {playing ? '⏹ 停' : '▶ 播放'}
        </button>
        <button type="button" className="secondary" onClick={() => load(randomSong(freshRng()))}>
          🎲 亂編一首
        </button>
        <button type="button" className="secondary" disabled={isEmpty} onClick={() => load({ ...song, rows: EMPTY.rows })}>
          清空
        </button>
      </div>
      <Chips label="範例" options={PRESETS.map((p) => ({ value: p.name, label: p.name }))} onPick={(name) => load(PRESETS.find((p) => p.name === name)!.song)} />

      <div className="music-halves" role="group" aria-label="看哪一半">
        {[0, 1].map((h) => (
          <button key={h} type="button" className={`${half === h ? 'active' : ''} ${now >= 0 && Math.floor(now / 8) === h ? 'now' : ''}`} aria-pressed={half === h} onClick={() => setHalf(h)}>
            {h ? '後半 9～16' : '前半 1～8'}
          </button>
        ))}
      </div>
      <div className="music-grid" onPointerDown={down} onPointerMove={move} onPointerUp={() => (stroke.current = null)} onPointerCancel={() => (stroke.current = null)} onPointerLeave={() => (stroke.current = null)}>
        {[0, 1].map((h) => (
          <div key={h} className={half === h ? 'music-half on' : 'music-half'}>
            {Array.from({ length: ROWS }, (_, row) =>
              Array.from({ length: STEPS / 2 }, (_, k) => {
                const step = h * 8 + k
                const on = isOn(song, row, step)
                const name = row < NOTES ? `第 ${NOTES - row} 個音` : DRUMS[row - NOTES]
                return (
                  <button
                    key={`${row},${step}`}
                    type="button"
                    data-cell={`${row},${step}`}
                    className={`music-cell${on ? ' on' : ''}${step === now ? ' now' : ''}${k % 4 === 0 ? ' beat' : ''}${row >= NOTES ? ' drum' : ''}${row === NOTES ? ' first' : ''}`}
                    style={{ '--c': `var(--lot-${(row % 10) + 1})` } as React.CSSProperties}
                    aria-pressed={on}
                    aria-label={`第 ${step + 1} 格，${name}`}
                    // 滑鼠和手指在外層處理（才能拖過去連續點），這裡只管鍵盤
                    onClick={(e) => e.detail === 0 && set(row, step, !on)}
                  />
                )
              }),
            )}
          </div>
        ))}
      </div>

      <div className="kit-split even">
        <div className="kit-col">
          <Range label="速度" value={song.bpm} min={50} max={220} step={2} onChange={(bpm) => setSong({ ...song, bpm })} display={`${song.bpm} BPM`} />
          <div className="music-pick">
            <span className="muted">音色</span>
            <Chips label="音色" value={VOICES[song.voice].id} options={VOICES.map((v) => ({ value: v.id, label: v.name }))} onPick={(id) => setSong({ ...song, voice: VOICES.findIndex((v) => v.id === id) })} />
          </div>
        </div>
        <div className="kit-col">
          <div className="music-pick">
            <span className="muted">音階：{scale.note}</span>
            <Chips label="音階" value={scale.id} options={SCALES.map((s) => ({ value: s.id, label: s.name }))} onPick={(id) => setSong({ ...song, scale: SCALES.findIndex((s) => s.id === id) })} />
          </div>
          <div className="kit-actions">
            <CopyButton text={link} label="複製這首的連結" disabled={isEmpty} />
            <button
              type="button"
              className="secondary"
              disabled={isEmpty || busy}
              onClick={() => {
                setBusy(true)
                void renderSong(song, 4)
                  .then((b) => downloadBlob(toWav(b), '音樂格子.wav'))
                  .finally(() => setBusy(false))
              }}
            >
              {busy ? '輸出中…' : '下載 WAV'}
            </button>
          </div>
        </div>
      </div>
      <p className="muted kit-notes">點一格就是一個音，按住拖過去可以連續點。上面八列由高音到低音，最下面三列是{DRUMS.join('、')}。整首歌都寫在連結裡，傳給朋友打開就能聽，不用存檔。</p>
    </div>
  )
}
