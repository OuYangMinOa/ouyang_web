import { fromDay, weekday, type Day } from '../../calendar/dates'
import { isDayOff, marksOf } from '../../calendar/holidays'
import { ganzhiYear, lunarLabel, lunarOf, zodiac } from '../../calendar/lunar'
import { solarTerms } from '../../calendar/solarTerms'
import { createRng, hashText, type Rng } from '../kit/random'

type Item = { name: string; good: string; bad: string }

export type Role = {
  id: string
  icon: string
  name: string
  /** 同一件事在好日子和壞日子的說明；抽到「宜」用 good，抽到「忌」用 bad */
  items: Item[]
  direction: string[]
  color: string[]
  drink: string[]
  helper: string[]
  charm: string[]
}

const DRINKS = ['美式咖啡', '珍珠奶茶微糖', '冰拿鐵', '溫開水', '烏龍綠', '養樂多綠', '楊枝甘露', '維他命 C', '同事請的飲料', '熱可可', '冬瓜檸檬', '無糖豆漿']

export const ROLES: Role[] = [
  {
    id: 'dev',
    icon: '👩‍💻',
    name: '工程師',
    items: [
      { name: '部署上線', good: '一次就過，沒有人發現', bad: '回滾三次，晚餐吃餅乾' },
      { name: '重構', good: '刪掉八百行，功能沒有變', bad: '牽一髮而動全身，那根頭髮是你的' },
      { name: '寫測試', good: '全綠，心情也是綠的', bad: '測試通過了，但測的是別的東西' },
      { name: '修臭蟲', good: '少一個分號，五分鐘結案', bad: '修一個，長出兩個' },
      { name: '程式碼審查', good: '對方回了一個讚', bad: '四十七則留言，都在討論命名' },
      { name: '刪除舊程式', good: '果然沒有人在用', bad: '原來財務部每個月用一次' },
      { name: '升級套件', good: '版本號變大，心情變好', bad: '破壞性變更寫在第九頁' },
      { name: '改設定檔', good: '改完重開就好了', bad: '縮排少一格，找了兩小時' },
      { name: '合併分支', good: '沒有衝突，天地祥和', bad: '衝突一百零八處，湊滿一串佛珠' },
      { name: '估時程', good: '主管居然說可以', bad: '你說三天，他聽成三小時' },
      { name: '寫文件', good: '三個月後的你會感謝你', bad: '寫完當天就過期' },
      { name: '用新框架', good: '官網範例跑得起來', bad: '跑得起來的只有官網範例' },
      { name: '清快取', good: '清完就好了，不要問為什麼', bad: '清完更慢，也不要問為什麼' },
      { name: '重新開機', good: '治好了一切', bad: '更新中，請勿關閉電源' },
      { name: '碰正式資料庫', good: '有先備份，心很平靜', bad: '忘了加 WHERE' },
      { name: '跟產品經理說話', good: '需求突然變簡單', bad: '「我有一個小小的想法」' },
      { name: '在註解寫心情', good: '同事看了會心一笑', bad: '客戶要求看原始碼' },
      { name: '綠色乖乖', good: '伺服器很滿意', bad: '過期了，比沒放還糟' },
      { name: '半夜改程式', good: '靈感湧現，下筆如有神', bad: '隔天看不懂自己寫了什麼' },
      { name: '複製貼上', good: '剛好就是你要的', bad: '連對方的錯誤也一起貼了' },
    ],
    direction: ['面向伺服器', '背對走廊', '靠近插座', '離冷氣出風口三公尺', '面向逃生門', '坐北朝茶水間'],
    color: ['終端機綠', '錯誤訊息紅', '深色主題黑', '超連結藍', '警告黃', '三十二色中沒有的那個灰'],
    drink: DRINKS,
    helper: ['隔壁桌的資深同事', '願意看完錯誤訊息的你', '三年前留下註解的人', '機房的綠色乖乖', '黃色小鴨', '剛好也遇到同樣問題的網友'],
    charm: ['git stash', 'git commit -m "再試一次"', 'sudo !!', 'Ctrl + Z', '重開機', 'console.log("這裡")', 'rm -rf node_modules', 'git blame（結果是自己）'],
  },
  {
    id: 'design',
    icon: '🎨',
    name: '設計師',
    items: [
      { name: '提案', good: '第一版就過，全場鼓掌', bad: '「還是第一版好了」' },
      { name: '改稿', good: '真的只改一個小地方', bad: '小地方指的是整張' },
      { name: '放大商標', good: '客戶落淚', bad: '客戶說再大一點' },
      { name: '選字型', good: '授權剛好有買', bad: '印出來才發現缺字' },
      { name: '留白', good: '高級感撲面而來', bad: '「這邊空空的，放個東西」' },
      { name: '對齊像素', good: '強迫症痊癒', bad: '放大到 6400% 還是差半格' },
      { name: '存檔', good: '在當機前一秒按下去', bad: '最後一次存檔是昨天' },
      { name: '送印', good: '顏色一模一樣', bad: '藍的變紫的，紫的變灰的' },
      { name: '整理圖層', good: '交接的人會幫你立碑', bad: '圖層 1 拷貝 37 拷貝 2' },
      { name: '找參考圖', good: '五分鐘就有靈感', bad: '三小時後在看貓' },
      { name: '用漸層', good: '老闆說很有科技感', bad: '老闆說很有科技感（九零年代的）' },
      { name: '跟工程師對稿', good: '還原度百分之百', bad: '「這個做不出來」' },
      { name: '檔名寫最終版', good: '真的是最終版', bad: '最終版_真的_這次是真的' },
      { name: '用免費素材', good: '沒有人看出來', bad: '競爭對手用了同一張' },
      { name: '配色', good: '五個顏色一次到位', bad: '客戶說想要「有顏色的黑」' },
      { name: '出國看展', good: '靈感可以用一整年', bad: '看完只記得紀念品店' },
    ],
    direction: ['面向自然光', '離客戶越遠越好', '靠窗', '面向白牆', '背對老闆，螢幕調暗', '印表機的反方向'],
    color: ['五彩斑斕的黑', '印不出來的螢光綠', '客戶家窗簾的米色', '低飽和莫蘭迪', '年度代表色', '透明'],
    drink: DRINKS,
    helper: ['按時付尾款的客戶', '說「這樣就好」的人', '印刷廠的老師傅', '自動儲存功能', '懂留白的主管', '十年前買的字型光碟'],
    charm: ['Ctrl + S', 'Ctrl + S 再按一次', '另存新檔', '「我們先看整體」', '把圖放遠一點看', '「這是網格系統」', '翻轉畫布', '隱藏圖層而不是刪掉'],
  },
  {
    id: 'office',
    icon: '💼',
    name: '上班族',
    items: [
      { name: '開會', good: '十分鐘結束，還有點心', bad: '一小時後決定再開一次會' },
      { name: '寄信給全公司', good: '附件有附', bad: '附件是你的履歷' },
      { name: '請假', good: '主管秒准', bad: '「那天剛好有個會」' },
      { name: '談加薪', good: '老闆今天心情好', bad: '老闆先跟你談共體時艱' },
      { name: '訂飲料', good: '湊滿免運還有人請客', bad: '湊錢的人是你，少收二十元' },
      { name: '準時下班', good: '電梯裡沒有遇到任何人', bad: '電梯門一開，是老闆' },
      { name: '主動舉手', good: '功勞算你的', bad: '以後都算你的' },
      { name: '講電話', good: '對方說「沒事了」', bad: '「我幫你轉接」轉了五次' },
      { name: '整理桌面', good: '找到去年的紅包', bad: '找到去年的便當' },
      { name: '影印', good: '紙剛好夠', bad: '卡紙，後面排了六個人' },
      { name: '團購', good: '比市價便宜一半', bad: '十二公斤的蝦，冰箱放不下' },
      { name: '已讀老闆訊息', good: '他自己處理掉了', bad: '「看到了嗎？」' },
      { name: '用會議室午睡', good: '兩小時都沒有人訂', bad: '客戶提早到' },
      { name: '聊八卦', good: '獲得重要情報', bad: '當事人就站在後面' },
      { name: '寫週報', good: '看起來做了很多事', bad: '複製到上週的日期' },
      { name: '微波便當', good: '沒有人排隊', bad: '魚。全公司都知道是你' },
    ],
    direction: ['離主管最遠的位子', '靠近茶水間', '面向時鐘', '背對走廊', '印表機旁邊（方便假裝在忙）', '面向逃生門'],
    color: ['不會被注意到的灰', '下班天空的橘', '薪資單的白', '假單核准的綠', '看起來很有精神的藍', '紅包紅'],
    drink: DRINKS,
    helper: ['總務阿姨', '會修印表機的人', '團購主揪', '提早離開的主管', '記得你生日的人資', '願意幫你打卡鐘對時的保全'],
    charm: ['「收到，我確認一下」', '「我先記下來」', '抱著筆電快步走', '「這個我們會後討論」', '嘆一口很專業的氣', '戴上耳機', '在白板上畫箭頭', '「我這邊網路不太穩」'],
  },
  {
    id: 'student',
    icon: '🎒',
    name: '學生',
    items: [
      { name: '抱佛腳', good: '看的那頁剛好有考', bad: '佛把腳縮回去了' },
      { name: '翹課', good: '那堂沒有點名', bad: '那堂剛好小考' },
      { name: '分組報告', good: '每個組員都有做事', bad: '你就是全組' },
      { name: '早八', good: '老師也遲到了', bad: '到了才發現停課' },
      { name: '問老師問題', good: '「這題會考」', bad: '「那你上來講」' },
      { name: '訂便當', good: '多一隻雞腿', bad: '剩素食和雞腿（只有骨頭）' },
      { name: '猜題', good: '全部選 C 剛好及格', bad: '今天沒有 C' },
      { name: '跟暗戀的人說話', good: '對方笑了', bad: '對方問你是哪一班的' },
      { name: '去圖書館', good: '有插座，還靠窗', bad: '睡了三小時，臉上有書的印子' },
      { name: '運動', good: '體育課自由活動', bad: '一千六百公尺' },
      { name: '交作業', good: '老師說延一週', bad: '老師說現在收' },
      { name: '剪頭髮', good: '跟照片一模一樣', bad: '同學忍了一整天沒有笑' },
      { name: '用計算機', good: '電池還有電', bad: '停在角度與弧度之間' },
      { name: '選課', good: '涼課秒上', bad: '網站在你按下的那一秒掛掉' },
      { name: '寫小紙條', good: '收到一個笑臉', bad: '傳到老師手上' },
      { name: '早睡', good: '明天的你會愛死你', bad: '躺平後想到作業還沒寫' },
    ],
    direction: ['靠窗倒數第二排', '離黑板最遠處', '面向福利社', '老師視線的死角', '靠近後門', '學霸的正後方'],
    color: ['修正帶白', '螢光筆黃', '及格的藍', '不及格的紅', '制服洗到褪色的藍', '福利社麵包的咖啡色'],
    drink: DRINKS,
    helper: ['願意借筆記的同學', '監考時在滑手機的老師', '記得有作業的那個人', '福利社阿姨', '前一屆的學長姐', '下課鐘聲'],
    charm: ['「老師這題會考嗎」', '假裝在抄筆記', '「我忘了帶」', '兩支筆、三塊橡皮擦', '深呼吸，先寫名字', '「我肚子痛」', '眼神放空但嘴角微笑', '把橡皮擦切成骰子'],
  },
]

const STEMS = '甲乙丙丁戊己庚辛壬癸'
const BRANCHES = '子丑寅卯辰巳午未申酉戌亥'
const ANIMALS = '鼠牛虎兔龍蛇馬羊猴雞狗豬'

/** 日柱：1970-01-01 是辛巳日（六十甲子的第 17 個，從 0 算） */
const dayPillar = (day: Day) => (((day + 17) % 60) + 60) % 60

const HOUR_NOTES: Record<'吉' | '平' | '凶', string[]> = {
  吉: ['萬事皆宜', '靈感泉湧', '貴人在線上', '做什麼都順'],
  平: ['適合喝水', '適合發呆', '平平安安', '先存檔再說'],
  凶: ['不要點連結', '忌按「全部回覆」', '小心咖啡打翻', '少說兩句'],
}

export type Almanac = ReturnType<typeof almanacOf>

export function almanacOf(day: Day, role: Role) {
  const rng: Rng = createRng(hashText(`almanac:${role.id}:${day}`))
  const { year, month, day: date } = fromDay(day)
  const week = weekday(day)
  const lunar = lunarOf(day)
  const pillar = dayPillar(day)
  const off = isDayOff(day)
  const marks = marksOf(day)
  const lunarYear = lunar?.year ?? year

  // 節氣：今天是哪一個節氣期間
  const terms = [...solarTerms(year - 1), ...solarTerms(year)]
  const term = terms.findLast((t) => t.day <= day)!
  const nextTerm = [...terms, ...solarTerms(year + 1)].find((t) => t.day > day)!

  const drawn = rng.sample(role.items, 8)
  let good = drawn.slice(0, 4).map((i) => ({ name: i.name, note: i.good }))
  let bad = drawn.slice(4).map((i) => ({ name: i.name, note: i.bad }))
  const put = (list: typeof good, item: { name: string; note: string }) => [item, ...list.filter((x) => x.name !== item.name)].slice(0, 4)
  const drop = (list: typeof good, name: string) => list.filter((x) => x.name !== name)

  // 幾條鐵律蓋過抽籤的結果
  if (off) good = put(good, { name: '不上班', note: marks.find((m) => m.kind === 'holiday')?.name ?? '今天放假，看什麼農民曆' })
  if (role.id === 'dev' && !off && (week === 5 || isDayOff(day + 1))) {
    good = drop(good, '部署上線')
    bad = put(bad, { name: '部署上線', note: week === 5 ? '今天星期五，你瘋了嗎' : '明天放假，你瘋了嗎' })
  }
  if (!off && week === 1) bad = put(bad, { name: '看信箱', note: '週末累積了兩天份的「急」' })
  if (!off && week === 5) good = put(good, { name: '準時下班', note: '星期五，天經地義' })
  if (month === 4 && date === 1) bad = put(bad, { name: '相信任何人', note: '今天是愚人節' })

  // 每個時辰的好壞；半夜一律不宜
  const hours = [...BRANCHES].map((name, i) => {
    const from = (i * 2 + 23) % 24
    const night = i === 0 || i === 1 || i === 2
    const luck: '吉' | '平' | '凶' = night ? '凶' : rng.weighted(['吉', '平', '凶'] as const, (x) => ({ 吉: 4, 平: 4, 凶: 2 })[x])
    return { name: `${name}時`, time: `${String(from).padStart(2, '0')}–${String((from + 2) % 24).padStart(2, '0')}`, luck, note: night ? '應該在睡覺' : rng.pick(HOUR_NOTES[luck]) }
  })

  return {
    day,
    year,
    month,
    date,
    week,
    off,
    marks: marks.filter((m) => m.kind !== 'term').map((m) => (m.detail ? `${m.detail}${m.name}` : m.name)),
    lunar: lunar ? lunarLabel(lunar) : '',
    yearName: `${ganzhiYear(lunarYear)}（${zodiac(lunarYear)}年）`,
    pillar: `${STEMS[pillar % 10]}${BRANCHES[pillar % 12]}日`,
    clash: `沖${ANIMALS[(pillar + 6) % 12]}`,
    term: term.day === day ? `今日${term.name}` : `${term.name}期間，再 ${nextTerm.day - day} 天${nextTerm.name}`,
    good,
    bad,
    hours,
    direction: rng.pick(role.direction),
    color: rng.pick(role.color),
    drink: rng.pick(role.drink),
    helper: rng.pick(role.helper),
    charm: rng.pick(role.charm),
    number: rng.pick(['404', '200', '7', '42', '88', '1024', '0', '3.14', '66', '13', '2 的 16 次方', '101']),
    stars: 1 + rng.weighted([0, 1, 2, 3, 4], (n) => [1, 3, 5, 5, 3][n]),
  }
}
