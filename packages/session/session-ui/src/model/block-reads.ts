import { readTenantText } from '@omne-harness/public-contract'
import type { ClientOf } from '@omne-harness/sdk/core'
import type { SessionDiagnosticsProtocol } from '@omne-harness/session-diagnostics-protocol'
import { sameReading } from './same-reading.ts'

export type BlockRead =
  | 'original'
  | 'fitted'
  | 'derived'
  | 'transcript'
  | 'slice-note'
  | 'media-note'
  | 'heard-note'

/** One run: where it started, whether it is open, its reply line, its block reads in call order (a later one wins). */
export type RunReads = Readonly<{
  run: string
  position: bigint
  open: boolean
  said: string | null
  reads: readonly (readonly [string, BlockRead])[]
}>

export interface BlockReadsSource {
  /** Every run of the session, or only the one named; null when they could not be read. It does not reject. */
  runsOf(tenant: string, session: string, run: string | null): Promise<readonly RunReads[] | null>
}
export interface BlockReadsHolder {
  attach(source: BlockReadsSource): () => void
}

export type ReadsPoint = Readonly<{ revision: string | null; run: string | null }>

export const blockKey = (message: string, block: string): string => `${message}\n${block}`

type RunFacts = Readonly<{ open: boolean; said: string | null }>
type Known = Readonly<{
  revision: string | null
  reads: ReadonlyMap<string, BlockRead>
  replies: ReadonlyMap<string, string>
  /** In the order the runs started: the first read brings every run, a later one only the newest. */
  runs: ReadonlyMap<string, RunFacts>
}>

/** Said once: under the first reply, and again only where the model or the effort changed. */
function repliesOf(runs: ReadonlyMap<string, RunFacts>): Map<string, string> {
  const replies = new Map<string, string>()
  let before: string | null = null
  for (const [run, { said }] of runs) {
    if (said === null || said === before) continue
    replies.set(run, said)
    before = said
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
  for (const run of [...read].sort((left, right) => Number(left.position - right.position))) {
    runs.set(run.run, { open: run.open, said: run.said })
    for (const [block, each] of run.reads) reads.set(block, each)
  }
  return { revision, reads, replies: repliesOf(runs), runs }
}

const saysTheSame = (was: Known, now: Known): boolean =>
  sameReading([...was.runs], [...now.runs]) && sameReading([...was.reads], [...now.reads])

/** The newest known run while it was open, and the run the page names when new or open: an ended run stays as read. */
function changedRuns(known: Known, point: ReadsPoint): string[] {
  const runs = new Set<string>()
  const newest = [...known.runs].at(-1)
  if (newest?.[1].open === true) runs.add(newest[0])
  if (point.run !== null && known.runs.get(point.run)?.open !== false) runs.add(point.run)
  return [...runs]
}

/** Every run at first, then the runs that may have moved; one read at a time, then one more if the page moved on. */
export class BlockReads implements BlockReadsHolder {
  #source: BlockReadsSource | null = null
  #version = 0
  readonly #known = new Map<string, Known>()
  readonly #latest = new Map<string, ReadsPoint>()
  readonly #reading = new Map<string, object>()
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
    if (source === null) return
    const at = blockKey(tenant, session)
    this.#latest.set(at, point)
    const known = this.#known.get(at)
    if (this.#reading.has(at) || known?.revision === point.revision) return
    const runs = known === undefined ? [null] : changedRuns(known, point)
    if (runs.length === 0) return
    const flight = {}
    this.#reading.set(at, flight)
    void Promise.all(runs.map(run => source.runsOf(tenant, session, run))).then(answers => {
      if (this.#reading.get(at) !== flight) return
      if (answers.every(answer => answer !== null)) {
        const was = this.#known.get(at)
        const now = merged(was, answers.flat(), point.revision)
        this.#known.set(at, now)
        if (was === undefined || !saysTheSame(was, now)) this.#bump()
      }
      this.#reading.delete(at)
      const latest = this.#latest.get(at) ?? point
      if (latest !== point) this.want(tenant, session, latest)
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
