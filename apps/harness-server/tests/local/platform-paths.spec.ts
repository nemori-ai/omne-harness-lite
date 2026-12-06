import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { PathRefused, rolePaths } from '../../src/local/platform-paths.ts'
import { UsageError, serveInputs } from '../../src/local/serve-command.ts'

const refused = (run: () => unknown): string => {
  try {
    run()
  } catch (error) {
    if (error instanceof PathRefused) return error.message
    throw error
  }
  throw new Error('expected PathRefused')
}

describe('rolePaths', () => {
  it('keeps the single process on today’s paths', () => {
    expect(rolePaths({ stateRoot: '/srv/state', role: 'single', platform: 'darwin' })).toEqual({
      role: 'single',
      stateRoot: '/srv/state',
      db: '/srv/state/storage',
      socket: '/srv/state/control.sock',
      lock: '/srv/state/serve.lock',
      log: '/srv/state/logs/single.log',
    })
  })

  it('names the Windows single process after the state directory, as a pipe', () => {
    const paths = rolePaths({ stateRoot: 'C:\\omne\\state', role: 'single', platform: 'win32' })
    expect(paths).toEqual({
      role: 'single',
      stateRoot: 'C:\\omne\\state',
      db: 'C:\\omne\\state\\storage',
      socket: expect.stringMatching(/^\\\\\.\\pipe\\omne-control-[0-9a-f]{32}$/) as string,
      lock: 'C:\\omne\\state\\serve.lock',
      log: 'C:\\omne\\state\\logs\\single.log',
    })
  })

  it('gives workers a slot-scoped channel and no state lock', () => {
    expect(
      rolePaths({ stateRoot: '/srv/state', role: 'worker', slot: 2, platform: 'darwin' }),
    ).toEqual({
      role: 'worker',
      stateRoot: '/srv/state',
      db: '/srv/state/storage',
      socket: '/srv/state/worker-2.sock',
      lock: null,
      log: '/srv/state/logs/worker-2.log',
    })
  })

  it('gives the storage service its own channel and no state lock', () => {
    const paths = rolePaths({ stateRoot: '/srv/state', role: 'storage', platform: 'darwin' })
    expect(paths.socket).toBe('/srv/state/storage.sock')
    expect(paths.lock).toBeNull()
  })

  it('requires a slot for workers and refuses one for the rest', () => {
    expect(
      refused(() => rolePaths({ stateRoot: '/srv', role: 'worker', platform: 'darwin' })),
    ).toMatch(/needs a slot/)
    expect(refused(() => rolePaths({ stateRoot: '/srv', role: 'single', slot: 1 }))).toMatch(
      /takes no slot/,
    )
  })

  it('refuses a state root that overflows sun_path on macOS', () => {
    const fits = `/${'a'.repeat(89)}`
    expect(() => rolePaths({ stateRoot: fits, role: 'single', platform: 'darwin' })).not.toThrow()
    expect(
      refused(() =>
        rolePaths({ stateRoot: `/${'a'.repeat(90)}`, role: 'single', platform: 'darwin' }),
      ),
    ).toMatch(/104|sun_path/)
  })

  it('uses the larger Linux limit', () => {
    const linuxFits = `/${'a'.repeat(91)}`
    expect(() =>
      rolePaths({ stateRoot: linuxFits, role: 'single', platform: 'linux' }),
    ).not.toThrow()
    expect(
      refused(() =>
        rolePaths({ stateRoot: `/${'a'.repeat(95)}`, role: 'single', platform: 'linux' }),
      ),
    ).toMatch(/108|sun_path/)
  })

  it('refuses a state root whose deepest domain file overflows MAX_PATH on Windows', () => {
    const root = `C:\\${'a'.repeat(200)}`
    expect(
      refused(() => rolePaths({ stateRoot: root, role: 'single', platform: 'win32' })),
    ).toMatch(/MAX_PATH|260/)
  })
})

describe('serve refuses an overlong state root', () => {
  let root: string | undefined

  afterEach(() => {
    if (root !== undefined) rmSync(root, { recursive: true, force: true })
    root = undefined
  })

  it.skipIf(process.platform === 'win32')('before it takes any lock', async () => {
    root = realpathSync(mkdtempSync(join(tmpdir(), 'bw-paths-')))
    const deep = join(root, 'x'.repeat(120))
    mkdirSync(deep)
    const operator = join(root, 'operator.json')
    writeFileSync(operator, '{}')
    await expect(serveInputs({ 'state-root': deep, operator })).rejects.toThrow(UsageError)
    await expect(serveInputs({ 'state-root': deep, operator })).rejects.toThrow(/too long/)
  })
})
