import { mkdirSync, openSync, closeSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

/**
 * Credentials live in ~/.config/fabrik/auth.json (or $XDG_CONFIG_HOME, or $FABRIK_CONFIG_DIR), readable by the
 * owner only. One entry per Fabrik host, so production and a local dev server can both be signed in.
 */
export interface Session {
  clientId: string
  accessToken: string
  refreshToken: string
  /** Epoch ms. */
  expiresAt: number
  user?: { name: string; email: string }
  org?: { name: string; slug: string }
}

export interface AuthFile {
  hosts: Record<string, Session>
  /** Client IDs from dynamic registration, per host, reused across logins. */
  clients?: Record<string, string>
}

export const configDir = () =>
  process.env.FABRIK_CONFIG_DIR ??
  join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'fabrik')

const authPath = () => join(configDir(), 'auth.json')

export function readAuth(): AuthFile {
  try {
    const parsed = JSON.parse(readFileSync(authPath(), 'utf8')) as Partial<AuthFile>
    return { hosts: parsed.hosts ?? {}, clients: parsed.clients ?? {} }
  } catch {
    return { hosts: {}, clients: {} }
  }
}

/** Atomic write: a temp file then rename, so a crash never leaves half a credentials file. */
export function writeAuth(auth: AuthFile) {
  mkdirSync(configDir(), { recursive: true, mode: 0o700 })
  const tmp = `${authPath()}.${process.pid}.tmp`
  writeFileSync(tmp, `${JSON.stringify(auth, null, 2)}\n`, { mode: 0o600 })
  renameSync(tmp, authPath())
}

export function updateAuth(fn: (auth: AuthFile) => void) {
  const auth = readAuth()
  fn(auth)
  writeAuth(auth)
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/**
 * Runs fn while holding ~/.config/fabrik/auth.lock. Refresh tokens rotate, and Fabrik revokes the whole grant
 * when an old one is presented again. Agents run commands in parallel, so two processes refreshing with the same
 * token would sign the person out. The lock makes the second one wait and pick up the first one's new tokens.
 */
export async function withAuthLock<T>(fn: () => Promise<T>): Promise<T> {
  mkdirSync(configDir(), { recursive: true, mode: 0o700 })
  const lock = join(configDir(), 'auth.lock')
  const deadline = Date.now() + 15_000
  for (;;) {
    try {
      closeSync(openSync(lock, 'wx', 0o600))
      break
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e
      // A lock older than 30 s belongs to a process that died mid-refresh.
      try {
        if (Date.now() - statSync(lock).mtimeMs > 30_000) rmSync(lock, { force: true })
      } catch {}
      if (Date.now() > deadline) break
      await sleep(100 + Math.random() * 100)
    }
  }
  try {
    return await fn()
  } finally {
    rmSync(lock, { force: true })
  }
}
