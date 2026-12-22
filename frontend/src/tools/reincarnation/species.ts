// 眾生模式：地球上同時活著的動物大約有幾隻。都是數量級的估計，各研究差好幾倍很正常。
// 線蟲：van den Hoogen 等 2019《Nature》（只算土裡的）；海裡的節肢動物、魚：Bar-On 等 2018《PNAS》；
// 土裡的節肢動物：Rosenberg 等 2023《Science Advances》；螞蟻：Schultheiss 等 2022《PNAS》；
// 野生哺乳類：Greenspoon 等 2023《PNAS》；鳥：Callaghan 等 2021《PNAS》；雞牛豬：聯合國糧農組織

export type Species = { id: string; icon: string; name: string; count: number; life: string; note: string }

export const SPECIES: readonly Species[] = [
  { id: 'nematode', icon: '🪱', name: '線蟲', count: 4.4e20, life: '幾天到幾週', note: '土裡一公釐長的小蟲。每一個人類對應大約五百億隻線蟲，你是其中一隻。' },
  { id: 'copepod', icon: '🦐', name: '橈足類（海裡的小甲殼類）', count: 1e20, life: '幾週到一年', note: '在海裡漂，偶爾被吃。藍鯨一口可以吃掉很多個你。' },
  { id: 'mite', icon: '🕷️', name: '土裡的蟎和跳蟲', count: 1e19, life: '幾週到一年', note: '住在落葉底下，工作是把葉子變成土。沒有老闆，也沒有薪水。' },
  { id: 'ant', icon: '🐜', name: '螞蟻', count: 2e16, life: '工蟻幾個月到幾年', note: '恭喜，一出生就有工作。沒有週末。' },
  { id: 'fish', icon: '🐟', name: '魚', count: 1e15, life: '一到二十年', note: '記憶力沒有傳說中那麼差，所以你會記得這件事。' },
  { id: 'mammal', icon: '🦇', name: '野生哺乳類（多半是蝙蝠或老鼠）', count: 1.3e11, life: '一到三十年', note: '野生哺乳類有三分之二是蝙蝠。倒著睡，血液不會衝腦。' },
  { id: 'bird', icon: '🐦', name: '野鳥', count: 5e10, life: '兩到十年', note: '會飛。大概是這張表裡最好的結果。' },
  { id: 'chicken', icon: '🐔', name: '雞', count: 2.7e10, life: '肉雞約六週', note: '地球上每個人平均分到三隻多。請珍惜你的雞排。' },
  { id: 'human', icon: '🧑', name: '人類', count: 8.2e9, life: '平均 73 年', note: '你抽到了人類！而且現在正用網頁看這行字，機率低到不可思議。' },
  { id: 'cow', icon: '🐄', name: '牛', count: 1.55e9, life: '十五到二十年', note: '四個胃，都是用來吃草的。' },
  { id: 'dog', icon: '🐶', name: '狗', count: 9e8, life: '十到十三年', note: '大部分沒有主人，但是都很期待有一個。' },
  { id: 'pig', icon: '🐷', name: '豬', count: 7.8e8, life: '肉豬約半年', note: '聰明程度跟三歲小孩差不多，希望你不要太早知道這件事。' },
  { id: 'cat', icon: '🐱', name: '貓', count: 6e8, life: '十二到十八年', note: '上輩子大概是拯救了銀河系。' },
]
