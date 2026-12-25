import type { MapId } from './types'

export interface MapInfo {
  id: MapId
  name: string
  /** 一句話介紹 */
  line: string
}

export const MAPS: MapInfo[] = [
  { id: 'frost', name: '霜嶺村', line: '雪地山村：冰河、滑雪跳台、會動的纜車、鐘樓上的長滑道' },
  { id: 'lantern', name: '燈籠山城', line: '傍晚的海邊老街：大茶壺、礦車、瓦屋頂、舞龍，坐天燈上寶塔' },
  { id: 'pirate', name: '海盜灣', line: '大晴天的小島：大砲、漩渦、骷髏洞、章魚，被鯨魚吞下去再噴出來' },
  { id: 'toys', name: '玩具房', line: '變成彈珠那麼小：小火車、唱片機、彈珠台、手足球，坐火箭飛上書架' },
]

export const mapOf = (id: MapId) => MAPS.find((m) => m.id === id) ?? MAPS[0]
