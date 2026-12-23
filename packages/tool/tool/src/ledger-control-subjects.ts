import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import {
  decodeToolOperationId,
  type ControlReceipt,
  type ControlRecord,
  type DurableEvidence,
  type Reply,
  type ToolFailure,
  type ToolOperationId,
} from '@omne-harness/tool-contract'
import type { WriteContext } from '@omne-harness/tool-contract/provider'
import {
  denied,
  invalid,
  judgeEvidenceField,
  type CallInput,
  type MutationInput,
} from './boundary.ts'
import { fixCleanupFields } from './cleanup-boundary.ts'
import type { ToolControlSubjects, ToolLedgerControls } from './construction.ts'
import { digestOf, mintEvidence, sameFactValue } from './evidence.ts'
import { decideStandingEnd, rejectControl } from './ledger-control.ts'
import type { SyntheticDecider } from './ledger-result-preparation.ts'
import { timerSubject, type segmentCloser } from './ledger-timers.ts'
import type { TimingClose } from './ledger-background.ts'
import { reply, type Decision, type Mint, type Snapshot } from './ledger-decider.ts'

import type { CallRecord, LedgerDomain } from './ledger-store.ts'

const unavailable = (diagnostic: string): Outcome<never, ToolFailure> =>
  fail({ kind: 'unavailable', dependency: 'control-subjects', diagnostic })

export async function controlSubject<P>(
  snapshot: Snapshot,
  context: MutationInput<P>,
  subjects: ToolControlSubjects<P> | undefined,
): Reply<DurableEvidence> {
  if (snapshot.call === null) return invalid('call', 'unknown-call')
  if (subjects === undefined) return unavailable('original controller provider is missing')
  const known = snapshot.operations.get(context.operation)
  try {
    if (known === undefined) {
      const captured = await subjects.capture(context)
      if ('failure' in captured) return captured
      const checked = judgeEvidenceField(captured.ok, 'subject')
      return 'failure' in checked ? unavailable('captured subject reference is invalid') : checked
    }
    if (known.receipt.kind !== 'control')
      return fail({ kind: 'conflict', operation: context.operation })
    const checked = judgeEvidenceField(known.receipt.subject, 'subject')
    if ('failure' in checked)
      return unavailable('original controller reference is missing or invalid')
    const verdict = await subjects.matches({ ...context, subject: checked.ok })
    if (verdict.kind === 'allowed') return checked
    if (verdict.kind === 'denied') return denied('control')
    return unavailable(verdict.diagnostic)
  } catch {
    return unavailable('original controller provider failed')
  }
}

type WriteEntry<P> = MutationInput<P> & WriteContext

type ControlTransaction = (
  domain: LedgerDomain,
  operation: ToolOperationId | null,
  decide: (snapshot: Snapshot, mint: Mint) => Promise<Decision<ControlRecord>>,
  unknown: Outcome<ControlRecord, ToolFailure>,
) => Reply<ControlRecord>

function pendingController(
  snapshot: Snapshot,
  call: CallRecord,
  control: ControlRecord,
): Outcome<DurableEvidence, ToolFailure> {
  const operation = snapshot.operations.get(control.operation)
  if (operation?.receipt.kind !== 'control')
    return unavailable('original controller receipt is missing')
  const subject = judgeEvidenceField(operation.receipt.subject, 'subject')
  if ('failure' in subject)
    return unavailable('original controller reference is missing or invalid')
  const task = snapshot.tasks.find(
    item => item.kind === 'stop' && item.operation === control.operation,
  )
  if (task?.kind !== 'stop' || !sameFactValue(task.control.start, call.start))
    return invalid('control', 'not-original-execution')
  const expected = mintEvidence(
    'operation',
    {
      tenant: call.tenant,
      call: call.call,
      operation: control.operation,
    },
    operation.revision,
    { intent: control.intent, start: call.start, subject: subject.ok },
  )
  if (
    !sameFactValue(expected, control.source) ||
    !sameFactValue(task.control.source, control.source)
  )
    return invalid('control', 'controller-binding-mismatch')
  return subject
}

// Tool is the controller of its own timers; any other controller is asked again before dispatch.
async function controllerVerdict<P>(
  subjects: ToolControlSubjects<P> | undefined,
  access: Readonly<{ tenant: CallRecord['tenant']; call: CallRecord['call'] }>,
  pending: Readonly<{ call: CallRecord; original: ControlRecord; subject: DurableEvidence }>,
  mint: Mint,
): Promise<Decision<ControlRecord>> {
  const { call, original, subject } = pending
  const place = { ...access, operation: original.operation }
  if (sameFactValue(subject, timerSubject(place))) return reply(succeed(original))
  if (subjects === undefined) return reply(unavailable('original controller provider is missing'))
  try {
    const verdict = await subjects.qualify({ ...access, subject })
    if (verdict.kind === 'allowed') return reply(succeed(original))
    if (verdict.kind === 'denied') return rejectControl(call, original, mint)
    return reply(unavailable(verdict.diagnostic))
  } catch {
    return reply(unavailable('original controller provider failed'))
  }
}

/** The clock a control stops, read before its commit: the time it measured goes with the command. */
export async function closing(
  { call }: Snapshot,
  closeSegment: ReturnType<typeof segmentCloser>,
): Promise<Readonly<{ timing?: TimingClose }>> {
  const timing = call?.state.timing
  return timing?.kind === 'running'
    ? { timing: { from: timing, closed: await closeSegment(timing) } }
    : {}
}

export function createLedgerControls<P>(
  dependencies: Readonly<{
    subjects: ToolControlSubjects<P> | undefined
    entry(input: unknown, action: 'write'): Reply<CallInput<P>>
    read(input: CallInput<P>): Reply<Snapshot>
    closeSegment: ReturnType<typeof segmentCloser>
    transact: ControlTransaction
    writeEntry(input: unknown): Reply<WriteEntry<P>>
    settle(
      context: WriteEntry<P>,
      action: 'write',
      inputDigest: string,
      decide: SyntheticDecider<ControlReceipt>,
    ): Reply<ControlReceipt>
  }>,
): ToolLedgerControls<P> {
  const { subjects, entry, read, closeSegment, transact, writeEntry, settle } = dependencies
  return {
    endSuspended: async input => {
      const context = await writeEntry(input)
      if ('failure' in context) return context
      const control = decodeToolOperationId(Reflect.get(input, 'control'))
      if ('failure' in control) return invalid('control', 'type')
      const before = await read(context.ok)
      if ('failure' in before) return before
      const timing = await closing(before.ok, closeSegment)
      const fields = { control: control.ok }
      const command = { ...context.ok, ...fields, ...timing, inputDigest: digestOf(fields) }
      return settle(context.ok, 'write', command.inputDigest, (snapshot, mint, prepared) =>
        decideStandingEnd(snapshot, command, prepared, mint),
      )
    },
    prepareDispatch: async input => {
      const fixed = fixCleanupFields(input, ['control', 'source'])
      if ('failure' in fixed) return fixed
      const control = decodeToolOperationId(fixed.ok.control)
      if ('failure' in control) return invalid('control', 'type')
      const source = judgeEvidenceField(fixed.ok.source, 'source')
      if ('failure' in source) return source
      const context = await entry(input, 'write')
      if ('failure' in context) return context
      return transact(
        { kind: 'call', tenant: context.ok.tenant, call: context.ok.call },
        null,
        async (snapshot, mint) => {
          const call = snapshot.call
          const original = call?.state.controls.find(item => item.operation === control.ok)
          if (call === null || original === undefined || !sameFactValue(original.source, source.ok))
            return reply(invalid('control', 'not-original-control'))
          if (original.progress.kind !== 'pending') return reply(succeed(original))
          const subject = pendingController(snapshot, call, original)
          if ('failure' in subject) return reply(subject)
          const access = { tenant: context.ok.tenant, call: context.ok.call }
          return controllerVerdict(subjects, access, { call, original, subject: subject.ok }, mint)
        },
        unavailable('controller rejection commit is unconfirmed; inspect again before dispatch'),
      )
    },
  }
}
