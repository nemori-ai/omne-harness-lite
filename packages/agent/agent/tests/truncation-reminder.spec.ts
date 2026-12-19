import { describe, expect, it } from 'vitest'
import {
  foldLoopRecord,
  type ActionId,
  type ConsumptionId,
  type LoopDroppedBlock,
  type LoopEffectTarget,
  type LoopIssueTarget,
  type LoopRecordEntry,
} from '@omne-harness/agent-contract'
import type { TruncationSource } from '@omne-harness/model-contract'
import { owedTruncationReminder } from '../src/engine/reading.ts'
import { execution } from './journal-support.ts'

const ADOPTED: LoopRecordEntry = {
  kind: 'adopted',
  adoption: { name: 'careful', version: 'sha256:v1', attendance: 'attended', closing: 'custody' },
}
const main = (call: number): LoopIssueTarget => ({
  kind: 'model',
  action: `model-${call}` as ActionId,
})
const asked = (call: number, target: LoopEffectTarget = main(call)): LoopRecordEntry => ({
  kind: 'asked',
  call,
  target,
  request: null,
})
const issued = (call: number): LoopRecordEntry[] => [
  asked(call),
  { kind: 'agent-pass', call, point: 'before_model_call', action: null, chain: [] },
  {
    kind: 'agent-passed',
    call,
    point: 'before_model_call',
    action: null,
    outcome: 'go',
    effect: null,
  },
  { kind: 'issued', call, target: main(call) },
]
const cut = (
  call: number,
  source: TruncationSource = 'output-budget',
  dropped: readonly LoopDroppedBlock[] = [],
): LoopRecordEntry[] => [
  ...issued(call),
  {
    kind: 'fed',
    call,
    answer: { kind: 'truncated', consumption: `c-${call}` as ConsumptionId, source, dropped },
  },
]
const written = (call: number): LoopRecordEntry => ({ kind: 'truncation-reminded', call })

function owed(...entries: LoopRecordEntry[]) {
  const view = foldLoopRecord([ADOPTED, ...entries])
  if (!('ok' in view)) throw new Error(`${view.failure.rule} at ${view.failure.at}`)
  return owedTruncationReminder(view.ok, execution())
}
const textOf = (reminder: ReturnType<typeof owed>) =>
  reminder?.message.blocks.flatMap(block => (block.kind === 'text' ? [block.text] : [])).join('')

describe('the truncation reminder a cut reply leaves owed', () => {
  it('is due once the next main model call is asked, named by the call that was cut', () => {
    expect(owed(...cut(1), asked(2))).toMatchObject({
      call: 1,
      passage: 'truncation',
      slot: 'remind-truncation',
      message: { role: 'system_reminder' },
      written: { kind: 'truncation-reminded', call: 1 },
    })
  })

  it('is not due before a main model call is asked: not while the batch runs, not for a call by name', () => {
    expect(owed(...cut(1))).toBeNull()
    expect(owed(...cut(1), asked(2, { kind: 'act', actions: ['a' as ActionId] }))).toBeNull()
    const named: LoopEffectTarget = {
      kind: 'model',
      action: 'model-2' as ActionId,
      named: 'decide',
    }
    expect(owed(...cut(1), asked(2, named))).toBeNull()
  })

  it('is owed once for each cut, the earliest first, and no more once the record says it was written', () => {
    expect(owed(...cut(1), written(1), asked(2))).toBeNull()
    expect(owed(...cut(1), ...cut(2), asked(3))?.call).toBe(1)
    expect(owed(...cut(1), written(1), ...cut(2), asked(3))?.call).toBe(2)
    expect(owed(...issued(1), asked(2))).toBeNull()
  })

  it('says which limit stopped the reply and names the calls that arrived only in part', () => {
    const upstream = textOf(owed(...cut(1), asked(2)))
    expect(upstream).toMatch(/^Your previous reply stopped at the output limit of the model/)
    expect(upstream).not.toContain('were not run')
    expect(upstream).toContain('write a long file in parts')
    const local = textOf(
      owed(
        ...cut(1, 'buffer-budget', [
          { kind: 'thinking' },
          { kind: 'tool-call', name: 'Files' },
          { kind: 'tool-call', name: 'Shell' },
        ]),
        asked(2),
      ),
    )
    expect(local).toMatch(/^Your previous reply stopped at the size limit for one reply/)
    expect(local).toContain('These tool calls arrived only in part and were not run: Files, Shell.')
  })

  it('is one text block of a system reminder that the model and the person both read', () => {
    const message = owed(...cut(1), asked(2))?.message
    expect(message).toMatchObject({
      role: 'system_reminder',
      blocks: [{ kind: 'text', visibility: { toHuman: true, toModel: true } }],
    })
    expect(message?.blocks).toHaveLength(1)
    expect(textOf(owed(...cut(1), asked(2)))).toBe(
      'Your previous reply stopped at the output limit of the model before it was complete. The complete parts of it were kept. Do not repeat what was kept. Write long content in several steps: write a long file in parts, one call for each part.',
    )
  })

  it('names its message by the execution and the call: the same again for the same cut, another for another', () => {
    const first = owed(...cut(1), asked(2))?.message.id
    expect(owed(...cut(1), asked(2))?.message.id).toBe(first)
    expect(owed(...cut(1), written(1), ...cut(2), asked(3))?.message.id).not.toBe(first)
    expect(first).toMatch(/^msg_[0-9a-f]{40}_truncated$/)
  })
})
