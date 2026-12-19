import type { Command } from 'commander'
import { usage } from '../errors.js'
import { resolveHost } from '../host.js'
import { ask, confirm, interactive, readValue } from '../input.js'
import { callTool } from '../mcp.js'
import { bold, dim, info, json, success, table, truncate, yellow } from '../output.js'

interface EnvRow {
  key: string
  /** `value`, `secret`, or a minted type whose value Fabrik fetches. Absent from older servers. */
  type?: string
  secret: boolean
  production: string | null
  preview: string | null
  usedBy: string[]
}

interface SetResult {
  key: string
  secret: boolean
  production: 'set' | 'missing'
  preview: 'set' | 'missing'
  setValuesHere?: string
}

const TARGETS = ['production', 'preview', 'all'] as const
type Target = (typeof TARGETS)[number]

const KEY = /^[A-Z_][A-Z0-9_]*$/

type Global = { url?: string }
const host = (cmd: Command) => resolveHost((cmd.optsWithGlobals() as Global).url)

const TYPES: Record<string, string> = {
  value: 'Plain',
  secret: 'Secret',
  client_credentials: 'Client credentials',
  github_app: 'GitHub App',
  google_service_account: 'Google service account',
  oauth: 'OAuth',
}
const minted = (r: EnvRow) => !!r.type && r.type !== 'value' && r.type !== 'secret'

/** Plain values, "Encrypted" for secrets, and the token's state for minted variables. */
const cell = (r: EnvRow, v: string | null) => {
  if (v === null) return dim('—')
  if (minted(r)) return /^(ready|signed in)/.test(v) ? truncate(v, 32) : yellow(truncate(v, 32))
  return r.secret ? 'Encrypted' : truncate(v, 32)
}

async function target(given: string | undefined): Promise<Target> {
  if (given) {
    if (!(TARGETS as readonly string[]).includes(given))
      throw usage(`Unknown environment ${given}.`, 'Use production, preview or all.')
    return given as Target
  }
  if (!interactive()) throw usage('Say which environment to set.', 'Add production, preview or all after the key.')
  const a = (await ask('Which environment? (production, preview, all) ')).toLowerCase()
  return target(a || undefined)
}

export function register(program: Command) {
  const env = program.command('env').description('Manage the organisation’s environment variables')

  env
    .command('ls')
    .alias('list')
    .description('List env vars. Secret values are never shown; minted ones show their token’s state.')
    .option('--json', 'print JSON')
    .action(async (opts: { json?: boolean }, cmd: Command) => {
      const rows = await callTool<EnvRow[]>(host(cmd), 'list_env_vars')
      if (opts.json) return json(rows)
      if (!rows.length) return info('No env vars yet. Add one with fabrik env set KEY production.')
      table(
        ['KEY', 'TYPE', 'PRODUCTION', 'PREVIEW', 'USED BY'],
        rows.map((r) => [
          r.key,
          TYPES[r.type ?? (r.secret ? 'secret' : 'value')] ?? r.type ?? '',
          cell(r, r.production),
          cell(r, r.preview),
          r.usedBy.length ? `${r.usedBy.length} action${r.usedBy.length === 1 ? '' : 's'}` : dim('unused'),
        ]),
      )
    })

  env
    .command('set')
    .alias('add')
    .description('Create or update an env var. The value comes from stdin or a hidden prompt, never an argument.')
    .argument('<key>', 'UPPER_SNAKE_CASE name')
    .argument('[environment]', 'production, preview or all')
    .option('--secret', 'encrypt it and make it write-only (can’t be undone)')
    .option('-y, --yes', 'confirm a Production change without asking')
    .option('--json', 'print JSON')
    .addHelpText(
      'after',
      `
Examples:
  $ fabrik env set STRIPE_KEY production --secret     prompts for the value
  $ printenv STRIPE_KEY | fabrik env set STRIPE_KEY all --secret --yes
  $ op read op://Dev/Linear/secret | fabrik env set LINEAR_WEBHOOK_SECRET preview --secret`,
    )
    .action(
      async (
        key: string,
        environment: string | undefined,
        opts: { secret?: boolean; yes?: boolean; json?: boolean },
        cmd: Command,
      ) => {
        if (!KEY.test(key)) throw usage(`${key} isn’t a valid key.`, 'Use UPPER_SNAKE_CASE, e.g. STRIPE_KEY.')
        const h = host(cmd)
        const t = await target(environment)
        const where = t === 'all' ? 'Production and Preview' : t === 'production' ? 'Production' : 'Preview'
        if (t !== 'preview') await confirm(`Set the Production value of ${key}?`, opts.yes)
        const value = await readValue(`${key} (${where}): `)
        const r = await callTool<SetResult>(h, 'set_env_var', {
          key,
          ...(opts.secret ? { secret: true } : {}),
          ...(t !== 'production' ? { preview: value } : {}),
          ...(t !== 'preview' ? { production: value, confirm_production: true } : {}),
        })
        if (opts.json) return json(r)
        success(`Saved ${bold(key)} ${dim(r.secret ? '(secret)' : '(plain)')} for ${where}`)
        const state = (s: 'set' | 'missing') => (s === 'set' ? 'set' : yellow('missing'))
        info(dim(`Production: ${state(r.production)} · Preview: ${state(r.preview)}`))
        if (r.production === 'missing' || r.preview === 'missing')
          info(dim(`Set the other value with fabrik env set ${key} ${r.production === 'missing' ? 'production' : 'preview'}`))
      },
    )

  env
    .command('rm')
    .alias('remove')
    .description('Delete an env var and both its values')
    .argument('<key>')
    .option('-y, --yes', 'delete without asking')
    .action(async (key: string, opts: { yes?: boolean }, cmd: Command) => {
      const h = host(cmd)
      await confirm(`Delete ${key} from Production and Preview?`, opts.yes)
      await callTool(h, 'delete_env_var', { key, confirm: true })
      success(`Deleted ${bold(key)}`)
    })

}
