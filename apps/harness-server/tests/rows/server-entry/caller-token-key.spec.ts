// The host's key for caller tokens: made once, kept across restarts, refused when the file cannot be trusted.
import {
  chmodSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { callerTokenKey } from '../../../src/rows/server-entry/caller-token-key.ts'
import { serverEntryConfig } from '../../../src/rows/server-entry/config.ts'

const dirs: string[] = []
const scratch = (): string => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'caller-token-key-')))
  dirs.push(dir)
  return dir
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('the caller token key', () => {
  it('is made the first time, readable by its owner only, and is the same key after a restart', () => {
    const file = join(scratch(), 'state', 'caller-token.key')
    const first = callerTokenKey(file)()
    expect(first?.length).toBe(32)
    if (process.platform !== 'win32') expect(statSync(file).mode & 0o777).toBe(0o600)
    expect(callerTokenKey(file)()).toEqual(first)
    expect(readdirSync(join(file, '..'))).toEqual(['caller-token.key'])
  })

  it('without a path, or from a file of another length or one others may read, there is no key', () => {
    expect(callerTokenKey(undefined)()).toBeUndefined()
    const dir = scratch()
    const short = join(dir, 'short.key')
    writeFileSync(short, Buffer.alloc(16, 1), { mode: 0o600 })
    expect(callerTokenKey(short)()).toBeUndefined()
    if (process.platform !== 'win32') {
      const open = join(dir, 'open.key')
      writeFileSync(open, Buffer.alloc(32, 1), { mode: 0o600 })
      chmodSync(open, 0o644)
      expect(callerTokenKey(open)()).toBeUndefined()
    }
  })

  it('the entry takes the key file only as an absolute path', () => {
    expect(
      serverEntryConfig.parse({ callerTokenKeyFile: '/state/caller-token.key' }).callerTokenKeyFile,
    ).toBe('/state/caller-token.key')
    expect(() => serverEntryConfig.parse({ callerTokenKeyFile: 'caller-token.key' })).toThrow(
      /absolute/,
    )
  })
})
