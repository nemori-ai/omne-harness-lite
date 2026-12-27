import type { Access } from '@omne-harness/legal-identity'
import { lineChanges } from '@omne-harness/line-changes'
import {
  actingIn,
  decide,
  landingId,
  standingOf,
  type CheckpointId,
  type ClashMet,
  type InstanceId,
  type LandedFileRead,
  type LandedThere,
  type LandingId,
  type LandingRead,
  type LandingStanding,
  type LandingTold,
  type Piece,
  type Sorting,
  type Toward,
  type WorkspaceLanded,
} from '@omne-harness/workspace-contract'
import { versionOf } from '../content-parts.ts'
import type { LandingRecord, SourceStanding } from '../copy-txn.ts'
import {
  admitted,
  digestOf,
  NOT_PERMITTED,
  tenantText,
  unavailable,
  workspaceText,
  type Blocked,
} from '../gate.ts'
import { takenOut } from '../landing/taken-out.ts'
import { lineOf, type CopiesDependencies } from './dependencies.ts'
import { linesAt, pieceOf } from './detail.ts'
import { workspaceOf, type Places } from './places.ts'
import { committed, Hindered, kept, readIn } from './trouble.ts'

const MOST_AT_ONCE = 100
const LOOKED_AT = 1_000
const MOST_BYTES = 64 * 1024 * 1024
const SAID_LENGTH = 500
const NOTHING_THERE: Piece = { line: 1, lines: [], more: 0 }

type Asker = Readonly<{ tenant: string; governs: boolean }>

const isAnswer = (value: object): value is Blocked => 'kind' in value

/** The landings of a source, for whoever looks at them and for whoever takes one out or in again. */
export function createLanded<P>(
  deps: Pick<
    CopiesDependencies<P>,
    'authority' | 'store' | 'copies' | 'terms' | 'now' | 'landingAsked'
  >,
  places: Places,
): WorkspaceLanded<P> &
  Readonly<{ toldOf(record: LandingRecord, tenant: string): Promise<LandingTold> }> {
  const { store, copies, now } = deps

  async function asking(access: Access<P>, workspace: string): Promise<Asker | Blocked> {
    const tenant = tenantText(access)
    if (tenant === null) return NOT_PERMITTED
    const blocked = await admitted(deps.authority, access, 'workspace.view', workspace)
    if (blocked !== null) return blocked
    const state = readIn(await store.state(tenant, workspace))
    if (state === null) return NOT_PERMITTED
    return { tenant, governs: decide(standingOf(state.relation), 'dissociate') === 'allow' }
  }

  async function answering<T>(work: () => Promise<T>) {
    try {
      return await work()
    } catch (error) {
      return unavailable(error instanceof Hindered ? error.message : String(error))
    }
  }

  async function ofLanding(
    access: Access<P>,
    landing: LandingId,
  ): Promise<Readonly<{ record: LandingRecord; asker: Asker }> | Blocked> {
    const record = readIn(await store.landing(landing))
    if (record === null || record.undoes !== null) return NOT_PERMITTED
    const asker = await asking(access, record.workspace)
    return isAnswer(asker) ? asker : { record, asker }
  }

  /** Whose work has the place, and is written to its end first. */
  async function waitsFor(
    { queue, asks }: SourceStanding,
    tenant: string,
  ): Promise<LandedThere | null> {
    const acting = actingIn(queue)
    if (acting?.kind !== 'landing' || queue.place?.isRecorded !== true) return null
    const copy = readIn(await store.copy(acting.copy))
    const ask = asks.find(each => each.copy === acting.copy)
    if (copy === null || ask === undefined) return null
    return copy.origin.tenant === tenant
      ? { kind: 'named', landing: ask.landing, name: copy.origin.name }
      : { kind: 'another-participant' }
  }

  async function standingTold(
    record: LandingRecord,
    source: SourceStanding | null,
    tenant: string,
  ): Promise<LandingStanding> {
    const { landing, tangle, now: latest, couldNot, isLetGo } = record
    const going = source?.undoings.find(({ root }) => root === landing)
    if (source !== null && going !== undefined)
      return {
        kind: 'going',
        toward: going.toward,
        waitsFor: await waitsFor(source, tenant),
      }
    if (tangle !== null) {
      const { toward, places, why, moved, sorting, with: others } = tangle
      return { kind: 'entangled', toward, with: others, places, why, moved, sorting }
    }
    const kept = latest?.keptUntilMs ?? record.keptUntilMs
    const isKept = kept > now() && (latest !== null || isLetGo !== true)
    const untilMs = isKept ? kept : null
    return latest?.isOut === true
      ? { kind: 'out', atMs: latest.atMs, untilMs, couldNot }
      : { kind: 'in', untilMs, couldNot }
  }

  async function told(
    record: LandingRecord,
    source: SourceStanding | null,
    { tenant, governs }: Asker,
  ): Promise<LandingTold> {
    const { landing, position, endedAtMs: atMs, files, isPartly, checked } = record
    const standing = await standingTold(record, source, tenant)
    const all = { landing, source: record.source, position, atMs, files, isPartly, standing }
    if (record.tenant !== tenant)
      return { kind: 'another-participant', ...all, checked: checked.kind, mayUndo: governs }
    const { copy, line, name, about, commits, putAside: aside } = record
    return { kind: 'own', ...all, copy, line, name, about, checked, commits, aside }
  }

  const standingAt = async (source: InstanceId) => readIn(await store.sourceAt(source)).standing

  /** The one side is as the source was once all was in; the other is that without what this landing brought. */
  async function sidesOf({
    landing,
    workspace,
    rounds,
  }: LandingRecord): Promise<Readonly<{ before: CheckpointId; after: CheckpointId }> | null> {
    const last = rounds.at(-1)
    if (last === undefined) return null
    const checkpoints = copies.checkpointsOf(workspace)
    const { into } = await takenOut(
      { checkpoints, line: lineOf.landed(landing) },
      last.after,
      rounds,
    )
    return { before: into, after: last.after }
  }

  /** What was written where it clashed: the changed lines nearest to there, or the other side's where nothing else is. */
  async function settledAt(
    { path, lines, with: others }: ClashMet,
    record: LandingRecord,
    { before, after }: Readonly<{ before: CheckpointId; after: CheckpointId }>,
  ): Promise<LandingRead['settled'][number]> {
    const checkpoints = copies.checkpointsOf(record.workspace)
    const [was, is] = await Promise.all([before, after].map(at => linesAt(checkpoints, at, path)))
    const all = { path, with: others }
    if (!was || !is) return { ...all, now: NOTHING_THERE }
    const at = lines?.[0]?.right ?? { start: 0, count: is.length }
    const { places } = lineChanges(was.join('\n'), is.join('\n'))
    const nearest = places.toSorted(
      (one, other) =>
        Math.abs(one.before.start - at.start) - Math.abs(other.before.start - at.start),
    )[0]
    return { ...all, now: pieceOf(is, nearest?.after ?? at) }
  }

  /** Whether anything was done since where it was to be taken out by hand. That what was done is right is for nobody here to say. */
  async function wasChanged(
    tenant: string,
    { workspace, source, landing, tangle, files }: LandingRecord,
  ) {
    if (tangle === null || tangle.seen === null) return false
    const found = await places.find(tenant, workspace, source)
    if (found.kind !== 'place') throw new Hindered('now', found.kind)
    const { root, as } = found.place
    const checkpoints = copies.checkpointsOf(workspace)
    const asked = { directory: root.root, as, line: lineOf.landed(landing), beside: tangle.seen }
    const { checkpoint } = kept(await checkpoints.record(asked))
    const { changes } = kept(await checkpoints.compare(tangle.seen, checkpoint))
    const paths = new Set(
      tangle.places.length > 0 ? tangle.places.map(({ path }) => path) : files.first,
    )
    return changes.some(
      change => paths.has(change.path) || (change.kind === 'renamed' && paths.has(change.from)),
    )
  }

  const moveDigest = (landing: LandingId, toward: Toward) => `${toward} ${landing}`

  return {
    toldOf: async (record, tenant) =>
      told(record, await standingAt(record.source), { tenant, governs: false }),

    list: (access, { workspace, instance }, { before, limit }) =>
      answering(async () => {
        const text = workspaceText(workspace)
        const asker = text === null ? NOT_PERMITTED : await asking(access, text)
        if (isAnswer(asker)) return asker
        const most = Math.max(1, Math.min(limit, MOST_AT_ONCE))
        const found: LandingRecord[] = []
        let from = before
        for (let looked = 0; looked < LOOKED_AT && found.length <= most; looked += MOST_AT_ONCE) {
          const page = readIn(await store.landings(instance, from, MOST_AT_ONCE))
          found.push(...page.filter(each => each.undoes === null && each.workspace === text))
          from = page.at(-1)?.position ?? null
          if (page.length < MOST_AT_ONCE) break
        }
        const shown = found.slice(0, most)
        const standing = await standingAt(instance)
        const landings = await Promise.all(shown.map(record => told(record, standing, asker)))
        const next = found.length > most ? shown.at(-1)!.position : null
        return { kind: 'read', landings, next } as const
      }),

    told: (access, landing) =>
      answering(async () => {
        const found = await ofLanding(access, landing)
        if (isAnswer(found)) return found
        const { record, asker } = found
        const value = await told(record, await standingAt(record.source), asker)
        return {
          kind: 'read',
          value: { ...value, workspace: workspaceOf(record.workspace) },
        } as const
      }),

    read: (access, landing) =>
      answering(async () => {
        const found = await ofLanding(access, landing)
        if (isAnswer(found)) return found
        const { record, asker } = found
        const [standing, sides] = [await standingAt(record.source), await sidesOf(record)]
        const isOwn = record.tenant === asker.tenant
        const checkpoints = copies.checkpointsOf(record.workspace)
        const value: LandingRead = {
          landing: await told(record, standing, asker),
          changes:
            sides === null
              ? null
              : kept(await checkpoints.compare(sides.before, sides.after)).changes,
          settled:
            sides === null || !isOwn
              ? []
              : await Promise.all(record.settled.map(clash => settledAt(clash, record, sides))),
        }
        return { kind: 'read', value } as const
      }),

    readFile: (access, { landing, path, side }, { from, bytes }) =>
      answering(async () => {
        const found = await ofLanding(access, landing)
        if (isAnswer(found)) return found
        const { record } = found
        const sides = await sidesOf(record)
        const answer = (value: LandedFileRead) => ({ kind: 'read', value }) as const
        if (sides === null) return answer({ kind: 'not-found', what: 'contents' })
        const checkpoints = copies.checkpointsOf(record.workspace)
        const { changes } = kept(await checkpoints.compare(sides.before, sides.after))
        const isItsOwn = changes.some(
          change => change.path === path || (change.kind === 'renamed' && change.from === path),
        )
        if (!isItsOwn) return answer({ kind: 'not-found', what: 'path' })
        const read = kept(await checkpoints.read(sides[side], path, MOST_BYTES))
        if (read.kind !== 'file') return answer(read)
        return answer({
          kind: 'file',
          version: versionOf(read.bytes),
          bytes: read.bytes.length,
          from,
          part: read.bytes.subarray(from, from + bytes),
        })
      }),

    move: (access, { operation, landing, toward, by }) =>
      answering(async () => {
        const found = await ofLanding(access, landing)
        if (isAnswer(found)) return found
        const { record, asker } = found
        const terms = await deps.terms(access.tenant)
        if (terms === null) return unavailable('copy-settings')
        const answer = await store.onCopies('ask-to-undo', {
          operation,
          landing: landingId(`moved-${digestOf([asker.tenant, operation]).slice(0, 32)}`)!,
          root: landing,
          toward,
          tenant: asker.tenant,
          by,
          keepMs: terms.keepLandingMs,
          awayMs: terms.awayMs,
          atMs: now(),
        })
        if (answer.kind === 'unknown') return { kind: 'unknown' } as const
        if (answer.kind !== 'committed') return unavailable('store')
        const { kind } = answer.value
        if (kind === 'not-permitted') return NOT_PERMITTED
        if (kind === 'accepted') deps.landingAsked?.(record.source)
        return { kind }
      }),

    wasAsked: (access, { operation, landing, toward }) =>
      answering(async () => {
        const found = await ofLanding(access, landing)
        if (isAnswer(found)) return found
        const known = readIn(await store.operation(found.asker.tenant, operation))
        if (known === null) return { kind: 'not-accepted' } as const
        const isSame = known.kind === 'undo' && known.digest === moveDigest(landing, toward)
        return { kind: isSame ? 'accepted' : 'conflict' } as const
      }),

    sortOut: (access, { operation, landing, line }) =>
      answering(async () => {
        const found = await ofLanding(access, landing)
        if (isAnswer(found)) return found
        const { record, asker } = found
        if (record.tenant !== asker.tenant) return NOT_PERMITTED
        const answer = await store.onCopies('sort-out', {
          tenant: asker.tenant,
          operation,
          landing,
          line,
          atMs: now(),
        })
        if (answer.kind === 'unknown') return { kind: 'unknown' } as const
        if (answer.kind !== 'committed') return unavailable('store')
        if (answer.value.kind === 'accepted') deps.landingAsked?.(record.source)
        return answer.value
      }),

    async wasGiven(access, { operation, landing, line }) {
      const tenant = tenantText(access)
      if (tenant === null) return 'not-accepted'
      const known = await store.operation(tenant, operation)
      if (known.kind !== 'read') return 'unavailable'
      const isIt = known.value?.kind === 'sort-out' && known.value.digest === `${landing} ${line}`
      return isIt ? 'accepted' : 'not-accepted'
    },

    async sorted(access, line, { landed, said }) {
      const tenant = tenantText(access)
      if (tenant === null) return 'nothing'
      const done = await answering(async () => {
        let noted = 0
        for (const record of readIn(await store.landingsSorted(tenant, line))) {
          const isDone = await wasChanged(tenant, record)
          const sorting: Sorting = isDone
            ? { kind: 'sorted', line, atMs: now(), landing: landed }
            : { kind: 'not-sorted', line, reason: said.slice(0, SAID_LENGTH) }
          committed(await store.onCopies('sorting', { landing: record.landing, sorting }))
          noted += 1
        }
        return noted
      })
      if (typeof done !== 'number') return 'unavailable'
      return done > 0 ? 'noted' : 'nothing'
    },
  }
}

export type Landed<P> = ReturnType<typeof createLanded<P>>
