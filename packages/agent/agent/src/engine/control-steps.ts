import type { ContentBlock } from '@omne-harness/content-block'
import {
  decodeAgentOperationId,
  foldLoopRecord,
  loopObligations,
  type Access,
  type AgentExecutionId,
  type AgentOperationId,
  type CommandReceipt,
  type ControlRecord,
  type Failure,
  type LoopObligation,
  type LoopRecordRead,
  type LoopRecordView,
  type PendingCall,
} from '@omne-harness/agent-contract'
import { succeed, type Outcome } from '@omne-harness/operation-result'
import {
  advanceModelControl,
  advanceToolControl,
  controlOperation,
  establishCancellation,
  releaseCommand,
  toolControlOf,
} from '../control.ts'
import { accessGuard } from '../access.ts'
import { agentEvidence } from '../identities.ts'
import { CLOSING } from './closing.ts'
import type { LoopDrive, LoopEngineDependencies, Step } from './drive.ts'
import { stopsAsked } from './reading.ts'
import { minted } from './requests.ts'

// Controls live on the record: each one on a call goes to its callee once, whoever asked. A cancel is established and
// each call still waited for is told it is no longer held; what is left to close belongs to the end.

export class ControlSteps<P, B extends ContentBlock> {
  private readonly host: LoopDrive<P, B>
  private readonly declined = new Set<string>()
  private readonly cancelling = new Set<string>()

  constructor(host: LoopDrive<P, B>) {
    this.host = host
  }

  // A control not concluded is owed: the normal end waits for it, since Session hears no stage after the end.
  async forward(read: LoopRecordRead): Promise<Step | null> {
    const { deps, access, execution } = this.host
    this.host.controlsOwed = false
    for (const record of read.controls) {
      const { stages } = record
      if (stages['producer-confirmed']?.state === 'reached') continue
      if (stages['physically-stopped']?.state === 'reached') continue
      const tool = toolControlOf(record)
      const advanced =
        record.modelInvocation !== undefined
          ? await advanceModelControl(deps, access, execution, record)
          : tool === undefined
            ? null
            : await advanceToolControl(deps, access, execution, tool)
      if (advanced === null) continue
      if ('failure' in advanced) return this.host.unless(advanced.failure)
      this.host.controlsOwed = true
    }
    return null
  }

  // Null once the cancel is established and every call waited for was told; the drive then hands it to the end.
  async cancel(
    read: LoopRecordRead,
    view: LoopRecordView,
    cancel: ControlRecord,
  ): Promise<Step | null> {
    const { deps, access, execution } = this.host
    const { stages } = cancel
    if (
      stages['intent-established']?.state !== 'reached' ||
      stages['qualification-revoked']?.state !== 'reached'
    ) {
      const established = await establishCancellation(deps.journal, access, execution, cancel)
      return 'failure' in established ? this.host.unless(established.failure) : 'progress'
    }
    return this.ask(read, view, cancel)
  }

  async askStop(read: LoopRecordRead): Promise<Step | null> {
    const { deps, access, execution } = this.host
    for (const { key, output } of stopsAsked(read.entries)) {
      if (this.declined.has(key)) continue
      if (this.cancelling.has(key)) return 'idle'
      const guard = accessGuard<P>(access.tenant, deps.access)
      const passed = await guard(access, 'control', { kind: 'execution', execution })
      if ('failure' in passed) {
        if (passed.failure.kind !== 'denied') return this.host.unless(passed.failure)
        this.declined.add(key)
        continue
      }
      const operation = minted(decodeAgentOperationId(key), key)
      const reason = agentEvidence(`${execution}/${key}`, output)
      const asked = await deps.loops.runs.request({ ...access, execution, operation, reason })
      if ('failure' in asked) {
        if (asked.failure.kind !== 'denied') return this.host.unless(asked.failure)
        this.declined.add(key)
        continue
      }
      this.cancelling.add(key)
      return 'idle'
    }
    return null
  }

  async release(read: LoopRecordRead, view: LoopRecordView): Promise<Step | null> {
    const card = loopObligations(view).find(owed => owed.kind === 'card')
    if (card?.kind !== 'card') return null
    const urgent = await this.urgent(read)
    if (urgent === null) return null
    if ('failure' in urgent) return this.host.unless(urgent.failure)
    return this.host.cards.release(read, view, card.round, urgent.ok)
  }

  private async urgent(read: LoopRecordRead): Promise<Outcome<AgentOperationId, Failure> | null> {
    const { deps, access, execution } = this.host
    const left = await deps.journal.inputs({ ...access, execution, watermark: read.inputWatermark })
    if ('failure' in left) return left
    for (const input of left.ok.batch.ordered) {
      const found = await deps.journal.inputAcceptance({ ...access, execution, input })
      if ('failure' in found) return found
      const entry = found.ok?.entry
      const value = entry?.kind === 'submit' ? entry.value : entry?.initial
      if (found.ok !== null && value?.priority === 'urgent') return succeed(found.ok.handoff.entry)
    }
    return null
  }

  // The control the disposition sends each call still out, one per call; a withdrawal is preceded by its cause.
  private async ask(
    read: LoopRecordRead,
    view: LoopRecordView,
    cancel: ControlRecord,
  ): Promise<Step | null> {
    const { deps, access, execution } = this.host
    const way = CLOSING[view.adoption.closing]
    if (way.recordsCause && view.state.kind === 'open') {
      const cancelled = { kind: 'cancelled', control: cancel.operation } as const
      return this.host.commit(read, 0, 'cancelled', { append: [cancelled] })
    }
    for (const owed of loopObligations(view)) {
      const pending = pendingOf(read, owed)
      const interrupt = pending === null ? null : way.interrupt(access, cancel, pending)
      if (interrupt === null || !('action' in owed)) continue
      const operation = controlOperation(execution, cancel.operation, interrupt.stage)
      if (read.controls.some(control => control.operation === operation)) continue
      if (way.recordsCause && !view.stopping.includes(owed.action)) {
        const cause = { kind: 'stopping', call: owed.call, action: owed.action } as const
        return this.host.commit(read, owed.call, `stopping-${owed.action}`, { append: [cause] })
      }
      const accepted = await deps.journal.control({
        ...access,
        execution,
        operation,
        command: interrupt.command,
      })
      return 'failure' in accepted ? this.host.unless(accepted.failure) : 'progress'
    }
    return null
  }
}

function pendingOf(read: LoopRecordRead, owed: LoopObligation): PendingCall | null {
  if (!('action' in owed)) return null
  return read.effects.find(item => item.action === owed.action)?.pending ?? null
}

/** An urgent input frees the step from the record, not a memory: its calls' releases here, its card in `release`. */
export async function releaseWaits<P, B extends ContentBlock>(
  deps: LoopEngineDependencies<P, B>,
  { principal, tenant, execution }: Access<P> & Readonly<{ execution: AgentExecutionId }>,
  receipt: CommandReceipt,
): Promise<Outcome<CommandReceipt, Failure>> {
  const access = { principal, tenant }
  const read = await deps.loops.journal.loadLoop({ ...access, execution })
  if ('failure' in read) return read
  const folded = foldLoopRecord(read.ok.entries)
  if (!('ok' in folded) || folded.ok.state.kind !== 'open') return succeed(receipt)
  if (read.ok.controls.some(control => control.command.kind === 'cancel')) return succeed(receipt)
  for (const owed of loopObligations(folded.ok)) {
    const pending = pendingOf(read.ok, owed)
    if (pending === null) continue
    const command = releaseCommand(access, pending, receipt.evidence)
    if ('failure' in command) return command
    if (command.ok === null) continue
    const operation = controlOperation(execution, receipt.operation, `release/${pending.reference}`)
    const accepted = await deps.journal.control({
      ...access,
      execution,
      operation,
      command: command.ok,
    })
    if ('failure' in accepted && !['invalid', 'terminal'].includes(accepted.failure.kind))
      return accepted
  }
  return succeed(receipt)
}
