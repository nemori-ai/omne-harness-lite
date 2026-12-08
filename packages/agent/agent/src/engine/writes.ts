import type { ContentBlock } from '@omne-harness/content-block'
import type {
  AgentOperationId,
  Failure,
  LoopJournalCommit,
  LoopRecordEntry,
  LoopRecordRead,
  LoopRecordView,
} from '@omne-harness/agent-contract'
import { decodeAgentOperationId } from '@omne-harness/agent-contract'
import { succeed, type Outcome } from '@omne-harness/operation-result'
import { recordedForPeople, type CallRecord, type Told } from './call-records.ts'
import type { AgentConfiguration } from '../construction.ts'
import type { Commit, LoopDrive, Step } from './drive.ts'
import { minted } from './requests.ts'

export type Committed = Step | 'changed'
type JointKind = AgentConfiguration['jointCommits'][number]
const NONE = { kind: 'none' } as const
const WITHDRAWN = Object.freeze({ kind: 'withdrawn' as const })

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

  async write(
    read: LoopRecordRead,
    call: number,
    phase: string,
    change: Commit,
  ): Promise<Committed> {
    const operation = minted(decodeAgentOperationId(`loop-${call}-${phase}`), phase)
    const { caller = NONE, append = [], events = [] } = change
    const records = await this.records(read, append)
    if ('failure' in records) return this.drive.unless(records.failure)
    return this.submit({
      ...this.drive.at(),
      operation,
      authority: this.drive.authority,
      expected: read.revision,
      effects: [],
      ...change,
      append,
      events: [...events, ...records.ok],
      caller: caller.kind === 'none' || this.joins(caller.kind) ? caller : NONE,
    })
  }

  // A decider taken over afresh may not know the call yet: only then it is woken to the record to name the node.
  private async records(
    read: LoopRecordRead,
    append: readonly LoopRecordEntry[],
  ): Promise<Outcome<readonly CallRecord[], Failure>> {
    if (!append.some(entry => entry.kind === 'fed' || entry.kind === 'stopping')) return succeed([])
    const view = this.drive.folded(read)
    const told = recordedForPeople(view, append)
    if (told.length === 0) return succeed([])
    const { decider } = this.drive
    if (told.some(({ call }) => decider.nodeOf(call) === null)) {
      const woken = await this.drive.answers.wake(read, view)
      if ('failure' in woken) return woken
    }
    const records: CallRecord[] = []
    for (const each of told) {
      const record = await this.record(view, each)
      if ('failure' in record) return record
      records.push(record.ok)
    }
    return succeed(records)
  }

  private async record(
    view: LoopRecordView,
    { call, request, fed }: Told,
  ): Promise<Outcome<CallRecord, Failure>> {
    const node = this.drive.decider.nodeOf(call)
    if (node === null) throw new TypeError(`call ${call} was not asked by the graph`)
    if (fed === null)
      return succeed({ kind: 'call-recorded', call, node, request, answer: WITHDRAWN })
    const heard = await this.drive.answers.heard(view, fed)
    if ('failure' in heard) return heard
    const answer = { kind: 'heard', value: heard.ok } as const
    return succeed({ kind: 'call-recorded', call, node, request, answer })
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
