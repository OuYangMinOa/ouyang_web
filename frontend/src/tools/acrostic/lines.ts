import { loadSounds, rhymeOf } from '../kit/zhuyin'
import type { Rng } from '../kit/random'

// 唐詩裡每個字開頭的句子，整理自 chinese-poetry（MIT）。照第一個字分成 16 個檔，用到哪個才下載哪個

export type Line = { text: string; author: string; title: string; /** 不是古人寫的 */ made?: boolean }

const FILES = import.meta.glob<string>('./lines/*.txt', { query: '?url&no-inline', import: 'default', eager: true })
const cache = new Map<string, Promise<Line[]>>()

function loadFile(url: string): Promise<Line[]> {
  let p = cache.get(url)
  if (!p) {
    p = fetch(url).then(async (r) => {
      if (!r.ok) {
        cache.delete(url)
        throw new Error('詩句下載失敗，請再試一次')
      }
      return (await r.text()).split('\n').map((l) => {
        const [text, author, title] = l.split('\t')
        return { text, author, title }
      })
    })
    cache.set(url, p)
  }
  return p
}

/** 唐朝人沒拿來開頭的現代常用字，本站自己補一句五言、一句七言 */
const MADE = Object.fromEntries(
  `奶香浮玉盞 奶茶半糖去冰來|咖香入夢遲 咖啡一盞夜難眠|啡煙繞指柔 啡香漫過讀書窗|闆娘添碗飯 闆娘多送一盤菜|爸歸燈未熄 爸爸騎車載晚霞|媽喚兒吃飯 媽呼添飯月初升|妳笑春風暖 妳若回頭花便開|她倚小樓東 她從燈火闌珊來
們字無人詠 們字生來隨你我|裡外皆春色 裡頭燈火外頭風|做夢到江南 做完功課月當空|該睡又三更 該回的信還沒回|嗎字問春風 嗎字一聲燈下問|夠了且歸家 夠不著時踮腳尖|吃罷看山青 吃飽方知天下寬|件件皆心事 件件春衫晾晚風
球落夕陽邊 球場燈亮到天明|型男過小橋 型色如今皆不論|訊息未曾回 訊號不通山更靜|吧台燈一盞 吧台燈暗客初來|某日雨初停 某年某月某人來|份量剛剛好 份內之事月下完|呢喃燕子歸 呢喃細語過花牆|拉手過溪橋 拉麵一碗暖寒宵
乎字古人愛 乎字收尾問蒼天|找月到池邊 找遍口袋無鑰匙|站外雨如絲 站在橋頭看晚霞|啊字嘆春光 啊呀一聲花落了|幫月掃庭花 幫忙拿傘過長街|票根夾舊書 票根猶帶那年風|模糊山外雨 模樣依稀似舊時|範例在前頭 範文讀罷夜燈殘
哪處不飛花 哪年春天不開花|概括一生閒 概不賒帳酒家詩|購得一山秋 購物車中月已滿|港口燈初上 港邊漁火伴潮聲|卡片寄春風 卡在車陣看斜陽|核桃敲月色 核桃一顆一光陰|廠外稻花香 廠房燈火徹宵明|央月照歸人 央求明月慢些走
幣落許願池 幣投池底願春歸|碼頭風正緊 碼頭燈火待船歸|檔案已塵封 檔名最終版之三|訂得臨窗位 訂位太遲空對月|套上舊棉襖 套圈夜市月光斜|啦字尾音長 啦啦隊外雨紛紛|搞懂已三更 搞懂人生再睡覺|趕路不看花 趕在花開以前回
擴寫一山雲 擴音喇叭賣豆花|屆時花滿樹 屆時且待桂花香|腳踏車前月 腳下青山慢慢行|週末好天氣 週一最長週末短|症頭是想你 症狀只餘一點懶|售完花已謝 售票亭前雨未停|頁角摺春光 頁頁翻來都是你|胞弟寄書來 胞兄遠寄一箱橙
佈告貼春風 佈滿星光的小巷|碰杯邀月色 碰見春天在巷口|嘛字帶撒嬌 嘛事不做曬太陽|貿然花下醉 貿易風來船向東|描眉等月升 描盡青山不敢題|鬥草小兒歸 鬥嘴三年情更深|蛋花湯正熱 蛋餅加起司一份|懂事是春風 懂你無須多一字
牠臥屋簷上 牠在牆頭看月亮|糖粥過小橋 糖分不夠莫談詩|娘喚吃湯圓 娘親縫補夜燈前|諾言輕似雪 諾言許在花開前|瞭望海天寬 瞭望台前潮正平|哈欠驚飛鳥 哈哈一笑過春山|姐妹採蓮歸 姐在窗前數落花|圈起重逢日 圈圈漣漪是春風
汽笛一聲遠 汽水一開全是夏|簽名落紙輕 簽收一箱好天氣|券到期方悔 券已過期人未歸|佔得一窗風 佔位看煙火滿天|註腳寫溫柔 註定相逢在此時|抓一把星光 抓周抓到一枝筆|桌上一燈明 桌邊貓睡日遲遲|塑雪成人立 塑膠袋裡裝晚風
扮雪看梅開 扮鬼小兒滿巷跑|賠笑對斜陽 賠了夫人還剩月|泡茶聽夜雨 泡麵三分鐘看月|膨脹是人心 膨鬆雲朵像饅頭|騙得貓回頭 騙你今天是假日|拼圖缺一塊 拼到月圓方肯睡|罵完又心軟 罵聲之後一碗湯|販夫歸路晚 販賣機前月一枚
袋裡一顆糖 袋中尚有去年花|碟中三兩豆 碟裡小菜酒半杯|丟石試溪深 丟三落四過春天|垃圾車聲近 垃圾車唱少女禱|圾字少人寫 圾字平生只伴垃|輛輛載星光 輛輛歸車燈似河|稿紙堆如雪 稿債未清春又去|滾水沏新茶 滾滾江潮送晚霞
喊山山應我 喊一聲山回一聲|匯流成大海 匯成江海不辭遠|劑量一匙甜 劑方只寫多休息|繳械對春風 繳完帳單看月亮|鞋上有青苔 鞋底猶沾昨夜花|址在白雲邊 址換三回信未達|殖苗春雨後 殖滿山茶待客來|炸雞香滿巷 炸雞配酒話平生
偵得春消息 偵探貓蹲月下門|彰化肉圓香 彰化城邊麥浪黃|串起一簾雨 串燒香裡夏初長|澳底漁歌晚 澳洲遠信帶潮聲|挖得一坑月 挖到寶藏先吃飯|籲天天不語 籲請春風多待會`
    .split(/[|\n]/)
    .map((pair) => [pair[0], pair.split(' ')]),
)

/** 每個字各有哪些句子可以用 */
export async function candidates(chars: string[], length: 5 | 7): Promise<Line[][]> {
  return Promise.all(
    chars.map(async (c) => {
      const url = FILES[`./lines/${(c.codePointAt(0)! % 16).toString(16)}.txt`]
      const real = /[\u4e00-\u9fff]/.test(c) ? (await loadFile(url)).filter((l) => l.text[0] === c && l.text.length === length) : []
      if (real.length) return real
      const own = MADE[c]?.[length === 5 ? 0 : 1]
      return [{ text: own ?? (length === 5 ? `${c}字無人詠` : `${c}字難倒唐朝人`), author: '本站', title: own ? '唐朝人沒用過這個字開頭' : '翻遍唐詩找不到', made: true }]
    }),
  )
}

/** 雙數句的最後一個字盡量押韻，而且不要重複用同一首 */
export async function compose(options: Line[][], rng: Rng, keep: (Line | null)[]): Promise<Line[]> {
  const sounds = await loadSounds()
  const ending = (l: Line) => {
    const s = sounds.get(l.text.at(-1)!)?.[0]?.sound
    return s ? rhymeOf(s) : l.text
  }
  let best: Line[] = []
  let top = -Infinity
  for (let tries = 0; tries < 300; tries++) {
    const poem = options.map((list, i) => keep[i] ?? rng.pick(list))
    const ends = poem.filter((_, i) => i % 2 === 1).map(ending)
    const rhymes = ends.reduce((n, e) => n + (e === ends[0] ? 1 : 0), 0)
    // 第一句也押韻更好聽
    const first = ends.length && ending(poem[0]) === ends[0] ? 0.4 : 0
    const repeat = poem.length - new Set(poem.map((l) => l.text.at(-1))).size + (poem.length - new Set(poem.map((l) => l.title + l.author)).size) * 0.3
    const score = rhymes + first - repeat * 1.2 + rng.next() * 0.6
    if (score > top) {
      top = score
      best = poem
    }
  }
  return best
}
