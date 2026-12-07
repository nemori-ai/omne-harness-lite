import { agentProtocol } from '@omne-harness/agent-protocol'
import { readTenantText } from '@omne-harness/public-contract'
import { describe, expect, it, vi } from 'vitest'
import { LoopDriver, type AgentClient } from '../src/model/loop-driver.ts'

type End = Readonly<{ kind: string; outcome?: string; reason?: string }>
type Feed = { push(frame: unknown): void; end(end: End): void }

const TEXT =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}'
const TENANT = readTenantText(TEXT)!
const SESSION = `${'0'.repeat(63)}1`
const limits = {
  maxBytes: 100_000,
  maxDepth: 50,
  maxItems: 10_000,
  maxMembers: 100,
  maxStringLength: 10_000,
  maxNumberLength: 100,
}

/** A client whose reads answer from a queue and whose frames the test pushes, one stream per opening. */
function fakeClient(reads: unknown[]) {
  const feeds: Feed[] = []
  const signals: AbortSignal[] = []
  const opens: unknown[] = []
  const read = vi.fn(async (_body: unknown) => reads.shift() ?? { outcome: 'unavailable' })
  const observe = (open: unknown, { signal }: { signal: AbortSignal }) => {
    opens.push(open)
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
  return { client, feeds, signals, read, opens }
}

const settle = () => new Promise(resolve => setTimeout(resolve, 0))
const idle = {
  kind: 'idle',
  next: { pin: { kind: 'named', name: 'default', version: '1' }, graph: {} },
}
const later = () => {
  const due: (() => void)[] = []
  const schedule = (_ms: number, run: () => void) => (due.push(run), () => undefined)
  return { due, schedule }
}

describe('the driver of one session loop', () => {
  it('reads first when somebody starts watching, reads again when the basis changed, and stops for the last', async () => {
    const { client, feeds, signals, read } = fakeClient([{ outcome: 'succeeded', body: idle }])
    const driver = new LoopDriver({ client, tenant: TENANT, session: 's' })
    const stop = driver.subscribe(vi.fn())
    expect(feeds).toHaveLength(1)
    expect(driver.view.link).toBe('open')
    await settle()
    expect(read).toHaveBeenCalledTimes(1)
    expect(driver.view.shown).toEqual(idle)
    feeds[0]!.push({ kind: 'changed' })
    await settle()
    expect(read).toHaveBeenCalledTimes(2)
    const other = driver.subscribe(() => undefined)
    stop()
    expect(signals[0]!.aborted).toBe(false)
    other()
    expect(signals[0]!.aborted).toBe(true)
  })

  it('asks in the shapes the protocol takes: the read and the opening pass its codecs', async () => {
    const { client, read, opens } = fakeClient([])
    new LoopDriver({ client, tenant: TENANT, session: SESSION }).subscribe(() => undefined)
    await settle()
    const asked = read.mock.calls[0]![0]
    expect(
      agentProtocol.operations['read-session-loop'].body.write(asked as never, limits).ok,
    ).toBe(true)
    const open = agentProtocol.observations['observe-session-loop'].open
    expect(open.write(opens[0] as never, limits).ok).toBe(true)
    expect(open.write({ tenant: TEXT, session: SESSION } as never, limits).ok).toBe(false)
  })

  it('opens the frames again after a while when they end, reading first each time, and stops trying once nobody watches', async () => {
    const { due, schedule } = later()
    const { client, feeds, read } = fakeClient([])
    const driver = new LoopDriver({ client, tenant: TENANT, session: 's', schedule })
    const stop = driver.subscribe(() => undefined)
    feeds[0]!.end({ kind: 'unavailable' })
    await settle()
    expect(driver.view.link).toBe('lost')
    expect(due).toHaveLength(1)
    due[0]!()
    expect(feeds).toHaveLength(2)
    expect(driver.view.link).toBe('open')
    await settle()
    expect(read).toHaveBeenCalledTimes(2)
    feeds[1]!.end({ kind: 'refused', outcome: 'basis-unavailable' })
    await settle()
    expect(due).toHaveLength(2)
    stop()
    due[1]!()
    expect(feeds).toHaveLength(2)
  })

  it.each([
    [{ kind: 'refused', outcome: 'denied' }, 'denied'],
    [{ kind: 'refused', outcome: 'not-found' }, 'not-found'],
    [{ kind: 'ended', reason: 'denied' }, 'denied'],
  ] as const)('does not open the frames again once they were refused: %o', async (end, problem) => {
    const { due, schedule } = later()
    const { client, feeds } = fakeClient([])
    const driver = new LoopDriver({ client, tenant: TENANT, session: 's', schedule })
    driver.subscribe(() => undefined)
    await settle()
    feeds[0]!.end(end)
    await settle()
    expect(driver.view.problem).toBe(problem)
    expect(due).toHaveLength(0)
  })

  it('reads an answer that threw as not known, and keeps no answer that came after the last watcher left', async () => {
    const { client, feeds, read } = fakeClient([])
    read.mockImplementationOnce(async () => {
      throw new Error('gone')
    })
    const driver = new LoopDriver({ client, tenant: TENANT, session: 's' })
    const stop = driver.subscribe(() => undefined)
    await settle()
    expect(driver.view.problem).toBe('unreadable')
    read.mockImplementationOnce(async () => ({ outcome: 'succeeded', body: idle }))
    feeds[0]!.push({ kind: 'changed' })
    stop()
    await settle()
    expect(driver.view.shown).toBeNull()
  })
})
