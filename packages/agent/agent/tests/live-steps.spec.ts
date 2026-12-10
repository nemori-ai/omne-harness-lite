import type { LoopRecordEntry, LoopRecordRead } from '@omne-harness/agent-contract'
import type { ContentBlock } from '@omne-harness/content-block'
import {
  decodeModelCallId,
  decodeModelOperationId,
  encodeModelInvocationRef,
  type LiveCommand,
  type LiveCommandReceipt,
  type ModelFailure,
  type ModelLiveCalls,
} from '@omne-harness/model-contract'
import type { Outcome } from '@omne-harness/operation-result'
import { describe, expect, it } from 'vitest'
import type { LoopDrive } from '../src/engine/drive.ts'
import { LiveSteps } from '../src/engine/live-steps.ts'
import type { LoopLive } from '../src/engine/loop-request.ts'
import { access, execution } from './journal-support.ts'

function callRef() {
  const call = decodeModelCallId('mcall_live_decide_1')
  const admission = decodeModelOperationId('mop_live_admit_1')
  if (!('ok' in call) || !('ok' in admission)) throw new Error('fixture ids')
  const encoded = encodeModelInvocationRef({
    tenant: access.tenant,
    call: call.ok,
    admission: admission.ok,
  })
  if (!('ok' in encoded)) throw new Error('reference')
  return encoded.ok
}

function harness(answer?: (command: LiveCommand) => Outcome<LiveCommandReceipt, ModelFailure>) {
  const commits: { label: string; append: readonly LoopRecordEntry[] }[] = []
  const commands: LiveCommand[] = []
  const liveCalls: ModelLiveCalls<unknown> | undefined =
    answer === undefined
      ? undefined
      : {
          async command(input) {
            commands.push(input.command)
            return answer(input.command)
          },
          async end() {
            throw new Error('unexpected end')
          },
          async media() {
            throw new Error('unexpected media')
          },
        }
  const drive = {
    access,
    execution: execution(),
    deps: { liveCalls },
    async commit(
      _read: LoopRecordRead,
      _call: number,
      label: string,
      body: { append: LoopRecordEntry[] },
    ) {
      commits.push({ label, append: body.append })
      return 'progress' as const
    },
  } as unknown as LoopDrive<unknown, ContentBlock>
  return { steps: new LiveSteps(drive), commits, commands }
}

describe('LiveSteps for live_decide', () => {
  const ask = {
    state: 'bye then',
    questions: { closes: { type: 'noul' as const, instructions: 'Did they close?' } },
  }
  const validLive = (): LoopLive => ({
    act: 'decide',
    call: callRef(),
    ask,
    tag: 'w1',
    at: { startMs: 100, endMs: 420 },
  })
  const read = {} as LoopRecordRead

  it('sends a decide command to ModelLiveCalls and commits asked and fed in one step', async () => {
    const h = harness(() => ({ ok: { state: 'taken' } }))
    expect(await h.steps.perform(read, 3, validLive())).toBe('progress')
    expect(h.commands).toEqual([
      { type: 'decide', ask, tag: 'w1', at: { startMs: 100, endMs: 420 } },
    ])
    expect(h.commits).toEqual([
      {
        label: 'live-decide',
        append: [
          {
            kind: 'asked',
            call: 3,
            target: { kind: 'live', act: 'decide', action: 'loop-live-3' },
            request: { call: callRef(), ask, tag: 'w1', at: { startMs: 100, endMs: 420 } },
          },
          { kind: 'fed', call: 3, answer: { kind: 'inline', value: { taken: true } } },
        ],
      },
    ])
  })

  it('maps seen, invalid-ask, modality, phase, malformed reference, and missing assembly to live_decide outcomes', async () => {
    const seen = harness(() => ({ ok: { state: 'seen', outcome: 'accepted' } }))
    await seen.steps.perform(read, 1, validLive())
    expect(seen.commits[0]?.append[1]).toEqual({
      kind: 'fed',
      call: 1,
      answer: { kind: 'inline', value: { seen: 'accepted' } },
    })

    for (const [failure, expected] of [
      [{ kind: 'invalid', field: 'ask', reason: 'invalid-ask' }, { refused: 'invalid-ask' }],
      [{ kind: 'invalid', field: 'content', reason: 'modality' }, { refused: 'modality' }],
      [{ kind: 'invalid', field: 'phase', reason: 'closing' }, { refused: 'closing' }],
      [
        { kind: 'unavailable', dependency: 'live-call', diagnostic: 'not-in-this-process' },
        { unavailable: 'not-in-this-process' },
      ],
    ] as const) {
      const h = harness(() => ({ failure: failure as ModelFailure }))
      await h.steps.perform(read, 2, validLive())
      expect(h.commits[0]?.append[1]).toEqual({
        kind: 'fed',
        call: 2,
        answer: { kind: 'inline', value: expected },
      })
    }

    const badRef = harness(() => ({ ok: { state: 'taken' } }))
    await badRef.steps.perform(read, 4, { ...validLive(), call: 'not-a-ref' })
    expect(badRef.commits[0]?.append[1]).toEqual({
      kind: 'fed',
      call: 4,
      answer: { kind: 'inline', value: { refused: 'not-found' } },
    })

    const unassembled = harness()
    await unassembled.steps.perform(read, 5, validLive())
    expect(unassembled.commits[0]?.append[1]).toEqual({
      kind: 'fed',
      call: 5,
      answer: { kind: 'inline', value: { unavailable: 'no live calls are assembled' } },
    })
  })
})
