import type { Command } from 'commander'
import { usage } from '../errors.js'
import { resolveHost } from '../host.js'
import { interactive } from '../input.js'
import { callTool, listTools } from '../mcp.js'
import { dim, json, out, table, truncate } from '../output.js'

type Global = { url?: string }
const host = (cmd: Command) => resolveHost((cmd.optsWithGlobals() as Global).url)

async function stdinText() {
  const chunks: Buffer[] = []
  for await (const c of process.stdin) chunks.push(c as Buffer)
  return Buffer.concat(chunks).toString('utf8').trim()
}

export function register(program: Command) {
  program
    .command('tools')
    .description('List the MCP tools that fabrik call can run')
    .option('--json', 'print JSON, with each tool’s input schema')
    .action(async (opts: { json?: boolean }, cmd: Command) => {
      const tools = await listTools(host(cmd))
      if (opts.json) return json(tools)
      table(
        ['TOOL', 'DESCRIPTION'],
        tools.map((t) => [t.name, dim(truncate(t.description ?? t.title ?? '', 90))]),
      )
    })

  program
    .command('call')
    .description('Call any Fabrik MCP tool and print its JSON result')
    .argument('<tool>', 'tool name, from fabrik tools')
    .argument('[args]', 'arguments as a JSON object; read from stdin when left out and piped')
    .addHelpText(
      'after',
      `
Examples:
  $ fabrik call get_workflow '{"workflow_id":"wf_…"}'
  $ jq -n --rawfile p payload.json '{workflow_id:"wf_…", body:$p}' | fabrik call send_test_request

Pipe arguments that hold secrets, so they stay out of your shell history and an agent’s transcript.`,
    )
    .action(async (tool: string, raw: string | undefined, _o, cmd: Command) => {
      const text = raw ?? (interactive() ? '' : await stdinText())
      let args: unknown = {}
      if (text) {
        try {
          args = JSON.parse(text)
        } catch {
          throw usage('The arguments aren’t valid JSON.')
        }
      }
      if (!args || typeof args !== 'object' || Array.isArray(args)) throw usage('The arguments must be a JSON object.')
      const result = await callTool(host(cmd), tool, args as Record<string, unknown>)
      if (typeof result === 'string') out(result)
      else json(result)
    })
}
