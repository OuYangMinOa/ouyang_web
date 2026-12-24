// 跟顯示卡打交道的兩件事：自動畫質一開始用哪一檔（`guessQuality`）、先把著色器準備好（`compiled`、`prime`）。
//
// 畫質看顯示卡，不看處理器有幾核。
// 很多筆電的處理器有十幾核、畫面卻是內顯在畫（內顯跑「高」一格要三、四十毫秒），反過來 iPhone 只報得出 4 核、顯示晶片卻很快。
// 猜錯也沒關係：玩的時候太慢會自己一步一步降（`game.ts` 的 `measure`）。

import type { Camera, InstancedBufferGeometry, InstancedMesh, Light, Mesh, Object3D, Scene, WebGLRenderer, WebGLRenderTarget } from 'three'
import type { Quality } from './spec'

/** 名字裡的型號（`pattern` 的第一組數字）；沒有是 0 */
const model = (name: string, pattern: RegExp) => Number(pattern.exec(name)?.[1] ?? 0)

/** 照瀏覽器報出來的顯示卡名字挑畫質；看不出來是哪一張的話回傳 null */
export function qualityByName(gpu: string, coarse: boolean): Quality | null {
  const name = gpu.toLowerCase().replace(/\((?:r|tm)\)/g, '')
  // 沒有顯示卡，用處理器硬算
  if (/swiftshader|llvmpipe|softpipe|basic render|software/.test(name)) return 'low'

  if (/nvidia|geforce|quadro/.test(name)) {
    if (/\brtx\b|\btitan\b/.test(name)) return 'high'
    const gtx = model(name, /\bgtx (\d{3,4})/)
    if (gtx >= 1060 || (gtx >= 970 && gtx < 1000)) return 'high'
    return model(name, /\bgt (\d{3,4})/) ? 'low' : 'medium'
  }

  if (/radeon|\bamd\b/.test(name)) {
    const rx = model(name, /\brx (\d{3,4})/)
    // RX 570 以上、Vega 56／64、Radeon VII 和 Pro；「Radeon Graphics」「780M」「RX Vega 10」是內顯
    if (rx >= 5500 || (rx >= 570 && rx < 1000) || /\bvega (?:56|64)\b|radeon vii|radeon pro|\b80[56]0s\b/.test(name)) return 'high'
    return 'medium'
  }

  if (/intel/.test(name)) {
    if (/\barc [ab][57]\d\d\b/.test(name)) return 'high'
    // 第 11 代以後的內顯（Xe）跑得動「中」，更早的 HD、UHD 6xx 不行
    return /\barc\b|\biris\b|\buhd graphics 7\d\d\b|\bxe\b/.test(name) ? 'medium' : 'low'
  }

  // Mac：M1、M2 是「中」，Pro／Max／Ultra 和 M3 以後是「高」
  const m = model(name, /\bapple m(\d+)/)
  if (m > 0) return m >= 3 || /\bm\d+ (?:pro|max|ultra)\b/.test(name) ? 'high' : 'medium'
  // Safari 只說是 Apple 的顯示晶片：手機、平板都跑得動「中」，Mac 看不出來是哪一顆
  if (/\bapple gpu\b/.test(name)) return coarse ? 'medium' : null

  // 手機的顯示晶片
  if (/adreno/.test(name)) {
    const adreno = model(name, /adreno\s*(\d{3})/)
    return adreno === 0 || adreno >= 640 ? 'medium' : 'low'
  }
  if (/immortalis|xclipse/.test(name)) return 'medium'
  if (/mali/.test(name)) {
    const mali = model(name, /mali-g(\d+)/)
    return mali >= 710 || (mali >= 76 && mali < 100) ? 'medium' : 'low'
  }
  if (/powervr|maleoon|videocore|tegra/.test(name)) return 'low'
  return null
}

/** 自動畫質一開始用哪一檔 */
export function guessQuality(gl: WebGLRenderingContext | WebGL2RenderingContext): Quality {
  const coarse = typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches
  // Chrome 和 Safari 的 `RENDERER` 只寫「WebKit WebGL」，要另外問；Firefox 直接就是顯示卡的名字
  let name = String(gl.getParameter(gl.RENDERER) ?? '')
  if (/webkit webgl/i.test(name)) {
    const info = gl.getExtension('WEBGL_debug_renderer_info')
    if (info) name = String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL) ?? '')
  }
  const known = qualityByName(name, coarse)
  if (known) return known
  // 看不出來：照處理器有幾核猜
  const many = (navigator.hardwareConcurrency ?? 4) >= 8
  if (coarse) return many ? 'medium' : 'low'
  return many ? 'high' : 'medium'
}

/**
 * 等驅動把送出去的著色器編好（`renderer.compile` 之後）：它在背景編，畫面這時候照樣能動。
 * 不能在背景編的瀏覽器馬上就回來；`stop` 說不用等了、或等了 `limit` 毫秒也會回來
 */
export async function compiled(renderer: WebGLRenderer, stop: () => boolean, limit = 10_000) {
  type Program = { isReady?: () => boolean }
  const end = performance.now() + limit
  const busy = () => (renderer.info.programs as Program[] | null)?.some((p) => p.isReady?.() === false) ?? false
  while (!stop() && performance.now() < end && busy()) await new Promise((done) => setTimeout(done, 40))
}

/**
 * 把 `scene` 的著色器都準備好：先編譯，再把每一樣東西（藏著的也算）真的畫一次，只畫角落的一個像素。
 * 光編譯不夠：驅動要等到第一次真的拿它來畫，才編成顯示卡的機器碼，內顯一個就能停 0.1 秒，招式第一次出現會卡一下。
 * 要對著之後真的會畫進去的那張 `target`，編出來的版本才會一樣
 */
export function prime(renderer: WebGLRenderer, scene: Scene, camera: Camera, target: WebGLRenderTarget) {
  const undo: (() => void)[] = []
  const before = renderer.getRenderTarget()
  const scissor = target.scissor.clone()
  const { scissorTest } = target
  target.scissor.set(0, 0, 1, 1)
  target.scissorTest = true
  renderer.setRenderTarget(target)
  renderer.compile(scene, camera)

  // 燈的數目變了就是另一個版本的著色器：原本關著的燈不能跟著打開
  const lit = new Set<Object3D>()
  scene.traverseVisible((o) => {
    if ((o as Light).isLight) lit.add(o)
  })
  scene.traverse((o) => {
    const { visible, frustumCulled } = o
    undo.push(() => {
      o.visible = visible
      o.frustumCulled = frustumCulled
    })
    o.visible = !(o as Light).isLight || lit.has(o)
    o.frustumCulled = false
    // 現在一份都沒有的（效果池、實例）也要畫到一份
    const many = o as InstancedMesh
    if (many.isInstancedMesh && many.count === 0) {
      many.count = 1
      undo.push(() => (many.count = 0))
    }
    const geometry = (o as Mesh).geometry as InstancedBufferGeometry | undefined
    if (geometry?.isInstancedBufferGeometry && geometry.instanceCount === 0) {
      geometry.instanceCount = 1
      undo.push(() => (geometry.instanceCount = 0))
    }
    if (geometry?.drawRange.count === 0) {
      const { start } = geometry.drawRange
      geometry.setDrawRange(start, 3)
      undo.push(() => geometry.setDrawRange(start, 0))
    }
  })
  // 陰影圖也要跟著畫：還沒有陰影圖的時候，會用到它的材質會被顯示卡整筆擋掉
  renderer.render(scene, camera)

  for (const back of undo.reverse()) back()
  target.scissor.copy(scissor)
  target.scissorTest = scissorTest
  renderer.setRenderTarget(before)
}
