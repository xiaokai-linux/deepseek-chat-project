import { openDB, type DBSchema, type IDBPDatabase } from 'idb'
import type { Session } from '../types.js'
import type { ChatStorageDriver, StoredFile } from './types.js'

const DB_NAME = 'chat-demo'
/** 旧版会话库版本为 11；升级后保留 sessions/files 中的旧数据。 */
const DB_VERSION = 12

interface ChatDB extends DBSchema {
  sessions: { key: string; value: Session }
  files: { key: string; value: StoredFile }
}

let dbPromise: Promise<IDBPDatabase<ChatDB>> | null = null

const getDB = () =>
  (dbPromise ??= openDB<ChatDB>(DB_NAME, DB_VERSION, {
    upgrade(database) {
      if (!database.objectStoreNames.contains('sessions')) {
        database.createObjectStore('sessions', { keyPath: 'id' })
      }
      if (!database.objectStoreNames.contains('files')) {
        database.createObjectStore('files', { keyPath: 'id' })
      }
      // 旧版导入暂存只用于一次导入过程；启动后不再需要，直接移除释放空间。
      for (const name of ['sessionSummaries', 'sessionsStaging', 'filesStaging']) {
        if ((database.objectStoreNames as DOMStringList).contains(name)) {
          ;(database as unknown as IDBPDatabase).deleteObjectStore(name)
        }
      }
    },
  }).catch((error: unknown) => {
    dbPromise = null
    throw error
  }))

export const browserDriver: ChatStorageDriver = {
  async initialize() {
    await getDB()
  },

  async loadSessions() {
    return (await getDB()).getAll('sessions')
  },

  async loadFile(id) {
    return (await (await getDB()).get('files', id))?.blob
  },

  async writeSession(session) {
    await (await getDB()).put('sessions', session)
  },

  async deleteSession(id) {
    await (await getDB()).delete('sessions', id)
  },

  async writeFiles(files) {
    if (files.length === 0) {
      return
    }
    const database = await getDB()
    const transaction = database.transaction('files', 'readwrite')
    const store = transaction.objectStore('files')
    await Promise.all([...files.map((file) => store.put(file)), transaction.done])
  },

  async deleteFiles(ids) {
    if (ids.length === 0) {
      return
    }
    const database = await getDB()
    const transaction = database.transaction('files', 'readwrite')
    const store = transaction.objectStore('files')
    await Promise.all([...ids.map((id) => store.delete(id)), transaction.done])
  },

  async replaceAll(sessions, files) {
    const database = await getDB()
    const transaction = database.transaction(['sessions', 'files'], 'readwrite')
    const sessionStore = transaction.objectStore('sessions')
    const fileStore = transaction.objectStore('files')
    await Promise.all([
      sessionStore.clear(),
      fileStore.clear(),
      ...sessions.map((session) => sessionStore.put(session)),
      ...files.map((file) => fileStore.put(file)),
      transaction.done,
    ])
  },
}
