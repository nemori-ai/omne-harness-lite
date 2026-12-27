import {
  actingIn,
  askToUndo,
  decide,
  endUndoing,
  standingOf,
  type FilesNamed,
  type InstanceId,
  type LandingId,
  type LandingStop,
  type LineOfWork,
  type OperationId,
  type Sorting,
  type WordTaken,
} from '@omne-harness/workspace-contract'
import type {
  LandingRecord,
  OwedTelling,
  SourceStanding,
  Tangle,
  UndoAsk,
  WorkInHand,
} from '../copy-txn.ts'
import type { WorkspaceTxn } from '../txn.ts'
import { putStandingOf, standingAt } from './landing-standing.ts'

export type AskToUndoCommand = Readonly<{
  operation: OperationId
  /** The name of what is about to be done. */
  landing: LandingId
  /** The landing that is taken out, or in again. */
  root: LandingId
  toward: 'out' | 'in'
  tenant: string
  by: LineOfWork | null
  keepMs: number
  awayMs: number
  atMs: number
}>
export type AskToUndoResult = Readonly<{
  kind:
    | 'accepted'
    | 'no-change'
    | 'going'
    | 'entangled'
    | 'kept-no-more'
    | 'not-permitted'
    | 'conflict'
}>

const said = (kind: AskToUndoResult['kind']): AskToUndoResult => ({ kind })
const digestOf = ({ root, toward }: Pick<AskToUndoCommand, 'root' | 'toward'>) =>
  `${toward} ${root}`

/** One that is entangled is an agent's to take out by hand. Tried again it is only where nobody is at it, and nothing of it is out. */
const isClosed = ({ sorting, moved }: Tangle): boolean =>
  sorting.kind === 'asked' || sorting.kind === 'sorted' || moved.count > 0

export function askForUndoing(txn: WorkspaceTxn, command: AskToUndoCommand): AskToUndoResult {
  const { tenant, operation, root, toward, atMs } = command
  const answered = txn.operation(tenant, operation)
  if (answered !== null)
    return said(answered.digest === digestOf(command) ? 'accepted' : 'conflict')
  const landed = txn.landing(root)
  const source = landed === null ? null : txn.instance(landed.source)
  if (landed === null || source === null || landed.undoes !== null) return said('not-permitted')
  const caller = standingOf(txn.relation(source.workspace, tenant))
  const isOwn = landed.tenant === tenant && caller !== 'none'
  if (!isOwn && decide(caller, 'dissociate') !== 'allow') return said('not-permitted')

  const standing = standingAt(txn, landed.source)
  const asked = standing.undoings.find(ask => ask.root === root)
  if (asked !== undefined) return said(asked.operation === operation ? 'accepted' : 'going')
  if (landed.tangle !== null && isClosed(landed.tangle)) return said('entangled')
  if ((toward === 'out') === (landed.now?.isOut === true)) return said('no-change')
  const latest = txn.landing(landed.now?.by ?? root)
  if (latest === null || latest.isLetGo === true || latest.keptUntilMs <= atMs)
    return said('kept-no-more')
  const { by, keepMs, awayMs, landing } = command
  const ask: UndoAsk = {
    operation,
    landing,
    root,
    of: latest.landing,
    toward,
    tenant,
    by,
    keepMs,
    awayMs,
    askedAtMs: atMs,
  }
  putStandingOf(txn, {
    ...standing,
    queue: askToUndo(standing.queue, operation),
    undoings: [...standing.undoings, ask],
  })
  txn.insertOperation({ tenant, operation, kind: 'undo', digest: digestOf(command), value: null })
  return said('accepted')
}

export type UndoingEnd =
  | Readonly<{ kind: 'moved' }>
  | (Readonly<{ kind: 'entangled' }> & Pick<Tangle, 'with' | 'places' | 'seen'>)
  | Readonly<{ kind: 'stopped'; stop: LandingStop }>
export type EndUndoingCommand = Readonly<{
  source: InstanceId
  landing: LandingId
  end: UndoingEnd
  files: FilesNamed
  atMs: number
}>
export type EndUndoingResult = Readonly<{ kind: 'ended' | 'not-in-place' }>

function undoingInPlace(
  txn: WorkspaceTxn,
  source: InstanceId,
  landing: LandingId,
): Readonly<{ standing: SourceStanding; ask: UndoAsk }> | null {
  const standing = standingAt(txn, source)
  const acting = actingIn(standing.queue)
  if (acting?.kind !== 'undoing') return null
  const ask = standing.undoings.find(({ operation }) => operation === acting.operation)
  return ask?.landing === landing ? { standing, ask } : null
}

export const isUndoingInPlace = (
  txn: WorkspaceTxn,
  source: InstanceId,
  landing: LandingId,
): boolean => undoingInPlace(txn, source, landing) !== null

function recordOf(
  txn: WorkspaceTxn,
  ask: UndoAsk,
  root: LandingRecord,
  work: WorkInHand | null,
  { isPartly, files, atMs }: Readonly<{ isPartly: boolean; files: FilesNamed; atMs: number }>,
): LandingRecord {
  const { workspace, source, line, name, branch } = root
  return {
    landing: ask.landing,
    workspace,
    source,
    position: txn.latestLanding(source) + 1,
    tenant: ask.tenant,
    copy: null,
    line,
    name,
    branch,
    about: '',
    undoes: ask.of,
    root: root.landing,
    now: null,
    tangle: null,
    couldNot: null,
    isPartly,
    checked: { kind: 'no-check' },
    rounds: work?.rounds ?? [],
    files,
    putAside: work?.aside.map(({ path, kept }) => ({ path, kept })) ?? [],
    settled: [],
    commits: 0,
    timesSentBack: 0,
    askedAtMs: ask.askedAtMs,
    recordedAtMs: work?.recordedAtMs ?? atMs,
    endedAtMs: atMs,
    keptUntilMs: atMs + ask.keepMs,
  }
}

const WHAT = { out: 'undone', in: 'redone' } as const

/** Whoever is to hear of it is on record in the same commit. Another tenant's session is not woken by it: that one hears of the files with its next round. */
export function endOfUndoing(
  txn: WorkspaceTxn,
  { source, landing, end, files, atMs }: EndUndoingCommand,
): EndUndoingResult {
  const found = undoingInPlace(txn, source, landing)
  if (found === null) return { kind: 'not-in-place' }
  const { standing, ask } = found
  const work = txn.workInHand(source)
  const isMoved = end.kind === 'moved'
  const root = txn.landing(ask.root)
  const { toward } = ask
  if (root !== null) {
    const isPartly = !isMoved && files.count > 0
    const kept = recordOf(txn, ask, root, work, { isPartly, files, atMs })
    if (isMoved || isPartly) txn.insertLanding(kept)
    const isTangled = end.kind === 'entangled' || isPartly
    const tangle: Tangle | null = isTangled
      ? {
          toward,
          atMs,
          by: isPartly ? kept.landing : null,
          with: end.kind === 'entangled' ? end.with : [],
          places: end.kind === 'entangled' ? end.places : [],
          why: end.kind === 'stopped' ? end.stop : null,
          moved: kept.files,
          seen: end.kind === 'entangled' ? end.seen : (work?.into ?? null),
          sorting: { kind: 'nobody' },
        }
      : null
    const { keptUntilMs } = kept
    txn.updateLanding({
      ...root,
      now: isMoved ? { by: kept.landing, isOut: toward === 'out', atMs, keptUntilMs } : root.now,
      tangle: isMoved || isTangled ? tangle : root.tangle,
      couldNot: end.kind === 'stopped' && !isTangled ? { toward, atMs, why: end.stop } : null,
    })
    const isOfAnother = root.tenant !== ask.tenant
    if ((isMoved || isTangled) && root.line !== null && !isOfAnother) {
      const telling: OwedTelling = {
        telling: `${ask.landing}:${isMoved ? WHAT[toward] : 'entangled'}`,
        source,
        landing: root.landing,
        tenant: root.tenant,
        line: root.line,
        askedBy: ask.by,
        to: null,
        what: isMoved ? WHAT[toward] : 'entangled',
        sinceMs: atMs,
      }
      txn.insertTelling(telling)
    }
  }
  txn.endWork(source)
  putStandingOf(txn, {
    ...standing,
    queue: endUndoing(standing.queue, ask.operation),
    undoings: standing.undoings.filter(each => each !== ask),
    over: [...standing.over, { landing, workspace: root?.workspace ?? '' }].filter(
      ({ workspace }) => workspace !== '',
    ),
  })
  return { kind: 'ended' }
}

export type SortingCommand = Readonly<{ landing: LandingId; sorting: Tangle['sorting'] }>

/** Who takes out by hand what could not be taken out, and what came of it. */
export function noteSorting(
  txn: WorkspaceTxn,
  { landing, sorting }: SortingCommand,
): Readonly<{ kind: 'noted' | 'not-entangled' }> {
  const record = txn.landing(landing)
  if (record === null || record.tangle === null) return { kind: 'not-entangled' }
  txn.updateLanding({ ...record, tangle: { ...record.tangle, sorting } })
  return { kind: 'noted' }
}

export type SortOutCommand = Readonly<{
  tenant: string
  operation: OperationId
  landing: LandingId
  line: LineOfWork
  atMs: number
}>
export type SortOutResult = Readonly<{
  kind: 'accepted' | 'no-change' | 'not-entangled' | 'conflict'
}>

/** A person hands it to a session of their choice, which is told as any other is. */
export function sortOut(
  txn: WorkspaceTxn,
  { tenant, operation, landing, line, atMs }: SortOutCommand,
): SortOutResult {
  const digest = `${landing} ${line}`
  const answered = txn.operation(tenant, operation)
  if (answered !== null) return { kind: answered.digest === digest ? 'accepted' : 'conflict' }
  const record = txn.landing(landing)
  const sorting = record?.tangle?.sorting
  if (record === null || sorting === undefined || sorting.kind === 'sorted')
    return { kind: 'not-entangled' }
  if (sorting.kind === 'asked' && sorting.line === line) return { kind: 'no-change' }
  noteSorting(txn, { landing, sorting: { kind: 'asked', line } })
  txn.insertTelling({
    telling: `${landing}:sort-out:${operation}`,
    source: record.source,
    landing,
    tenant,
    line,
    askedBy: null,
    to: line,
    what: 'entangled',
    sinceMs: atMs,
  })
  txn.insertOperation({ tenant, operation, kind: 'sort-out', digest, value: null })
  return { kind: 'accepted' }
}

export type WordTakenCommand = Readonly<{ telling: string; taken: WordTaken }>

/** Settled once. Whoever was told of what hangs together with later changes is at it from then on. */
export function wordTaken(
  txn: WorkspaceTxn,
  { telling, taken }: WordTakenCommand,
): Readonly<{ kind: 'acted' }> {
  const owed = txn.telling(telling)
  if (owed === null) return { kind: 'acted' }
  txn.endTelling(telling)
  if (owed.what === 'entangled') {
    const sorting: Sorting =
      taken.kind === 'told' ? { kind: 'asked', line: taken.line } : { kind: 'nobody' }
    noteSorting(txn, { landing: owed.landing, sorting })
  }
  return { kind: 'acted' }
}
