import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { CliError } from '../src/errors.js'
import { resolveHost } from '../src/host.js'
import { stripTrailingNewline } from '../src/input.js'
import { parseResult } from '../src/mcp.js'
import { pkce } from '../src/oauth.js'

describe('pkce', () => {
  it('makes an S256 challenge Fabrik accepts', () => {
    const { verifier, challenge } = pkce()
    expect(verifier).toMatch(/^[A-Za-z0-9\-._~]{43,128}$/)
    expect(challenge).toMatch(/^[A-Za-z0-9\-_]{43}$/)
    expect(createHash('sha256').update(verifier).digest('base64url')).toBe(challenge)
  })
})

describe('stripTrailingNewline', () => {
  it('drops only the one newline a shell adds', () => {
    expect(stripTrailingNewline('abc\n')).toBe('abc')
    expect(stripTrailingNewline('abc\r\n')).toBe('abc')
    expect(stripTrailingNewline('abc\n\n')).toBe('abc\n')
    expect(stripTrailingNewline('  abc ')).toBe('  abc ')
  })
})

describe('resolveHost', () => {
  it('reduces a URL to its origin', () => {
    expect(resolveHost('https://app.fbrk.cloud/acme/workflows')).toBe('https://app.fbrk.cloud')
    expect(resolveHost('http://localhost:3000')).toBe('http://localhost:3000')
  })
  it('refuses plain http off localhost', () => {
    expect(() => resolveHost('http://example.com')).toThrow(CliError)
  })
})

describe('parseResult', () => {
  it('parses JSON text', () => {
    expect(parseResult({ content: [{ type: 'text', text: '{"a":1}' }] })).toEqual({ a: 1 })
  })
  it('turns a tool error into a CliError with its sentence', () => {
    expect(() => parseResult({ content: [{ type: 'text', text: 'X is a secret.' }], isError: true })).toThrow(
      'X is a secret.',
    )
  })
})
