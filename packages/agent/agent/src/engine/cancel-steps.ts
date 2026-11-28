import type { ContentBlock } from '@omne-harness/content-block'
import {
  loopObligations,
  type ControlRecord,
  type Failure,
  type LoopRecordEntry,
  type LoopRecordRead,
  type LoopRecordView,
  type PendingCall,
} from '@omne-harness/agent-contract'
import {
  advanceModelControl,
  advanceToolControl,
  controlOperation,
  establishCancellation,
  toolControlOf,
} from '../control.ts'
import { contactMainCall } from '../loop/contact.ts'
import { cancelInterrupt } from '../loop/coordinator-helpers.ts'
import type { LoopDrive, Step } from './drive.ts'
import { modelReceived } from './model-call.ts'

// After a cancel takes effect the decider is not woken. The cancel is established, each call still waited for goes to the custodian and its callee is told once, and the execution ends once no call's fate is unknown.

type Fate = 'handed' | 'unknown' | Readonly<{ kind: 'lost'; failure: Failure }>

export class CancelSteps<P, B extends ContentBlock> {
  private readonly host: LoopDrive<P, B>

  constructor(host: LoopDrive<P, B>) {
    this.host = host
  }

  async step(read: LoopRecordRead, view: LoopRecordView, cancel: ControlRecord): Promise<Step> {
    const { deps, access, execution } = this.host
    const { stages } = cancel
    if (
      stages['intent-established']?.state !== 'reached' ||
      stages['qualification-revoked']?.state !== 'reached'
    ) {
      const established = await establishCancellation(deps.journal, access, execution, cancel)
      return 'failure' in established ? this.host.unless(established.failure) : 'progress'
    }
    const told = await this.tell(read, view, cancel)
    if (told !== null) return told
    const append: LoopRecordEntry[] =
      view.state.kind === 'open' ? [{ kind: 'cancelled', control: cancel.operation }] : []
    let unknown = false
    for (const { call } of loopObligations(view)) {
      const fate = await this.fateOf(this.pendingOf(read, view, call))
      if (typeof fate === 'object') return fate
      if (fate === 'unknown') unknown = true
      else append.push({ kind: 'custody', call, why: 'cancel' })
    }
    if (!unknown) append.push({ kind: 'finished', outcome: { kind: 'cancelled' } })
    return append.length > 0
      ? this.host.commit(read, 0, `cancel-${view.length}`, { append })
      : 'idle'
  }

  private pendingOf(read: LoopRecordRead, view: LoopRecordView, call: number): PendingCall | null {
    const recorded = view.calls[call - 1]
    if (recorded?.kind !== 'issued' || recorded.target.kind === 'finish') return null
    const { action } = recorded.target
    return read.effects.find(item => item.action === action)?.pending ?? null
  }

  // A call is handed over unless whether its callee took it is not known: that one holds the end.
  private async fateOf(pending: PendingCall | null): Promise<Fate> {
    if (pending === null) return 'handed'
    if (pending.kind === 'tool')
      return pending.association === 'associated' && pending.acceptance === 'unknown'
        ? 'unknown'
        : 'handed'
    const { deps, access } = this.host
    const contact = await contactMainCall(deps, access, pending, () =>
      modelReceived(deps, this.host.at(), pending),
    )
    switch (contact.kind) {
      case 'journal-failed':
        return { kind: 'lost', failure: contact.failure }
      case 'unknown':
      case 'model-failed':
        return 'unknown'
      default:
        return 'handed'
    }
  }

  // Each callee of a handed call hears once that it is no longer held: a control the Journal accepts, then advanced.
  private async tell(
    read: LoopRecordRead,
    view: LoopRecordView,
    cancel: ControlRecord,
  ): Promise<Step | null> {
    const { deps, access, execution } = this.host
    for (const { call } of loopObligations(view)) {
      const pending = this.pendingOf(read, view, call)
      const interrupt = pending === null ? null : cancelInterrupt(access, cancel, pending)
      if (interrupt === null) continue
      const operation = controlOperation(execution, cancel.operation, interrupt.stage)
      const record = read.controls.find(control => control.operation === operation)
      if (record === undefined) {
        const accepted = await deps.journal.control({
          ...access,
          execution,
          operation,
          command: interrupt.command,
        })
        return 'failure' in accepted ? this.host.unless(accepted.failure) : 'progress'
      }
      const { stages } = record
      if (stages['producer-confirmed'] !== undefined || stages['physically-stopped'] !== undefined)
        continue
      const tool = toolControlOf(record)
      const advanced =
        record.modelInvocation !== undefined
          ? await advanceModelControl(deps, access, execution, record)
          : tool === undefined
            ? null
            : await advanceToolControl(deps, access, execution, tool)
      if (advanced === null) continue
      return 'failure' in advanced ? this.host.unless(advanced.failure) : 'progress'
    }
    return null
  }
}
