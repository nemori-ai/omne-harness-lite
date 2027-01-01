import type { ChildProcess } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_DRAIN_DEADLINE_MS,
  DEFAULT_ROOT_DISPOSAL_DEADLINE_MS,
  DEFAULT_SHUTDOWN_DEADLINE_MS,
} from '../src/local/operator-defaults.ts'
import { superviseStopLimitOf } from '../src/stop-limits.ts'
import { runSupervisor, supervisePlan } from '../src/local/supervise-command.ts'

type Versions = NonNullable<Parameters<typeof runSupervisor>[1]['versions']>

/** A supervisor over children that leave with the given codes, one after another, as soon as they are started. */
function supervised(codes: readonly number[], versions: Versions) {
  const started: (string | undefined)[] = []
  const said: string[] = []
  const left = [...codes]
  const result = runSupervisor(supervisePlan(['--fall-limit', '1']), {
    start(_args, version) {
      started.push(version)
      const stdout = Object.assign(new EventEmitter(), { setEncoding: () => stdout })
      const child = Object.assign(new EventEmitter(), { pid: started.length, stdout })
      queueMicrotask(() => child.emit('exit', left.shift() ?? 0, null))
      return child as unknown as ChildProcess
    },
    stdout: () => {},
    stderr: line => said.push(line),
    onStop: () => () => {},
    versions,
  })
  return { result, started, said }
}

describe('监督者与指针', () => {
  it('这一版以配置错退出，而指针这时已经指着别的一版：起那一版，不停下', async () => {
    let reads = 0
    const run = supervised([2, 2], {
      current: () => ((reads += 1) === 1 ? 'a' : 'b'),
      tell: () => ({ outcome: 'superseded', pointer: null }),
    })
    expect(await run.result).toBe(2)
    expect(run.started).toEqual(['a', 'b'])
    expect(run.said).toContain(
      'supervise: serve left with 2: a configuration error; the pointer names version b by now',
    )
    expect(run.said.at(-1)).toBe(
      'supervise: serve left with 2: a configuration error; it is not started again',
    )
  })

  it('到上限时指针已经指着别的一版：起那一版，倒下的次数从头算', async () => {
    const pointer = { current: 'b', previous: null, settled: false }
    let reads = 0
    const run = supervised([1, 0, 2], {
      current: () => ((reads += 1) === 1 ? 'a' : 'b'),
      tell: started =>
        started === 'a' ? { outcome: 'superseded', pointer } : { outcome: 'no-fallback', pointer },
    })
    expect(await run.result).toBe(2)
    expect(run.started).toEqual(['a', 'b', 'b'])
    expect(run.said).toContain(
      'supervise: version a left with 1, 1 times in a row before it settled; the pointer names version b by now',
    )
  })

  it('到上限时指针读不成：写明，照没有退路停下', async () => {
    const run = supervised([1], {
      current: () => 'a',
      tell: () => {
        throw new Error('current.json is not a pointer')
      },
    })
    expect(await run.result).toBe(1)
    expect(run.said.slice(-2)).toEqual([
      'supervise: the pointer was not read or written: current.json is not a pointer',
      'supervise: version a left with 1, 1 times in a row before it settled; there is no earlier version to go back to; it is not started again',
    ])
  })

  it('要起的时候没有指针指着的版本：写明，不起，以 2 结束', async () => {
    const run = supervised([], {
      current: () => {
        throw new Error('no version is switched to under /r')
      },
      tell: () => ({ outcome: 'superseded', pointer: null }),
    })
    expect(await run.result).toBe(2)
    expect(run.started).toEqual([])
    expect(run.said).toEqual([
      'supervise: no version is switched to under /r; serve is not started',
    ])
  })
})

describe('监督者的超时强停', () => {
  const SHORT =
    '--shutdown-deadline-ms 5 --drain-deadline-ms 60 --root-disposal-deadline-ms 7'.split(' ')

  it('停不下来时，到期限加余量就杀掉', async () => {
    const killed: string[] = []
    const said: string[] = []
    let child: EventEmitter | undefined
    const result = runSupervisor(supervisePlan(['--fall-limit', '1', ...SHORT]), {
      start() {
        const stdout = Object.assign(new EventEmitter(), { setEncoding: () => stdout })
        child = Object.assign(new EventEmitter(), {
          pid: 1,
          stdout,
          stdin: { end: () => {} },
          kill: (signal: string) => {
            killed.push(signal)
            child?.emit('exit', 0, null)
          },
        })
        return child as unknown as ChildProcess
      },
      stdout: () => {},
      stderr: line => said.push(line),
      onStop(stop) {
        queueMicrotask(() => stop('SIGTERM'))
        return () => {}
      },
    })
    expect(await after(result, LIMIT_MS)).toBe(0)
    expect(killed).toEqual(['SIGKILL'])
    expect(said.some(line => line.includes('it is killed'))).toBe(true)
  })

  /** A supervisor asked to stop at once, over a child that leaves when its input ends only if it obeys. */
  async function stopped(args: readonly string[], obeys: boolean) {
    const killed: string[] = []
    const said: string[] = []
    let ended = 0
    let child: EventEmitter | undefined
    const result = await runSupervisor(supervisePlan(['--fall-limit', '1', ...args]), {
      start() {
        const stdout = Object.assign(new EventEmitter(), { setEncoding: () => stdout })
        child = Object.assign(new EventEmitter(), {
          pid: 1,
          stdout,
          stdin: {
            end: () => {
              ended += 1
              if (obeys) queueMicrotask(() => child?.emit('exit', 0, null))
            },
          },
          kill: (signal: string) => {
            killed.push(signal)
            child?.emit('exit', null, signal)
          },
        })
        return child as unknown as ChildProcess
      },
      stdout: () => {},
      stderr: line => said.push(line),
      onStop(stop) {
        queueMicrotask(() => stop('SIGTERM'))
        return () => {}
      },
    })
    return { result, killed, said, ended }
  }

  const LIMITS = { shutdownDeadlineMs: 5, drainDeadlineMs: 60, rootDisposalDeadlineMs: 7 }
  const LIMIT_MS = superviseStopLimitOf(LIMITS)
  const after = async <T>(running: Promise<T>, ms: number): Promise<T> => {
    await vi.advanceTimersByTimeAsync(ms)
    return running
  }
  beforeEach(() => void vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }))
  afterEach(() => void vi.useRealTimers())

  it('强停的期限容得下给 serve 的每一段：排空、关闭、撤根，两种写法都认', async () => {
    const line = `supervise: serve did not leave within ${String(LIMIT_MS)} ms of the stop; it is killed`
    for (const args of [
      SHORT,
      '--shutdown-deadline-ms=5 --drain-deadline-ms=60 --root-disposal-deadline-ms=7'.split(' '),
    ]) {
      const { said, ended, killed } = await after(stopped(args, false), LIMIT_MS)
      expect(said).toContain(line)
      expect([ended, killed]).toEqual([1, ['SIGKILL']])
    }
    expect(LIMIT_MS).toBeGreaterThan(5 + 60 + 7)
  })

  it.skipIf(process.platform === 'win32')(
    '又被要求停一次：用信号告诉 serve 不等了，只告诉一次停止，强停的期限照旧',
    async () => {
      const killed: string[] = []
      let ended = 0
      let again: () => void = () => {}
      const child = Object.assign(new EventEmitter(), {
        pid: 1,
        stdout: Object.assign(new EventEmitter(), { setEncoding: () => child.stdout }),
        stdin: { end: () => (ended += 1) },
        kill: (signal: string) => {
          killed.push(signal)
          child.emit('exit', 5, null)
        },
      }) as unknown as ChildProcess & EventEmitter
      const result = runSupervisor(supervisePlan(SHORT), {
        start: () => child,
        stdout: () => {},
        stderr: () => {},
        onStop(stop, now) {
          queueMicrotask(() => stop('SIGTERM'))
          again = now
          return () => {}
        },
      })
      await vi.advanceTimersByTimeAsync(1)
      again()
      expect(await result).toBe(5)
      expect([ended, killed]).toEqual([1, ['SIGUSR2']])
      again()
      expect(killed).toEqual(['SIGUSR2'])
    },
  )

  it('没给的那几段按 serve 自己的缺省算', async () => {
    const { said } = await after(stopped([], false), superviseStopLimitOf({}))
    expect(said).toContain(
      `supervise: serve did not leave within ${String(superviseStopLimitOf({}))} ms of the stop; it is killed`,
    )
    expect(superviseStopLimitOf({})).toBeGreaterThan(
      DEFAULT_DRAIN_DEADLINE_MS + DEFAULT_SHUTDOWN_DEADLINE_MS + DEFAULT_ROOT_DISPOSAL_DEADLINE_MS,
    )
  })

  it('子进程在输入结束时自己走了，就不杀它', async () => {
    const { result, killed, said, ended } = await after(stopped([], true), 0)
    expect(result).toBe(0)
    expect(ended).toBe(1)
    await vi.advanceTimersByTimeAsync(superviseStopLimitOf({}) + 1)
    expect(killed).toEqual([])
    expect(said.some(line => line.includes('it is killed'))).toBe(false)
  })
})

describe('认出子进程已经在接请求', () => {
  const RECORD = { kind: 'startup-result', accepting: true }
  const STARTUP = `${JSON.stringify({ ...RECORD, rows: 'x'.repeat(2880) })}\n`
  const NEXT = `${JSON.stringify({ kind: 'row-edges', edges: 'y'.repeat(1860) })}\n`

  /** What the supervisor told the pointer, and what it passed on, of a child that wrote these chunks. */
  async function heardOf(chunks: readonly string[]) {
    const told: string[] = []
    const passed: string[] = []
    const settled = Promise.withResolvers<void>()
    let stop: (reason: string) => void = () => {}
    const result = runSupervisor(supervisePlan(['--stable-ms', '1']), {
      start() {
        const stdout = Object.assign(new EventEmitter(), { setEncoding: () => stdout })
        const stdin = { end: () => queueMicrotask(() => child.emit('exit', 0, null)) }
        const child = Object.assign(new EventEmitter(), { pid: 1, stdout, stdin })
        queueMicrotask(() => {
          for (const chunk of chunks) stdout.emit('data', chunk)
        })
        return child as unknown as ChildProcess
      },
      stdout: chunk => passed.push(chunk),
      stderr: () => {},
      onStop(handler) {
        stop = handler
        return () => {}
      },
      versions: {
        current: () => 'a',
        tell: (_started, kind) => {
          told.push(kind)
          settled.resolve()
          return { outcome: 'moved', pointer: null }
        },
      },
    })
    await Promise.race([settled.promise, new Promise(resolve => setTimeout(resolve, 300))])
    stop('the case is over')
    await result
    return { told, passed }
  }

  it.each([
    ['后一行分开到', [STARTUP, NEXT]],
    ['后一行并在同一块里', [STARTUP + NEXT]],
    ['前面还有别的行', [NEXT + STARTUP + NEXT]],
    [
      '这一行自己很长',
      [`${JSON.stringify({ kind: RECORD.kind, rows: 'x'.repeat(9000), accepting: true })}\n`],
    ],
    ['切口落在 kind 中间', [STARTUP.slice(0, 5), STARTUP.slice(5, 12), STARTUP.slice(12), NEXT]],
  ])('%s，都记成站稳，原样转出', async (_name, chunks) => {
    const { told, passed } = await heardOf(chunks)
    expect(told).toEqual(['settled'])
    expect(passed).toEqual(chunks)
  })

  it('一直不换行的输出只留到上限：丢掉那一行余下的，从下一行接着认', async () => {
    const endless = 'z'.repeat(1 << 20)
    const { told, passed } = await heardOf([endless, STARTUP.trimEnd(), '\n', STARTUP])
    expect(told).toEqual(['settled'])
    expect(passed.join('')).toHaveLength(endless.length + 2 * STARTUP.length)
    expect((await heardOf([endless, STARTUP])).told).toEqual([])
  })
})
