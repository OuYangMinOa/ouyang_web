import { Link } from 'react-router'
import { GAME_CATEGORIES, GAMES, type GameInfo } from '../../games/registry'
import { SECTIONS } from '../homeContent'
import { COVERS } from './covers'
import Section from './Section'

const covers = COVERS.map(({ id, image }) => ({ image, game: GAMES.find((g) => g.id === id) })).filter(
  (cover): cover is { image: string; game: GameInfo } => cover.game !== undefined,
)

/** 來玩：幾款遊戲的實際畫面，底下是全部遊戲照分類排的索引 */
export default function Play() {
  return (
    <Section id="play" title={SECTIONS.play.title} note={SECTIONS.play.note}>
      <ul className="covers">
        {covers.map(({ game, image }) => (
          <li key={game.id}>
            <Link to={`/games/${game.id}`} className="cover">
              <span className="cover-frame">
                <img src={image} alt="" width="1200" height="750" loading="lazy" decoding="async" />
              </span>
              <span className="cover-text">
                <strong>{game.name}</strong>
                <span>{game.lobby?.players ?? game.tags.join('・')}</span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
      <div className="index">
        {GAME_CATEGORIES.map((category) => (
          <div key={category} className="index-row">
            <h3>{category}</h3>
            <ul>
              {GAMES.filter((g) => g.category === category).map((g) => (
                <li key={g.id}>
                  <Link to={`/games/${g.id}`}>
                    <span aria-hidden="true">{g.icon}</span>
                    {g.name}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </Section>
  )
}
