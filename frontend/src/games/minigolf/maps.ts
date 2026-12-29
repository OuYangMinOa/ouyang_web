import { FRONT, type MapId, type WorldId } from './types'

export interface MapInfo {
  id: MapId
  name: string
  /** 一句話介紹 */
  line: string
  /** 前九洞就跟別的地圖的後五洞一樣難，後五洞又更難 */
  hard?: boolean
  /** 每一洞都很長，但不難；後五洞要用跳的，也不會比較難 */
  far?: boolean
  /** 後半場：另一個地方，比較難 */
  back: { world: WorldId; name: string; line: string }
}

export const MAPS: MapInfo[] = [
  { id: 'frost', name: '霜嶺村', line: '雪地山村：冰河、滑雪跳台、會動的纜車、鐘樓上的長滑道', back: { world: 'aurora', name: '極光嶺', line: '夜裡的雪山：冰裂谷、水晶洞、大風車、雪橇道，最後是睡著的雪怪' } },
  { id: 'lantern', name: '燈籠山城', line: '傍晚的海邊老街：大茶壺、礦車、瓦屋頂、舞龍，坐天燈上寶塔', back: { world: 'terrace', name: '晨霧茶山', line: '清晨的茶園：梯田、會走的棋子、油紙傘、竹筒，最後鯉魚躍龍門' } },
  { id: 'pirate', name: '海盜灣', line: '大晴天的小島：大砲、漩渦、骷髏洞、章魚，被鯨魚吞下去再噴出來', back: { world: 'volcano', name: '火山島', line: '日落的火山：石像陣、岩漿河、恐龍骨頭、間歇泉，一路打上火山口' } },
  { id: 'toys', name: '玩具房', line: '變成彈珠那麼小：小火車、唱片機、彈珠台、手足球，坐火箭飛上書架', back: { world: 'kitchen', name: '大廚房', line: '早餐時間的流理台：菜刀、烤吐司機、蛋盒、平底鍋，爬上生日蛋糕' } },
  { id: 'park', name: '遊樂園', hard: true, line: '小丑大嘴、咖啡杯、碰碰車、摩天輪、夾娃娃機、打地鼠，最後把球送上雲霄飛車', back: { world: 'manor', name: '幽靈古堡', line: '滿月的晚上：墓園、會動的樓梯、飛來飛去的書、管風琴，最後掉進女巫的大鍋' } },
  { id: 'moon', name: '月球基地', hard: true, line: '重力只剩四成：環形山、搗麻糬的兔子、溫室、電磁砲，坐太空電梯上軌道', back: { world: 'abyss', name: '黑洞邊緣', line: '重力會把球拉彎：行星環、引力彈弓、上下顛倒的太空艙、蟲洞，最後一洞在黑洞裡面' } },
  { id: 'taiwan', name: '環島', far: true, line: '縮小的台灣打一圈：從 101 滑下來、沿著高鐵衝到台中、飛過日月潭、鑽進龍喉，最後穿過雪隧回台北', back: { world: 'islets', name: '跳島', line: '傍晚的離島，一座跳過一座：花瓶岩、飛魚、風獅爺、藍眼淚，最後在澎湖的煙火底下進洞' } },
]

export const mapOf = (id: MapId) => MAPS.find((m) => m.id === id) ?? MAPS[0]

/** 這張地圖的第 `hole` 洞（從 0 算）在哪個場景 */
export const worldOf = (id: MapId, hole: number): WorldId => (hole < FRONT ? id : mapOf(id).back.world)

/** 場景的名字；`map` 是它屬於哪張地圖 */
export function placeOf(world: WorldId): { map: MapId; name: string; line: string } {
  const info = MAPS.find((m) => m.id === world || m.back.world === world) ?? MAPS[0]
  const { name, line } = info.id === world ? info : info.back
  return { map: info.id, name, line }
}
