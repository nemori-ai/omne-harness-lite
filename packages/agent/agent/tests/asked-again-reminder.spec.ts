import { describe, expect, it } from 'vitest'
import type {
  ActionId,
  ConsumptionId,
  LoopEffectTarget,
  LoopRecordEntry,
} from '@omne-harness/agent-contract'
import { owedAgainReminder } from '../src/engine/reading.ts'
import { execution } from './journal-support.ts'

const fed = (call: number, value: unknown): LoopRecordEntry => ({
  kind: 'fed',
  call,
  answer: { kind: 'inline', value: value as never },
})
const took = (call: number, ...inputs: readonly string[]): LoopRecordEntry[] => [
  { kind: 'taken', call, batch: `batch-${call}` as never },
  fed(call, { inputs: inputs.map(id => ({ id })), progression: 'rest' }),
]
const issued = (call: number, named?: 'chat'): LoopRecordEntry => ({
  kind: 'issued',
  call,
  target: {
    kind: 'model',
    action: `model-${call}` as ActionId,
    ...(named === undefined ? {} : { named }),
  } as Extract<LoopEffectTarget, { kind: 'model' }>,
})
const replied = (call: number, named?: 'chat'): LoopRecordEntry[] => [
  issued(call, named),
  {
    kind: 'fed',
    call,
    answer: { kind: 'received', consumption: `c-${call}` as ConsumptionId },
  },
]
const owed = (...entries: LoopRecordEntry[]) => owedAgainReminder(entries, execution(), 9)

describe('the line before a model call that would follow the reply of the agent itself', () => {
  it('is owed when nothing came after the reply, for the call that is about to ask', () => {
    expect(owed(...took(1, 'in-1'), ...replied(2))).toMatchObject({
      call: 9,
      passage: 'again',
      slot: 'remind-again',
      message: { role: 'system_reminder' },
      written: { kind: 'again-reminded', call: 9 },
    })
  })

  it('is the same message whenever it is worked out again, and another one for another call', () => {
    const entries = [...took(1, 'in-1'), ...replied(2)]
    expect(owed(...entries)).toEqual(owed(...entries))
    expect(owedAgainReminder(entries, execution(), 10)?.message.id).not.toBe(
      owed(...entries)?.message.id,
    )
  })

  it.each<[string, LoopRecordEntry[]]>([
    ['before the first request', took(1, 'in-1')],
    ['once an input was taken', [...replied(2), ...took(3, 'in-2')]],
    [
      'after the result of an action',
      [...replied(2), { kind: 'said', call: 3, action: 'a' as ActionId }],
    ],
    ['after the line for a cut reply', [...replied(2), { kind: 'truncation-reminded', call: 2 }]],
    ['after a reminder', [...replied(2), { kind: 'reminded', call: 2 } as never]],
    ['after a request that got no reply', [issued(2), fed(2, { failed: true })]],
    [
      'after an act that is no request to a model',
      [
        { kind: 'issued', call: 2, target: { kind: 'tool' } } as never,
        { kind: 'fed', call: 2, answer: { kind: 'received', consumption: 'c-2' } } as never,
      ],
    ],
    ['once it was written', [...replied(2), { kind: 'again-reminded', call: 9 }]],
    [
      'after a single question to a model, which is in no history',
      [...took(1, 'in-1'), ...replied(2, 'chat')],
    ],
  ])('is not owed %s', (_when, entries) => {
    expect(owed(...entries)).toBeNull()
  })

  it('is still owed after a step whose answer names no input', () => {
    const answerless = { kind: 'fed', call: 3, answer: { kind: 'received', consumption: 'c-3' } }
    const taken = { kind: 'taken', call: 3, batch: 'batch-3' }
    expect(owed(...replied(2), taken as never, answerless as never)).not.toBeNull()
  })

  it('is still owed after a step that took nothing and after a question to another model', () => {
    expect(owed(...replied(2), ...took(3), ...replied(4, 'chat'))).not.toBeNull()
  })
})
