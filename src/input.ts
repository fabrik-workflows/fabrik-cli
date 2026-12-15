import { createInterface } from 'node:readline'
import { Writable } from 'node:stream'
import { CliError } from './errors.js'

export const interactive = () => !!process.stdin.isTTY

/** One trailing newline is the shell's, not the value's: `echo x |` and `read-dot-env X |` both add one. */
export function stripTrailingNewline(s: string) {
  return s.replace(/\r?\n$/, '')
}

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = []
  for await (const c of process.stdin) chunks.push(c as Buffer)
  return stripTrailingNewline(Buffer.concat(chunks).toString('utf8'))
}

/** Asks on the terminal without echoing what's typed. */
function hidden(prompt: string): Promise<string> {
  const mute = new Writable({ write: (_c, _e, cb) => cb() })
  const rl = createInterface({ input: process.stdin, output: mute, terminal: true })
  process.stderr.write(prompt)
  return new Promise((resolve) => {
    rl.question('', (v) => {
      rl.close()
      process.stderr.write('\n')
      resolve(v)
    })
    rl.on('SIGINT', () => {
      process.stderr.write('\n')
      process.exit(130)
    })
  })
}

/**
 * A value to store: piped on stdin, or typed at a hidden prompt. Never an argument, because arguments land in
 * shell history, `ps` and an agent's transcript.
 */
export async function readValue(prompt: string): Promise<string> {
  const v = interactive() ? await hidden(prompt) : await readStdin()
  if (!v) throw new CliError('The value is empty.', 'Pipe it in, e.g. read-dot-env KEY | fabrik env set KEY …')
  return v
}

export function ask(question: string): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stderr })
  return new Promise((resolve) =>
    rl.question(question, (a) => {
      rl.close()
      resolve(a.trim())
    }),
  )
}

/**
 * Production changes need a yes: typed at the terminal, or --yes when nobody's there to type it (a pipe or an
 * agent). An agent should only pass --yes after the person agreed.
 */
export async function confirm(question: string, yes: boolean | undefined): Promise<void> {
  if (yes) return
  if (!interactive())
    throw new CliError(`${question.replace(/\?$/, '')} needs confirmation.`, 'Pass --yes once the person has agreed.')
  const a = await ask(`${question} [y/N] `)
  if (!/^y(es)?$/i.test(a)) throw new CliError('Cancelled.')
}
