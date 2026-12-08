import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { createHash } from 'node:crypto'
import { afterEach, describe, expect, it } from 'vitest'
import {
  controlPath,
  prepareSocketDirectory,
  releaseSocketDirectory,
  socketDirectory,
} from '../../src/control-path.ts'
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

describe('the limits of each platform, at their edges', () => {
  const sha = (text: string): string => createHash('sha256').update(text).digest('hex')
  // The short directory: <home>/.omne-run/<16 hex>/, 28 bytes after the home.
  const shortSocket = (home: string, name: string): number => home.length + 28 + name.length
  const deep = `/${'a'.repeat(200)}`

  it('takes a socket path one byte under the sun_path size of the platform and refuses one at it', () => {
    for (const [platform, size] of [
      ['darwin', 104],
      ['linux', 108],
      ['freebsd', 108],
    ] as const) {
      const fits = `/${'h'.repeat(size - 1 - shortSocket('/', 'control.sock'))}`
      const paths = rolePaths({ stateRoot: deep, role: 'single', platform, home: fits })
      expect(Buffer.byteLength(paths.socket), platform).toBe(size - 1)
      expect(
        refused(() => rolePaths({ stateRoot: deep, role: 'single', platform, home: `${fits}h` })),
      ).toBe(
        `state-root too long: the control channel path is ${String(size)} bytes, over the ${String(size - 1)}-byte sun_path limit of ${platform}; choose a shorter state directory`,
      )
    }
  })

  it('takes a Windows path of 259 characters and refuses one of 260, naming the path', () => {
    // The deepest file: <root>\storage\domains\<64 zeros>.sqlite, 88 characters after the root.
    const root = (length: number): string => `C:\\${'a'.repeat(length - 3)}`
    const fits = rolePaths({ stateRoot: root(171), role: 'worker', slot: 3, platform: 'win32' })
    expect(fits).toEqual({
      role: 'worker',
      stateRoot: root(171),
      db: `${root(171)}\\storage`,
      socket: `\\\\.\\pipe\\omne-worker-3-${sha(root(171)).slice(0, 32)}`,
      lock: null,
      log: `${root(171)}\\logs\\worker-3.log`,
    })
    expect(
      refused(() => rolePaths({ stateRoot: root(172), role: 'storage', platform: 'win32' })),
    ).toBe(
      'state-root too long: the domain path is 260 characters, over the 259-character limit (MAX_PATH); choose a shorter state directory',
    )
  })

  it('gives the daemon the control channel and the lock of the state directory', () => {
    for (const platform of ['darwin', 'win32'] as const) {
      const stateRoot = platform === 'win32' ? 'C:\\state' : '/state'
      const paths = rolePaths({ stateRoot, role: 'daemon', platform, home: '/home/u' })
      expect(paths.socket, platform).toBe(controlPath(stateRoot, platform, '/home/u'))
      expect(paths.lock, platform).toBe(
        rolePaths({ stateRoot, role: 'single', platform, home: '/home/u' }).lock,
      )
      expect(paths.lock, platform).not.toBeNull()
    }
    expect(refused(() => rolePaths({ stateRoot: '/state', role: 'daemon', slot: 0 }))).toBe(
      'role daemon takes no slot',
    )
  })

  it('refuses a worker slot that is no whole number from zero up', () => {
    for (const slot of [-1, 1.5, Number.NaN])
      expect(
        refused(() => rolePaths({ stateRoot: '/state', role: 'worker', slot, platform: 'linux' })),
        String(slot),
      ).toBe('role worker needs a slot number')
    expect(
      rolePaths({ stateRoot: '/state', role: 'worker', slot: 0, platform: 'linux' }).socket,
    ).toBe('/state/worker-0.sock')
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

  it.skipIf(process.platform === 'win32')(
    'makes the short directory private, takes it away once it is empty, and leaves one that still holds a socket',
    () => {
      root = realpathSync(mkdtempSync(join(tmpdir(), 'bw-paths-')))
      const deep = join(root, 'y'.repeat(120))
      const short = socketDirectory(deep)
      try {
        expect(short).not.toBe(deep)
        expect(existsSync(short)).toBe(false)
        prepareSocketDirectory(deep)
        expect(statSync(short).mode & 0o777).toBe(0o700)
        prepareSocketDirectory(deep)
        writeFileSync(join(short, 'worker-1.sock'), '')
        releaseSocketDirectory(deep)
        expect(existsSync(short)).toBe(true)
        rmSync(join(short, 'worker-1.sock'))
        releaseSocketDirectory(deep)
        expect(existsSync(short)).toBe(false)
        expect(() => releaseSocketDirectory(deep)).not.toThrow()
      } finally {
        rmSync(short, { recursive: true, force: true })
      }
    },
  )

  it.skipIf(process.platform === 'win32')(
    'refuses a short directory others can enter, and a file in its place',
    () => {
      root = realpathSync(mkdtempSync(join(tmpdir(), 'bw-paths-')))
      const deep = join(root, 'z'.repeat(120))
      const short = socketDirectory(deep)
      try {
        mkdirSync(short, { recursive: true, mode: 0o700 })
        for (const open of [0o750, 0o705, 0o701]) {
          chmodSync(short, open)
          expect(() => prepareSocketDirectory(deep), open.toString(8)).toThrow(
            `${short} is not a private directory of this user`,
          )
        }
        chmodSync(short, 0o700)
        expect(() => prepareSocketDirectory(deep)).not.toThrow()
      } finally {
        rmSync(short, { recursive: true, force: true })
      }
    },
  )

  it.skipIf(process.platform === 'win32')(
    'leaves a state directory that holds its own sockets as it is: not made private, not taken away',
    () => {
      root = realpathSync(mkdtempSync(join(tmpdir(), 'bw-paths-')))
      const own = join(root, 's')
      mkdirSync(own, { mode: 0o755 })
      chmodSync(own, 0o755)
      expect(socketDirectory(own)).toBe(own)
      expect(() => prepareSocketDirectory(own)).not.toThrow()
      expect(statSync(own).mode & 0o777).toBe(0o755)
      releaseSocketDirectory(own)
      expect(existsSync(own)).toBe(true)
    },
  )
})
