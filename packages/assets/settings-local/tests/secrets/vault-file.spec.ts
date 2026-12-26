import { mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseSecretText, type SecretBindingKey, type SecretText } from '@omne-harness/settings'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const files = vi.hoisted(() => ({ read: 0 }))
vi.mock('node:fs', async importOriginal => {
  const actual = await importOriginal<typeof import('node:fs')>()
  const openSync = ((path: string, flags: string) => {
    if (flags === 'r' && path.endsWith('vault.json')) files.read += 1
    return actual.openSync(path, flags)
  }) as typeof actual.openSync
  return { ...actual, openSync }
})
import {
  UNPROTECTED,
  createSecretVault,
  openSecretVault,
  type VaultKeys,
} from '../../src/secrets/index.ts'

function text(raw: string): SecretText {
  const parsed = parseSecretText(raw)
  if (!parsed.ok) throw new Error(`fixture secret ${parsed.reason}`)
  return parsed.value
}
const KEY: SecretBindingKey = {
  scope: { layer: 'official' },
  target: { owner: 'model', key: 'provider' },
  purpose: 'model-send',
}
const [FIRST, SECOND] = [text('sk-sentinel-first-7f3a'), text('sk-sentinel-other-91c2')]

function sealing(): VaultKeys {
  const held = new Map<string, Uint8Array>()
  return {
    protection: 'os-keychain',
    store: {
      read: id => {
        const key = held.get(id)
        return key === undefined ? 'absent' : { kind: 'key', key }
      },
      create: (id, key) => (held.set(id, key), 'created'),
      remove: id => (held.delete(id) ? 'removed' : 'absent'),
    },
  }
}

let directory: string
beforeEach(() => {
  directory = realpathSync(mkdtempSync(join(tmpdir(), 'vault-file-')))
})
afterEach(() => {
  vi.useRealTimers()
  rmSync(directory, { recursive: true, force: true })
})

/** Two services on one file, as two workers are; the clock stands long after the file was made. */
function twoOn(keys: VaultKeys) {
  const path = join(directory, 'vault.json')
  const seed = [{ key: KEY, secret: FIRST, configuredAt: null }]
  const made = createSecretVault({ path, keys, seed })
  const other = openSecretVault({ path, keys })
  if (made.kind !== 'open' || other.kind !== 'open') throw new Error('fixture vault')
  vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 60_000 })
  return { path, here: made.vault, there: other.vault }
}
const reads = (work: () => void): number => {
  const before = files.read
  work()
  return files.read - before
}

describe('a vault file nobody changed', () => {
  it('is read once for many uses and questions, and each answers as before', () => {
    const { here } = twoOn(sealing())
    const seen: unknown[] = []
    expect(
      reads(() => {
        for (let round = 0; round < 20; round += 1) seen.push(here.use(KEY), here.describe(KEY))
      }),
    ).toBe(1)
    expect(seen.filter((_, at) => at % 2 === 0)).toEqual(
      Array.from({ length: 20 }, () => ({ kind: 'secret', value: FIRST })),
    )
  })

  it('is read each time while its last change is fresh, for its times may not tell the next one', () => {
    const { here } = twoOn(sealing())
    vi.setSystemTime(statSync(join(directory, 'vault.json')).mtimeMs + 1_000)
    expect(reads(() => [here.use(KEY), here.use(KEY), here.use(KEY)])).toBe(3)
  })

  it('is read each time where secrets are stored as they are: none stays in memory', () => {
    const { here } = twoOn(UNPROTECTED)
    expect(reads(() => [here.use(KEY), here.use(KEY)])).toBe(2)
  })
})

describe('a change, by whoever makes it, holds from the very next use', () => {
  it('taken away by another process', () => {
    const { here, there } = twoOn(sealing())
    expect(here.use(KEY)).toEqual({ kind: 'secret', value: FIRST })
    expect(there.unbind(KEY)).toBe('removed')
    expect(here.use(KEY)).toBe('missing')
    expect(here.describe(KEY)).toEqual({ kind: 'unbound' })
  })

  it('replaced by another process', () => {
    const { here, there } = twoOn(sealing())
    expect(here.use(KEY)).toEqual({ kind: 'secret', value: FIRST })
    expect(there.bind(KEY, SECOND, null)).toBe('written')
    expect(here.use(KEY)).toEqual({ kind: 'secret', value: SECOND })
  })

  it('revoked in place, by an edit that keeps the size and the file', () => {
    const { path, here } = twoOn(sealing())
    const was = readFileSync(path, 'utf8')
    writeFileSync(path, `${was} `)
    expect(here.use(KEY)).toMatchObject({ kind: 'secret' })
    const before = statSync(path)
    writeFileSync(path, was.replace('"life":"active"', '"life":"revoked"'))
    const after = statSync(path)
    expect([after.ino, after.size]).toEqual([before.ino, before.size])
    expect(here.use(KEY)).toBe('denied')
  })

  it('broken or removed', () => {
    const { path, here } = twoOn(sealing())
    expect(here.use(KEY)).toMatchObject({ kind: 'secret' })
    writeFileSync(path, '{')
    expect(here.use(KEY)).toBe('unavailable')
    rmSync(path)
    expect(here.use(KEY)).toBe('unavailable')
  })
})
