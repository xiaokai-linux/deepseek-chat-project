import { Capacitor, registerPlugin } from '@capacitor/core'
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem'

const ROOT = 'deepseek-chat'
const PROFILES_PATH = `${ROOT}/api后端/profiles.json`
const CHAT_BACKUP_PATH = `${ROOT}/chat_demo/latest-history.zip`
const PROFILES_KEY = 'chat-demo:api-profiles'
const LEGACY_PROFILE_KEYS = ['chat-demo:api-key', 'chat-demo:server-url']

type SecureStoragePlugin = {
  encrypt(options: { value: string }): Promise<{ value: string }>
  decrypt(options: { value: string }): Promise<{ value: string }>
}

const secureStorage = registerPlugin<SecureStoragePlugin>('SecureStorage')
let hydratedApiProfiles: string | null = null

const isMissingFile = (error: unknown) =>
  error instanceof Error && /does not exist|not found/i.test(error.message)

export const isAndroidApp = () => Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android'
let profilesWriteQueue: Promise<void> = Promise.resolve()

export const getHydratedApiProfiles = (): string | null => hydratedApiProfiles

export const clearApiProfilesFromLocalStorage = (): void => {
  localStorage.removeItem(PROFILES_KEY)
  LEGACY_PROFILE_KEYS.forEach((key) => localStorage.removeItem(key))
}

export const reportDeviceStorageError = (action: string, error: unknown): void => {
  // eslint-disable-next-line no-console
  console.error(`[storage] ${action} failed`, error)
}

const ensureDirectory = async (path: string): Promise<void> => {
  try {
    const info = await Filesystem.stat({ path, directory: Directory.Data })
    if (info.type !== 'directory') {
      throw new Error(`Android storage path is not a directory: ${path}`)
    }
  } catch (error) {
    if (!isMissingFile(error)) {
      throw error
    }
    await Filesystem.mkdir({ path, directory: Directory.Data, recursive: true })
  }
}

/** Android 应用私有目录，不需要申请共享存储权限，卸载应用时会一并清除。 */
export const initializeDeviceStorage = async (): Promise<void> => {
  if (!isAndroidApp()) {
    return
  }
  await ensureDirectory(`${ROOT}/api后端`)
  await ensureDirectory(`${ROOT}/chat_demo`)
}

/**
 * 启动时从应用私有目录读取加密 API 配置并恢复到内存。
 * 文件不存在（首次安装）时不写入任何内容，由首次配置页引导用户填写并保存；
 * 仅在文件缺失时把旧版本 WebView localStorage 中的配置迁移一次。
 */
export const hydrateApiProfiles = async (): Promise<void> => {
  if (!isAndroidApp()) {
    return
  }
  let fileSnapshot: string | null = null
  try {
    const result = await Filesystem.readFile({
      path: PROFILES_PATH,
      directory: Directory.Data,
      encoding: Encoding.UTF8,
    })
    const encrypted =
      typeof result.data === 'string' ? result.data : await result.data.text()
    fileSnapshot = (await secureStorage.decrypt({ value: encrypted })).value
  } catch (error) {
    if (!isMissingFile(error)) {
      throw error
    }
  }

  if (fileSnapshot !== null) {
    hydratedApiProfiles = fileSnapshot
    clearApiProfilesFromLocalStorage()
    return
  }
  const localSnapshot = localStorage.getItem(PROFILES_KEY)
  if (localSnapshot) {
    hydratedApiProfiles = localSnapshot
    await persistApiProfiles(localSnapshot)
    clearApiProfilesFromLocalStorage()
  }
}

export const persistApiProfiles = async (serialized: string): Promise<void> => {
  if (!isAndroidApp()) {
    return
  }
  const write = profilesWriteQueue.then(async () => {
    const encrypted = await secureStorage.encrypt({ value: serialized })
    await Filesystem.writeFile({
      path: PROFILES_PATH,
      directory: Directory.Data,
      encoding: Encoding.UTF8,
      data: encrypted.value,
      recursive: true,
    })
  })
  profilesWriteQueue = write.catch(() => {})
  await write
}

/** Android 端额外保留用户主动导出的最新完整会话归档。 */
export const persistChatArchive = async (archive: Blob): Promise<void> => {
  if (!isAndroidApp()) {
    return
  }
  const bytes = new Uint8Array(await archive.arrayBuffer())
  let binary = ''
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000))
  }
  await Filesystem.writeFile({
    path: CHAT_BACKUP_PATH,
    directory: Directory.Data,
    data: btoa(binary),
    recursive: true,
  })
}
