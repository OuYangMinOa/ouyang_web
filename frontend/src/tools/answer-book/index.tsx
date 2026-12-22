import { useEffect, useRef, useState } from 'react'
import { hiss, tone } from '../kit/audio'
import { cssColor, newCanvas, reducedMotion } from '../kit/canvas'
import { fitText } from '../kit/draw'
import { CopyButton, ImageButtons } from '../kit/ui'
import { pickOther } from '../kit/random'
import { ANSWERS } from './answers'
import './answer-book.css'

type Step = 'closed' | 'flipping' | 'open'

export default function AnswerBook() {
  const [step, setStep] = useState<Step>('closed')
  const [question, setQuestion] = useState('')
  const [answer, setAnswer] = useState(ANSWERS[0])
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])

  function open() {
    if (step === 'flipping') return
    if (step === 'open') return setStep('closed')
    setAnswer(pickOther(ANSWERS, answer))
    setStep('flipping')
    const quick = reducedMotion()
    if (!quick) for (let i = 0; i < 7; i++) hiss({ filter: 'highpass', freq: 2200 + i * 200, at: 0.1 + i * 0.14, attack: 0.03, release: 0.12, volume: 0.09 })
    timer.current = setTimeout(
      () => {
        setStep('open')
        tone({ freq: 392, release: 1.4, volume: 0.1 })
        tone({ freq: 587, at: 0.08, release: 1.4, volume: 0.08 })
      },
      quick ? 100 : 1300,
    )
  }

  return (
    <div className="kit">
      <label>
        在心裡默念你的問題（也可以寫下來）
        <input value={question} maxLength={50} placeholder="例如：我該不該換工作？" onChange={(e) => setQuestion(e.target.value)} disabled={step !== 'closed'} />
      </label>

      <button type="button" className={`book ${step}`} onClick={open} aria-label={step === 'open' ? '闔上書' : '翻開解答之書'}>
        <span className="book-inner">
          <span className="book-page">
            {step === 'open' && (
              <span className="book-answer">
                {question.trim() && <small>{question.trim()}</small>}
                <strong>{answer}</strong>
              </span>
            )}
          </span>
          {[0, 1, 2, 3, 4].map((i) => (
            <span key={i} className="book-leaf" style={{ animationDelay: `${0.15 + i * 0.16}s` }} />
          ))}
          <span className="book-cover">
            <span className="book-title">解答之書</span>
            <small>想好了再翻開</small>
          </span>
        </span>
      </button>
      <p className="book-hint" role="status">
        {step === 'closed' ? '深呼吸，專心想著問題，然後點書本。' : step === 'flipping' ? '……' : `答案是：${answer}`}
      </p>

      {step === 'open' && (
        <ImageButtons render={() => draw(question.trim(), answer)} name="解答之書">
          <CopyButton text={`${question.trim() ? `問：${question.trim()}\n` : ''}解答之書說：${answer}`} label="複製文字" />
          <button type="button" className="secondary" onClick={() => setStep('closed')}>
            再問一題
          </button>
        </ImageButtons>
      )}
      <p className="muted kit-notes">書裡有 {ANSWERS.length} 個答案，每次隨機翻一頁。同一題問三次，會得到三個答案，請不要這樣。</p>
    </div>
  )
}

function draw(question: string, answer: string): HTMLCanvasElement {
  const S = 1080
  const { canvas, ctx } = newCanvas(S, S)
  const serif = cssColor('--serif')
  ctx.fillStyle = cssColor('--sheet')
  ctx.fillRect(0, 0, S, S)
  ctx.strokeStyle = cssColor('--sheet-line')
  ctx.lineWidth = 3
  ctx.strokeRect(48, 48, S - 96, S - 96)
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillStyle = cssColor('--sheet-red')
  ctx.font = `700 40px ${serif}`
  ctx.fillText('解答之書', S / 2, 130)
  ctx.fillStyle = cssColor('--sheet-ink')
  const q = fitText(ctx, question || ' ', { maxWidth: S - 260, maxHeight: 180, max: 44, font: (s) => `400 ${s}px ${serif}` })
  ctx.globalAlpha = 0.7
  q.lines.forEach((l, i) => ctx.fillText(l, S / 2, 260 + i * q.size * 1.4))
  ctx.globalAlpha = 1
  const a = fitText(ctx, answer, { maxWidth: S - 240, maxHeight: 420, max: 120, font: (s) => `700 ${s}px ${serif}` })
  a.lines.forEach((l, i) => ctx.fillText(l, S / 2, 580 + (i - (a.lines.length - 1) / 2) * a.size * 1.4))
  ctx.globalAlpha = 0.5
  ctx.font = `400 26px ${serif}`
  ctx.fillText('ouyang.app/tools/answer-book', S / 2, S - 100)
  return canvas
}
