import { readTenantText } from '@omne-harness/public-contract'
import type { ClientOf } from '@omne-harness/sdk/core'
import type { SessionDiagnosticsProtocol } from '@omne-harness/session-diagnostics-protocol'

/** Which representation of a block the model read in its latest request. */
export type BlockRead = 'original' | 'fitted' | 'derived' | 'transcript'

/** What one run of a session tells of the reads: where it started, whether it ended, its reply line and its reads. */
export type RunReads = Readonly<{
  run: string
  position: bigint
  open: boolean
  said: string | null
  /** Block key and read, in the order of the model calls of the run: a later one stands for the block. */
  reads: readonly (readonly [string, BlockRead])[]
}>

/** What the session interface needs from whoever knows the reads. It does not know who that is. */
export interface BlockReadsSource {
  /** The runs of a session, every one known or only the one named; null when they could not be read. */
  runsOf(tenant: string, session: string, run: string | null): Promise<readonly RunReads[] | null>
}
/** Where the application assembly hands such a source to the session interface. */
export interface BlockReadsHolder {
  attach(source: BlockReadsSource): () => void
}

/** Where the page stands: its log position, and the latest run it knows of (the running one, else the last started). */
export type ReadsPoint = Readonly<{ revision: string | null; run: string | null }>

export const blockKey = (message: string, block: string): string => `${message}\n${block}`

type RunFacts = Readonly<{ position: bigint; open: boolean; said: string | null }>
type Known = Readonly<{
  revision: string | null
  reads: ReadonlyMap<string, BlockRead>
  replies: ReadonlyMap<string, string>
  runs: ReadonlyMap<string, RunFacts>
}>

/** Said once: under the first reply, and again only where the model or the effort changed. */
function repliesOf(runs: ReadonlyMap<string, RunFacts>): Map<string, string> {
  const replies = new Map<string, string>()
  let before: string | null = null
  const ordered = [...runs].sort(([, left], [, right]) => (left.position < right.position ? -1 : 1))
  for (const [run, { said }] of ordered) {
    if (said !== null && said !== before) replies.set(run, said)
    if (said !== null) before = said
  }
  return replies
}

function merged(
  known: Known | undefined,
  read: readonly RunReads[],
  revision: string | null,
): Known {
  const reads = new Map(known?.reads)
  const runs = new Map(known?.runs)
  for (const run of [...read].sort((left, right) => (left.position < right.position ? -1 : 1))) {
    runs.set(run.run, { position: run.position, open: run.open, said: run.said })
    for (const [block, each] of run.reads) reads.set(block, each)
  }
  return { revision, reads, replies: repliesOf(runs), runs }
}

function newestOf(runs: ReadonlyMap<string, RunFacts>): string | null {
  let newest: [string, RunFacts] | null = null
  for (const entry of runs)
    if (newest === null || entry[1].position > newest[1].position) newest = entry
  return newest?.[0] ?? null
}

/**
 * The runs whose reads may have moved since what is known: the latest known while it was open, and the run the page
 * names when it is new or open. A run that ended reads the same ever after.
 */
function changedRuns(known: Known, point: ReadsPoint): string[] {
  const runs = new Set<string>()
  const newest = newestOf(known.runs)
  if (newest !== null && known.runs.get(newest)?.open === true) runs.add(newest)
  if (point.run !== null && known.runs.get(point.run)?.open !== false) runs.add(point.run)
  return [...runs]
}

/**
 * The reads of the blocks of each open session. The first time all of its runs, after that only the runs that may
 * have moved; one read at a time per session, and when the page moved on meanwhile, one more read for where it stands.
 */
export class BlockReads implements BlockReadsHolder {
  #source: BlockReadsSource | null = null
  #version = 0
  readonly #known = new Map<string, Known>()
  readonly #reading = new Map<string, { wanted: ReadsPoint | null }>()
  readonly #listeners = new Set<() => void>()

  attach(source: BlockReadsSource): () => void {
    this.#source = source
    this.#forget()
    return () => {
      if (this.#source !== source) return
      this.#source = null
      this.#forget()
    }
  }

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener)
    return () => this.#listeners.delete(listener)
  }

  version = (): number => this.#version

  readOf(tenant: string, session: string, message: string, block: string): BlockRead | undefined {
    return this.#known.get(blockKey(tenant, session))?.reads.get(blockKey(message, block))
  }

  replyOf(tenant: string, session: string, run: string): string | undefined {
    return this.#known.get(blockKey(tenant, session))?.replies.get(run)
  }

  want(tenant: string, session: string, point: ReadsPoint): void {
    const source = this.#source
    const at = blockKey(tenant, session)
    const known = this.#known.get(at)
    if (source === null || known?.revision === point.revision) return
    const reading = this.#reading.get(at)
    if (reading !== undefined) {
      reading.wanted = point
      return
    }
    const runs = known === undefined ? null : changedRuns(known, point)
    if (known !== undefined && runs?.length === 0) {
      this.#known.set(at, { ...known, revision: point.revision })
      return
    }
    const flight = { wanted: null as ReadsPoint | null }
    this.#reading.set(at, flight)
    const asked =
      runs === null
        ? source.runsOf(tenant, session, null)
        : Promise.all(runs.map(run => source.runsOf(tenant, session, run))).then(answers =>
            answers.some(answer => answer === null)
              ? null
              : answers.flatMap(answer => answer ?? []),
          )
    void asked
      .then(read => {
        if (this.#source !== source || read === null) return
        this.#known.set(at, merged(this.#known.get(at), read, point.revision))
        this.#bump()
      })
      .catch(() => undefined)
      .finally(() => {
        if (this.#reading.get(at) !== flight) return
        this.#reading.delete(at)
        if (flight.wanted !== null && this.#source === source)
          this.want(tenant, session, flight.wanted)
      })
  }

  #forget(): void {
    this.#known.clear()
    this.#reading.clear()
    this.#bump()
  }

  #bump(): void {
    this.#version += 1
    for (const listener of this.#listeners) listener()
  }
}

type Client = Pick<ClientOf<SessionDiagnosticsProtocol>, 'read-session-diagnostics'>
type Body = Parameters<Client['read-session-diagnostics']>[0]
type Answer = Awaited<ReturnType<Client['read-session-diagnostics']>>
type Page = Extract<Answer, { outcome: 'succeeded' }>
type Diagnosed = Page['body']['runs'][number]
const PAGE_BYTES = '65536'
const PAGES = 16

type Dispatch = Diagnosed['modelCalls'][number]['dispatches'][number]

const BASIS: Readonly<Record<string, string>> = {
  selection: '会话选择',
  preference: '缺省推理强度',
}

function replyText({ profile, effort }: Dispatch): string | null {
  if (profile === undefined || 'kind' in profile) return null
  if (effort === undefined || 'kind' in effort || effort.basis === 'provider') return profile.name
  return `${profile.name} · ${String(effort.value)}（${BASIS[effort.basis]}）`
}

function runReadsOf(run: Diagnosed): RunReads {
  const last = run.modelCalls.flatMap(call => call.dispatches).at(-1)
  return {
    run: run.run,
    position: BigInt(run.started.position),
    open: run.terminal === null,
    said: last === undefined ? null : replyText(last),
    reads: run.modelCalls.flatMap(call =>
      call.reads.map(each => [blockKey(each.message, each.block), each.read] as const),
    ),
  }
}

/** The reads as the session diagnostics give them, page after page, of every run or of the one named. */
export function diagnosticsReads(client: Client): BlockReadsSource {
  return {
    async runsOf(tenant, session, run) {
      const owner = readTenantText(tenant)
      if (owner === undefined) return null
      const runs: RunReads[] = []
      let cursor: string | null = null
      for (let page = 0; page < PAGES; page += 1) {
        const body: Body =
          cursor === null
            ? { tenant: owner, session, cursor: null, run, pageBytes: PAGE_BYTES }
            : { tenant: owner, session, cursor }
        const answer: Answer | null = await client['read-session-diagnostics'](body).catch(
          () => null,
        )
        if (answer?.outcome !== 'succeeded') return null
        runs.push(...answer.body.runs.map(runReadsOf))
        if (answer.body.next === null) return runs
        cursor = answer.body.next
      }
      return runs
    },
  }
}
