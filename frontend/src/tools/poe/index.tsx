import { useEffect, useRef, useState } from 'react'
import { hiss, tone } from '../kit/audio'
import { reducedMotion } from '../kit/canvas'
import { Check, CopyButton, ImageButtons, Stats, Tabs } from '../kit/ui'
import { freshRng } from '../kit/random'
import { isBool, oneOf, useStored } from '../kit/store'
import { drawLot } from './draw'
import { LOTS, LUCK_NAMES, type Lot } from './lots'
import './poe.css'

/** 平面朝上是陽、凸面朝上是陰；一陽一陰是聖筊 */
type Face = 'flat' | 'round' | 'stand'
type Outcome = 'holy' | 'laugh' | 'no' | 'stand'

const OUTCOMES: Record<Outcome, { name: string; text: string }> = {
  holy: { name: '聖筊', text: '一正一反，神明說好。' },
  laugh: { name: '笑筊', text: '兩面都是平的，神明在笑。可能是你問得不清楚，或是答案你早就知道了。' },
  no: { name: '陰筊', text: '兩面都是凸的，神明說不行。換個問法，或是換個念頭。' },
  stand: { name: '立筊！', text: '筊杯立起來了！這種事一輩子遇不到幾次，建議拍照留念。' },
}
/** 立筊的機率：真的很難，但是給大家一點盼望 */
const STAND_CHANCE = 1 / 500

type Record_ = { holy: number; laugh: number; no: number; stand: number; streak: number; best: number }
const EMPTY: Record_ = { holy: 0, laugh: 0, no: 0, stand: 0, streak: 0, best: 0 }
const isRecord = (v: unknown): v is Record_ => typeof v === 'object' && v !== null && Object.keys(EMPTY).every((k) => typeof (v as Record<string, unknown>)[k] === 'number')

const MODES = [
  { value: 'poe', label: '擲筊', icon: '🥟' },
  { value: 'lot', label: '求籤', icon: '🏮' },
] as const
type Mode = (typeof MODES)[number]['value']

type Throw = { faces: [Face, Face]; outcome: Outcome; id: number }

function throwBlocks(id: number): Throw {
  const rng = freshRng()
  if (rng.chance(STAND_CHANCE)) return { faces: ['stand', rng.chance(0.5) ? 'flat' : 'round'], outcome: 'stand', id }
  const faces: [Face, Face] = [rng.chance(0.5) ? 'flat' : 'round', rng.chance(0.5) ? 'flat' : 'round']
  return { faces, outcome: faces[0] !== faces[1] ? 'holy' : faces[0] === 'flat' ? 'laugh' : 'no', id }
}

export default function Poe() {
  const [mode, setMode] = useStored<Mode>('tools:poe:mode', 'poe', oneOf(MODES.map((m) => m.value)))
  return (
    <div className="kit">
      <Tabs label="模式" value={mode} options={MODES} onChange={setMode} />
      {mode === 'poe' ? <PoeGame /> : <DrawLot />}
      <p className="muted kit-notes">
        結果由瀏覽器的亂數決定，神明有沒有在看不保證。真正重要的決定，請找人商量。六十甲子籤是台灣廟宇最常見的一套籤詩，解釋是這個網站自己寫的。
      </p>
    </div>
  )
}

function PoeGame() {
  const [record, setRecord] = useStored('tools:poe:record', EMPTY, isRecord)
  const [question, setQuestion] = useState('')
  const [current, setCurrent] = useState<Throw | null>(null)
  const [done, setDone] = useState(false)
  const total = record.holy + record.laugh + record.no + record.stand

  function landed(result: Throw) {
    setDone(true)
    setRecord((r) => {
      const good = result.outcome === 'holy' || result.outcome === 'stand'
      const streak = good ? r.streak + 1 : 0
      return { ...r, [result.outcome]: r[result.outcome] + 1, streak, best: Math.max(r.best, streak) }
    })
  }

  return (
    <>
      <label>
        心裡想著一件「可以或不可以」的事（可以不寫）
        <input value={question} maxLength={60} placeholder="例如：今天可以吃消夜嗎？" onChange={(e) => setQuestion(e.target.value)} />
      </label>
      <Blocks throwing={current} onLand={landed} />
      <div className="poe-result" role="status">
        {current && done ? (
          <>
            <strong>{OUTCOMES[current.outcome].name}</strong>
            <span>{OUTCOMES[current.outcome].text}</span>
          </>
        ) : (
          <span className="muted">{current ? '……' : '雙手合十，誠心誠意，然後丟出去。'}</span>
        )}
      </div>
      <div className="kit-actions poe-actions">
        <button
          type="button"
          disabled={!!current && !done}
          onClick={() => {
            setDone(false)
            setCurrent(throwBlocks((current?.id ?? 0) + 1))
          }}
        >
          擲筊
        </button>
        {current && done && question.trim() && <CopyButton text={`我問：${question.trim()}\n神明給了我一個${OUTCOMES[current.outcome].name}。${OUTCOMES[current.outcome].text}`} label="複製結果" />}
      </div>
      {total > 0 && (
        <>
          <Stats
            items={[
              { label: '聖筊', value: record.holy, hint: `${((record.holy / total) * 100).toFixed(0)}%（理論值 50%）` },
              { label: '笑筊', value: record.laugh },
              { label: '陰筊', value: record.no },
              { label: '目前連續聖筊', value: record.streak, hint: `最高紀錄 ${record.best} 次` },
              ...(record.stand ? [{ label: '立筊', value: record.stand, hint: '真的假的' }] : []),
            ]}
          />
          <p className="muted kit-notes">
            廟會的擲筊大賽比的就是連續聖筊。連續 {Math.max(record.best, 5)} 次的機率是 {`1/${2 ** Math.max(record.best, 5)}`}。{' '}
            <button type="button" className="link" onClick={() => setRecord(EMPTY)}>
              清除紀錄
            </button>
          </p>
        </>
      )}
    </>
  )
}

const DURATION = 1100

/** 兩個筊杯；throwing 換成新的一次就丟出去，落地後呼叫 onLand */
function Blocks({ throwing, onLand }: { throwing: Throw | null; onLand: (t: Throw) => void }) {
  const refs = [useRef<HTMLDivElement>(null), useRef<HTMLDivElement>(null)]
  const land = useRef(onLand)
  useEffect(() => {
    land.current = onLand
  })

  useEffect(() => {
    if (!throwing) return
    const rng = freshRng()
    const quick = reducedMotion()
    const animations = throwing.faces.map((face, i) => {
      const el = refs[i].current!
      const turns = 3 + rng.int(3)
      const flip = turns * 360 + (face === 'round' ? 180 : face === 'stand' ? 90 : 0)
      const x = (i === 0 ? -1 : 1) * rng.range(24, 40)
      const y = rng.range(-10, 14)
      const spin = rng.range(-38, 38)
      const at = (px: number, py: number, scale: number, rx: number, rz: number) => `translate(${px}%, ${py}%) scale(${scale}) rotateZ(${rz}deg) rotateX(${rx}deg)`
      return el.animate(
        [
          { transform: at(i ? 30 : -30, 40, 1, 0, 0), easing: 'cubic-bezier(.2,.7,.5,1)' },
          { transform: at(x * 0.7, -120, 1.35, flip * 0.55, spin * 2), offset: 0.45, easing: 'cubic-bezier(.5,0,.8,.4)' },
          { transform: at(x, y, 1, flip - 30, spin * 1.2), offset: 0.82, easing: 'ease-out' },
          { transform: at(x * 1.06, y - 16, 1.03, flip + 14, spin * 1.05), offset: 0.9, easing: 'ease-in' },
          { transform: at(x * 1.1, y, 1, flip, spin) },
        ],
        { duration: quick ? 1 : DURATION + i * 90, fill: 'forwards' },
      )
    })
    if (!quick) for (const [i, at] of [0.9, 0.98, 1.08, 1.14].entries()) clack(at * (DURATION / 1000) * 0.92, 1 - i * 0.2)
    let cancelled = false
    void Promise.all(animations.map((a) => a.finished)).then(
      () => !cancelled && land.current(throwing),
      () => {},
    )
    return () => {
      cancelled = true
      for (const a of animations) a.cancel()
    }
    // refs 是固定的兩個
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [throwing])

  return (
    <div className="poe-stage" aria-hidden="true">
      {refs.map((ref, i) => (
        <div key={i} ref={ref} className="poe-block" style={{ transform: `translate(${i ? 34 : -34}%, 0) rotateZ(${i ? 12 : -12}deg)` }}>
          <svg viewBox="0 0 120 60" className="poe-flat">
            <path d={BLOCK} />
            <path className="grain" d="M22 24 Q60 44 98 24 M28 31 Q60 49 92 31" />
          </svg>
          <svg viewBox="0 0 120 60" className="poe-round">
            <path d={BLOCK} />
            <path className="shine" d="M20 26 Q60 50 100 26 Q60 42 20 26Z" />
          </svg>
        </div>
      ))}
    </div>
  )
}

/** 筊杯的形狀：彎彎的新月 */
const BLOCK = 'M6 12 C10 46 36 57 60 57 C84 57 110 46 114 12 C115 5 109 4 105 9 C94 24 78 28 60 28 C42 28 26 24 15 9 C11 4 5 5 6 12Z'

/** 木頭掉在地上 */
function clack(at: number, volume: number) {
  tone({ freq: 820 + Math.random() * 120, to: 420, at, release: 0.05, volume: 0.22 * volume, type: 'triangle' })
  hiss({ freq: 2600, q: 0.8, at, release: 0.03, volume: 0.16 * volume })
}

type LotStep = 'ready' | 'shaking' | 'stick' | 'throwing' | 'refused' | 'open'

function DrawLot() {
  const [strict, setStrict] = useStored('tools:poe:strict', false, isBool)
  const [step, setStep] = useState<LotStep>('ready')
  const [lot, setLot] = useState<Lot>(LOTS[0])
  const [holy, setHoly] = useState(0)
  const [current, setCurrent] = useState<Throw | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  const need = strict ? 3 : 1

  function shake() {
    setStep('shaking')
    setHoly(0)
    for (let i = 0; i < 16; i++) {
      hiss({ freq: 3000 + Math.random() * 1500, q: 2, at: i * 0.1 + Math.random() * 0.03, release: 0.05, volume: 0.12 })
      tone({ freq: 900 + Math.random() * 500, at: i * 0.1, release: 0.03, volume: 0.05, type: 'triangle' })
    }
    timer.current = setTimeout(
      () => {
        setLot(freshRng().pick(LOTS))
        setStep('stick')
        tone({ freq: 1200, to: 700, release: 0.12, volume: 0.2, type: 'triangle' })
      },
      reducedMotion() ? 200 : 1700,
    )
  }

  function landed(result: Throw) {
    if (result.outcome !== 'holy' && result.outcome !== 'stand') return setStep('refused')
    const n = result.outcome === 'stand' ? need : holy + 1
    setHoly(n)
    setStep(n >= need ? 'open' : 'stick')
  }

  if (step === 'open') return <LotPaper lot={lot} onAgain={() => setStep('ready')} />

  const said: Record<Exclude<LotStep, 'open'>, string> = {
    ready: '先在心裡報上名字、生日、住哪裡，說清楚要問什麼事。',
    shaking: '搖、搖、搖……',
    stick: holy > 0 ? `得到 ${holy} 個聖筊，還要 ${need - holy} 個。` : `抽到第 ${lot.no} 籤（${lot.ganzhi}）。再問一次神明，是不是這一支？`,
    throwing: '……',
    refused: `${OUTCOMES[current?.outcome ?? 'no'].name}。神明說不是這一支，放回去重抽。`,
  }

  return (
    <>
      <div className={`poe-lots ${step}`}>
        <svg viewBox="0 0 200 230" className="lot-tube" role="img" aria-label="籤筒">
          <g className="lot-sticks">
            {Array.from({ length: 11 }, (_, i) => (
              <rect key={i} x={50 + i * 9.4} y={36 + ((i * 7) % 5) * 5} width="6.5" height="110" rx="2" />
            ))}
          </g>
          {(step === 'stick' || step === 'throwing' || step === 'refused') && (
            <g className="lot-picked">
              <rect x="93" y="-6" width="14" height="150" rx="3" />
              <text x="100" y="18">
                {[...String(lot.no)].map((d, i) => (
                  <tspan key={i} x="100" dy={i ? 13 : 0}>
                    {d}
                  </tspan>
                ))}
              </text>
            </g>
          )}
          <path className="lot-cup" d="M40 92 L160 92 L152 222 Q100 232 48 222Z" />
          <text className="lot-word" x="100" y="172">
            籤
          </text>
        </svg>
        {(step === 'throwing' || (step === 'stick' && holy > 0) || step === 'refused') && <Blocks throwing={current} onLand={landed} />}
      </div>
      <p className="poe-result" role="status">
        <span>{said[step]}</span>
      </p>
      <div className="kit-actions poe-actions">
        {step === 'stick' || step === 'throwing' ? (
          <button
            type="button"
            disabled={step === 'throwing'}
            onClick={() => {
              setCurrent(throwBlocks((current?.id ?? 0) + 1))
              setStep('throwing')
            }}
          >
            擲筊確認
          </button>
        ) : (
          <button type="button" disabled={step === 'shaking'} onClick={shake}>
            {step === 'refused' ? '放回去重抽' : '搖籤筒'}
          </button>
        )}
      </div>
      <Check checked={strict} onChange={setStrict} disabled={step === 'stick' || step === 'throwing'} hint="很多廟的規矩是這樣，平均要抽八次才會過">
        嚴格模式：要連續三個聖筊
      </Check>
    </>
  )
}

function LotPaper({ lot, onAgain }: { lot: Lot; onAgain: () => void }) {
  return (
    <>
      <article className="lot-paper">
        <header>
          <span>六十甲子籤</span>
          <strong>第 {lot.no} 籤</strong>
          <span>{lot.ganzhi}</span>
        </header>
        <div className="lot-poem" lang="zh-Hant">
          {lot.lines.map((l) => (
            <p key={l}>{l}</p>
          ))}
        </div>
        <footer>
          <p>
            <strong>{LUCK_NAMES[lot.luck]}</strong>　{lot.meaning}
          </p>
          <p>
            <strong>今天的建議</strong>　{lot.advice}
          </p>
        </footer>
      </article>
      <ImageButtons render={() => drawLot(lot)} name={`第${lot.no}籤`}>
        <CopyButton text={`第 ${lot.no} 籤（${lot.ganzhi}）\n${lot.lines.join('\n')}\n\n${LUCK_NAMES[lot.luck]}：${lot.meaning}\n今天的建議：${lot.advice}`} label="複製文字" />
        <button type="button" className="secondary" onClick={onAgain}>
          再求一支
        </button>
      </ImageButtons>
    </>
  )
}
