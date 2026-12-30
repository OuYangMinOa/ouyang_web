import { useParams } from 'react-router'
import { Create } from './Create'
import { Play } from './Play'
import './jigsaw.css'

/** `/games/jigsaw` 是上傳圖片、選片數；`/games/jigsaw/<代號>` 是那一張拼圖 */
export default function Jigsaw() {
  const { puzzle } = useParams()
  return puzzle ? <Play key={puzzle} id={puzzle} /> : <Create />
}
