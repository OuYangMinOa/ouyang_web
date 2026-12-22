import { Link } from 'react-router'
import { TOOL_CATEGORIES, TOOLS } from '../../tools/registry'
import { SECTIONS } from '../homeContent'
import Section from './Section'

/** 每一類最多列幾個，其他的進工具大廳看 */
const SHOWN = 5

/** 小工具：照分類排，一類一格 */
export default function ToolShelf() {
  return (
    <Section id="tools" title={SECTIONS.tools.title} note={SECTIONS.tools.note}>
      <div className="shelf">
        {TOOL_CATEGORIES.map((category) => {
          const tools = TOOLS.filter((t) => t.category === category)
          const rest = tools.length - SHOWN
          return (
            <div key={category} className="shelf-box">
              <h3>{category}</h3>
              <ul>
                {tools.slice(0, SHOWN).map((t) => (
                  <li key={t.id}>
                    <Link to={`/tools/${t.id}`}>
                      <span aria-hidden="true">{t.icon}</span>
                      {t.name}
                    </Link>
                  </li>
                ))}
                {rest > 0 && (
                  <li>
                    <Link to={`/tools?c=${encodeURIComponent(category)}`} className="shelf-more">
                      還有 {rest} 個
                    </Link>
                  </li>
                )}
              </ul>
            </div>
          )
        })}
      </div>
    </Section>
  )
}
