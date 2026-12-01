import type { Dispatch, ReportsAnswer } from '@omne-harness/dispatch-contract'
import { isUnfinished, type DispatchReports } from '@omne-harness/dispatch'
import { describe, expect, it } from 'vitest'
import { TENANT, read, started, world } from './world.ts'

/** A teller that answers from a queue and keeps what it was told. */
function teller(...answers: ReportsAnswer[]) {
  const told: Array<Pick<Dispatch, 'id' | 'state' | 'notice'>> = []
  const reports: DispatchReports = {
    async told(dispatch) {
      told.push({ id: dispatch.id, state: dispatch.state, notice: dispatch.notice })
      return answers.shift() ?? { kind: 'unknown' }
    },
  }
  return { told, reports }
}

const reportedWith = async (...answers: ReportsAnswer[]) => {
  const t = teller(...answers)
  const w = world(4, t.reports)
  const dispatch = await started(w)
  await w.registry.report(w.ctx(dispatch.session), 'the report')
  return { w, t, dispatch }
}

describe('the event of a report or a failure is told once, apart from its delivery', () => {
  it.each([
    [{ kind: 'taken' }, 'taken'],
    [{ kind: 'refused', reason: 'no-such-type' }, 'refused'],
    [{ kind: 'unavailable' }, 'pending'],
    [{ kind: 'unknown' }, 'pending'],
  ] as const)('answered %j, the event is %s', async (answer, notice) => {
    const { w, t, dispatch } = await reportedWith(answer, answer)
    const after = await read(w, dispatch.id)
    expect({ notice: after.notice, delivery: after.delivery, told: t.told }).toEqual({
      notice,
      delivery: { kind: 'delivered', to: 'result' },
      // The recorded delivery is a change, so the pass after it tells what is still owed once more.
      told: Array.from({ length: notice === 'pending' ? 2 : 1 }, () => ({
        id: dispatch.id,
        state: 'reported',
        notice: 'pending',
      })),
    })
    expect(isUnfinished(after)).toBe(notice === 'pending')
  })

  it('takes a teller that throws as not known: the event stays owed, the delivery is made', async () => {
    const reports: DispatchReports = { told: () => Promise.reject(new Error('down')) }
    const w = world(4, reports)
    const dispatch = await started(w)
    await w.registry.report(w.ctx(dispatch.session), 'the report')
    const after = await read(w, dispatch.id)
    expect({ notice: after.notice, delivery: after.delivery }).toEqual({
      notice: 'pending',
      delivery: { kind: 'delivered', to: 'result' },
    })
  })

  it('tells what is still owed on the next pass under the same dispatch, and nothing once it is settled', async () => {
    const unavailable = { kind: 'unavailable' } as const
    const { w, t, dispatch } = await reportedWith(unavailable, unavailable, { kind: 'taken' })
    expect(await w.registry.reconcile(TENANT)).toBe('done')
    expect(await w.registry.reconcile(TENANT)).toBe('done')
    expect({
      notice: (await read(w, dispatch.id)).notice,
      told: t.told.map(each => each.notice),
    }).toEqual({
      notice: 'taken',
      told: ['pending', 'pending', 'pending'],
    })
  })

  it('leaves the event owed and the delivery made when no teller is there', async () => {
    const w = world()
    const dispatch = await started(w)
    w.sessions.fate(dispatch.session, { kind: 'failed', detail: 'the model refused' })
    await w.registry.advance(TENANT, dispatch.id)
    const after = await read(w, dispatch.id)
    expect({ state: after.state, notice: after.notice, delivery: after.delivery }).toEqual({
      state: 'failed',
      notice: 'pending',
      delivery: { kind: 'delivered', to: 'result' },
    })
  })
})
