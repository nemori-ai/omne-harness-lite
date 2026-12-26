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
  isCompared: boolean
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
      after: number | null
      files: readonly KnownFile[]
      signal: AbortSignal
      /** The place as it is attached now, null where it is not. It throws when that cannot be told. */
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

/** With nothing to tell, how far it has read stands only here; so far past the place in the log, it is put there too. */
const PLACE_BEHIND = 200
const SESSIONS_REMEMBERED = 1_000
const HANDED_CHECK_MS = 10
const LIMIT_LEAST_MS = 1_000
const LIMIT_NOT_READ_MS = 3_000

function knownFile(file: TouchedFile): KnownFile {
  const { version, stamp, isGone, isCompared } = lastKnownOf(file)
  const { told, path, atMs } = file
  const knownMs = told === undefined ? atMs : Math.max(told.atMs, atMs)
  return { path, sinceMs: touchedSince(file), knownMs, version, stamp, isGone, isCompared }
}

type Ports<P, H extends AttachedInstance> = OthersChangedPorts<P, H>

/** Asked once, and only where it matters: it may wait for the disk. */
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

/** An input goes into a running execution after it is in the log: until then a step would not take it. */
async function handedIn<P, H extends AttachedInstance>(
  ports: Ports<P, H>,
  at: At<P>,
  input: string,
  signal: AbortSignal,
): Promise<void> {
  while (!signal.aborted) {
    const work = await ports.readWork(at)
    if ('failure' in work || work.ok.run.kind !== 'active') return
    const { pending, handed } = work.ok
    if (handed.some(each => each === input) || !pending.some(each => each === input)) return
    await ports.pause(HANDED_CHECK_MS, signal)
  }
}

/** No tenant can set less than the least: the setting is read only by an ask that took this long, for that read may wait for the disk too. */
async function overtime<P, H extends AttachedInstance>(
  ports: Ports<P, H>,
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

/** Asks what others changed in the files of a session, and puts it into the session as one reminder. One at a time for each session: who asks while one runs gets its answer. */
export function createOthersChanged<P, H extends AttachedInstance = AttachedInstance>(
  ports: OthersChangedPorts<P, H>,
) {
  const readTo = new Map<string, Map<string, number>>()
  const running = new Map<string, Promise<BroughtIn>>()

  function remember(session: string, read: readonly Read[]): void {
    const places = readTo.get(session) ?? new Map<string, number>()
    for (const { at, news } of read) places.set(keyOf(at), news.position)
    readTo.delete(session)
    readTo.set(session, places)
    for (const [oldest] of readTo) {
      if (readTo.size <= SESSIONS_REMEMBERED) break
      readTo.delete(oldest)
    }
  }

  async function newsOf(
    at: At<P>,
    snapshot: WorkSnapshot,
    attached: () => Promise<readonly H[]>,
    signal: AbortSignal,
  ): Promise<readonly Read[]> {
    const files = (snapshot.touchedFiles ?? []).filter(
      file => !(file.kind === 'gone' && file.isDirectory),
    )
    const places = new Map(files.map(file => [keyOf(file), file]))
    const read = await Promise.all(
      [...places].map(async ([key, { workspace, instance }]): Promise<Read | null> => {
        const place = { workspace, instance }
        const placed = heardPlaceOf(snapshot, place)
        const seen = readTo.get(at.session)?.get(key) ?? null
        const after = placed === null || seen === null ? (seen ?? placed) : Math.max(placed, seen)
        const news = await ports.news(at, place, {
          reader: `session:${at.session}`,
          after,
          files: files.filter(file => keyOf(file) === key).map(knownFile),
          signal,
          here: async () => (await attached()).find(each => keyOf(each) === key) ?? null,
        })
        return news === null ? null : { at: place, news, after: placed }
      }),
    )
    return read.filter(one => one !== null)
  }

  async function bring(at: At<P>, signal: AbortSignal): Promise<BroughtIn> {
    const work = await ports.readWork(at)
    if ('failure' in work || work.ok.run.kind !== 'active') return 'not-asked'
    const attached = attachedNow(ports, at, work.ok)
    const read = await newsOf(at, work.ok, attached, signal)
    const moved = read.filter(
      ({ after, news: { position, changes } }) =>
        changes.length > 0 || (after !== null && position - after > PLACE_BEHIND),
    )
    if (moved.length === 0) {
      remember(at.session, read)
      return 'nothing'
    }
    const all = await attached()
    const told = moved.flatMap((one): Told[] => {
      const here = all.find(each => keyOf(each) === keyOf(one.at))
      return here === undefined ? [] : [{ ...one, at: here }]
    })
    if (told.length === 0) return 'nothing'
    const receive = await ports.receive(at)
    if (receive === null) return 'not-asked'
    const fact = othersChangedFact(at.session, told, {
      isSeveral: all.length > 1,
      atMs: ports.now(),
    })
    const { tenant, session } = at
    const operation = deriveSessionOperation({ kind: 'fact', fact })
    const answer = await receive({ tenant, session, operation, fact })
    if ('failure' in answer) {
      if (answer.failure.kind !== 'changed')
        ports.warn(`session ${session} was not told what others changed: ${answer.failure.kind}`)
      return 'not-asked'
    }
    remember(session, read)
    if (fact.reminder === null) return 'nothing'
    await handedIn(ports, at, fact.source.record, signal)
    return 'told'
  }

  return {
    async bringIn(at: At<P>, signal: AbortSignal): Promise<BroughtIn> {
      const stop = new AbortController()
      const limit = AbortSignal.any([signal, stop.signal])
      const waited = overtime(ports, at.tenant, limit).then(
        (): BroughtIn => (stop.abort(), 'not-asked'),
      )
      let work = running.get(at.session)
      if (work === undefined) {
        work = bring(at, limit)
          .catch((error: unknown): BroughtIn => {
            ports.warn(`asking what others changed failed: ${String(error)}`)
            return 'not-asked'
          })
          .finally(() => running.delete(at.session))
        running.set(at.session, work)
      }
      const answer = await Promise.race([work, waited])
      stop.abort()
      return answer
    },
  }
}

export type OthersChanged<P> = ReturnType<typeof createOthersChanged<P>>
