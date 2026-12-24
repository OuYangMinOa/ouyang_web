// 把祭壇、天空和草從跑著的遊戲裡拿出來給 Blender 用：六面的浮點天空、烘好的地板、其他東西的網格。
//
//   npm install --no-save playwright-core            在 frontend/，沒裝過才要
//   npx vite --port 5197                             另一個終端機
//   node scripts/raid-twins/grab.mjs [sky|geo|floor]
//
// 存在 node_modules/.cache/raid-twins/（或 RAID_TWINS_STAGE）。接著跑 grab.py，把天空展開、地板拼起來。
import { mkdirSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'

const OUT = (process.env.RAID_TWINS_STAGE ?? fileURLToPath(new URL('../../node_modules/.cache/raid-twins', import.meta.url))).replace(/[\\/]*$/, '/')
const what = process.argv[2] ?? 'all'
const BASE = process.env.BASE ?? 'http://localhost:5197'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
mkdirSync(OUT, { recursive: true })

const browser = await chromium.launch({ channel: 'chromium', headless: true, args: ['--use-angle=d3d11', '--ignore-gpu-blocklist', '--mute-audio'] })
const cap = setTimeout(() => (console.log('太久沒好，停掉'), process.exit(2)), 170000)
const page = await (await browser.newContext({ viewport: { width: 1280, height: 720 }, locale: 'zh-TW', colorScheme: 'dark' })).newPage()
await page.addInitScript(() => {
  // 不要真的鎖住滑鼠；大廳背景裡的遊戲放到 window.__game
  Element.prototype.requestPointerLock = function () {}
  localStorage.setItem('games:raid:quality', JSON.stringify('high'))
  localStorage.setItem('games:raid:sound', 'false')
  import('/src/games/raid/game.ts').then((m) => {
    const preview = m.RaidGame.prototype.preview
    m.RaidGame.prototype.preview = function () {
      window.__game = this
      return preview.call(this)
    }
  })
  window.__b64 = (buf) => {
    const u = new Uint8Array(buf)
    let s = ''
    for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode.apply(null, u.subarray(i, i + 32768))
    return btoa(s)
  }
})
await page.goto(BASE + '/games/raid', { waitUntil: 'domcontentloaded' })
await page.waitForFunction(() => window.__game?.renderer && window.__game.world, null, { timeout: 40000 })
await sleep(1500)
// 相機、場景、畫布的類別直接跟遊戲借：另外載一份 three 會對不起來
await page.evaluate(() => { window.__C = { Camera: window.__game.camera.constructor, Scene: window.__game.scene.constructor } })
const RT = `(() => { const g = window.__game; const find = (o, d) => { if (!o || d > 3) return null; for (const k of Object.keys(o)) { const v = o[k]; if (v && v.isWebGLRenderTarget) return v.constructor; } for (const k of Object.keys(o)) { const v = o[k]; if (v && typeof v === 'object' && !v.isObject3D && !Array.isArray(v) && !(v instanceof HTMLElement)) { const r = find(v, d + 1); if (r) return r } } return null }; return find(g, 0) })()`
await page.evaluate(`!!(window.__RT = ${RT})`)

if (what === 'all' || what === 'sky') {
  for (const phase of [1, 2, 3]) {
    await page.evaluate((p) => window.__game.world.setPhase(p, true), phase)
    await sleep(500)
    // 不要月亮和日蝕，那個位置要放兩顆星
    await page.evaluate(() => { const w = window.__game.world; if (!w.__blend) { w.__blend = w.blend.bind(w); w.blend = (k) => { w.__blend(k); w.cur.moonDir.set(0.02, -1, 0.02).normalize(); w.cur.eclipse = 0 } } })
    await sleep(400)
    for (let f = 0; f < 6; f++) {
      const data = await page.evaluate((f) => {
        const g = window.__game, w = g.world, r = g.renderer
        const N = 1536
        const rt = new window.__RT(N, N, { type: 1016, depthBuffer: true })
        const cam = new window.__C.Camera(100, 1, 0.1, 6000)
        const dirs = [[1, 0, 0, 0, 1, 0], [-1, 0, 0, 0, 1, 0], [0, 1, 0, 0, 0, 1], [0, -1, 0, 0, 0, -1], [0, 0, 1, 0, 1, 0], [0, 0, -1, 0, 1, 0]][f]
        cam.position.set(0, 9, 0)
        cam.up.set(dirs[3], dirs[4], dirs[5])
        cam.lookAt(dirs[0], 9 + dirs[1], dirs[2])
        cam.updateMatrixWorld()
        const seen = new Map()
        const isle = w.group.children.filter((o) => o.isMesh && o.geometry.getAttribute('color'))
        g.scene.children.forEach((o) => { seen.set(o, o.visible); if (o !== w.group) o.visible = false })
        w.group.children.forEach((o) => { seen.set(o, o.visible); o.visible = o.isLight || o === w.sky || o === w.sea.mesh || isle.includes(o) })
        cam.layers.enableAll()
        const pos = w.sky.position.clone(); w.sky.position.copy(cam.position)
        const old = r.getRenderTarget()
        r.setRenderTarget(rt); r.clear(); r.render(g.scene, cam)
        const out = new Uint16Array(N * N * 4)
        r.readRenderTargetPixels(rt, 0, 0, N, N, out)
        r.setRenderTarget(old); rt.dispose()
        w.sky.position.copy(pos); seen.forEach((v, o) => { o.visible = v })
        return window.__b64(out.buffer)
      }, f)
      writeFileSync(`${OUT}sky${phase}-${f}.f16`, Buffer.from(data, 'base64'))
    }
    const lights = await page.evaluate(() => { const w = window.__game.world, c = w.cur; const o = {}; for (const k of Object.keys(c)) o[k] = c[k].isColor ? [c[k].r, c[k].g, c[k].b] : c[k].isVector3 ? [c[k].x, c[k].y, c[k].z] : c[k]; return o })
    writeFileSync(`${OUT}mood${phase}.json`, JSON.stringify(lights, null, 1))
    console.log('sky', phase)
  }
}

if (what === 'all' || what === 'geo') {
  const data = await page.evaluate(() => {
    const w = window.__game.world
    const parts = []
    w.group.updateMatrixWorld(true)
    w.group.traverse((o) => {
      if (!o.isMesh || o === w.sky || o === w.sea.mesh || o === w.floor.mesh || o === w.grass) return
      const g = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone()
      g.applyMatrix4(o.matrixWorld)
      const p = g.getAttribute('position'), c = g.getAttribute('color'), uv = g.getAttribute('uv')
      parts.push({ color: o.material.color ? [o.material.color.r, o.material.color.g, o.material.color.b] : [1, 1, 1], basic: !!o.material.isMeshBasicMaterial, glyph: o.material === w.slabMaterial, p: window.__b64(new Float32Array(p.array).buffer), c: c ? window.__b64(new Float32Array(c.array).buffer) : null, uv: uv ? window.__b64(new Float32Array(uv.array).buffer) : null })
    })
    const gr = w.grass.geometry
    const im = w.slabMaterial.map.image
    return { parts, grass: { n: gr.instanceCount, offset: window.__b64(gr.getAttribute('aOffset').array.buffer), param: window.__b64(gr.getAttribute('aParam').array.buffer) }, glyph: im.toDataURL('image/png').split(',')[1] }
  })
  writeFileSync(`${OUT}geo.json`, JSON.stringify(data))
  writeFileSync(`${OUT}glyph.png`, Buffer.from(data.glyph, 'base64'))
  console.log('geo', data.parts.length, 'grass', data.grass.n)
}

if (what === 'all' || what === 'floor') {
  const kinds = { albedo: 'vec4( pow( clamp( diffuseColor.rgb * 2.0, 0.0, 1.0 ), vec3( 0.45454545 ) ), 1.0 )', surf: 'vec4( gNormal.x * 0.5 + 0.5, gNormal.z * 0.5 + 0.5, gRough, 1.0 )', mask: 'vec4( gCore, gHalo, max( gMetal, 0.0 ), 1.0 )' }
  for (const [kind, out] of Object.entries(kinds)) {
    for (let t = 0; t < 4; t++) {
      const data = await page.evaluate(async ([kind, out, t]) => {
        const g = window.__game, w = g.world, r = g.renderer, N = 4096
        const src = w.floor.material
        const m = new src.constructor({ color: 0xffffff })
        m.onBeforeCompile = (s) => { src.onBeforeCompile(s); s.fragmentShader = s.fragmentShader.replace('vec4 tele = texture2D( uTele, vec2( P.x, -P.y ) / uTeleSpan + 0.5 );', 'vec4 tele = vec4( 0.0 );').replace(/}\s*$/, `gl_FragColor = ${out};\n}`) }
        m.customProgramCacheKey = () => 'bake' + kind
        const hold = w.heroUniform.map((h) => h.z); w.heroUniform.forEach((h) => (h.z = 0))
        const cam = g.world.sun.shadow.camera.clone()
        const S = 56, x = t % 2, y = t >> 1
        cam.left = -S + x * S; cam.right = cam.left + S; cam.top = S - y * S; cam.bottom = cam.top - S; cam.near = 1; cam.far = 200
        cam.position.set(0, 100, 0); cam.up.set(0, 0, -1); cam.lookAt(0, 0, 0); cam.updateProjectionMatrix(); cam.updateMatrixWorld()
        cam.layers.enableAll()
        const scene = new window.__C.Scene()
        const mesh = w.floor.mesh, home = mesh.parent, old = mesh.material
        mesh.material = m
        scene.add(mesh)
        const rt = new window.__RT(N, N, { type: 1009 })
        const back = r.getRenderTarget(); r.setRenderTarget(rt); r.clear(); r.render(scene, cam)
        const buf = new Uint8Array(N * N * 4); r.readRenderTargetPixels(rt, 0, 0, N, N, buf)
        r.setRenderTarget(back); rt.dispose(); mesh.material = old; home.add(mesh); m.dispose()
        w.heroUniform.forEach((h, i) => (h.z = hold[i]))
        const c = new OffscreenCanvas(N, N), k = c.getContext('2d'), img = k.createImageData(N, N)
        for (let j = 0; j < N; j++) img.data.set(buf.subarray((N - 1 - j) * N * 4, (N - j) * N * 4), j * N * 4)
        for (let i = 3; i < img.data.length; i += 4) img.data[i] = 255
        k.putImageData(img, 0, 0)
        return window.__b64(await (await c.convertToBlob({ type: 'image/png' })).arrayBuffer())
      }, [kind, out, t])
      writeFileSync(`${OUT}floor-${kind}-${t}.png`, Buffer.from(data, 'base64'))
    }
    console.log('floor', kind)
  }
}
clearTimeout(cap)
await browser.close()
