import type { ContentBlock } from '@omne-harness/content-block'
import type {
  AgentOperationId,
  LoopJournalCommit,
  LoopRecordRead,
} from '@omne-harness/agent-contract'
import { decodeAgentOperationId } from '@omne-harness/agent-contract'
import type { AgentConfiguration } from '../construction.ts'
import type { Commit, LoopDrive, Step } from './drive.ts'
import { minted } from './requests.ts'

export type Committed = Step | 'changed'
type JointKind = AgentConfiguration['jointCommits'][number]
const NONE = { kind: 'none' } as const

/** The record's commits: one whose outcome is unknown is kept as it was and submitted again before anything else. A
 * commit names only the participants the configuration declares (Agent SPEC 153); another one it names none. */
export class Writes<P, B extends ContentBlock> {
  private readonly drive: LoopDrive<P, B>
  private readonly joint: ReadonlySet<JointKind>
  private unknown: LoopJournalCommit<P> | null = null

  constructor(drive: LoopDrive<P, B>, joint: readonly JointKind[]) {
    this.drive = drive
    this.joint = new Set(joint)
  }

  get pending(): AgentOperationId | null {
    return this.unknown?.operation ?? null
  }

  joins(kind: JointKind): boolean {
    return this.joint.has(kind)
  }

  write(read: LoopRecordRead, call: number, phase: string, change: Commit): Promise<Committed> {
    const operation = minted(decodeAgentOperationId(`loop-${call}-${phase}`), phase)
    const { caller = NONE } = change
    return this.submit({
      ...this.drive.at(),
      operation,
      authority: this.drive.authority,
      expected: read.revision,
      append: [],
      events: [],
      effects: [],
      ...change,
      caller: caller.kind === 'none' || this.joins(caller.kind) ? caller : NONE,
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
    if (ended?.kind === 'finished') this.drive.ended(ended.outcome)
    return 'progress'
  }

  private keep(input: LoopJournalCommit<P>): Step {
    this.unknown = input
    this.drive.dependency = true
    return 'idle'
  }
}
