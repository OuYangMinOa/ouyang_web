// 每一種花式都是「文字進、文字出」，用 Unicode 裡本來就有的字和附加符號，所以貼到哪裡都能顯示

type Fancy = {
  name: string
  make: (text: string) => string
  /** 只對英文和數字有作用 */
  latin?: boolean
  /** 有些電腦的中文字型畫不出這種符號，會變成方框；預覽改用 CSS 畫出手機上的樣子 */
  look?: 'strike' | 'under' | 'wave' | 'slash'
}

/** 數學字母區：大寫、小寫、數字各從哪個碼開始；有些字母當年先被別的區用掉了，要另外對照 */
function alphabet(upper: number, lower: number, digit = 0, holes: Record<string, string> = {}) {
  return (text: string) =>
    [...text]
      .map((c) => {
        if (holes[c]) return holes[c]
        const code = c.charCodeAt(0)
        if (c >= 'A' && c <= 'Z') return String.fromCodePoint(upper + code - 65)
        if (c >= 'a' && c <= 'z') return String.fromCodePoint(lower + code - 97)
        if (digit && c >= '0' && c <= '9') return String.fromCodePoint(digit + code - 48)
        return c
      })
      .join('')
}
const table = (from: string, to: string) => {
  const map = new Map([...from].map((c, i) => [c, [...to][i]]))
  return (text: string) => [...text].map((c) => map.get(c) ?? c).join('')
}
const every = (mark: string) => (text: string) => [...text].map((c) => (/\s/.test(c) ? c : c + mark)).join('')
const join = (sep: string) => (text: string) => [...text].filter((c) => c.trim()).join(sep)
const wrap = (a: string, b: string) => (text: string) => [...text].map((c) => (c.trim() ? a + c + b : c)).join('')
const around = (a: string, b: string) => (text: string) => `${a}${text}${b}`
/** 顯示寬度：中文算 2 */
const widthOf = (text: string) => [...text].reduce((n, c) => n + (c.codePointAt(0)! > 0x2e7f ? 2 : 1), 0)

const FLIP = table('abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789.,!?\'"()[]{}<>&_', 'ɐqɔpǝɟƃɥᴉɾʞlɯuodbɹsʇnʌʍxʎz∀ᗺƆᗡƎℲ⅁HIſʞ⅂WNOԀQᴚS⊥∩ΛMX⅄Z0ƖᄅƐㄣϛ9ㄥ86˙\'¡¿,„)(][}{><⅋‾')

export const GROUPS: { name: string; list: Fancy[] }[] = [
  {
    name: '中文也可以',
    list: [
      { name: '愛心隔開', make: join('♥') },
      { name: '星星隔開', make: join('☆') },
      { name: '小花隔開', make: join('✿') },
      { name: '寬寬的', make: join('　') },
      { name: '圈起來', make: every('\u20dd') },
      { name: '框起來', make: every('\u20de') },
      { name: '頭上一點', make: every('\u0307') },
      { name: '頭上長角', make: every('\u030c') },
      { name: '外星訊號', make: every('\u0489') },
      { name: '方括號', make: wrap('【', '】') },
      { name: '泡泡', make: wrap('꒰', '꒱') },
      { name: '倒著寫', make: (t) => [...t].reverse().join('') },
      { name: '樓梯', make: (t) => [...t].map((c, i) => '　'.repeat(i) + c).join('\n') },
      { name: '直排', make: (t) => t.split('\n').map((l) => [...l].join('\n')).join('\n\n') },
      { name: '慢慢說', make: (t) => [...t].filter((c) => c.trim()).join('……') },
      { name: '每個字都是句子', make: (t) => [...t].filter((c) => c.trim()).map((c) => `${c}。`).join('') },
      { name: '逐字登場', make: (t) => [...t].map((_, i, all) => all.slice(0, i + 1).join('')).join('\n') },
    ],
  },
  {
    name: '刪除線和底線（下面是手機上的樣子，有些電腦看中文會變成方框）',
    list: [
      { name: '刪除線', make: every('\u0336'), look: 'strike' },
      { name: '底線', make: every('\u0332'), look: 'under' },
      { name: '波浪底線', make: every('\u0330'), look: 'wave' },
      { name: '斜線劃掉', make: every('\u0338'), look: 'slash' },
    ],
  },
  {
    name: '外框和裝飾',
    list: [
      { name: '翅膀', make: around('꧁', '꧂') },
      { name: '星光', make: around('･ﾟ✧ ', ' ✧ﾟ･') },
      { name: '火星名片', make: around('★彡 ', ' 彡★') },
      { name: '花邊', make: around('✿ ❀ ', ' ❀ ✿') },
      { name: '貓耳', make: (t) => `／l、\n（ﾟ､ ｡ ７　${t}\nl、 ~ヽ\nじしf_, )ノ` },
      {
        name: '對話框',
        make: (t) => {
          const rows = t.split('\n')
          const w = Math.max(...rows.map(widthOf))
          return [`╭${'─'.repeat(w + 2)}╮`, ...rows.map((r) => `│ ${r}${' '.repeat(w - widthOf(r))} │`), `╰─┬${'─'.repeat(Math.max(0, w))}╯`, '  ╰ (・ω・)'].join('\n')
        },
      },
      {
        name: '兔子舉牌',
        make: (t) => {
          const rows = t.split('\n')
          const w = Math.max(...rows.map(widthOf))
          return [`|${'￣'.repeat(Math.ceil(w / 2) + 1)}|`, ...rows.map((r) => `　${r}`), `|${'＿'.repeat(Math.ceil(w / 2) + 1)}|`, '(\\__/) ||', '(•ㅅ•) ||', '/ 　 づ'].join('\n')
        },
      },
      { name: '大聲公', make: around('📢 ', '！！！') },
      { name: '拍手強調', make: join('👏') },
    ],
  },
  {
    name: '英文和數字',
    list: [
      { name: '粗體', make: alphabet(0x1d5d4, 0x1d5ee, 0x1d7ec), latin: true },
      { name: '斜體', make: alphabet(0x1d608, 0x1d622), latin: true },
      { name: '襯線粗體', make: alphabet(0x1d400, 0x1d41a, 0x1d7ce), latin: true },
      { name: '花體', make: alphabet(0x1d4d0, 0x1d4ea), latin: true },
      { name: '哥德體', make: alphabet(0x1d56c, 0x1d586), latin: true },
      { name: '空心', make: alphabet(0x1d538, 0x1d552, 0x1d7d8, { C: 'ℂ', H: 'ℍ', N: 'ℕ', P: 'ℙ', Q: 'ℚ', R: 'ℝ', Z: 'ℤ' }), latin: true },
      { name: '打字機', make: alphabet(0x1d670, 0x1d68a, 0x1d7f6), latin: true },
      { name: '全形', make: (t) => [...t].map((c) => (c >= '!' && c <= '~' ? String.fromCharCode(c.charCodeAt(0) + 0xfee0) : c === ' ' ? '　' : c)).join(''), latin: true },
      { name: '圈圈', make: alphabet(0x24b6, 0x24d0, 0, Object.fromEntries([...'0123456789'].map((d, i) => [d, '⓪①②③④⑤⑥⑦⑧⑨'[i]]))), latin: true },
      { name: '黑方塊', make: (t) => alphabet(0x1f170, 0x1f170)(t), latin: true },
      { name: '小型大寫', make: table('abcdefghijklmnopqrstuvwxyz', 'ᴀʙᴄᴅᴇꜰɢʜɪᴊᴋʟᴍɴᴏᴘǫʀꜱᴛᴜᴠᴡxʏᴢ'), latin: true },
      { name: '上標', make: table('abcdefghijklmnopqrstuvwxyzABDEGHIJKLMNOPRTUVW0123456789+-=()', 'ᵃᵇᶜᵈᵉᶠᵍʰⁱʲᵏˡᵐⁿᵒᵖᑫʳˢᵗᵘᵛʷˣʸᶻᴬᴮᴰᴱᴳᴴᴵᴶᴷᴸᴹᴺᴼᴾᴿᵀᵁⱽᵂ⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁼⁽⁾'), latin: true },
      { name: '上下顛倒', make: (t) => [...FLIP(t)].reverse().join(''), latin: true },
    ],
  },
]

const UP = '\u030d\u030e\u0304\u0305\u033f\u0311\u0306\u0310\u0352\u0357\u0351\u0307\u0308\u030a\u0342\u0343\u0344\u034a\u034b\u034c\u0303\u0302\u030c\u0350\u0300\u0301\u030b\u030f\u0312\u0313\u0314\u033d\u0309\u0363\u0364\u0365\u0366\u0367\u0368\u0369\u036a\u036b\u036c\u036d\u036e\u036f'
const DOWN = '\u0316\u0317\u0318\u0319\u031c\u031d\u031e\u031f\u0320\u0324\u0325\u0326\u0329\u032a\u032b\u032c\u032d\u032e\u032f\u0330\u0331\u0332\u0333\u0339\u033a\u033b\u033c\u0345\u0347\u0348\u0349\u034d\u034e\u0353\u0354\u0355\u0356\u0359\u035a\u0323'

/** Windows 的中文字型沒有這些附加符號，直接加在國字上會變方框；掛在後面的髮絲空格上，就會改用有的字型畫 */
const carrier = (c: string) => (c > '\u2e7f' ? `${c}\u200a` : c)

/** 克蘇魯文字：每個字上下長出一堆附加符號 */
export function zalgo(text: string, amount: number, random: () => number): string {
  const some = (marks: string, n: number) => Array.from({ length: Math.round(random() * n) }, () => marks[Math.floor(random() * marks.length)]).join('')
  return [...text].map((c) => (/\s/.test(c) ? c : carrier(c) + some(UP, amount) + some(DOWN, amount))).join('')
}
