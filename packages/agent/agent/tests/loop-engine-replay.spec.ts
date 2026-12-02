import { describe, expect, it } from 'vitest'
import {
  foldLoopRecord,
  type ActionId,
  type AgentExecutionId,
  type InputBatchId,
  type LoopData,
  type LoopRecordEntry,
} from '@omne-harness/agent-contract'
import { scriptedLoops, type LoopScript } from '@omne-harness/agent-contract/testing'
import { wake } from '../src/engine/replay.ts'

const ADOPTED: LoopRecordEntry = {
  kind: 'adopted',
  adoption: { name: 'reader', version: '1', startedAt: 1_700_000_000_000, seed: 7 },
}
const taken: LoopRecordEntry[] = [
  { kind: 'taken', call: 1, batch: 'batch-1' as InputBatchId },
  {
    kind: 'fed',
    call: 1,
    answer: { kind: 'inline', value: { inputs: [{ id: 'in-1', text: 'hi' }] } },
  },
]
const README = { path: 'README.md' }
const asked = (tool: string, call = 2, args: LoopData = README): LoopRecordEntry => ({
  kind: 'asked',
  call,
  target: { kind: 'tool', tool, action: `loop-call-${call}` as ActionId },
  request: { name: tool, arguments: args },
})
type Point = Extract<LoopRecordEntry, { kind: 'agent-pass' }>['point']
const passed = (call: number, point: Point): LoopRecordEntry[] => [
  { kind: 'agent-pass', call, point, action: null, chain: [] },
  { kind: 'agent-passed', call, point, action: null, outcome: 'go', effect: null },
]
const issued = (tool: string, call = 2): LoopRecordEntry[] => [
  asked(tool, call),
  ...passed(call, 'before_action'),
  { kind: 'issued', call, target: { kind: 'tool', tool, action: `loop-call-${call}` as ActionId } },
]
const fedTool: LoopRecordEntry = {
  kind: 'fed',
  call: 2,
  answer: { kind: 'inline', value: { ok: true, text: 'read' } },
}

const reader: LoopScript = async call => {
  const batch = (await call('take')) as { inputs: { text: string }[] }
  const read = (await call('tool', { name: 'Files', arguments: README })) as {
    text: string
  }
  return call('finish', `${batch.inputs[0]?.text ?? ''}: ${read.text}`)
}

async function woke(
  scripts: Readonly<Record<string, LoopScript>>,
  entries: LoopRecordEntry[],
  source = 'reader',
) {
  const folded = foldLoopRecord(entries)
  if (!('ok' in folded)) throw new Error(`the record breaks ${folded.failure.rule}`)
  const answers = new Map<number, LoopData>()
  for (const entry of entries)
    if (entry.kind === 'fed' && entry.answer.kind === 'inline')
      answers.set(entry.call, entry.answer.value)
  const answer = await wake(scriptedLoops<string>(scripts).programs, {
    principal: 'p',
    tenant: 't' as never,
    execution: 'exec-1' as AgentExecutionId,
    source,
    view: folded.ok,
    answers,
  })
  if (!('ok' in answer)) throw new Error(`the wake failed: ${JSON.stringify(answer)}`)
  return answer.ok
}

describe('a wake replays the decider against its record', () => {
  it('asks the first call of a record that holds only the adoption', async () => {
    expect(await woke({ reader }, [ADOPTED])).toEqual({
      kind: 'asked',
      calls: [{ call: 1, request: { kind: 'take', wait: false } }],
    })
  })

  it('answers the same for the same record, every time it is computed', async () => {
    for (const record of [
      [ADOPTED, ...taken],
      [ADOPTED, ...taken, asked('Files')],
      [ADOPTED, ...taken, ...issued('Files')],
      [ADOPTED, ...taken, ...issued('Files'), fedTool],
    ]) {
      const first = await woke({ reader }, record)
      expect(await woke({ reader }, record)).toEqual(first)
    }
    for (const waits of [[asked('Files')], issued('Files')])
      expect(await woke({ reader }, [ADOPTED, ...taken, ...waits])).toEqual({ kind: 'waiting' })
    expect(await woke({ reader }, [ADOPTED, ...taken, ...issued('Files'), fedTool])).toEqual({
      kind: 'asked',
      calls: [{ call: 3, request: { kind: 'finish', reply: 'hi: read' } }],
    })
  })

  it('diverges at the call k where the decider asks otherwise than the record holds', async () => {
    expect(await woke({ reader }, [ADOPTED, ...taken, ...issued('Shell')])).toEqual({
      kind: 'diverged',
      call: 2,
      reason: 'the record has tool Shell, not tool Files',
    })
    expect(
      await woke({ reader }, [ADOPTED, ...taken, asked('Files', 2, { path: 'LICENSE' })]),
    ).toEqual({
      kind: 'diverged',
      call: 2,
      reason: 'the record asked tool Files with other arguments',
    })
    expect(await woke({ reader }, [ADOPTED, ...issued('Files', 1)])).toEqual({
      kind: 'diverged',
      call: 1,
      reason: 'the record has tool Files, not take()',
    })
  })

  it('reads model() and act() against the calls the record asked', async () => {
    const model: LoopRecordEntry = {
      kind: 'asked',
      call: 2,
      target: { kind: 'model', action: 'loop-call-2' as ActionId },
      request: null,
    }
    const acting: LoopScript = async call => {
      await call('take')
      await call('model')
      return call('act', { ids: ['call-b'] })
    }
    const fedModel: LoopRecordEntry = {
      kind: 'fed',
      call: 2,
      answer: { kind: 'inline', value: { ok: true, text: '', actions: [] } },
    }
    const act: LoopRecordEntry = {
      kind: 'asked',
      call: 3,
      target: { kind: 'act', actions: ['step-2/tool/0' as ActionId] },
      request: { model: 2, ids: ['call-a'] },
    }
    expect(await woke({ reader }, [ADOPTED, ...taken, model])).toEqual({
      kind: 'diverged',
      call: 2,
      reason: 'the record has asked model, not tool Files',
    })
    expect(await woke({ acting }, [ADOPTED, ...taken, model], 'acting')).toEqual({
      kind: 'waiting',
    })
    expect(
      await woke(
        { acting },
        [
          ADOPTED,
          ...taken,
          model,
          ...passed(2, 'before_model_call'),
          { kind: 'issued', call: 2, target: { kind: 'model', action: 'loop-call-2' as ActionId } },
          fedModel,
          act,
        ],
        'acting',
      ),
    ).toEqual({
      kind: 'diverged',
      call: 3,
      reason: 'the record has asked act, not act(call-b)',
    })
  })

  it('diverges when the record feeds a call the decider never asks', async () => {
    const short: LoopScript = async call => {
      await call('take')
      return 'done early'
    }
    expect(
      await woke({ short }, [ADOPTED, ...taken, ...issued('Files'), fedTool], 'short'),
    ).toMatchObject({
      kind: 'diverged',
      call: 2,
    })
  })

  it('reads a return as finish and a throw as fail', async () => {
    const returns: LoopScript = async () => 'all done'
    const throws: LoopScript = async () => {
      throw new RangeError('out of plan')
    }
    expect(await woke({ returns }, [ADOPTED], 'returns')).toEqual({
      kind: 'asked',
      calls: [{ call: 1, request: { kind: 'finish', reply: 'all done' } }],
    })
    expect(await woke({ throws }, [ADOPTED], 'throws')).toEqual({
      kind: 'asked',
      calls: [
        {
          call: 1,
          request: {
            kind: 'fail',
            reason: 'RangeError: out of plan',
            cannotFit: false,
            vetoable: true,
          },
        },
      ],
    })
  })

  it('diverges on a call the vocabulary has no request for', async () => {
    const nameless: LoopScript = async call => call('tool', { arguments: {} })
    const unknown: LoopScript = async call => call('sleep')
    expect(await woke({ nameless }, [ADOPTED], 'nameless')).toEqual({
      kind: 'diverged',
      call: 1,
      reason: 'tool() takes { name, arguments }',
    })
    expect(await woke({ unknown }, [ADOPTED], 'unknown')).toEqual({
      kind: 'diverged',
      call: 1,
      reason: 'sleep is not a call a loop can make',
    })
  })
})
