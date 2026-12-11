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
