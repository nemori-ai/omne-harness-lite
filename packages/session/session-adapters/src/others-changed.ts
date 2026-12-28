import type { TenantId } from '@omne-harness/legal-identity'
import type { Outcome } from '@omne-harness/operation-result'
import {
  deriveSessionOperation,
  heardPlaceOf,
  lastKnownOf,
  touchedSince,
  type SessionFailure,
  type SessionId,
  type SessionReconciliation,
  type ToldMark,
  type TouchedFile,
  type WorkSnapshot,
} from '@omne-harness/session-contract'
import { ABORTED, unlessAborted } from '@omne-harness/time-source'
import { untilHandedIn } from './handed-in.ts'
import {
  keyOf,
  othersChangedFact,
  type AttachedInstance,
  type InstancePlace,
  type NewsOfInstance,
  type Read,
  type Told,
} from './others-changed-fact.ts'

export type KnownFile = Readonly<{
  path: string
  sinceMs: number
  knownMs: number
  version: string | null
  stamp: ToldMark['stamp']
  isGone: boolean
  isTold: boolean
  isCompared: boolean
  onlyRecorded?: boolean
}>

export type { AttachedInstance, NewsOfInstance } from './others-changed-fact.ts'

type At<P> = Readonly<{ principal: P; tenant: TenantId; session: SessionId }>

export type OthersChangedPorts<P, H extends AttachedInstance = AttachedInstance> = Readonly<{
  readWork(at: At<P>): Promise<Outcome<WorkSnapshot, SessionFailure>>
  attached(at: At<P>, snapshot: WorkSnapshot): Promise<readonly H[] | null>
  news(
    at: At<P>,
    place: InstancePlace,
    asked: Readonly<{
      reader: string
      execution: string
      after: number | null
      files: readonly KnownFile[]
      signal: AbortSignal
      here(): Promise<H | null>
    }>,
  ): Promise<NewsOfInstance | null>
  receive(
    at: At<P>,
  ): Promise<((input: Received<P>) => ReturnType<SessionReconciliation<P>['receive']>) | null>
  limitMs(tenant: TenantId): Promise<number>
  now(): number
  pause(ms: number, signal: AbortSignal): Promise<void>
  warn(line: string): void
}>
type Received<P> = Omit<Parameters<SessionReconciliation<P>['receive']>[0], 'principal'>

export type BroughtIn = 'told' | 'nothing' | 'not-asked'
export type AskedBefore = 'step' | 'end'

type Brought = Readonly<{
  answer: BroughtIn
  run?: string
  compared?: readonly string[]
  isOnRecord?: boolean
}>
const NOTHING: Brought = { answer: 'nothing' }
const NOT_ASKED: Brought = { answer: 'not-asked' }

/** With nothing to tell, how far it has read stands only here; so far past the place in the log, it is put there too. */
const PLACE_BEHIND = 200
const SESSIONS_REMEMBERED = 1_000
const LIMIT_LEAST_MS = 1_000
const LIMIT_NOT_READ_MS = 3_000

function knownFile(file: TouchedFile): KnownFile {
  const known = lastKnownOf(file)
  const { version, stamp, isGone, isCompared } = known
  const { told, path, atMs } = file
  const isTold = known === told
  const knownMs = told === undefined ? atMs : Math.max(told.atMs, atMs)
  const sinceMs = touchedSince(file)
  return { path, sinceMs, knownMs, version, stamp, isGone, isTold, isCompared }
}

const fileKey = (at: InstancePlace, path: string) => JSON.stringify([keyOf(at), path])

function keptOfLast<V>(most: number) {
  const kept = new Map<string, V>()
  return {
    get: (key: string) => kept.get(key),
    put(key: string, value: V): void {
      kept.delete(key)
      kept.set(key, value)
      for (const [oldest] of kept) {
        if (kept.size <= most) break
        kept.delete(oldest)
      }
    },
  }
}

type Ports<P, H extends AttachedInstance> = OthersChangedPorts<P, H>

function attachedNow<P, H extends AttachedInstance>(
  ports: Ports<P, H>,
  at: At<P>,
  snapshot: WorkSnapshot,
) {
  let asked: Promise<readonly H[]> | undefined
  return () =>
    (asked ??= ports.attached(at, snapshot).then(attached => {
      if (attached === null) throw new Error('what is attached cannot be told now')
      return attached
    }))
}

export type StepLimitPorts = Pick<OthersChangedPorts<never>, 'limitMs' | 'now' | 'pause'>

/** No tenant can set less than the least: the setting is read only by an ask that took this long, for that read may wait for the disk too. */
async function overtime(
  ports: StepLimitPorts,
  tenant: TenantId,
  signal: AbortSignal,
): Promise<void> {
  const startedMs = ports.now()
  await ports.pause(LIMIT_LEAST_MS, signal)
  if (signal.aborted) return
  const notRead = ports.pause(LIMIT_NOT_READ_MS, signal).then(() => LIMIT_NOT_READ_MS)
  const limitMs = await Promise.race([ports.limitMs(tenant), notRead])
  await ports.pause(Math.max(0, limitMs - (ports.now() - startedMs)), signal)
}

/** One time limit for all that is asked before a step. `done` lets go of it. */
export function stepLimit(
  ports: StepLimitPorts,
  tenant: TenantId,
  signal: AbortSignal,
): Readonly<{ within: AbortSignal; done(): void }> {
  const stop = new AbortController()
  const within = AbortSignal.any([signal, stop.signal])
  void overtime(ports, tenant, within)
    .catch(() => undefined)
    .then(() => stop.abort())
  return { within, done: () => stop.abort() }
}

/** The end of a round waits for a file that no record tells of only once: which did already is known only here, and one forgotten costs one step. */
function createHeldEnds() {
  const ends =
    keptOfLast<Readonly<{ run: string; files: ReadonlySet<string> }>>(SESSIONS_REMEMBERED)
  const heldIn = (session: string, run: string): ReadonlySet<string> => {
    const held = ends.get(session)
    return held === undefined || held.run !== run ? new Set() : held.files
  }
  return {
    heldIn,
    isHeldBy(session: string, { answer, run, compared = [], isOnRecord }: Brought): boolean {
      if (answer !== 'told' || run === undefined) return false
      const held = heldIn(session, run)
      ends.put(session, { run, files: new Set([...held, ...compared]) })
      return isOnRecord === true || compared.some(file => !held.has(file))
    },
  }
}

/** Asks what others changed in the files of a session, and puts it into the session as one reminder. One at a time for each session: who asks while one runs gets its answer. */
export function createOthersChanged<P, H extends AttachedInstance = AttachedInstance>(
  ports: OthersChangedPorts<P, H>,
) {
  const readTo = keptOfLast<Map<string, number>>(SESSIONS_REMEMBERED)
  const heldEnds = createHeldEnds()
  const running = new Map<string, Promise<Brought>>()

  function remember(session: string, read: readonly Read[]): void {
    const places = readTo.get(session) ?? new Map<string, number>()
    for (const { at, news } of read) places.set(keyOf(at), news.position)
    readTo.put(session, places)
  }

  async function newsOf(
    at: At<P>,
    snapshot: WorkSnapshot,
    attached: () => Promise<readonly H[]>,
    {
      execution,
      held,
      signal,
    }: Readonly<{ execution: string; held: ReadonlySet<string>; signal: AbortSignal }>,
  ): Promise<readonly Read[]> {
    const touched = (snapshot.touchedFiles ?? []).filter(
      file => !(file.kind === 'gone' && file.isDirectory),
    )
    const places = new Map(touched.map(file => [keyOf(file), file]))
    const read = await Promise.all(
      [...places].map(async ([key, { workspace, instance }]): Promise<Read | null> => {
        const place = { workspace, instance }
        const placed = heardPlaceOf(snapshot, place)
        const seen = readTo.get(at.session)?.get(key) ?? null
        const after = placed === null || seen === null ? (seen ?? placed) : Math.max(placed, seen)
        const files = touched
          .filter(file => keyOf(file) === key)
          .map(knownFile)
          .map(file =>
            held.has(fileKey(place, file.path)) ? { ...file, onlyRecorded: true } : file,
          )
        const news = await ports.news(at, place, {
          reader: `session:${at.session}`,
          execution,
          after,
          files,
          signal,
          here: async () => (await attached()).find(each => keyOf(each) === key) ?? null,
        })
        return news === null ? null : { at: place, news, files, after: placed }
      }),
    )
    return read.filter(one => one !== null)
  }

  async function bring(at: At<P>, before: AskedBefore, signal: AbortSignal): Promise<Brought> {
    const work = await ports.readWork(at)
    if ('failure' in work || work.ok.run.kind !== 'active') return NOT_ASKED
    const { run, execution } = work.ok.run
    const { tenant, session } = at
    const attached = attachedNow(ports, at, work.ok)
    const held = before === 'end' ? heldEnds.heldIn(session, run) : new Set<string>()
    const read = await newsOf(at, work.ok, attached, {
      execution: execution.execution,
      held,
      signal,
    })
    const moved = read.filter(
      ({ after, news: { position, changes } }) =>
        changes.length > 0 || (after !== null && position - after > PLACE_BEHIND),
    )
    if (moved.length === 0) {
      remember(session, read)
      return NOTHING
    }
    const all = await attached()
    const told = moved.flatMap((one): Told[] => {
      const here = all.find(each => keyOf(each) === keyOf(one.at))
      return here === undefined ? [] : [{ ...one, at: here }]
    })
    if (told.length === 0) return NOTHING
    const receive = await ports.receive(at)
    if (receive === null) return NOT_ASKED
    const fact = othersChangedFact(session, told, { isSeveral: all.length > 1, atMs: ports.now() })
    const operation = deriveSessionOperation({ kind: 'fact', fact })
    const answer = await receive({ tenant, session, operation, fact })
    if ('failure' in answer) {
      if (answer.failure.kind !== 'changed')
        ports.warn(`session ${session} was not told what others changed: ${answer.failure.kind}`)
      return NOT_ASKED
    }
    remember(session, read)
    if (fact.reminder === null) return NOTHING
    await untilHandedIn(
      { readWork: () => ports.readWork(at), pause: ports.pause },
      fact.source.record,
      signal,
    )
    const changes = told.flatMap(({ at: place, news }) =>
      news.changes.map(change => ({ place, ...change })),
    )
    return {
      answer: 'told',
      run,
      isOnRecord: changes.some(({ by }) => by.kind !== 'unknown'),
      compared: changes
        .filter(({ by }) => by.kind === 'unknown')
        .flatMap(({ place, files }) => files.map(({ path }) => fileKey(place, path))),
    }
  }

  function start(at: At<P>, before: AskedBefore, signal: AbortSignal): Promise<Brought> {
    const work: Promise<Brought> = bring(at, before, signal)
      .catch((error: unknown) => {
        ports.warn(`asking what others changed failed: ${String(error)}`)
        return NOT_ASKED
      })
      .finally(() => {
        if (running.get(at.session) === work) running.delete(at.session)
      })
    running.set(at.session, work)
    return work
  }

  return {
    async bringIn(
      at: At<P>,
      signal: AbortSignal,
      before: AskedBefore = 'step',
      shared?: AbortSignal,
    ): Promise<BroughtIn> {
      const own = shared === undefined ? stepLimit(ports, at.tenant, signal) : null
      const limit = own?.within ?? AbortSignal.any([signal, shared!])
      const under = running.get(at.session)
      const work = under ?? start(at, before, limit)
      const brought = await unlessAborted(work, limit)
      own?.done()
      if (brought === ABORTED) {
        // It had its own time and that of this ask: whoever asks next does not wait for it.
        if (under !== undefined && !signal.aborted && running.get(at.session) === under)
          running.delete(at.session)
        return 'not-asked'
      }
      if (before === 'end' && brought.answer === 'told')
        return heldEnds.isHeldBy(at.session, brought) ? 'told' : 'nothing'
      return brought.answer
    },
  }
}

export type OthersChanged<P> = ReturnType<typeof createOthersChanged<P>>
