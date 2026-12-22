// 晶晶體字典：中文=英文，一行很多組。遇到同樣開頭的詞取最長的
const RAW = `
我覺得=I think 我認為=I think 我以為=I thought 我不知道=I don't know 我的天=Oh my god 沒關係=it's okay 不好意思=sorry 對不起=sorry 謝謝=thank you
總之=anyway 其實=actually 基本上=basically 老實說=honestly 顯然=obviously 尤其是=especially 尤其=especially 終於=finally 或許=maybe 也許=maybe 可能=maybe 應該=should
但是=but 可是=but 不過=but 所以=so 因為=because 如果=if 而且=and 或者=or 然後=and then 雖然=although 除非=unless 直到=until
非常=super 超級=super 真的=really 完全=totally 絕對=definitely 一定=definitely 大概=roughly 幾乎=almost 永遠=forever 馬上=right now 立刻=right away 很快=soon
開心=happy 高興=happy 難過=sad 生氣=angry 緊張=nervous 興奮=excited 無聊=boring 尷尬=awkward 驚訝=surprised 失望=disappointed 滿意=satisfied 壓力=stress 焦慮=anxiety 累=tired 孤單=lonely 害怕=scared 擔心=worry 後悔=regret 享受=enjoy 喜歡=like 愛=love 討厭=hate 想念=miss
朋友=friend 好朋友=best friend 閨蜜=bestie 男朋友=boyfriend 女朋友=girlfriend 老公=husband 老婆=wife 家人=family 媽媽=mommy 爸爸=daddy 小孩=kids 寶寶=baby 同事=colleague 老闆=boss 主管=manager 客戶=client 老師=teacher 同學=classmate 醫生=doctor 阿姨=auntie 帥哥=handsome guy 美女=beautiful girl
早餐=breakfast 午餐=lunch 晚餐=dinner 早午餐=brunch 下午茶=afternoon tea 宵夜=late night snack 咖啡=coffee 拿鐵=latte 奶茶=milk tea 珍珠奶茶=bubble tea 牛排=steak 沙拉=salad 甜點=dessert 蛋糕=cake 餅乾=cookie 冰淇淋=ice cream 紅酒=red wine 啤酒=beer 水=water 牛奶=milk 雞排=chicken 火鍋=hot pot 便當=lunch box 水果=fruit 好吃=yummy 難吃=terrible 餐廳=restaurant 菜單=menu
漂亮=pretty 美麗=beautiful 可愛=cute 帥=handsome 性感=sexy 酷=cool 時尚=fashion 流行=trendy 衣服=clothes 洋裝=dress 裙子=skirt 外套=jacket 鞋子=shoes 高跟鞋=high heels 包包=bag 香水=perfume 口紅=lipstick 項鍊=necklace 戒指=ring 顏色=color 粉紅色=pink 黑色=black 白色=white 紅色=red 藍色=blue 綠色=green 簡單=simple 高級=high-end 特別=special 完美=perfect 奇怪=weird 瘋狂=crazy 神奇=amazing 厲害=awesome 重要=important 新鮮=fresh 健康=healthy 舒服=comfortable 方便=convenient 便宜=cheap 貴=expensive 
工作=work 上班=go to work 下班=off work 加班=overtime 開會=meeting 會議=meeting 報告=report 簡報=presentation 專案=project 計畫=plan 進度=progress 期限=deadline 截止日=deadline 薪水=salary 面試=interview 履歷=resume 辦公室=office 電腦=computer 手機=phone 電話=phone call 訊息=message 信箱=email 檔案=file 問題=problem 答案=answer 決定=decision 建議=suggestion 意見=opinion 想法=idea 靈感=inspiration 機會=chance 經驗=experience 團隊=team 溝通=communicate 討論=discuss 確認=confirm 準備=prepare 完成=finish 開始=start 結束=end 取消=cancel 更新=update 修改=modify 檢查=check 安排=arrange 解決=solve 成功=success 失敗=fail 錯誤=mistake 
今天=today 明天=tomorrow 昨天=yesterday 早上=morning 下午=afternoon 晚上=tonight 週末=weekend 星期一=Monday 星期五=Friday 週一=Monday 週五=Friday 假期=vacation 放假=on vacation 生日=birthday 聖誕節=Christmas 新年=New Year 時間=time 
台北=Taipei 高雄=Kaohsiung 日本=Japan 東京=Tokyo 美國=America 紐約=New York 巴黎=Paris 倫敦=London 飯店=hotel 機場=airport 飛機=flight 捷運=MRT 公車=bus 計程車=taxi 開車=drive 旅行=travel 出國=go abroad 海邊=beach 百貨公司=department store 健身房=gym 學校=school 醫院=hospital 廁所=restroom 冰箱=fridge 
吃=eat 喝=drink 買=buy 逛街=go shopping 購物=shopping 看電影=watch movie 電影=movie 音樂=music 唱歌=sing 跳舞=dance 運動=workout 跑步=jogging 瑜珈=yoga 睡覺=sleep 起床=wake up 洗澡=shower 化妝=makeup 拍照=take photo 照片=photo 自拍=selfie 影片=video 直播=live 聊天=chat 約會=date 派對=party 婚禮=wedding 禮物=gift 驚喜=surprise 遊戲=game 書=book 故事=story 感覺=feeling 味道=taste 心情=mood 生活=life 風格=style 習慣=habit 個性=personality 夢想=dream 品質=quality 細節=detail 重點=point 
等一下=wait a second 等我=wait for me 拜託=please 加油=come on 小心=be careful 沒問題=no problem 不可能=impossible 看起來=look like 聽起來=sounds like 變成=become 相信=believe 記得=remember 忘記=forget 需要=need 想要=want 希望=hope 幫忙=help 幫我=help me 遲到=late 塞車=traffic jam 下雨=raining 天氣=weather 熱=hot 冷=cold 貓=cat 狗=dog 錢=money 免費=free 打折=on sale 排隊=line up 減肥=on a diet 感冒=catch a cold 
`

export const WORDS = new Map(
  [...RAW.matchAll(/(\p{Script=Han}+)=([^=]+?)(?=\s+\p{Script=Han}+=|\s*$)/gu)].map((m) => [m[1], m[2].trim()] as const),
)

/** 句子中間隨機插進去的口頭禪 */
export const FILLERS = ['you know', 'like', 'I mean', 'actually', 'basically', 'to be honest', 'whatever', 'seriously', 'by the way']
export const OPENINGS = ['Oh my god，', 'Well，', 'Hey，', 'So，', 'OK，', 'Honestly，']
export const ENDINGS = ['，right?', '，you know?', '，是不是很 amazing？', '，I can\'t even。', '，so funny～', '，just saying。']

export type Jargon = { said: string; means: string }

export const BOSS: Jargon[] = [
  { said: '這個很簡單', means: '我不知道怎麼做，但是你今天要做完' },
  { said: '不急，有空再弄', means: '明天早上我會問你' },
  { said: '你先做，做完我們再看', means: '我也不知道要什麼，等你做完我才知道不要什麼' },
  { said: '大方向沒問題', means: '每一個細節都要改' },
  { said: '我們是一個大家庭', means: '不給加班費的那種' },
  { said: '這是一個很好的學習機會', means: '沒有人想做，也沒有獎金' },
  { said: '我講個小地方', means: '全部重做' },
  { said: '這個我們會後再討論', means: '不要在大家面前講這個' },
  { said: '你有沒有其他想法？', means: '你的想法不行' },
  { said: '能者多勞', means: '做得好的獎勵是更多工作' },
  { said: '共體時艱', means: '今年沒有加薪' },
  { said: '你覺得呢？', means: '請猜出我心裡的答案' },
  { said: '我只看結果', means: '過程中你發生什麼事我都不管' },
  { said: '之後會有獎金', means: '「之後」是一種哲學概念' },
  { said: '這個案子很有彈性', means: '需求還沒有定案，但截止日定了' },
  { said: '辛苦了', means: '等一下還有一件事' },
  { said: '你最近是不是不太忙？', means: '我準備了一個東西給你' },
  { said: '我不是在怪你', means: '我在怪你' },
]

export const WORKER: Jargon[] = [
  { said: '收到', means: '我看到了，至於會不會做是另一回事' },
  { said: '好的，我看一下', means: '我現在才第一次聽說這件事' },
  { said: '這個我再確認一下', means: '我完全忘記了' },
  { said: '理論上可以', means: '實際上不行' },
  { said: '快好了', means: '還沒開始' },
  { said: '剩最後一點', means: '最後一點佔全部的八成' },
  { said: '我這邊是正常的', means: '不關我的事' },
  { said: '應該是快取的問題', means: '我不知道，你先重新整理，讓我多想三分鐘' },
  { said: '這是歷史因素', means: '以前的人寫的，不要問我' },
  { said: '我們線下討論', means: '拜託讓我結束這個會議' },
  { said: '謝謝您寶貴的意見', means: '不會改' },
  { said: '如上次信件所述', means: '你到底有沒有看信' },
  { said: '再麻煩您了', means: '這是你的工作，請快點' },
  { said: '不好意思打擾一下', means: '你已經三天沒回我了' },
  { said: '我盡量', means: '不要期待' },
  { said: '技術上沒問題', means: '其他每個地方都有問題' },
  { said: '沒事，你先忙', means: '我自己做完了，但是我會記得這件事' },
  { said: '我有一個小問題', means: '準備好，要大改了' },
]

/** 廢話報告的零件 */
export const REPORT = {
  open: ['針對這個議題，', '從宏觀的角度來看，', '回到使用者的本質，', '站在第一性原理的高度，', '基於上季的覆盤，', '在既有的戰略框架之下，', '對標業界標竿之後，'],
  subject: ['我們的核心價值主張', '整體的顧客旅程', '這條第二成長曲線', '跨部門的協作機制', '底層的數據資產', '現階段的商業閉環', '這個垂直場景的痛點', '組織的心智模型'],
  verb: ['需要被重新賦能', '必須打出一套組合拳', '應該先對齊顆粒度', '正在形成一個正向飛輪', '已經沉澱出可複製的方法論', '要用敏捷的節奏持續迭代', '還缺少一個有力的抓手', '可以透過去中心化的思維解構'],
  link: ['，同時', '，進而', '，並且在這個基礎上', '，從而', '，最終'],
  result: ['拉通上下游的資源', '創造一加一大於三的綜效', '把漏斗的每一層都打透', '達成降本增效的北極星指標', '讓生態系裡的每個角色都能共好', '把護城河挖深、把天花板打破', '建立可量化、可追蹤、可規模化的體系'],
  end: ['。以上，看大家還有沒有補充。', '。細節我們會後再拉齊。', '。下一步，先成立一個專案小組。', '。具體怎麼做，我相信團隊會有答案。', '。結論是，我們需要再開一次會。'],
}
