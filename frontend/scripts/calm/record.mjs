// 把「壁爐」「煎培根」錄成老電視的兩個節目，存在 src/tools/tv/clips/。
//
//   node scripts/calm/record.mjs fire|bacon [http://localhost:5173]
//
// 要有 ffmpeg、開著的 npm run dev，還有 playwright-core（不在 package.json 裡；
// PLAYWRIGHT 可以指到別的地方裝好的那一份）。
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const { chromium } = await import(process.env.PLAYWRIGHT ? pathToFileURL(path.join(process.env.PLAYWRIGHT, 'index.mjs')).href : 'playwright-core')
const [name = 'fire', site = 'http://localhost:5173'] = process.argv.slice(2)
const FPS = 24
const SHOWS = {
  // module、場景的函式、先跑幾秒、錄幾秒、開場要做的事、錄到第幾秒做什麼
  fire: { module: '/src/tools/fireplace/scene.ts', make: 'createFireplace', warm: 9, seconds: 10, start: (s) => s.set({ near: true, rate: 0.25 }), acts: [] },
  bacon: {
    module: '/src/tools/bacon/scene.ts',
    make: 'createBacon',
    warm: 16,
    seconds: 12,
    start: (s) => s.set({ near: true }),
    // 翻一片、再放一片
    acts: [
      [2.2, (s) => s.ask('flip', s.kitchen.strips[0])],
      [5.6, (s) => s.ask('flip', s.kitchen.strips[1])],
      [8.4, (s) => s.add()],
    ],
  },
}
const show = SHOWS[name]
const out = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../src/tools/tv/clips')
const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'clip-'))

const browser = await chromium.launch({ channel: 'chromium', headless: true, args: ['--use-angle=d3d11', '--ignore-gpu-blocklist', '--mute-audio'] })
const page = await browser.newPage()
page.on('pageerror', (e) => console.error(e.message))
await page.route('**/blank.html', (r) => r.fulfill({ contentType: 'text/html', body: '<!doctype html><meta charset=utf8><body>' }))
await page.goto(`${site}/blank.html`)
const save = (i, url) => fs.writeFileSync(path.join(folder, `${String(i).padStart(4, '0')}.jpg`), Buffer.from(url.split(',')[1], 'base64'))
await page.exposeFunction('save', save)
await page.evaluate(
  async ({ module, make, warm, seconds, start, acts, FPS }) => {
    const { Kit } = await import('/src/tools/kit/scene/gl.ts')
    const m = await import(module)
    const canvas = Object.assign(document.createElement('canvas'), { width: 768, height: 576 })
    const s = await m[make]({ kit: new Kit(canvas), level: { detail: 'high', budget: 230 }, signal: new AbortController().signal, progress() {} })
    s.resize(768, 576)
    new Function(`return ${start}`)()(s)
    const small = Object.assign(document.createElement('canvas'), { width: 384, height: 288 })
    const c = small.getContext('2d')
    c.imageSmoothingQuality = 'high'
    const step = () => {
      for (let k = 0; k < 2; k++) s.frame(0.5 / FPS)
    }
    for (let i = 0; i < warm * FPS; i++) step()
    const total = seconds * FPS
    const cross = FPS
    const first = []
    const todo = acts.map(([at, f]) => [at * FPS, new Function(`return ${f}`)()])
    for (let i = 0; i < total + cross; i++) {
      for (const [at, f] of todo) if (Math.round(at) === i) f(s)
      step()
      c.globalAlpha = 1
      c.drawImage(canvas, 0, 0, 384, 288)
      if (i < cross) {
        // 開頭先留著，等最後和結尾疊在一起，重播時才接得起來
        first.push(await createImageBitmap(small))
        continue
      }
      if (i >= total) {
        c.globalAlpha = (i - total + 1) / (cross + 1)
        c.drawImage(first[i - total], 0, 0)
      }
      await window.save(i % total, small.toDataURL('image/jpeg', 0.95))
    }
  },
  { ...show, start: String(show.start), acts: show.acts.map(([at, f]) => [at, String(f)]), FPS },
)
await browser.close()
const src = ['-v', 'error', '-y', '-framerate', String(FPS), '-i', path.join(folder, '%04d.jpg')]
execFileSync('ffmpeg', [...src, '-c:v', 'libvpx-vp9', '-crf', '44', '-b:v', '0', '-row-mt', '1', '-cpu-used', '2', '-pix_fmt', 'yuv420p', '-an', path.join(out, `${name}.webm`)])
execFileSync('ffmpeg', [...src, '-c:v', 'libx264', '-crf', '28', '-preset', 'veryslow', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-an', path.join(out, `${name}.mp4`)])
for (const ext of ['webm', 'mp4']) console.log(`${name}.${ext}`, Math.round(fs.statSync(path.join(out, `${name}.${ext}`)).size / 1024), 'KB')
fs.rmSync(folder, { recursive: true })
