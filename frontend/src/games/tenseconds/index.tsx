import { useEffect, useEffectEvent, useRef, useState, type CSSProperties } from 'react'
import { fitBox } from '../shared/fit'
import { Countdown } from '../shared/Party'
import { PartyGame, PartyOptions, Ranks } from '../shared/PartyGame'
import { useSfx, type Synth } from '../shared/sfx'
import { load, save } from '../shared/storage'
import { Segmented, SfxButton, StatusLine } from '../shared/ui'
import { useParty, type Party } from '../shared/useParty'
import { MicroGame, type Sound } from './Plays'
import { ICONS, resultText, type TenOptions, type TenParty, type TenView } from './types'
import './tenseconds.css'

type XParty = Party<TenParty>

function render(synth: Synth, sound: Sound) {
  const t = (type: OscillatorType, from: number, to: number, at: number, len: number, vol: number) =>
    synth.tone(type, from, to, at, len, vol)
  if (sound === 'tap') t('square', 420, 560, 0, 0.05, 0.07)
  else if (sound === 'light') t('triangle', 880, 880, 0, 0.12, 0.18)
  else if (sound === 'good') {
    t('triangle', 880, 880, 0, 0.08, 0.17)
    t('triangle', 1319, 1319, 0.06, 0.12, 0.17)
  } else if (sound === 'bad') t('sawtooth', 190, 130, 0, 0.2, 0.12)
  else if (sound === 'go') t('square', 988, 988, 0, 0.16, 0.12)
  else if (sound === 'intro') {
    for (const [i, f] of [523, 659, 784].entries()) t('square', f, f, i * 0.09, 0.09, 0.07)
  } else if (sound === 'fail') {
    t('sawtooth', 330, 110, 0, 0.4, 0.12)
  } else if (sound === 'done') {
    for (const [i, f] of [784, 1047].entries()) t('triangle', f, f, i * 0.08, 0.16, 0.18)
  } else {
    for (const [i, f] of [523, 659, 784, 1047, 1319].entries()) t('square', f, f, i * 0.1, 0.2, 0.08)
  }
}

/** 十秒大亂鬥：出題、給分在伺服器（backend/src/tenseconds.rs），每一種小遊戲在 Plays.tsx */
export default function TenSeconds() {
  const party = useParty<TenParty>('tenseconds')
  const sfx = useSfx<Sound>('tenseconds:sfx', 0.45, render)
  return (
    <PartyGame
      party={party}
      className="ts"
      shareTitle="十秒大亂鬥，來比手速！"
      intro={
        <>
          一連串十秒內結束的小遊戲：反應、連打、心算、找不同、數數、憑感覺停在整秒……每一關照名次給分，
          <strong>最後一關加倍</strong>。1～10 人，可以加電腦，用手機玩最順手。
        </>
      }
      hint="1～10 人。一個人玩是拿獎牌衝高分；想要對手可以加電腦（手速怪、慢半拍、平常心…）。"
      rules={(o) => <Rules options={o} />}
      options={<Options party={party} />}
      extra={<SfxButton sfx={sfx} />}
      side={(view) => <Score party={party} view={view} />}
    >
      {(view) => <Board party={party} view={view} play={sfx.play} />}
    </PartyGame>
  )
}

function Rules({ options: o }: { options: TenOptions | null }) {
  return (
    <>
      <strong>怎麼玩</strong>
      <ul>
        <li>共 {o?.rounds ?? 8} 關，每關先看三秒說明，再一起玩十秒左右的小遊戲，全部 15 種隨機抽。</li>
        <li>名次分數：第一名 10 分，再來 8、6、5、4、3、2、1，沒完成是 0 分；最後一關加倍。</li>
        <li>答錯不會出局，但會加時間；「變色就按」太早按就沒分數。</li>
        <li>時間是在你的手機或電腦上量的，網路慢不吃虧。</li>
        <li>電腦可以用鍵盤：1～4 選答案、方向鍵、空白鍵。</li>
        <li>一個人玩照成績拿金牌 10 分、銀牌 6 分、銅牌 3 分。</li>
      </ul>
    </>
  )
}

function Options({ party }: { party: XParty }) {
  return (
    <PartyOptions party={party}>
      {(o, set, disabled) => (
        <Segmented
          label="玩幾關"
          value={o.rounds}
          options={[5, 8, 10, 15].map((r) => ({ value: r, label: r === 15 ? '15 關（全部）' : `${r} 關` }))}
          onChange={(rounds) => set({ rounds })}
          disabled={disabled}
        />
      )}
    </PartyOptions>
  )
}

function Score({ party, view }: { party: XParty; view: TenView }) {
  return (
    <section>
      <h3 className="ts-side-title">總分</h3>
      <Ranks
        party={party}
        winners={view.winners}
        rows={view.seats.map((s, seat) => ({
          seat,
          value: s.score,
          note: (
            <>
              {s.wins > 0 && `贏 ${s.wins} 局`}
              {!s.online && ' 離線'}
            </>
          ),
        }))}
      />
    </section>
  )
}

function Board({ party, view, play }: { party: XParty; view: TenView; play: (s: Sound) => void }) {
  const roundKey = `${view.game}:${view.round}`
  /** 這一關收到的即時事件：大家的進度、變色了沒 */
  const [live, setLive] = useState<{ key: string; progress: Record<number, number>; goAt: number | null }>({
    key: roundKey,
    progress: {},
    goAt: null,
  })
  if (live.key !== roundKey) setLive({ key: roundKey, progress: {}, goAt: null })
  const { subscribe } = party
  useEffect(
    () =>
      subscribe((e) => {
        if (e.type === 'go') setLive((l) => ({ ...l, goAt: performance.now() }))
        else setLive((l) => ({ ...l, progress: { ...l.progress, [e.seat]: e.at } }))
      }),
    [subscribe],
  )
  const seen = useRef('')
  const { stage } = view
  useEffect(() => {
    const key = `${roundKey}:${stage}`
    if (seen.current === key) return
    const first = seen.current === ''
    seen.current = key
    if (first) return
    if (stage === 'intro') play('intro')
    else if (stage === 'play') play('go')
    else if (stage === 'end') play('win')
  }, [roundKey, stage, play])

  if (stage === 'end') return <End party={party} view={view} />
  const { task } = view
  return (
    <div className="ts-board" ref={fitBox}>
      <div className="ts-head">
        <span className="ts-round">
          第 {view.round}／{view.rounds} 關
        </span>
        <strong>
          {ICONS[task.kind]} {task.name}
        </strong>
        {task.double && <span className="ts-double">分數加倍</span>}
      </div>
      {stage === 'intro' && <Intro key={roundKey} view={view} />}
      {stage === 'play' && (
        <Play
          key={roundKey}
          party={party}
          view={view}
          play={play}
          goAt={live.goAt ?? (view.gone ? party.viewAt : null)}
          progress={live.progress}
        />
      )}
      {stage === 'result' && <Results party={party} view={view} />}
    </div>
  )
}

function Intro({ view }: { view: TenView }) {
  const { task } = view
  return (
    <div className="ts-stage intro party-wide fit-grow">
      <span className="ts-intro-icon" aria-hidden>
        {ICONS[task.kind]}
      </span>
      <strong>{task.name}</strong>
      <p>{task.how}</p>
      {/* 剩多久開始：條子走完就上場 */}
      <span className="ts-ready" style={{ '--ms': `${view.nextIn ?? 0}ms` } as CSSProperties} aria-hidden>
        <i />
      </span>
      <Countdown ms={view.nextIn} stamp={view.round} />
    </div>
  )
}

function Play({
  party,
  view,
  play,
  goAt,
  progress,
}: {
  party: XParty
  view: TenView
  play: (s: Sound) => void
  goAt: number | null
  progress: Record<number, number>
}) {
  const { task, you } = view
  const mine = you === null ? null : view.seats[you]
  const playing = mine !== null && !mine.done
  // 只送一次；送出去之後畫面留在原地，等伺服器的 view
  const sent = useRef(false)
  const [timeUp, setTimeUp] = useState(false)
  // 重連進來的人已經過了一段時間
  const [left] = useState(() => Math.max(500, task.limit - (view.playedMs ?? 0)))
  const { act } = party
  const send = (action: Parameters<typeof act>[0]) => {
    if (sent.current) return
    sent.current = true
    act(action)
  }
  const expire = useEffectEvent(() => {
    // 連打自己會在時間到的時候送出
    if (task.kind === 'mash') return
    setTimeUp(true)
    if (playing && !sent.current) {
      play('fail')
      send({ type: 'fail' })
    }
  })
  useEffect(() => {
    const id = setTimeout(() => expire(), left)
    return () => clearTimeout(id)
  }, [left])

  const finished = view.seats.filter((s) => s.done).length
  return (
    <>
      <span className="ts-time" style={{ '--ms': `${left}ms`, '--from': left / task.limit } as CSSProperties} aria-hidden>
        <i />
      </span>
      <div className={`ts-stage party-wide fit-grow k-${task.kind}${mine?.done || timeUp ? ' over' : ''}`}>
        {you === null ? (
          <div className="ts-watch">
            <span aria-hidden>{ICONS[task.kind]}</span>
            <p>{task.how}</p>
          </div>
        ) : (
          <MicroGame
            kind={task.kind}
            content={view.content}
            goAt={goAt}
            play={play}
            done={(value, wrong) => {
              if (!sent.current && task.kind !== 'needle' && task.kind !== 'clock') play('done')
              send({ type: 'done', value: Math.max(0, Math.round(value)), wrong })
            }}
            fail={() => send({ type: 'fail' })}
            progress={(at) => !sent.current && act({ type: 'progress', at: Math.round(at) })}
          />
        )}
        {(mine?.done || timeUp) && (
          <p className="ts-stamp">
            {mine?.result && !mine.result.failed ? resultText(task, mine.result) : timeUp ? '時間到！' : '出局！'}
          </p>
        )}
      </div>
      <StatusLine tone={playing && !timeUp ? 'accent' : undefined}>
        {playing && !timeUp ? task.how : `${finished}／${view.seats.length} 人完成`}
      </StatusLine>
      <Racers party={party} view={view} progress={progress} />
    </>
  )
}

/** 大家做到哪裡 */
function Racers({ party, view, progress }: { party: XParty; view: TenView; progress: Record<number, number> }) {
  if (view.seats.length < 2) return null
  return (
    <ul className="ts-racers" aria-label="大家的進度">
      {view.seats.map((s, seat) => {
        const at = s.done ? 100 : Math.max(s.progress, progress[seat] ?? 0)
        const cls = [seat === view.you && 'me', s.done && 'done'].filter(Boolean).join(' ')
        return (
          <li key={seat} className={cls || undefined}>
            <span>{party.playerAt(seat)?.name ?? `座位 ${seat + 1}`}</span>
            <i>
              <b style={{ width: `${at}%` }} />
            </i>
          </li>
        )
      })}
    </ul>
  )
}

const medalOf = (points: number) => (points >= 10 ? '🥇 金牌' : points >= 6 ? '🥈 銀牌' : points > 0 ? '🥉 銅牌' : '沒有獎牌')

function Results({ party, view }: { party: XParty; view: TenView }) {
  const { task, you } = view
  const solo = view.seats.length === 1
  const mine = you === null ? null : view.seats[you]
  const worst = 1e9
  const place = mine
    ? 1 + view.seats.filter((s) => (s.result?.total ?? worst) < (mine.result?.total ?? worst)).length
    : 0
  const base = task.double ? 2 : 1
  let text = '這關的名次'
  let tone: 'ok' | 'danger' | 'accent' | undefined
  if (mine) {
    if (solo) text = `${medalOf(mine.gained / base)}！${resultText(task, mine.result)}`
    else if (mine.result?.failed) text = '這關沒拿到分數'
    else text = place === 1 ? '第一名！' : `第 ${place} 名，+${mine.gained} 分`
    tone = mine.gained === 0 ? 'danger' : place === 1 ? 'ok' : 'accent'
  }
  return (
    <div className="ts-results">
      <StatusLine tone={tone}>
        {text} <Countdown ms={view.nextIn} stamp={view.round} />
      </StatusLine>
      <Ranks
        party={party}
        rows={view.seats.map((s, seat) => ({
          seat,
          value: -(s.result?.total ?? worst),
          note: resultText(task, s.result),
          text: s.gained > 0 ? `+${s.gained}` : '0',
        }))}
      />
    </div>
  )
}

function End({ party, view }: { party: XParty; view: TenView }) {
  const { you, history, rounds } = view
  const solo = view.seats.length === 1
  const score = solo ? view.seats[0].score : 0
  const mine = you !== null && solo
  /** 一個人玩記住最高分，照關卡數分開；沒破紀錄是 null */
  const key = `tenseconds:best:${rounds}`
  const [before] = useState(() => load<number>(key, 0))
  useEffect(() => {
    if (mine && score > before) save(key, score)
  }, [mine, score, before, key])
  const firsts = (seat: number) => {
    const n = (history ?? []).filter((h) => h[seat] > 0 && h[seat] === Math.max(...h)).length
    return n > 0 ? `第一名 ${n} 次` : ''
  }
  const won = you !== null && view.winners.includes(you)
  const name = (seat: number) => party.playerAt(seat)?.name ?? `座位 ${seat + 1}`
  return (
    <div className="ts-board">
      <StatusLine tone={won || you === null ? 'ok' : 'danger'}>
        {solo
          ? score > before && before > 0
            ? `${score} 分，破紀錄了！（之前最高 ${before}）`
            : `${score} 分${before > 0 ? `（最高 ${Math.max(before, score)}）` : ''}`
          : `${view.winners.map(name).join('、')}手速最快，贏了這局！`}
      </StatusLine>
      <Ranks
        party={party}
        winners={solo ? [] : view.winners}
        rows={view.seats.map((s, seat) => ({ seat, value: s.score, text: `${s.score} 分`, note: solo ? '' : firsts(seat) }))}
      />
      {you !== null && history && (
        <ol className="ts-history" aria-label="你每一關的得分">
          {history.map((h, i) => (
            <li key={i} className={h[you] >= 10 ? 'top' : h[you] === 0 ? 'zero' : undefined}>
              <span>{view.played[i]}</span>
              <b>{h[you] > 0 ? `+${h[you]}` : '0'}</b>
            </li>
          ))}
        </ol>
      )}
    </div>
  )
}
