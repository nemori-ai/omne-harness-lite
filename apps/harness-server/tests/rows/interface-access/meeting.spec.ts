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

  it('is asked here when this worker holds the tenant, when nobody does or the ledger cannot say, and when there are no peers', async () => {
    const seen: string[] = []
    const here: InspectHere = async () => {
      seen.push('here')
      return { kind: 'client-absent' }
    }
    const holders: (() => Holder | Promise<Holder>)[] = [
      () => ({ owner: 'worker-1', live: true }),
      () => ({ owner: 'worker-2', live: false }),
      () => null,
      () => undefined,
      () => Promise.reject(new Error('the storage service is away')),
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

  it('asks here when the worker that holds the tenant cannot be asked: no client of the tenant is here', async () => {
    const w = workers(['worker-1', 'worker-2', 'worker-3'], () => ({
      owner: 'worker-3',
      live: true,
    }))
    const inspect = meetingInspect(w.peersOf('worker-1'), async () => ({ kind: 'client-absent' }))
    expect(await inspect(TENANT, ASKED)).toEqual({ kind: 'client-absent' })
  })

  it('names its topic once for both sides', () => {
    expect(INSPECT_TOPIC).toBe('interface.inspect')
  })
})
