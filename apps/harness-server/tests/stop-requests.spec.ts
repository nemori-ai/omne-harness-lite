import { describe, expect, it } from 'vitest'
import { EventEmitter } from 'node:events'
import { hearStops, StopRequests } from '../src/stop-requests.ts'
import {
  childStopLimitOf,
  serveStopLimitOf,
  superviseStopLimitOf,
  type StopDeadlines,
} from '../src/stop-limits.ts'

type Step = 'SIGINT' | 'SIGTERM' | 'closed' | 'now'
const after = (steps: readonly Step[]): readonly [stop: boolean, now: boolean] => {
  const requests = new StopRequests()
  for (const step of steps)
    if (step === 'closed') requests.begin('stdin closed')
    else if (step === 'now') requests.now('asked again')
    else requests.signalled(step)
  return [requests.stop.aborted, requests.stopNow.aborted]
}

describe('which request of a stop is the second one', () => {
  it.each<readonly [readonly Step[], boolean, boolean]>([
    [[], false, false],
    [['SIGINT'], true, false],
    [['SIGTERM'], true, false],
    [['closed'], true, false],
    [['closed', 'closed'], true, false],
    // One press in a terminal: `supervise` closes the standard input, and the signal comes as well.
    [['closed', 'SIGINT'], true, false],
    [['SIGINT', 'closed'], true, false],
    [['SIGTERM', 'closed'], true, false],
    [['SIGINT', 'SIGINT'], true, true],
    [['SIGINT', 'SIGTERM'], true, true],
    [['SIGTERM', 'SIGINT'], true, true],
    [['SIGTERM', 'SIGTERM'], true, true],
    [['closed', 'SIGINT', 'SIGINT'], true, true],
    [['closed', 'now'], true, true],
    [['now'], true, true],
  ])('%j', (steps, stop, now) => {
    expect(after(steps)).toEqual([stop, now])
  })

  it('a third adds nothing, and the reason stays that of the first', () => {
    const requests = new StopRequests()
    let told = 0
    requests.stopNow.addEventListener('abort', () => (told += 1))
    for (const signal of ['SIGINT', 'SIGTERM', 'SIGINT', 'SIGINT'] as const)
      requests.signalled(signal)
    expect([told, requests.stop.reason]).toEqual([1, 'SIGINT'])
  })
})

describe('what a process of the server heeds', () => {
  type Said = readonly [event: string, ...given: unknown[]]
  const heard = (role: 'storage' | 'worker' | undefined, connected: boolean, ...said: Said[]) => {
    const requests = new StopRequests()
    const process = Object.assign(new EventEmitter(), { connected, platform: 'darwin' })
    const deaf = hearStops(process as never, requests, role)
    for (const [event, ...given] of said) process.emit(event, ...given)
    deaf()
    expect(process.eventNames()).toEqual([])
    return [requests.stop.aborted, requests.stopNow.aborted]
  }
  const INT: Said = ['SIGINT']
  const TERM: Said = ['SIGTERM']
  const STOP: Said = ['message', { control: 'stop' }]
  const NOW: Said = ['message', { control: 'stop-now' }]
  const BEAT: Said = ['message', { control: 'ping' }]
  const GONE: Said = ['disconnect']

  it.each<readonly [string, readonly Said[], readonly boolean[], readonly boolean[]]>([
    ['a signal of the terminal', [INT, INT], [false, false], [false, false]],
    [
      'a signal to the group, which the worker may have been meant by',
      [TERM, TERM],
      [false, false],
      [true, false],
    ],
    ['a heartbeat', [BEAT], [false, false], [false, false]],
    ['the daemon that says stop', [STOP], [true, false], [true, false]],
    ['the daemon that says not to wait', [NOW], [true, true], [true, true]],
    // Nothing a call answers could be kept any more: the storage service leaves as well.
    ['the daemon that is gone', [GONE], [true, true], [true, true]],
  ])('a child of the daemon, %s', (_, said, storage, worker) => {
    expect(heard('storage', true, ...said)).toEqual(storage)
    expect(heard('worker', true, ...said)).toEqual(worker)
  })

  it('the daemon, and a process of one role that nobody leads, count what comes', () => {
    for (const role of [undefined, 'worker', 'storage'] as const) {
      expect(heard(role, false, INT)).toEqual([true, false])
      expect(heard(role, false, INT, TERM)).toEqual([true, true])
      expect(heard(role, false, ['SIGUSR2'])).toEqual([true, true])
    }
  })
})

describe('who waits for a stop waits longer than what it waits for may take', () => {
  const some = [1, 500, 10_000, 120_000] as const
  const given = [undefined, ...some]
  const combinations: readonly StopDeadlines[] = given.flatMap(shutdown =>
    given.flatMap(drain =>
      given.map(rootDisposal => ({
        ...(shutdown === undefined ? {} : { shutdownDeadlineMs: shutdown }),
        ...(drain === undefined ? {} : { drainDeadlineMs: drain }),
        ...(rootDisposal === undefined ? {} : { rootDisposalDeadlineMs: rootDisposal }),
      })),
    ),
  )
  const own = ({
    shutdownDeadlineMs = 10_000,
    drainDeadlineMs = 120_000,
    rootDisposalDeadlineMs = 10_000,
  }: StopDeadlines) => ({
    worker: drainDeadlineMs + shutdownDeadlineMs + rootDisposalDeadlineMs,
    storage: shutdownDeadlineMs + rootDisposalDeadlineMs,
  })

  it.each(combinations)('%j', deadlines => {
    const { worker, storage } = own(deadlines)
    const workerLimit = childStopLimitOf(deadlines, true)
    const storageLimit = childStopLimitOf(deadlines, false)
    expect(workerLimit).toBeGreaterThan(worker)
    expect(storageLimit).toBeGreaterThan(storage)
    // The storage service is asked only when the workers have left: their times add up.
    expect(serveStopLimitOf(deadlines)).toBeGreaterThan(workerLimit + storageLimit)
    expect(superviseStopLimitOf(deadlines)).toBeGreaterThan(serveStopLimitOf(deadlines))
  })
})
