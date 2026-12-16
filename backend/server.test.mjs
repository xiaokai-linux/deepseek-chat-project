import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createApiServer } from './server.mjs'

let server
let origin
const requests = []

before(async () => {
  server = createApiServer({
    apiKey: 'server-only-key',
    appPassword: 'test-password',
    allowedOrigins: ['https://localhost'],
    fetchImpl: async (url, options) => {
      requests.push({ url: String(url), options })
      return new Response('event: message_stop\ndata: {}\n\n', {
        status: 200,
        headers: { 'content-type': 'text/event-stream' },
      })
    },
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  origin = `http://127.0.0.1:${address.port}`
})

after(async () => {
  await new Promise((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve()))
  )
})

test('requires the backend password and never contacts the upstream without it', async () => {
  const response = await fetch(`${origin}/models`)
  assert.equal(response.status, 401)
  assert.equal(requests.length, 0)
})

test('proxies authorized streaming requests with the server-side API key', async () => {
  const response = await fetch(`${origin}/anthropic/v1/messages`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-app-password': 'test-password',
      origin: 'https://localhost',
    },
    body: JSON.stringify({ model: 'deepseek-flash', stream: true }),
  })

  assert.equal(response.status, 200)
  assert.match(response.headers.get('content-type'), /text\/event-stream/)
  assert.equal(response.headers.get('access-control-allow-origin'), 'https://localhost')
  assert.match(await response.text(), /message_stop/)
  assert.equal(requests.length, 1)
  assert.equal(requests[0].options.headers.get('x-api-key'), 'server-only-key')
  assert.equal(requests[0].options.headers.has('x-app-password'), false)
})

test('verifies backend passwords without exposing them upstream', async () => {
  const response = await fetch(`${origin}/models`, {
    headers: { 'x-app-password': 'test-password' },
  })

  assert.equal(response.status, 200)
  assert.equal(requests[1].options.headers.get('authorization'), 'Bearer server-only-key')
  assert.equal(requests[1].options.headers.has('x-app-password'), false)
})

test('only exposes a minimal health response without upstream credentials', async () => {
  const response = await fetch(`${origin}/health`)
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { status: 'ok' })
})

// ---------- 多上游（x-provider-id + GET /providers）----------

const MULTI_PROVIDERS = [
  {
    id: 'alpha',
    name: 'Alpha Upstream',
    baseUrl: 'https://alpha.example.com',
    apiKey: 'alpha-secret-key',
    models: ['alpha-flash'],
  },
  {
    id: 'beta',
    name: 'Beta Upstream',
    baseUrl: 'https://beta.example.com',
    apiKey: 'beta-secret-key',
  },
]

const ALL_UPSTREAM_KEYS = ['alpha-secret-key', 'beta-secret-key']

/** 启动一个多上游网关实例，返回 origin 与关闭函数 */
const startMultiServer = async ({ providers = MULTI_PROVIDERS, defaultProviderId, fetchImpl }) => {
  const multiRequests = []
  const multiServer = createApiServer({
    appPassword: 'test-password',
    allowedOrigins: ['https://localhost'],
    providers,
    ...(defaultProviderId === undefined ? {} : { defaultProviderId }),
    fetchImpl:
      fetchImpl ??
      (async (url, options) => {
        multiRequests.push({ url: String(url), options })
        return new Response('event: message_stop\ndata: {}\n\n', {
          status: 200,
          headers: { 'content-type': 'text/event-stream' },
        })
      }),
  })
  await new Promise((resolve) => multiServer.listen(0, '127.0.0.1', resolve))
  const multiOrigin = `http://127.0.0.1:${multiServer.address().port}`
  return {
    origin: multiOrigin,
    requests: multiRequests,
    close: () =>
      new Promise((resolve, reject) =>
        multiServer.close((error) => (error ? reject(error) : resolve()))
      ),
  }
}

test('N1 routes to the upstream selected by x-provider-id', async () => {
  const multi = await startMultiServer({ defaultProviderId: 'beta' })
  try {
    const response = await fetch(`${multi.origin}/anthropic/v1/messages`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-app-password': 'test-password',
        'x-provider-id': 'alpha',
      },
      body: JSON.stringify({ model: 'deepseek-flash', stream: true }),
    })
    assert.equal(response.status, 200)
    await response.text()
    assert.equal(multi.requests.length, 1)
    assert.match(multi.requests[0].url, /^https:\/\/alpha\.example\.com\/anthropic\/v1\/messages/)
    assert.equal(multi.requests[0].options.headers.get('x-api-key'), 'alpha-secret-key')
    assert.equal(multi.requests[0].options.headers.has('x-app-password'), false)
    assert.equal(multi.requests[0].options.headers.has('x-provider-id'), false)
  } finally {
    await multi.close()
  }
})

test('N2 falls back to the default upstream when x-provider-id is absent', async () => {
  const multi = await startMultiServer({ defaultProviderId: 'beta' })
  try {
    const response = await fetch(`${multi.origin}/anthropic/v1/messages`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-app-password': 'test-password' },
      body: JSON.stringify({ model: 'deepseek-flash', stream: true }),
    })
    assert.equal(response.status, 200)
    await response.text()
    assert.equal(multi.requests.length, 1)
    assert.match(multi.requests[0].url, /^https:\/\/beta\.example\.com\//)
    assert.equal(multi.requests[0].options.headers.get('x-api-key'), 'beta-secret-key')
  } finally {
    await multi.close()
  }
})

test('N3 rejects an unknown x-provider-id without contacting any upstream', async () => {
  const multi = await startMultiServer({ defaultProviderId: 'beta' })
  try {
    for (const providerId of ['does-not-exist', 'bad id with spaces', 'x'.repeat(65)]) {
      const response = await fetch(`${multi.origin}/anthropic/v1/messages`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-app-password': 'test-password',
          'x-provider-id': providerId,
        },
        body: JSON.stringify({ model: 'deepseek-flash', stream: true }),
      })
      assert.equal(response.status, 400)
      const body = await response.text()
      assert.deepEqual(JSON.parse(body), { error: { message: 'Unknown provider id' } })
      for (const key of ALL_UPSTREAM_KEYS) {
        assert.equal(body.includes(key), false)
      }
    }
    assert.equal(multi.requests.length, 0)
  } finally {
    await multi.close()
  }
})

test('N4 requires the backend password for GET /providers and never leaks credentials', async () => {
  const multi = await startMultiServer({ defaultProviderId: 'beta' })
  try {
    const unauthorized = await fetch(`${multi.origin}/providers`)
    assert.equal(unauthorized.status, 401)
    assert.equal(multi.requests.length, 0)

    const response = await fetch(`${multi.origin}/providers`, {
      headers: { 'x-app-password': 'test-password' },
    })
    assert.equal(response.status, 200)
    const text = await response.text()
    assert.equal(multi.requests.length, 0)
    assert.deepEqual(JSON.parse(text), {
      providers: [
        { id: 'alpha', name: 'Alpha Upstream', models: ['alpha-flash'] },
        { id: 'beta', name: 'Beta Upstream' },
      ],
    })
    assert.equal(text.includes('apiKey'), false)
    assert.equal(text.includes('baseUrl'), false)
    for (const key of ALL_UPSTREAM_KEYS) {
      assert.equal(text.includes(key), false)
    }
    assert.equal(text.includes('alpha.example.com'), false)
    assert.equal(text.includes('beta.example.com'), false)
  } finally {
    await multi.close()
  }
})

test('N5 never forwards sensitive request headers upstream', async () => {
  const multi = await startMultiServer({ defaultProviderId: 'alpha' })
  try {
    const response = await fetch(`${multi.origin}/anthropic/v1/messages`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'anthropic-beta': 'files-api-2025-04-14',
        'x-app-password': 'test-password',
        'x-provider-id': 'beta',
      },
      body: JSON.stringify({ model: 'deepseek-flash', stream: true }),
    })
    assert.equal(response.status, 200)
    await response.text()
    const forwarded = multi.requests[0].options.headers
    assert.equal(forwarded.has('x-app-password'), false)
    assert.equal(forwarded.has('x-provider-id'), false)
    assert.equal(forwarded.get('content-type'), 'application/json')
    assert.equal(forwarded.get('anthropic-beta'), 'files-api-2025-04-14')
  } finally {
    await multi.close()
  }
})

test('N6 allows x-provider-id in OPTIONS preflight', async () => {
  const multi = await startMultiServer({ defaultProviderId: 'alpha' })
  try {
    const response = await fetch(`${multi.origin}/anthropic/v1/messages`, {
      method: 'OPTIONS',
      headers: { origin: 'https://localhost' },
    })
    assert.equal(response.status, 204)
    assert.match(response.headers.get('access-control-allow-headers'), /x-provider-id/)
    assert.equal(multi.requests.length, 0)
  } finally {
    await multi.close()
  }
})

test('N7 uses the selected upstream key for GET /models', async () => {
  const multi = await startMultiServer({ defaultProviderId: 'alpha' })
  try {
    const response = await fetch(`${multi.origin}/models`, {
      headers: { 'x-app-password': 'test-password', 'x-provider-id': 'beta' },
    })
    assert.equal(response.status, 200)
    await response.text()
    assert.equal(multi.requests.length, 1)
    assert.match(multi.requests[0].url, /^https:\/\/beta\.example\.com\/models/)
    assert.equal(multi.requests[0].options.headers.get('authorization'), 'Bearer beta-secret-key')
    assert.equal(multi.requests[0].options.headers.has('x-api-key'), false)
  } finally {
    await multi.close()
  }
})

test('N8 returns 502 without leaking credentials when the upstream is unreachable', async () => {
  const logged = []
  const originalError = console.error
  console.error = (...args) => {
    logged.push(args)
  }
  const multi = await startMultiServer({
    defaultProviderId: 'alpha',
    fetchImpl: async () => {
      throw new Error('connect ECONNREFUSED 10.0.0.1:443')
    },
  })
  try {
    const response = await fetch(`${multi.origin}/anthropic/v1/messages`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-app-password': 'test-password',
        'x-provider-id': 'alpha',
      },
      body: JSON.stringify({ model: 'deepseek-flash', stream: true }),
    })
    assert.equal(response.status, 502)
    const body = await response.text()
    assert.deepEqual(JSON.parse(body), {
      error: { message: 'Unable to reach the upstream API' },
    })
    for (const key of ALL_UPSTREAM_KEYS) {
      assert.equal(body.includes(key), false)
    }
    const logText = JSON.stringify(logged)
    assert.match(logText, /upstream request failed/)
    assert.match(logText, /alpha/)
    for (const key of ALL_UPSTREAM_KEYS) {
      assert.equal(logText.includes(key), false)
    }
  } finally {
    console.error = originalError
    await multi.close()
  }
})

test('N9 rejects an invalid providers configuration without echoing secrets', () => {
  const invalidConfigs = [
    [],
    [{ id: 'bad id', baseUrl: 'https://a.example.com', apiKey: 'secret-key-value' }],
    [
      { id: 'a', baseUrl: 'https://a.example.com', apiKey: 'secret-key-value' },
      { id: 'a', baseUrl: 'https://b.example.com', apiKey: 'secret-key-value' },
    ],
    [{ id: 'a', baseUrl: 'ftp://a.example.com', apiKey: 'secret-key-value' }],
    [{ id: 'a', baseUrl: 'http://a.example.com', apiKey: 'secret-key-value' }],
    [{ id: 'a', baseUrl: 'not-a-url', apiKey: 'secret-key-value' }],
    [{ id: 'a', baseUrl: 'https://a.example.com', apiKey: '' }],
    [{ id: 'a', baseUrl: 'https://a.example.com', apiKey: 'secret-key-value', models: [1] }],
  ]
  for (const providers of invalidConfigs) {
    assert.throws(
      () => createApiServer({ appPassword: 'test-password', providers }),
      (error) => {
        assert.match(error.message, /invalid PROVIDERS configuration/)
        assert.equal(error.message.includes('secret-key-value'), false)
        return true
      }
    )
  }
  // default 指向不存在的 id 必须启动报错，而不是静默回落
  assert.throws(
    () =>
      createApiServer({
        appPassword: 'test-password',
        providers: MULTI_PROVIDERS,
        defaultProviderId: 'missing',
      }),
    (error) => {
      assert.match(error.message, /invalid PROVIDERS configuration: default/)
      for (const key of ALL_UPSTREAM_KEYS) {
        assert.equal(error.message.includes(key), false)
      }
      return true
    }
  )
})

test('N10 keeps a minimal health response with multiple upstreams', async () => {
  const multi = await startMultiServer({ defaultProviderId: 'beta' })
  try {
    const response = await fetch(`${multi.origin}/health`)
    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), { status: 'ok' })
    assert.equal(multi.requests.length, 0)
  } finally {
    await multi.close()
  }
})
