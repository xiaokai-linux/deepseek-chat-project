import { timingSafeEqual } from 'node:crypto'
import { existsSync } from 'node:fs'
import { createServer } from 'node:http'
import { Readable } from 'node:stream'
import { resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const allowedRoutes = [
  ['GET', /^\/models$/],
  ['POST', /^\/anthropic\/v1\/messages$/],
  ['POST', /^\/anthropic\/v1\/files$/],
  ['DELETE', /^\/anthropic\/v1\/files\/[A-Za-z0-9_-]+$/],
  ['POST', /^\/v1\/tools\/(?:asr|tts)$/],
]

const responseHeaders = ['content-type', 'cache-control', 'anthropic-request-id']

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

export const createApiServer = ({
  apiKey,
  appPassword,
  apiOrigin = 'https://api.deepseek.com',
  allowedOrigins = ['https://localhost', 'capacitor://localhost', 'http://localhost:8090'],
  fetchImpl = fetch,
}) => {
  if (!apiKey || !appPassword) {
    throw new Error('DEEPSEEK_API_KEY and APP_PASSWORD must be configured.')
  }

  const trustedOrigins = new Set(allowedOrigins)
  const upstreamOrigin = new URL(apiOrigin)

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
          'accept, authorization, content-type, anthropic-beta, x-app-password',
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

    const headers = new Headers()
    headers.set('x-api-key', apiKey)
    for (const name of ['accept', 'content-type', 'anthropic-beta']) {
      const value = request.headers[name]
      if (typeof value === 'string') {
        headers.set(name, value)
      }
    }
    if (requestUrl.pathname === '/models') {
      headers.delete('x-api-key')
      headers.set('authorization', `Bearer ${apiKey}`)
    }

    const hasBody = request.method !== 'GET' && request.method !== 'HEAD'
    try {
      const upstream = await fetchImpl(
        new URL(requestUrl.pathname + requestUrl.search, upstreamOrigin),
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
      console.error('[api-gateway] upstream request failed', error)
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
  const server = createApiServer({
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
