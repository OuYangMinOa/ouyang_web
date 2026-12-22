import { Link } from 'react-router'
import { appPath, visibleApps } from '../../apps/registry'
import { useAuth } from '../../auth'
import { BOT, SECTIONS } from '../homeContent'
import Section from './Section'

/** 前面已經各有一段的 APP，不用再列一次 */
const ELSEWHERE = ['games', 'tools']

/** 其他 APP：來自 apps/registry.ts，沒權限的不會出現；第一塊是 Discord 機器人，不在站上、沒有連結 */
export default function AppPlates() {
  const auth = useAuth()
  return (
    <Section id="works" title={SECTIONS.works.title} note={SECTIONS.works.note}>
      <ul className="plates">
        <li>
          <div className="plate">
            <PlateBody glyph={BOT.glyph} name={BOT.name} desc={BOT.desc} tag={BOT.tag} live />
          </div>
        </li>
        {visibleApps(auth)
          .filter((app) => !ELSEWHERE.includes(app.id))
          .map((app) => (
            <li key={app.id}>
              <Link className="plate" to={appPath(app)}>
                <PlateBody glyph={app.glyph} name={app.name} desc={app.blurb} tag={app.tag} />
              </Link>
            </li>
          ))}
      </ul>
    </Section>
  )
}

function PlateBody({ glyph, name, desc, tag, live }: { glyph: string; name: string; desc: string; tag: string; live?: boolean }) {
  return (
    <>
      <span className="plate-glyph" aria-hidden="true">
        {glyph}
      </span>
      <h3>{name}</h3>
      <span className={`plate-tag ${live ? 'live' : ''}`}>{tag}</span>
      <p>{desc}</p>
    </>
  )
}
