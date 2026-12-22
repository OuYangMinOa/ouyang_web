export type Line = {
  say: string
  /** 提示使用者可以怎麼回 */
  reply?: string
  /** 說完停幾毫秒讓使用者回話 */
  wait?: number
}

export type Caller = {
  id: string
  name: string
  icon: string
  /** 來電時名字下面那行 */
  label: string
  pitch?: number
  rate?: number
  lines: Line[]
}

export const CALLERS: Caller[] = [
  {
    id: 'mom',
    name: '媽媽',
    icon: '👩‍🦱',
    label: '行動電話',
    pitch: 1.15,
    lines: [
      { say: '喂？你在哪裡啊？', reply: '我在外面，怎麼了？' },
      { say: '家裡的水管爆了，客廳整個淹水啦！', reply: '什麼？那你先把總開關關掉！' },
      { say: '我不會關啊，你爸又不在家，你趕快回來。', reply: '好好好，你不要動電器喔。' },
      { say: '快一點喔，拖鞋都漂走了。', reply: '我現在就出發！' },
      { say: '好，路上小心，順便買一把蔥。', wait: 1500 },
    ],
  },
  {
    id: 'boss',
    name: '老闆',
    icon: '👔',
    label: '公司',
    pitch: 0.75,
    lines: [
      { say: '喂，你現在方便講話嗎？', reply: '方便方便，您說。' },
      { say: '客戶那邊系統掛了，現在很急。', reply: '好，我馬上看，是哪個部分？' },
      { say: '就是全部，全部都不能用。', reply: '了解，我找個地方開電腦。' },
      { say: '你多久可以上線？', reply: '給我二十分鐘。' },
      { say: '好，那就麻煩你了，辛苦了。', wait: 1500 },
    ],
  },
  {
    id: 'landlord',
    name: '房東太太',
    icon: '🏠',
    label: '行動電話',
    pitch: 1.05,
    lines: [
      { say: '喂，你好，我是房東啦。', reply: '房東太太你好，怎麼了嗎？' },
      { say: '你家門口好像有燒焦的味道，你是不是瓦斯沒關？', reply: '蛤？應該有關吧，我不太確定耶。' },
      { say: '鄰居都在問，你要不要趕快回來看一下？', reply: '好，我馬上回去！' },
      { say: '快點喔，我在樓下等你。', wait: 1500 },
    ],
  },
  {
    id: 'courier',
    name: '外送員',
    icon: '🛵',
    label: '行動電話',
    pitch: 0.95,
    rate: 1.25,
    lines: [
      { say: '你好，外送喔，我在樓下了。', reply: '咦，我不在家耶。' },
      { say: '可是這個是冰的，等一下會融化。', reply: '啊，那個很重要，我馬上回去拿！' },
      { say: '好，那我等你五分鐘。', reply: '麻煩你了，我用跑的！' },
      { say: '好喔，謝謝。', wait: 1500 },
    ],
  },
  {
    id: 'friend',
    name: '好朋友',
    icon: '🥹',
    label: '行動電話',
    pitch: 1.1,
    lines: [
      { say: '喂，我跟你說，我分手了。', reply: '什麼？你還好嗎？' },
      { say: '不好，我現在一個人在河堤吃鹹酥雞。', reply: '你不要亂跑，我去找你。' },
      { say: '你可以來嗎？你是不是在忙？', reply: '沒有沒有，你比較重要。' },
      { say: '嗚嗚，那你順便帶一杯珍奶，半糖少冰。', reply: '好，等我！', wait: 2000 },
    ],
  },
  {
    id: 'future',
    name: '未來的你',
    icon: '🧑‍🚀',
    label: '來自 2056 年',
    pitch: 0.6,
    rate: 0.9,
    lines: [
      { say: '喂，聽得到嗎？我是三十年後的你。', reply: '你怎麼證明？' },
      { say: '你的書桌抽屜裡，有一包過期的科學麵。', reply: '……你怎麼知道。' },
      { say: '聽好，現在馬上離開那個聚會，不要問為什麼。', reply: '會發生什麼事嗎？' },
      { say: '等一下他們會提議去唱歌，然後叫你先墊錢。', reply: '我這就走。', wait: 2000 },
    ],
  },
  {
    id: 'cat',
    name: '家裡的貓',
    icon: '🐈',
    label: '市內電話',
    pitch: 2,
    rate: 0.9,
    lines: [
      { say: '喵。', reply: '怎麼是你打來？' },
      { say: '喵喵喵，喵喵。', reply: '罐罐？不是早上才吃過？' },
      { say: '喵嗷嗷嗷嗷。', reply: '好啦好啦，我現在回去開。' },
      { say: '喵。', wait: 1200 },
    ],
  },
]
