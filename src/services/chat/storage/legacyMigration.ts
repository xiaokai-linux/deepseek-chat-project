import { deleteLegacyChatBackup, deleteLegacyChatDatabase } from '../../localDeviceStorage.js'
import {
  bytesToBase64,
  listPublicFiles,
  writePublicBase64,
  writePublicText,
} from '../../publicDownloads.js'
import type { Session } from '../types.js'
import { attachmentFileName, sessionFileName } from './fileNames.js'

type LegacyStoredFile = {
  id: string
  blob: Blob
}

const openExistingDatabase = (): Promise<IDBDatabase | null> =>
  new Promise((resolve, reject) => {
    let created = false
    let request: IDBOpenDBRequest
    try {
      request = indexedDB.open('chat-demo')
    } catch (error) {
      reject(error)
      return
    }
    // 旧库不存在时 open 会创建一个空库；这不是旧数据，稍后关闭并删除。
    request.onupgradeneeded = () => {
      created = true
    }
    request.onerror = () =>
      reject(request.error ?? new Error('Unable to open legacy chat database'))
    request.onsuccess = () => {
      const database = request.result
      if (created || !database.objectStoreNames.contains('sessions')) {
        database.close()
        try {
          indexedDB.deleteDatabase('chat-demo')
        } catch {
          // 空库清理失败不影响启动。
        }
        resolve(null)
        return
      }
      resolve(database)
    }
  })

const readStore = <T>(database: IDBDatabase, storeName: string): Promise<T[]> => {
  if (!database.objectStoreNames.contains(storeName)) {
    return Promise.resolve([])
  }
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(storeName, 'readonly')
    const request = transaction.objectStore(storeName).getAll()
    request.onsuccess = () => resolve(request.result as T[])
    request.onerror = () =>
      reject(request.error ?? new Error(`Unable to read legacy store: ${storeName}`))
  })
}

export type LegacyMigrationResult = {
  sessions: number
  files: number
}

/**
 * 把旧版 IndexedDB 中的会话和附件写入公开下载目录。
 * 只有全部写入并核对存在后才清理旧库，失败时保留旧库供下次重试。
 */
export const migrateLegacyChatData = async (): Promise<LegacyMigrationResult> => {
  const database = await openExistingDatabase()
  if (!database) {
    await deleteLegacyChatDatabase()
    await deleteLegacyChatBackup()
    return { sessions: 0, files: 0 }
  }

  try {
    const legacySessions = await readStore<Session>(database, 'sessions')
    const legacyFiles = await readStore<LegacyStoredFile>(database, 'files')
    const sessions = legacySessions.filter(
      (session): session is Session =>
        session !== null &&
        typeof session === 'object' &&
        typeof session.id === 'string' &&
        session.id.length > 0 &&
        Array.isArray(session.messages)
    )
    const files = legacyFiles.filter(
      (file): file is LegacyStoredFile =>
        file !== null &&
        typeof file === 'object' &&
        typeof file.id === 'string' &&
        file.id.length > 0 &&
        file.blob instanceof Blob
    )
    if (sessions.length === 0) {
      await deleteLegacyChatDatabase()
      await deleteLegacyChatBackup()
      return { sessions: 0, files: 0 }
    }

    for (const file of files) {
      const mimeType = file.blob.type || 'application/octet-stream'
      const bytes = new Uint8Array(await file.blob.arrayBuffer())
      await writePublicBase64(
        'files',
        attachmentFileName(file.id, mimeType),
        bytesToBase64(bytes),
        mimeType
      )
    }
    for (const session of sessions) {
      await writePublicText(
        'sessions',
        sessionFileName(session.id),
        JSON.stringify(session, null, 2)
      )
    }

    const writtenSessions = new Set((await listPublicFiles('sessions')).map((file) => file.name))
    for (const session of sessions) {
      if (!writtenSessions.has(sessionFileName(session.id))) {
        throw new Error(`Legacy session was not written: ${session.id}`)
      }
    }
    if (files.length > 0) {
      const writtenFiles = new Set((await listPublicFiles('files')).map((file) => file.name))
      for (const file of files) {
        if (
          !writtenFiles.has(
            attachmentFileName(file.id, file.blob.type || 'application/octet-stream')
          )
        ) {
          throw new Error(`Legacy attachment was not written: ${file.id}`)
        }
      }
    }
    return { sessions: sessions.length, files: files.length }
  } finally {
    database.close()
  }
}

/** 浏览器端直接继续使用原 IndexedDB，不需要迁移。 */
export const removeLegacyChatDatabaseAfterMigration = async (): Promise<void> => {
  await deleteLegacyChatDatabase()
  await deleteLegacyChatBackup()
}
