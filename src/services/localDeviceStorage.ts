import { Capacitor, registerPlugin } from '@capacitor/core'
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem'

const ROOT = 'deepseek-chat'
const PROFILES_PATH = `${ROOT}/api后端/profiles.json`
const BASIC_SETTINGS_PATH = `${ROOT}/basic-settings.json`
const CHAT_BACKUP_PATH = `${ROOT}/chat_demo/latest-history.zip`
const PROFILES_KEY = 'chat-demo:api-profiles'
const LEGACY_PROFILE_KEYS = ['chat-demo:api-key', 'chat-demo:server-url']
const BASIC_SETTING_KEYS = [
  'chat-demo:locale',
  'chat-demo:location',
  'chat-demo:theme-preference',
  'chat-demo:tts-voice',
  'chat-demo:thinking',
  'chat-demo:search',
  'chat-demo:sider-collapsed',
]

type SecureStoragePlugin = {
  encrypt(options: { value: string }): Promise<{ value: string }>
  decrypt(options: { value: string }): Promise<{ value: string }>
}

const secureStorage = registerPlugin<SecureStoragePlugin>('SecureStorage')
let hydratedApiProfiles: string | null = null
let hydratedBasicSettings: string | null = null

const isMissingFile = (error: unknown) =>
  error instanceof Error && /does not exist|not found/i.test(error.message)

export const isAndroidApp = () => Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android'
let profilesWriteQueue: Promise<void> = Promise.resolve()
let basicSettingsWriteQueue: Promise<void> = Promise.resolve()

export const getHydratedApiProfiles = (): string | null => hydratedApiProfiles
export const getHydratedBasicSettings = (): string | null => hydratedBasicSettings

export const clearApiProfilesFromLocalStorage = (): void => {
  localStorage.removeItem(PROFILES_KEY)
  LEGACY_PROFILE_KEYS.forEach((key) => localStorage.removeItem(key))
}

export const clearBasicSettingsFromLocalStorage = (): void => {
  BASIC_SETTING_KEYS.forEach((key) => localStorage.removeItem(key))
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

/**
 * 启动时读取 Android 应用私有目录中的加密基础设置（主题、语言、位置、朗读音色与开关）。
 * 旧版本保存在 localStorage 的设置只在加密文件不存在时迁移一次。
 */
export const hydrateBasicSettings = async (): Promise<void> => {
  if (!isAndroidApp()) {
    return
  }
  let fileSnapshot: string | null = null
  try {
    const result = await Filesystem.readFile({
      path: BASIC_SETTINGS_PATH,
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
    hydratedBasicSettings = fileSnapshot
    clearBasicSettingsFromLocalStorage()
    return
  }
  const legacy: Record<string, string> = {}
  for (const key of BASIC_SETTING_KEYS) {
    const value = localStorage.getItem(key)
    if (value !== null) {
      legacy[key] = value
    }
  }
  if (Object.keys(legacy).length > 0) {
    const serialized = JSON.stringify(legacy)
    await persistBasicSettings(serialized)
    hydratedBasicSettings = serialized
    clearBasicSettingsFromLocalStorage()
  }
}

export const persistBasicSettings = async (serialized: string): Promise<void> => {
  if (!isAndroidApp()) {
    return
  }
  const write = basicSettingsWriteQueue.then(async () => {
    const encrypted = await secureStorage.encrypt({ value: serialized })
    await Filesystem.writeFile({
      path: BASIC_SETTINGS_PATH,
      directory: Directory.Data,
      encoding: Encoding.UTF8,
      data: encrypted.value,
      recursive: true,
    })
  })
  basicSettingsWriteQueue = write.catch(() => {})
  await write
}

const deleteLegacyChatDatabase = (): Promise<void> =>
  new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') {
      resolve()
      return
    }
    let request: IDBOpenDBRequest
    try {
      request = indexedDB.deleteDatabase('chat-demo')
    } catch {
      resolve()
      return
    }
    // 旧页面占用连接时会触发 blocked；不阻塞启动，下次打开再尝试删除。
    request.onsuccess = () => resolve()
    request.onerror = () => resolve()
    request.onblocked = () => resolve()
  })

/**
 * 对话改为只在内存中保存后，启动时清理旧版本留下的 IndexedDB 对话库与自动备份文件。
 * 只删除对话数据，不影响 API 配置和基础设置。
 */
export const clearLegacyChatData = async (): Promise<void> => {
  await deleteLegacyChatDatabase()
  if (!isAndroidApp()) {
    return
  }
  try {
    await Filesystem.deleteFile({ path: CHAT_BACKUP_PATH, directory: Directory.Data })
  } catch (error) {
    if (!isMissingFile(error)) {
      reportDeviceStorageError('delete legacy chat archive', error)
    }
  }
}
