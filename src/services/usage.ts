import { create } from 'zustand'
import type { MessageUsage } from './api/types.js'
import { getChatStorageMode, initializeChatStorage } from './chat/db.js'
import { isAndroidApp } from './localDeviceStorage.js'
import { isNotFoundError, readPublicText, writePublicText } from './publicDownloads.js'

const LOCAL_STORAGE_KEY = 'chat-demo:token-usage'
const PUBLIC_FILE_NAME = 'usage.json'
const DATE_KEY_PATTERN = /^\d{4}-\d{2}-\d{2}$/

export type UsageDay = {
  /** 返回了 usage 的请求次数 */
  requests: number
  /** 未返回 usage 的请求次数；这些请求不计入 Token 总量 */
  missingUsageRequests: number
  inputTokens: number
  cacheCreationInputTokens: number
  cacheReadInputTokens: number
  outputTokens: number
}

export type UsageLedger = {
  version: 1
  days: Record<string, UsageDay>
}

export const emptyUsageDay = (): UsageDay => ({
  requests: 0,
  missingUsageRequests: 0,
  inputTokens: 0,
  cacheCreationInputTokens: 0,
  cacheReadInputTokens: 0,
  outputTokens: 0,
})

const emptyLedger = (): UsageLedger => ({ version: 1, days: {} })

const count = (value: unknown): number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0

const normalizeLedger = (value: unknown): UsageLedger => {
  if (value === null || typeof value !== 'object') {
    return emptyLedger()
  }
  const raw = value as { days?: unknown }
  if (raw.days === null || typeof raw.days !== 'object' || Array.isArray(raw.days)) {
    return emptyLedger()
  }
  const days: Record<string, UsageDay> = {}
  for (const [date, item] of Object.entries(raw.days as Record<string, unknown>)) {
    if (!DATE_KEY_PATTERN.test(date) || item === null || typeof item !== 'object') {
      continue
    }
    const day = item as Record<string, unknown>
    days[date] = {
      requests: count(day.requests),
      missingUsageRequests: count(day.missingUsageRequests),
      inputTokens: count(day.inputTokens),
      cacheCreationInputTokens: count(day.cacheCreationInputTokens),
      cacheReadInputTokens: count(day.cacheReadInputTokens),
      outputTokens: count(day.outputTokens),
    }
  }
  return { version: 1, days }
}

type UsageState = {
  status: 'idle' | 'loading' | 'ready' | 'error'
  ledger: UsageLedger
  error: string | null
}

export const useUsage = create<UsageState>(() => ({
  status: 'idle',
  ledger: emptyLedger(),
  error: null,
}))

let ledger: UsageLedger | null = null
let loadPromise: Promise<UsageLedger> | null = null
let saveQueue: Promise<void> = Promise.resolve()
let usageMode: 'public' | 'local' | null = null
const recordedRequestIds = new Set<string>()

const resolveUsageMode = async (): Promise<'public' | 'local'> => {
  if (usageMode) {
    return usageMode
  }
  await initializeChatStorage()
  usageMode = isAndroidApp() && getChatStorageMode() === 'downloads' ? 'public' : 'local'
  return usageMode
}

const readUsage = async (): Promise<UsageLedger> => {
  if ((await resolveUsageMode()) === 'public') {
    try {
      return normalizeLedger(JSON.parse(await readPublicText('', PUBLIC_FILE_NAME)))
    } catch (error) {
      if (isNotFoundError(error)) {
        return emptyLedger()
      }
      throw error
    }
  }
  const value = localStorage.getItem(LOCAL_STORAGE_KEY)
  if (!value) {
    return emptyLedger()
  }
  try {
    return normalizeLedger(JSON.parse(value))
  } catch {
    return emptyLedger()
  }
}

const writeUsage = async (value: UsageLedger): Promise<void> => {
  if ((await resolveUsageMode()) === 'public') {
    await writePublicText('', PUBLIC_FILE_NAME, `${JSON.stringify(value, null, 2)}\n`)
    return
  }
  localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(value))
}

const ensureLedger = (): Promise<UsageLedger> => {
  if (ledger) {
    return Promise.resolve(ledger)
  }
  if (loadPromise) {
    return loadPromise
  }
  loadPromise = (async () => {
    useUsage.setState({ status: 'loading', error: null })
    try {
      const loaded = await readUsage()
      ledger = loaded
      useUsage.setState({ status: 'ready', ledger: loaded, error: null })
      return loaded
    } catch (error) {
      loadPromise = null
      const message = error instanceof Error ? error.message : String(error)
      useUsage.setState({ status: 'error', error: message })
      throw error
    }
  })()
  return loadPromise
}

/** 打开用量页面时加载记录；失败后再次打开会重试。 */
export const loadUsage = async (): Promise<void> => {
  try {
    await ensureLedger()
  } catch (error) {
    // 状态已写入 store，页面显示失败原因。
    // eslint-disable-next-line no-console
    console.error('[usage] load failed', error)
  }
}

const queueWrite = (snapshot: UsageLedger) => {
  saveQueue = saveQueue.then(async () => {
    try {
      await writeUsage(snapshot)
      useUsage.setState({ error: null })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      useUsage.setState({ error: message })
      // eslint-disable-next-line no-console
      console.error('[usage] save failed', error)
    }
  })
}

export type RequestUsageRecord = {
  requestId: string
  startedAt: number
  usage?: MessageUsage
  /** 收到了 message_start 但最终没有 usage，单独记录缺失次数。 */
  startedWithoutUsage?: boolean
}

/** 在每次 API 请求结束时调用；按设备本地日期汇总，不保存提问或回答内容。 */
export const recordRequestUsage = (record: RequestUsageRecord): void => {
  void (async () => {
    try {
      await ensureLedger()
      // 必须在 await 之后重新读取模块变量：多个请求同时收尾时，前一个可能已更新账本。
      const current = ledger
      if (!current) {
        return
      }
      if (recordedRequestIds.has(record.requestId)) {
        return
      }
      if (!record.usage && !record.startedWithoutUsage) {
        return
      }
      recordedRequestIds.add(record.requestId)
      if (recordedRequestIds.size > 500) {
        const oldest = recordedRequestIds.values().next().value
        if (oldest !== undefined) {
          recordedRequestIds.delete(oldest)
        }
      }
      const date = localDateKey(record.startedAt)
      const day = { ...(current.days[date] ?? emptyUsageDay()) }
      if (record.usage) {
        day.requests += 1
        day.inputTokens += count(record.usage.input_tokens)
        day.cacheCreationInputTokens += count(record.usage.cache_creation_input_tokens)
        day.cacheReadInputTokens += count(record.usage.cache_read_input_tokens)
        day.outputTokens += count(record.usage.output_tokens)
      } else {
        day.missingUsageRequests += 1
      }
      const next: UsageLedger = {
        version: 1,
        days: { ...current.days, [date]: day },
      }
      ledger = next
      useUsage.setState({ status: 'ready', ledger: next })
      queueWrite(next)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      useUsage.setState({ error: message })
      // eslint-disable-next-line no-console
      console.error('[usage] record failed', error)
    }
  })()
}

export const localDateKey = (timestamp: number): string => {
  const date = new Date(timestamp)
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

export const isDateKey = (value: string): boolean => DATE_KEY_PATTERN.test(value)

const parseDateKey = (value: string): Date | null => {
  if (!DATE_KEY_PATTERN.test(value)) {
    return null
  }
  const [year, month, day] = value.split('-').map(Number)
  const date = new Date(year, month - 1, day)
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) {
    return null
  }
  return date
}

export const shiftDateKey = (value: string, offsetDays: number): string => {
  const date = parseDateKey(value) ?? new Date()
  date.setDate(date.getDate() + offsetDays)
  return localDateKey(date.getTime())
}

export const monthStartKey = (value: string): string => {
  const date = parseDateKey(value) ?? new Date()
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-01`
}

export const isDateKeyInRange = (value: string, start: string, end: string): boolean =>
  value >= start && value <= end

export const totalTokens = (day: UsageDay): number =>
  day.inputTokens + day.cacheCreationInputTokens + day.cacheReadInputTokens + day.outputTokens
