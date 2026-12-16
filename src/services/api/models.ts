import type { RequestConfig } from '../apiProfiles.js'
import { ApiError, apiAuthHeaders, request } from './client.js'
import { setCachedModels } from './bridge.js'
import { DEFAULT_MODEL, FALLBACK_MODELS } from './types.js'

export { DEFAULT_MODEL, FALLBACK_MODELS }
export { clearModelCache, getCachedModels } from './bridge.js'
export type { KnownChatModel } from './types.js'

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null

const collectId = (item: unknown, target: string[]) => {
  if (typeof item === 'string') {
    if (item.trim()) {
      target.push(item.trim())
    }
    return
  }
  if (isRecord(item) && typeof item.id === 'string' && item.id.trim()) {
    target.push(item.id.trim())
  }
}

/**
 * 解析 /models 响应。契约是 `{ data: [{ id }] }`，同时容错顶层数组、
 * `{ data: string[] }`、`{ models: [...] }`；过滤非字符串与空串，去重并保序。
 */
export const parseModelList = (payload: unknown): string[] => {
  const raw: string[] = []
  if (Array.isArray(payload)) {
    payload.forEach((item) => collectId(item, raw))
  } else if (isRecord(payload)) {
    const list = Array.isArray(payload.data)
      ? payload.data
      : Array.isArray(payload.models)
        ? payload.models
        : null
    if (!list) {
      return []
    }
    list.forEach((item) => collectId(item, raw))
  }
  return [...new Set(raw)]
}

/**
 * 拉取当前配置的模型列表：GET {baseUrl}/models。
 * 解析失败或结果为空一律抛 ApiError('protocol')，由调用方走「手动输入模型名」兜底。
 */
export const fetchModels = async (
  config: RequestConfig,
  signal?: AbortSignal
): Promise<string[]> => {
  const response = await request(`${config.baseUrl}/models`, {
    method: 'GET',
    headers: apiAuthHeaders(config),
    signal,
  })
  let payload: unknown
  try {
    payload = await response.json()
  } catch {
    throw new ApiError('protocol', 'The model list response is not valid JSON')
  }
  const models = parseModelList(payload)
  if (models.length === 0) {
    throw new ApiError('protocol', 'The model list response contains no models')
  }
  setCachedModels(config.profileId, models)
  return models
}
