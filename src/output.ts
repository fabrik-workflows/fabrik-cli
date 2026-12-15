/** Colour only on a terminal, and never with NO_COLOR set (https://no-color.org). */
const colour = (code: number) => (s: string) =>
  process.stderr.isTTY && !process.env.NO_COLOR ? `\x1b[${code}m${s}\x1b[0m` : s

export const dim = colour(2)
export const bold = colour(1)
export const green = colour(32)
export const red = colour(31)
export const yellow = colour(33)

/** Results go to stdout, so they can be piped. */
export const out = (s = ''): void => {
  process.stdout.write(`${s}\n`)
}
/** Progress, prompts and confirmations go to stderr. */
export const info = (s = ''): void => {
  process.stderr.write(`${s}\n`)
}
export const success = (s: string): void => info(`${green('✓')} ${s}`)
export const json = (v: unknown): void => out(JSON.stringify(v, null, 2))

const visible = (s: string) => s.replace(/\x1b\[[0-9;]*m/g, '').length

/** A plain, left-aligned table with a dim header row. Colour codes don't count towards widths. */
export function table(head: string[], rows: string[][]) {
  const widths = head.map((h, i) => Math.max(h.length, ...rows.map((r) => visible(r[i] ?? ''))))
  const line = (cells: string[]) =>
    cells
      .map((c, i) => (i === cells.length - 1 ? c : c + ' '.repeat(widths[i]! - visible(c))))
      .join('   ')
      .trimEnd()
  const tty = process.stdout.isTTY && !process.env.NO_COLOR
  out(tty ? `\x1b[2m${line(head)}\x1b[0m` : line(head))
  for (const r of rows) out(line(r))
}

export const truncate = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s)

export function ago(iso: string | null | undefined): string {
  if (!iso) return '—'
  const s = Math.round((Date.now() - new Date(iso).getTime()) / 1000)
  if (s < 60) return `${s}s ago`
  if (s < 3600) return `${Math.round(s / 60)}m ago`
  if (s < 86_400) return `${Math.round(s / 3600)}h ago`
  return `${Math.round(s / 86_400)}d ago`
}
