// 首頁「來玩」的封面：1200×750 的 WebP，都是遊戲自己畫出來的畫面，只是藏掉了按鈕和文字。
// 魔法氣泡和俄羅斯方塊是用遊戲的引擎跑幾局、挑好看的盤面放大；其他是玩到一半的截圖。
// 換封面就換掉 covers/<遊戲 id>.webp。順序就是首頁上的順序，第一張最大
import mecha from './covers/mecha.webp'
import puyo from './covers/puyo.webp'
import racing from './covers/racing.webp'
import raid from './covers/raid.webp'
import tetris from './covers/tetris.webp'
import towerdefense from './covers/towerdefense.webp'

export const COVERS: { id: string; image: string }[] = [
  { id: 'raid', image: raid },
  { id: 'mecha', image: mecha },
  { id: 'racing', image: racing },
  { id: 'puyo', image: puyo },
  { id: 'towerdefense', image: towerdefense },
  { id: 'tetris', image: tetris },
]
