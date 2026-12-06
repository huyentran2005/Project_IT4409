import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'
import ts from 'typescript'

async function loadClient(fetch, globals = {}, entry = 'apiClient') {
  const stored = new Map([
    ['taskflow-token', 'legacy-access'],
    ['taskflow-refresh-token', 'legacy-refresh'],
    ['taskflow-authenticated', 'true'],
  ])
  const context = vm.createContext({
    ...globals, fetch, Headers, localStorage: {
      removeItem: (key) => stored.delete(key),
      getItem: (key) => stored.get(key) ?? null,
      setItem: () => { throw new Error('Tokens must not be persisted') },
    },
  })
  const modules = new Map()
  async function load(url) {
    if (modules.has(url.href)) return modules.get(url.href)
    const source = readFileSync(url, 'utf8')
    const { outputText } = ts.transpileModule(source, {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
    })
    const module = new vm.SourceTextModule(outputText, {
      context, identifier: url.href,
      initializeImportMeta: (meta) => { meta.env = { VITE_API_URL: 'https://api.example.com' } },
    })
    modules.set(url.href, module)
    await module.link((specifier, importer) => load(new URL(`${specifier}.ts`, importer.identifier)))
    return module
  }
  const client = await load(new URL(`../src/services/${entry}.ts`, import.meta.url))
  await client.evaluate()
  const tokenStore = modules.get(new URL('../src/services/tokenStore.ts', import.meta.url).href)
  return { client: client.namespace, tokens: tokenStore.namespace, stored }
}

const session = { accessToken: 'memory-access', user: { id: 'test-user' } }
const json = (body, status = 200) => new Response(JSON.stringify(body), { status })

test('clears legacy storage and shares concurrent refresh calls', async () => {
  let calls = 0
  let resolve
  const env = await loadClient((url, options) => {
    calls++
    assert.equal(url, 'https://api.example.com/api/auth/refresh')
    assert.equal(options.credentials, 'include')
    assert.equal(options.method, 'POST')
    assert.equal(options.body, undefined)
    return new Promise((done) => { resolve = done })
  })
  assert.equal(env.stored.size, 0)
  const first = env.client.refreshBrowserSession()
  const second = env.client.refreshBrowserSession()
  assert.equal(first, second)
  resolve(json(session))
  await Promise.all([first, second])
  assert.equal(calls, 1)
  assert.equal(env.tokens.getAccessToken(), 'memory-access')
  assert.equal(env.stored.size, 0)
})

test('API retries with rotated access token after 401', async () => {
  const calls = []
  const env = await loadClient(async (url, options) => {
    calls.push({ url, credentials: options.credentials, authorization: options.headers?.get('Authorization') })
    if (url.endsWith('/refresh')) return json(session)
    return calls.length === 1 ? json({ detail: 'Expired' }, 401) : json({ ok: true })
  })
  env.tokens.setAccessToken('expired-access')
  await env.client.apiRequest('/api/projects')
  assert.equal(calls.length, 3)
  assert.equal(calls[0].authorization, 'Bearer expired-access')
  assert.equal(calls[2].authorization, 'Bearer memory-access')
  assert.ok(calls.every(({ credentials }) => credentials === 'include'))
})

test('failed refresh clears memory token and rejects session restoration', async () => {
  const env = await loadClient(async () => json({ detail: 'Revoked' }, 401))
  env.tokens.setAccessToken('old-access')
  await assert.rejects(env.client.refreshBrowserSession(), { status: 401, message: 'Revoked' })
  assert.equal(env.tokens.getAccessToken(), null)
})

test('invalid password does not trigger refresh', async () => {
  let calls = 0
  const env = await loadClient(async () => { calls++; return json({ detail: 'Invalid credentials' }, 401) })
  await assert.rejects(env.client.apiRequest('/api/auth/login', { method: 'POST' }), { status: 401 })
  assert.equal(calls, 1)
})

test('profile requests refresh expired access tokens and retry only once', async () => {
  let calls = 0
  const env = await loadClient(async (url) => {
    calls++
    return url.endsWith('/refresh') ? json(session) : json({ detail: 'Still unauthorized' }, 401)
  })
  env.tokens.setAccessToken('expired-access')
  await assert.rejects(env.client.apiRequest('/api/auth/me'), { status: 401 })
  assert.equal(calls, 3)
})

test('late 401 uses an already rotated token without another refresh', async () => {
  let calls = 0
  let env
  env = await loadClient(async (_url, options) => {
    calls++
    if (calls === 1) {
      env.tokens.setAccessToken('rotated-by-another-request')
      return json({ detail: 'Expired' }, 401)
    }
    assert.equal(options.headers.get('Authorization'), 'Bearer rotated-by-another-request')
    return json({ ok: true })
  })
  env.tokens.setAccessToken('expired-access')
  await env.client.apiRequest('/api/projects')
  assert.equal(calls, 2)
})


test('two tabs serialize refresh using the shared browser lock', async () => {
  let queue = Promise.resolve()
  const navigator = { locks: { request: (_name, action) => {
    const result = queue.then(action)
    queue = result.catch(() => {})
    return result
  } } }
  let active = 0
  let cookie = 0
  const fetch = async () => {
    assert.equal(active++, 0)
    const sentCookie = cookie
    await new Promise((resolve) => setTimeout(resolve, 10))
    assert.equal(sentCookie, cookie)
    cookie++
    active--
    return json(session)
  }
  const a = await loadClient(fetch, { navigator })
  const b = await loadClient(fetch, { navigator })
  await Promise.all([a.client.refreshBrowserSession(), b.client.refreshBrowserSession()])
  assert.equal(cookie, 2)
})

async function realtimeFixture(fetch) {
  const sockets = []
  class WebSocket {
    constructor() { sockets.push(this) }
    send() {}
    close() {}
  }
  const env = await loadClient(fetch, {
    WebSocket, URL, location: { href: 'https://app.example.com' },
    window: { setTimeout, clearTimeout },
  }, 'realtime')
  env.tokens.setAccessToken('expired')
  const stop = env.client.connectRealtime('project', () => {})
  return { ...env, sockets, stop }
}

test('expired websocket refreshes and reconnects; stops if fresh token is rejected', async () => {
  let calls = 0
  const env = await realtimeFixture(async () => { calls++; return json(session) })
  await env.sockets[0].onclose({ code: 4401 })
  assert.equal(calls, 1)
  assert.equal(env.sockets.length, 2)
  await env.sockets[1].onclose({ code: 4401 })
  assert.equal(calls, 1)
  assert.equal(env.sockets.length, 2)
  env.stop()
})

test('revoked websocket session does not reconnect', async () => {
  const env = await realtimeFixture(async () => json({ detail: 'Revoked' }, 401))
  await env.sockets[0].onclose({ code: 4401 })
  assert.equal(env.sockets.length, 1)
  env.stop()
})

test('unmount during refresh does not reopen websocket', async () => {
  let finish
  const env = await realtimeFixture(() => new Promise((resolve) => { finish = resolve }))
  const closing = env.sockets[0].onclose({ code: 4401 })
  env.stop()
  finish(json(session))
  await closing
  assert.equal(env.sockets.length, 1)
})

test('refresh rejection notifies UI and clears stored user', async () => {
  for (const status of [401, 403]) {
    const env = await loadClient(async () => json({ detail: 'Session invalid' }, status))
    env.tokens.setAccessToken('old-access')
    env.stored.set('taskflow-current-user', 'old-user')
    let notified = 0
    const unsubscribe = env.tokens.onSessionExpired(() => { notified++ })
    await assert.rejects(env.client.refreshBrowserSession(), { status })
    assert.equal(notified, 1)
    assert.equal(env.tokens.getAccessToken(), null)
    assert.equal(env.stored.has('taskflow-current-user'), false)
    unsubscribe()
    env.tokens.expireSession()
    assert.equal(notified, 1)
  }
})

test('network and server failures do not expire the session', async () => {
  for (const fetch of [
    async () => json({ detail: 'Unavailable' }, 503),
    async () => { throw new TypeError('Failed to fetch') },
  ]) {
    const env = await loadClient(fetch)
    env.tokens.setAccessToken('existing-access')
    let notified = 0
    env.tokens.onSessionExpired(() => { notified++ })
    await assert.rejects(env.client.refreshBrowserSession())
    assert.equal(notified, 0)
    assert.equal(env.tokens.getAccessToken(), 'existing-access')
  }
})
