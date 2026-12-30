import { toSessionSummary, type Session, type SessionSummary } from './types.js'

/**
 * 对话与附件只在本次运行期间保存于内存，不写入 IndexedDB 或任何持久化存储。
 * 关闭或刷新应用后对话清空；API 配置等基础信息由独立模块保存。
 */

/** 文件原件按附件的本地 id 存储，所有引用同一 id 的消息共用一份；用于缩略图、打开查看，以及没有 serverId 时补传。 */
export type StoredFile = {
  id: string
  blob: Blob
}

/** 文件引用留在摘要中，删除会话时通过汇总判断原件是否仍被引用。 */
type StoredSessionSummary = SessionSummary & { fileIds: string[] }

const sessions = new Map<string, Session>()
const sessionSummaries = new Map<string, StoredSessionSummary>()
const files = new Map<string, Blob>()
const sessionsStaging = new Map<string, Session>()
const filesStaging = new Map<string, Blob>()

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

export const loadSessionSummaries = async (): Promise<SessionSummary[]> =>
  [...sessionSummaries.values()].map(toSessionSummary)

export const loadSession = async (id: string): Promise<Session | undefined> => {
  const session = sessions.get(id)
  return session ? cloneSession(session) : undefined
}

export const saveSession = async (session: Session, newFiles: StoredFile[] = []): Promise<void> => {
  for (const file of newFiles) {
    files.set(file.id, file.blob)
  }
  sessions.set(session.id, cloneSession(session))
  sessionSummaries.set(session.id, storedSummary(session))
}

/** 未打开的会话也可重命名，同步更新详情和列表摘要。 */
export const renameSession = async (id: string, title: string): Promise<void> => {
  const session = sessions.get(id)
  if (!session) {
    return
  }
  session.title = title
  sessionSummaries.set(id, storedSummary(session))
}

/** 删除会话，仅清理已无会话引用的内存原件；远端文件不删。 */
export const deleteSession = async (sessionId: string): Promise<void> => {
  const summary = sessionSummaries.get(sessionId)
  sessions.delete(sessionId)
  sessionSummaries.delete(sessionId)
  const stillReferenced = new Set(
    [...sessionSummaries.values()].flatMap((item) => item.fileIds)
  )
  for (const id of summary?.fileIds ?? []) {
    if (!stillReferenced.has(id)) {
      files.delete(id)
    }
  }
}

export const saveFiles = async (newFiles: StoredFile[]): Promise<void> => {
  for (const file of newFiles) {
    files.set(file.id, file.blob)
  }
}

export const loadFile = async (id: string): Promise<Blob | undefined> => files.get(id)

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

/** 导入完成后用暂存替换内存中的正式数据，并清空暂存。 */
export const commitStaging = async (): Promise<SessionSummary[]> => {
  sessions.clear()
  sessionSummaries.clear()
  files.clear()
  const summaries: SessionSummary[] = []
  for (const [id, session] of sessionsStaging) {
    sessions.set(id, session)
    const summary = storedSummary(session)
    sessionSummaries.set(id, summary)
    summaries.push(toSessionSummary(summary))
  }
  for (const [id, blob] of filesStaging) {
    files.set(id, blob)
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
