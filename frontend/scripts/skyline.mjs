// 產生首頁風景的地形資料：從七星山主峰（陽明山國家公園最高的地方）往南看台北盆地，一路看到雪山山脈。
// 輸出兩個檔案，由 src/scene/ 使用：
// - src/scene/skyline.json：由近到遠幾層山的稜線，和夜裡城市燈光的位置
// - src/scene/relief.webp：地形的起伏（灰階，三張上下疊），太陽在哪一邊就從那一邊打光
//
// 只在要更新地形時手動跑：node scripts/skyline.mjs（原始資料存在 node_modules/.cache/skyline/，沒有才下載）
// 高程：AWS 上的 Terrain Tiles（Mapzen，來源是 SRTM 等公開資料）。
// 燈光的疏密：NASA Black Marble 夜間衛星影像（GIBS，公有領域）；每一盞的位置是照亮度撒的，不是真的路燈。
// 圖片用 sharp 讀寫：它是 @huggingface/transformers 帶進來的，npm ci 之後就有；網站打包不會跑這支程式，所以沒有另外列進 package.json。
import { existsSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const cache = resolve(root, 'node_modules/.cache/skyline')

/** 眼睛的位置：七星山主峰，離地 25 公尺（越過山頂的草） */
const EYE = { lat: 25.1706, lon: 121.5536, up: 25 }
/** 看的範圍：方位角（正南是 180），左邊是東、右邊是西 */
const AZ = [100, 260]
/** 稜線一條取幾個點 */
const SAMPLES = 1024
/**
 * 由近到遠的分層（公里）：陽明山的山腳、台北盆地和邊上的丘陵、台北南邊的山、烏來、插天山、雪山山脈。
 * 盆地整個放在同一層：分層的交界落在平地上會變成一條橫線
 */
const BANDS = [
  [2.2, 6.4],
  [6.4, 19.5],
  [19.5, 28],
  [28, 40],
  [40, 58],
  [58, 110],
]
/**
 * 山的仰角都很小（雪山也才高過水平線 1.3 度），畫面上會放大；低於 BEND 度的是盆地和山腳，壓扁一點，
 * 不然城市會佔掉半個畫面。之後說的「高度」都是壓過的 rise()，前端乘上每單位幾 px 就是畫面上的位置
 */
const BEND = -2.2
const SQUASH = 0.42
const rise = (angle) => (angle >= BEND ? angle : BEND + (angle - BEND) * SQUASH)
/** 起伏圖的範圍（rise 的最高、最低）和大小 */
const RELIEF = { top: 1.6, bottom: -5.2, width: 1600, height: 272 }

const RAD = Math.PI / 180
const KM_LAT = 110.8
const KM_LON = 111.32 * Math.cos(25.05 * RAD)
/** 地球曲率加上大氣折射：看出去 d 公里遠的地方會低多少公尺 */
const drop = (km) => (km * km * 1000) / (2 * 7433)

const point = (az, km) => ({
  lat: EYE.lat + (Math.cos(az * RAD) * km) / KM_LAT,
  lon: EYE.lon + (Math.sin(az * RAD) * km) / KM_LON,
})

// ---- 高程 ----

const tileX = (lon, z) => ((lon + 180) / 360) * 2 ** z
const tileY = (lat, z) => ((1 - Math.asinh(Math.tan(lat * RAD)) / Math.PI) / 2) * 2 ** z

/** 一點周圍 r 格的八個方向，由低到高 */
const ring = (pixel, x, y, r) => {
  const d = Math.round(r * 0.7)
  const around = [
    pixel(x + r, y),
    pixel(x - r, y),
    pixel(x, y + r),
    pixel(x, y - r),
    pixel(x + d, y + d),
    pixel(x - d, y + d),
    pixel(x + d, y - d),
    pixel(x - d, y - d),
  ]
  return around.sort((a, b) => a - b)
}

/** 高程資料有幾個壞點：平地上突然一根幾百公尺的針，旁邊圍著一圈深坑。連同周圍一起換成四周的中位數 */
function removeSpikes(tiles, pixel) {
  const spikes = []
  for (const [key, heights] of tiles) {
    const [tx, ty] = key.split(',').map(Number)
    for (let i = 0; i < heights.length; i++) {
      if (heights[i] < 400) continue
      const x = tx * 256 + (i & 255)
      const y = ty * 256 + (i >> 8)
      if (heights[i] - ring(pixel, x, y, 5)[6] > 420) spikes.push([x, y, ring(pixel, x, y, 9)[4]])
    }
  }
  for (const [cx, cy, level] of spikes)
    for (let y = cy - 5; y <= cy + 5; y++)
      for (let x = cx - 5; x <= cx + 5; x++) {
        const tile = tiles.get(`${x >> 8},${y >> 8}`)
        if (tile && Math.hypot(x - cx, y - cy) <= 5.5) tile[(y & 255) * 256 + (x & 255)] = level
      }
}

/** 載入一個範圍（西、南、東、北）的高程，回傳 (lat, lon) → 公尺 */
async function loadElevation(z, [west, south, east, north]) {
  const tiles = new Map()
  const jobs = []
  for (let x = Math.floor(tileX(west, z)); x <= Math.floor(tileX(east, z)); x++)
    for (let y = Math.floor(tileY(north, z)); y <= Math.floor(tileY(south, z)); y++) jobs.push([x, y])
  const work = async () => {
    while (jobs.length) {
      const [x, y] = jobs.pop()
      const file = resolve(cache, `dem-${z}-${x}-${y}.png`)
      if (!existsSync(file)) {
        const res = await fetch(`https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`)
        if (!res.ok) throw new Error(`地形圖磚 ${z}/${x}/${y}：${res.status}`)
        await writeFile(file, Buffer.from(await res.arrayBuffer()))
      }
      const rgb = await sharp(file).removeAlpha().raw().toBuffer()
      const heights = new Float32Array(256 * 256)
      for (let i = 0; i < heights.length; i++)
        heights[i] = rgb[i * 3] * 256 + rgb[i * 3 + 1] + rgb[i * 3 + 2] / 256 - 32768
      tiles.set(`${x},${y}`, heights)
    }
  }
  await Promise.all(Array.from({ length: 12 }, work))
  const pixel = (x, y) => tiles.get(`${x >> 8},${y >> 8}`)?.[(y & 255) * 256 + (x & 255)] ?? 0
  removeSpikes(tiles, pixel)
  return (lat, lon) => {
    const fx = tileX(lon, z) * 256 - 0.5
    const fy = tileY(lat, z) * 256 - 0.5
    const x = Math.floor(fx)
    const y = Math.floor(fy)
    const u = fx - x
    const v = fy - y
    return (
      (pixel(x, y) * (1 - u) + pixel(x + 1, y) * u) * (1 - v) +
      (pixel(x, y + 1) * (1 - u) + pixel(x + 1, y + 1) * u) * v
    )
  }
}

// ---- 夜裡的燈 ----

/** NASA 夜間影像的範圍（南、西、北、東）：台北盆地、基隆河谷和桃園 */
const NIGHT = [24.75, 121.2, 25.25, 121.8]
const NIGHT_SIZE = [480, 400]

/** 回傳 (lat, lon) → 那裡晚上多亮，0～1 */
async function loadNight() {
  const file = resolve(cache, 'night.png')
  const [w, h] = NIGHT_SIZE
  if (!existsSync(file)) {
    const query = new URLSearchParams({
      SERVICE: 'WMS',
      REQUEST: 'GetMap',
      VERSION: '1.3.0',
      LAYERS: 'VIIRS_Black_Marble',
      STYLES: '',
      CRS: 'EPSG:4326',
      BBOX: NIGHT.join(','),
      WIDTH: String(w),
      HEIGHT: String(h),
      FORMAT: 'image/png',
    })
    const res = await fetch(`https://gibs.earthdata.nasa.gov/wms/epsg4326/best/wms.cgi?${query}`)
    if (!res.ok) throw new Error(`NASA 夜間影像：${res.status}`)
    await writeFile(file, Buffer.from(await res.arrayBuffer()))
  }
  const grey = await sharp(file).removeAlpha().greyscale().raw().toBuffer()
  const [south, west, north, east] = NIGHT
  return (lat, lon) => {
    const x = Math.floor(((lon - west) / (east - west)) * w)
    const y = Math.floor(((north - lat) / (north - south)) * h)
    return x < 0 || y < 0 || x >= w || y >= h ? 0 : grey[y * w + x] / 255
  }
}

// ---- 計算 ----

await mkdir(cache, { recursive: true })
const [near, far, night] = await Promise.all([
  loadElevation(12, [121.25, 24.9, 121.9, 25.22]),
  loadElevation(10, [120.4, 24.1, 122.5, 25.3]),
  loadNight(),
])
const height = (lat, lon, km) => (km < 24 ? near(lat, lon) : far(lat, lon))
const eye = near(EYE.lat, EYE.lon) + EYE.up
/** 水面：海，和盆地裡夠寬的河。高程是 0 還不夠，四周也要是平的，零星的窪地才不會變成一點一點的水 */
const isWater = (lat, lon, km) =>
  height(lat, lon, km) <= 0.5 &&
  [-1, 1].every((s) => height(lat + s * 0.0006, lon, km) <= 1.5 && height(lat, lon + s * 0.0006, km) <= 1.5)
const angleTo = (h, km) => Math.atan2(h - eye - drop(km), km * 1000) / RAD

/** 高程資料偶爾有一兩點突然飆高的壞點：比左右各看一小段的中位數高太多的就換掉 */
function despike(profile, reach, limit) {
  return profile.map((value, i) => {
    const around = profile.slice(Math.max(0, i - reach), i + reach + 1).sort((a, b) => a - b)
    const median = around[around.length >> 1]
    return value - median > limit ? median : value
  })
}

/** 各層的稜線：每個方位角上，那段距離裡看起來最高的地方 */
const bands = BANDS.map(([from, to]) => {
  const profile = Array.from({ length: SAMPLES }, (_, i) => {
    const az = AZ[0] + ((AZ[1] - AZ[0]) * i) / (SAMPLES - 1)
    let top = -90
    for (let km = from; km < to; km *= 1.0025) {
      const p = point(az, km)
      top = Math.max(top, angleTo(Math.max(0, height(p.lat, p.lon, km)), km))
    }
    return rise(top)
  })
  return despike(profile, 14, 0.22)
})

// 起伏圖：每一欄往外走，每看到一段還沒被擋住的地面，就把它的坡度寫進那幾列
const { width, height: rows, top, bottom } = RELIEF
const slopeMap = new Float32Array(width * rows)
const upMap = new Float32Array(width * rows)
const waterMap = new Float32Array(width * rows)
const rowOf = (r) => ((top - r) / (top - bottom)) * rows
/** 每一欄看到多遠的時候已經擋到多高，判斷燈光看不看得到 */
const horizon = Array.from({ length: width }, () => [])
for (let x = 0; x < width; x++) {
  const az = AZ[0] + ((AZ[1] - AZ[0]) * (x + 0.5)) / width
  let filled = rows
  let highest = -90
  for (let km = 1.2; km < 110; km *= 1.0022) {
    const p = point(az, km)
    const h = height(p.lat, p.lon, km)
    const angle = angleTo(Math.max(0, h), km)
    if (angle <= highest) continue
    highest = angle
    horizon[x].push([km, angle])
    // 坡度：左右（東西向，面對觀眾時的左右）和前後，用離得越遠越大的間距，遠山才不會全是雜訊
    const span = 0.05 + km * 0.006
    const side = point(az + 90, span)
    const [dLat, dLon] = [side.lat - EYE.lat, side.lon - EYE.lon]
    const across =
      (height(p.lat + dLat, p.lon + dLon, km) - height(p.lat - dLat, p.lon - dLon, km)) / (2 * span * 1000)
    const beyond = point(az, km + span)
    const before = point(az, km - span)
    const along = (height(beyond.lat, beyond.lon, km) - height(before.lat, before.lon, km)) / (2 * span * 1000)
    const water = km > 6 && isWater(p.lat, p.lon, km) ? 1 : 0
    const row = Math.max(0, Math.floor(rowOf(rise(angle))))
    for (let y = row; y < filled; y++) {
      slopeMap[y * width + x] = across
      upMap[y * width + x] = along
      waterMap[y * width + x] = water
    }
    filled = Math.min(filled, row)
  }
}

/** 去掉零星的小塊，只留連在一起夠大片的水面 */
function keepLargeAreas(map, least) {
  const seen = new Uint8Array(map.length)
  for (let start = 0; start < map.length; start++) {
    if (seen[start] || map[start] === 0) continue
    const area = [start]
    seen[start] = 1
    for (let k = 0; k < area.length; k++) {
      const x = area[k] % width
      for (const [next, inside] of [
        [area[k] - 1, x > 0],
        [area[k] + 1, x < width - 1],
        [area[k] - width, area[k] >= width],
        [area[k] + width, area[k] < map.length - width],
      ])
        if (inside && !seen[next] && map[next] !== 0) {
          seen[next] = 1
          area.push(next)
        }
    }
    if (area.length < least) for (const i of area) map[i] = 0
  }
}
keepLargeAreas(waterMap, 260)

// 三張灰階上下疊成一張：左右坡度、前後坡度（128 是平的）、水面
const relief = new Uint8Array(width * rows * 3)
const squash = (v) => Math.round(127.5 + 127.5 * Math.tanh(v * 1.9))
for (let i = 0; i < width * rows; i++) {
  relief[i] = squash(slopeMap[i])
  relief[width * rows + i] = squash(upMap[i])
  relief[width * rows * 2 + i] = waterMap[i] * 255
}
await sharp(relief, { raw: { width, height: rows * 3, channels: 1 } })
  .webp({ quality: 72, effort: 6, smartSubsample: true })
  .toFile(resolve(root, 'src/scene/relief.webp'))

// ---- 燈光 ----

/** 固定種子的亂數，重跑結果一樣 */
let seed = 20261222
const random = () => {
  seed = (seed * 1664525 + 1013904223) >>> 0
  return seed / 2 ** 32
}
const LIGHTS = 4200
const lights = []
// 遠的地方燈擠在一起，畫面上一個 px 會有好幾盞：同一小格最多留兩盞
const crowd = new Map()
for (let tries = 0; lights.length < LIGHTS && tries < 2e6; tries++) {
  const lat = NIGHT[0] + (NIGHT[2] - NIGHT[0]) * random()
  const lon = NIGHT[1] + (NIGHT[3] - NIGHT[1]) * random()
  const glow = night(lat, lon)
  if (random() > glow ** 2.2) continue
  const north = (lat - EYE.lat) * KM_LAT
  const east = (lon - EYE.lon) * KM_LON
  const km = Math.hypot(north, east)
  const az = (Math.atan2(east, north) / RAD + 360) % 360
  if (az <= AZ[0] || az >= AZ[1] || km < 4 || isWater(lat, lon, km)) continue
  const angle = angleTo(Math.max(0, height(lat, lon, km)) + 8 + random() ** 3 * 60, km)
  // 被前面的山擋住就看不到
  let hidden = -90
  for (const [d, a] of horizon[Math.floor(((az - AZ[0]) / (AZ[1] - AZ[0])) * width)]) {
    if (d > km - 0.4) break
    hidden = a
  }
  if (angle < hidden) continue
  const x = (az - AZ[0]) / (AZ[1] - AZ[0])
  const y = rise(angle)
  const cell = `${Math.floor(x * 800)},${Math.floor(y * 24)}`
  const here = crowd.get(cell) ?? 0
  if (here > 1) continue
  crowd.set(cell, here + 1)
  // 顏色：0 鈉燈的橘黃、1 暖白、2 冷白、3 紅（航空警示燈、招牌）
  const pick = random()
  lights.push([x, y, pick < 0.42 ? 0 : pick < 0.82 ? 1 : pick < 0.965 ? 2 : 3])
}
// 一盞 4 bytes：x 12 bit、高度 12 bit、顏色 2 bit、留 6 bit 給亮度和閃爍的相位
const packed = Buffer.alloc(lights.length * 4)
lights.forEach(([x, y, tint], i) => {
  const px = Math.min(4095, Math.round(x * 4095))
  const py = Math.max(0, Math.min(4095, Math.round(((top - y) / (top - bottom)) * 4095)))
  packed.writeUInt32LE((px * 2 ** 20 + py * 2 ** 8 + tint * 2 ** 6 + Math.floor(random() * 64)) >>> 0, i * 4)
})

// ---- 台北 101 ----

const tower = (() => {
  const [lat, lon] = [25.0339, 121.5645]
  const north = (lat - EYE.lat) * KM_LAT
  const east = (lon - EYE.lon) * KM_LON
  const km = Math.hypot(north, east)
  const az = (Math.atan2(east, north) / RAD + 360) % 360
  return {
    x: +((az - AZ[0]) / (AZ[1] - AZ[0])).toFixed(4),
    base: +rise(angleTo(8, km)).toFixed(3),
    top: +rise(angleTo(516, km)).toFixed(3),
  }
})()

/** 一條稜線：最低、最高和 0～255 的 base64，前端還原成高度 */
const encodeBand = (profile) => {
  const min = Math.min(...profile)
  const max = Math.max(...profile)
  const data = Buffer.from(profile.map((v) => Math.round(((v - min) / (max - min || 1)) * 255)))
  return { min: +min.toFixed(3), max: +max.toFixed(3), data: data.toString('base64') }
}
const out = {
  note: '由 scripts/skyline.mjs 產生，不要手改。高程：Terrain Tiles（Mapzen）；燈光的疏密：NASA Black Marble',
  az: AZ,
  samples: SAMPLES,
  relief: { top, bottom },
  bands: bands.map(encodeBand),
  lights: packed.toString('base64'),
  tower,
}
await writeFile(resolve(root, 'src/scene/skyline.json'), `${JSON.stringify(out)}\n`)
console.log(`稜線 ${bands.length} 層、燈 ${lights.length} 盞、101 在 ${JSON.stringify(tower)}`)
