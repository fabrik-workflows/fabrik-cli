import type { Command } from 'commander'
import { resolveHost } from '../host.js'
import { callTool } from '../mcp.js'
import { ago, dim, info, json, table, truncate } from '../output.js'

interface WorkflowRow {
  id: string
  name: string
  production: { version: number; enabled: boolean; merged: boolean }
  branches: unknown[]
  runsLast24h: number
  lastRun: { status: string; at: string } | null
  url: string
}

type Global = { url?: string }

export function register(program: Command) {
  const wf = program.command('workflows').alias('wf').description('List workflows')

  wf.command('ls')
    .alias('list')
    .description('List workflows with their production version and recent runs')
    .option('--archived', 'list archived workflows instead')
    .option('--json', 'print JSON')
    .action(async (opts: { archived?: boolean; json?: boolean }, cmd: Command) => {
      const h = resolveHost((cmd.optsWithGlobals() as Global).url)
      const rows = await callTool<WorkflowRow[]>(h, 'list_workflows', {
        status: opts.archived ? 'archived' : 'active',
      })
      if (opts.json) return json(rows)
      if (!rows.length) return info(opts.archived ? 'No archived workflows.' : 'No workflows yet.')
      table(
        ['NAME', 'PRODUCTION', 'BRANCHES', 'RUNS 24H', 'LAST RUN', 'ID'],
        rows.map((w) => [
          truncate(w.name, 40),
          !w.production?.merged ? dim('not merged') : `v${w.production.version}${w.production.enabled ? '' : dim(' (off)')}`,
          String(w.branches?.length ?? 0),
          String(w.runsLast24h ?? 0),
          w.lastRun ? `${w.lastRun.status} ${dim(ago(w.lastRun.at))}` : dim('—'),
          dim(w.id),
        ]),
      )
    })
}
