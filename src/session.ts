import { readAuth, type Session, updateAuth, withAuthLock } from './config.js'
import { CliError } from './errors.js'
import { hostLabel } from './host.js'
import { refresh } from './oauth.js'

const notSignedIn = (host: string) =>
  new CliError(
    `You’re not signed in to ${hostLabel(host)}.`,
    `Run fabrik login${host === 'https://app.fbrk.cloud' ? '' : ` --url ${host}`}.`,
  )

/**
 * A live access token for host. FABRIK_TOKEN wins when set (CI, or a token minted elsewhere); it's used as is and
 * never refreshed. Otherwise the saved session, refreshed under the lock when it's within a minute of expiring.
 */
export async function accessToken(host: string, opts: { force?: boolean } = {}): Promise<string> {
  if (process.env.FABRIK_TOKEN) return process.env.FABRIK_TOKEN
  const s = readAuth().hosts[host]
  if (!s) throw notSignedIn(host)
  if (!opts.force && s.expiresAt - Date.now() > 60_000) return s.accessToken
  return withAuthLock(async () => {
    // Another process may have refreshed while this one waited for the lock.
    const now = readAuth().hosts[host]
    if (!now) throw notSignedIn(host)
    if (now.accessToken !== s.accessToken && now.expiresAt - Date.now() > 60_000) return now.accessToken
    let next: Session
    try {
      next = await refresh(host, now)
    } catch (e) {
      throw new CliError(
        `Your session on ${hostLabel(host)} has ended: ${(e as Error).message}`,
        `Run fabrik login${host === 'https://app.fbrk.cloud' ? '' : ` --url ${host}`}.`,
      )
    }
    updateAuth((a) => {
      a.hosts[host] = next
    })
    return next.accessToken
  })
}
