import { readSync } from 'node:fs'
import { afterEach, describe, expect, it } from 'vitest'
import { killTree } from '../src/process-tree.ts'
import {
  nodePtyFork,
  openPty,
  spawnHelperExecutable,
  spawnHelperPath,
  type Fork,
  type PtySession,
} from '../src/pty.ts'
import { shellDriver, type Initial } from '../src/terminal-gate-core.ts'

const config: Initial = {
  generation: 'g',
  cwd: '/home/u',
  env: { TERM: 'xterm' },
  columns: 80,
  rows: 24,
  maxChunkBytes: 1024,
  maxControlBytes: 1024,
  betweenSegmentBytes: 1024,
}
const paths = { commands: '/c', observations: '/o' }
const realConfig: Initial = { ...config, cwd: process.cwd() }

const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

const until = async (check: () => boolean, boundMs: number): Promise<boolean> => {
  const deadline = Date.now() + boundMs
  while (Date.now() < deadline) {
    if (check()) return true
    await sleep(25)
  }
  return check()
}

const started: PtySession[] = []

afterEach(() => {
  for (const session of started.splice(0)) killTree(session.pid, 'SIGKILL')
})

describe('nodePtyFork', () => {
  it('answers undefined when the module cannot be loaded or names no fork', () => {
    expect(nodePtyFork(() => undefined)).toBeUndefined()
    expect(nodePtyFork({ native: { fork: 'fork' } } as unknown as () => unknown)).toBeUndefined()
    expect(
      nodePtyFork(() => {
        throw new Error('missing')
      }),
    ).toBeUndefined()
  })

  it.skipIf(process.platform !== 'darwin')('finds the loaded native fork', () => {
    expect(nodePtyFork()).toBeTypeOf('function')
  })
})

describe('openPty', () => {
  it('forks Bash running the driver in the configured terminal', () => {
    const calls: unknown[][] = []
    const fork: Fork = (...args) => {
      calls.push(args)
      return { pid: 10, fd: 0 }
    }
    const onExit = () => undefined
    expect(openPty(fork, { config, script: shellDriver(config, paths), onExit })).toEqual({
      fd: 0,
      pid: 10,
    })
    expect(calls).toEqual([
      [
        '/bin/bash',
        ['--noprofile', '--norc', '-c', shellDriver(config, paths)],
        ['TERM=xterm'],
        '/home/u',
        80,
        24,
        -1,
        -1,
        false,
        '',
        onExit,
      ],
    ])
  })

  it('answers undefined without a fork', () => {
    expect(openPty(undefined, { config, script: '', onExit: () => undefined })).toBeUndefined()
  })

  it.skipIf(process.platform !== 'darwin')('runs a shell and reports its exit', async () => {
    let exited: unknown
    const session = openPty(nodePtyFork(), {
      config: realConfig,
      script: 'exit 7',
      helper: spawnHelperPath() ?? '',
      onExit: code => (exited = code),
    })
    expect(session).toBeDefined()
    started.push(session as PtySession)
    expect(await until(() => exited !== undefined, 5_000)).toBe(true)
    expect(exited).toBe(7)
    expect(await until(() => !alive((session as PtySession).pid), 2_000)).toBe(true)
  })

  it.skipIf(process.platform !== 'darwin')(
    'writes the shell output to the answered fd',
    async () => {
      const session = openPty(nodePtyFork(), {
        config: realConfig,
        script: 'printf omne-pty',
        helper: spawnHelperPath() ?? '',
        onExit: () => undefined,
      })
      expect(session).toBeDefined()
      started.push(session as PtySession)
      let seen = ''
      const until_ = Date.now() + 5_000
      while (!seen.includes('omne-pty') && Date.now() < until_) {
        try {
          const buffer = Buffer.alloc(1_024)
          const read = readSync((session as PtySession).fd, buffer, 0, buffer.length, null)
          seen += buffer.subarray(0, read).toString('utf8')
        } catch {
          await sleep(10)
        }
      }
      expect(seen).toContain('omne-pty')
    },
  )
})

describe('terminating a pty session', () => {
  it.skipIf(process.platform !== 'darwin')(
    'takes the shell whole through the process tree port',
    async () => {
      const session = openPty(nodePtyFork(), {
        config: realConfig,
        script: 'sleep 60 & sleep 60',
        helper: spawnHelperPath() ?? '',
        onExit: () => undefined,
      })
      expect(session).toBeDefined()
      started.push(session as PtySession)
      await sleep(200)
      expect(alive((session as PtySession).pid)).toBe(true)
      expect(killTree((session as PtySession).pid, 'SIGTERM')).toBe(true)
      expect(await until(() => !alive((session as PtySession).pid), 3_000)).toBe(true)
    },
  )
})

describe('spawnHelperPath', () => {
  it.skipIf(process.platform !== 'darwin')(
    'names an executable helper of the loaded node-pty',
    async () => {
      expect(spawnHelperPath()).toMatch(/spawn-helper$/u)
      expect(await spawnHelperExecutable()).toBe(true)
    },
  )
})
