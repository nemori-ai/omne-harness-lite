import { testToolDefinition } from '@omne-harness/agent/testing'
import {
  admissionPassageOf,
  type AcceptedInput,
  type ActionQualificationRequest,
  type AgentExecutionId,
  type AgentInstanceId,
  type AgentOperationId,
  type Adoption,
  type DurableEvidence,
  type LoopJournalOpen,
  type LoopRecordEntry,
} from '@omne-harness/agent-contract'
import type { createSessionLogJournal } from '@omne-harness/session-adapters/cordis'
import type { SessionAccess } from '@omne-harness/session-contract'
import { evidence } from '@omne-harness/session-contract/testing'
import {
  ok,
  operation,
} from '../../../../../packages/session/session-adapters/tests/fixtures/common-journal.ts'
import {
  loopAction,
  loopToolCall,
} from '../../../../../packages/agent/agent/src/engine/requests.ts'

type View<P> = ReturnType<ReturnType<typeof createSessionLogJournal<P>>['forSession']>

const HANDOFF = { owner: 'test', name: 'message-handoff', revision: '1', digest: 'test:handoff' }
const LOOP = {
  name: 'careful',
  version: 'sha256:careful-v1',
  attendance: 'attended',
  closing: 'custody',
} as const

/** The open of a loop execution with these initial inputs, as Session hands it to Agent. */
export function loopOpen<P>(
  fields: Readonly<{
    access: SessionAccess<P>
    execution: AgentExecutionId
    operation: AgentOperationId
    instance: AgentInstanceId
    grant: DurableEvidence | null
    initial: readonly [AcceptedInput, ...AcceptedInput[]]
    definition: Adoption
  }>,
): LoopJournalOpen<P> {
  const { access, execution, operation: entry } = fields
  const runtime = {
    instance: fields.instance,
    scope: evidence(`scope/${execution}`),
    definition: fields.definition,
    grant: fields.grant,
  }
  const acceptanceOf = (initial: AcceptedInput, at: number) => {
    const invoke = { kind: 'invoke' as const, operation: entry, execution, initial }
    const handoff = { kind: 'input' as const, execution, entry, input: initial.id }
    const named = at === 0 ? entry : `${entry}/${initial.id}`
    return {
      entry: invoke,
      handoff,
      outcome: {
        request: {
          kind: 'input' as const,
          reference: handoff,
          entry: invoke,
          source: { kind: 'external-input' as const, input: initial.id },
        },
        origin: { kind: 'invoke' as const, ...runtime },
        provider: HANDOFF,
        qualification: evidence(`qualification/${named}`),
        record: evidence(`record/${named}`),
        decision: {
          kind: 'prepared' as const,
          message: initial.content,
          admission: evidence(`admission/${named}`),
        },
      },
    }
  }
  const [first, ...rest] = fields.initial.map(acceptanceOf)
  if (first === undefined) throw new Error('an open needs an initial input')
  return {
    ...access,
    execution,
    operation: entry,
    originals: [first, ...rest],
    runtime,
    adoption: LOOP,
  }
}

// A tool the loop asked for itself, past its before-call pass: the action admission holds.
const asking = (call: number, toolArguments: Readonly<Record<string, boolean>>) => {
  const target = { kind: 'tool' as const, tool: 'Shell', action: loopAction(call) }
  const request = { name: 'Shell', arguments: toolArguments }
  const entries: LoopRecordEntry[] = [
    { kind: 'asked', call, target, request },
    { kind: 'agent-pass', call, point: 'before_action', action: null, chain: [] },
    {
      kind: 'agent-passed',
      call,
      point: 'before_action',
      action: null,
      outcome: 'go',
      effect: null,
    },
  ]
  return { target, request, entries }
}

/** Opens the execution and asks one tool action held in admission; `advance` refuses it and asks another. */
export async function pendingCaptureAction<P>(
  scene: { access: SessionAccess<P>; execution: AgentExecutionId; view: View<P> },
  open: LoopJournalOpen<P>,
  definition: Adoption,
) {
  const { access, execution, view } = scene
  const loops = view.loopJournal
  const opened = ok(await loops.openLoop(open))
  const at = { ...access, execution }
  let call = 1
  const ask = async (
    toolArguments: Readonly<Record<string, boolean>>,
    before: readonly LoopRecordEntry[],
    name: string,
  ) => {
    const asked = asking(call, toolArguments)
    const current = ok(await loops.loadLoop(at))
    const receipt = ok(
      await loops.appendLoop({
        ...at,
        operation: operation(name),
        authority: opened.authority,
        expected: current.revision,
        append: [...before, ...asked.entries],
        events: [],
        effects: [],
        caller: { kind: 'none' },
      }),
    )
    const tool = loopToolCall(call, asked.target, asked.request)
    if (tool === null) throw new Error('the asked tool reads back no call')
    const request: ActionQualificationRequest<P> = {
      ...at,
      action: asked.target.action,
      passage: ok(admissionPassageOf(asked.target.action)),
      advance: opened.authority,
      original: tool.original,
      definition,
      effectiveArguments: tool.effectiveArguments,
    }
    return { request, target: asked.target, receipt }
  }
  let held = await ask({}, [], 'pending-action')
  const advance = async (toolArguments: Readonly<Record<string, boolean>>, name: string) => {
    const refused: LoopRecordEntry = {
      kind: 'blocked',
      call,
      target: held.target,
      by: 'admission',
      reason: 'changed',
    }
    call += 1
    held = await ask(toolArguments, [refused], name)
    return { request: held.request, revision: held.receipt.revision }
  }
  const toolRequests = {
    describe: async () => ({
      ok: { kind: 'tool' as const, definition: testToolDefinition(definition) },
    }),
  }
  return { request: held.request, toolRequests, advance }
}
