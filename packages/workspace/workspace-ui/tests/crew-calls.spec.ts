import type { WorkspaceOwnCopyBody } from '@omne-harness/workspace-protocol'
import { expect, it } from 'vitest'
import { callStanding, copiesLaid, lineNameOf, type Laid } from '../src/model/crew-calls.ts'
import type { ToolCallTold } from '../src/ports.ts'

const sent = (name: string, isolated = true) => ({
  command: 'dispatch',
  params: { mode: 'delegate', instruction: '…', isolated, name },
})
const call = (given: Partial<ToolCallTold> = {}): ToolCallTold => ({
  session: 'ses_1',
  call: 'ref_1',
  callId: null,
  startedAtMs: 5,
  arguments: sent('运费'),
  state: 'working',
  why: null,
  result: null,
  brief: null,
  gathered: null,
  ...given,
})
const copy = (id: string, given: Partial<WorkspaceOwnCopyBody> = {}): WorkspaceOwnCopyBody => ({
  kind: 'own',
  copy: id,
  source: 'wsi_1',
  startedAtMs: 1,
  changedAtMs: 1,
  name: '运费',
  directory: '/x',
  stage: { kind: 'working', notYet: null },
  session: { session: `ses_${id}`, dispatchedBy: 'ses_1', callId: null, isArchived: false },
  marks: [],
  ...given,
})

it('only work sent out in a copy of its own is a line; any other call of the tool is not', () => {
  expect(lineNameOf(sent('运费'))).toBe('运费')
  for (const other of [
    sent('运费', false),
    sent(' '),
    { command: 'show', params: { isolated: true, name: '运费' } },
    { command: 'dispatch', params: null },
    { command: 'dispatch' },
    null,
    '{"command":',
  ])
    expect(lineNameOf(other)).toBeNull()
})

const idOf = (laid: Laid | undefined) =>
  laid?.kind === 'laid' ? `${laid.copy.copy}${laid.isOld ? ' old' : ''}` : laid?.kind
const laid = (calls: readonly ToolCallTold[], ...rest: Copies) =>
  copiesLaid(calls, ...rest).map(idOf)
type Copies = [readonly WorkspaceOwnCopyBody[], ReadonlyMap<string, WorkspaceOwnCopyBody>?]
const landed = { kind: 'done', landed: { landing: 'l', isOut: false } } as const

it('a call under way has the copy of its name that this session made after it began, and never an earlier one', () => {
  const [old, now] = [
    copy('old', { startedAtMs: 2, stage: landed }),
    copy('now', { startedAtMs: 9 }),
  ]
  expect(laid([call()], [now, old])).toEqual(['now'])
  expect(laid([call()], [old])).toEqual(['none'])
  expect(laid([call({ startedAtMs: null })], [now])).toEqual(['none'])
  const by = { session: 's', dispatchedBy: 'ses_other', callId: null, isArchived: false }
  expect(
    laid(
      [call()],
      [copy('x', { session: by, startedAtMs: 9 }), copy('y', { name: '税', startedAtMs: 9 })],
    ),
  ).toEqual(['none'])
})

it.each(['failed', 'no-result', 'completed', 'writing'] as const)(
  'a call that is %s and told of no session has none, whatever else has its name',
  state => {
    expect(
      laid([call({ state, result: 'too many copies' })], [copy('now', { startedAtMs: 9 })]),
    ).toEqual(['none'])
  },
)

it('two calls of one name: each has its own copy, in the order they were made', () => {
  const [one, other] = [copy('one', { startedAtMs: 6 }), copy('other', { startedAtMs: 7 })]
  const calls = [call({ call: 'a' }), call({ call: 'b' })]
  expect(laid(calls, [other, one])).toEqual(['one', 'other'])
  expect(laid(calls, [one])).toEqual(['one', 'none'])
  const result = '{"session":"ses_one"}'
  expect(
    laid([call({ call: 'a' }), call({ call: 'b', state: 'completed', result })], [one, other]),
  ).toEqual(['other', 'one'])
})

it('once the call told which session the work was in, that one it is, whatever came later', () => {
  const [old, now] = [copy('old'), copy('now', { startedAtMs: 9 })]
  const result = 'done Agents dispatch\n{"dispatch":"dsp_1","session":"ses_old","state":"reported"}'
  expect(laid([call({ state: 'completed', result })], [old, now])).toEqual(['old'])
  expect(laid([call({ state: 'failed', result: 'ended {not json' })], [old, now])).toEqual(['none'])
  const gone = '{"session":"ses_gone"}'
  expect(laid([call({ state: 'completed', result: gone })], [old, now])).toEqual(['none'])
})

it('a copy that names its call is of that call, whatever else its name or time would tell', () => {
  const named = (id: string, callId: string, startedAtMs: number) =>
    copy(id, {
      startedAtMs,
      session: { session: `ses_${id}`, dispatchedBy: 'ses_1', callId, isArchived: false },
    })
  const [one, other] = [named('one', 'call_b', 6), named('other', 'call_a', 7)]
  const calls = [call({ call: 'a', callId: 'call_a' }), call({ call: 'b', callId: 'call_b' })]
  expect(laid(calls, [one, other])).toEqual(['other', 'one'])
  expect(laid([call({ callId: 'call_c' })], [one, other])).toEqual(['none'])
  expect(laid([call({ callId: 'call_b', state: 'failed' })], [one])).toEqual(['one'])
  const [before, again] = [named('before', 'call_0', 1), named('again', 'call_0', 8)]
  expect(laid([call({ callId: 'call_0' })], [before, again])).toEqual(['again'])
})

it('nobody can tell now whose a copy is: what was told of the call before stays, and says it is old', () => {
  const now = copy('now', { startedAtMs: 9 })
  const untold = { ...now, session: null }
  const before = new Map([['ref_1', now]])
  expect(laid([call()], [untold])).toEqual(['untold'])
  expect(laid([call()], [untold], before)).toEqual(['now old'])
  const [kept] = copiesLaid([call()], [untold], before)
  expect(kept?.kind === 'laid' && kept.copy.session).toEqual(now.session)
  expect(laid([call()], [], before)).toEqual(['none'])
  expect(laid([call()], [now], before)).toEqual(['now'])
})

it('with no copy the call stands for itself, and never as a stop nobody made', () => {
  const standing = (
    given: Partial<ToolCallTold>,
    known: Parameters<typeof callStanding>[1] = 'read',
  ) => callStanding(call(given), known)
  expect(standing({})).toEqual({ state: 'inHand', why: '正在派出去' })
  expect(standing({}, 'unread')).toEqual({ state: 'inHand', why: null })
  expect(standing({}, 'untold')).toEqual({ state: 'inHand', why: '现在读不到到哪了' })
  expect(standing({ state: 'completed', brief: '改好了' })).toEqual({
    state: 'completed',
    why: '改好了',
  })
  expect(standing({ state: 'failed' })).toEqual({ state: 'failed', why: null })
  expect(standing({ state: 'no-result', why: 'denied' }).state).toBe('refused')
  expect(standing({ state: 'no-result' }).state).toBe('unknown')
})
