import { useMemo, useState, type ReactNode } from 'react'
import { tone } from '../kit/audio'
import { Tabs } from '../kit/ui'
import { createRng, freshSeed } from '../kit/random'
import './mind-reader.css'

const TRICKS = [
  { value: 'cards', label: '六張卡片', icon: '🃏' },
  { value: 'ball', label: '水晶球', icon: '🔮' },
  { value: 'pile', label: '二十一張牌', icon: '♠️' },
] as const
type Trick = (typeof TRICKS)[number]['value']

export default function MindReader() {
  const [trick, setTrick] = useState<Trick>('cards')
  const [round, setRound] = useState(0)
  const again = () => setRound(round + 1)
  return (
    <div className="kit">
      <Tabs label="魔術" value={trick} options={TRICKS} onChange={setTrick} />
      {trick === 'cards' ? <SixCards key={round} onAgain={again} /> : trick === 'ball' ? <CrystalBall key={round} onAgain={again} /> : <TwentyOne key={round} onAgain={again} />}
    </div>
  )
}

const drum = () => {
  for (let i = 0; i < 12; i++) tone({ freq: 90 + i * 4, at: i * 0.07, release: 0.12, volume: 0.12 + i * 0.012, type: 'triangle' })
  ;[523, 659, 784].forEach((freq) => tone({ freq, at: 0.9, release: 1.1, volume: 0.12 }))
}

/** 結果出來之後才能看的祕密 */
function Secret({ children }: { children: ReactNode }) {
  return (
    <details className="card mind-secret">
      <summary>拆穿它（會破壞神祕感）</summary>
      <div className="kit-col">{children}</div>
    </details>
  )
}

function Reveal({ children, onAgain }: { children: ReactNode; onAgain: () => void }) {
  return (
    <section className="mind-reveal card">
      {children}
      <button type="button" className="secondary" onClick={onAgain}>
        再來一次
      </button>
    </section>
  )
}

/* ---- 六張卡片：二進位 ---- */

function SixCards({ onAgain }: { onAgain: () => void }) {
  const [answers, setAnswers] = useState<boolean[]>([])
  const [started, setStarted] = useState(false)
  // 卡片出現的順序打亂，比較不容易看出規律
  const order = useMemo(() => createRng(freshSeed()).sample([0, 1, 2, 3, 4, 5], 6), [])
  const step = answers.length
  const answer = answers.reduce((sum, yes, i) => sum + (yes ? 2 ** order[i] : 0), 0)
  const numbers = step < 6 ? Array.from({ length: 63 }, (_, i) => i + 1).filter((n) => n & (1 << order[step])) : []

  if (!started)
    return (
      <>
        <p>在心裡想一個 1 到 63 的數字，不要說出來，也不要想得太大聲。</p>
        <div className="kit-actions">
          <button type="button" onClick={() => setStarted(true)}>
            想好了
          </button>
        </div>
      </>
    )

  if (step === 6)
    return (
      <>
        <Reveal onAgain={onAgain}>
          <span>你想的數字是</span>
          <strong className="kit-hero">{answer === 0 ? '？' : answer}</strong>
          <span className="muted">{answer === 0 ? '六張卡片都沒有？你想的數字超過 63，或是剛剛眼花了。' : '不用問我怎麼知道的。'}</span>
        </Reveal>
        <Secret>
          <p>每個數字都可以拆成 1、2、4、8、16、32 相加，而且只有一種拆法（這就是二進位）。六張卡片剛好各代表其中一個，卡片上最小的那個數字就是它。</p>
          <p>
            你說「有」的卡片最小的數字是 {answers.flatMap((yes, i) => (yes ? [2 ** order[i]] : [])).join(' ＋ ') || '（沒有）'}
            {answer > 0 && ` ＝ ${answer}`}。把卡片印出來，你也可以表演給別人看。
          </p>
        </Secret>
      </>
    )

  return (
    <>
      <p>
        第 {step + 1} 張，共 6 張：你的數字有在上面嗎？
      </p>
      <div className="mind-card" key={step}>
        {numbers.map((n) => (
          <span key={n}>{n}</span>
        ))}
      </div>
      <div className="kit-actions mind-yesno">
        {[true, false].map((yes) => (
          <button
            key={String(yes)}
            type="button"
            className={yes ? '' : 'secondary'}
            onClick={() => {
              setAnswers([...answers, yes])
              if (step === 5) drum()
            }}
          >
            {yes ? '有' : '沒有'}
          </button>
        ))}
      </div>
    </>
  )
}

/* ---- 水晶球：減掉各位數一定是 9 的倍數 ---- */

const SYMBOLS = [...'☀☁☂☃★☆☎☕☘☠☢☮☯♈♉♊♋♌♍♎♏♐♑♒♓♔♕♖♗♘♞♠♣♥♦♨♪♬♻⚓⚔⚖⚙⚛⚡⚽⛄⛵✂✈✉✌✎✿❀❄❖❤➳Ω∞§¶Ψ']

function CrystalBall({ onAgain }: { onAgain: () => void }) {
  const [open, setOpen] = useState(false)
  const { table, answer } = useMemo(() => {
    const rng = createRng(freshSeed())
    const answer = rng.pick(SYMBOLS)
    const others = SYMBOLS.filter((s) => s !== answer)
    // 9 的倍數都放同一個符號；另外撒幾個假的，才不會太明顯
    return { answer, table: Array.from({ length: 100 }, (_, n) => (n % 9 === 0 && n <= 81 ? answer : rng.pick(others))) }
  }, [])

  return (
    <>
      <ol className="mind-steps">
        <li>想一個兩位數，例如 47。</li>
        <li>減掉它的十位數和個位數：47 − 4 − 7 = 36。</li>
        <li>在下面的表找到答案旁邊的符號，盯著它，在心裡複誦三次。</li>
        <li>點水晶球。</li>
      </ol>
      <button
        type="button"
        className={`mind-ball ${open ? 'open' : ''}`}
        onClick={() => {
          if (open) return onAgain()
          setOpen(true)
          drum()
        }}
      >
        {open ? <span key="answer">{answer}</span> : <small>想好了再點我</small>}
      </button>
      <p className="mind-center" role="status">
        {open ? '你看到的是這個符號，對吧。再點一次水晶球可以重來。' : ''}
      </p>
      <div className={`mind-table ${open ? 'dim' : ''}`}>
        {table.map((s, n) => (
          <span key={n}>
            <small>{n}</small>
            {s}
          </span>
        ))}
      </div>
      {open && (
        <Secret>
          <p>任何兩位數減掉自己的兩個數字，答案一定是 9 的倍數：10a ＋ b − a − b ＝ 9a。</p>
          <p>所以只要把 9、18、27、36、45、54、63、72、81 都放同一個符號就好。回去看看表格，每次重來都會換一個符號，免得被發現。</p>
        </Secret>
      )}
    </>
  )
}

/* ---- 二十一張牌：指三次在哪一排 ---- */

const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K']
const DECK = ['♠', '♥', '♣', '♦'].flatMap((suit) => RANKS.map((rank) => ({ suit, rank, id: suit + rank })))
type Card = (typeof DECK)[number]

function TwentyOne({ onAgain }: { onAgain: () => void }) {
  const [cards, setCards] = useState<Card[]>(() => createRng(freshSeed()).sample(DECK, 21))
  const [round, setRound] = useState(0)
  const columns = [0, 1, 2].map((c) => cards.filter((_, i) => i % 3 === c))

  function pick(c: number) {
    const rest = columns.filter((_, i) => i !== c)
    // 選到的那一排夾在中間，再一張一張發成三排
    setCards([...rest[0], ...columns[c], ...rest[1]])
    setRound(round + 1)
    if (round === 2) drum()
  }

  if (round === 3)
    return (
      <>
        <Reveal onAgain={onAgain}>
          <span>你選的是</span>
          <PlayingCard card={cards[10]} big />
        </Reveal>
        <Secret>
          <p>每次都把你指的那一排夾在中間。第一次之後，你的牌在第 8 到 14 張；第二次之後在第 10 到 12 張；第三次之後一定是第 11 張，正好在正中間。</p>
          <p>拿一副真的撲克牌就能表演：發三排、每排七張，問三次，然後翻開第 11 張。</p>
        </Secret>
      </>
    )

  return (
    <>
      <p>{round === 0 ? '選一張牌記在心裡。它在哪一排？' : round === 1 ? '重新發好了。現在在哪一排？' : '最後一次，在哪一排？'}</p>
      <div className="mind-piles" key={round}>
        {columns.map((column, c) => (
          <button key={c} type="button" onClick={() => pick(c)} aria-label={`在第 ${c + 1} 排`}>
            {column.map((card) => (
              <PlayingCard key={card.id} card={card} />
            ))}
            <span className="mind-pile-label">第 {c + 1} 排</span>
          </button>
        ))}
      </div>
    </>
  )
}

const PlayingCard = ({ card, big = false }: { card: Card; big?: boolean }) => (
  <span className={`mind-playing ${big ? 'big' : ''} ${'♥♦'.includes(card.suit) ? 'red' : ''}`}>
    {card.rank}
    <span>{card.suit}</span>
  </span>
)
