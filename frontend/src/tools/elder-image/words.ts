import { marksOf } from '../../calendar/holidays'
import { fromDay, today, weekday, WEEKDAY_NAMES } from '../../calendar/dates'

export type Mood = 'morning' | 'noon' | 'night' | 'any'

export const GREETINGS: { value: string; mood: Mood }[] = [
  { value: '早安', mood: 'morning' },
  { value: '早安您好', mood: 'morning' },
  { value: '平安喜樂', mood: 'any' },
  { value: '午安', mood: 'noon' },
  { value: '晚安', mood: 'night' },
  { value: '週末愉快', mood: 'any' },
  { value: '認同請分享', mood: 'any' },
  { value: '呷飽未', mood: 'any' },
]

/** 照現在的時間挑一句問候 */
export function greetingNow(): string {
  const hour = new Date().getHours()
  return hour >= 4 && hour < 11 ? '早安' : hour >= 11 && hour < 17 ? '午安' : '晚安'
}

/** 今天特有的問候：節日、節氣、星期幾 */
export function todayGreetings(): string[] {
  const day = today()
  const list = marksOf(day)
    .filter((m) => m.kind !== 'workday')
    .map((m) => m.name.replace(/（.*）/, ''))
    .filter((n) => n.length <= 4)
    .map((n) => (n.endsWith('節') || n.length > 1 ? `${n}快樂` : n))
  const w = weekday(day)
  return [...new Set([...list, w === 5 ? '星期五快樂' : `星期${WEEKDAY_NAMES[w]}加油`])]
}
export const dateLine = () => {
  const { month, day } = fromDay(today())
  return `${month} 月 ${day} 日 星期${WEEKDAY_NAMES[weekday(today())]}`
}

export const moodOf = (greeting: string): Mood => GREETINGS.find((g) => g.value === greeting)?.mood ?? (/早/.test(greeting) ? 'morning' : /晚/.test(greeting) ? 'night' : /午/.test(greeting) ? 'noon' : 'any')

export const SENTENCES: Record<Mood, readonly string[]> = {
  morning: [
    '太陽出來了\n煩惱收起來',
    '起得早不如睡得好\n睡得好不如今天放假',
    '一日之計在於晨\n一日之累在於早起的人',
    '清晨一杯溫開水\n勝過醫生講一嘴',
    '每天給自己一個微笑\n鏡子也會對你好',
    '新的一天新的開始\n舊的帳單還是要繳',
    '早起的鳥兒有蟲吃\n早起的你有早餐吃',
    '出門記得帶鑰匙\n心情記得帶陽光',
    '今天的你比昨天\n多了一天的智慧',
    '陽光很好\n你也很好\n早餐店的蛋餅更好',
    '願你的一天\n像剛蒸好的饅頭\n又白又暖又有彈性',
    '開窗是新鮮空氣\n開口是吉祥話',
    '人生沒有彩排\n但是有鬧鐘可以貪睡',
    '伸伸懶腰動動腳\n健康就會來報到',
  ],
  noon: [
    '吃飯七分飽\n心情十分好',
    '工作再忙也要吃飯\n手機再好看也要眨眼',
    '便當有菜有肉\n人生有你有我',
    '中午睡一下\n下午笑哈哈',
    '半天過去了\n你已經很棒了',
    '飯後走一走\n活到九十九',
    '天氣再熱也不怕\n有冰有茶有大家',
    '忙是一種福氣\n閒是一種本事',
  ],
  night: [
    '今天辛苦了\n剩下的交給明天的自己',
    '放下手機\n放下煩惱\n先放手機比較快',
    '月亮都下班了\n你也早點休息',
    '早睡是最便宜的保養品',
    '把心事關機\n把棉被開機',
    '數羊不如數福氣\n一件一件數到睡',
    '不要熬夜\n頭髮會記得',
    '好夢不用錢\n記得多做幾個',
    '今天沒做完的事\n它也不會跑掉',
    '晚上不要想太多\n想太多會肚子餓',
  ],
  any: [
    '平安是福\n健康是寶\n手機充飽沒煩惱',
    '朋友不怕遠\n就怕沒有貼圖傳',
    '知足的人最富有\n睡飽的人最快樂',
    '多喝水 少生氣\n排隊買菜要客氣',
    '錢夠用就好\n頭髮夠用更好',
    '人生就像騎機車\n看前面 也要看後照鏡',
    '家和萬事興\n遙控器讓給別人也興',
    '真心的朋友像老歌\n越聽越順耳',
    '年輕不是年紀\n是還敢吃消夜',
    '吃得下 睡得著\n笑得出來 就是福報',
    '計較少一點\n白頭髮也少一點',
    '感情要保溫\n雞湯也要保溫',
    '身體是自己的\n膝蓋也是自己的',
    '好人一生平安\n好友一鍵按讚',
    '你若安好\n記得回我訊息',
    '人比人氣死人\n我比昨天的我就好',
    '把日子過成詩\n把陽台種成菜園',
    '別人騎馬我走路\n我的步數比較多',
    '慢慢走 比較快\n急急忙忙 會忘記帶傘',
    '有緣千里來加群組',
    '這張圖很有福氣\n看到的人都會順利',
    '忍一時風平浪靜\n退一步 小心後面有人',
    '歲月不饒人\n我也沒有饒過歲月的菜頭粿',
    '不要跟小人計較\n要跟菜販計較',
  ],
}

export const BLESSINGS = ['祝福您 闔家平安', '萬事如意 心想事成', '天天開心 事事順利', '平安健康 福氣滿滿', '感恩有您 珍惜相遇', '財源廣進 身體勇健', '福氣來敲門 記得開', '用心製作 請勿嫌棄']
