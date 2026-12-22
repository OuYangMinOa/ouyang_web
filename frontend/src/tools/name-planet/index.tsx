import { useEffect, useMemo, useRef, useState } from 'react'
import { cssColor, newCanvas, reducedMotion } from '../kit/canvas'
import { CopyButton, ImageButtons } from '../kit/ui'
import { createRenderer, planetOf, type Planet } from './planet'
import './name-planet.css'

export default function NamePlanet() {
  const [name, setName] = useState('')
  const shown = name.trim() || '歐陽天地'
  const planet = useMemo(() => planetOf(shown), [shown])
  const holderRef = useRef<HTMLDivElement>(null)
  const latest = useRef(planet)
  const [state, setState] = useState<'wait' | 'ready' | 'failed'>('wait')
  useEffect(() => {
    latest.current = planet
  }, [planet])

  useEffect(() => {
    // 畫布自己建立、離開時整個丟掉：WebGL 的 context 釋放後，同一個畫布不能再拿一次
    const canvas = document.createElement('canvas')
    const renderer = createRenderer(canvas)
    let raf = 0
    if (!renderer) {
      raf = requestAnimationFrame(() => setState('failed'))
      return () => cancelAnimationFrame(raf)
    }
    holderRef.current!.append(canvas)
    const still = reducedMotion()
    let t = 20
    let last = performance.now()
    const observer = new ResizeObserver(() => {
      const dpr = Math.min(1.5, window.devicePixelRatio || 1)
      canvas.width = Math.round(canvas.clientWidth * dpr)
      canvas.height = Math.round(canvas.clientHeight * dpr)
    })
    observer.observe(canvas)
    const frame = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000)
      last = now
      if (!still) t += dt
      const current = renderer.state()
      setState(current)
      if (current === 'failed') return
      if (current === 'ready' && canvas.width > 0) renderer.draw(latest.current.look, t)
      raf = requestAnimationFrame(frame)
    }
    raf = requestAnimationFrame(frame)
    return () => {
      cancelAnimationFrame(raf)
      observer.disconnect()
      renderer.dispose()
      canvas.remove()
    }
  }, [])

  return (
    <div className="kit">
      <label>
        輸入一個名字，看看宇宙裡叫這個名字的星球
        <input value={name} maxLength={20} placeholder="你的名字、貓的名字、公司的名字" onChange={(e) => setName(e.target.value)} />
      </label>
      <div className="planet">
        <div className="planet-sky" ref={holderRef} role="img" aria-label={`${shown}星，一顆${planet.kind}`}>
          {state === 'failed' && <p>瀏覽器不支援 WebGL，看不到星球，但它真的在那裡。</p>}
          {state === 'wait' && <p className="planet-wait">望遠鏡對焦中…</p>}
        </div>
        <div className="planet-info">
          <h2>
            {shown}星 <span className="chip subtle">{planet.icon} {planet.kind}</span>
          </h2>
          <p>「{planet.slogan}」</p>
          <dl>
            {planet.facts.map((f) => (
              <div key={f.label}>
                <dt>{f.label}</dt>
                <dd>{f.value}</dd>
              </div>
            ))}
          </dl>
        </div>
      </div>
      <ImageButtons render={() => card(shown, planet)} name={`${shown}星`} disabled={state !== 'ready'}>
        <CopyButton text={`【${shown}星】${planet.icon}${planet.kind}\n${planet.facts.map((f) => `${f.label}：${f.value}`).join('\n')}\n「${planet.slogan}」`} label="複製文字" />
      </ImageButtons>
      <p className="muted kit-notes">同一個名字永遠是同一顆星球，差一個字就在宇宙的另一邊。星球是當場算出來的，名字不會傳出去。</p>
    </div>
  )
}

/** 明信片：上面是星球、下面是資料 */
function card(name: string, planet: Planet): HTMLCanvasElement {
  const W = 1080
  const H = 1410
  const { canvas, ctx } = newCanvas(W, H)
  const sans = cssColor('--sans')
  // 螢幕上的畫布可能很小，另外畫一張大的
  const big = document.createElement('canvas')
  big.width = W
  big.height = 810
  const renderer = createRenderer(big)
  if (renderer?.state(true) === 'ready') renderer.draw(planet.look, 20)
  ctx.drawImage(big, 0, 0)
  renderer?.dispose()
  ctx.fillStyle = cssColor('--ww-night')
  ctx.fillRect(0, 810, W, H - 810)
  ctx.fillStyle = cssColor('--ww-night-text-h')
  ctx.textBaseline = 'middle'
  ctx.font = `700 64px ${sans}`
  ctx.fillText(`${name}星`, 70, 890, W - 420)
  ctx.textAlign = 'right'
  ctx.font = `400 36px ${sans}`
  ctx.fillText(`${planet.icon} ${planet.kind}`, W - 70, 890)
  ctx.textAlign = 'left'
  ctx.fillStyle = cssColor('--ww-moon')
  ctx.font = `400 32px ${sans}`
  ctx.fillText(`「${planet.slogan}」`, 60, 960, W - 120)
  planet.facts.forEach((f, i) => {
    const wide = i >= 6
    const x = wide ? 70 : 70 + (i % 3) * 320
    const y = wide ? 1146 + (i - 6) * 48 : 1030 + Math.floor(i / 3) * 52
    ctx.fillStyle = cssColor('--ww-night-text')
    ctx.font = `400 27px ${sans}`
    ctx.fillText(f.label, x, y)
    ctx.fillStyle = cssColor('--ww-night-text-h')
    ctx.fillText(f.value, x + (wide ? 150 : 74), y, wide ? W - 290 : 236)
  })
  ctx.globalAlpha = 0.5
  ctx.font = `400 24px ${sans}`
  ctx.textAlign = 'center'
  ctx.fillText('ouyang.app/tools/name-planet', W / 2, H - 42)
  return canvas
}
