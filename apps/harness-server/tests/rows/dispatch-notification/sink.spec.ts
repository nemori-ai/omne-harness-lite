import type {
  Dispatch,
  DispatchFailure,
  DispatchId,
  Instant,
  Landing,
  SessionRef,
  TenantId,
} from '@omne-harness/dispatch-contract'
import { dispatchSchema } from '@omne-harness/dispatch-contract'
import type { SendRequestInput } from '@omne-harness/notification-contract'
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
  place: null,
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

  it('an inner step of a workflow says the same under types of its own; the workflow itself does not', () => {
    const report = { text: 'the sky is blue', origin: 'final-reply' } as const
    const failure = { cause: 'run-failed', detail: 'why' } as const
    const ends = [
      { state: 'reported', report },
      { state: 'failed', failure },
    ] as const
    const told = (change: Partial<Dispatch>) =>
      ends.map(end => dispatchEvent(dispatch({ ...end, ...change })))
    const plain = told({})
    expect(told({ isInnerStep: true })).toEqual(
      plain.map(event => ({
        ...event,
        eventId: `${ID}:step-${String(event?.type)}`,
        type: `step-${String(event?.type)}`,
      })),
    )
    expect(told({ mode: 'workflow' })).toEqual(plain)
  })

  it('an inner step is declared off for everyone until asked for; the rest reach the person weakly', () => {
    expect(
      DISPATCH_REPORTS.types.map(({ name, defaults, subscribable }) => [
        name,
        defaults,
        subscribable,
      ]),
    ).toEqual(
      [
        ['delivered', { person: 'weak', agent: 'off' }],
        ['failed', { person: 'weak', agent: 'off' }],
        ['step-delivered', { person: 'off', agent: 'off' }],
        ['step-failed', { person: 'off', agent: 'off' }],
      ].map(cell => [...cell, ['person', 'agent']]),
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
    const sink = createDispatchReportsSink(
      () => undefined,
      async (_tenant, session) => session,
    )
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

describe('the event of work in copies of its own (DP-18)', () => {
  const NONE = { count: 0, first: [] }
  const part = {
    source: '/src/shop',
    copy: 'wsi_1',
    landed: { count: 3, first: ['a.ts', 'b.ts', 'c.ts'] },
    left: NONE,
    checked: { kind: 'passed', command: 'pnpm test' },
  } as const
  const REPORT = { text: 'all tests pass', origin: 'report' } as const
  const told = (landing: Landing) =>
    dispatchEvent(dispatch({ state: 'reported', name: '运费', report: REPORT, landing }))

  it.each<[Landing, string, string]>([
    [
      { kind: 'landed', reason: null, parts: [part] },
      '运费 交付了',
      '/src/shop：合进来 3 个文件，检查过了（pnpm test）。',
    ],
    [{ kind: 'no-changes', reason: null, parts: [] }, '运费 交付了', '没有改动文件。'],
    [
      {
        kind: 'stopped',
        reason: 'cart.ts 第 9 行',
        parts: [{ ...part, landed: NONE, left: part.landed, checked: null }],
      },
      '运费 停下了，没合进去',
      '卡在：cart.ts 第 9 行\n/src/shop：合进来 0 个文件，还有 3 个只在副本里。',
    ],
    [
      {
        kind: 'unknown',
        reason: 'the copy cannot be read: x',
        parts: [{ ...part, landed: NONE, left: null, checked: null }],
      },
      '运费 合进去没有还不知道',
      '卡在：the copy cannot be read: x\n/src/shop：合进来 0 个文件，副本读不了，还剩几个不知道。',
    ],
    [
      {
        kind: 'stopped',
        reason: 'b.ts 只读',
        parts: [{ ...part, left: NONE, checked: { kind: 'unchecked', reason: '命令起不来' } }],
      },
      '运费 只写进去一部分',
      '卡在：b.ts 只读\n/src/shop：合进来 3 个文件，没验过：命令起不来。',
    ],
  ])('is titled and begins by the records of landing, then the report', (landing, title, body) => {
    expect(told(landing)).toMatchObject({ title, body: `${body}\n\nall tests pass` })
  })
  it('goes with the conversation of the session that dispatched it, not the dispatched one', async () => {
    const places: unknown[] = []
    const sending = {
      send: async (_ctx: unknown, request: SendRequestInput) => {
        places.push(request.event.place)
        return { kind: 'unknown' }
      },
    } as never
    const top = async (tenant: string, session: string) => `${tenant}/${session}/top`
    const report = { text: 'x', origin: 'report' } as const
    await createDispatchReportsSink(() => sending, top).told(
      dispatch({ state: 'reported', report }),
    )
    expect(places).toEqual(['tenant-1/session-parent/top'])
  })
})
