// The daemon's supervision of its children, with children that are not processes: what it writes, when it gives up.
import { describe, expect, it } from 'vitest'
import type { Child } from '../src/daemon-children.ts'
import { socketOf, stopAll, supervise, type Children } from '../src/daemon-supervision.ts'
import { rolePaths } from '../src/local/platform-paths.ts'
import type { S0Record } from '../src/run.ts'
import type { ChildName } from '../src/workers.ts'

type Fall = Readonly<{ name: ChildName; code: number | null; signal: string | null }>

/** Children that fall when the test says so, and come back as the test decides. */
function staged(back: (name: ChildName) => Promise<boolean> = async () => true) {
  let fell: (child: Child) => void = () => undefined
  const started: ChildName[] = []
  const children = {
    fallen: () =>
      new Promise<Child>(resolve => {
        fell = resolve
      }),
    start: async (name: ChildName) => {
      started.push(name)
      return (await back(name)) ? ({ ...name, pid: 77 } as Child) : undefined
    },
    of: () => ({ pid: 77 }) as Child,
  } as unknown as Children
  const fall = ({ name, code, signal }: Fall): void =>
    fell({ ...name, pid: 41, process: { exitCode: code, signalCode: signal } } as unknown as Child)
  return { children, fall, started }
}

const worker: ChildName = { role: 'worker', slot: 1 }
const storage: ChildName = { role: 'storage' }
const turn = (): Promise<void> => new Promise(resolve => setImmediate(resolve))

describe('the supervision of the children of a daemon', () => {
  it('ends without a word when the stop is asked, before or while it waits', async () => {
    const written: S0Record[] = []
    const already = new AbortController()
    already.abort()
    expect(await supervise(staged().children, already.signal, r => written.push(r))).toBeUndefined()
    const later = new AbortController()
    const waiting = supervise(staged().children, later.signal, r => written.push(r))
    later.abort()
    expect(await waiting).toBeUndefined()
    expect(written).toEqual([])
  })

  it('writes how a worker fell and that it runs again, forgets its slot, and says who came back', async () => {
    const { children, fall, started } = staged()
    const written: S0Record[] = []
    const forgot: unknown[] = []
    const returned: unknown[] = []
    const stop = new AbortController()
    const done = supervise(
      children,
      stop.signal,
      record => written.push(record),
      (slot, pid) => forgot.push([slot, pid, started.length]),
      (name, accepting) => void returned.push([name, accepting]),
    )
    fall({ name: worker, code: null, signal: 'SIGKILL' })
    await turn()
    stop.abort()
    expect(await done).toBeUndefined()
    expect(written).toEqual([
      { kind: 'child-exited', role: 'worker', slot: 1, code: null, signal: 'SIGKILL' },
      { kind: 'child-restarted', role: 'worker', slot: 1, pid: 77, accepting: true },
    ])
    expect(started).toEqual([worker])
    // Told with the process that ended, before the slot is started again.
    expect(forgot).toEqual([[1, 41, 0]])
    expect(returned).toEqual([[worker, true]])
  })

  it('says so when the storage service came back without accepting, and forgets no slot for it', async () => {
    const { children, fall } = staged(async () => false)
    const written: S0Record[] = []
    const forgot: number[] = []
    const returned: unknown[] = []
    const stop = new AbortController()
    const done = supervise(
      children,
      stop.signal,
      record => written.push(record),
      slot => forgot.push(slot),
      (name, accepting) => void returned.push([name, accepting]),
    )
    fall({ name: storage, code: 1, signal: null })
    await turn()
    stop.abort()
    await done
    expect(written).toEqual([
      { kind: 'child-exited', role: 'storage', slot: null, code: 1, signal: null },
      { kind: 'child-restarted', role: 'storage', slot: null, pid: 77, accepting: false },
    ])
    expect(forgot).toEqual([])
    expect(returned).toEqual([[storage, false]])
  })

  it('gives up on a child that falls more often than its limit, and says which and how often', async () => {
    for (const [name, max, stableMs] of [
      [worker, 5, 10_000],
      [storage, 3, 60_000],
    ] as const) {
      const { children, fall, started } = staged()
      const written: S0Record[] = []
      const done = supervise(children, new AbortController().signal, r => written.push(r))
      for (let falls = 0; falls <= max; falls += 1) {
        fall({ name, code: 1, signal: null })
        await turn()
      }
      expect(await done).toEqual({
        kind: 'crash-loop',
        role: name.role,
        slot: name.slot ?? null,
        falls: max + 1,
        stableMs,
      })
      expect(started).toHaveLength(max)
      expect(written.filter(record => record.kind === 'child-exited')).toHaveLength(max + 1)
    }
  })

  it('writes no restart when the stop is asked while the child starts again', async () => {
    let come: (back: boolean) => void = () => undefined
    const { children, fall } = staged(() => new Promise(resolve => (come = resolve)))
    const written: S0Record[] = []
    const stop = new AbortController()
    const done = supervise(children, stop.signal, record => written.push(record))
    fall({ name: worker, code: 1, signal: null })
    await turn()
    stop.abort()
    expect(await done).toBeUndefined()
    come(true)
    expect(written.map(record => record.kind)).toEqual(['child-exited'])
  })
})

describe('the sockets and the stop of the children', () => {
  it('gives the storage service its socket, and a worker the socket of its slot counted from one', () => {
    const root = '/state'
    expect(socketOf(root, storage)).toBe(rolePaths({ stateRoot: root, role: 'storage' }).socket)
    expect(socketOf(root, { role: 'worker', slot: 2 })).toBe(
      rolePaths({ stateRoot: root, role: 'worker', slot: 1 }).socket,
    )
    expect(socketOf(root, worker)).not.toBe(socketOf(root, { role: 'worker', slot: 2 }))
  })

  it('stops the workers before the storage service, kills one that does not leave, and reports each', async () => {
    const order: string[] = []
    const leaving = (label: string, obeys: boolean, report?: S0Record): Child => {
      let exit: () => void = () => undefined
      const exited = new Promise<void>(resolve => (exit = resolve))
      return {
        process: {
          kill: (signal: string) => {
            order.push(`${label}:${signal}`)
            if (obeys || signal === 'SIGKILL') exit()
            return true
          },
        },
        exited,
        shutdown: Promise.resolve(obeys ? report : undefined),
      } as unknown as Child
    }
    const said: S0Record = { kind: 'shutdown-result', overall: 'settled' }
    const running = new Map<string, Child>([
      ['storage', leaving('storage', true, said)],
      ['worker-1', leaving('worker-1', true, said)],
      ['worker-2', leaving('worker-2', false)],
    ])
    const children = {
      of: (name: ChildName) =>
        running.get(name.slot === undefined ? 'storage' : `worker-${String(name.slot)}`),
    } as unknown as Children
    const names: ChildName[] = [
      storage,
      worker,
      { role: 'worker', slot: 2 },
      { role: 'worker', slot: 3 },
    ]
    const ended = await stopAll(children, names, () => 20)
    expect(ended).toEqual([
      { role: 'storage', overall: 'settled', report: said },
      { role: 'worker', slot: 1, overall: 'settled', report: said },
      { role: 'worker', slot: 2, overall: 'incomplete' },
      { role: 'worker', slot: 3, overall: 'incomplete' },
    ])
    expect(order.indexOf('storage:SIGTERM')).toBeGreaterThan(order.indexOf('worker-2:SIGKILL'))
    expect(order).toContain('worker-1:SIGTERM')
  })
})
