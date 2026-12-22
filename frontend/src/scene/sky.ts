// 台北天空裡太陽和月亮的位置。用《Astronomical Almanac》的低精度公式：太陽差不到 0.01 度，月亮約 0.3 度，
// 畫風景、算日出日落（差一兩分鐘內）都夠用。時間一律是毫秒時間戳，跟使用者的時區無關。

const RAD = Math.PI / 180
const MINUTE = 60_000
const HOUR = 60 * MINUTE
export const DAY_MS = 24 * HOUR
/** 台灣時間比 UTC 早多少 */
const TAIPEI_OFFSET = 8 * HOUR
/** 台北市區；日出日落以這裡的平地為準，跟氣象署公布的一樣 */
const LAT = 25.04
const LON = 121.51
/** 日出日落：太陽中心在地平線下 0.833 度（大氣折射加上太陽的半徑） */
const RISE_ALTITUDE = -0.833

const sin = (deg: number) => Math.sin(deg * RAD)
const cos = (deg: number) => Math.cos(deg * RAD)
const wrap = (deg: number) => ((deg % 360) + 360) % 360

/** J2000 起算的天數（UT） */
const daysOf = (ms: number) => ms / DAY_MS - 10957.5

type Ecliptic = { lon: number; lat: number }

function sunEcliptic(ms: number): Ecliptic {
  const n = daysOf(ms)
  const g = 357.528 + 0.9856003 * n
  return { lon: wrap(280.46 + 0.9856474 * n + 1.915 * sin(g) + 0.02 * sin(2 * g)), lat: 0 }
}

function moonEcliptic(ms: number): Ecliptic {
  const t = daysOf(ms) / 36525
  const lon =
    218.32 +
    481267.881 * t +
    6.29 * sin(135.0 + 477198.87 * t) -
    1.27 * sin(259.3 - 413335.36 * t) +
    0.66 * sin(235.7 + 890534.22 * t) +
    0.21 * sin(269.9 + 954397.74 * t) -
    0.19 * sin(357.5 + 35999.05 * t) -
    0.11 * sin(186.5 + 966404.03 * t)
  const lat =
    5.13 * sin(93.3 + 483202.02 * t) +
    0.28 * sin(228.2 + 960400.89 * t) -
    0.28 * sin(318.3 + 6003.15 * t) -
    0.17 * sin(217.6 - 407332.21 * t)
  return { lon: wrap(lon), lat }
}

export type Body = {
  /** 離地平線幾度，負的在地平線下 */
  altitude: number
  /** 一天的弧線走到哪裡：-1 升起、0 在正南方（最高）、1 落下；超出這個範圍就在地平線下 */
  progress: number
}

function bodyAt(ms: number, { lon, lat }: Ecliptic): Body {
  const n = daysOf(ms)
  const tilt = 23.439 - 0.0000004 * n
  const dec = Math.asin(sin(lat) * cos(tilt) + cos(lat) * sin(tilt) * sin(lon)) / RAD
  const ra = Math.atan2(sin(lon) * cos(tilt) - Math.tan(lat * RAD) * sin(tilt), cos(lon)) / RAD
  const sidereal = 280.46061837 + 360.98564736629 * n + LON
  const hourAngle = wrap(sidereal - ra + 180) - 180
  const altitude = Math.asin(sin(LAT) * sin(dec) + cos(LAT) * cos(dec) * cos(hourAngle)) / RAD
  // 從最高點到落下要轉幾度：夏天的太陽長、冬天短
  const arc = Math.acos(-Math.tan(LAT * RAD) * Math.tan(dec * RAD)) / RAD
  return { altitude, progress: hourAngle / arc }
}

export const sunAt = (ms: number) => bodyAt(ms, sunEcliptic(ms))

export type Moon = Body & {
  /** 亮的部分佔幾成，0 是新月、1 是滿月 */
  lit: number
  /** 還在變圓（上半月） */
  waxing: boolean
}

export function moonAt(ms: number): Moon {
  const moon = moonEcliptic(ms)
  const ahead = wrap(moon.lon - sunEcliptic(ms).lon)
  return { ...bodyAt(ms, moon), lit: (1 - cos(ahead)) / 2, waxing: ahead < 180 }
}

/** 月相的名字 */
export function moonName({ lit, waxing }: Pick<Moon, 'lit' | 'waxing'>) {
  if (lit < 0.03) return '新月'
  if (lit > 0.97) return '滿月'
  if (lit > 0.44 && lit < 0.56) return waxing ? '上弦月' : '下弦月'
  if (lit < 0.5) return waxing ? '眉月' : '殘月'
  return waxing ? '快圓的月亮' : '缺了一角的月亮'
}

/** 這個時刻所屬那天（台灣時間）的午夜 */
export function taipeiMidnight(ms: number) {
  return Math.floor((ms + TAIPEI_OFFSET) / DAY_MS) * DAY_MS - TAIPEI_OFFSET
}

/** 那一天的日出和日落。台北每天都有，不會找不到 */
export function sunTimes(ms: number): { rise: number; set: number } {
  const noon = taipeiMidnight(ms) + 12 * HOUR
  // 日出一定在午夜到中午之間、日落在中午到午夜之間，各自對半找
  const solve = (below: number, above: number) => {
    while (Math.abs(above - below) > MINUTE / 4) {
      const middle = (below + above) / 2
      if (sunAt(middle).altitude < RISE_ALTITUDE) below = middle
      else above = middle
    }
    return (below + above) / 2
  }
  return { rise: solve(noon - 12 * HOUR, noon), set: solve(noon + 12 * HOUR, noon) }
}

/** 台灣時間的 HH:MM */
export function clockLabel(ms: number) {
  const minutes = Math.floor(((ms + TAIPEI_OFFSET) % DAY_MS) / MINUTE)
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`
}
