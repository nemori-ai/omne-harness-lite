import { expect, it } from 'vitest'
import {
  DISPATCH_STATES,
  noticeDue,
  settleNotice,
  transition,
  type Dispatch,
  type DispatchEvent,
  type DispatchId,
  type DispatchState,
  type Instant,
  type LineRef,
  type SessionRef,
  type TenantId,
} from '@omne-harness/dispatch-contract'

const T0 = '2026-11-20T00:00:00.000Z' as Instant
const T1 = '2026-11-20T00:00:01.000Z' as Instant

const dispatchIn = (state: DispatchState): Dispatch => ({
  id: `dsp_${'a'.repeat(64)}` as DispatchId,
  tenant: 'tenant-1' as TenantId,
  dispatcher: 'session-parent' as SessionRef,
  line: 'session-parent' as LineRef,
  call: 'call-1',
  mode: state === 'handed-off' ? 'handoff' : 'delegate',
  agent: 'helper',
  instruction: 'look into it',
  expectation: null,
  shape: null,
  context: null,
  place: null,
  session: 'session-child' as SessionRef,
  state,
  report: state === 'reported' ? { text: 'the report', origin: 'report' } : null,
  failure: state === 'failed' ? { cause: 'run-failed', detail: 'refused' } : null,
  stop: null,
  delivery: null,
  notice: null,
  loop: null,
  model: null,
  interrupted: null,
  acceptedAt: T0,
  changedAt: T0,
})

const EVENTS: readonly DispatchEvent[] = [
  { kind: 'session-created' },
  { kind: 'session-failed', detail: 'no such definition' },
  { kind: 'report', text: 'another report' },
  { kind: 'run-ended', reply: 'the final reply' },
  { kind: 'run-failed', detail: 'the model refused' },
  { kind: 'run-cancelled', detail: 'cancelled' },
  { kind: 'withdraw', by: 'dispatcher' },
  { kind: 'dispatcher-archived' },
]

it('owes an event exactly on the steps that make a dispatch report or fail', () => {
  const table: Record<string, Record<string, string | null>> = {}
  for (const event of EVENTS) {
    const row: Record<string, string | null> = {}
    for (const state of DISPATCH_STATES) {
      const result = transition(dispatchIn(state), event, T1)
      row[state] = result.kind === 'changed' ? result.next.notice : '-'
    }
    table[event.kind] = row
  }
  expect(table).toEqual({
    'session-created': {
      accepted: null,
      started: '-',
      reported: '-',
      failed: '-',
      withdrawn: '-',
      'handed-off': '-',
    },
    'session-failed': {
      accepted: 'pending',
      started: '-',
      reported: '-',
      failed: '-',
      withdrawn: '-',
      'handed-off': '-',
    },
    report: {
      accepted: '-',
      started: 'pending',
      reported: '-',
      failed: '-',
      withdrawn: '-',
      'handed-off': '-',
    },
    'run-ended': {
      accepted: '-',
      started: 'pending',
      reported: '-',
      failed: '-',
      withdrawn: '-',
      'handed-off': '-',
    },
    'run-failed': {
      accepted: '-',
      started: 'pending',
      reported: '-',
      failed: '-',
      withdrawn: '-',
      'handed-off': '-',
    },
    'run-cancelled': {
      accepted: '-',
      started: 'pending',
      reported: '-',
      failed: '-',
      withdrawn: '-',
      'handed-off': '-',
    },
    withdraw: {
      accepted: null,
      started: null,
      reported: '-',
      failed: '-',
      withdrawn: '-',
      'handed-off': '-',
    },
    'dispatcher-archived': {
      accepted: null,
      started: null,
      reported: '-',
      failed: '-',
      withdrawn: '-',
      'handed-off': '-',
    },
  })
})

it('settles what is owed on taken and refused, and leaves it owed on the other two answers', () => {
  const answers = [
    { kind: 'taken' },
    { kind: 'refused', reason: 'no-such-type' },
    { kind: 'unavailable' },
    { kind: 'unknown' },
  ] as const
  expect(answers.map(answer => [answer.kind, settleNotice(answer)])).toEqual([
    ['taken', 'taken'],
    ['refused', 'refused'],
    ['unavailable', null],
    ['unknown', null],
  ])
  expect(
    [null, 'pending', 'taken', 'refused'].map(notice => noticeDue({ notice } as never)),
  ).toEqual([false, true, false, false])
})

it('reads a record written before the field existed as owing nothing', async () => {
  const { dispatchSchema } = await import('@omne-harness/dispatch-contract')
  const { notice: _notice, ...old } = dispatchIn('reported')
  expect(dispatchSchema.parse(old)).toEqual(dispatchIn('reported'))
})
