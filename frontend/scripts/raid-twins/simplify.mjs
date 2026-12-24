// 減面：用 three 內建的 meshoptimizer，在誤差以內能拿掉多少三角形就拿掉多少（頂點不動，只換索引）。
// node simplify.mjs <進> <出>：檔案是一行 JSON（每一塊的頂點數、三角形數、誤差）加上一塊一塊的陣列，`realtime.py` 會呼叫
import { readFileSync, writeFileSync } from 'node:fs'
import { MeshoptSimplifier as simplifier } from 'three/examples/jsm/libs/meshopt_simplifier.module.js'

await simplifier.ready
simplifier.useExperimentalFeatures = true
const [from, to] = process.argv.slice(2)
const file = readFileSync(from)
const line = file.indexOf(10)
const jobs = JSON.parse(file.subarray(0, line).toString())
let at = line + 1
const take = (Kind, count) => {
  const out = new Kind(count)
  Buffer.from(out.buffer).set(file.subarray(at, at + count * 4))
  at += count * 4
  return out
}
const out = []
const sizes = []
for (const { verts, tris, width, weights, errors } of jobs) {
  const position = take(Float32Array, verts * 3)
  const extra = take(Float32Array, verts * width)
  const index = take(Uint32Array, tris * 3)
  const lods = []
  let now = index
  for (const error of errors) {
    // 一級一級往下減：後面一級是前面一級的子集合，畫面才不會跳
    now = error > 0 ? simplifier.simplifyWithAttributes(now, position, 3, extra, width, weights, null, 0, error, ['ErrorAbsolute', 'Prune'])[0] : now
    lods.push(now.length / 3)
    out.push(Buffer.from(now.buffer, now.byteOffset, now.byteLength))
  }
  sizes.push(lods)
}
writeFileSync(to, Buffer.concat([Buffer.from(JSON.stringify(sizes) + '\n'), ...out]))
