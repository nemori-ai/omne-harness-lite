// A look an agent asks in one worker reaches the clients of its tenant, who observe at the worker that holds the tenant unit.
import { describe, expect, it } from 'vitest'
import {
  answerInspections,
  INSPECT_TOPIC,
  meetingInspect,
  type InspectHere,
} from '../../../src/rows/interface-access/meeting.ts'

const TENANT = JSON.stringify({ organization: 'org_a', account: 'acc_a' })
const ASKED = { kind: 'look', page: 'settings', mode: 'dark' } as never

type Holder = Readonly<{ owner: string; live: boolean }> | null | undefined

/** Workers that ask one another through answers each of them registered under a topic, and a ledger that says who holds
 *  the unit of the tenant. */
function workers(names: readonly string[], holder: () => Holder | Promise<Holder>) {
  const answerers = new Map<string, Map<string, (asking: unknown) => Promise<unknown>>>()
  const asked: unknown[] = []
  const peersOf = (self: string) => ({
    self,
    answer(topic: string, by: (asking: unknown) => Promise<unknown>) {
      const mine = answerers.get(self) ?? new Map()
      answerers.set(self, mine.set(topic, by))
      return () => void mine.delete(topic)
    },
    async ask(owner: string, topic: string, asking: unknown) {
      const by = answerers.get(owner)?.get(topic)
      if (by === undefined) return { kind: 'failed' as const, diagnostic: 'no such ask' }
      return {
        kind: 'answered' as const,
        answer: JSON.parse(JSON.stringify(await by(asking))) as unknown,
      }
    },
    async holderOf(unit: unknown) {
      asked.push(unit)
      return holder()
    },
    heldBefore: async () => undefined,
  })
  return { peersOf, names, asked }
}

const picture = new Uint8Array([137, 80, 78, 71, 0, 255])

describe('a look asked where the clients of the tenant do not meet', () => {
  it('goes to the worker that holds the unit of the tenant, and its picture comes back byte for byte', async () => {
    const w = workers(['worker-1', 'worker-2', 'worker-3'], () => ({
      owner: 'worker-2',
      live: true,
    }))
    const seen: string[] = []
    const here =
      (name: string): InspectHere =>
      async tenant => {
        seen.push(`${name} ${tenant}`)
        return {
          kind: 'image',
          image: { kind: 'image', bytes: picture, width: 3, height: 2 },
        } as never
      }
    for (const name of w.names) answerInspections(w.peersOf(name), here(name))
    const inspect = meetingInspect(w.peersOf('worker-1'), here('worker-1'))
    const answer = await inspect(TENANT, ASKED)
    expect(seen).toEqual([`worker-2 ${TENANT}`])
    expect(answer).toEqual({
      kind: 'image',
      image: { kind: 'image', bytes: picture, width: 3, height: 2 },
    })
    expect(w.asked).toEqual([
      { scope: { kind: 'tenant', tenant: TENANT }, transactionDomain: 'unit/tenant' },
    ])
  })

  it('is asked here when this worker holds the tenant, when nobody does, and when there are no peers', async () => {
    const seen: string[] = []
    const here: InspectHere = async () => {
      seen.push('here')
      return { kind: 'client-absent' }
    }
    const holders: (() => Holder | Promise<Holder>)[] = [
      () => ({ owner: 'worker-1', live: true }),
      () => null,
    ]
    for (const holder of holders) {
      const w = workers(['worker-1', 'worker-2'], holder)
      for (const name of w.names)
        answerInspections(w.peersOf(name), async () => ({ kind: 'cancelled' }))
      expect(await meetingInspect(w.peersOf('worker-1'), here)(TENANT, ASKED)).toEqual({
        kind: 'client-absent',
      })
    }
    expect(await meetingInspect(undefined, here)(TENANT, ASKED)).toEqual({ kind: 'client-absent' })
    expect(seen).toHaveLength(holders.length + 1)
  })

  it('is unavailable, not a client absent here, when the holder is down or the ledger cannot say who holds the tenant', async () => {
    const seen: string[] = []
    const here: InspectHere = async () => {
      seen.push('here')
      return { kind: 'client-absent' }
    }
    const holders: (() => Holder | Promise<Holder>)[] = [
      () => ({ owner: 'worker-2', live: false }),
      () => undefined,
      () => Promise.reject(new Error('the storage service is away')),
    ]
    for (const holder of holders) {
      const w = workers(['worker-1', 'worker-2'], holder)
      for (const name of w.names)
        answerInspections(w.peersOf(name), async () => ({ kind: 'cancelled' }))
      expect(await meetingInspect(w.peersOf('worker-1'), here)(TENANT, ASKED)).toEqual({
        kind: 'unavailable',
        why: 'holder-away',
      })
    }
    expect(seen).toEqual([])
  })

  it('is unavailable with no reply when the worker that holds the tenant was asked and did not answer', async () => {
    const seen: string[] = []
    const w = workers(['worker-1', 'worker-2', 'worker-3'], () => ({
      owner: 'worker-3',
      live: true,
    }))
    const inspect = meetingInspect(w.peersOf('worker-1'), async () => {
      seen.push('here')
      return { kind: 'client-absent' }
    })
    expect(await inspect(TENANT, ASKED)).toEqual({ kind: 'unavailable', why: 'no-reply' })
    expect(seen).toEqual([])
  })

  it('names its topic once for both sides', () => {
    expect(INSPECT_TOPIC).toBe('interface.inspect')
  })
})

describe('a look whose asker stops waiting', () => {
  const holderIs2 = () => ({ owner: 'worker-2', live: true })

  /** A holder whose look waits until its signal ends, and tells when it was let go. */
  function waitingHolder() {
    const let_go: string[] = []
    const started = Promise.withResolvers<void>()
    const here: InspectHere = (_tenant, _asked, signal) =>
      new Promise(done => {
        started.resolve()
        const go = () => {
          let_go.push('let go')
          done({ kind: 'cancelled' })
        }
        if (signal?.aborted === true) go()
        else signal?.addEventListener('abort', go)
      })
    return { here, let_go, started: started.promise }
  }

  it('answers cancelled at once, and the holder lets its look go, so it holds no place for it', async () => {
    const w = workers(['worker-1', 'worker-2'], holderIs2)
    const holder = waitingHolder()
    answerInspections(w.peersOf('worker-2'), holder.here)
    answerInspections(w.peersOf('worker-1'), async () => ({ kind: 'client-absent' }))
    const stop = new AbortController()
    const answer = meetingInspect(w.peersOf('worker-1'), async () => ({ kind: 'client-absent' }))(
      TENANT,
      ASKED,
      stop.signal,
    )
    await holder.started
    stop.abort()
    expect(await answer).toEqual({ kind: 'cancelled' })
    await new Promise(done => setTimeout(done, 0))
    expect(holder.let_go).toEqual(['let go'])
  })

  it('lets the look go on the holder even when the withdrawal arrives before the look', async () => {
    const w = workers(['worker-1', 'worker-2'], holderIs2)
    const holder = waitingHolder()
    answerInspections(w.peersOf('worker-2'), holder.here)
    const peers = w.peersOf('worker-1')
    const slowed = {
      ...peers,
      async ask(owner: string, topic: string, asking: unknown) {
        if (topic === 'interface.inspect') await new Promise(done => setTimeout(done, 5))
        return peers.ask(owner, topic, asking)
      },
    }
    const stop = new AbortController()
    const answer = meetingInspect(slowed, async () => ({ kind: 'client-absent' }))(
      TENANT,
      ASKED,
      stop.signal,
    )
    stop.abort()
    expect(await answer).toEqual({ kind: 'cancelled' })
    await holder.started
    await new Promise(done => setTimeout(done, 0))
    expect(holder.let_go).toEqual(['let go'])
  })
})
