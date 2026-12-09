// 碩士論文的基本資料、摘要和目錄。論文首頁（ThesisHome）和閱讀器（ThesisReader）共用。
// PDF 跟 GitHub 上 OuYangMinOa/Thesis 的 109222014_ouyang_thesis.pdf 是同一個檔案（git blob 55011599…），
// 放在 public/papers/，網址固定，可以直接分享。換新版 PDF 時，下面的頁碼、空白頁和檔案大小要一起對過。

export const THESIS = {
  title: 'The analysis of the TASEH CD102 data',
  /** 一句話說這本論文在做什麼（首頁卡片、論文首頁的副標） */
  summary: '用台灣軸子偵測實驗（TASEH）2021 年秋天的 CD102 數據，尋找質量約 20 μeV 的軸子暗物質。',
  school: '國立中央大學',
  department: '物理學系',
  degree: '碩士論文',
  author: '歐陽明崴',
  authorEn: 'OuYang, Min-Wei',
  advisor: '余欣珊',
  date: '2022 年 8 月',
  /** 封面上印的日期 */
  coverDate: '中華民國一百一十一年八月',
  pdf: '/papers/ouyang-thesis-2022.pdf',
  /** 下載時的檔名 */
  downloadName: '歐陽明崴_碩士論文_The analysis of the TASEH CD102 data.pdf',
  bytes: 10_908_419,
  pages: 103,
  github: 'https://github.com/OuYangMinOa/Thesis',
}

/** 內文第 1 頁是 PDF 的第 27 頁（前面是封面、授權書、摘要、目錄，頁碼用羅馬數字） */
export const BODY_OFFSET = 26

/**
 * 雙面列印留的空白頁（PDF 頁碼）。閱讀器把它們縮成一條細線，頁碼還是照原本的算。
 * 用 PDF.js 把每頁畫出來，一個非白色的像素都沒有的就是這些。
 */
export const BLANK_PAGES = [2, 4, 6, 8, 10, 12, 14, 18, 24, 26, 34, 96]

export type TocEntry = {
  /** 章節編號，例如 1、4.3、4.6.10；附錄類的沒有 */
  num?: string
  /** `_{…}` 是下標（TocTitle 畫成 <sub>） */
  title: string
  /** PDF 頁碼（閱讀器跳到這一頁） */
  page: number
  children?: TocEntry[]
}

const body = (printed: number) => printed + BODY_OFFSET

/** 正文之前的頁面 */
export const FRONT_MATTER: TocEntry[] = [
  { title: '封面', page: 1 },
  { title: 'Abstract', page: 11 },
  { title: '摘要', page: 13 },
  { title: 'Contents', page: 15 },
  { title: 'List of Figures', page: 19 },
  { title: 'List of Tables', page: 25 },
]

/**
 * 跟論文第 vii～ix 頁的目錄一樣：標題照原文（只統一了大小寫），頁碼換成 PDF 的。
 * 結構要跟 PDF 的書籤（outline）一模一樣：閱讀器會一項一項對起來，點目錄時直接捲到那個標題，不只是那一頁的頂端。
 */
export const CONTENTS: TocEntry[] = [
  {
    num: '1',
    title: 'Introduction',
    page: body(1),
    children: [
      { num: '1.1', title: 'The Axion', page: body(1) },
      { num: '1.2', title: 'Other Axion Experiments', page: body(2) },
      {
        num: '1.3',
        title: 'Taiwan Axion Search Experiment with Haloscope',
        page: body(4),
        children: [
          { num: '1.3.1', title: 'Overview', page: body(4) },
          { num: '1.3.2', title: 'Cavity', page: body(4) },
          { num: '1.3.3', title: 'Dilution refrigerator', page: body(6) },
          { num: '1.3.4', title: 'Readout', page: body(6) },
        ],
      },
    ],
  },
  {
    num: '2',
    title: 'Axion signal',
    page: body(9),
    children: [
      { num: '2.1', title: 'Overview', page: body(9) },
      { num: '2.2', title: 'Signal', page: body(9) },
      { num: '2.3', title: 'The target signal-to-noise ratio', page: body(10) },
    ],
  },
  {
    num: '3',
    title: 'Experimental Parameters',
    page: body(13),
    children: [
      { num: '3.1', title: 'Overview', page: body(13) },
      { num: '3.2', title: 'Calibration of the amplification chain', page: body(13) },
      {
        num: '3.3',
        title: 'Expected limit',
        page: body(15),
        children: [
          { num: '3.3.1', title: 'Lorentz distribution', page: body(15) },
          { num: '3.3.2', title: 'Step size', page: body(16) },
          { num: '3.3.3', title: 'Scan rate', page: body(16) },
          { num: '3.3.4', title: 'Determination of the parameters', page: body(18) },
        ],
      },
    ],
  },
  {
    num: '4',
    title: 'Data Analysis',
    page: body(21),
    children: [
      { num: '4.1', title: 'Overview', page: body(21) },
      { num: '4.2', title: 'Date format and storage', page: body(21) },
      {
        num: '4.3',
        title: 'Analysis step',
        page: body(21),
        children: [
          { num: '4.3.1', title: 'Fast Fourier transform', page: body(22) },
          { num: '4.3.2', title: 'The Savitzky-Golay Filter', page: body(23) },
          { num: '4.3.3', title: 'Rescale the spectrum', page: body(26) },
          { num: '4.3.4', title: 'Combine the spectrum vertically', page: body(26) },
          { num: '4.3.5', title: 'Combine the spectrum horizontally', page: body(28) },
          { num: '4.3.6', title: 'Rescan', page: body(29) },
          { num: '4.3.7', title: 'Set the limit on |g_{aγγ}|', page: body(30) },
        ],
      },
      {
        num: '4.4',
        title: 'CD096',
        page: body(32),
        children: [
          { num: '4.4.1', title: 'Overview', page: body(32) },
          { num: '4.4.2', title: 'Conclusion', page: body(32) },
        ],
      },
      {
        num: '4.5',
        title: 'CD099',
        page: body(33),
        children: [
          { num: '4.5.1', title: 'HEMT calibration result', page: body(33) },
          { num: '4.5.2', title: 'Experimental parameters', page: body(35) },
          { num: '4.5.3', title: 'Data taking', page: body(36) },
          { num: '4.5.4', title: 'The study of HEMT response as a function of time', page: body(38) },
          { num: '4.5.5', title: 'Process of analysis', page: body(42) },
          { num: '4.5.6', title: 'Conclusion', page: body(44) },
        ],
      },
      {
        num: '4.6',
        title: 'CD102',
        page: body(45),
        children: [
          { num: '4.6.1', title: 'Overview', page: body(45) },
          { num: '4.6.2', title: 'HEMT calibration result', page: body(45) },
          { num: '4.6.3', title: 'Experimental parameters', page: body(46) },
          { num: '4.6.4', title: 'Monitor system', page: body(49) },
          { num: '4.6.5', title: 'Data taking', page: body(51) },
          { num: '4.6.6', title: 'Rescan', page: body(53) },
          { num: '4.6.7', title: 'HEMT drift', page: body(55) },
          { num: '4.6.8', title: 'Process of analysis', page: body(60) },
          { num: '4.6.9', title: 'Synthetic axion', page: body(62) },
          { num: '4.6.10', title: 'Set the limit with various way', page: body(65) },
          { num: '4.6.11', title: 'Systematic uncertainties', page: body(67) },
          { num: '4.6.12', title: 'Conclusion', page: body(68) },
        ],
      },
    ],
  },
  { num: '5', title: 'Conclusion', page: body(71) },
  { title: 'Bibliography', page: body(73) },
]

export const ABSTRACT_ZH =
  '台灣軸子偵測實驗（TASEH）是一個尋找質量為 20 μeV 的軸子和類軸子粒子的實驗，軸子同時也是暗物質的候選粒子之一，' +
  '在本實驗中，我們使用微波共振腔和低噪放大器檢測強磁場下軸子轉換成光子的信號，' +
  '本篇論文會詳細描述我們是如何設計實驗參數跟分析我們於西元 2021 年 10 月至 11 月所取的實驗數據。'

export const ABSTRACT_EN =
  'The Taiwan Axion Search Experiment with Haloscope (TASEH) is a haloscope experiment to search for axions and ' +
  'axion-like-particles with a mass of 20 μeV. The axion is a compelling particle candidate for dark matter. ' +
  'In this experiment, we use a microwave cavity and low-noise amplifiers to detect the signal of axion-to-photon ' +
  'conversion under a strong magnetic field. This is a thesis about the design of experimental parameters and ' +
  'the analysis of the CD102 data that were collected in October-November 2021.'

/**
 * 頁面上印的頁碼：i～viii 是封面和表單，接著 i～xviii 是摘要和目錄，內文從 1 開始。
 * PDF 本身也有一樣的 page labels，這裡自己算，論文首頁不用載入 PDF 就能顯示。
 */
export function pageLabel(page: number): string {
  if (page > BODY_OFFSET) return String(page - BODY_OFFSET)
  return toRoman(page > 8 ? page - 8 : page)
}

function toRoman(n: number) {
  const table: [number, string][] = [
    [10, 'x'],
    [9, 'ix'],
    [5, 'v'],
    [4, 'iv'],
    [1, 'i'],
  ]
  let out = ''
  for (const [value, letters] of table) {
    while (n >= value) {
      out += letters
      n -= value
    }
  }
  return out
}

/** 攤平成一串，順序跟書上一樣（也就是依頁碼排好） */
export function flatten(entries: TocEntry[]): TocEntry[] {
  return entries.flatMap((entry) => [entry, ...flatten(entry.children ?? [])])
}

/** 現在這頁屬於哪一節：頁碼不超過這頁的最後一項 */
export function sectionAt(page: number, entries: TocEntry[]): TocEntry | undefined {
  let found: TocEntry | undefined
  for (const entry of entries) {
    if (entry.page > page) break
    found = entry
  }
  return found
}

/** 閱讀器的網址：帶頁碼就跳到那一頁 */
export function readerPath(page?: number) {
  return page ? `/thesis/read?page=${page}` : '/thesis/read'
}

const LAST_PAGE_KEY = 'thesis-last-page'

/** 上次讀到的頁（存在瀏覽器），論文首頁顯示「繼續閱讀」 */
export function loadLastPage(): number | null {
  try {
    const page = Number(localStorage.getItem(LAST_PAGE_KEY))
    return Number.isInteger(page) && page > 1 && page <= THESIS.pages ? page : null
  } catch {
    return null
  }
}

export function saveLastPage(page: number) {
  try {
    if (page > 1) localStorage.setItem(LAST_PAGE_KEY, String(page))
    else localStorage.removeItem(LAST_PAGE_KEY)
  } catch {
    // 存不了就算了
  }
}

export function formatBytes(bytes: number) {
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}
