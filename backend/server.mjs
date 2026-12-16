import { timingSafeEqual } from 'node:crypto'
import { existsSync } from 'node:fs'
import { createServer } from 'node:http'
import { Readable } from 'node:stream'
import { resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const allowedRoutes = [
  ['GET', /^\/models$/],
  ['GET', /^\/providers$/],
  ['POST', /^\/anthropic\/v1\/messages$/],
  ['POST', /^\/anthropic\/v1\/files$/],
  ['DELETE', /^\/anthropic\/v1\/files\/[A-Za-z0-9_-]+$/],
  ['POST', /^\/v1\/tools\/(?:asr|tts)$/],
]

const responseHeaders = ['content-type', 'cache-control', 'anthropic-request-id']

/** 上游 id 只允许字母、数字、下划线与连字符，长度 1–64 */
const PROVIDER_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/
/** 允许使用明文 HTTP 的本机主机名 */
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1'])

const json = (response, status, value) => {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
  response.end(JSON.stringify(value))
}

const matchesPassword = (provided, expected) => {
  if (typeof provided !== 'string') {
    return false
  }
  const left = Buffer.from(provided)
  const right = Buffer.from(expected)
  return left.length === right.length && timingSafeEqual(left, right)
}

/** 配置错误只写字段路径，绝不包含 apiKey 等任何取值 */
const invalidProviders = (field) =>
  new Error(`[api-gateway] invalid PROVIDERS configuration: ${field}`)

const parseBaseUrl = (value, field) => {
  if (typeof value !== 'string' || value.trim() === '') {
    throw invalidProviders(field)
  }
  let url
  try {
    url = new URL(value)
  } catch {
    throw invalidProviders(field)
  }
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && LOCAL_HOSTS.has(url.hostname))) {
    throw invalidProviders(field)
  }
  return url
}

/**
 * 启动时校验上游配置，任何不合规都立即抛错（fail fast）。
 * 返回按 id 索引的映射与默认上游；默认上游优先取 default 指定的 id，否则取第一项。
 */
const normalizeProviders = (providers, defaultProviderId) => {
  if (!Array.isArray(providers) || providers.length === 0) {
    throw invalidProviders('providers')
  }
  const seen = new Set()
  const list = providers.map((provider, index) => {
    const field = `providers[${index}]`
    if (typeof provider !== 'object' || provider === null || Array.isArray(provider)) {
      throw invalidProviders(field)
    }
    const { id, name, baseUrl, apiKey, models } = provider
    if (typeof id !== 'string' || !PROVIDER_ID_PATTERN.test(id)) {
      throw invalidProviders(`${field}.id`)
    }
    if (seen.has(id)) {
      throw invalidProviders(`${field}.id`)
    }
    seen.add(id)
    if (name !== undefined && typeof name !== 'string') {
      throw invalidProviders(`${field}.name`)
    }
    if (typeof apiKey !== 'string' || apiKey === '') {
      throw invalidProviders(`${field}.apiKey`)
    }
    const origin = parseBaseUrl(baseUrl, `${field}.baseUrl`)
    let modelList
    if (models !== undefined) {
      if (!Array.isArray(models) || models.some((model) => typeof model !== 'string')) {
        throw invalidProviders(`${field}.models`)
      }
      modelList = [...models]
    }
    return {
      id,
      name: typeof name === 'string' && name.trim() !== '' ? name : id,
      baseUrl: origin,
      apiKey,
      ...(modelList === undefined ? {} : { models: modelList }),
    }
  })

  let defaultProvider = list[0]
  if (defaultProviderId !== undefined && defaultProviderId !== null) {
    if (typeof defaultProviderId !== 'string' || !PROVIDER_ID_PATTERN.test(defaultProviderId)) {
      throw invalidProviders('default')
    }
    const matched = list.find((provider) => provider.id === defaultProviderId)
    if (!matched) {
      // 指定了不存在的 id 直接启动失败，绝不静默回落到其他上游（避免用错凭据计费）
      throw invalidProviders('default')
    }
    defaultProvider = matched
  }

  return {
    providers: list,
    byId: new Map(list.map((provider) => [provider.id, provider])),
    defaultProvider,
  }
}

/** 解析 PROVIDERS 环境变量（JSON 字符串）；顶层结构不合规时启动报错 */
export const parseProvidersConfig = (value) => {
  let parsed
  try {
    parsed = JSON.parse(value)
  } catch {
    throw invalidProviders('<root>')
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw invalidProviders('<root>')
  }
  if (parsed.providers === undefined) {
    throw invalidProviders('providers')
  }
  return { providers: parsed.providers, defaultProviderId: parsed.default }
}

export const createApiServer = ({
  apiKey,
  appPassword,
  apiOrigin = 'https://api.deepseek.com',
  allowedOrigins = ['https://localhost', 'capacitor://localhost', 'http://localhost:8090'],
  fetchImpl = fetch,
  providers: providerList,
  defaultProviderId,
}) => {
  if (!appPassword || (providerList === undefined && !apiKey)) {
    throw new Error('DEEPSEEK_API_KEY and APP_PASSWORD must be configured.')
  }

  const trustedOrigins = new Set(allowedOrigins)
  // 未传 providers 时退化为单上游，行为与改动前逐字节一致
  const { providers, byId, defaultProvider } = normalizeProviders(
    providerList ?? [{ id: 'default', name: 'Default', baseUrl: apiOrigin, apiKey }],
    defaultProviderId
  )

  /** 缺省用默认上游；命中用该上游；未知或格式非法返回 null（由调用方回 400） */
  const resolveProvider = (requestedId) => {
    if (requestedId === undefined) {
      return defaultProvider
    }
    if (typeof requestedId !== 'string' || !PROVIDER_ID_PATTERN.test(requestedId)) {
      return null
    }
    return byId.get(requestedId) ?? null
  }

  return createServer(async (request, response) => {
    const origin = request.headers.origin
    if (origin && trustedOrigins.has(origin)) {
      response.setHeader('Access-Control-Allow-Origin', origin)
      response.setHeader('Vary', 'Origin')
    }

    if (request.method === 'OPTIONS') {
      response.writeHead(204, {
        'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
        'Access-Control-Allow-Headers':
          'accept, authorization, content-type, anthropic-beta, x-app-password, x-provider-id',
        'Access-Control-Max-Age': '600',
      })
      response.end()
      return
    }

    const requestUrl = new URL(request.url ?? '/', 'http://localhost')
    if (request.method === 'GET' && requestUrl.pathname === '/health') {
      json(response, 200, { status: 'ok' })
      return
    }

    if (
      !allowedRoutes.some(
        ([method, path]) => method === request.method && path.test(requestUrl.pathname)
      )
    ) {
      json(response, 404, { error: { message: 'Not found' } })
      return
    }

    if (!matchesPassword(request.headers['x-app-password'], appPassword)) {
      json(response, 401, { error: { message: 'Invalid backend access password' } })
      return
    }

    // 上游清单只回 id / name / models，绝不含 apiKey 与 baseUrl；不联系任何上游
    if (request.method === 'GET' && requestUrl.pathname === '/providers') {
      json(response, 200, {
        providers: providers.map(({ id, name, models }) =>
          models === undefined ? { id, name } : { id, name, models }
        ),
      })
      return
    }

    const provider = resolveProvider(request.headers['x-provider-id'])
    if (!provider) {
      // 未知上游 id 直接拒绝，不静默回落，避免用错凭据计费
      json(response, 400, { error: { message: 'Unknown provider id' } })
      return
    }

    const headers = new Headers()
    headers.set('x-api-key', provider.apiKey)
    for (const name of ['accept', 'content-type', 'anthropic-beta']) {
      const value = request.headers[name]
      if (typeof value === 'string') {
        headers.set(name, value)
      }
    }
    if (requestUrl.pathname === '/models') {
      headers.delete('x-api-key')
      headers.set('authorization', `Bearer ${provider.apiKey}`)
    }

    const hasBody = request.method !== 'GET' && request.method !== 'HEAD'
    try {
      const upstream = await fetchImpl(
        new URL(requestUrl.pathname + requestUrl.search, provider.baseUrl),
        {
          method: request.method,
          headers,
          ...(hasBody ? { body: Readable.toWeb(request), duplex: 'half' } : {}),
        }
      )
      const forwardedHeaders = {}
      for (const name of responseHeaders) {
        const value = upstream.headers.get(name)
        if (value) {
          forwardedHeaders[name] = value
        }
      }
      response.writeHead(upstream.status, forwardedHeaders)
      if (upstream.body) {
        Readable.fromWeb(upstream.body).pipe(response)
      } else {
        response.end()
      }
    } catch (error) {
      // 只记录上游 id 与错误信息，绝不打印整个 error 对象、请求头或任何凭据
      console.error('[api-gateway] upstream request failed', {
        provider: provider.id,
        message: error instanceof Error ? error.message : String(error),
      })
      json(response, 502, { error: { message: 'Unable to reach the upstream API' } })
    }
  })
}

const parseOrigins = (value) =>
  value
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean)

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const envFile = fileURLToPath(new URL('./.env', import.meta.url))
  if (existsSync(envFile)) {
    process.loadEnvFile(envFile)
  }
  const port = Number(process.env.PORT ?? 3000)
  const providersConfig = process.env.PROVIDERS
    ? parseProvidersConfig(process.env.PROVIDERS)
    : undefined
  const server = createApiServer({
    ...(providersConfig === undefined ? {} : { providers: providersConfig.providers }),
    ...(providersConfig === undefined
      ? {}
      : { defaultProviderId: providersConfig.defaultProviderId }),
    apiKey: process.env.DEEPSEEK_API_KEY,
    appPassword: process.env.APP_PASSWORD,
    apiOrigin: process.env.DEEPSEEK_API_ORIGIN ?? 'https://api.deepseek.com',
    allowedOrigins: [
      'https://localhost',
      'capacitor://localhost',
      'http://localhost:8090',
      ...parseOrigins(process.env.APP_ORIGINS ?? ''),
    ],
  })
  server.listen(port, '0.0.0.0', () => {
    console.log(`[api-gateway] listening on port ${port}`)
  })
}
