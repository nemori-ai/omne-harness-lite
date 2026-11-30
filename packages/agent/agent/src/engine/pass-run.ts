import type { ContentBlock } from '@omne-harness/content-block'
import {
  foldLoopRecord,
  type LoopRecordEntry,
  type LoopRecordRead,
  type LoopRecordView,
} from '@omne-harness/agent-contract'
import type { CardPlace, MemberAsk } from './card-steps.ts'
import type { LoopDrive, Step } from './drive.ts'
import type { MemberCards } from './passes.ts'

export type MemberRead<C> =
  | Readonly<{ kind: 'concluded'; conclusion: C }>
  | Readonly<{ kind: 'pending' }>
  | Readonly<{ kind: 'moved'; step: Step }>

/** What one kind of point answers for itself; the mechanism of a pass is the same at every point. */
export type PassKind<R, C> = Readonly<{
  key: string
  call: number
  phase: string
  place: (ordinal: number) => CardPlace
  conclude: (ordinal: number, fresh: boolean, asked: MemberCards) => Promise<R>
  askOf: (result: R) => MemberAsk | null
  read: (result: R) => Promise<MemberRead<C>>
  ends: (all: readonly C[]) => boolean
  entries: (ordinal: number, conclusion: C, all: readonly C[], ended: boolean) => LoopRecordEntry[]
  /** Whether the record still waits on member `ordinal`: the guard of the commit. */
  waits: (view: LoopRecordView, ordinal: number) => boolean
}>

// A pass at a point, Agent's or the loop's: members in chain order, fresh only when this process requested them.
export class PassRun<P, B extends ContentBlock> {
  private readonly host: LoopDrive<P, B>
  /** The members this process requested: a hint, gone with the drive, so a member in flight then is replayed. */
  private readonly requested = new Set<string>()

  constructor(host: LoopDrive<P, B>) {
    this.host = host
  }

  /** This process opened the pass, or pinned its chain: its first member is requested here. */
  opened(key: string): void {
    this.requested.add(`${key}/0`)
  }

  async next<R, C>(
    read: LoopRecordRead,
    kind: PassKind<R, C>,
    earlier: readonly C[],
  ): Promise<Step> {
    const ordinal = earlier.length
    const fresh = this.requested.has(`${kind.key}/${ordinal}`)
    const moved = await this.host.cards.member(
      read,
      this.host.folded(read),
      kind.place(ordinal),
      asked => kind.conclude(ordinal, fresh, asked),
      kind.askOf,
    )
    if ('step' in moved) return moved.step
    const member = await kind.read(moved.result)
    if (member.kind === 'pending') return 'idle'
    if (member.kind === 'moved') return member.step
    const all = [...earlier, member.conclusion]
    const ended = kind.ends(all)
    if (!ended) this.requested.add(`${kind.key}/${ordinal + 1}`)
    const append = kind.entries(ordinal, member.conclusion, all, ended)
    return this.host.keep(read, kind.call, `${kind.phase}-${ordinal}`, current => {
      const folded = foldLoopRecord(current.entries)
      return 'ok' in folded && kind.waits(folded.ok, ordinal) ? { append } : null
    })
  }
}
