import {
  onCopy,
  type CheckpointId,
  type Checkpoints,
  type ClashMet,
  type FileClash,
  type InstanceId,
  type LineOfWork,
  type StepStood,
  type TakenEarly,
} from '@omne-harness/workspace-contract'
import { lineOf } from '../copies/dependencies.ts'
import type { Place, Places } from '../copies/places.ts'
import { committed, Hindered, kept, readIn } from '../copies/trouble.ts'
import type { Brought, CopyRecord, Taking } from '../copy-txn.ts'
import { digestOf } from '../gate.ts'
import { createCommits } from './commits.ts'
import { recordCopy, recordSide, type LandingDeps } from './dependencies.ts'
import { stopForBranch } from './expecting.ts'
import { countedWithout, namesIn } from './merging-sides.ts'
import { countingOf } from './removals.ts'
import { broughtByNow, clashesMet, untoldOf, whatCame } from './rework.ts'
import { placed, statesIn } from './rounds.ts'
import { takeIn } from './taking-in.ts'
import { tellOfTaking } from './telling.ts'
import { between } from './trees.ts'

type InByNow = Readonly<{ record: CopyRecord; brought: Brought | null }>
const NOTHING: TakenEarly = { kind: 'nothing' }
const COPIES_REMEMBERED = 1_000
const MOST_READ_BYTES = 4 * 1024 * 1024
const MOST_TOLD = 2_000
const FACTS = { hasChanges: false, hasMarkers: false, nowMs: 0, keepMs: 0 }

/** What the other side has at the places that clash, as text. */
async function theirsAt(
  checkpoints: Pick<Checkpoints, 'read'>,
  people: CheckpointId,
  { path, lines }: ClashMet,
): Promise<string | null> {
  if (lines === null) return null
  const read = kept(await checkpoints.read(people, path, MOST_READ_BYTES))
  if (read.kind !== 'file') return null
  const all = new TextDecoder().decode(read.bytes).split('\n')
  const told = lines.map(({ right: { start, count } }) =>
    all.slice(start, start + count).join('\n'),
  )
  return told.join('\n…\n').slice(0, MOST_TOLD)
}

type EarlyDeps = Pick<LandingDeps, 'store' | 'copies' | 'contents' | 'changes' | 'now' | 'diagnose'>

async function sidesNow(
  { store, copies }: Pick<EarlyDeps, 'store' | 'copies'>,
  record: CopyRecord,
  source: Place,
  inCopy: Place,
) {
  const { copy, workspace, origin } = record
  const line = lineOf.early(copy)
  const checkpoints = copies.checkpointsOf(workspace)
  const trees = { checkpoints, line }
  const at = { checkpoints, copy: record }
  const { checkpoint: people } = kept(await recordSide(at, source, line, origin.base))
  if (people === origin.base) return null
  const { checkpoint: left, ignoredSince } = await recordCopy(at, inCopy, line, origin.base)
  const { removals, ...ours } = await countingOf(store, trees, record, { left, people })
  const names = namesIn(record)
  const merge = kept(await checkpoints.merge({ ...ours, right: people, line, names }))
  const clean = merge.kind === 'merged' ? merge.checkpoint : merge.clean
  const clashes = merge.kind === 'merged' ? [] : merge.clashes
  const ignored = await statesIn(trees, left, ignoredSince)
  const { checkpoint: into } = await placed(trees, clean, ignored)
  const counted = await countedWithout(
    trees,
    { base: ours.base, people },
    clashes.map(({ path }) => path),
  )
  return { people, left, into, counted, clashes, removals }
}

async function notTaken(
  { store, copies }: Pick<EarlyDeps, 'store' | 'copies'>,
  { origin, workspace }: CopyRecord,
  people: CheckpointId,
  clashes: readonly FileClash[],
  line: string,
): Promise<Extract<TakenEarly, { kind: 'took' }>['notTaken']> {
  if (clashes.length === 0) return []
  const checkpoints = copies.checkpointsOf(workspace)
  const met = await clashesMet(store, checkpoints, origin, people, clashes)
  const paths = met.map(({ path }) => path)
  const states = await statesIn({ checkpoints, line }, people, paths)
  const theirs = await Promise.all(met.map(clash => theirsAt(checkpoints, people, clash)))
  return met.map((clash, at) => ({
    ...clash,
    id: digestOf([origin.source, clash.path, states.get(clash.path) ?? null]).slice(0, 32),
    theirs: theirs[at]!,
  }))
}

/** How each source was when it was taken in last, by the position of its changes: with none since, it is not looked at. */
function createReadTo() {
  const readTo = new Map<InstanceId, string>()
  return {
    of: (copy: InstanceId) => readTo.get(copy),
    note(copy: InstanceId, at: string): void {
      readTo.delete(copy)
      readTo.set(copy, at)
      const [oldest] = readTo.keys()
      if (readTo.size > COPIES_REMEMBERED) readTo.delete(oldest!)
    },
  }
}

async function openOne(
  { store }: Pick<EarlyDeps, 'store'>,
  tenant: string,
  copy: InstanceId,
): Promise<CopyRecord | null> {
  const record = readIn(await store.copy(copy))
  if (record?.origin.tenant !== tenant) return null
  return record.state.kind === 'building' || record.state.kind === 'closed' ? null : record
}

/** What came in halfway is brought in whole, whoever began it. */
function createWhole(deps: EarlyDeps, places: Places) {
  const { store, copies } = deps
  const { countedFrom } = createCommits(deps)

  async function placeOf({ origin, workspace }: CopyRecord, instance: InstanceId): Promise<Place> {
    const found = await places.find(origin.tenant, workspace, instance)
    if (found.kind === 'place') return found.place
    throw new Hindered('now', found.kind === 'gone' ? found.reason : found.kind)
  }

  async function goOn(record: CopyRecord, taking: Taking): Promise<InByNow> {
    const { copy, workspace } = record
    const checkpoints = copies.checkpointsOf(workspace)
    const line = lineOf.early(copy)
    const inCopy = await placeOf(record, copy)
    const landing = { checkpoints, copy: record, line, inCopy }
    const { base, came, left: notIn } = await takeIn(deps, landing, taking)
    const clash = untoldOf(taking, notIn)
    const brought = broughtByNow(taking, came)
    if (brought !== null) await tellOfTaking(deps, landing, taking, came)
    const { left, into } = taking
    const took = await countedFrom(
      { copy: record, checkpoints },
      base,
      async () => {
        const command = { copy, taking: { left, into }, base, clash, brought, atMs: deps.now() }
        return committed(await store.onCopies('took-in', command)).kind === 'stale' ? null : 'took'
      },
      clash ?? record.more.clash,
    )
    const now = readIn(await store.copy(copy)) ?? record
    if (now.more.taking === null) await checkpoints.release(line)
    return { record: now, brought: took === null ? null : brought }
  }

  /** Half of what came in is no state of its own to stand at. Null: its landing is at it. */
  async function whole(record: CopyRecord): Promise<CopyRecord | null> {
    const { taking } = record.more
    if (taking === null) return record
    return record.state.kind === 'landing' ? null : (await goOn(record, taking)).record
  }

  return { placeOf, goOn, whole }
}

/** What is done for a copy before each step of whoever works in it. A landing does all of it again, so none of it is a promise. */
export function createEarly(deps: EarlyDeps, places: Places) {
  const { store, copies } = deps
  const { placeOf, goOn, whole } = createWhole(deps, places)
  const read = createReadTo()

  const latestIn = async (source: InstanceId): Promise<number> => {
    const asked = { instance: source, after: Number.MAX_SAFE_INTEGER, limit: 1, atMs: deps.now() }
    return readIn(await store.changes(asked)).latest
  }

  async function stand(tenant: string, copy: InstanceId): Promise<StepStood> {
    try {
      const found = await openOne(deps, tenant, copy)
      if (found === null) return { copy, missing: 'closed' }
      const record = await whole(found)
      if (record === null) return { copy, missing: 'landing' }
      const { root, as } = await placeOf(record, copy)
      const { checkpoint } = kept(
        await copies.checkpointsOf(record.workspace).record({
          directory: root.root,
          as,
          line: lineOf.steps(copy),
          beside: record.origin.base,
          leftOutLike: record.directory,
        }),
      )
      const { base } = record.origin
      kept(await copies.checkpointsOf(record.workspace).hold(lineOf.steps(copy), [base]))
      return { copy, checkpoint, base }
    } catch (error) {
      return { copy, missing: error instanceof Error ? error.message : String(error) }
    }
  }

  async function take(
    asked: CopyRecord,
    line: LineOfWork,
    signal: AbortSignal,
  ): Promise<TakenEarly> {
    let record = asked
    const { copy, workspace } = record
    const { source } = record.origin
    if (record.origin.line !== line) return NOTHING
    if (record.more.taking !== null) ({ record } = await goOn(record, record.more.taking))
    if (onCopy(record.state, 'take-in', FACTS).kind !== 'do') return NOTHING
    const position = await latestIn(source)
    if (read.of(copy) === `${position} ${record.origin.base}`) return NOTHING

    const [from, inCopy] = [await placeOf(record, source), await placeOf(record, copy)]
    const checkpoints = copies.checkpointsOf(workspace)
    if ((await stopForBranch({ source: from, branch: record.branch, checkpoints })) !== null)
      return NOTHING
    const early = lineOf.early(copy)
    let isBegun = false
    try {
      const sides = await sidesNow(deps, record, from, inCopy)
      if (sides === null) {
        read.note(copy, `${position} ${record.origin.base}`)
        return NOTHING
      }
      const { people, left, into, counted, clashes, removals } = sides
      const files = await between(checkpoints, left, into)
      const coming = await whatCame(store, checkpoints, record.origin, people, files)
      const met = await notTaken(deps, record, people, clashes, early)
      if (signal.aborted) return NOTHING
      const taking: Taking = {
        left,
        into,
        base: counted,
        rework: null,
        brought: coming,
        notTaken: met,
        sinceMs: deps.now(),
        ...removals,
      }
      const begun = committed(
        await store.onCopies('take-in', {
          copy,
          from: record.origin.base,
          taking,
          atMs: deps.now(),
        }),
      )
      if (begun.kind === 'stale') return NOTHING
      isBegun = true
      const { record: after, brought } = await goOn(record, taking)
      read.note(copy, `${position} ${after.origin.base}`)
      return brought === null && met.length === 0
        ? NOTHING
        : { kind: 'took', brought, notTaken: met }
    } finally {
      // What is on record names what this line holds, until whoever goes on with it is through.
      if (!isBegun) await checkpoints.release(early).catch(() => undefined)
    }
  }

  return {
    stand,
    whole,
    goOn,

    async among(tenant: string, instances: readonly InstanceId[]): Promise<readonly InstanceId[]> {
      const found: InstanceId[] = []
      for (const instance of new Set(instances))
        if ((await openOne(deps, tenant, instance)) !== null) found.push(instance)
      return found
    },

    async takeIn(
      tenant: string,
      line: LineOfWork,
      copy: InstanceId,
      signal: AbortSignal,
    ): Promise<TakenEarly> {
      const record = readIn(await store.copy(copy))
      if (record?.origin.tenant !== tenant) return NOTHING
      return take(record, line, signal)
    },
  }
}
export type Early = ReturnType<typeof createEarly>
