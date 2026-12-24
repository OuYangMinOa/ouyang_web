import { useEffect, useId, useState, type ReactNode } from 'react'
import { ChatBox, Countdown, PartyEntry, PartyHeader, PartyLobby, PartyNotice } from '../shared/Party'
import { load, save } from '../shared/storage'
import { Segmented } from '../shared/ui'
import type { Party } from '../shared/useParty'
import colossus from './foes/colossus.webp'
import twins from './foes/twins.webp'
import { CAM_MAX, CAM_MIN, type QualitySetting } from './game'
import { seatName, type RaidParty, type RaidView } from './online'
import { CLASS_IDS, CLASSES, DIFFICULTIES, FOE_IDS, FOES, formatTime, QUALITIES, type ClassId, type Foe, type Reach } from './spec'

/** 選單、選流派、記分板、結算、對戰中的選單（連線和開局在 index.tsx） */

type RaidRoom = Party<RaidParty>

/** 對局不在進行時送動作，伺服器回的那一句（backend/src/party.rs 的 `act`） */
const NOT_PLAYING = '現在沒有在對局'

/**
 * 自己的動作被拒絕時的提示。位置是一直在送的，房主一中止（或結束練習），還在路上的那幾個封包會被伺服器退回來：
 * 那不是玩家做錯了什麼，不用跳出來
 */
function Notice({ party }: { party: RaidRoom }) {
  return <PartyNotice party={{ notice: party.notice?.message === NOT_PLAYING ? null : party.notice }} />
}

const DIFFICULTY_NOTE = {
  easy: '首領的血比較少、出招慢、傷害低；倒下後魂火會讓你自己站起來 2 次（單人 3 次）。',
  normal: '標準的強度；魂火 1 次（單人 2 次）。',
  hard: '首領的血更多、出招更快、傷害更高，還會多出幾招；多人時沒有魂火，倒下只能靠隊友救（單人 1 次）。',
} as const

const MODES: { value: 'raid' | 'dummy'; label: string }[] = [
  { value: 'raid', label: '討伐' },
  { value: 'dummy', label: '木樁練習' },
]
const DUMMY_NOTE = '拿來試招式：首領不會出招也打不死，血打完會補滿。開打後還能換流派、把冷卻歸零，畫面上會算你打了多少。這一局不會自己結束，房主從選單結束練習。'

/** 卡片上的圖：遊戲裡「高」畫質的截圖 */
const FOE_ART: Record<Foe, string> = { colossus, twins }

/** 挑一隻首領：一隻一張卡片 */
function FoePick({ value, onChange, disabled }: { value: Foe; onChange: (foe: Foe) => void; disabled?: boolean }) {
  const id = useId()
  return (
    <div className="raid-foes-field">
      <span className="segmented-label" id={id}>
        首領
      </span>
      <div className="raid-foes" role="radiogroup" aria-labelledby={id}>
        {FOE_IDS.map((foe) => (
          <button key={foe} type="button" role="radio" aria-checked={foe === value} className={`raid-foe ${foe}${foe === value ? ' active' : ''}`} disabled={disabled} onClick={() => onChange(foe)}>
            <img src={FOE_ART[foe]} alt="" width={480} height={200} decoding="async" />
            <strong>{FOES[foe].name}</strong>
            <small>{FOES[foe].blurb}</small>
          </button>
        ))}
      </div>
    </div>
  )
}

/** 房主選首領、模式和難度；其他人看得到但不能改 */
function Options({ party }: { party: RaidRoom }) {
  const room = party.room
  if (!room) return null
  const options = room.options
  const locked = !party.isHost || room.phase === 'playing'
  return (
    <>
      <FoePick value={options.boss} onChange={(boss) => party.setOptions({ ...options, boss })} disabled={locked} />
      <Segmented
        label="模式"
        value={options.dummy ? 'dummy' : 'raid'}
        options={MODES}
        onChange={(mode) => party.setOptions({ ...options, dummy: mode === 'dummy' })}
        disabled={locked}
      />
      {options.dummy ? (
        <p className="muted raid-help">{DUMMY_NOTE}</p>
      ) : (
        <>
          <Segmented
            label="難度"
            value={options.difficulty}
            options={DIFFICULTIES}
            onChange={(difficulty) => party.setOptions({ ...options, difficulty })}
            disabled={locked}
          />
          <p className="muted raid-help">{DIFFICULTY_NOTE[options.difficulty]}</p>
        </>
      )}
      {!party.isHost && <p className="muted raid-help">首領、模式和難度由房主決定。</p>}
    </>
  )
}

const CLASS_OPTIONS = CLASS_IDS.map((cls) => ({ value: cls, label: `${CLASSES[cls].icon} ${CLASSES[cls].name}` }))

/** 一招打得到哪裡，用一句話講 */
function reachText(reach: Reach): string {
  switch (reach.shape) {
    case 'line':
      return reach.range ? `直線，最遠 ${reach.range} 公尺` : '直線，全場都打得到'
    case 'spot':
      return `半徑 ${reach.r} 公尺，離自己最遠 ${reach.range} 公尺`
    case 'self':
      return `自己周圍 ${reach.r} 公尺`
    case 'blink':
      return `往前 ${reach.range} 公尺`
    case 'boss':
      return '鎖定首領，站哪裡都放得到'
  }
}

/** 示意圖上自己站在首領下面幾公尺的地方、首領的身體多大、放在地上的招式畫在哪（首領靠自己這一邊的腳邊） */
const MAP_ME = 26
const MAP_BOSS = 6
const MAP_SPOT = 8

/**
 * 一招打得到哪裡的小圖：從正上方往下看，單位是公尺。首領在上面、自己（箭頭）在下面，
 * 有顏色的是這一招的範圍，虛線是最遠放得到哪裡，淡淡的細線是離自己 10、20、30 公尺的圈。
 * 意思已經寫在旁邊那一句話裡，所以不念給螢幕閱讀器聽
 */
function ReachMap({ reach }: { reach: Reach }) {
  const from = MAP_ME - 3.4
  return (
    <svg className="raid-reach" viewBox="-20 -22 40 63" aria-hidden="true">
      {[10, 20, 30].map((r) => (
        <circle key={r} className="ring" cx={0} cy={MAP_ME} r={r} />
      ))}
      <circle className="boss" cx={0} cy={0} r={MAP_BOSS} />
      <circle className="core" cx={0} cy={0} r={1.5} />
      {reach.shape === 'line' && (
        <>
          <line className="ray" x1={0} y1={from} x2={0} y2={MAP_BOSS} />
          <circle className="hit" cx={0} cy={MAP_BOSS} r={2.4} />
        </>
      )}
      {reach.shape === 'spot' && (
        <>
          <circle className="limit" cx={0} cy={MAP_ME} r={reach.range} />
          <line className="aim" x1={0} y1={from} x2={0} y2={MAP_SPOT} />
          <circle className="area" cx={0} cy={MAP_SPOT} r={reach.r} />
        </>
      )}
      {reach.shape === 'self' && <circle className="area" cx={0} cy={MAP_ME} r={reach.r} />}
      {reach.shape === 'blink' && (
        <>
          <line className="ray" x1={0} y1={from} x2={0} y2={MAP_ME - reach.range} />
          <circle className="land" cx={0} cy={MAP_ME - reach.range} r={2.2} />
        </>
      )}
      {reach.shape === 'boss' && (
        <>
          <line className="aim" x1={0} y1={from} x2={0} y2={reach.r} />
          <circle className="area" cx={0} cy={0} r={reach.r} />
        </>
      )}
      <path className="me" d={`M0 ${MAP_ME - 3} L2.7 ${MAP_ME + 2.4} L0 ${MAP_ME + 1.1} L-2.7 ${MAP_ME + 2.4} Z`} />
    </svg>
  )
}

/** 一個流派的介紹：定位、血量、四招（每一招一張打得到哪裡的小圖、打多少、範圍多大） */
export function ClassCard({ cls, touch }: { cls: ClassId; touch: boolean }) {
  const c = CLASSES[cls]
  const keys = touch ? ['按住', '第二招', '第三招', '第四招'] : ['左鍵', 'Q', 'E', 'R']
  return (
    <div className={`raid-card ${cls}`}>
      <div className="raid-card-head">
        <strong>
          {c.icon} {c.name}
        </strong>
        <span className="chip subtle">{c.role}</span>
        <span className="muted">生命 {c.hp}</span>
      </div>
      <p>{c.blurb}</p>
      <ul className="raid-spells">
        {c.spells.map((s, i) => (
          <li key={s.name}>
            <ReachMap reach={s.reach} />
            <span>
              <span className="raid-spell-icon" aria-hidden="true">
                {s.icon}
              </span>
              <strong>{s.name}</strong>
              <kbd>{keys[i]}</kbd>
              <small className="muted">冷卻 {s.cd} 秒</small>
              <br />
              <span className="muted">{s.blurb}</span>
              <span className="raid-spell-stats">
                <span>{s.power}</span>
                <span>{reachText(s.reach)}</span>
              </span>
            </span>
          </li>
        ))}
      </ul>
      <p className="muted raid-reach-note">小圖是從上往下看：灰色的圓是首領、箭頭是你，有顏色的是這一招打得到的範圍，虛線是最遠放得到哪裡；細線一圈 10 公尺。</p>
    </div>
  )
}

/** 操作說明和玩法 */
function ControlsHelp({ touch, foe }: { touch: boolean; foe: Foe }) {
  return (
    <div className="raid-help">
      <p>
        {touch
          ? '左下拖曳移動，右半邊拖曳瞄準，兩根手指在右半邊縮放可以把鏡頭拉近拉遠。按住右下最大的那顆施法（按著也能拖曳瞄準，準星會往首領靠過去一點），旁邊是另外三招（每一招都是大招，各有各的冷卻，開場就能放）；「衝刺」可以穿過攻擊（最多存三次），放大招的那一秒也打不到你，「跳」在空中還能再跳一次。隊友倒下時靠過去按住「救人」。'
          : 'WASD 移動、滑鼠瞄準、按住左鍵施法、Q／E／R 放另外三招（每一招都是大招，各有各的冷卻，開場就能放）。Shift 或右鍵衝刺：衝的瞬間打不到你，最多存三次；R 的大招放下去的那一秒也打不到你；空白鍵跳，空中再按一次二段跳。滾輪把鏡頭拉近拉遠。隊友倒下時靠過去按住 F 把他救起來。Tab 看戰況、Esc 叫出選單，也可以接遊戲手把。'}
      </p>
      <p>
        紅色的區域是首領接下來要打的地方：圈圈填滿的那一刻打下去。往外擴的震波要跳過去，掃過來的光束和光柱用衝刺穿過去。
        把<strong>韌性</strong>打滿，首領會有幾秒動不了，這時候傷害最高；身上的<strong>弱點</strong>亮起來的時候，打那裡的傷害也高很多。
      </p>
      <p>
        <strong>{FOES[foe].name}</strong>：{FOES[foe].tips}
      </p>
      <p>
        不同元素先後打在首領身上會引發<strong>元素反應</strong>：火和霜是「融解」「蒸發」（那一下傷害高很多）、火和雷是「超載」、霜和雷是「超導」（之後幾秒大家的傷害都變高）或「碎冰」（韌性掉很多），光打在帶著元素的首領上是「共鳴」（全隊回一點血）。和不同流派的朋友一起打傷害高很多。
      </p>
    </div>
  )
}

/** 選單上的流派介紹：四個切換著看，加上操作說明 */
function ClassGuide({ touch, foe }: { touch: boolean; foe: Foe }) {
  const [cls, setCls] = useState<ClassId>('pyro')
  return (
    <section className="raid-guide">
      <Segmented label="流派介紹" value={cls} options={CLASS_OPTIONS} onChange={setCls} />
      <ClassCard cls={cls} touch={touch} />
      <details className="raid-details">
        <summary>怎麼玩</summary>
        <ControlsHelp touch={touch} foe={foe} />
      </details>
    </section>
  )
}

/** 房間裡有一局正在打、自己不在場上：可以觀戰，房主可以中止 */
function InProgress({ party, onWatch }: { party: RaidRoom; onWatch: () => void }) {
  return (
    <section className="party-lobby">
      <h2>討伐進行中</h2>
      <p>這局結束後就可以開下一局。</p>
      <div className="raid-actions">
        <button type="button" onClick={onWatch}>
          觀戰
        </button>
        {party.isHost && (
          <button type="button" className="secondary" onClick={() => window.confirm('中止這一局，大家回到大廳？') && party.abort()}>
            中止這局
          </button>
        )}
      </div>
    </section>
  )
}

/** 木樁模式的選單多出來的：換流派、把冷卻歸零 */
export function DummyTools({ cls, touch, onClass, onReset }: { cls: ClassId; touch: boolean; onClass: (cls: ClassId) => void; onReset: () => void }) {
  return (
    <>
      <div className="raid-swap">
        <Segmented label="流派（木樁練習可以隨時換）" value={cls} options={CLASS_OPTIONS} onChange={onClass} />
      </div>
      <button type="button" className="secondary" onClick={onReset}>
        冷卻歸零{!touch && '（T）'}
      </button>
      <p className="muted raid-help">
        首領不會出招也打不死；右上角算的是你這一輪打了多少，停手 5 秒後的下一下從頭算。
        {!touch && '不開選單也可以按 1～4 換流派、T 把冷卻歸零。'}
      </p>
    </>
  )
}

/** 選單畫面：還沒進房間時建立／加入（也可以一鍵自己打、帶電腦隊友、打木樁），進了房間是大廳和聊天 */
export function OnlineMenu({
  party,
  touch,
  foe,
  onFoe,
  onCreate,
  onWatch,
  onPractice,
}: {
  party: RaidRoom
  touch: boolean
  /** 還沒進房間時先挑好的首領：開房間、馬上開打都照這個 */
  foe: Foe
  onFoe: (foe: Foe) => void
  onCreate: () => Promise<void>
  onWatch: () => void
  /** 馬上開打：帶幾個電腦隊友、是不是木樁練習 */
  onPractice: (bots: number, dummy?: boolean) => void
}) {
  if (!party.code) {
    return (
      <>
        <PartyEntry party={{ ...party, create: onCreate }}>
          <p className="raid-help">
            飄在雲海上的星穹祭壇，沉睡的星君醒了。1～4 個人一起挑一隻首領打倒：開一個房間把連結傳給朋友，人不夠可以加電腦隊友，也可以自己一個人挑戰。
          </p>
          <FoePick value={foe} onChange={onFoe} />
          <button type="button" className="secondary" onClick={() => onPractice(0)} disabled={party.busy}>
            單人挑戰
          </button>
          <button type="button" className="secondary" onClick={() => onPractice(3)} disabled={party.busy}>
            帶 3 個電腦隊友
          </button>
          <button type="button" className="secondary" onClick={() => onPractice(0, true)} disabled={party.busy}>
            木樁練習（試招式）
          </button>
        </PartyEntry>
        <ClassGuide touch={touch} foe={foe} />
      </>
    )
  }
  return (
    <>
      <PartyHeader party={party} shareTitle="一起來打星穹討伐" />
      <Notice party={party} />
      {party.room?.phase === 'playing' ? (
        <>
          <InProgress party={party} onWatch={onWatch} />
          <ChatBox party={party} />
        </>
      ) : party.room ? (
        <>
          <PartyLobby
            party={party}
            options={<Options party={party} />}
            hint={<p className="raid-help">按開始後有 25 秒選流派，大家都準備好就開打。對戰中不能暫停。</p>}
          />
          <ClassGuide touch={touch} foe={party.room.options.boss} />
          <ChatBox party={party} />
        </>
      ) : (
        !party.error && <p className="muted">連線中…</p>
      )}
    </>
  )
}

/** 選流派：每個人選一個，按「準備好了」就不能換 */
export function ClassSelect({ party, view, touch, onLeave }: { party: RaidRoom; view: RaidView; touch: boolean; onLeave: () => void }) {
  const me = view.you
  const ready = view.select?.ready ?? []
  const done = me !== null && ready[me] === true
  const mine: ClassId = me !== null ? (view.players[me]?.cls ?? 'pyro') : 'pyro'
  const [shown, setShown] = useState<ClassId>(mine)
  const cls = me !== null ? mine : shown
  const humans = view.players.map((p, s) => ({ p, s })).filter(({ p }) => !p.bot)
  const readyCount = humans.filter(({ s }) => ready[s]).length
  const taken = (c: ClassId) => view.players.filter((p) => p.cls === c).length
  return (
    <div className="raid-layer raid-select">
      <div className="raid-panel">
        <div className="raid-select-head">
          <h2>{me === null ? '大家在選流派' : '選你的流派'}</h2>
          {view.select && (
            <span className="raid-chip raid-select-timer" role="timer">
              <Countdown ms={view.select.endsIn} stamp={view} />
            </span>
          )}
        </div>
        <div className="raid-classes" role="radiogroup" aria-label="流派">
          {CLASS_IDS.map((c) => (
            <button
              key={c}
              type="button"
              role="radio"
              aria-checked={c === cls}
              className={`raid-class ${c}${c === cls ? ' active' : ''}`}
              disabled={me !== null && (done || !party.connected)}
              onClick={() => (me !== null ? party.act({ type: 'class', class: c }) : setShown(c))}
            >
              <span className="raid-class-icon" aria-hidden="true">
                {CLASSES[c].icon}
              </span>
              <strong>{CLASSES[c].name}</strong>
              <small>{CLASSES[c].role}</small>
              {taken(c) > 0 && <em>{taken(c)} 人</em>}
            </button>
          ))}
        </div>
        <ClassCard cls={cls} touch={touch} />
        <ul className="raid-roster">
          {view.players.map((p, s) => (
            <li key={s} className={`${p.cls}${s === me ? ' me' : ''}`}>
              <span aria-hidden="true">{CLASSES[p.cls].icon}</span>
              <span className="raid-name">{seatName(party, s)}</span>
              <small className="muted">{CLASSES[p.cls].name}</small>
              {p.bot ? <span className="chip subtle">電腦</span> : ready[s] ? <span className="raid-ok">✓ 好了</span> : <span className="muted">選擇中</span>}
            </li>
          ))}
        </ul>
        <details className="raid-details">
          <summary>怎麼玩</summary>
          <ControlsHelp touch={touch} foe={view.foe} />
        </details>
        {me === null && <p className="raid-help">你在觀戰，大家選好就開打。</p>}
        {!party.connected && <p className="error">連線中斷，重新連線中…</p>}
        <Notice party={party} />
        <div className="raid-actions raid-sticky">
          <button type="button" className="secondary" onClick={() => window.confirm('離開這個房間？') && onLeave()}>
            離開
          </button>
          {me !== null && (
            <button type="button" className="raid-start" disabled={done || !party.connected} onClick={() => party.act({ type: 'ready' })}>
              {done ? `等其他人（${readyCount}/${humans.length}）` : '準備好了'}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

/** 戰況：每個人的傷害、治療、倒下幾次 */
export function Scoreboard({ party, view }: { party: RaidRoom; view: RaidView }) {
  const top = Math.max(1, ...view.players.map((p) => p.damage))
  return (
    <table className="responsive raid-table">
      <thead>
        <tr>
          <th>法師</th>
          <th>傷害</th>
          <th>治療</th>
          <th>承受</th>
          <th>倒下</th>
          <th>救人</th>
          <th>元素反應</th>
          <th>討伐</th>
        </tr>
      </thead>
      <tbody>
        {view.players.map((p, s) => (
          <tr key={s} className={`${p.cls}${s === view.you ? ' me' : ''}`}>
            <td data-label="法師" className="primary">
              <span aria-hidden="true">{CLASSES[p.cls].icon}</span> {seatName(party, s)}
              <small className="muted"> {CLASSES[p.cls].name}</small>
              {p.bot && <span className="chip subtle">電腦</span>}
              {p.down && !view.ended && <span className="muted">（倒下）</span>}
            </td>
            <td data-label="傷害">
              <span className="raid-dmg-bar" style={{ ['--k' as string]: (p.damage / top).toFixed(3) }}>
                {p.damage.toLocaleString()}
              </span>
            </td>
            <td data-label="治療">{p.healing.toLocaleString()}</td>
            <td data-label="承受">{p.taken.toLocaleString()}</td>
            <td data-label="倒下">{p.downs}</td>
            <td data-label="救人">{p.revives}</td>
            <td data-label="元素反應">{p.reactions}</td>
            <td data-label="討伐">{p.clears}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

/** 評價：照討伐時間和倒下的次數（參商的換位、詠唱本來就比較花時間，多給四十秒） */
function grade(view: RaidView): string {
  const downs = view.players.reduce((n, p) => n + p.downs, 0)
  const mins = view.clock / 60_000 - (view.foe === 'twins' ? 0.7 : 0)
  let rank = mins < 3.5 ? 0 : mins < 5 ? 1 : mins < 7.5 ? 2 : 3
  if (downs > view.players.length) rank++
  if (downs === 0 && rank > 0) rank--
  return ['S', 'A', 'B', 'C', 'C'][rank]
}

/** 結算：贏了沒、打多久、每個人的表現，下面接著「再來一局」的大廳 */
export function Results({ party, view, onLeave }: { party: RaidRoom; view: RaidView; onLeave: () => void }) {
  // 自己這台裝置的最快紀錄（照首領、難度和人數分開記；巨像的沿用以前的名字）；結算畫面出現時讀一次
  const key = `raid:best:${view.foe === 'colossus' ? '' : `${view.foe}:`}${view.difficulty}:${view.players.length}`
  const [old] = useState(() => load<number | null>(key, null))
  const beaten = view.won && view.you !== null && (old === null || view.clock < old)
  const record = { best: beaten ? view.clock : old, fresh: beaten && old !== null }
  useEffect(() => {
    if (beaten) save(key, view.clock)
  }, [beaten, key, view.clock])
  const by = (pick: (p: RaidView['players'][number]) => number) => {
    const best = view.players.map((p, s) => ({ v: pick(p), s })).sort((a, b) => b.v - a.v)[0]
    return best && best.v > 0 ? best : null
  }
  const damage = by((p) => p.damage)
  const healing = by((p) => p.healing)
  const revives = by((p) => p.revives)
  const hpLeft = Math.ceil((view.boss.hp / Math.max(1, view.boss.maxHp)) * 100)
  const difficulty = DIFFICULTIES.find((d) => d.value === view.difficulty)?.label ?? ''
  const foe = FOES[view.foe]
  return (
    <div className="raid-layer raid-center">
      <div className={`raid-panel raid-result${view.won ? ' won' : ' lost'}`}>
        <h2>{view.won ? '討伐成功！' : '討伐失敗…'}</h2>
        {view.won ? (
          <p className="raid-final">
            <span className="raid-grade">{grade(view)}</span>
            <span>
              {foe.name}・{difficulty}・用時 <strong>{formatTime(view.clock)}</strong>
              {record.fresh && <em> 新紀錄！</em>}
              <br />
              <span className="muted">
                {view.foe === 'twins' ? '破勢' : '癱瘓首領'} {view.staggers} 次
                {view.best !== null && `・房間最快 ${formatTime(view.best)}`}
                {record.best !== null && `・你的最快 ${formatTime(record.best)}`}
              </span>
            </span>
          </p>
        ) : (
          <p className="raid-final">
            <span>
              {foe.name}還剩 <strong>{hpLeft}%</strong> 生命（第{['一', '二', '三'][view.boss.phase - 1]}階段・{foe.phases[view.boss.phase - 1]}），撐了 {formatTime(view.clock)}。
              <br />
              <span className="muted">試試不同流派的組合、多用衝刺穿過攻擊，或把難度調低一點。</span>
            </span>
          </p>
        )}
        {(damage || healing || revives) && (
          <p className="raid-mvp">
            {damage && (
              <span>
                最高傷害：<strong>{seatName(party, damage.s)}</strong>（{damage.v.toLocaleString()}）
              </span>
            )}
            {healing && (
              <span>
                最多治療：<strong>{seatName(party, healing.s)}</strong>（{healing.v.toLocaleString()}）
              </span>
            )}
            {revives && (
              <span>
                救人最多：<strong>{seatName(party, revives.s)}</strong>（{revives.v} 次）
              </span>
            )}
          </p>
        )}
        <Scoreboard party={party} view={view} />
        <PartyLobby party={party} options={<Options party={party} />} />
        <Notice party={party} />
        <details className="raid-details">
          <summary>聊天</summary>
          <ChatBox party={party} />
        </details>
        <div className="raid-actions raid-sticky">
          <button type="button" className="secondary" onClick={onLeave}>
            離開房間
          </button>
        </div>
      </div>
    </div>
  )
}

/** 對戰中按 Esc：比賽不會停，只是打開選單 */
export function PauseMenu({
  party,
  touch,
  sensitivity,
  onSensitivity,
  zoom,
  onZoom,
  quality,
  onQuality,
  onResume,
  onLeave,
  extra,
}: {
  party: RaidRoom
  touch: boolean
  sensitivity: number
  onSensitivity: (v: number) => void
  /** 平常鏡頭離角色幾公尺 */
  zoom: number
  onZoom: (v: number) => void
  quality: QualitySetting
  onQuality: (q: QualitySetting) => void
  onResume: () => void
  onLeave: () => void
  extra?: ReactNode
}) {
  const dummy = party.view?.dummy === true
  return (
    <div className="raid-layer raid-center">
      <div className="raid-panel raid-pause">
        <h2>{dummy ? '選單・木樁練習' : '選單'}</h2>
        <p className="raid-help">線上對戰不會暫停，你的角色還站在原地！</p>
        <button type="button" onClick={onResume}>
          回到對戰
        </button>
        <label className="raid-range">
          <span>瞄準靈敏度 {sensitivity.toFixed(1)}</span>
          <input type="range" min={0.3} max={2.5} step={0.1} value={sensitivity} onChange={(e) => onSensitivity(Number(e.target.value))} />
        </label>
        <label className="raid-range">
          <span>
            鏡頭距離 {zoom.toFixed(1)} 公尺
            <small className="muted">（對戰中{touch ? '兩指縮放' : '滾輪'}也能調）</small>
          </span>
          <input type="range" min={CAM_MIN} max={CAM_MAX} step={0.1} value={zoom} onChange={(e) => onZoom(Number(e.target.value))} />
        </label>
        <Segmented label="畫質" value={quality} options={QUALITIES} onChange={onQuality} />
        {extra}
        <details className="raid-details">
          <summary>怎麼玩</summary>
          <ControlsHelp touch={touch} foe={party.view?.foe ?? 'colossus'} />
        </details>
        <ChatBox party={party} />
        {party.isHost && (
          <button
            type="button"
            className="secondary"
            onClick={() => window.confirm(dummy ? '結束練習，回到大廳？' : '中止這一局，大家回到大廳？') && party.abort()}
          >
            {dummy ? '結束練習' : '中止這局'}
          </button>
        )}
        <button type="button" className="secondary" onClick={() => window.confirm('離開這個房間？') && onLeave()}>
          離開房間
        </button>
      </div>
    </div>
  )
}
