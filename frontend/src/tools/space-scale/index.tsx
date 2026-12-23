import { useRef, useState } from 'react'
import { Range } from '../image-kit/controls'
import { tone } from '../kit/audio'
import { fitCanvas, useFrame } from '../kit/canvas'
import { isCount, useStored } from '../kit/store'
import { Chips, Stats } from '../kit/ui'
import { airTime, EARTH, flysAway, heightOn, JUMP, kg, like, metres, WORLDS, type World } from './worlds'
import './space-scale.css'

export default function SpaceScale() {
  const [weight, setWeight] = useStored('tools:space-scale:weight', 60, isCount)
  const [age, setAge] = useStored('tools:space-scale:age', 25, isCount)
  const [id, setId] = useState('moon')
  const world = WORLDS.find((w) => w.id === id)!
  const there = (weight * world.g) / EARTH
  const years = world.year ? (age * 365.25) / world.year : null
  const away = flysAway(world)

  return (
    <div className="kit">
      <Chips label="要去哪裡" value={id} options={WORLDS.map((w) => ({ value: w.id, label: `${w.icon} ${w.name}` }))} onPick={setId} />
      <div className="kit-split">
        <div className="kit-col">
          <Scene key={id} world={world} reading={kg(there)} />
          <p>{world.note}</p>
          {world.ground && <p className="muted">⚠️ {world.ground}</p>}
        </div>
        <div className="kit-col">
          <div className="space-scale">
            <span>體重計顯示</span>
            <strong>{kg(there)}</strong>
            <span>大約是{like(there)}</span>
          </div>
          <Range label="在地球的體重" value={weight} min={3} max={200} onChange={setWeight} display={`${weight} 公斤`} />
          <Range label="在地球的年齡" value={age} min={1} max={100} onChange={setAge} display={`${age} 歲`} />
          <Stats
            items={[
              { label: '跳得多高', value: away ? '回不來了' : metres(heightOn(world)), hint: away ? '一跳就飛出去' : '地球上是 45 公分' },
              { label: '騰空多久', value: away ? '永遠' : airTime(world) < 0.001 ? '一瞬間' : `${airTime(world).toFixed(airTime(world) < 1 ? 2 : 1)} 秒` },
              ...(years !== null ? [{ label: '在這裡幾歲', value: `${years.toFixed(years < 10 ? 2 : 0)} 歲` }] : []),
            ]}
          />
        </div>
      </div>
      <section>
        <h2>全部的體重計</h2>
        <table className="responsive space-table">
          <thead>
            <tr>
              <th>地方</th>
              <th>體重</th>
              <th>大約是</th>
              <th>跳多高</th>
            </tr>
          </thead>
          <tbody>
            {[...WORLDS]
              .sort((a, b) => a.g - b.g)
              .map((w) => (
                <tr key={w.id} className={w.id === id ? 'here' : undefined}>
                  <td data-label="地方">
                    {w.icon} {w.name}
                  </td>
                  <td data-label="體重">{kg((weight * w.g) / EARTH)}</td>
                  <td data-label="大約是">{like((weight * w.g) / EARTH)}</td>
                  <td data-label="跳多高">{flysAway(w) ? '回不來了' : metres(heightOn(w))}</td>
                </tr>
              ))}
          </tbody>
        </table>
      </section>
      <p className="muted kit-notes">體重計量的是「你有多用力壓它」，所以會跟著重力變；你身上的東西一點都沒有少。在國際太空站上體重計會顯示零，不是因為沒有重力，是因為你跟體重計一起在往下掉。</p>
    </div>
  )
}

const VIEW = 4

/** 照真實的重力跳：高度、快慢都沒有誇大。畫面高 4 公尺 */
function Scene({ world, reading }: { world: World; reading: string }) {
  const ref = useRef<HTMLCanvasElement>(null)
  /** 起跳後幾秒；null 是站在地上 */
  const jump = useRef<number | null>(null)
  const rest = useRef(0.5)

  const start = () => {
    if (jump.current !== null) return
    jump.current = 0
    tone({ freq: 220, to: 440, release: 0.14, volume: 0.14, type: 'triangle' })
  }

  useFrame((dt) => {
    const canvas = ref.current
    if (!canvas || !canvas.clientWidth) return
    const w = canvas.clientWidth
    const h = canvas.clientHeight
    const ctx = fitCanvas(canvas, w, h)
    let up = 0
    if (jump.current === null) {
      rest.current -= dt
      if (rest.current < 0) jump.current = 0
    } else {
      jump.current += dt
      const t = jump.current
      up = JUMP * t - 0.5 * world.g * t * t
      if (up < 0) {
        up = 0
        jump.current = null
        rest.current = 1.2
      } else if (flysAway(world) && up > VIEW * 1.6) {
        jump.current = null
        rest.current = 2.5
      }
    }
    const floor = h * 0.86
    const metre = floor / VIEW
    const sky = ctx.createLinearGradient(0, 0, 0, floor)
    sky.addColorStop(0, world.sky[0])
    sky.addColorStop(1, world.sky[1])
    ctx.fillStyle = sky
    ctx.fillRect(0, 0, w, h)
    // 星星：位置固定，用號碼算
    ctx.fillStyle = '#ffffff'
    for (let i = 0; i < 46; i++) {
      ctx.globalAlpha = 0.2 + ((i * 37) % 50) / 90
      ctx.fillRect(((i * 97.3) % 100) * 0.01 * w, ((i * 53.7) % 82) * 0.01 * h, 1.6, 1.6)
    }
    ctx.globalAlpha = 1
    ctx.fillStyle = world.soil
    ctx.fillRect(0, floor, w, h - floor)
    // 高度尺
    ctx.fillStyle = 'rgba(255,255,255,0.75)'
    ctx.font = '12px sans-serif'
    ctx.textBaseline = 'middle'
    ctx.textAlign = 'left'
    for (let m = 1; m < VIEW; m++) {
      ctx.fillRect(0, floor - m * metre, 12, 1.5)
      ctx.fillText(`${m} 公尺`, 17, floor - m * metre)
    }
    const x = w / 2
    ctx.textAlign = 'center'
    // 體重計
    ctx.fillStyle = '#eef1f4'
    ctx.beginPath()
    ctx.roundRect(x - 46, floor - 9, 92, 13, 4)
    ctx.fill()
    ctx.fillStyle = '#14181d'
    ctx.beginPath()
    ctx.roundRect(x - 62, floor + 10, 124, 24, 6)
    ctx.fill()
    ctx.fillStyle = '#ff6b5e'
    ctx.font = '700 14px monospace'
    ctx.fillText(up > 0.01 ? '0.0' : reading, x, floor + 22.5)
    // 人：1.7 公尺高。重力太大就站不住
    const size = metre * 1.5
    const squash = world.g > 1e5 ? 0.03 : world.g > 100 ? 0.45 : 1
    ctx.save()
    ctx.translate(x, floor - 9 - up * metre)
    ctx.scale(squash < 1 ? 1.5 : 1, squash)
    ctx.font = `${size}px sans-serif`
    ctx.textBaseline = 'alphabetic'
    ctx.fillText('🧑‍🚀', 0, -size * 0.1)
    ctx.restore()
    // 跳出畫面了，告訴你現在多高
    if (up > VIEW - 1) {
      ctx.fillStyle = '#ffffff'
      ctx.font = '600 16px sans-serif'
      ctx.textBaseline = 'top'
      ctx.fillText(`↑ ${up.toFixed(1)} 公尺`, x, 14)
    }
  })

  return (
    <div className="space-scene">
      <canvas ref={ref} role="img" aria-label={`太空人在${world.name}上跳`} />
      <button type="button" className="secondary" onClick={start}>
        跳！
      </button>
    </div>
  )
}
