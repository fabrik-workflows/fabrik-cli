import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport, StreamableHTTPError } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { CliError } from './errors.js'
import { mcpUrl } from './oauth.js'
import { accessToken } from './session.js'
import { VERSION } from './version.js'

/**
 * Every command is a call to a tool on Fabrik's MCP server (/api/mcp). The CLI has no API of its own, so it
 * can't drift from what agents see, and every confirm rule the server applies holds here too.
 */

const unauthorised = (e: unknown) =>
  (e instanceof StreamableHTTPError && e.code === 401) || /\b401\b|invalid_token/i.test(String(e))

async function connect(host: string, token: string) {
  const client = new Client({ name: 'fabrik-cli', version: VERSION })
  const transport = new StreamableHTTPClientTransport(new URL(mcpUrl(host)), {
    requestInit: { headers: { authorization: `Bearer ${token}`, 'user-agent': `fabrik-cli/${VERSION}` } },
  })
  await client.connect(transport)
  return client
}

async function withClient<T>(host: string, fn: (c: Client) => Promise<T>): Promise<T> {
  let client: Client
  try {
    client = await connect(host, await accessToken(host))
  } catch (e) {
    if (!unauthorised(e) || process.env.FABRIK_TOKEN) throw wrap(e, host)
    // The token was revoked or rotated elsewhere: refresh once and retry.
    client = await connect(host, await accessToken(host, { force: true })).catch((e2) => {
      throw wrap(e2, host)
    })
  }
  try {
    return await fn(client)
  } finally {
    await client.close().catch(() => {})
  }
}

function wrap(e: unknown, host: string) {
  if (e instanceof CliError) return e
  if (unauthorised(e))
    return new CliError(
      process.env.FABRIK_TOKEN ? 'FABRIK_TOKEN was rejected.' : 'Fabrik rejected your session.',
      'Run fabrik login.',
    )
  return new CliError(`Couldn’t reach Fabrik at ${new URL(host).host}: ${(e as Error).message}`)
}

/** Fabrik's tools return JSON as text; errors come back as a plain sentence with isError set. */
export function parseResult(r: { content?: unknown; isError?: unknown }): unknown {
  const content = Array.isArray(r.content) ? r.content : []
  const text = content
    .filter((c): c is { type: 'text'; text: string } => c?.type === 'text')
    .map((c) => c.text)
    .join('\n')
  if (r.isError) throw new CliError(text || 'Fabrik returned an error.')
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

export function callTool<T = unknown>(host: string, name: string, args: Record<string, unknown> = {}): Promise<T> {
  return withClient(host, async (c) => parseResult((await c.callTool({ name, arguments: args })) as { content?: unknown; isError?: unknown }) as T)
}

export function listTools(host: string) {
  return withClient(host, async (c) => (await c.listTools()).tools)
}
