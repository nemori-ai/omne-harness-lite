// A look an agent asks in one worker reaches the clients of its tenant, who observe at the worker the front door pins
// the tenant to.
import { describe, expect, it } from 'vitest'
import {
  answerInspections,
  INSPECT_TOPIC,
  meetingInspect,
  type InspectHere,
} from '../../../src/rows/interface-access/meeting.ts'
import { meetingOf } from '../../../src/route-request.ts'

const TENANT = JSON.stringify({ organization: 'org_a', account: 'acc_a' })
const ASKED = { kind: 'look', page: 'settings', mode: 'dark' } as never

/** Workers that ask one another through answers each of them registered under a topic. */
function workers(names: readonly string[]) {
  const answerers = new Map<string, Map<string, (asking: unknown) => Promise<unknown>>>()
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
  })
  return { peersOf, names }
}

const picture = new Uint8Array([137, 80, 78, 71, 0, 255])

describe('a look asked where the clients of the tenant do not meet', () => {
  it('goes to the worker the tenant meets at, and its picture comes back byte for byte', async () => {
    const w = workers(['worker-1', 'worker-2', 'worker-3'])
    const meeting = meetingOf(TENANT, w.names) as string
    const asker = w.names.find(name => name !== meeting) as string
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
    const inspect = meetingInspect(w.peersOf(asker), () => w.names, here(asker))
    const answer = await inspect(TENANT, ASKED)
    expect(seen).toEqual([`${meeting} ${TENANT}`])
    expect(answer).toEqual({
      kind: 'image',
      image: { kind: 'image', bytes: picture, width: 3, height: 2 },
    })
  })

  it('is asked here when this worker is where the tenant meets, or when there are no peers', async () => {
    const w = workers(['worker-1', 'worker-2'])
    const meeting = meetingOf(TENANT, w.names) as string
    const seen: string[] = []
    const here: InspectHere = async () => {
      seen.push('here')
      return { kind: 'client-absent' }
    }
    expect(await meetingInspect(w.peersOf(meeting), () => w.names, here)(TENANT, ASKED)).toEqual({
      kind: 'client-absent',
    })
    expect(await meetingInspect(undefined, () => w.names, here)(TENANT, ASKED)).toEqual({
      kind: 'client-absent',
    })
    expect(seen).toEqual(['here', 'here'])
  })

  it('asks here when the worker the tenant meets at cannot be asked: no client of the tenant is here', async () => {
    const w = workers(['worker-1', 'worker-2', 'worker-3'])
    const meeting = meetingOf(TENANT, w.names) as string
    const asker = w.names.find(name => name !== meeting) as string
    const inspect = meetingInspect(
      w.peersOf(asker),
      () => w.names,
      async () => ({ kind: 'client-absent' }),
    )
    expect(await inspect(TENANT, ASKED)).toEqual({ kind: 'client-absent' })
  })

  it('names its topic once for both sides', () => {
    expect(INSPECT_TOPIC).toBe('interface.inspect')
  })
})
