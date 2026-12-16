/**
 * 传输层与设置层之间的零依赖桥接模块。
 * settings.ts 需要调用传输层的模型缓存清理能力，而传输层又不得 import settings.ts
 * （结构性保证请求链路不读全局），这里只持有内存缓存，任何一方 import 都不会形成依赖环。
 */

// ---------- 模型列表内存缓存（不落 localStorage） ----------

export type CachedModels = { models: string[]; fetchedAt: number }

const modelCache = new Map<string, CachedModels>()

const cacheKey = (profileId: string | null) => profileId ?? '__unconfigured__'

export const setCachedModels = (profileId: string | null, models: string[]): void => {
  modelCache.set(cacheKey(profileId), { models, fetchedAt: Date.now() })
}

/** 读取某配置的内存缓存；未缓存时返回 null。 */
export const getCachedModels = (profileId: string | null): string[] | null =>
  modelCache.get(cacheKey(profileId))?.models ?? null

/** 清理模型缓存：传 profileId 只清该配置，不传清全部。 */
export const clearModelCache = (profileId?: string | null): void => {
  if (profileId === undefined) {
    modelCache.clear()
    return
  }
  modelCache.delete(cacheKey(profileId))
}
