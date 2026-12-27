import { describe, expect, it } from 'vitest'
import {
  dispatchReportWait,
  reportWaitAnswer,
  reportWaitRequest,
} from '@omne-harness/dispatch-tool'
import { writeJsonText } from '@omne-harness/json-text'
import { DISPATCH_CLOSED_RESULT, dispatchExecutor } from '../src/dispatching.ts'
import { saidSegment } from '../src/program.ts'
import { attachAgents } from '../src/port.ts'
import type { ArgumentsOf } from '../src/protocol.ts'
import { CONTEXT, dispatchOf, done, world } from './world.ts'

type World = ReturnType<typeof world>
const ARGS: ArgumentsOf<'dispatch'> = {
  command: 'dispatch',
  params: { mode: 'delegate', agent: 'helper', instruction: 'work 1', expectation: 'three lines' },
}
function segment(w: World) {
  attachAgents({ context: w.context, limits: {}, finish: async () => undefined } as never, w.bound)
  return w.context as never
}
const answered = (dispatch: Parameters<typeof reportWaitAnswer>[0]) => ({
  kind: 'answer' as const,
  value: JSON.parse(writeJsonText(reportWaitAnswer(dispatch))) as unknown,
})

describe('the dispatch command: the first segment', () => {
  it('asks for the dispatch under the reference of the call and suspends on the report wait', async () => {
    const accepted = dispatchOf()
    const w = world({ dispatch: async () => done(accepted) })
    const first = await dispatchExecutor.initial(ARGS, null, segment(w))
    if (!('ok' in first) || first.ok.kind !== 'suspended') throw new Error(JSON.stringify(first))
    expect(first.ok.wait).toEqual({
      kind: 'ask',
      key: 'report',
      contract: dispatchReportWait,
      request: reportWaitRequest(accepted.id),
    })
    expect(first.ok.closedResult).toBe(DISPATCH_CLOSED_RESULT)
    expect(DISPATCH_CLOSED_RESULT).toBe(
      'The dispatch is still in progress: this call stopped waiting, the dispatched work did not stop. Its report, or a word that there is none, will come to this session later as a reminder. Read it with the command show, or take it back with withdraw.',
    )
    expect(JSON.parse(new TextDecoder().decode(first.ok.state))).toEqual({ dispatch: accepted.id })
    expect(w.made('dispatch')).toEqual([
      [
        CONTEXT,
        {
          mode: 'delegate',
          agent: 'helper',
          instruction: 'work 1',
          expectation: 'three lines',
          shape: null,
          call: 'call-1',
        },
      ],
    ])
  })

  it('names the loop of the new session in the request when the call names one, and leaves it out otherwise', async () => {
    const w = world({ dispatch: async () => done(dispatchOf()) })
    const named = { ...ARGS, params: { ...ARGS.params, loop: 'careful' } }
    await dispatchExecutor.initial(named, null, segment(w))
    expect(w.made('dispatch')).toMatchObject([[CONTEXT, { agent: 'helper', loop: 'careful' }]])
    const plain = world({ dispatch: async () => done(dispatchOf()) })
    await dispatchExecutor.initial(ARGS, null, segment(plain))
    expect(plain.made('dispatch')[0]?.[1]).not.toHaveProperty('loop')
  })

  it('names the model and the effort of the new session when the call names them, and a spawn may name no definition (C104)', async () => {
    const w = world({ dispatch: async () => done(dispatchOf()) })
    const named = { ...ARGS, params: { ...ARGS.params, model: 'gpt-x', effort: 'high' as const } }
    await dispatchExecutor.initial(named, null, segment(w))
    const spawn = { command: 'dispatch', params: { mode: 'spawn', instruction: 'work 2' } } as const
    await dispatchExecutor.initial(spawn, null, segment(w))
    expect(w.made('dispatch')).toEqual([
      [
        CONTEXT,
        {
          mode: 'delegate',
          agent: 'helper',
          instruction: 'work 1',
          expectation: 'three lines',
          shape: null,
          call: 'call-1',
          model: 'gpt-x',
          effort: 'high',
        },
      ],
      [
        CONTEXT,
        { mode: 'spawn', instruction: 'work 2', expectation: null, shape: null, call: 'call-1' },
      ],
    ])
  })

  it('suspends the same way on a dispatch that is recalled', async () => {
    const w = world({ dispatch: async () => done(dispatchOf({ state: 'reported' }), true) })
    const first = await dispatchExecutor.initial(ARGS, null, segment(w))
    expect(first).toMatchObject({ ok: { kind: 'suspended' } })
  })
})

describe('the dispatch command: the segment after the wait', () => {
  const state = new TextEncoder().encode(JSON.stringify({ dispatch: dispatchOf().id }))
  const resume = (response: unknown) =>
    dispatchExecutor.resume({ checkpoint: state, response: response as never }, null, {} as never)

  it('completes with the report as the result of the call', async () => {
    const reported = dispatchOf({
      state: 'reported',
      report: { text: 'all done', origin: 'report' },
      expectation: 'three lines',
    })
    const result = await resume(answered(reported))
    if (!('ok' in result) || result.ok.kind !== 'completed') throw new Error(JSON.stringify(result))
    const [head, ...rest] = result.ok.value.split('\n')
    expect(head).toBe('done Agents dispatch')
    expect(JSON.parse(rest.join('\n'))).toEqual({
      dispatch: reported.id,
      session: reported.session,
      state: 'reported',
      report: 'all done',
      reportIs: 'what the dispatched agent handed back',
      expectation: 'three lines',
    })
  })

  it('gives the value of a report held to a shape beside its text; a cut one has no value', async () => {
    const shape = {
      type: 'object',
      properties: { n: { type: 'integer' } },
      required: ['n'],
      additionalProperties: false,
    }
    const reported = dispatchOf({
      state: 'reported',
      report: { text: '{"n": 2}', origin: 'report' },
      shape,
    })
    const result = await resume(answered(reported))
    if (!('ok' in result) || result.ok.kind !== 'completed') throw new Error(JSON.stringify(result))
    expect(JSON.parse(result.ok.value.split('\n').slice(1).join('\n'))).toMatchObject({
      report: '{"n": 2}',
      value: { n: 2 },
    })
    const long = `{"n": 2, "pad": "${'a'.repeat(450_000)}"}`
    const cut = dispatchOf({ state: 'reported', report: { text: long, origin: 'report' }, shape })
    const cutResult = await resume(answered(cut))
    if (!('ok' in cutResult) || cutResult.ok.kind !== 'completed') throw new Error('not completed')
    expect(JSON.parse(cutResult.ok.value.split('\n').slice(1).join('\n'))).not.toHaveProperty(
      'value',
    )
  })

  it('names the shape of the report in the request when the call declares one', async () => {
    const shape = { type: 'object', properties: {}, required: [], additionalProperties: false }
    const w = world({ dispatch: async () => done(dispatchOf()) })
    await dispatchExecutor.initial({ ...ARGS, params: { ...ARGS.params, shape } }, null, segment(w))
    expect(w.made('dispatch')).toMatchObject([[CONTEXT, { shape }]])
  })

  it('says when the report is the last reply of the run, and when it was cut', async () => {
    const long = 'a'.repeat(450_000)
    const reported = dispatchOf({
      state: 'reported',
      report: { text: long, origin: 'final-reply' },
    })
    const result = await resume(answered(reported))
    if (!('ok' in result) || result.ok.kind !== 'completed') throw new Error(JSON.stringify(result))
    const value = JSON.parse(result.ok.value.split('\n').slice(1).join('\n')) as Record<
      string,
      string
    >
    expect(value['reportIs']).toBe('the last reply of the run: the agent handed back no report')
    expect(value['truncated']).toContain('show')
    expect(long.startsWith(value['report'] as string)).toBe(true)
  })

  it('completes a handoff with the session that now has the work', async () => {
    const handed = dispatchOf({ mode: 'handoff', state: 'handed-off' })
    const result = await resume(answered(handed))
    if (!('ok' in result) || result.ok.kind !== 'completed') throw new Error(JSON.stringify(result))
    expect(result.ok.value.split('\n')[0]).toBe('done Agents dispatch')
    expect(JSON.parse(result.ok.value.split('\n').slice(1).join('\n'))).toEqual({
      dispatch: handed.id,
      session: handed.session,
      state: 'handed-off',
      note: 'The work is now in that session, which a person attends. There is no report and it cannot be withdrawn.',
    })
  })
})

describe('the result of a dispatch as an open command ends it', () => {
  it('carries the value of its text to every caller; a segment that has not ended passes through', () => {
    const text = 'done Agents dispatch\n{"dispatch":"d-1","state":"reported"}'
    expect(saidSegment({ ok: { kind: 'completed', value: text } } as never)).toEqual({
      ok: { kind: 'completed', value: { text, data: { dispatch: 'd-1', state: 'reported' } } },
    })
    const suspended = { ok: { kind: 'suspended', state: 'kept' } } as never
    expect(saidSegment(suspended)).toBe(suspended)
  })
})
