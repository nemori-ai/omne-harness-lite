import { describe, expect, it } from 'vitest'
import { writeThrough } from '../../../src/rows/governance/tenant-settings-write.ts'

type Given = Parameters<typeof writeThrough>
const command = { target: { targetId: 'alpha' }, operationId: 'op-1', requestId: 'req-1' }
const MOVED = { kind: 'rejected', reason: 'basis_changed' } as const
const COMMITTED = { kind: 'committed', revision: '2' } as const

/** A service that voids the first preparations, as when the governance of the tenant moves on under each. */
async function written(voided: number, answer: unknown = MOVED, allowed = Infinity) {
  const prepared: unknown[] = []
  let checks = 0
  const service = {
    getOperation: async () => ({ kind: prepared.length === 0 ? 'not_found' : 'pending' }),
    async prepareChange(_writer: unknown, asked: unknown) {
      prepared.push(asked)
      return prepared.length <= voided ? answer : { kind: 'prepared', preparation: 'one' }
    },
    commitChange: async () => COMMITTED,
  } as unknown as Given[0]
  const refused = { kind: 'denied' } as const
  const beforeWrite = async () => ((checks += 1) > allowed ? refused : null)
  const input = { command, beforeWrite } as unknown as Given[2]
  return { answer: await writeThrough(service, {} as Given[1], input), prepared, checks }
}

describe('a change of a setting while the governance of the tenant moves on', () => {
  it('is prepared again by the same command, and checked again each time', async () => {
    const { answer, prepared, checks } = await written(2)
    expect(answer).toEqual(COMMITTED)
    expect(prepared).toEqual([command, command, command])
    expect(checks).toBe(3)
  })

  it('is given up after a few times, with what the last one answered', async () => {
    const { answer, prepared } = await written(100)
    expect(answer).toEqual(MOVED)
    expect(prepared).toHaveLength(5)
  })

  it('is not made any more once the caller may not', async () => {
    const { answer, prepared } = await written(100, MOVED, 1)
    expect(answer).toEqual({ kind: 'refused', outcome: { kind: 'denied' } })
    expect(prepared).toHaveLength(1)
  })

  it.each(['revision_conflict', 'locked', 'unavailable'])(
    'is not prepared again where it was refused for another reason: %s',
    async reason => {
      const { answer, prepared } = await written(1, { kind: 'rejected', reason })
      expect(answer).toEqual({ kind: 'rejected', reason })
      expect(prepared).toHaveLength(1)
    },
  )
})
