import type { ReactNode } from 'react'
import { ChatBox, Countdown, PartyEntry, PartyHeader, PartyLobby, PartyNotice } from '../shared/Party'
import { PartyOptions } from '../shared/PartyGame'
import { Segmented } from '../shared/ui'
import type { QualitySetting } from './game'
import { Scorecard } from './Hud'
import { MAPS, mapOf } from './maps'
import type { GParty } from './names'
import { BACK, FAILED, FRONT, type GolfView, type MapId } from './types'

const CARDS = import.meta.glob<string>('./maps/*/card.webp', { eager: true, query: '?url&no-inline', import: 'default' })

/** 選地圖：背景就是那張地圖，挑了馬上看得到 */
export function MapPick({ value, onChange, disabled }: { value: MapId; onChange: (m: MapId) => void; disabled?: boolean }) {
  return (
    <div className="gf-maps">
      <div role="radiogroup" aria-label="地圖">
        {MAPS.map((m) => (
          <button key={m.id} type="button" role="radio" aria-checked={m.id === value} className={`gf-map${m.id === value ? ' on' : ''}`} disabled={disabled} onClick={() => onChange(m.id)}>
            <img src={CARDS[`./maps/${m.id}/card.webp`]} alt="" width={560} height={350} />
            <strong>
              {m.name}
              {(m.hard || m.far) && <em>{m.hard ? '較難' : '長距離'}</em>}
            </strong>
          </button>
        ))}
      </div>
      <p aria-live="polite">{mapOf(value).line}</p>
    </div>
  )
}

export function Options({ party }: { party: GParty }) {
  return (
    <PartyOptions party={party}>
      {(o, set, disabled) => (
        <>
          <MapPick value={o.map} disabled={disabled} onChange={(map) => set({ map })} />
          <Segmented
            label="撞到別人的球"
            value={o.collide ? 'on' : 'off'}
            disabled={disabled}
            onChange={(v) => set({ collide: v === 'on' })}
            options={[
              { value: 'on', label: '會撞開' },
              { value: 'off', label: '直接穿過' },
            ]}
          />
          <Segmented
            label="打幾洞"
            value={o.holes}
            disabled={disabled}
            onChange={(holes) => set({ holes })}
            options={[3, 6, FRONT, FRONT + BACK, BACK].map((n) => ({ value: n, label: n === BACK ? `後 ${n} 洞` : `${n} 洞` }))}
          />
          {(o.holes > FRONT || o.holes === BACK) && (
            <p className="gf-back">
              {o.holes === BACK ? '只打後半場' : `第 ${FRONT + 1} 洞開始換到`}「{mapOf(o.map).back.name}」，{mapOf(o.map).hard ? '又更難' : mapOf(o.map).far ? '要用跳的，但不會比較難' : '比較難'}。{mapOf(o.map).back.line}
            </p>
          )}
          <Segmented
            label="一洞最多"
            value={o.secs}
            disabled={disabled}
            onChange={(secs) => set({ secs })}
            options={[60, 120, 180].map((n) => ({ value: n, label: `${n / 60} 分鐘` }))}
          />
        </>
      )}
    </PartyOptions>
  )
}

export function Controls({ touch }: { touch: boolean }) {
  const rows: [string, string][] = touch
    ? [
        ['拖畫面', '轉視角，瞄準要打的方向；往上拖到底可以貼著地板看'],
        ['右邊的力道條', '按住往下拉蓄力，左右移調整方向，放開就打；推回最上面是取消'],
        ['兩指縮放', '鏡頭遠近'],
      ]
    : [
        ['移動滑鼠', '轉視角，瞄準要打的方向；往上推到底可以貼著地板看'],
        ['按住左鍵往後拉', '蓄力，左右移調整方向，放開就打；推回去或按右鍵是取消'],
        ['滾輪', '鏡頭遠近'],
        ['Tab', '看計分卡'],
        ['Enter', '聊天'],
        ['Esc', '選單'],
        ['鍵盤也能打', '方向鍵轉（按著 Shift 微調），按住空白鍵蓄力'],
      ]
  return (
    <dl className="gf-keys">
      {rows.map(([k, v]) => (
        <div key={k}>
          <dt>{k}</dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  )
}

export function Rules({ touch }: { touch: boolean }) {
  return (
    <details className="gf-rules">
      <summary>怎麼玩</summary>
      <Controls touch={touch} />
      <p>大家在同一洞同時打，不用等別人。球停下來才能打下一桿（在冰上或機關旁邊滾很久的話，慢下來就可以打），全部打完桿數最少的贏。</p>
      <p>飛出球道或掉進水裡會回到原來的位置，不會多加一桿。打滿 {FAILED - 1} 桿或時間到還沒進洞，記 {FAILED} 桿。</p>
    </details>
  )
}

/** 左邊的選單：還沒進房間、在大廳等 */
export function Menu({
  party,
  touch,
  map,
  onMap,
  onOpen,
}: {
  party: GParty
  touch: boolean
  map: MapId
  onMap: (m: MapId) => void
  /** 開房間；`bots` 是 null 就停在大廳等人，不然加這麼多電腦直接開打 */
  onOpen: (bots: number | null) => void
}) {
  const { room } = party
  if (!party.code) {
    return (
      <>
        <PartyEntry party={{ ...party, create: async () => onOpen(null) }}>
          <MapPick value={map} onChange={onMap} />
          <div className="gf-solo">
            <button type="button" className="secondary" onClick={() => onOpen(0)} disabled={party.busy}>
              自己打
            </button>
            <button type="button" className="secondary" onClick={() => onOpen(3)} disabled={party.busy}>
              跟 3 個電腦打
            </button>
          </div>
        </PartyEntry>
        <Rules touch={touch} />
      </>
    )
  }
  return (
    <>
      <PartyHeader party={party} shareTitle="來打迷你高爾夫" />
      <PartyNotice party={party} />
      {room ? (
        <PartyLobby party={party} options={<Options party={party} />} hint={<p className="muted">1～8 人，自己一個人也能打。</p>} />
      ) : (
        !party.error && <p className="muted">連線中…</p>
      )}
      {room && <ChatBox party={party} />}
      {room && <Rules touch={touch} />}
    </>
  )
}

/** 一洞打完、整局打完 */
export function Summary({ party, view, onLeave }: { party: GParty; view: GolfView; onLeave: () => void }) {
  const end = view.stage === 'end'
  const me = view.you === null ? null : view.seats[view.you]
  const solo = view.seats.length === 1
  const total = view.pars.reduce((a, b) => a + b, 0)
  let title = `第 ${view.list[view.hole] + 1} 洞打完了`
  if (end) {
    if (solo) title = `打完了，總共 ${view.seats[0].total} 桿（標準 ${total}）`
    else if (me && view.winners.includes(view.you!)) title = view.winners.length > 1 ? '平手，一起拿第一' : '你贏了'
    else title = `${view.winners.map((w) => party.playerAt(w)?.name ?? `玩家 ${w + 1}`).join('、')} 贏了`
  }
  return (
    <div className="gf-layer gf-center">
      <div className="gf-panel gf-summary">
        <h2>{title}</h2>
        <Scorecard party={party} view={view} />
        <div className="gf-actions">
          {!end && me && (
            <button type="button" onClick={() => party.act({ type: 'ready' })} disabled={me.ready || !party.connected}>
              {me.ready ? '等其他人' : '下一洞'}
            </button>
          )}
          {!end && view.nextIn !== null && (
            <span className="muted">
              <Countdown ms={view.nextIn} stamp={view} /> 後開始
            </span>
          )}
          {end && party.isHost && (
            <>
              <button type="button" className="secondary" onClick={party.abort} disabled={!party.connected}>
                回到大廳
              </button>
              <button type="button" onClick={party.start} disabled={!party.connected}>
                再來一局
              </button>
            </>
          )}
          {end && !party.isHost && (
            <>
              <button type="button" className="secondary" onClick={onLeave}>
                離開房間
              </button>
              <span className="muted">等房主開下一局</span>
            </>
          )}
        </div>
        {!solo && <ChatBox party={party} />}
      </div>
    </div>
  )
}

export function Pause({
  party,
  touch,
  sensitivity,
  onSensitivity,
  quality,
  onQuality,
  volume,
  onVolume,
  free,
  onFree,
  fullscreen,
  onFullscreen,
  onResume,
  onLeave,
  children,
}: {
  party: GParty
  touch: boolean
  sensitivity: number
  onSensitivity: (v: number) => void
  quality: QualitySetting
  onQuality: (q: QualitySetting) => void
  volume: number
  onVolume: (v: number) => void
  free: boolean
  onFree: (v: boolean) => void
  fullscreen: boolean | null
  onFullscreen: () => void
  onResume: () => void
  onLeave: () => void
  children?: ReactNode
}) {
  return (
    <div className="gf-layer gf-center" onClick={(e) => e.target === e.currentTarget && onResume()}>
      <div className="gf-panel gf-pause" role="dialog" aria-label="選單">
        <h2>選單</h2>
        {children}
        <label className="gf-slider">
          <span>靈敏度</span>
          <input type="range" min={0.3} max={2.5} step={0.05} value={sensitivity} onChange={(e) => onSensitivity(Number(e.target.value))} />
          <output>{sensitivity.toFixed(2)}</output>
        </label>
        <label className="gf-slider">
          <span>音量</span>
          <input type="range" min={0} max={1} step={0.05} value={volume} onChange={(e) => onVolume(Number(e.target.value))} />
          <output>{Math.round(volume * 100)}</output>
        </label>
        <Segmented
          label="畫質"
          value={quality}
          onChange={onQuality}
          options={[
            { value: 'auto', label: '自動' },
            { value: 'low', label: '順暢' },
            { value: 'medium', label: '標準' },
            { value: 'high', label: '精緻' },
          ]}
        />
        {!touch && (
          <Segmented
            label="滑鼠"
            value={free ? 'free' : 'lock'}
            onChange={(v) => onFree(v === 'free')}
            options={[
              { value: 'lock', label: '鎖住游標' },
              { value: 'free', label: '不鎖（右鍵轉視角）' },
            ]}
          />
        )}
        <details className="gf-rules">
          <summary>操作</summary>
          <Controls touch={touch} />
        </details>
        <div className="gf-actions">
          <button type="button" onClick={onResume}>
            繼續打
          </button>
          {fullscreen !== null && (
            <button type="button" className="secondary" onClick={onFullscreen}>
              {fullscreen ? '離開全螢幕' : '全螢幕'}
            </button>
          )}
          {party.isHost && (
            <button type="button" className="secondary" onClick={() => window.confirm('中止這一局，回到大廳？') && party.abort()}>
              中止這局
            </button>
          )}
          <button type="button" className="secondary" onClick={() => window.confirm('離開這個房間？') && onLeave()}>
            離開房間
          </button>
        </div>
      </div>
    </div>
  )
}
