import { describe, expect, it, vi } from 'vitest'
import { LoopDriver, type AgentClient } from '../src/model/loop-driver.ts'

type End = Readonly<{ kind: string }>
type Feed = { push(frame: unknown): void; end(end: End): void }

/** A client whose reads answer from a queue and whose frames the test pushes, one stream per opening. */
function fakeClient(reads: unknown[]) {
  const feeds: Feed[] = []
  const signals: AbortSignal[] = []
  const read = vi.fn(async () => reads.shift() ?? { outcome: 'unavailable' })
  const observe = (_open: unknown, { signal }: { signal: AbortSignal }) => {
    signals.push(signal)
    const queue: { frame?: unknown; end?: End }[] = []
    let wake: (() => void) | null = null
    feeds.push({
      push: frame => (queue.push({ frame }), wake?.()),
      end: end => (queue.push({ end }), wake?.()),
    })
    return (async function* () {
      for (;;) {
        while (queue.length === 0) await new Promise<void>(resolve => (wake = resolve))
        const next = queue.shift()!
        if (next.end !== undefined) return next.end
        yield next.frame
      }
    })()
  }
  const client = {
    'read-session-loop': read,
    observe: { 'observe-session-loop': observe },
  } as unknown as AgentClient
  return { client, feeds, signals, read }
}

const settle = () => new Promise(resolve => setTimeout(resolve, 0))
const idle = {
  kind: 'idle',
  next: { pin: { kind: 'named', name: 'default', version: '1' }, graph: {} },
}

describe('the driver of one session loop', () => {
  it('opens the frames for the first watcher, reads when the basis changed, and stops for the last', async () => {
    const { client, feeds, signals, read } = fakeClient([{ outcome: 'succeeded', body: idle }])
    const driver = new LoopDriver({ client, tenant: 't', session: 's' })
    const seen = vi.fn()
    const stop = driver.subscribe(seen)
    expect(feeds).toHaveLength(1)
    expect(driver.view.link).toBe('open')
    feeds[0]!.push({ kind: 'changed' })
    await settle()
    expect(read).toHaveBeenCalledWith({ tenant: 't', session: 's' })
    expect(driver.view.shown).toEqual(idle)
    const other = driver.subscribe(() => undefined)
    stop()
    expect(signals[0]!.aborted).toBe(false)
    other()
    expect(signals[0]!.aborted).toBe(true)
  })

  it('opens the frames again after a while when they end, and stops trying once nobody watches', async () => {
    const due: (() => void)[] = []
    const { client, feeds } = fakeClient([])
    const driver = new LoopDriver({
      client,
      tenant: 't',
      session: 's',
      schedule: (_ms, run) => (due.push(run), () => undefined),
    })
    const stop = driver.subscribe(() => undefined)
    feeds[0]!.end({ kind: 'unavailable' })
    await settle()
    expect(driver.view.link).toBe('lost')
    expect(due).toHaveLength(1)
    due[0]!()
    expect(feeds).toHaveLength(2)
    expect(driver.view.link).toBe('open')
    feeds[1]!.end({ kind: 'uncertain' })
    await settle()
    stop()
    due[1]!()
    expect(feeds).toHaveLength(2)
  })

  it('does not open the frames again once they were refused', async () => {
    const due: (() => void)[] = []
    const { client, feeds } = fakeClient([])
    const driver = new LoopDriver({
      client,
      tenant: 't',
      session: 's',
      schedule: (_ms, run) => (due.push(run), () => undefined),
    })
    driver.subscribe(() => undefined)
    feeds[0]!.end({ kind: 'refused' })
    await settle()
    expect(driver.view.problem).toBe('denied')
    expect(due).toHaveLength(0)
  })

  it('reads an answer that threw as not known, and keeps no answer that came after the last watcher left', async () => {
    const { client, feeds, read } = fakeClient([])
    read.mockImplementationOnce(async () => {
      throw new Error('gone')
    })
    const driver = new LoopDriver({ client, tenant: 't', session: 's' })
    const stop = driver.subscribe(() => undefined)
    feeds[0]!.push({ kind: 'changed' })
    await settle()
    expect(driver.view.problem).toBe('unreadable')
    read.mockImplementationOnce(async () => ({ outcome: 'succeeded', body: idle }))
    feeds[0]!.push({ kind: 'changed' })
    stop()
    await settle()
    expect(driver.view.shown).toBeNull()
  })
})
