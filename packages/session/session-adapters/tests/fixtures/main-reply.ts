import {
  decodeActionId,
  decodeStepId,
  type Authority,
  type DurableEvidence,
  type HandoffDecision,
  type LoopJournalCommit,
  type PendingHandoff,
} from '@omne-harness/agent-contract'
import { judgeMessage, type Message } from '@omne-harness/message'
import { decodeModelCallId } from '@omne-harness/model-contract'
import { decodeToolCallId } from '@omne-harness/tool-contract'
import { assistantMessage } from '@omne-harness/session-contract/testing'
import { ok, operation } from './common-journal.ts'
import { nextCall, read } from './loop-writes.ts'
import { sqlScene, type SqlScene } from './sql-scene.ts'

export type Commit = LoopJournalCommit<string>
export type Request = PendingHandoff
export type Decision = HandoffDecision

export const PROVIDER = {
  owner: 'suite',
  name: 'message-handoff',
  revision: '1',
  digest: 'suite:handoff',
}
export const proof = (record: string): DurableEvidence => ({
  owner: 'suite',
  record,
  revision: '1',
  digest: `suite:${record}`,
})
export const MODEL_CALL = ok(decodeModelCallId(`mcall_${'0'.repeat(20)}r1`))
export const ACTION = ok(decodeActionId('core-r1/action'))
export const RESULT_VERSION = 'v1'

export function toolMessage(): Message {
  return {
    id: 'msg_c0nf0rmance0000000000002',
    role: 'tool',
    blocks: [
      {
        kind: 'tool_result',
        id: 'block-result',
        visibility: { toHuman: true, toModel: true },
        callId: 'tc-1',
      },
      { kind: 'text', id: 'block-body', visibility: { toHuman: true, toModel: true }, text: 'ok' },
    ],
  } as unknown as Message
}

export type Source = 'model-reply' | 'tool-result'

export async function opened(name: string) {
  const s = await sqlScene(name)
  const open = ok(await s.view.loopJournal.openLoop(s.openInput))
  return { s, authority: open.authority }
}

export async function load(s: SqlScene) {
  return read(s)
}

const STEP = ok(decodeStepId('loop-step-2'))

/** Prepares the hand-off of a reply or a tool result alone, as a loop execution does before message admission. */
export async function prepared(s: SqlScene, authority: Authority, source: Source) {
  const loaded = await load(s)
  const candidate = judgeMessage(
    source === 'model-reply' ? assistantMessage('reply') : toolMessage(),
  )
  if (!('ok' in candidate)) throw new Error('the candidate message is invalid')
  const result = (producer: unknown) => ({
    producer,
    version: RESULT_VERSION,
    delivery: null,
    source: proof(`result/${source}`),
  })
  const request = {
    kind: 'execution',
    reference: { kind: 'execution', execution: s.execution, operation: operation(`h-${source}`) },
    predecessor: loaded.revision,
    position: { step: STEP, node: 'loop', slot: source === 'model-reply' ? 'reply' : 'result' },
    source:
      source === 'model-reply'
        ? {
            kind: 'model-reply',
            step: STEP,
            action: ACTION,
            call: MODEL_CALL,
            result: result({ kind: 'model', call: MODEL_CALL }),
          }
        : {
            kind: 'tool-result',
            action: ACTION,
            call: ok(decodeToolCallId('tc-1')),
            result: result({ kind: 'tool', call: 'tc-1' }),
          },
    candidate: candidate.ok,
    originalAdvance: authority,
    predecessorHandoff: null,
  } as Request
  ok(
    await s.view.loopJournal.appendLoop({
      ...s.access,
      execution: s.execution,
      operation: operation(`p-${source}`),
      authority,
      expected: loaded.revision,
      append: [],
      events: [],
      effects: [],
      caller: { kind: 'none' },
      handoff: { kind: 'prepare', request },
    }),
  )
  return request
}

/** The append that applies the outcome of the prepared hand-off: the next call it asks, the message and its history. */
export async function applied(
  s: SqlScene,
  authority: Authority,
  request: Request,
  decision: Decision,
): Promise<Commit> {
  const loaded = await load(s)
  const admission = decision.kind === 'prepared' ? decision.admission : decision.evidence
  const action = ok(decodeActionId(`loop-call-${nextCall(loaded)}`))
  return {
    ...s.access,
    execution: s.execution,
    operation: operation(`ja-${request.source.kind}`),
    authority,
    expected: loaded.revision,
    append: [
      {
        kind: 'asked',
        call: nextCall(loaded),
        target: { kind: 'tool', tool: 'Files', action },
        request: null,
      },
    ],
    events:
      decision.kind === 'prepared'
        ? [{ kind: 'message', message: decision.message, source: decision.admission }]
        : [],
    effects: [],
    caller:
      decision.kind === 'prepared'
        ? {
            kind: 'message',
            message: decision.message,
            source: proof('record/h'),
            admission: decision.admission,
          }
        : { kind: 'none' },
    ...(request.source.kind === 'model-reply'
      ? {
          replyAdmission: {
            step: STEP,
            action: ACTION,
            call: MODEL_CALL,
            resultVersion: RESULT_VERSION,
            decision: decision.kind === 'prepared' ? 'admitted' : 'rejected',
            source: admission,
          },
        }
      : {}),
    handoff: {
      kind: 'resolve',
      outcome: {
        request,
        origin: null,
        provider: PROVIDER,
        qualification: proof('qualification/h'),
        record: proof('record/h'),
        decision,
      },
    },
  }
}

export const admitted = (request: Request): Decision => ({
  kind: 'prepared',
  message: request.candidate,
  admission: proof('admission/h'),
})
