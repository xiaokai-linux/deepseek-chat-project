import { create } from 'zustand'
import type { TtsVoice } from './api/speech.js'
import {
  createProfile,
  loadProfiles,
  removeProfile,
  saveProfiles,
  setActiveProfile,
  setProfileModel,
  toRequestConfig,
  updateProfile,
  type ApiProfile,
  type ApiProfileInput,
  type ApiProfilesState,
  type RequestConfig,
} from './apiProfiles.js'
import { clearModelCache } from './api/bridge.js'
import { DEFAULT_MODEL } from './api/types.js'
import { normalizeLocation, type UserLocation } from './location.js'
import {
  getHydratedBasicSettings,
  isAndroidApp,
  persistBasicSettings,
  reportDeviceStorageError,
} from './localDeviceStorage.js'

export type Locale = 'zh-CN' | 'en-US'

/** 主题偏好；默认跟随系统 */
export type ThemePreference = 'light' | 'dark' | 'system'

/**
 * 本机设置，存 localStorage：API 配置、语言、主题、位置、朗读音色、深度思考与智能搜索开关、侧边栏收起状态。
 * 请求链路一律通过 getRequestConfig() / getActiveProfile() 读取，不读全局字段。
 */
type Settings = {
  profiles: ApiProfile[]
  activeProfileId: string | null
  locale: Locale
  themePreference: ThemePreference
  location: UserLocation | null
  ttsVoice: TtsVoice
  thinking: boolean
  search: boolean
  siderCollapsed: boolean
}

const KEYS = {
  locale: 'chat-demo:locale',
  location: 'chat-demo:location',
  themePreference: 'chat-demo:theme-preference',
  ttsVoice: 'chat-demo:tts-voice',
  thinking: 'chat-demo:thinking',
  search: 'chat-demo:search',
  siderCollapsed: 'chat-demo:sider-collapsed',
} as const

const parseHydratedBasicSettings = (): Record<string, string> | null => {
  const raw = getHydratedBasicSettings()
  if (!raw) {
    return null
  }
  try {
    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return null
    }
    return Object.fromEntries(
      Object.entries(parsed).filter((entry): entry is [string, string] => typeof entry[1] === 'string')
    )
  } catch {
    return null
  }
}

let basicSettingsSnapshot = parseHydratedBasicSettings()

const read = (key: string) => {
  if (isAndroidApp() && basicSettingsSnapshot !== null) {
    return basicSettingsSnapshot[key] ?? null
  }
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

const write = (key: string, value: string | null) => {
  if (isAndroidApp()) {
    const next =
      value === null
        ? Object.fromEntries(
            Object.entries(basicSettingsSnapshot ?? {}).filter(([name]) => name !== key)
          )
        : { ...(basicSettingsSnapshot ?? {}), [key]: value }
    basicSettingsSnapshot = next
    void persistBasicSettings(JSON.stringify(next)).catch((error: unknown) => {
      reportDeviceStorageError('save basic settings to device files', error)
    })
    return
  }
  try {
    if (value === null) {
      localStorage.removeItem(key)
    } else {
      localStorage.setItem(key, value)
    }
  } catch {
    // 存储不可用时只在内存中生效
  }
}

/** 位置选择模式跟随浏览器语言，与应用内选择的界面语言无关。 */
export const isChineseBrowser = (): boolean =>
  (typeof navigator === 'undefined' ? 'zh' : navigator.language).toLowerCase().startsWith('zh')

const initialLocale = (): Locale => {
  const saved = read(KEYS.locale)
  if (saved === 'zh-CN' || saved === 'en-US') {
    return saved
  }
  return isChineseBrowser() ? 'zh-CN' : 'en-US'
}

const initialLocation = (): UserLocation | null => {
  try {
    const location = normalizeLocation(JSON.parse(read(KEYS.location) ?? 'null'))
    if (!location) {
      return null
    }
    return isChineseBrowser()
      ? location.region === 'CN' && location.province
        ? location
        : null
      : { region: location.region }
  } catch {
    return null
  }
}

/** 未保存过时跟随系统 */
const initialThemePreference = (): ThemePreference => {
  const saved = read(KEYS.themePreference)
  return saved === 'light' || saved === 'dark' ? saved : 'system'
}

/** 未保存过时使用服务端默认音色 stella（海星） */
const initialTtsVoice = (): TtsVoice => (read(KEYS.ttsVoice) === 'tide' ? 'tide' : 'stella')

const initialProfiles = loadProfiles()

const getActiveFrom = (
  profiles: ApiProfile[],
  activeProfileId: string | null
): ApiProfile | null => profiles.find((profile) => profile.id === activeProfileId) ?? null

export const useSettings = create<Settings>(() => ({
  profiles: initialProfiles.profiles,
  activeProfileId: initialProfiles.activeId,
  locale: initialLocale(),
  location: initialLocation(),
  themePreference: initialThemePreference(),
  ttsVoice: initialTtsVoice(),
  thinking: read(KEYS.thinking) === 'true',
  search: read(KEYS.search) === 'true',
  siderCollapsed: read(KEYS.siderCollapsed) === 'true',
}))

/** 提交一次配置变更：落盘新键 + 同步 store 切片 */
const commitProfiles = (state: ApiProfilesState) => {
  saveProfiles(state)
  useSettings.setState({ profiles: state.profiles, activeProfileId: state.activeId })
}

const currentProfilesState = (): ApiProfilesState => {
  const { profiles, activeProfileId } = useSettings.getState()
  return { version: 1, profiles, activeId: activeProfileId }
}

/** 未配置态的兜底配置：直连内置地址、空凭据、默认模型。 */
const UNCONFIGURED_CONFIG = (): RequestConfig =>
  Object.freeze({
    profileId: null,
    baseUrl: __API_ORIGIN__,
    kind: 'direct' as const,
    apiKey: '',
    providerId: null,
    model: DEFAULT_MODEL,
  })

/** 当前配置；未配置态为 null。 */
export const getActiveProfile = (): ApiProfile | null => {
  const { profiles, activeProfileId } = useSettings.getState()
  return getActiveFrom(profiles, activeProfileId)
}

/**
 * 取一次请求的不可变快照。**只在发起用户动作那一刻调用一次**，
 * 之后流式与重试全程复用同一份，切换配置 / 模型不影响进行中的生成。
 */
export const getRequestConfig = (): RequestConfig => {
  const profile = getActiveProfile()
  return profile ? toRequestConfig(profile) : UNCONFIGURED_CONFIG()
}

/** 当前配置存在且 apiKey 非空才允许发请求。 */
export const hasUsableProfile = (): boolean => {
  const profile = getActiveProfile()
  return profile !== null && profile.apiKey.trim().length > 0
}

export const addApiProfile = (input: ApiProfileInput): void => {
  commitProfiles(createProfile(input, currentProfilesState()))
}

export const updateApiProfile = (id: string, input: ApiProfileInput): void => {
  commitProfiles(updateProfile(id, input, currentProfilesState()))
}

/** 删除配置；同时清理该配置在内存中的模型列表缓存（U5）。 */
export const removeApiProfile = (id: string): void => {
  commitProfiles(removeProfile(id, currentProfilesState()))
  clearModelCache(id)
}

export const setActiveApiProfile = (id: string): void => {
  commitProfiles(setActiveProfile(id, currentProfilesState()))
}

/** 设置当前配置的模型名；空串表示回落到 DEFAULT_MODEL。 */
export const setActiveModel = (model: string): void => {
  const { profiles, activeProfileId } = useSettings.getState()
  const active = getActiveFrom(profiles, activeProfileId)
  if (!active) {
    return
  }
  commitProfiles(setProfileModel(active.id, model, currentProfilesState()))
}

export const setLocale = (locale: Locale) => {
  write(KEYS.locale, locale)
  useSettings.setState({ locale })
}

export const setLocation = (value: UserLocation | null) => {
  const location = normalizeLocation(value)
  write(KEYS.location, location ? JSON.stringify(location) : null)
  useSettings.setState({ location })
}

export const setThemePreference = (themePreference: ThemePreference) => {
  write(KEYS.themePreference, themePreference)
  useSettings.setState({ themePreference })
}

export const setTtsVoice = (ttsVoice: TtsVoice) => {
  write(KEYS.ttsVoice, ttsVoice)
  useSettings.setState({ ttsVoice })
}

export const setThinking = (thinking: boolean) => {
  write(KEYS.thinking, String(thinking))
  useSettings.setState({ thinking })
}

export const setSearch = (search: boolean) => {
  write(KEYS.search, String(search))
  useSettings.setState({ search })
}

export const setSiderCollapsed = (siderCollapsed: boolean) => {
  write(KEYS.siderCollapsed, String(siderCollapsed))
  useSettings.setState({ siderCollapsed })
}
