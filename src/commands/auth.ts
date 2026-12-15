import type { Command } from 'commander'
import { readAuth, updateAuth } from '../config.js'
import { hostLabel, resolveHost } from '../host.js'
import { callTool } from '../mcp.js'
import { login, openBrowser, revoke } from '../oauth.js'
import { bold, dim, info, json, out, success } from '../output.js'

export interface Whoami {
  user: { name: string; email: string }
  organisation: { name: string; slug: string }
  client: string
  links: { workflows: string; environments: string }
}

type Global = { url?: string }
const host = (cmd: Command) => resolveHost((cmd.optsWithGlobals() as Global).url)

export function register(program: Command) {
  program
    .command('login')
    .description('Sign in through your browser and pick an organisation')
    .option('--no-browser', 'print the sign-in link instead of opening it')
    .action(async (opts: { browser: boolean }, cmd: Command) => {
      const h = host(cmd)
      const session = await login(h, {
        browser: opts.browser,
        onUrl: (url, opened) => {
          info(opened ? `Opening your browser to sign in to ${hostLabel(h)}.` : `Open this link to sign in:`)
          info(dim(opened ? `If it doesn’t open, visit ${url}` : url))
          info(dim('Waiting for you to approve…'))
        },
      })
      updateAuth((a) => {
        a.hosts[h] = session
      })
      const me = await callTool<Whoami>(h, 'whoami')
      updateAuth((a) => {
        const s = a.hosts[h]
        if (s) Object.assign(s, { user: me.user, org: me.organisation })
      })
      success(`Signed in to ${bold(me.organisation.name)} as ${me.user.email} ${dim(`(${hostLabel(h)})`)}`)
    })

  program
    .command('logout')
    .description('Sign out and revoke this device’s access')
    .action(async (_o, cmd: Command) => {
      const h = host(cmd)
      const s = readAuth().hosts[h]
      if (!s) {
        info(`You’re not signed in to ${hostLabel(h)}.`)
        return
      }
      // Forget locally even if the server can't be reached; the grant expires on its own.
      await revoke(h, s).catch(() => {})
      updateAuth((a) => {
        delete a.hosts[h]
      })
      success(`Signed out of ${hostLabel(h)}`)
    })

  program
    .command('whoami')
    .description('Show who you’re signed in as, and the organisation')
    .option('--json', 'print JSON')
    .action(async (opts: { json?: boolean }, cmd: Command) => {
      const h = host(cmd)
      const me = await callTool<Whoami>(h, 'whoami')
      if (opts.json) return json(me)
      out(`${me.user.email} ${dim('·')} ${me.organisation.name} ${dim(`(${me.organisation.slug}) · ${hostLabel(h)}`)}`)
    })

  program
    .command('open')
    .description('Open the Fabrik app in your browser')
    .action(async (_o, cmd: Command) => {
      const h = host(cmd)
      const slug = readAuth().hosts[h]?.org?.slug
      const url = slug ? `${h}/${slug}/workflows` : h
      openBrowser(url)
      info(dim(url))
    })
}
