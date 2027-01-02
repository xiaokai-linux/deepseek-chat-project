import { isAndroidApp } from '../localDeviceStorage.js'
import { browserDriver } from './storage/browserDriver.js'
import { publicDownloadsDriver } from './storage/publicDownloadsDriver.js'
import type { ChatStorageDriver, StoredFile } from './storage/types.js'
import { toSessionSummary, type Session, type SessionSummary } from './types.js'

export type { StoredFile } from './storage/types.js'

/**
 * 对话与附件持久化：Android 写入 Download/deepseek_chat/demo_dialog（用户可在文件管理器查看和删除），
 * 浏览器使用 IndexedDB；内存中保留当前列表、会话和待保存附件，写盘失败时由界面提示重试。
 */

export type ChatStorageMode = 'browser' | 'downloads'

export type ChatStorageInitResult = {
  mode: ChatStorageMode
  /** Android 公共下载目录不可用时回退到浏览器存储。 */
  fallback: boolean
}

/** 文件引用留在摘要中，删除会话时通过汇总判断原件是否仍被引用。 */
type StoredSessionSummary = SessionSummary & { fileIds: string[] }

const sessions = new Map<string, Session>()
const sessionSummaries = new Map<string, StoredSessionSummary>()
const files = new Map<string, Blob>()
const sessionsStaging = new Map<string, Session>()
const filesStaging = new Map<string, Blob>()

let driver: ChatStorageDriver | null = null
let mode: ChatStorageMode = 'browser'
let initPromise: Promise<ChatStorageInitResult> | null = null
const FALLBACK_STORAGE_KEY = 'chat-demo:storage-fallback'
/** 持久化写入按调用顺序串行执行，避免较早的大附件写入较慢时覆盖较新的会话。 */
let writeQueue: Promise<void> = Promise.resolve()

const enqueuePersistence = <T>(task: () => Promise<T>): Promise<T> => {
  const result = writeQueue.then(task, task)
  writeQueue = result.then(
    () => undefined,
    () => undefined
  )
  return result
}

const cloneSession = (session: Session): Session =>
  typeof structuredClone === 'function'
    ? structuredClone(session)
    : (JSON.parse(JSON.stringify(session)) as Session)

const storedSummary = (session: Session): StoredSessionSummary => {
  const summary = toSessionSummary(session)
  return {
    ...summary,
    fileIds: [
      ...new Set(
        session.messages.flatMap((message) =>
          message.role === 'user' ? message.files.map((file) => file.id) : []
        )
      ),
    ],
  }
}

const isSession = (value: unknown): value is Session => {
  if (value === null || typeof value !== 'object') {
    return false
  }
  const session = value as Partial<Session>
  return (
    typeof session.id === 'string' &&
    session.id.length > 0 &&
    typeof session.title === 'string' &&
    typeof session.createdAt === 'number' &&
    typeof session.updatedAt === 'number' &&
    Array.isArray(session.messages)
  )
}

/**
 * 公共下载目录临时不可用时会改存浏览器存储；恢复后把其中新增的会话和附件合并回公共目录，
 * 再清空浏览器副本，避免用户之后看不到回退期间产生的对话。
 */
const mergeFallbackChats = async (): Promise<void> => {
  if (localStorage.getItem(FALLBACK_STORAGE_KEY) !== '1') {
    return
  }
  try {
    await browserDriver.initialize()
    const browserSessions = await browserDriver.loadSessions()
    const existing = new Set(
      (await publicDownloadsDriver.loadSessions()).map((session) => session.id)
    )
    const pendingSessions = browserSessions.filter((session) => !existing.has(session.id))
    const pendingFiles = new Map<string, Blob>()
    for (const session of pendingSessions) {
      for (const message of session.messages) {
        if (message.role !== 'user') {
          continue
        }
        for (const file of message.files) {
          if (pendingFiles.has(file.id)) {
            continue
          }
          const blob = await browserDriver.loadFile(file.id)
          if (blob) {
            pendingFiles.set(file.id, blob)
          }
        }
      }
    }
    await publicDownloadsDriver.writeFiles(
      [...pendingFiles.entries()].map(([id, blob]) => ({ id, blob }))
    )
    for (const session of pendingSessions) {
      await publicDownloadsDriver.writeSession(session)
    }
    await browserDriver.replaceAll([], [])
    localStorage.removeItem(FALLBACK_STORAGE_KEY)
  } catch (error) {
    // 合并失败时保留回退副本和标记，下次启动再试；本次仍可正常使用公共目录中的会话。
    // eslint-disable-next-line no-console
    console.warn('[storage] Unable to merge fallback chats', error)
  }
}

/**
 * 选择存储驱动并读取本地会话到内存。
 * Android 公共目录初始化失败时回退到浏览器 IndexedDB，旧版数据仍可继续使用，避免启动失败。
 */
export const initializeChatStorage = (): Promise<ChatStorageInitResult> => {
  if (initPromise) {
    return initPromise
  }
  initPromise = (async () => {
    let selected: ChatStorageDriver = browserDriver
    let selectedMode: ChatStorageMode = 'browser'
    let fallback = false
    if (isAndroidApp()) {
      try {
        await publicDownloadsDriver.initialize()
        await mergeFallbackChats()
        selected = publicDownloadsDriver
        selectedMode = 'downloads'
      } catch (error) {
        fallback = true
        localStorage.setItem(FALLBACK_STORAGE_KEY, '1')
        // eslint-disable-next-line no-console
        console.warn('[storage] Public Downloads is unavailable; using browser storage', error)
        await browserDriver.initialize()
      }
    } else {
      await browserDriver.initialize()
    }

    const storedSessions = await selected.loadSessions()
    sessions.clear()
    sessionSummaries.clear()
    files.clear()
    for (const session of storedSessions) {
      if (!isSession(session)) {
        continue
      }
      const cloned = cloneSession(session)
      sessions.set(cloned.id, cloned)
      sessionSummaries.set(cloned.id, storedSummary(cloned))
    }
    driver = selected
    mode = selectedMode
    return { mode, fallback }
  })().catch((error: unknown) => {
    initPromise = null
    throw error
  })
  return initPromise
}

export const getChatStorageMode = (): ChatStorageMode => mode

const ensureStorage = async (): Promise<ChatStorageDriver> => {
  await initializeChatStorage()
  if (!driver) {
    throw new Error('Chat storage is not initialized')
  }
  return driver
}

export const loadSessionSummaries = async (): Promise<SessionSummary[]> => {
  await ensureStorage()
  return [...sessionSummaries.values()].map(toSessionSummary)
}

export const loadSession = async (id: string): Promise<Session | undefined> => {
  await ensureStorage()
  const session = sessions.get(id)
  return session ? cloneSession(session) : undefined
}

export const saveSession = async (session: Session, newFiles: StoredFile[] = []): Promise<void> => {
  const storage = await ensureStorage()
  for (const file of newFiles) {
    files.set(file.id, file.blob)
  }
  const cloned = cloneSession(session)
  sessions.set(session.id, cloned)
  sessionSummaries.set(session.id, storedSummary(cloned))
  await enqueuePersistence(async () => {
    await storage.writeFiles(newFiles)
    await storage.writeSession(cloned)
  })
}

/** 未打开的会话也可重命名，同步更新详情和列表摘要。 */
export const renameSession = async (id: string, title: string): Promise<void> => {
  const storage = await ensureStorage()
  const session = sessions.get(id)
  if (!session) {
    return
  }
  session.title = title
  const summary = storedSummary(session)
  sessionSummaries.set(id, summary)
  const snapshot = cloneSession(session)
  await enqueuePersistence(() => storage.writeSession(snapshot))
}

/** 删除会话，仅清理已无会话引用的本地原件；远端文件不删。 */
export const deleteSession = async (sessionId: string): Promise<void> => {
  const storage = await ensureStorage()
  const summary = sessionSummaries.get(sessionId)
  if (!summary) {
    return
  }
  const stillReferenced = new Set(
    [...sessionSummaries.values()]
      .filter((item) => item.id !== sessionId)
      .flatMap((item) => item.fileIds)
  )
  const orphanIds = summary.fileIds.filter((id) => !stillReferenced.has(id))
  // 先完成持久化删除，失败时保留内存记录和界面列表以便重试。
  await enqueuePersistence(async () => {
    await storage.deleteSession(sessionId)
    await storage.deleteFiles(orphanIds)
  })
  sessions.delete(sessionId)
  sessionSummaries.delete(sessionId)
  for (const id of orphanIds) {
    files.delete(id)
  }
}

export const saveFiles = async (newFiles: StoredFile[]): Promise<void> => {
  const storage = await ensureStorage()
  for (const file of newFiles) {
    files.set(file.id, file.blob)
  }
  await enqueuePersistence(() => storage.writeFiles(newFiles))
}

export const loadFile = async (id: string): Promise<Blob | undefined> => {
  const storage = await ensureStorage()
  const cached = files.get(id)
  if (cached) {
    return cached
  }
  return storage.loadFile(id)
}

/** 清空导入暂存：开始导入前清除上次失败遗留的数据，导入失败后清除本次写入。 */
export const clearStaging = async (): Promise<void> => {
  sessionsStaging.clear()
  filesStaging.clear()
}

export const addStagingSessions = async (items: Session[]): Promise<void> => {
  for (const session of items) {
    sessionsStaging.set(session.id, cloneSession(session))
  }
}

export const saveStagingFiles = async (newFiles: StoredFile[]): Promise<void> => {
  for (const file of newFiles) {
    filesStaging.set(file.id, file.blob)
  }
}

/** 回填 MIME，保留归档中的 isImage 标识。 */
export const updateStagingFileTypes = async (
  types: ReadonlyMap<string, string>,
  sessionIds: ReadonlySet<string>
): Promise<void> => {
  for (const id of sessionIds) {
    const session = sessionsStaging.get(id)
    if (!session) {
      continue
    }
    for (const message of session.messages) {
      if (message.role !== 'user') {
        continue
      }
      for (const file of message.files) {
        const type = types.get(file.id) ?? ''
        if (file.mimeType !== type) {
          file.mimeType = type
        }
      }
    }
  }
}

/** 导入完成后用暂存替换持久化与内存中的正式数据，并清空暂存。 */
export const commitStaging = async (): Promise<SessionSummary[]> => {
  const storage = await ensureStorage()
  const nextSessions = [...sessionsStaging.values()].map(cloneSession)
  const nextFiles = [...filesStaging.entries()].map(([id, blob]) => ({ id, blob }))
  // 先替换持久化数据；失败时保留正式内存数据，调用方会清理暂存并提示导入失败。
  await enqueuePersistence(() => storage.replaceAll(nextSessions, nextFiles))
  sessions.clear()
  sessionSummaries.clear()
  files.clear()
  const summaries: SessionSummary[] = []
  for (const session of nextSessions) {
    sessions.set(session.id, session)
    const summary = storedSummary(session)
    sessionSummaries.set(session.id, summary)
    summaries.push(toSessionSummary(summary))
  }
  for (const file of nextFiles) {
    files.set(file.id, file.blob)
  }
  await clearStaging()
  // 直接返回本次提交的列表，调用方无需在替换成功后再发起可能失败的读取。
  return summaries
}

/** 存储失败不打断对话，只在控制台留痕 */
export const reportStorageError = (action: string) => (error: unknown) => {
  // eslint-disable-next-line no-console
  console.error(`[storage] ${action} failed`, error)
}
