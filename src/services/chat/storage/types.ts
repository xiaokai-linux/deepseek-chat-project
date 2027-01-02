import type { Session } from '../types.js'

/** 文件原件按附件的本地 id 存储，所有引用同一 id 的消息共用一份。 */
export type StoredFile = {
  id: string
  blob: Blob
}

/** 对话持久化驱动：浏览器端使用 IndexedDB，Android 端使用公共下载目录。 */
export type ChatStorageDriver = {
  initialize(): Promise<void>
  loadSessions(): Promise<Session[]>
  loadFile(id: string): Promise<Blob | undefined>
  writeSession(session: Session): Promise<void>
  deleteSession(id: string): Promise<void>
  writeFiles(files: StoredFile[]): Promise<void>
  deleteFiles(ids: string[]): Promise<void>
  replaceAll(sessions: Session[], files: StoredFile[]): Promise<void>
}
