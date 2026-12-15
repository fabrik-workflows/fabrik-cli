import { spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { readAuth, type Session, updateAuth } from './config.js'
import { CliError } from './errors.js'
import { hostLabel } from './host.js'
import { VERSION } from './version.js'

/**
 * The CLI signs in through Fabrik's own OAuth 2.1 server, the one MCP clients use: authorisation code with PKCE
 * and a loopback redirect (RFC 8252), like `gh auth login` and `vercel login`. Tokens are bound to /api/mcp and to
 * the one organisation picked on the consent screen.
 */

/** Fabrik's client metadata document. The consent screen shows its domain, so people can tell it's really us. */
export const CIMD_CLIENT_ID = 'https://fbrk.cloud/cli/oauth-client.json'
export const REDIRECT_PATH = '/callback'
export const SCOPE = 'fabrik'
const UA = `fabrik-cli/${VERSION}`

export interface ServerMetadata {
  issuer: string
  authorization_endpoint: string
  token_endpoint: string
  registration_endpoint?: string
  revocation_endpoint?: string
}

export const mcpUrl = (host: string) => `${host}/api/mcp`

async function fetchJson(url: string, init: RequestInit = {}) {
  let res: Response
  try {
    res = await fetch(url, {
      ...init,
      headers: { 'user-agent': UA, accept: 'application/json', ...init.headers },
      signal: AbortSignal.timeout(20_000),
    })
  } catch (e) {
    throw new CliError(`Couldn’t reach ${new URL(url).host}: ${(e as Error).message}`)
  }
  const body = (await res.json().catch(() => null)) as Record<string, unknown> | null
  return { res, body }
}

export async function discover(host: string): Promise<ServerMetadata> {
  const { res, body } = await fetchJson(`${host}/.well-known/oauth-authorization-server`)
  if (!res.ok || !body?.authorization_endpoint || !body.token_endpoint)
    throw new CliError(`${hostLabel(host)} doesn’t look like a Fabrik server.`)
  return body as unknown as ServerMetadata
}

// ── PKCE ────────────────────────────────────────────────────────────────────

export function pkce() {
  const verifier = randomBytes(32).toString('base64url')
  const challenge = createHash('sha256').update(verifier).digest('base64url')
  return { verifier, challenge }
}

// ── Client ID ───────────────────────────────────────────────────────────────

/**
 * The metadata document when fbrk.cloud serves it, so consent shows a verified domain. Otherwise a client
 * registered once per host (RFC 7591), which consent shows as unverified.
 */
async function clientId(host: string, meta: ServerMetadata): Promise<string> {
  try {
    const res = await fetch(CIMD_CLIENT_ID, { signal: AbortSignal.timeout(5_000) })
    const doc = (await res.json()) as { client_id?: string }
    if (res.ok && doc.client_id === CIMD_CLIENT_ID) return CIMD_CLIENT_ID
  } catch {}
  const saved = readAuth().clients?.[host]
  if (saved) return saved
  if (!meta.registration_endpoint) throw new CliError(`${hostLabel(host)} doesn’t accept new clients.`)
  const { res, body } = await fetchJson(meta.registration_endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      client_name: 'Fabrik CLI',
      client_uri: 'https://github.com/fabrik-workflows/fabrik-cli',
      redirect_uris: [`http://127.0.0.1${REDIRECT_PATH}`],
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
    }),
  })
  const id = body?.client_id
  if (!res.ok || typeof id !== 'string')
    throw new CliError(`Fabrik refused the CLI’s registration: ${String(body?.error_description ?? res.status)}`)
  updateAuth((a) => {
    a.clients = { ...a.clients, [host]: id }
  })
  return id
}

// ── Browser ─────────────────────────────────────────────────────────────────

export function openBrowser(url: string) {
  const [cmd, args] =
    process.platform === 'darwin'
      ? ['open', [url]]
      : process.platform === 'win32'
        ? ['cmd', ['/c', 'start', '""', url.replace(/&/g, '^&')]]
        : ['xdg-open', [url]]
  try {
    const child = spawn(cmd as string, args as string[], { stdio: 'ignore', detached: true })
    child.on('error', () => {})
    child.unref()
  } catch {}
}

const page = (title: string, body: string) =>
  `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title>
<style>:root{color-scheme:light dark}body{font:15px/1.5 system-ui,sans-serif;display:grid;place-items:center;min-height:90vh;margin:0 16px}
main{max-width:28rem;text-align:center}h1{font-size:18px;font-weight:600;margin:0 0 6px}p{margin:0;opacity:.7}</style>
<main><h1>${title}</h1><p>${body}</p></main>`

const escape = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)

// ── Tokens ──────────────────────────────────────────────────────────────────

type TokenResponse = { access_token: string; refresh_token: string; expires_in: number }

async function token(meta: ServerMetadata, params: Record<string, string>): Promise<TokenResponse> {
  const { res, body } = await fetchJson(meta.token_endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(params).toString(),
  })
  if (!res.ok || typeof body?.access_token !== 'string' || typeof body.refresh_token !== 'string')
    throw new CliError(String(body?.error_description ?? `Token request failed (${res.status}).`), undefined, 1)
  return body as unknown as TokenResponse
}

const sessionFrom = (clientId: string, t: TokenResponse): Session => ({
  clientId,
  accessToken: t.access_token,
  refreshToken: t.refresh_token,
  expiresAt: Date.now() + t.expires_in * 1000,
})

/**
 * Opens the consent screen and waits for the browser to come back to a one-off server on 127.0.0.1. Fabrik
 * matches loopback redirect URIs on any port, so the port is whatever the OS hands out.
 */
export async function login(
  host: string,
  opts: { browser: boolean; onUrl: (url: string, opened: boolean) => void },
): Promise<Session> {
  const meta = await discover(host)
  const id = await clientId(host, meta)
  const { verifier, challenge } = pkce()
  const state = randomBytes(16).toString('base64url')

  let settle!: { resolve: (code: string) => void; reject: (e: Error) => void }
  const result = new Promise<string>((resolve, reject) => {
    settle = { resolve, reject }
  })
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
    if (url.pathname !== REDIRECT_PATH) {
      res.writeHead(404).end()
      return
    }
    const send = (status: number, title: string, body: string) =>
      res.writeHead(status, { 'content-type': 'text/html; charset=utf-8' }).end(page(title, body))
    const p = url.searchParams
    if (p.get('state') !== state) {
      // Not our request. Ignore it and keep waiting for the real one.
      send(400, 'Sign-in didn’t match', 'This link wasn’t started by the CLI that’s waiting. Run fabrik login again.')
      return
    }
    // RFC 9207: the response says which server issued it, so a mix-up attack can't swap in another one's code.
    const iss = p.get('iss')
    if (iss && iss.replace(/\/$/, '') !== meta.issuer.replace(/\/$/, '')) {
      send(400, 'Sign-in failed', 'The response came from a different server.')
      settle.reject(new CliError('The sign-in response came from a different server.'))
      return
    }
    const error = p.get('error')
    if (error) {
      const d = p.get('error_description') ?? error
      send(400, error === 'access_denied' ? 'Sign-in cancelled' : 'Sign-in failed', escape(d))
      settle.reject(new CliError(error === 'access_denied' ? 'You cancelled the sign-in.' : d))
      return
    }
    const code = p.get('code')
    if (!code) {
      send(400, 'Sign-in failed', 'Fabrik sent no code.')
      settle.reject(new CliError('Fabrik sent no authorisation code.'))
      return
    }
    send(200, 'You’re signed in', 'Return to your terminal. You can close this tab.')
    settle.resolve(code)
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const redirectUri = `http://127.0.0.1:${(server.address() as AddressInfo).port}${REDIRECT_PATH}`

  const authorize = new URL(meta.authorization_endpoint)
  authorize.search = new URLSearchParams({
    response_type: 'code',
    client_id: id,
    redirect_uri: redirectUri,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    state,
    scope: SCOPE,
    resource: mcpUrl(host),
  }).toString()
  if (opts.browser) openBrowser(authorize.toString())
  opts.onUrl(authorize.toString(), opts.browser)

  const timeout = setTimeout(
    () => settle.reject(new CliError('Timed out waiting for the browser.', 'Run fabrik login again.')),
    10 * 60_000,
  )
  const interrupt = () => settle.reject(new CliError('Cancelled.', undefined, 130))
  process.once('SIGINT', interrupt)
  try {
    const code = await result
    const t = await token(meta, {
      grant_type: 'authorization_code',
      client_id: id,
      code,
      redirect_uri: redirectUri,
      code_verifier: verifier,
      resource: mcpUrl(host),
    })
    return sessionFrom(id, t)
  } finally {
    clearTimeout(timeout)
    process.off('SIGINT', interrupt)
    server.closeAllConnections()
    server.close()
  }
}

export async function refresh(host: string, s: Session): Promise<Session> {
  const meta = await discover(host)
  const t = await token(meta, {
    grant_type: 'refresh_token',
    client_id: s.clientId,
    refresh_token: s.refreshToken,
    resource: mcpUrl(host),
  })
  return { ...s, ...sessionFrom(s.clientId, t) }
}

/** RFC 7009. Revoking the refresh token ends the whole grant, so it leaves Account › Connected agents too. */
export async function revoke(host: string, s: Session) {
  const meta = await discover(host)
  if (!meta.revocation_endpoint) return
  await fetchJson(meta.revocation_endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ token: s.refreshToken, client_id: s.clientId }).toString(),
  })
}
