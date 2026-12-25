import { describe, expect, it } from 'vitest'
import { decodeStepId } from '@omne-harness/agent-contract'
import {
  decodeModelOperationId,
  decodeOutputCursor,
  decodeResultVersion,
  type ModelFaultCause,
  type ResultPart,
  type Settlement,
  type Termination,
} from '@omne-harness/model-contract'
import { consumeModelResult, noReplyReason } from '../src/model-result.ts'
import { parts as readParts, settlement as decodeSettlement } from '../src/receiving-values.ts'
import { acceptedInput, evidence, execution, ok, producedResult } from './journal-support.ts'

const step = ok(decodeStepId('step-1'))
const text: ResultPart = {
  kind: 'sealed',
  trims: [],
  block: {
    kind: 'text',
    id: acceptedInput('reply').content.blocks[0].id,
    visibility: { toHuman: true, toModel: true },
    text: 'the answer',
  },
}
const half: ResultPart = { kind: 'partial', content: 'text', value: 'half', trims: [] }
const completed: Termination = { kind: 'completed', reason: 'stop' }
const failed = (cause: ModelFaultCause): Termination =>
  ({
    kind: 'failed',
    fault: { cause, diagnostic: 'response-body-lost', upstreamStatus: null },
  }) as Termination
const interrupted: Termination = {
  kind: 'interrupted',
  control: ok(decodeModelOperationId('mop_control')),
}

function settlement(termination: Termination): Settlement {
  return {
    version: ok(decodeResultVersion('mrver_1')),
    termination,
    cursor: ok(decodeOutputCursor('1')),
    source: evidence('settled'),
  }
}

function consumed(termination: Termination, parts: readonly ResultPart[]) {
  return ok(
    consumeModelResult([execution(), step], {
      produced: producedResult('call-1'),
      settlement: settlement(termination),
      parts,
    }),
  )
}

describe('consumeModelResult sorts a settled main call into reply, interrupted or unusable', () => {
  it('a completed call with a sealed block and no partial part is a reply', () => {
    expect(consumed(completed, [text])).toMatchObject({
      kind: 'reply',
      reply: { role: 'assistant' },
    })
  })

  it.each([
    ['without content', []],
    ['with a partial part only', [half]],
  ])('an interrupted call %s is interrupted, not a failure', (_name, parts) => {
    expect(consumed(interrupted, parts)).toMatchObject({ kind: 'interrupted' })
  })

  it.each([
    ['upstream-unavailable without content', failed('upstream-unavailable'), []],
    ['stream-lost without content', failed('stream-lost'), []],
    ['a refused credential', failed('credential'), []],
    ['a fault that does not pass, after a whole text', failed('upstream-protocol'), [text]],
    ['a fault that does not pass, with part of a text', failed('input-rejected'), [half]],
  ])(
    'a failed call that left nothing to go on from is unusable: %s',
    (_name, termination, parts) => {
      const result = consumed(termination, parts)
      expect(result.kind).toBe('unusable')
      expect(Object.hasOwn(result, 'nature')).toBe(false)
    },
  )

  it('a completed call that was not cut at a limit and still holds a partial part breaks what Model promises: no result', () => {
    const broken = consumeModelResult([execution(), step], {
      produced: producedResult('call-1'),
      settlement: settlement(completed),
      parts: [text, half],
    })
    expect(broken).toMatchObject({
      failure: {
        kind: 'invalid',
        field: 'result',
        reason: 'partial-without-limit',
        disclosed:
          'the model result holds a half-written block though the call was not cut at a limit',
      },
    })
  })

  it('a completed call without content is unusable', () => {
    const result = consumed(completed, [])
    expect(result).toMatchObject({ kind: 'unusable' })
    expect(noReplyReason(result)).toBe('no-reply')
  })
})

describe('consumeModelResult takes a call cut at a limit as a truncated reply, whatever it holds', () => {
  const cut = (truncation: 'output-budget' | 'buffer-budget'): Termination => ({
    kind: 'completed',
    reason: 'limit',
    truncation,
  })
  const halfCall: ResultPart = {
    kind: 'partial',
    content: 'tool-arguments',
    tool: 'Files',
    value: '{"path":',
    trims: [],
  }

  it('every block sealed: all of them are the reply, and nothing was dropped', () => {
    const result = consumed(cut('output-budget'), [text])
    expect(result).toMatchObject({ kind: 'truncated', source: 'output-budget', dropped: [] })
    expect(result.kind === 'truncated' && result.reply?.blocks).toEqual([
      (text as Extract<ResultPart, { kind: 'sealed' }>).block,
    ])
  })

  it('some blocks half-written: the sealed ones are the reply, the others are named as dropped', () => {
    const result = consumed(cut('buffer-budget'), [text, half, halfCall])
    expect(result).toMatchObject({
      kind: 'truncated',
      source: 'buffer-budget',
      dropped: [{ kind: 'text' }, { kind: 'tool-call', name: 'Files' }],
    })
    expect(result.kind === 'truncated' && result.reply?.blocks).toHaveLength(1)
  })

  it('nothing sealed: there is no reply to put in the history, and it is still a truncated reply', () => {
    expect(consumed(cut('output-budget'), [half])).toMatchObject({
      kind: 'truncated',
      reply: null,
      dropped: [{ kind: 'text' }],
    })
    expect(consumed(cut('output-budget'), [])).toMatchObject({
      kind: 'truncated',
      reply: null,
      dropped: [],
    })
  })
})

describe('consumeModelResult takes a reply whose stream broke off as one cut short, when the fault can pass', () => {
  const halfCall: ResultPart = {
    kind: 'partial',
    content: 'tool-arguments',
    tool: 'Files',
    value: '{"path":',
    trims: [],
  }

  it.each(['stream-lost', 'upstream-unavailable', 'runtime-lost'] as const)(
    'after %s the sealed blocks are the reply and the half-written ones are named as dropped',
    cause => {
      const result = consumed(failed(cause), [text, halfCall])
      expect(result).toMatchObject({
        kind: 'truncated',
        source: 'stream-broken',
        dropped: [{ kind: 'tool-call', name: 'Files' }],
      })
      expect(result.kind === 'truncated' && result.reply?.blocks).toEqual([
        (text as Extract<ResultPart, { kind: 'sealed' }>).block,
      ])
    },
  )

  it('with nothing sealed there is no reply to put in the history', () => {
    expect(consumed(failed('stream-lost'), [half])).toMatchObject({
      kind: 'truncated',
      source: 'stream-broken',
      reply: null,
      dropped: [{ kind: 'text' }],
    })
  })
})

describe('noReplyReason', () => {
  it('names the fault of a failed call, whether it delivered content or not', () => {
    expect(noReplyReason(consumed(failed('stream-lost'), [half]))).toBe(
      'model-failed/stream-lost/response-body-lost',
    )
    expect(noReplyReason(consumed(failed('credential'), []))).toBe(
      'model-failed/credential/response-body-lost',
    )
  })
})

describe('consumeModelResult keeps the reasoning state of a result that carries a replay range (C11)', () => {
  const thinking: ResultPart = {
    kind: 'sealed',
    trims: [],
    block: {
      kind: 'thinking',
      id: 'k1' as never,
      visibility: { toHuman: true, toModel: true },
      text: 'why',
    },
  }
  const state: ResultPart = {
    kind: 'sealed',
    trims: [],
    block: {
      kind: 'reasoning_state',
      id: 's1' as never,
      visibility: { toHuman: false, toModel: true },
      payload: { kind: 'string', value: 'SEALED' },
      pairs: ['k1' as never],
    },
  }
  const range = { scope: 'vendor/model', format: 'f1', prefix: 'h:1.s:2.t:3.p:4' }
  const of = (replay: Settlement['replay'] | undefined) =>
    ok(
      consumeModelResult([execution(), step], {
        produced: producedResult('call-1'),
        settlement: { ...settlement(completed), ...(replay === undefined ? {} : { replay }) },
        parts: [thinking, state, text],
      }),
    )

  it('keeps the thinking and the reasoning state, and marks the reply with the range and the position', () => {
    const result = of(range)
    if (result.kind !== 'reply') throw new Error(result.kind)
    expect(result.reply.blocks.map(block => block.kind)).toEqual([
      'thinking',
      'reasoning_state',
      'text',
    ])
    expect(result.reply.replay).toEqual({ ...range, at: [1] })
  })

  it.each([
    ['cut at a limit', { kind: 'completed', reason: 'limit', truncation: 'output-budget' }],
    ['broken off', failed('stream-lost')],
  ] as const)('a reply %s that holds only reasoning puts nothing in the history', (_name, end) => {
    const result = ok(
      consumeModelResult([execution(), step], {
        produced: producedResult('call-1'),
        settlement: { ...settlement(end), replay: range },
        parts: [thinking, state, half],
      }),
    )
    expect(result).toMatchObject({ kind: 'truncated', reply: null, dropped: [{ kind: 'text' }] })
  })

  it('leaves the reasoning out, as before, when the result carries no replay range', () => {
    const result = of(undefined)
    if (result.kind !== 'reply') throw new Error(result.kind)
    expect(result.reply.blocks.map(block => block.kind)).toEqual(['text'])
    expect('replay' in result.reply).toBe(false)
  })

  it('reads a reasoning state whose payload is a JSON value, and refuses one that carries JSON text', () => {
    const residue = {
      kind: 'object',
      entries: [{ key: 'signature', value: { kind: 'string', value: 'SIG' } }],
    }
    const withPayload = (payload: unknown) => [{ ...state, block: { ...state.block, payload } }]
    expect(readParts(withPayload(residue))).toEqual(withPayload(residue))
    expect(readParts(withPayload('{"signature":"SIG"}'))).toBeNull()
    expect(readParts(withPayload({ kind: 'string' }))).toBeNull()
  })
})

describe('how a settlement ended as Agent reads it back', () => {
  const read = (termination: unknown) =>
    decodeSettlement({ ...settlement({ kind: 'completed', reason: 'stop' }), termination })

  it('reads a reply at its limit only with what truncated it, and no other completion with one', () => {
    for (const truncation of ['output-budget', 'buffer-budget'])
      expect(read({ kind: 'completed', reason: 'limit', truncation })?.termination).toEqual({
        kind: 'completed',
        reason: 'limit',
        truncation,
      })
    expect(read({ kind: 'completed', reason: 'tool-suggestions' })?.termination).toEqual({
      kind: 'completed',
      reason: 'tool-suggestions',
    })
    expect(read({ kind: 'completed', reason: 'limit' })).toBeNull()
    expect(read({ kind: 'completed', reason: 'limit', truncation: 'invented' })).toBeNull()
    expect(read({ kind: 'completed', reason: 'stop', truncation: 'output-budget' })).toBeNull()
    expect(read({ kind: 'completed', reason: 'invented' })).toBeNull()
  })
})

describe('the replay range of a settlement as Agent reads it back (C11)', () => {
  const plain = settlement({ kind: 'completed', reason: 'stop' })
  const read = (replay: unknown) => decodeSettlement({ ...plain, replay })

  it('keeps a range with its prefix and producing call, and either one alone', () => {
    const range = { scope: 'vendor/model', format: 'f1', prefix: 'h:1', call: 'mcall_1' }
    expect(read(range)?.replay).toEqual(range)
    expect(read({ scope: 'vendor/model', format: 'f1' })?.replay).toEqual({
      scope: 'vendor/model',
      format: 'f1',
    })
    expect(read({ scope: 's', format: 'f', call: 'mcall_1' })?.replay).toEqual({
      scope: 's',
      format: 'f',
      call: 'mcall_1',
    })
  })

  it('reads a settlement without a range as one without it', () => {
    const decoded = decodeSettlement(plain)
    expect(decoded).not.toBeNull()
    expect(decoded !== null && 'replay' in decoded).toBe(false)
  })

  it.each([
    ['not an object', 'range'],
    ['a scope that is not text', { scope: 1, format: 'f1' }],
    ['a format that is not text', { scope: 's', format: null }],
    ['a prefix that is not text', { scope: 's', format: 'f', prefix: 7 }],
    ['a call that is not text', { scope: 's', format: 'f', call: false }],
  ])('refuses the whole settlement for %s', (_, replay) => {
    expect(read(replay)).toBeNull()
  })
})

describe('the parts of a result read from the material', () => {
  const cut = { kind: 'partial', content: 'tool-arguments', value: '{"path":', trims: [] }

  it('keeps the tool the half-written arguments of a call name', () => {
    expect(readParts([{ ...cut, tool: 'Files' }])).toEqual([{ ...cut, tool: 'Files' }])
    expect(readParts([half])).toEqual([half])
  })

  it('refuses half-written arguments that name no tool, and a tool named on another kind of block', () => {
    expect(readParts([cut])).toBeNull()
    expect(readParts([{ ...cut, tool: '' }])).toBeNull()
    expect(readParts([{ ...half, tool: 'Files' }])).toBeNull()
  })
})
