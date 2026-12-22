export const TYPES = [
  { value: 'warn', label: '⚠️ 注意' },
  { value: 'ban', label: '🚫 禁止' },
  { value: 'must', label: '🔵 請這樣做' },
  { value: 'highway', label: '🛣️ 高速公路' },
  { value: 'tour', label: '🗻 觀光景點' },
  { value: 'site', label: '🚧 施工' },
  { value: 'led', label: '💡 電子看板' },
] as const
export type SignType = (typeof TYPES)[number]['value']

export type Preset = { icon?: string; text: string }

/** 高速公路和觀光牌：一行一個地點，後面用空格接距離；其他的換行就是換行 */
export const PRESETS: Record<SignType, readonly Preset[]> = {
  warn: [
    { icon: '🐈', text: '小心貓毛' },
    { icon: '🧱', text: '地上可能有積木\n請穿拖鞋' },
    { icon: '👔', text: '主管出沒' },
    { icon: '🧋', text: '前有飲料店\n請握緊錢包' },
    { icon: '😪', text: '星期一\n易恍神路段' },
    { icon: '🦖', text: '當心恐龍穿越' },
    { icon: '💻', text: '工程師出沒\n請勿拍打螢幕' },
    { icon: '🐕', text: '內有惡犬\n（會舔人）' },
    { icon: '👵', text: '阿嬤出沒\n離開時會變胖' },
    { icon: '💸', text: '特價區\n荷包易滑落' },
  ],
  ban: [
    { icon: '🍮', text: '禁止偷吃布丁' },
    { icon: '💬', text: '禁止已讀不回' },
    { icon: '🕔', text: '五點半後\n禁止開會' },
    { icon: '🌿', text: '禁止加香菜' },
    { icon: '😴', text: '禁止叫醒' },
    { icon: '🕊️', text: '禁止放鴿子' },
    { icon: '🤐', text: '值班時禁止說\n「今天好閒」' },
    { icon: '⏰', text: '禁止說\n「再五分鐘」' },
    { icon: '👆', text: '禁止碰我螢幕' },
  ],
  must: [
    { icon: '💧', text: '請先喝水' },
    { icon: '🤫', text: '貓在睡覺\n請放輕腳步' },
    { icon: '🧼', text: '請先洗手\n再摸貓' },
    { icon: '💾', text: '請先存檔' },
    { icon: '🙂', text: '進門請先微笑' },
    { icon: '🔌', text: '請先檢查\n插頭有沒有插' },
  ],
  highway: [
    { text: '下班 5 km\n週末 98 km\n退休 35 年' },
    { text: '冰箱 3 m\n沙發 5 m\n床 8 m' },
    { text: '夢想 直走\n現實 右轉\n老家 迴轉' },
    { text: '理想體重 12 kg\n鹹酥雞 200 m' },
    { text: '初戀 已過\n單身 終點' },
    { text: '出口 找不到\n入口 忘記了' },
  ],
  tour: [
    { icon: '🛏️', text: '我的床 5 m' },
    { icon: '🏔️', text: '衣服山 2 m' },
    { icon: '🧦', text: '落單襪子保護區' },
    { icon: '🏛️', text: '前任遺跡 請勿逗留' },
    { icon: '🍜', text: '宵夜古道 24 小時' },
    { icon: '🐱', text: '貓咪大佛 免門票' },
  ],
  site: [
    { icon: '🧠', text: '大腦施工中\n暫停思考' },
    { icon: '💪', text: '減肥工程進行中\n預計完工：明年' },
    { icon: '🙇', text: '情緒搶修中\n造成不便 敬請見諒' },
    { icon: '🛌', text: '假日封閉施工\n非請勿叫' },
    { icon: '💇', text: '髮線後退工程\n持續推進中' },
    { icon: '📱', text: '本人維修中\n請稍後再撥' },
  ],
  led: [
    { text: '前方會議\n回堵三公里' },
    { text: '星期一有濃霧\n請開大燈' },
    { text: '荷包見底\n請減速慢行' },
    { text: '距離連假\n還有很久' },
    { text: '保持安全距離\n以策安全感' },
    { text: '開車不滑手機\n滑手機不開會' },
  ],
}
