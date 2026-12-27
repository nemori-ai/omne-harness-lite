import type { ContentBlock } from '@omne-harness/content-block'
import type {
  Arrived,
  AgentJournalReading,
  InputProvenance,
  LoopData,
  LoopRecordRead,
} from '@omne-harness/agent-contract'
import type { LoopDrive, Step } from './drive.ts'
import type { TakeRequest } from './loop-request.ts'
import { mediaOf, textOf } from './reading.ts'

// take(): inputs from the head of the queue, each with its source. Waiting for named sources answers once one of
// theirs is queued, or unreachable, taking none, once the coordinator can tell none of theirs can come.

type Reading<P> = AgentJournalReading<P>['inputs']
type Asking<P> = Parameters<Reading<P>>[0]
type Batch = Extract<Awaited<ReturnType<Reading<unknown>>>, { ok: unknown }>['ok']

const fromOf = ({
  source,
  background,
  live,
  said,
  asks,
}: InputProvenance): Readonly<Record<string, LoopData>> => ({
  source,
  ...(background === undefined ? {} : { background: { ...background } }),
  ...(live === undefined ? {} : { live }),
  ...(said === undefined ? {} : { said }),
  ...(asks === undefined ? {} : { asks }),
})

/** Each input taken: its text, where it came from, and the media it refers to. */
const inputsOf = ({ batch, messages, provenance }: Batch): LoopData =>
  messages.map((message, at) => ({
    id: String(batch.ordered[at]),
    text: textOf(message),
    ...fromOf(provenance[at]!),
    media: mediaOf(message),
  }))

const UNREACHABLE = () => ({ unreachable: true })

export class TakeSteps<P, B extends ContentBlock> {
  private readonly host: LoopDrive<P, B>
  /** The take before which what came from elsewhere was put in: it is asked for once, though a take is tried again. */
  private broughtFor: number | null = null
  private before: Arrived['before']

  constructor(host: LoopDrive<P, B>) {
    this.host = host
  }

  async take(
    read: LoopRecordRead,
    call: number,
    request: TakeRequest,
    signal: AbortSignal,
  ): Promise<Step> {
    const at: Asking<P> = { ...this.host.at(), watermark: read.inputWatermark }
    const queued = await this.host.deps.journal.inputs(at)
    if ('failure' in queued) return this.host.unless(queued.failure)
    const advance = this.host.authority
    const conditions = await this.host.deps.conditions.read({
      ...this.host.access,
      advance,
      previous: null,
    })
    if ('failure' in conditions) return this.host.unless(conditions.failure)
    const progression = conditions.ok.progression.kind
    const { wait, most } = request
    const empty = queued.ok.batch.ordered.length === 0
    if (wait === 'person' && empty && progression !== 'continue') return 'idle'
    const sources = wait === null || wait === 'person' ? null : wait.sources
    if (sources !== null && !queued.ok.provenance.some(of => sources.includes(of.source))) {
      const reach = await this.host.deps.journal.reach({ ...this.host.at(), sources })
      if ('failure' in reach) return this.host.unless(reach.failure)
      return reach.ok === 'waiting'
        ? 'idle'
        : this.read(read, call, { ...at, most: 0 }, UNREACHABLE)
    }
    const { inputArrivals } = this.host.deps
    if (inputArrivals !== undefined && this.broughtFor !== call) {
      this.broughtFor = call
      const { isMore, before } = await inputArrivals
        .bringIn({ ...this.host.at(), signal })
        .catch((): Arrived => ({ isMore: false }))
      this.before = before
      if (isMore) return 'progress'
    }
    const fed = (taken: Batch): LoopData => ({ inputs: inputsOf(taken), progression })
    return most === null
      ? this.commit(read, call, queued.ok, fed(queued.ok))
      : this.read(read, call, { ...at, most }, fed)
  }

  private async read(
    read: LoopRecordRead,
    call: number,
    at: Asking<P>,
    fed: (taken: Batch) => LoopData,
  ) {
    const taken = await this.host.deps.journal.inputs(at)
    return 'failure' in taken
      ? this.host.unless(taken.failure)
      : this.commit(read, call, taken.ok, fed(taken.ok))
  }

  private commit(read: LoopRecordRead, call: number, { batch }: Batch, value: LoopData) {
    const before = this.broughtFor === call ? this.before : undefined
    return this.host.commit(read, call, 'take', {
      append: [
        { kind: 'taken', call, batch: batch.id },
        { kind: 'fed', call, answer: { kind: 'inline', value } },
      ],
      events: [{ kind: 'input-taken', batch, ...(before !== undefined && { before }) }],
    })
  }
}
