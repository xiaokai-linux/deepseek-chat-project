import type { TranslationMessage } from '../i18n/index.js'
import { DEFAULT_MODEL } from './api/types.js'
import {
  clearApiProfilesFromLocalStorage,
  getHydratedApiProfiles,
  isAndroidApp,
  persistApiProfiles,
  reportDeviceStorageError,
} from './localDeviceStorage.js'

/** 配置类别：direct 直连上游；gateway 走自建网关（x-app-password + 可选 x-provider-id）。 */
export type ApiProfileKind = 'direct' | 'gateway'

/** 持久化的一条 API 配置；Android 会将配置副本保存在应用私有目录中。 */
export type ApiProfile = {
  id: string
  /** 列表内唯一、非空。迁移生成的默认配置名为 'Default'（与语言无关的标识，不属于界面文案）。 */
  name: string
  /** 规范化后的 origin：无尾部斜杠。direct 的迁移默认配置为 __API_ORIGIN__。 */
  baseUrl: string
  kind: ApiProfileKind
  apiKey: string
  /** 空串表示未选择，请求时由 toRequestConfig 兜底为 DEFAULT_MODEL。 */
  model: string
  /** 仅 kind==='gateway' 有意义；空串/缺省表示使用网关默认上游。 */
  providerId?: string
  note?: string
  createdAt: number
  updatedAt: number
}

export type ApiProfilesState = { version: 1; profiles: ApiProfile[]; activeId: string | null }

/** 发起请求那一刻的不可变快照；流式与重试全程复用同一份。 */
export type RequestConfig = {
  profileId: string | null
  baseUrl: string
  kind: ApiProfileKind
  apiKey: string
  providerId: string | null
  /** 永不为空：profile.model 为空时兜底 DEFAULT_MODEL。 */
  model: string
}

/** 新增 / 编辑配置时的表单输入。 */
export type ApiProfileInput = {
  name: string
  baseUrl: string
  kind: ApiProfileKind
  apiKey: string
  providerId?: string
  note?: string
  model?: string
}

export const PROFILES_STORAGE_KEY = 'chat-demo:api-profiles'
export const LEGACY_KEYS = { apiKey: 'chat-demo:api-key', serverUrl: 'chat-demo:server-url' } as const

/** 迁移生成的默认配置名：用户数据而非界面文案，与语言无关。 */
const DEFAULT_PROFILE_NAME = 'Default'

const readItem = (key: string): string | null => {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

const writeItem = (key: string, value: string): boolean => {
  try {
    localStorage.setItem(key, value)
    return true
  } catch {
    // 调用方会记录存储失败，避免把持久化失败伪装成保存成功。
    return false
  }
}

/**
 * 规范化 Base URL：trim → 去尾部斜杠 → 协议校验。
 * 仅允许 https:，或主机为 localhost / 127.0.0.1 的 http:；不合规返回空串。
 */
export const normalizeBaseUrl = (value: string): string => {
  const normalized = value.trim().replace(/\/+$/, '')
  if (!normalized) {
    return ''
  }
  try {
    const url = new URL(normalized)
    if (
      url.protocol !== 'https:' &&
      !(url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname))
    ) {
      return ''
    }
  } catch {
    return ''
  }
  return normalized
}

/**
 * 凭据规范化：
 * - 直连 API Key 去掉首尾空白和误粘贴的 "Bearer " 前缀；
 * - 自建网关密码保留首尾空格，仅去掉粘贴带入的首尾换行。
 */
export const normalizeCredential = (kind: ApiProfileKind, value: string): string =>
  kind === 'direct'
    ? value
        .trim()
        .replace(/^Bearer\s+/i, '')
        .trim()
    : value.replace(/^[\r\n]+|[\r\n]+$/g, '')

const isString = (value: unknown): value is string => typeof value === 'string'

const isProfile = (value: unknown): value is ApiProfile =>
  typeof value === 'object' &&
  value !== null &&
  isString((value as ApiProfile).id) &&
  isString((value as ApiProfile).name) &&
  isString((value as ApiProfile).baseUrl) &&
  isString((value as ApiProfile).apiKey) &&
  ((value as ApiProfile).kind === 'direct' || (value as ApiProfile).kind === 'gateway')

/** 新键内容是否结构合法；JSON 损坏或结构非法都视为「不存在」并走迁移路径。 */
const parseState = (raw: string | null): ApiProfilesState | null => {
  if (raw === null) {
    return null
  }
  try {
    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed !== 'object' || parsed === null) {
      return null
    }
    const { profiles, activeId } = parsed as Partial<ApiProfilesState>
    if (!Array.isArray(profiles) || !profiles.every(isProfile)) {
      return null
    }
    if (activeId !== null && !isString(activeId)) {
      return null
    }
    const normalized: ApiProfile[] = profiles.map((profile) => ({
      ...profile,
      model: isString(profile.model) ? profile.model : '',
      ...(isString(profile.providerId) ? { providerId: profile.providerId } : {}),
      ...(isString(profile.note) ? { note: profile.note } : {}),
      createdAt: typeof profile.createdAt === 'number' ? profile.createdAt : Date.now(),
      updatedAt: typeof profile.updatedAt === 'number' ? profile.updatedAt : Date.now(),
    }))
    const active = normalized.find((profile) => profile.id === activeId)
    return {
      version: 1,
      profiles: normalized,
      activeId: active ? active.id : (normalized[0]?.id ?? null),
    }
  } catch {
    return null
  }
}

const createId = () => `p_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`

/**
 * 从旧键从零构建单条配置（不是追加，重复执行也不会产生重复配置）。
 * 两个旧键都不存在时返回空列表，但调用方仍会写入新键（标记已迁移）。
 */
const migrateFromLegacy = (): ApiProfilesState => {
  const legacyServerUrl = readItem(LEGACY_KEYS.serverUrl)?.trim() ?? ''
  const legacyApiKey = readItem(LEGACY_KEYS.apiKey) ?? ''
  const now = Date.now()
  const build = (kind: ApiProfileKind, baseUrl: string, apiKey: string): ApiProfilesState => {
    const profile: ApiProfile = {
      id: createId(),
      name: DEFAULT_PROFILE_NAME,
      baseUrl,
      kind,
      apiKey,
      model: DEFAULT_MODEL,
      providerId: '',
      createdAt: now,
      updatedAt: now,
    }
    return { version: 1, profiles: [profile], activeId: profile.id }
  }
  if (legacyServerUrl) {
    // 旧版网关模式：apiKey 不落盘，升级后可能为空，由用户在设置中补输后端访问密码
    return build('gateway', normalizeBaseUrl(legacyServerUrl) || legacyServerUrl, legacyApiKey)
  }
  if (legacyApiKey) {
    return build('direct', __API_ORIGIN__, legacyApiKey)
  }
  return { version: 1, profiles: [], activeId: null }
}

export const saveProfiles = (state: ApiProfilesState): void => {
  const serialized = JSON.stringify(state)
  if (isAndroidApp()) {
    try {
      clearApiProfilesFromLocalStorage()
    } catch (error) {
      reportDeviceStorageError('clear API profiles from localStorage', error)
    }
  } else if (!writeItem(PROFILES_STORAGE_KEY, serialized)) {
    reportDeviceStorageError('save API profiles to localStorage', new Error('Storage write failed'))
  }
  void persistApiProfiles(serialized).catch((error: unknown) => {
    reportDeviceStorageError('save API profiles to device files', error)
    void import('../components/base/toastState.js').then(({ showToast }) =>
      showToast({ key: 'deviceApiConfigSaveFailed' })
    )
  })
}

/**
 * 读取配置状态。
 * 幂等：仅在新键不存在（或内容损坏）时迁移；迁移后必定写入新键（哪怕空列表），
 * 且不删除旧键 —— 迁移只执行一次，用户删除的配置不会在刷新后复活。
 */
export const loadProfiles = (): ApiProfilesState => {
  if (isAndroidApp()) {
    // Android 只以应用私有目录中的加密配置文件为准；首次没有文件时返回空配置，由首次配置页负责创建
    const stored = parseState(getHydratedApiProfiles())
    return stored ?? { version: 1, profiles: [], activeId: null }
  }
  const stored = parseState(readItem(PROFILES_STORAGE_KEY))
  if (stored) {
    return stored
  }
  const migrated = migrateFromLegacy()
  // 先构建完整 state 再一次 setItem，不存在「先删后写」的丢数窗口
  saveProfiles(migrated)
  return migrated
}

/**
 * 表单校验：通过返回 null，否则返回可翻译的错误文案。
 * excludeId 用于编辑时排除自身重名。
 */
export const validateProfileInput = (
  input: ApiProfileInput,
  state: ApiProfilesState,
  excludeId?: string
): TranslationMessage | null => {
  const name = input.name.trim()
  if (!name) {
    return { key: 'apiProfileNameRequired' }
  }
  if (state.profiles.some((profile) => profile.id !== excludeId && profile.name === name)) {
    return { key: 'apiProfileNameDuplicated' }
  }
  if (!normalizeBaseUrl(input.baseUrl)) {
    return { key: 'apiProfileBaseUrlInvalid' }
  }
  if (!input.apiKey.trim()) {
    return { key: 'apiProfileApiKeyRequired' }
  }
  return null
}

const toProfileFields = (input: ApiProfileInput, model: string) => ({
  name: input.name.trim(),
  baseUrl: normalizeBaseUrl(input.baseUrl),
  kind: input.kind,
  apiKey: normalizeCredential(input.kind, input.apiKey),
  model,
  providerId: (input.providerId ?? '').trim(),
  note: (input.note ?? '').trim(),
})

/** 新增配置并设为当前（列表按创建顺序追加，不排序）。 */
export const createProfile = (
  input: ApiProfileInput,
  state: ApiProfilesState
): ApiProfilesState => {
  const now = Date.now()
  const profile: ApiProfile = {
    id: createId(),
    ...toProfileFields(input, input.model?.trim() ?? ''),
    createdAt: now,
    updatedAt: now,
  }
  return { version: 1, profiles: [...state.profiles, profile], activeId: profile.id }
}

/** 更新指定配置；不改变当前配置。 */
export const updateProfile = (
  id: string,
  input: ApiProfileInput,
  state: ApiProfilesState
): ApiProfilesState => {
  const now = Date.now()
  return {
    version: 1,
    profiles: state.profiles.map((profile) =>
      profile.id === id
        ? {
            ...profile,
            ...toProfileFields(input, input.model?.trim() ?? profile.model),
            updatedAt: now,
          }
        : profile
    ),
    activeId: state.activeId,
  }
}

/** 删除配置；删除当前配置时 activeId 落到剩余第一项，列表空则为 null。 */
export const removeProfile = (id: string, state: ApiProfilesState): ApiProfilesState => {
  const profiles = state.profiles.filter((profile) => profile.id !== id)
  const activeId =
    state.activeId === id ? (profiles[0]?.id ?? null) : (state.activeId ?? profiles[0]?.id ?? null)
  return {
    version: 1,
    profiles,
    activeId: profiles.some((profile) => profile.id === activeId)
      ? activeId
      : (profiles[0]?.id ?? null),
  }
}

export const setActiveProfile = (id: string, state: ApiProfilesState): ApiProfilesState =>
  state.profiles.some((profile) => profile.id === id)
    ? { version: 1, profiles: state.profiles, activeId: id }
    : state

export const setProfileModel = (
  id: string,
  model: string,
  state: ApiProfilesState
): ApiProfilesState => ({
  version: 1,
  profiles: state.profiles.map((profile) =>
    profile.id === id ? { ...profile, model: model.trim(), updatedAt: Date.now() } : profile
  ),
  activeId: state.activeId,
})

/** 把持久化配置转成一次请求的不可变快照：model 永不为空，providerId 空串归一为 null。 */
export const toRequestConfig = (profile: ApiProfile): RequestConfig =>
  Object.freeze({
    profileId: profile.id,
    baseUrl: profile.baseUrl,
    kind: profile.kind,
    apiKey: profile.apiKey,
    providerId: profile.providerId ? profile.providerId : null,
    model: profile.model ? profile.model : DEFAULT_MODEL,
  })
