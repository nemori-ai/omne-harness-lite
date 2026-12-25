import type { SessionId, SessionLineId } from '@omne-harness/session-contract'
import { describe, expect, it } from 'vitest'
import { createSessionLine, type SegmentRead } from '../../../src/rows/session-provider/line.ts'
import { fixtureTenant } from '../../entry/support.ts'

const TENANT = fixtureTenant('a')
const id = (text: string) => text as SessionId
const basis = { owner: 'session', record: 'r', revision: '1', digest: 'd' }

/** `s1` handed off to `s2`, and so on to the last of these; what each records when its successor is created. */
function chainOf(names: readonly string[]): Map<string, SegmentRead> {
  return new Map(
    names.map((name, index): [string, SegmentRead] => {
      const before = names.slice(0, index).map(id)
      const origin = before.at(-1)
      const next = names[index + 1]
      return [
        name,
        {
          session: id(name),
          ...(origin === undefined
            ? {}
            : {
                line: names[0] as SessionLineId,
                relation: { kind: 'handoff', origin, basis, chain: before },
              }),
          ...(next === undefined ? {} : { continuedBy: id(next) }),
        },
      ]
    }),
  )
}

function lines(records: Map<string, SegmentRead>) {
  const line = createSessionLine(async ({ session }) => records.get(session) ?? 'none')
  return { read: (session: string) => line.read({ tenant: TENANT, session: id(session) }) }
}

describe('the line of work a session is on', () => {
  it('is the same from any of its sessions, the first one first', async () => {
    const { read } = lines(chainOf(['s1', 's2', 's3', 's4']))
    const line = { kind: 'line', line: 's1', segments: ['s1', 's2', 's3', 's4'], created: true }
    for (const session of ['s1', 's2', 's3', 's4']) expect(await read(session)).toEqual(line)
  })

  it('of a session that never handed off is its own, also when a dispatch handed work to it', async () => {
    const relation = { kind: 'handoff', origin: id('s0'), basis } as const
    const { read } = lines(
      new Map<string, SegmentRead>([
        ['s1', { session: id('s1') }],
        ['s2', { session: id('s2'), relation }],
      ]),
    )
    for (const session of ['s1', 's2'])
      expect(await read(session)).toEqual({
        kind: 'line',
        line: session,
        segments: [session],
        created: true,
      })
  })

  it('names the session that goes on while it is not there yet, and finds it once it is', async () => {
    const records = chainOf(['s1', 's2', 's3'])
    const last = records.get('s3')!
    records.delete('s3')
    const { read } = lines(records)
    const segments = ['s1', 's2', 's3']
    expect(await read('s1')).toEqual({ kind: 'line', line: 's1', segments, created: false })
    records.set('s3', last)
    expect(await read('s1')).toEqual({ kind: 'line', line: 's1', segments, created: true })
  })

  it('is none for a session this tenant does not have, and unavailable while a record cannot be read', async () => {
    const records = chainOf(['s1', 's2'])
    const { read } = lines(records)
    expect(await read('elsewhere')).toEqual({ kind: 'none' })
    records.set('s2', 'unavailable')
    expect(await read('s1')).toEqual({ kind: 'unavailable' })
    records.set('s1', 'unavailable')
    expect(await read('s1')).toEqual({ kind: 'unavailable' })
  })
})
