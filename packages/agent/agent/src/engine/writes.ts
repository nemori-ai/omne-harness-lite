import type { ContentBlock } from '@omne-harness/content-block'
import type {
  AgentOperationId,
  LoopJournalCommit,
  LoopRecordRead,
} from '@omne-harness/agent-contract'
import { decodeAgentOperationId } from '@omne-harness/agent-contract'
import type { Commit, LoopDrive, Step } from './drive.ts'
import { minted } from './requests.ts'

export type Committed = Step | 'changed'

/** The record's commits: one whose outcome is unknown is kept as it was and submitted again before anything else. */
export class Writes<P, B extends ContentBlock> {
  private readonly drive: LoopDrive<P, B>
  private unknown: LoopJournalCommit<P> | null = null

  constructor(drive: LoopDrive<P, B>) {
    this.drive = drive
  }

  get pending(): AgentOperationId | null {
    return this.unknown?.operation ?? null
  }

  write(read: LoopRecordRead, call: number, phase: string, change: Commit): Promise<Committed> {
    const operation = minted(decodeAgentOperationId(`loop-${call}-${phase}`), phase)
    return this.submit({
      ...this.drive.at(),
      operation,
      authority: this.drive.authority,
      expected: read.revision,
      append: [],
      events: [],
      effects: [],
      caller: { kind: 'none' },
      ...change,
    })
  }

  /** Recognises the commit left unknown: committed before or now, it moves on; refused as stale, it is read again. */
  async recognise(): Promise<Step | null> {
    if (this.unknown === null) return null
    const step = await this.submit(this.unknown)
    return step === 'changed' ? 'progress' : step
  }

  private async submit(input: LoopJournalCommit<P>): Promise<Committed> {
    let committed
    try {
      committed = await this.drive.deps.loops.journal.appendLoop(input)
    } catch {
      return this.keep(input)
    }
    if ('failure' in committed && committed.failure.kind === 'commit-unknown')
      return this.keep(input)
    this.unknown = null
    if ('failure' in committed)
      return committed.failure.kind === 'changed' ? 'changed' : this.drive.unless(committed.failure)
    const ended = input.append.find(entry => entry.kind === 'finished')
    if (ended?.kind === 'finished' && ended.outcome.kind === 'fail')
      this.drive.endedFailed(ended.outcome.failure)
    return 'progress'
  }

  private keep(input: LoopJournalCommit<P>): Step {
    this.unknown = input
    this.drive.dependency = true
    return 'idle'
  }
}
