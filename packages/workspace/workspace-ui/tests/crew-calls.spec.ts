import type { WorkspaceOwnCopyBody } from '@omne-harness/workspace-protocol'
import { expect, it } from 'vitest'
import { callStanding, copyOf, lineNameOf } from '../src/model/crew-calls.ts'
import type { ToolCallTold } from '../src/ports.ts'

const sent = (name: string, isolated = true) => ({
  command: 'dispatch',
  params: { mode: 'delegate', instruction: '…', isolated, name },
})
const call = (given: Partial<ToolCallTold> = {}): ToolCallTold => ({
  session: 'ses_1',
  call: 'ref_1',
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
  session: { session: `ses_${id}`, dispatchedBy: 'ses_1', isArchived: false },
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

it('its copy is that of its name which this session sent out, the latest of them', () => {
  const [old, now] = [copy('old'), copy('now', { startedAtMs: 9 })]
  expect(copyOf(call(), [old, now])).toBe(now)
  const elsewhere = copy('x', {
    session: { session: 's', dispatchedBy: 'ses_other', isArchived: false },
  })
  expect(
    copyOf(call(), [elsewhere, copy('y', { name: '税' }), copy('z', { session: null })]),
  ).toBeNull()
})

it('once the call told which session the work was in, that one it is, whatever came later', () => {
  const [old, now] = [copy('old'), copy('now', { startedAtMs: 9 })]
  const result = 'done Agents dispatch\n{"dispatch":"dsp_1","session":"ses_old","state":"reported"}'
  expect(copyOf(call({ state: 'completed', result }), [old, now])).toBe(old)
  expect(copyOf(call({ state: 'failed', result: 'ended {not json' }), [old, now])).toBe(now)
})

it('with no copy the call stands for itself, and never as a stop nobody made', () => {
  const standing = (given: Partial<ToolCallTold>, isKnown = true) =>
    callStanding(call(given), isKnown)
  expect(standing({})).toEqual({ state: 'inHand', why: '正在派出去' })
  expect(standing({}, false)).toEqual({ state: 'inHand', why: null })
  expect(standing({ state: 'completed', brief: '改好了' })).toEqual({
    state: 'completed',
    why: '改好了',
  })
  expect(standing({ state: 'failed' })).toEqual({ state: 'failed', why: null })
  expect(standing({ state: 'no-result', why: 'denied' }).state).toBe('refused')
  expect(standing({ state: 'no-result' }).state).toBe('unknown')
})
