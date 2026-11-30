import type { ContentBlock } from '@omne-harness/content-block'
import {
  loopObligations,
  type AgentOperationId,
  type ControlRecord,
  type DurableEvidence,
  type LoopObligation,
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
  releaseCommand,
  toolControlOf,
} from '../control.ts'
import { cancelInterrupt } from '../loop/coordinator-helpers.ts'
import type { LoopDrive, Step } from './drive.ts'

// Controls live on the record: each one on a call goes to its callee once, whoever asked. After a cancel the decider
// sleeps; each call still waited for is told, handed to the custodian, and the end waits on no call of unknown fate.

type Fate = 'handed' | 'unknown' | Step

export type Urgent = Readonly<{ operation: AgentOperationId; reason: DurableEvidence }>

export class ControlSteps<P, B extends ContentBlock> {
  private readonly host: LoopDrive<P, B>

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

  async cancel(read: LoopRecordRead, view: LoopRecordView, cancel: ControlRecord): Promise<Step> {
    const { deps, access, execution } = this.host
    const { stages } = cancel
    if (
      stages['intent-established']?.state !== 'reached' ||
      stages['qualification-revoked']?.state !== 'reached'
    ) {
      const established = await establishCancellation(deps.journal, access, execution, cancel)
      return 'failure' in established ? this.host.unless(established.failure) : 'progress'
    }
    const asked = await this.ask(read, view, cancel)
    if (asked !== null) return asked
    const append: LoopRecordEntry[] =
      view.state.kind === 'open' ? [{ kind: 'cancelled', control: cancel.operation }] : []
    let unknown = false
    for (const owed of loopObligations(view)) {
      if (owed.kind === 'card') {
        const left = await this.host.cards.withdraw(read, view, owed.round, 'cancelled')
        if (typeof left !== 'object' || !('answered' in left)) return left
        append.push({ kind: 'card-closed', round: owed.round, why: 'cancelled' })
        continue
      }
      if (owed.kind === 'compact') {
        const left = await this.host.compacts.cancel(view, owed.call)
        if (left !== null) return left
      }
      const fate = await this.fateOf(read, view, owed)
      if (fate !== 'handed' && fate !== 'unknown') return fate
      if (fate === 'unknown') unknown = true
      else {
        const action = owed.kind === 'act' ? owed.action : null
        append.push({ kind: 'custody', call: owed.call, action, why: 'cancel' })
      }
    }
    if (!unknown) append.push({ kind: 'finished', outcome: { kind: 'cancelled' } })
    return append.length > 0
      ? this.host.commit(read, 0, `cancel-${view.length}`, { append })
      : 'idle'
  }

  async release(read: LoopRecordRead, view: LoopRecordView, urgent: Urgent): Promise<Step | null> {
    const { deps, access, execution } = this.host
    for (const owed of loopObligations(view)) {
      if (owed.kind === 'card')
        return this.host.cards.release(read, view, owed.round, urgent.operation)
      const pending = this.pendingOf(read, owed)
      if (pending === null) continue
      const command = releaseCommand(access, pending, urgent.reason)
      if ('failure' in command) return this.host.unless(command.failure)
      if (command.ok === null) continue
      const operation = controlOperation(
        execution,
        urgent.operation,
        `release/${pending.reference}`,
      )
      if (read.controls.some(control => control.operation === operation)) continue
      const accepted = await deps.journal.control({
        ...access,
        execution,
        operation,
        command: command.ok,
      })
      // A call that settled since the read has nothing left to free.
      if (!('failure' in accepted)) return 'progress'
      if (accepted.failure.kind !== 'invalid' && accepted.failure.kind !== 'terminal')
        return this.host.unless(accepted.failure)
    }
    return null
  }

  // The control that tells a callee it is no longer held, one per call, accepted before the call is handed over.
  private async ask(
    read: LoopRecordRead,
    view: LoopRecordView,
    cancel: ControlRecord,
  ): Promise<Step | null> {
    const { deps, access, execution } = this.host
    for (const owed of loopObligations(view)) {
      const pending = this.pendingOf(read, owed)
      const interrupt = pending === null ? null : cancelInterrupt(access, cancel, pending)
      if (interrupt === null) continue
      const operation = controlOperation(execution, cancel.operation, interrupt.stage)
      if (read.controls.some(control => control.operation === operation)) continue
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

  private pendingOf(read: LoopRecordRead, owed: LoopObligation): PendingCall | null {
    if (!('action' in owed)) return null
    return read.effects.find(item => item.action === owed.action)?.pending ?? null
  }

  // A call whose result is there or held goes to the custodian; no result coming is its answer; unknown holds the end.
  private async fateOf(
    read: LoopRecordRead,
    view: LoopRecordView,
    owed: LoopObligation,
  ): Promise<Fate> {
    if (!('action' in owed) || !read.effects.some(item => item.action === owed.action))
      return 'handed'
    const standing = await this.host.life.stand(read, view, owed, 'closing')
    switch (standing.kind) {
      case 'arrived':
      case 'placeholder':
      case 'held':
        return 'handed'
      case 'unknown':
        return 'unknown'
      case 'unanswered':
        return this.host.life.unanswered(read, view, owed, standing)
      case 'moved':
        return standing.step
    }
  }
}
