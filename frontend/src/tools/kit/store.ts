import { useEffect, useState } from 'react'

// 記住設定與紀錄。localStorage 可能讀寫失敗（無痕模式、網站資料被封鎖），失敗就用預設值，只在這次有效。
// key 一律寫完整的 tools:<工具 id>:<名稱>

export function load<T>(key: string, fallback: T, valid: (v: unknown) => boolean): T {
  try {
    const raw = localStorage.getItem(key)
    if (raw === null) return fallback
    const v: unknown = JSON.parse(raw)
    return valid(v) ? (v as T) : fallback
  } catch {
    return fallback
  }
}

export function save(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // 存不了就只在這次有效
  }
}

/** 跟 useState 一樣，但會記在瀏覽器裡；valid 檢查存的資料還能不能用（舊版格式、被改壞） */
export function useStored<T>(key: string, fallback: T, valid: (v: unknown) => boolean) {
  const [value, setValue] = useState<T>(() => load(key, fallback, valid))
  useEffect(() => save(key, value), [key, value])
  return [value, setValue] as const
}

export const isText = (v: unknown): v is string => typeof v === 'string'
export const isBool = (v: unknown): v is boolean => typeof v === 'boolean'
export const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0
export const isTexts = (v: unknown): v is string[] => Array.isArray(v) && v.every(isText)
export const oneOf =
  <T>(list: readonly T[]) =>
  (v: unknown): v is T =>
    list.includes(v as T)
