import { mkdirSync, mkdtempSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { PathRefused, rolePaths } from '../../src/local/platform-paths.ts'
import { serveInputs } from '../../src/local/serve-command.ts'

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

  it('keeps the sockets in the state directory while the longest of them fits the platform', () => {
    const fits = `/${'a'.repeat(87)}`
    const paths = rolePaths({
      stateRoot: fits,
      role: 'single',
      platform: 'darwin',
      home: '/Users/u',
    })
    expect(paths.socket).toBe(`${fits}/control.sock`)
    const worker = rolePaths({
      stateRoot: fits,
      role: 'worker',
      slot: 63,
      platform: 'darwin',
      home: '/Users/u',
    })
    expect(worker.socket).toBe(`${fits}/worker-63.sock`)
  })

  it('moves every socket of a longer state directory to a short directory named after it', () => {
    const long = `/${'a'.repeat(88)}`
    const of = (role: 'single' | 'storage' | 'worker', slot?: number) =>
      rolePaths({
        stateRoot: long,
        role,
        ...(slot === undefined ? {} : { slot }),
        platform: 'darwin',
        home: '/Users/u',
      }).socket
    const control = of('single')
    expect(control).toMatch(/^\/Users\/u\/\.omne-run\/[0-9a-f]{16}\/control\.sock$/)
    expect(of('storage')).toBe(control.replace('control.sock', 'storage.sock'))
    expect(of('worker', 0)).toBe(control.replace('control.sock', 'worker-0.sock'))
    // The same state directory always gives the same place, and another one a different place.
    expect(of('single')).toBe(control)
    const other = rolePaths({
      stateRoot: `${long}b`,
      role: 'single',
      platform: 'darwin',
      home: '/Users/u',
    })
    expect(other.socket).not.toBe(control)
    expect(Buffer.byteLength(control)).toBeLessThan(104)
  })

  it('uses the larger Linux limit', () => {
    const fits = `/${'a'.repeat(91)}`
    expect(
      rolePaths({ stateRoot: fits, role: 'single', platform: 'linux', home: '/home/u' }).socket,
    ).toBe(`${fits}/control.sock`)
    expect(
      rolePaths({
        stateRoot: `/${'a'.repeat(95)}`,
        role: 'single',
        platform: 'linux',
        home: '/home/u',
      }).socket,
    ).toMatch(/^\/home\/u\/\.omne-run\//)
  })

  it('refuses only when even the short directory does not fit', () => {
    const home = `/${'h'.repeat(100)}`
    expect(
      refused(() =>
        rolePaths({ stateRoot: `/${'a'.repeat(120)}`, role: 'single', platform: 'darwin', home }),
      ),
    ).toMatch(/104|sun_path/)
  })

  it('refuses a state root whose deepest domain file overflows MAX_PATH on Windows', () => {
    const root = `C:\\${'a'.repeat(200)}`
    expect(
      refused(() => rolePaths({ stateRoot: root, role: 'single', platform: 'win32' })),
    ).toMatch(/MAX_PATH|260/)
  })
})

describe('serve takes a state root whose own path is too long for a socket', () => {
  let root: string | undefined

  afterEach(() => {
    if (root !== undefined) rmSync(root, { recursive: true, force: true })
    root = undefined
  })

  it.skipIf(process.platform === 'win32')(
    'and prepares the short directory, private to this user',
    async () => {
      root = realpathSync(mkdtempSync(join(tmpdir(), 'bw-paths-')))
      const deep = join(root, 'x'.repeat(120))
      mkdirSync(deep)
      const operator = join(root, 'operator.json')
      writeFileSync(operator, '{}')
      const inputs = await serveInputs({ 'state-root': deep, operator })
      expect(inputs.stateRoot).toBe(deep)
      const socket = rolePaths({ stateRoot: deep, role: 'single' }).socket
      expect(socket.startsWith(deep)).toBe(false)
      const held = statSync(dirname(socket))
      expect(held.isDirectory()).toBe(true)
      expect(held.mode & 0o777).toBe(0o700)
      rmSync(dirname(socket), { recursive: true, force: true })
    },
  )
})
