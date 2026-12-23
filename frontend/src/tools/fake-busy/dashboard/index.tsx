import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { loadFont } from '../../kit/canvas'
import { CloseIcon } from '../windows/icons'
import * as market from './market'
import { Panel } from './Panel'
import { comma } from './plot'
import { Kpis, Log, Ticker, type KpiSpec, type LogLine } from './Side'
import * as traffic from './traffic'
import * as training from './training'
import './dashboard.css'

type View = {
  name: string
  english: string
  /** 主角上面的大標題和一句話 */
  hero: ReactNode
  kpis: KpiSpec[]
  log: { title: string; lines: LogLine[] }
}

const VIEWS: View[] = [
  {
    name: '模型訓練',
    english: 'TRAINING',
    hero: (
      <Panel
        className="dash-hero"
        order={0}
        title="損失地形"
        note="拖著轉"
        make={training.lossSurface}
        fps={30}
        drag
      >
        <Headline big="還沒收斂" small={'三種優化器同時往下找最低點。\n谷底可能有 bug，也可能有寶藏'} />
      </Panel>
    ),
    kpis: [
      { label: '準確率', note: '自己說的', start: 98.2, step: 0.12, min: 97.4, max: 99.7, show: (v) => `${v.toFixed(2)}%` },
      { label: 'GPU 使用率', note: '有一半在畫這個畫面', start: 96, step: 1.6, min: 84, max: 100, show: (v) => `${v.toFixed(0)}%` },
      { label: '每秒 token', note: '大部分是「好的」', start: 1204, step: 60, min: 640, max: 1900, show: (v) => comma(v) },
    ],
    log: {
      title: '訓練紀錄',
      lines: [
        ['info', 'epoch 42　loss 0.0312（跟剛剛一樣）'],
        ['info', '學習率 3e-4 → 2.9e-4'],
        ['ok', '檢查點存好了：final_final_v3.ckpt'],
        ['warn', '梯度爆炸，已請它冷靜'],
        ['info', '正在把資料洗乾淨，再弄亂'],
        ['ok', '模型學會說「我再確認一下」'],
        ['warn', '驗證集好像混進訓練集了'],
        ['bad', 'GPU 3 說它累了'],
        ['info', '第 7 層開始思考人生'],
        ['ok', '早停條件達成（我想早點下班）'],
        ['info', '過度擬合到老闆的喜好'],
      ],
    },
  },
  {
    name: '全球流量',
    english: 'TRAFFIC',
    hero: (
      <Panel className="dash-hero" order={0} title="即時連線" note="拖著轉" make={traffic.globe} fps={60} drag>
        <Headline big="全球都在找你" small={'每一道光都是一則「在嗎」，\n橘色的是從台北丟出去的'} />
      </Panel>
    ),
    kpis: [
      { label: '每秒請求', note: '其中一個是真人', start: 48_201, step: 1400, min: 31_000, max: 79_000, show: (v) => comma(v) },
      { label: 'P99 延遲', note: '單位是小時', start: 81.2, step: 3, min: 48, max: 120, show: (v) => `${v.toFixed(1)}h` },
      { label: '未讀訊息', note: '都標成重要了', start: 1342, step: 24, min: 900, max: 2400, show: (v) => comma(v) },
    ],
    log: {
      title: '連線紀錄',
      lines: [
        ['info', 'GET /在嗎 200　然後就沒有下文了'],
        ['ok', '負載平衡：工作都分給你了'],
        ['warn', '重試第 9 次：請假單'],
        ['info', 'CDN 命中：上週的簡報'],
        ['bad', 'TLS 握手失敗，改用點頭'],
        ['info', 'DNS 找不到 boss.office（在開會）'],
        ['ok', '備援啟動：另一個人也不知道'],
        ['warn', '流量異常：有人在群組發貼圖'],
        ['info', '快取過期：三年前的共識'],
        ['ok', '全部服務正常，除了那台'],
      ],
    },
  },
  {
    name: '市場風控',
    english: 'RISK',
    hero: (
      <Panel className="dash-hero" order={0} title="準時下班・期貨" note="滑過去看每一根" make={market.candles} fps={30}>
        <Headline big="建議續抱" small={'行情跟著辦公室的大事走。\n過去績效不代表今天能準時走'} />
      </Panel>
    ),
    kpis: [
      { label: '今日損益', note: '以肝計價', start: -12.4, step: 0.8, min: -24, max: 6, show: (v) => `${v < 0 ? '−' : '+'}${Math.abs(v).toFixed(1)}%` },
      { label: '波動率', note: '主管心情的標準差', start: 38.1, step: 1.4, min: 22, max: 61, show: (v) => v.toFixed(1) },
      { label: '咖啡庫存', note: '單位是杯', start: 3.2, step: 0.15, min: 0.4, max: 5, show: (v) => v.toFixed(1) },
    ],
    log: {
      title: '風險通報',
      lines: [
        ['warn', '偵測到「等一下有空嗎」'],
        ['bad', '停損：放棄寫完這份文件'],
        ['info', '避險部位：買了兩杯咖啡'],
        ['ok', '會議取消，漲停鎖死'],
        ['warn', '集中度過高：事情都在你身上'],
        ['info', '套利機會：午休提早五分鐘'],
        ['ok', '已對沖星期一'],
        ['bad', '流動性不足：沒有人要接這個案子'],
        ['info', '除息：年終發完股價跌'],
        ['warn', '黑天鵝經過茶水間'],
      ],
    },
  },
]

/** 每一頁停多久 */
const STAY = 40_000

/** 戰情室：三頁，自己會輪流換，也可以按 1、2、3 */
export default function Dashboard({ onExit }: { onExit: () => void }) {
  const [at, setAt] = useState(0)
  /** 使用者動過之後先不要自己換頁 */
  const [held, setHeld] = useState(false)
  const release = useRef<ReturnType<typeof setTimeout>>(undefined)

  const go = useCallback((next: number) => setAt((next + VIEWS.length) % VIEWS.length), [])
  const hold = useCallback(() => {
    setHeld(true)
    clearTimeout(release.current)
    release.current = setTimeout(() => setHeld(false), 60_000)
  }, [])
  useEffect(() => () => clearTimeout(release.current), [])
  useEffect(() => {
    // 每一格的字都用到粗體，網站平常沒有載
    void loadFont("700 12px 'JetBrains Mono'", '0123', 'JetBrains+Mono:wght@700')
  }, [])
  useEffect(() => {
    if (held) return
    const timer = setTimeout(() => go(at + 1), STAY)
    return () => clearTimeout(timer)
  }, [at, held, go])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const move = { ArrowRight: at + 1, ArrowLeft: at - 1, 1: 0, 2: 1, 3: 2 }[e.key]
      if (move === undefined || e.ctrlKey || e.metaKey || e.altKey) return
      hold()
      go(move)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [at, go, hold])

  const view = VIEWS[at]
  return (
    <div className="busy-sham dash" onPointerDown={hold}>
      <header className="dash-top">
        <p className="dash-brand">
          <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true">
            <circle cx="12" cy="12" r="6.5" />
            <path d="M2 17.5h20M5 21h14" />
          </svg>
          <b>戰情室</b>
          <span>專案代號：準時下班</span>
        </p>
        <nav aria-label="換頁">
          {VIEWS.map((v, i) => (
            <button key={v.name} type="button" aria-current={i === at || undefined} data-held={held || undefined} onClick={() => (hold(), go(i))}>
              {v.name}
              <small>{v.english}</small>
            </button>
          ))}
        </nav>
        <Clock />
        <button type="button" className="sham-exit" aria-label="離開" onClick={onExit}>
          <CloseIcon />
        </button>
      </header>

      <div key={view.name} className="dash-body">
        <div className="dash-column">
          <Kpis specs={view.kpis} order={1} />
          {at === 0 ? (
            <>
              <Panel order={3} title="訓練曲線" note="對數座標" make={training.curves} />
              <Panel order={5} title="超參數搜尋" note="一條線是一次嘗試" make={training.parallel} fps={24} />
            </>
          ) : at === 1 ? (
            <>
              <Panel order={3} title="誰最吵" note="累計則數" make={traffic.race} fps={30} />
              <Panel order={5} title="回信延遲" note="P99：下週一" make={traffic.latency} fps={20} />
            </>
          ) : (
            <>
              <Panel order={3} title="委託簿" note="上下六檔" make={market.book} />
              <Panel order={5} title="離職指數" note="恐懼與貪婪的另一種" make={market.gauge} fps={24} />
            </>
          )}
        </div>
        <div className="dash-column center">
          {view.hero}
          <div className="dash-pair">
            {at === 0 ? (
              <>
                <Panel order={4} title="會議室 B 的聲音" note="頻譜" make={training.spectrogram} fps={20} />
                <Panel order={6} title="需求向量空間" note="512 維 → 3 維" make={training.embedding} fps={24} drag />
              </>
            ) : at === 1 ? (
              <>
                <Panel order={4} title="微服務拓樸" note="12 台，1 台沒人敢關" make={traffic.services} fps={30} />
                <Panel order={6} title="時間花在哪個函式" note="火焰圖" make={traffic.flame} />
              </>
            ) : (
              <>
                <Panel order={4} title="幾點能下班" note="蒙地卡羅模擬" make={market.monteCarlo} />
                <Panel order={6} title="時間都去哪了" note="比上週" make={market.treemap} />
              </>
            )}
          </div>
        </div>
        <div className="dash-column">
          {at === 0 ? (
            <>
              <Panel order={2} title="注意力：老闆說的 → 真正的意思" make={training.attention} fps={24} />
              <Panel order={4} title="梯度分布" note="每 50 步一層" make={training.ridges} fps={24} />
            </>
          ) : at === 1 ? (
            <>
              <Panel order={2} title="訊息都什麼時候來" note="一圈是一天" make={traffic.clock} fps={24} />
              <Panel order={4} title="需求流向" note="今天" make={traffic.flow} fps={30} />
            </>
          ) : (
            <>
              <Panel order={2} title="自選清單" make={market.watchlist} />
              <Panel order={4} title="什麼跟什麼有關" note="相關係數" make={market.correlation} fps={12} />
            </>
          )}
          <Log order={6} {...view.log} />
        </div>
      </div>
      <Ticker />
    </div>
  )
}

function Headline({ big, small }: { big: string; small: string }) {
  return (
    <div className="dash-headline">
      <h2>{big}</h2>
      <p>{small}</p>
    </div>
  )
}

/** 開了多久，和現在幾點 */
function Clock() {
  const [start] = useState(Date.now)
  const [now, setNow] = useState(start)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])
  const s = Math.floor((now - start) / 1000)
  const two = (n: number) => String(n).padStart(2, '0')
  return (
    <p className="dash-clock">
      <span>
        T+ {two(Math.floor(s / 3600))}:{two(Math.floor(s / 60) % 60)}:{two(s % 60)}
      </span>
      <b>{new Date(now).toLocaleTimeString('zh-TW', { hour12: false })}</b>
    </p>
  )
}
