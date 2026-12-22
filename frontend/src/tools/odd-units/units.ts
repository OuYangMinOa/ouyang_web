/** 換成最小單位是多少；word 是量詞，念起來會是「3 座大安森林公園」 */
export type Unit = { id: string; name: string; word: string; size: number; icon?: string; odd?: boolean }
export type Kind = { id: string; name: string; icon: string; units: Unit[]; first: { value: string; unit: string }; news: (amount: string, list: string[]) => string }

const real = (id: string, name: string, size: number): Unit => ({ id, name, word: '', size })
const odd = (id: string, icon: string, word: string, name: string, size: number): Unit => ({ id, icon, word, name, size, odd: true })

const LIGHT_YEAR = 9.4607e15

// 大安森林公園 25.93 公頃（臺北市政府）；球場、泳池是比賽的標準尺寸；硬幣是中央銀行公布的重量。
// 動物、食物和價錢都是大概值，拿來想像用的
export const KINDS: Kind[] = [
  {
    id: 'area',
    name: '面積',
    icon: '🌳',
    first: { value: '3', unit: 'ha' },
    news: (a, l) => `記者獨家掌握，這塊地面積達 ${a}，相當於 ${l.join('、')}，令人咋舌。`,
    units: [
      real('m2', '平方公尺', 1),
      real('ping', '坪', 400 / 121),
      real('ha', '公頃', 1e4),
      real('km2', '平方公里', 1e6),
      odd('daan', '🌳', '座', '大安森林公園', 259293),
      odd('football', '⚽', '座', '標準足球場', 7140),
      odd('basketball', '🏀', '座', '籃球場', 420),
      odd('badminton', '🏸', '面', '羽球場', 81.74),
      odd('scooter', '🛵', '格', '機車停車格', 2),
      odd('tatami', '🧘', '張', '榻榻米', 200 / 121),
      odd('scallion', '🫓', '片', '蔥抓餅', 0.0314),
      odd('a4', '📄', '張', 'A4 紙', 0.06237),
      odd('card', '💳', '張', '悠遊卡', 0.004621),
      odd('sunmoon', '🏞️', '座', '日月潭', 7.9e6),
      odd('taiwan', '🍠', '個', '臺灣', 3.6197e10),
    ],
  },
  {
    id: 'length',
    name: '長度',
    icon: '📏',
    first: { value: '10', unit: 'km' },
    news: (a, l) => `專家指出，${a} 相當於 ${l.join('、')}，民眾直呼不可思議。`,
    units: [
      real('cm', '公分', 0.01),
      real('m', '公尺', 1),
      real('km', '公里', 1000),
      real('ly', '光年', LIGHT_YEAR),
      odd('tower', '🏙️', '座', '台北 101', 508),
      odd('yushan', '⛰️', '座', '玉山', 3952),
      odd('scooter', '🛵', '台', '機車', 1.8),
      odd('banana', '🍌', '根', '香蕉', 0.18),
      odd('chopstick', '🥢', '根', '免洗筷', 0.2),
      odd('corgi', '🐕', '隻', '柯基（不含尾巴）', 0.6),
      odd('train', '🚄', '列', '高鐵列車', 304),
      odd('hsr', '🎫', '趟', '南港到左營', 350000),
      odd('round', '🚴', '圈', '環島', 968000),
      odd('tunnel', '🚇', '條', '雪山隧道', 12942),
      odd('earth', '🌏', '圈', '地球', 4.0075e7),
      odd('moon', '🌕', '趟', '到月球', 3.844e8),
      odd('hair', '💇', '根頭髮的', '粗細', 7e-5),
    ],
  },
  {
    id: 'weight',
    name: '重量',
    icon: '⚖️',
    first: { value: '60', unit: 'kg' },
    news: (a, l) => `現場秤重結果出爐，足足有 ${a}，等於 ${l.join('、')}，網友全看傻。`,
    units: [
      real('g', '公克', 0.001),
      real('kg', '公斤', 1),
      real('jin', '台斤', 0.6),
      real('t', '公噸', 1000),
      odd('corgi', '🐕', '隻', '柯基', 12),
      odd('cat', '🐈', '隻', '橘貓', 6),
      odd('boba', '🧋', '杯', '珍奶', 0.7),
      odd('egg', '🥚', '顆', '雞蛋', 0.06),
      odd('cement', '🧱', '包', '水泥', 50),
      odd('melon', '🍉', '顆', '大西瓜', 10),
      odd('coin', '🪙', '枚', '一元硬幣', 0.0038),
      odd('rice', '🍚', '碗', '白飯', 0.2),
      odd('elephant', '🐘', '頭', '亞洲象', 4000),
      odd('bus', '🚌', '輛', '公車', 12000),
      odd('whale', '🐋', '隻', '藍鯨', 150000),
    ],
  },
  {
    id: 'volume',
    name: '容量',
    icon: '🛁',
    first: { value: '1', unit: 't' },
    news: (a, l) => `水量高達 ${a}，可以裝滿 ${l.join('、')}，畫面曝光。`,
    units: [
      real('ml', '毫升', 0.001),
      real('l', '公升', 1),
      real('t', '噸（立方公尺）', 1000),
      real('wan', '萬噸', 1e7),
      odd('boba', '🧋', '杯', '大杯飲料', 0.7),
      odd('spoon', '🥄', '匙', '醬油（一大匙）', 0.015),
      odd('drop', '💧', '滴', '眼淚', 0.00005),
      odd('bath', '🛁', '缸', '洗澡水', 200),
      odd('bucket', '🪣', '桶', '拖地水', 10),
      odd('pool', '🏊', '座', '標準泳池', 2.5e6),
      odd('cooler', '🚰', '桶', '飲水機的水', 20),
      odd('soup', '🍲', '鍋', '火鍋湯', 2),
      odd('toilet', '🚽', '次', '沖馬桶', 6),
    ],
  },
  {
    id: 'time',
    name: '時間',
    icon: '⏳',
    first: { value: '1', unit: 'h' },
    news: (a, l) => `整整 ${a}！換算下來等於 ${l.join('、')}，當事人至今沒有回應。`,
    units: [
      real('s', '秒', 1),
      real('min', '分鐘', 60),
      real('h', '小時', 3600),
      real('d', '天', 86400),
      real('y', '年', 31557600),
      odd('noodle', '🍜', '碗', '泡麵（等三分鐘）', 180),
      odd('song', '🎤', '首', '歌', 220),
      odd('blink', '👁️', '次', '眨眼', 0.3),
      odd('light', '🚦', '個', '紅燈', 75),
      odd('egg', '🥚', '顆', '水煮蛋', 600),
      odd('nap', '😴', '次', '午休', 3600),
      odd('hsr', '🚄', '趟', '台北到左營的高鐵', 6300),
      odd('meeting', '💼', '場', '本來可以寫成信的會', 5400),
      odd('fellowship', '💍', '輪', '《魔戒》加長版三部曲', 40920),
      odd('monday', '🫠', '個', '星期一早上', 10800),
      odd('term', '🏫', '個', '寒假', 21 * 86400),
      odd('sun', '☀️', '趟', '陽光到地球', 499),
    ],
  },
  {
    id: 'money',
    name: '金額',
    icon: '💸',
    first: { value: '30000', unit: 'twd' },
    news: (a, l) => `這筆錢總共 ${a}，拿去買東西的話，等於 ${l.join('、')}，內行人搖頭。`,
    units: [
      real('twd', '元', 1),
      real('wan', '萬元', 1e4),
      real('yi', '億元', 1e8),
      odd('boba', '🧋', '杯', '珍奶', 65),
      odd('chicken', '🍗', '片', '雞排', 95),
      odd('bento', '🍱', '個', '便當', 110),
      odd('egg', '🥚', '顆', '茶葉蛋', 13),
      odd('movie', '🎬', '張', '電影票', 330),
      odd('concert', '🎫', '張', '演唱會搖滾區', 6800),
      odd('phone', '📱', '支', '新手機', 38000),
      odd('scooter', '🛵', '台', '機車', 90000),
      odd('car', '🚗', '台', '國產車', 800000),
      odd('invoice', '🧾', '張', '發票頭獎', 200000),
      odd('grand', '🎰', '張', '發票特別獎', 1e7),
      odd('capsule', '🔴', '顆', '扭蛋', 80),
      odd('tower', '🏙️', '座', '台北 101（蓋的時候）', 5.8e10),
    ],
  },
]

const BIG: [number, string][] = [[1e16, '京'], [1e12, '兆'], [1e8, '億'], [1e4, '萬']]
/** 好念的數字：太大用萬、億，太小用幾分之一 */
export function readable(v: number): string {
  if (v === 0) return '0'
  if (v >= 1e20) return `${v.toExponential(1).replace(/e\+?(\d+)/, ' × 10 的 $1')} 次方`
  if (v >= 1e5) {
    const [size, name] = BIG.find(([n]) => v >= n)!
    const n = v / size
    return `${n.toLocaleString('zh-TW', { maximumFractionDigits: n < 100 ? 1 : 0 })} ${name}`
  }
  if (v >= 0.095) return v.toLocaleString('zh-TW', { maximumFractionDigits: v < 1 ? 2 : v < 100 ? 1 : 0 })
  const n = 1 / v
  return n < 1e5 ? `${Math.round(n).toLocaleString()} 分之 1` : `${readable(n)}分之 1`
}

/** 念起來順的排前面：1 到 1000 之間最好想像 */
export const comfort = (v: number) => Math.abs(Math.log10(v) - 1.1)
