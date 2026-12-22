// npm run build 最後會跑這支，從 APP、小工具、小遊戲的登記（src/apps/registry.ts 等）和首頁、關於頁的文字產生：
// - 本站的功能清單 dist/site-catalog.json：後端 AI 助手的「搜尋本站功能」（backend/src/ai_builtin.rs 的 site_search）
//   和給爬蟲的網站地圖、robots.txt（backend/src/crawlers.rs）都從這裡查
// - 給不跑 JavaScript 的爬蟲（搜尋引擎、AI、公司防火牆的網站分類）看的 HTML：<head> 裡的標題、說明、canonical、
//   Open Graph 和結構化資料（JSON-LD），以及 #root 裡沒登入時的頁面內容。每個網址本來都拿到同一份 index.html，
//   所以依頁面寫成幾份，後端依網址回（backend/src/prerender.rs）：
//   - dist/index.html：首頁，/ 由後端直接當靜態檔送
//   - dist/.prerender/about.html：關於頁 /about
//   - dist/.prerender/spa.html：其他網址共用；canonical 和 og:url 要看網址，由後端補上
// - dist/.prerender/llms.txt、index.md：給 AI 看的網站簡介，和首頁的 Markdown 版
// .prerender 是點開頭的資料夾，後端不會把它當靜態檔直接送出去，只從自己的路由回。
// 之後新增 APP、工具或遊戲，只要登記進 registry 就會跟著變，不用另外維護清單。
//
// 用 Vite 的 SSR 載入 registry（TypeScript、路徑別名都照前端的設定），遊戲和工具本身是 lazy import，不會被載入。
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const dist = resolve(root, 'dist')
const prerender = resolve(dist, '.prerender')
const out = resolve(dist, 'site-catalog.json')
const indexHtml = resolve(dist, 'index.html')
const ROOT = '<div id="root"></div>'
const TITLE = /<title>[^<]*<\/title>/g

const escapeHtml = (text) =>
  String(text).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])

/** 頁首：沒登入時的樣子（站名、登入），class 跟 App.tsx 的 Header 一樣 */
const staticHeader = (home) => `<div class="site-top">
        <header class="site-header">
          <a href="/" class="brand">${escapeHtml(home.SITE_NAME)}</a>
          <div class="header-end"><a href="/login" class="header-link">登入</a></div>
        </header>
      </div>`

/** 首頁和關於頁共用的經歷 */
const staticProfile = (home) =>
  home.PROFILE.map((row) => {
    const value = row.to ? `<a href="${escapeHtml(row.to)}">${escapeHtml(row.value)}</a>` : escapeHtml(row.value)
    return `<div><dt>${escapeHtml(row.label)}</dt><dd>${value}</dd></div>`
  }).join('')

/** 一類一組的連結，首頁的遊戲索引和小工具都是這樣 */
const staticGroup = (className, { category, items }) =>
  `<div class="${className}"><h3>${escapeHtml(category)}</h3><ul>${items
    .map(
      (item) =>
        `<li><a href="${escapeHtml(item.to)}"><span aria-hidden="true">${escapeHtml(item.icon)}</span>${escapeHtml(item.name)}</a></li>`,
    )
    .join('')}</ul></div>`

/** 首頁的一段，跟 pages/home/Section.tsx 一樣 */
const staticSection = (id, { title, note }, body) => `<section id="${id}" class="home-section">
            <div class="home-wrap home-section-grid">
              <h2 class="home-title">${escapeHtml(title)}</h2>
              <div class="home-content">
                <p class="home-note">${escapeHtml(note)}</p>
                ${body}
              </div>
            </div>
          </section>`

/**
 * 沒登入的人看到的首頁（頁首、自我介紹、遊戲、工具、其他 APP、頁尾），寫成 HTML 放進 #root。
 * 結構和 class 跟 Home.tsx、pages/home/ 和 App.tsx 的 Header 一樣，樣式直接套用；風景、今天、封面和留言牆要等
 * JavaScript，這裡不放。React 載入後 createRoot 會換掉 #root 裡的東西。
 * 首頁以外的網址拿到的 spa.html 也有這一份（防火牆的網站分類不一定看首頁）：後面那段小程式在首頁以外先清掉，
 * 等 React 畫出那一頁，不會先閃一下首頁。
 */
function staticHome(home, { apps, games, tools }) {
  const plate = (entry) => {
    const body =
      `<span class="plate-glyph" aria-hidden="true">${escapeHtml(entry.glyph)}</span>` +
      `<h3>${escapeHtml(entry.name)}</h3>` +
      `<span class="plate-tag${entry.live ? ' live' : ''}">${escapeHtml(entry.tag)}</span>` +
      `<p>${escapeHtml(entry.desc)}</p>`
    return entry.to
      ? `<li><a class="plate" href="${escapeHtml(entry.to)}">${body}</a></li>`
      : `<li><div class="plate">${body}</div></li>`
  }
  const { play, tools: shelf, works } = home.SECTIONS
  return `<div id="root">
      ${staticHeader(home)}
      <main>
        <div class="home">
          <section class="vista">
            <div class="vista-stage"><h1 class="vista-name">${escapeHtml(home.OWNER)}</h1></div>
            <div class="home-wrap hero-ground"><p class="hero-lead">${escapeHtml(home.LEAD)}</p></div>
          </section>
          <dl class="home-wrap home-facts">${staticProfile(home)}</dl>
          ${staticSection('play', play, `<div class="index">${games.map((group) => staticGroup('index-row', group)).join('')}</div>`)}
          ${staticSection('tools', shelf, `<div class="shelf">${tools.map((group) => staticGroup('shelf-box', group)).join('')}</div>`)}
          ${staticSection('works', works, `<ul class="plates">${[home.BOT, ...apps].map(plate).join('')}</ul>`)}
          <footer class="home-foot">
            <div class="home-wrap home-foot-row">
              <span>© ${home.UPDATED.slice(0, 4)} ${escapeHtml(home.OWNER)}・更新於 <time datetime="${home.UPDATED}">${home.UPDATED}</time></span>
              <nav class="home-foot-links" aria-label="關於這個網站"><a href="/about">關於</a><a href="${escapeHtml(home.GITHUB)}">GitHub</a></nav>
            </div>
          </footer>
        </div>
        <noscript><p class="home-wrap muted">這個網站的功能要開啟 JavaScript 才能使用。</p></noscript>
      </main>
    </div>
    <script>
      // 上面的首頁只給首頁和不跑 JavaScript 的爬蟲；其他網址先清掉，等 React 畫出那一頁
      if (location.pathname !== '/') document.getElementById('root').replaceChildren()
    </script>`
}

/** 關於頁，結構和 class 跟 pages/About.tsx 一樣 */
function staticAbout(home, about) {
  const sources = about.SOURCES.map((source) => {
    const links = source.via.map((link) => `<a href="${escapeHtml(link.url)}">${escapeHtml(link.name)}</a>`).join('、')
    return `<li><strong>${escapeHtml(source.topic)}</strong>：${links}。${escapeHtml(source.note ?? '')}</li>`
  })
  return `<div id="root">
      ${staticHeader(home)}
      <main>
        <article class="about">
          <h1>${escapeHtml(about.ABOUT_TITLE)}</h1>
          <p class="about-lead">${escapeHtml(about.ABOUT_LEAD)}</p>
          <section>
            <h2>作者：${escapeHtml(home.OWNER)}</h2>
            <dl class="home-profile">${staticProfile(home)}</dl>
            <p>${escapeHtml(about.THESIS.text)}<a href="/thesis">${escapeHtml(about.THESIS.link)}</a>。</p>
          </section>
          <section>
            <h2>資料從哪裡來</h2>
            <ul class="about-sources">
              ${sources.join('\n              ')}
            </ul>
          </section>
          <section>
            <h2>怎麼做的</h2>
            <p>${escapeHtml(about.BUILT_WITH)}</p>
          </section>
          <section>
            <h2>聯絡</h2>
            <p>${escapeHtml(about.CONTACT.label)}：<a href="${escapeHtml(about.CONTACT.url)}">${escapeHtml(about.CONTACT.text)}</a></p>
          </section>
          <p class="muted about-updated">更新於 <time datetime="${home.UPDATED}">${home.UPDATED}</time></p>
        </article>
      </main>
    </div>`
}

/**
 * <head> 裡給搜尋引擎、AI 和社群預覽看的標籤，取代 index.html 原本的 <title>。
 * url 是這一頁的正式網址；spa.html 沒有，由後端依網址補上 canonical 和 og:url。
 */
function headTags(home, { title, description, url, ogTitle, graph, extra = [] }) {
  const meta = (attr, key, content) => `<meta ${attr}="${key}" content="${escapeHtml(content)}" />`
  // JSON 裡的 < 寫成 <，內容怎麼改都不會提早結束 <script>
  const jsonLd = JSON.stringify({ '@context': 'https://schema.org', '@graph': graph }).replace(/</g, '\\u003c')
  return [
    `<title>${escapeHtml(title)}</title>`,
    meta('name', 'description', description),
    meta('name', 'author', home.OWNER),
    ...(url ? [`<link rel="canonical" href="${escapeHtml(url)}" />`] : []),
    ...extra,
    meta('property', 'og:type', 'website'),
    meta('property', 'og:site_name', home.SITE_NAME),
    meta('property', 'og:locale', 'zh_TW'),
    meta('property', 'og:title', ogTitle),
    meta('property', 'og:description', description),
    ...(url ? [meta('property', 'og:url', url)] : []),
    // 分享預覽圖：frontend/public/og-image.png
    meta('property', 'og:image', `${home.SITE_URL}/og-image.png`),
    meta('property', 'og:image:width', '1200'),
    meta('property', 'og:image:height', '630'),
    meta('property', 'og:image:alt', `${home.SITE_NAME}：${home.OWNER}的個人網站`),
    meta('name', 'twitter:card', 'summary_large_image'),
    `<script type="application/ld+json">${jsonLd}</script>`,
  ].join('\n    ')
}

/** 換掉 Vite 打包出來的 index.html 的 <title> 和 #root */
function page(shell, head, body) {
  if (shell.split(ROOT).length !== 2) throw new Error(`dist/index.html 裡要剛好有一個 ${ROOT}`)
  if (shell.match(TITLE)?.length !== 1) throw new Error('dist/index.html 裡要剛好有一個 <title>')
  return shell.replace(TITLE, () => head).replace(ROOT, () => body)
}

/** llms.txt（https://llmstxt.org）：網站簡介和沒登入也能用的頁面，各一句說明 */
function llmsTxt(home, about, items) {
  const visible = items.filter((item) => !item.login && !item.permission)
  const list = (entries) => entries.map((entry) => `- [${entry.name}](${home.SITE_URL}${entry.url})：${entry.description}`)
  const section = (title, entries) => [`## ${title}`, '', ...list(entries), '']
  return [
    `# ${home.SITE_NAME}`,
    '',
    `> ${home.DESCRIPTION}`,
    '',
    `${about.ABOUT_LEAD}網站是繁體中文，作者${home.OWNER}是${home.PERSON.jobTitle}。`,
    '',
    ...section('主要頁面', [
      { name: '首頁', url: '/', description: `${home.OWNER}的自我介紹，和站上的遊戲、工具、APP。` },
      ...visible.filter((item) => item.kind === 'page'),
      ...visible.filter((item) => item.kind === 'app'),
    ]),
    ...section('小遊戲', visible.filter((item) => item.kind === 'game')),
    ...section('小工具', visible.filter((item) => item.kind === 'tool')),
    '## Optional',
    '',
    `- [首頁的 Markdown 版](${home.SITE_URL}/index.md)：自我介紹、遊戲、工具和 APP，內容跟首頁一樣。`,
    `- [網站地圖](${home.SITE_URL}/sitemap.xml)：所有不用登入的頁面。`,
    '',
  ].join('\n')
}

/** 首頁的 Markdown 版，內容跟 staticHome 一樣 */
function indexMd(home, { apps, games, tools }) {
  const url = (path) => `${home.SITE_URL}${path}`
  const profile = home.PROFILE.map((row) => `- ${row.label}：${row.to ? `[${row.value}](${url(row.to)})` : row.value}`)
  const groups = ({ title, note }, list) => [
    `## ${title}`,
    '',
    note,
    '',
    ...list.map(({ category, items }) => `- ${category}：${items.map((item) => `[${item.name}](${url(item.to)})`).join('、')}`),
    '',
  ]
  const works = [home.BOT, ...apps].map(
    (entry) => `### ${entry.to ? `[${entry.name}](${url(entry.to)})` : entry.name}\n\n${entry.desc}（${entry.tag}）`,
  )
  return [
    `# ${home.OWNER}`,
    '',
    `> ${home.SITE_NAME}（${url('/')}）首頁的 Markdown 版。整個網站的簡介在 ${url('/llms.txt')}`,
    '',
    home.LEAD,
    '',
    ...profile,
    '',
    ...groups(home.SECTIONS.play, games),
    ...groups(home.SECTIONS.tools, tools),
    `## ${home.SECTIONS.works.title}`,
    '',
    home.SECTIONS.works.note,
    '',
    works.join('\n\n'),
    '',
    '---',
    '',
    `© ${home.UPDATED.slice(0, 4)} ${home.OWNER}・更新於 ${home.UPDATED}・[關於](${url('/about')})・[GitHub](${home.GITHUB})`,
    '',
  ].join('\n')
}

const server = await createServer({
  root,
  configFile: resolve(root, 'vite.config.ts'),
  logLevel: 'error',
  server: { middlewareMode: true, hmr: false },
  appType: 'custom',
})

try {
  const registry = await server.ssrLoadModule('/src/apps/registry.ts')
  const { APPS } = registry
  const { TOOLS, TOOL_CATEGORIES } = await server.ssrLoadModule('/src/tools/registry.ts')
  const { GAMES, GAME_CATEGORIES } = await server.ssrLoadModule('/src/games/registry.ts')
  const home = await server.ssrLoadModule('/src/pages/homeContent.ts')
  const about = await server.ssrLoadModule('/src/pages/aboutContent.ts')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(home.UPDATED ?? '')) throw new Error(`打包日期不對：${home.UPDATED}（vite.config.ts）`)

  /** 不在任何 APP 裡、但使用者會問到的頁面 */
  const EXTRA_PAGES = [
    {
      id: 'about',
      name: '關於',
      url: '/about',
      description: `${home.OWNER}的經歷、網站上有什麼、天氣與地震等資料的來源，以及聯絡方式。`,
    },
    { id: 'feedback', name: '回報與許願', url: '/feedback', description: '回報問題或許願想要的新功能，管理員會在這裡回覆，不用登入也能送。' },
    { id: 'account', name: '我的帳號', url: '/account', description: '修改自己的密碼。', login: true },
  ]

  const items = [
    ...APPS.map((app) => ({
      kind: 'app',
      id: app.id,
      name: app.name,
      description: app.blurb,
      url: `/${app.id}`,
      tags: [app.tag].filter(Boolean),
      login: !!app.loginOnly,
      permission: app.permission ?? null,
      // 小遊戲、小工具的頁面就是下面一個一個的項目，不用重複列
      pages: ['games', 'tools'].includes(app.id)
        ? []
        : app.nav.flatMap((group) => group.items).map((item) => ({ label: item.label, url: item.to })),
    })),
    ...TOOLS.map((tool) => ({
      kind: 'tool',
      id: tool.id,
      name: tool.name,
      description: tool.blurb,
      url: `/tools/${tool.id}`,
      tags: tool.tags,
      category: tool.category,
    })),
    ...GAMES.map((game) => ({
      kind: 'game',
      id: game.id,
      name: game.name,
      description: game.blurb,
      url: `/games/${game.id}`,
      tags: game.tags,
      category: game.category,
      players: game.lobby?.players ?? null,
    })),
    ...EXTRA_PAGES.map((page) => ({ kind: 'page', tags: [], login: false, ...page })),
  ]

  await mkdir(dirname(out), { recursive: true })
  await writeFile(out, JSON.stringify({ generated_at: new Date().toISOString(), items }, null, 1))
  const count = (kind) => items.filter((item) => item.kind === kind).length
  console.log(
    `site-catalog.json：${count('app')} 個 APP、${count('tool')} 個小工具、${count('game')} 款遊戲、${count('page')} 個頁面`,
  )

  // 首頁「常用的」只放沒登入也看得到的 APP；小遊戲、小工具前面各有一段，不用再列（pages/home/AppPlates.tsx）
  const apps = registry
    .visibleApps({ user: null, can: () => false })
    .filter((app) => !['games', 'tools'].includes(app.id))
    .map((app) => ({ glyph: app.glyph, name: app.name, desc: app.blurb, tag: app.tag, to: registry.appPath(app) }))
  /** 照分類分組，空的分類不列 */
  const byCategory = (categories, entries, base) =>
    categories
      .map((category) => ({
        category,
        items: entries
          .filter((entry) => entry.category === category)
          .map((entry) => ({ name: entry.name, icon: entry.icon, to: `${base}/${entry.id}` })),
      }))
      .filter((group) => group.items.length > 0)
  const content = {
    apps,
    games: byCategory(GAME_CATEGORIES, GAMES, '/games'),
    tools: byCategory(TOOL_CATEGORIES, TOOLS, '/tools'),
  }

  // 結構化資料：網站和作者，首頁、關於頁再加上這一頁本身（dateModified 是打包那天）
  const site = `${home.SITE_URL}/`
  const aboutUrl = `${home.SITE_URL}/about`
  const ids = { website: `${site}#website`, person: `${site}#person` }
  const website = {
    '@type': 'WebSite',
    '@id': ids.website,
    name: home.SITE_NAME,
    url: site,
    description: home.DESCRIPTION,
    inLanguage: 'zh-Hant',
    author: { '@id': ids.person },
    publisher: { '@id': ids.person },
  }
  const person = {
    '@type': 'Person',
    '@id': ids.person,
    name: home.OWNER,
    url: aboutUrl,
    jobTitle: home.PERSON.jobTitle,
    alumniOf: { '@type': 'EducationalOrganization', name: home.PERSON.alumniOf },
    knowsAbout: home.PERSON.knowsAbout,
    sameAs: [home.GITHUB],
  }
  const thisPage = (type, url, name, subject) => ({
    '@type': type,
    '@id': `${url}#webpage`,
    url,
    name,
    inLanguage: 'zh-Hant',
    isPartOf: { '@id': ids.website },
    ...subject,
    dateModified: home.UPDATED,
  })

  const shell = await readFile(indexHtml, 'utf8')
  const homeHead = headTags(home, {
    title: home.HOME_TITLE,
    description: home.DESCRIPTION,
    url: site,
    ogTitle: home.SITE_NAME,
    graph: [website, person, thisPage('WebPage', site, home.HOME_TITLE, { about: { '@id': ids.person } })],
    extra: [`<link rel="alternate" type="text/markdown" href="${home.SITE_URL}/index.md" title="首頁的 Markdown 版" />`],
  })
  const aboutHead = headTags(home, {
    title: about.ABOUT_PAGE_TITLE,
    description: about.ABOUT_DESCRIPTION,
    url: aboutUrl,
    ogTitle: about.ABOUT_TITLE,
    graph: [website, person, thisPage('AboutPage', aboutUrl, about.ABOUT_PAGE_TITLE, { mainEntity: { '@id': ids.person } })],
  })
  // 其他網址：標題、說明跟以前一樣是站名和網站說明，canonical 和 og:url 由後端補
  const spaHead = headTags(home, {
    title: home.SITE_NAME,
    description: home.DESCRIPTION,
    ogTitle: home.SITE_NAME,
    graph: [website, person],
  })

  await mkdir(prerender, { recursive: true })
  await writeFile(indexHtml, page(shell, homeHead, staticHome(home, content)))
  await writeFile(resolve(prerender, 'spa.html'), page(shell, spaHead, staticHome(home, content)))
  await writeFile(resolve(prerender, 'about.html'), page(shell, aboutHead, staticAbout(home, about)))
  await writeFile(resolve(prerender, 'llms.txt'), llmsTxt(home, about, items))
  await writeFile(resolve(prerender, 'index.md'), indexMd(home, content))
  console.log(`index.html、.prerender/：首頁、關於頁、其他頁面的 HTML（${apps.length} 個 APP），llms.txt、index.md`)
} finally {
  await server.close()
}
