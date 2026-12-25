import type {
  Dispatch,
  DispatchFailure,
  DispatchId,
  Instant,
  LineRef,
  SessionRef,
  TenantId,
} from '@omne-harness/dispatch-contract'
import { dispatchSchema } from '@omne-harness/dispatch-contract'
import { describe, expect, it } from 'vitest'
import {
  createDispatchReportsSink,
  dispatchEvent,
} from '../../../src/rows/dispatch-notification/sink.ts'
import { DISPATCH_REPORTS } from '../../../src/rows/dispatch-notification/sources.ts'

const ID = `dsp_${'b'.repeat(64)}` as DispatchId
const AT = '2027-03-01T00:00:12.000Z' as Instant

const dispatch = (change: Partial<Dispatch>): Dispatch =>
  dispatchSchema.parse({
    id: ID,
    tenant: 'tenant-1' as TenantId,
    dispatcher: 'session-parent' as SessionRef,
    line: 'session-parent' as LineRef,
    call: 'call-1',
    mode: 'delegate',
    agent: 'coding',
    instruction: 'look into it',
    expectation: null,
    shape: null,
    context: null,
    session: 'session-child' as SessionRef,
    state: 'started',
    report: null,
    failure: null,
    stop: null,
    delivery: { kind: 'pending' },
    notice: 'pending',
    acceptedAt: '2027-03-01T00:00:10.000Z',
    changedAt: AT,
    ...change,
  })

const common = {
  tenant: 'tenant-1',
  source: DISPATCH_REPORTS.name,
  subject: 'coding',
  at: AT,
  locator: { kind: 'session', ref: 'session-child' },
  named: [],
}

describe('the event of a dispatch as one send of dispatch.reports', () => {
  it('a report is delivered, with the report as its body', () => {
    const report = { text: 'the sky is blue', origin: 'final-reply' } as const
    expect(dispatchEvent(dispatch({ state: 'reported', report }))).toEqual({
      ...common,
      eventId: `${ID}:delivered`,
      type: 'delivered',
      title: 'coding 交付了',
      body: 'the sky is blue',
    })
  })

  it('each cause of a failure has its one sentence, followed by the detail', () => {
    const causes: DispatchFailure['cause'][] = [
      'session-not-created',
      'run-failed',
      'run-cancelled',
    ]
    expect(
      causes.map(cause =>
        dispatchEvent(dispatch({ state: 'failed', failure: { cause, detail: 'why' } })),
      ),
    ).toEqual(
      [
        { body: '被派出的会话没有建起来。\nwhy' },
        { body: '被派出的会话运行失败了。\nwhy' },
        { body: '被派出的会话的运行被取消了。\nwhy' },
      ].map(({ body }) => ({
        ...common,
        eventId: `${ID}:failed`,
        type: 'failed',
        title: 'coding 失败了',
        body,
      })),
    )
  })

  it('is no event for a dispatch that neither reported nor failed, and is refused by the sink', async () => {
    const states = ['accepted', 'started', 'withdrawn', 'handed-off'] as const
    expect(states.map(state => dispatchEvent(dispatch({ state })))).toEqual([
      null,
      null,
      null,
      null,
    ])
    const sink = createDispatchReportsSink(() => undefined)
    expect(await sink.told(dispatch({ state: 'withdrawn' }))).toEqual({
      kind: 'refused',
      reason: 'not-an-event',
    })
    const report = { text: 'x', origin: 'report' } as const
    expect(await sink.told(dispatch({ state: 'reported', report }))).toEqual({
      kind: 'unavailable',
    })
  })
})
