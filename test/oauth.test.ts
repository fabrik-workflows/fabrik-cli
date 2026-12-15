import { mkdtempSync, rmSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readAuth, writeAuth } from '../src/config.js'
import { login } from '../src/oauth.js'
import { accessToken } from '../src/session.js'

/** A stand-in for Fabrik's OAuth server: discovery, DCR, an authorize that approves at once, and tokens. */
function fakeFabrik() {
  const calls = { register: 0, refresh: 0, exchange: [] as Record<string, string>[] }
  let origin = ''
  const server: Server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', origin)
    let body = ''
    for await (const c of req) body += c
    const send = (status: number, v: unknown) =>
      res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(v))
    if (url.pathname === '/.well-known/oauth-authorization-server')
      return send(200, {
        issuer: origin,
        authorization_endpoint: `${origin}/oauth/authorize`,
        token_endpoint: `${origin}/api/oauth/token`,
        registration_endpoint: `${origin}/api/oauth/register`,
        revocation_endpoint: `${origin}/api/oauth/revoke`,
      })
    if (url.pathname === '/api/oauth/register') {
      calls.register++
      return send(201, { client_id: 'fbc_test', ...JSON.parse(body) })
    }
    if (url.pathname === '/oauth/authorize') {
      const back = new URL(url.searchParams.get('redirect_uri')!)
      back.searchParams.set('code', 'fbk_code_1')
      back.searchParams.set('state', url.searchParams.get('state')!)
      back.searchParams.set('iss', origin)
      return res.writeHead(302, { location: back.toString() }).end()
    }
    if (url.pathname === '/api/oauth/token') {
      const p = Object.fromEntries(new URLSearchParams(body))
      if (p.grant_type === 'authorization_code') {
        calls.exchange.push(p)
        return send(200, { access_token: 'fbk_at_1', refresh_token: 'fbk_rt_1', expires_in: 3600 })
      }
      calls.refresh++
      await new Promise((r) => setTimeout(r, 50))
      const n = calls.refresh + 1
      return send(200, { access_token: `fbk_at_${n}`, refresh_token: `fbk_rt_${n}`, expires_in: 3600 })
    }
    res.writeHead(404).end()
  })
  return {
    calls,
    start: () =>
      new Promise<string>((r) =>
        server.listen(0, '127.0.0.1', () => {
          origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
          r(origin)
        }),
      ),
    stop: () => server.close(),
  }
}

let dir: string
const realFetch = globalThis.fetch

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'fabrik-cli-'))
  process.env.FABRIK_CONFIG_DIR = dir
  delete process.env.FABRIK_TOKEN
  // fbrk.cloud isn't reachable in tests, so login falls back to registering a client.
  vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) =>
    String(input).startsWith('https://fbrk.cloud/')
      ? Promise.reject(new Error('offline'))
      : realFetch(input, init),
  )
})

afterEach(() => {
  vi.restoreAllMocks()
  rmSync(dir, { recursive: true, force: true })
})

describe('login', () => {
  it('runs the loopback flow with PKCE and registers once', async () => {
    const fake = fakeFabrik()
    const host = await fake.start()
    const session = await login(host, {
      browser: false,
      // Plays the browser: follows the consent redirect back to the CLI's loopback server.
      onUrl: (url) => void realFetch(url),
    })
    expect(session.accessToken).toBe('fbk_at_1')
    expect(session.clientId).toBe('fbc_test')
    expect(fake.calls.register).toBe(1)
    const ex = fake.calls.exchange[0]!
    expect(ex.redirect_uri).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/callback$/)
    expect(ex.code_verifier).toBeTruthy()
    expect(readAuth().clients?.[host]).toBe('fbc_test')
    fake.stop()
  })
})

describe('accessToken', () => {
  it('refreshes once when parallel commands find an expired token', async () => {
    const fake = fakeFabrik()
    const host = await fake.start()
    writeAuth({
      hosts: {
        [host]: { clientId: 'fbc_test', accessToken: 'old', refreshToken: 'fbk_rt_old', expiresAt: Date.now() - 1 },
      },
    })
    const tokens = await Promise.all([1, 2, 3, 4].map(() => accessToken(host)))
    expect(fake.calls.refresh).toBe(1)
    expect(new Set(tokens).size).toBe(1)
    expect(readAuth().hosts[host]?.refreshToken).toBe('fbk_rt_2')
    fake.stop()
  })

  it('uses FABRIK_TOKEN as is', async () => {
    process.env.FABRIK_TOKEN = 'fbk_at_env'
    expect(await accessToken('https://app.fbrk.cloud')).toBe('fbk_at_env')
    delete process.env.FABRIK_TOKEN
  })
})
