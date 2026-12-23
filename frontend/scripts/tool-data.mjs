// 產生幾個小工具用的資料檔。資料很少變，產生好的檔案直接放在 repo 裡，平常不用跑。
//
//   node scripts/tool-data.mjs strokes <Unihan_IRGSources.txt>
//     每個漢字的筆畫數（姓名緣分）。https://www.unicode.org/Public/UCD/latest/ucd/Unihan.zip
//   node scripts/tool-data.mjs births <births.csv>
//     各國一年的出生人數（投胎模擬器），聯合國 World Population Prospects 2024，Our World in Data 整理。
//     https://ourworldindata.org/grapher/number-of-births-per-year.csv?csvType=full&useColumnShortNames=true
//   node scripts/tool-data.mjs zhuyin <McBopomofo/Source/Data 資料夾>
//     國字和詞的注音、常用程度（注音救援、國字加注音、押韻、接龍）。https://github.com/openvanilla/McBopomofo（MIT）
//   node scripts/tool-data.mjs telegraph <Unihan_OtherMappings.txt>
//     中文電碼：每個字四個數字（摩斯密碼）。跟筆畫數同一個 Unihan.zip
//   node scripts/tool-data.mjs poems <有 tang.json、tangrank.json、tangshisanbaishou.json 的資料夾>
//     唐詩的句子，照第一個字分（藏頭詩）。https://github.com/chinese-poetry/chinese-poetry（MIT）。要先跑過 zhuyin
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const TOOLS = join(fileURLToPath(new URL('.', import.meta.url)), '../src/tools')
const out = (path, text) => {
  writeFileSync(join(TOOLS, path), text)
  console.log(`${path}：${(Buffer.byteLength(text) / 1024).toFixed(0)} KB`)
}
const lines = (file) => readFileSync(file, 'utf8').split(/\r?\n/)

const tasks = {
  /** U+4E00～U+9FFF 每個字一個字元：字元碼 − 48 就是筆畫數 */
  strokes(file) {
    const counts = new Map()
    for (const line of lines(file)) {
      const m = /^U\+([0-9A-F]+)\tkTotalStrokes\t(.+)$/.exec(line)
      // 有兩個數字時，前面是中國、後面是台灣的筆畫
      if (m) counts.set(parseInt(m[1], 16), Number(m[2].split(' ').at(-1)))
    }
    let text = ''
    for (let c = 0x4e00; c <= 0x9fff; c++) text += String.fromCharCode(48 + (counts.get(c) ?? 0))
    out('kit/strokes.txt', text)
  },

  births(file) {
    const rows = lines(file).map((l) => l.split(','))
    const head = rows.shift()
    const col = head.findIndex((h) => h.startsWith('births'))
    const year = '2023'
    // 國碼：emoji 資料裡的國旗有英文國名和兩碼的代號
    const flags = new Map()
    for (const e of JSON.parse(readFileSync(new URL('../node_modules/emojibase-data/en/data.json', import.meta.url), 'utf8')))
      if (e.label.startsWith('flag: ')) flags.set(plain(e.label.slice(6)), e.hexcode.split('-').map((h) => String.fromCharCode(parseInt(h, 16) - 0x1f1e6 + 65)).join(''))
    function plain(s) {
      return s
        .normalize('NFD')
        .replace(/\p{M}/gu, '')
        .toLowerCase()
        .replace(/&/g, 'and')
        .replace(/\bst\b\.?/g, 'saint')
        .replace(/[^a-z]/g, '')
    }
    const alias = {
      'Democratic Republic of Congo': 'CD', Congo: 'CG', "Cote d'Ivoire": 'CI', 'Cape Verde': 'CV', Myanmar: 'MM', 'Hong Kong': 'HK', Macao: 'MO', 'East Timor': 'TL',
      Palestine: 'PS', 'Micronesia (country)': 'FM', Curacao: 'CW', 'Sint Maarten (Dutch part)': 'SX', 'Saint Martin (French part)': 'MF', 'Saint Barthelemy': 'BL',
      'United States Virgin Islands': 'VI', 'Bonaire Sint Eustatius and Saba': 'BQ', Vatican: 'VA', 'Wallis and Futuna': 'WF', Kosovo: 'XK', Reunion: 'RE', Turkey: 'TR', 'Saint Helena': 'SH', 'Saint Vincent and the Grenadines': 'VC',
    }
    const zh = new Intl.DisplayNames('zh-TW', { type: 'region' })
    const missing = []
    const list = []
    let world = 0
    for (const r of rows) {
      if (r[2] !== year || !r[col]) continue
      const births = Math.round(Number(r[col]))
      if (r[0] === 'World') world = births
      if (!/^[A-Z]{3}$/.test(r[1])) continue
      const code = alias[r[0]] ?? flags.get(plain(r[0]))
      if (!code) missing.push(r[0])
      else list.push([code, zh.of(code).replace('中國香港特別行政區', '香港').replace('中國澳門特別行政區', '澳門'), births])
    }
    list.sort((a, b) => b[2] - a[2])
    const sum = list.reduce((n, r) => n + r[2], 0)
    console.log(`${list.length} 國，合計 ${sum}，全世界 ${world}，對不到國碼：${missing.join('、') || '無'}`)
    out(
      'reincarnation/births.ts',
      `// ${year} 年各國出生人數：聯合國 World Population Prospects 2024，Our World in Data 整理（CC BY）。
// 用 scripts/tool-data.mjs births 產生

/** [國碼, 國名, 出生人數] */
export const BIRTHS: readonly (readonly [code: string, name: string, births: number])[] = [
${list.map((r) => `  ['${r[0]}', '${r[1]}', ${r[2]}],`).join('\n')}
]
`,
    )
  },

  /**
   * kit/zhuyin-chars.txt：一行一個音，後面是「字＋常用程度」
   * kit/zhuyin-words.txt：「詞＋常用程度」，有破音字時再加上每個字用第幾個音
   * 常用程度是 log2(次數)×1.5，寫成一個 36 進位的字
   */
  zhuyin(dir) {
    const table = (name) => lines(join(dir, name)).map((l) => l.split(/\s+/)).filter((p) => p.length > 1 && !p[0].startsWith('#'))
    const count = new Map(table('phrase.occ').map(([w, n]) => [w, Number(n)]))
    const primary = new Map(table('heterophony1.list').map(([c, r]) => [c, r]))
    const mappings = table('BPMFMappings.txt').map(([w, ...r]) => [w, r])
    const weight = (n) => Math.min(35, Math.max(0, Math.round(Math.log2(n + 1) * 1.5)))

    // 破音字的次要讀音有多常見：看它在詞裡出現的比例
    const share = new Map()
    for (const [w, r] of mappings) {
      const n = count.get(w) ?? 0
      if (n) [...w].forEach((c, i) => share.set(c + r[i], (share.get(c + r[i]) ?? 0) + n))
    }
    // 來源的「主要讀音」有些是古音或少見的音，改成現在通用的
    const prefer = Object.fromEntries(
      '相ㄒㄧㄤ 和ㄏㄜˊ 刻ㄎㄜˋ 召ㄓㄠˋ 癌ㄞˊ 嗎ㄇㄚ˙ 呢ㄋㄜ˙ 嘛ㄇㄚ˙ 波ㄅㄛ 耶ㄧㄝ 勁ㄐㄧㄥˋ 縫ㄈㄥˊ 悶ㄇㄣˋ 鋪ㄆㄨ 頃ㄑㄧㄥˇ 膀ㄅㄤˇ 倆ㄌㄧㄚˇ 慨ㄎㄞˇ 靡ㄇㄧˇ 爪ㄓㄠˇ 紮ㄓㄚˊ 雌ㄘ 挾ㄒㄧㄚˊ 撇ㄆㄧㄝ 辟ㄅㄧˋ 闕ㄑㄩㄝ 伐ㄈㄚ 個ㄍㄜˋ 啊ㄚ 吧ㄅㄚ˙ 液ㄧㄝˋ'
        .split(' ')
        .map((s) => [s[0], s.slice(1)]),
    )
    const chars = new Map()
    for (const [c, r, , , set] of table('BPMFBase.txt')) if (set === 'big5' && /[\u4e00-\u9fff]/.test(c)) chars.set(c, [...new Set([...(chars.get(c) ?? []), r])])
    const syllables = new Map()
    for (const [c, readings] of chars) {
      const common = [...readings].sort((a, b) => (share.get(c + b) ?? 0) - (share.get(c + a) ?? 0))[0]
      const main = [prefer[c], primary.get(c)].find((r) => readings.includes(r)) ?? common
      const total = readings.reduce((n, r) => n + (share.get(c + r) ?? 0), 0) || 1
      const n = count.get(c) ?? 0
      for (const r of readings) {
        const k = r === main ? 1 : Math.min(0.25, (share.get(c + r) ?? 0) / total)
        const w = r === main ? weight(n) : Math.min(weight(n * k), weight(n) - 1)
        if (w >= 0) syllables.set(r, [...(syllables.get(r) ?? []), [c, w]])
      }
    }
    const order = [...syllables].sort(([a], [b]) => (a < b ? -1 : 1))
    for (const [, list] of order) list.sort((a, b) => b[1] - a[1])
    out('kit/zhuyin-chars.txt', order.map(([r, list]) => `${r} ${list.map(([c, w]) => c + w.toString(36)).join('')}`).join('\n'))

    // 每個字的讀音順序：常用的在前面，跟 kit/zhuyin.ts 讀檔時的算法一樣
    const readings = new Map()
    for (const [r, list] of order) for (const [c, w] of list) readings.set(c, [...(readings.get(c) ?? []), [r, w]])
    for (const list of readings.values()) list.sort((a, b) => b[1] - a[1])

    const least = { 2: 5, 3: 8, 4: 3, 5: 3, 6: 3 }
    const seen = new Map()
    const words = []
    for (const [w, r] of mappings) {
      const list = [...w]
      const n = count.get(w) ?? 0
      if (!(n >= least[list.length])) continue
      const index = list.map((c, i) => readings.get(c)?.findIndex(([x]) => x === r[i]) ?? -1)
      if (index.some((i) => i < 0 || i > 9)) continue
      // 同一個詞有兩種念法時，後面的念法算少見一點
      const again = seen.get(w) ?? 0
      seen.set(w, again + 1)
      words.push([w, `${w}${Math.max(0, weight(n) - again * 3).toString(36)}${index.some(Boolean) ? index.join('') : ''}`])
    }
    // 詞庫裡沒有的現代詞；都用最常見的讀音
    const modern =
      '半糖 少冰 去冰 微糖 全糖 正常冰 微冰 珍奶 手搖飲 奶蓋 波霸 椰果 芋圓 地瓜球 滷肉飯 鹽酥雞 麻辣鍋 好市多 蝦皮 外帶 內用 統編 環保杯 耍廢 已讀 已讀不回 按讚 追劇 滑手機 廢文 酸民 網紅 貼圖 限時動態 轉傳 開團 沒電 超派 超扯 超讚 腦補 小確幸 閨蜜 補班 特休 快篩 臺灣 臺北 臺中 臺南 狗狗 毛小孩 鏟屎官 好睏 好冷 太貴 等我 在哪 你在哪 快到了 知道了 辛苦了 吃什麼 喜歡你 麻煩你 幫我 晚一點 哈哈哈 掰掰 聖誕快樂 睡過頭 沒睡好'
    for (const w of modern.split(' ')) if (!seen.has(w) && [...w].every((c) => readings.has(c))) words.push([w, `${w}${w.length === 2 ? 'c' : '9'}`])
    // 破音字：來源沒收或念法不通用的詞。放在最前面，查詞時會先用這個念法；來源的念法留著，照它打也認得
    const tricky =
      '行員ㄏㄤˊ,ㄩㄢˊ 沒空ㄇㄟˊ,ㄎㄨㄥˋ 有空ㄧㄡˇ,ㄎㄨㄥˋ 人參ㄖㄣˊ,ㄕㄣ 數錢ㄕㄨˇ,ㄑㄧㄢˊ 還錢ㄏㄨㄢˊ,ㄑㄧㄢˊ 還我ㄏㄨㄢˊ,ㄨㄛˇ 還你ㄏㄨㄢˊ,ㄋㄧˇ 還給ㄏㄨㄢˊ,ㄍㄟˇ 還書ㄏㄨㄢˊ,ㄕㄨ 長高ㄓㄤˇ,ㄍㄠ 長胖ㄓㄤˇ,ㄆㄤˋ 長得ㄓㄤˇ,ㄉㄜ˙ 覺得ㄐㄩㄝˊ,ㄉㄜ˙ 記得ㄐㄧˋ,ㄉㄜ˙ 懂得ㄉㄨㄥˇ,ㄉㄜ˙ 捨得ㄕㄜˇ,ㄉㄜ˙ 顯得ㄒㄧㄢˇ,ㄉㄜ˙ 我覺得ㄨㄛˇ,ㄐㄩㄝˊ,ㄉㄜ˙ 倒水ㄉㄠˋ,ㄕㄨㄟˇ 倒茶ㄉㄠˋ,ㄔㄚˊ 倒車ㄉㄠˋ,ㄔㄜ 好奇ㄏㄠˋ,ㄑㄧˊ 種花ㄓㄨㄥˋ,ㄏㄨㄚ 種樹ㄓㄨㄥˋ,ㄕㄨˋ'
    for (const item of tricky.split(' ')) {
      const at = item.search(/[\u3105-\u312f]/)
      const w = item.slice(0, at)
      const index = item
        .slice(at)
        .split(',')
        .map((r, i) => readings.get(w[i]).findIndex(([x]) => x === r))
      if (index.some((i) => i < 0)) throw new Error(`讀音不對：${item}`)
      const digits = index.some(Boolean) ? index.join('') : ''
      const n = Math.max(12, weight(count.get(w) ?? 0)).toString(36)
      const same = words.findIndex(([x, t]) => x === w && t.slice(w.length + 1) === digits)
      if (same >= 0) words.splice(same, 1)
      words.unshift([w, `${w}${n}${digits}`])
    }

    words.sort((a, b) => a[0].length - b[0].length || (a[0] < b[0] ? -1 : 1))
    out('kit/zhuyin-words.txt', words.map(([, t]) => t).join(''))
    console.log(`${chars.size} 個字、${words.length} 個詞`)
  },

  /** 0000～9999 各一個字，沒有的用空格 */
  telegraph(file) {
    const table = Array(10000).fill(' ')
    for (const line of lines(file)) {
      const m = /^U\+([0-9A-F]+)\tkTaiwanTelegraph\t(\d{4})/.exec(line)
      if (m && table[Number(m[2])] === ' ') table[Number(m[2])] = String.fromCodePoint(parseInt(m[1], 16))
    }
    out('morse/telegraph.txt', table.join(''))
  },

  /** 照第一個字的字元碼除以 16 的餘數分成 16 個檔；一行是「句子、作者、題目」 */
  poems(dir) {
    const json = (name) => JSON.parse(readFileSync(join(dir, name), 'utf8'))
    const known = new Map()
    for (const line of lines(join(TOOLS, 'kit/zhuyin-chars.txt'))) for (const m of line.split(' ')[1]?.matchAll(/([^\0-\x7f])([0-9a-z])/gu) ?? []) known.set(m[1], Math.max(known.get(m[1]) ?? 0, parseInt(m[2], 36)))
    const rank = new Map(json('tangrank.json').map((r) => [`${r.author}|${r.title}`, Math.log10(1 + r.baidu + r.so360 + r.google)]))
    const classic = new Set()
    const walk = (node) => {
      if (Array.isArray(node)) node.forEach(walk)
      else if (node && typeof node === 'object') Object.values(node).forEach(walk)
      else if (typeof node === 'string') for (const l of node.split(/[，。！？；、：\s]/)) classic.add(l)
    }
    walk(json('tangshisanbaishou.json'))
    // 大家聽過的詩人排前面
    const famous = '李白 杜甫 王維 白居易 李商隱 杜牧 孟浩然 劉禹錫 王昌齡 岑參 韋應物 元稹 柳宗元 韓愈 賈島 溫庭筠 李賀 張九齡 王之渙 崔顥 張籍 許渾 高適 盧綸 李煜 王勃 駱賓王 陳子昂 賀知章 王建 孟郊 羅隱 韋莊 皮日休 陸龜蒙 錢起 劉長卿 薛濤 魚玄機'.split(' ')
    const gloomy = /[死屍鬼墳墓血囚獄殺淚哭病喪哀亡尸骷]/
    const starts = new Map()
    for (const p of json('tang.json')) {
      const fame = famous.includes(p.author) ? 6 - famous.indexOf(p.author) * 0.06 : 0
      const score = fame + (rank.get(`${p.author}|${p.title}`) ?? 0) * 0.3
      for (const para of p.paragraphs)
        for (const line of para.split(/[，。！？；、]/)) {
          const chars = [...line]
          if ((chars.length !== 5 && chars.length !== 7) || !/^[\u4e00-\u9fff]+$/.test(line)) continue
          // 整句都是常用字才讀得懂
          const rare = Math.min(...chars.map((c) => known.get(c) ?? 0))
          if (rare < 5) continue
          const s = score + (classic.has(line) ? 8 : 0) - (gloomy.test(line) ? 7 : 0) + rare * 0.06
          const list = starts.get(chars[0]) ?? starts.set(chars[0], []).get(chars[0])
          list.push([s, line, p.author, p.title])
        }
    }
    const files = Array.from({ length: 16 }, () => [])
    let total = 0
    for (const [c, list] of [...starts].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
      list.sort((a, b) => b[0] - a[0])
      const used = new Set()
      for (const length of [5, 7]) {
        let n = 0
        for (const [, line, author, title] of list) {
          if (line.length !== length || used.has(line)) continue
          used.add(line)
          const short = title.replace(/[（(].*/, '').replace(/^(相和歌辭|橫吹曲辭|雜曲歌辭|琴曲歌辭|清商曲辭|近代曲辭|郊廟歌辭|舞曲歌辭|鼓吹曲辭)\s*/, '').split(' ')[0]
          files[c.codePointAt(0) % 16].push([line, author, [...short].length > 14 ? `${[...short].slice(0, 13).join('')}…` : short].join('\t'))
          total++
          if (++n === 6) break
        }
      }
    }
    mkdirSync(join(TOOLS, 'acrostic/lines'), { recursive: true })
    files.forEach((f, i) => out(`acrostic/lines/${i.toString(16)}.txt`, f.join('\n')))
    console.log(`${starts.size} 個字、${total} 句`)
  },
}

const [task, ...args] = process.argv.slice(2)
if (!tasks[task]) {
  console.error(`用法：node scripts/tool-data.mjs <${Object.keys(tasks).join('|')}> <來源>`)
  process.exit(1)
}
tasks[task](...args)
