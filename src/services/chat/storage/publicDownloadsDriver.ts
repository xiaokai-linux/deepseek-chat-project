import { deleteLegacyChatBackup, deleteLegacyChatDatabase } from '../../localDeviceStorage.js'
import {
  base64ToBytes,
  bytesToBase64,
  deletePublicFile,
  isNotFoundError,
  listPublicFiles,
  readPublicBase64,
  readPublicText,
  writePublicBase64,
  writePublicText,
} from '../../publicDownloads.js'
import type { Session } from '../types.js'
import {
  attachmentFileName,
  attachmentIdFromFileName,
  attachmentMimeFromFileName,
  sessionFileName,
} from './fileNames.js'
import { migrateLegacyChatData } from './legacyMigration.js'
import type { ChatStorageDriver } from './types.js'

const APP_INFO_FILE = 'app-info.json'
const SESSIONS_FOLDER = 'sessions'
const FILES_FOLDER = 'files'

let initialized = false
let fileIndex = new Map<string, string>()
let fileIndexTask: Promise<void> | null = null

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

const hasAppInfo = async (): Promise<boolean> => {
  try {
    await readPublicText('', APP_INFO_FILE)
    return true
  } catch (error) {
    if (isNotFoundError(error)) {
      return false
    }
    throw error
  }
}

const refreshFileIndex = () => {
  if (fileIndexTask) {
    return fileIndexTask
  }
  fileIndexTask = (async () => {
    const files = await listPublicFiles(FILES_FOLDER)
    const next = new Map<string, string>()
    for (const file of files) {
      const id = attachmentIdFromFileName(file.name)
      if (id !== null) {
        next.set(id, file.name)
      }
    }
    fileIndex = next
  })().finally(() => {
    fileIndexTask = null
  })
  return fileIndexTask
}

const writeMarker = async () => {
  await writePublicText(
    '',
    APP_INFO_FILE,
    `${JSON.stringify(
      {
        version: 1,
        storage: 'Download/deepseek_chat/demo_dialog',
        migratedAt: new Date().toISOString(),
      },
      null,
      2
    )}\n`
  )
}

export const publicDownloadsDriver: ChatStorageDriver = {
  async initialize() {
    if (initialized) {
      return
    }
    await listPublicFiles('')
    if (!(await hasAppInfo())) {
      await migrateLegacyChatData()
      await writeMarker()
      await deleteLegacyChatDatabase()
      await deleteLegacyChatBackup()
    }
    await refreshFileIndex()
    initialized = true
  },

  async loadSessions() {
    const files = await listPublicFiles(SESSIONS_FOLDER)
    const sessions: Session[] = []
    for (const file of files) {
      if (!file.name.endsWith('.json')) {
        continue
      }
      try {
        const value: unknown = JSON.parse(await readPublicText(SESSIONS_FOLDER, file.name))
        if (isSession(value)) {
          sessions.push(value)
        } else {
          // eslint-disable-next-line no-console
          console.warn(`[storage] Ignoring invalid session file: ${file.name}`)
        }
      } catch (error) {
        if (isNotFoundError(error)) {
          continue
        }
        // eslint-disable-next-line no-console
        console.warn(`[storage] Ignoring unreadable session file: ${file.name}`, error)
      }
    }
    return sessions
  },

  async loadFile(id) {
    if (!fileIndex.has(id)) {
      await refreshFileIndex()
    }
    const name = fileIndex.get(id)
    if (!name) {
      return undefined
    }
    try {
      const bytes = base64ToBytes(await readPublicBase64(FILES_FOLDER, name))
      return new Blob([bytes], { type: attachmentMimeFromFileName(name) })
    } catch (error) {
      if (isNotFoundError(error)) {
        fileIndex.delete(id)
        return undefined
      }
      throw error
    }
  },

  async writeSession(session) {
    await writePublicText(
      SESSIONS_FOLDER,
      sessionFileName(session.id),
      `${JSON.stringify(session, null, 2)}\n`
    )
  },

  async deleteSession(id) {
    try {
      await deletePublicFile(SESSIONS_FOLDER, sessionFileName(id))
    } catch (error) {
      if (!isNotFoundError(error)) {
        throw error
      }
    }
  },

  async writeFiles(files) {
    if (files.length === 0) {
      return
    }
    if (!initialized) {
      await refreshFileIndex()
    }
    for (const file of files) {
      const mimeType = file.blob.type || 'application/octet-stream'
      const name = attachmentFileName(file.id, mimeType)
      const previous = fileIndex.get(file.id)
      if (previous && previous !== name) {
        await deletePublicFile(FILES_FOLDER, previous).catch((error: unknown) => {
          if (!isNotFoundError(error)) {
            throw error
          }
        })
        fileIndex.delete(file.id)
      }
      const bytes = new Uint8Array(await file.blob.arrayBuffer())
      await writePublicBase64(FILES_FOLDER, name, bytesToBase64(bytes), mimeType)
      fileIndex.set(file.id, name)
    }
  },

  async deleteFiles(ids) {
    if (ids.length === 0) {
      return
    }
    for (const id of ids) {
      let name = fileIndex.get(id)
      if (!name) {
        await refreshFileIndex()
        name = fileIndex.get(id)
      }
      if (!name) {
        continue
      }
      try {
        await deletePublicFile(FILES_FOLDER, name)
      } catch (error) {
        if (!isNotFoundError(error)) {
          throw error
        }
      }
      fileIndex.delete(id)
    }
  },

  async replaceAll(sessions, files) {
    const nextSessionFiles = new Set(sessions.map((session) => sessionFileName(session.id)))
    const nextFileNames = new Map(
      files.map((file) => {
        const name = attachmentFileName(file.id, file.blob.type || 'application/octet-stream')
        return [file.id, name] as const
      })
    )
    const nextFileSet = new Set(nextFileNames.values())

    await publicDownloadsDriver.writeFiles(files)
    for (const session of sessions) {
      await publicDownloadsDriver.writeSession(session)
    }

    for (const file of await listPublicFiles(SESSIONS_FOLDER)) {
      if (!nextSessionFiles.has(file.name)) {
        await deletePublicFile(SESSIONS_FOLDER, file.name)
      }
    }
    for (const file of await listPublicFiles(FILES_FOLDER)) {
      if (!nextFileSet.has(file.name)) {
        await deletePublicFile(FILES_FOLDER, file.name)
      }
    }
    fileIndex = nextFileNames
  },
}
