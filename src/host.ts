import { usage } from './errors.js'

export const DEFAULT_URL = 'https://app.fbrk.cloud'

/** The Fabrik app to talk to: --url, then FABRIK_URL, then production. Always a bare origin. */
export function resolveHost(flag?: string): string {
  const raw = flag ?? process.env.FABRIK_URL ?? DEFAULT_URL
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw usage(`${raw} isn’t a valid URL.`)
  }
  if (url.protocol !== 'https:' && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
    throw usage('The Fabrik URL must use https, except on localhost.')
  return url.origin
}

/** app.fbrk.cloud, or localhost:3000: how a host reads in messages. */
export const hostLabel = (host: string) => new URL(host).host
