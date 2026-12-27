import {
  actingIn,
  askToUndo,
  decide,
  endUndoing,
  mayMoveAgain,
  onHanding,
  standingOf,
  type FilesNamed,
  type Handing,
  type HandingAct,
  type InstanceId,
  type LandingId,
  type LandingStop,
  type LineOfWork,
  type OperationId,
  type WordTaken,
} from '@omne-harness/workspace-contract'
import type { LandingRecord, SourceStanding, Tangle, UndoAsk, WorkInHand } from '../copy-txn.ts'
import type { WorkspaceTxn } from '../txn.ts'
import { putStandingOf, standingAt } from './landing-standing.ts'

export type AskToUndoCommand = Readonly<{
  operation: OperationId
  landing: LandingId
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
  const { tangle } = landed
  if (tangle !== null && !mayMoveAgain(tangle.sorting, tangle.moved.count > 0))
    return said('entangled')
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
  | Readonly<{ kind: 'moved'; notThere?: FilesNamed }>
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
  const telling = `${ask.landing}:${isMoved ? WHAT[toward] : 'entangled'}`
  if (root !== null) {
    const isPartly = !isMoved && files.count > 0
    const kept = recordOf(txn, ask, root, work, { isPartly, files, atMs })
    if (isMoved || isPartly) txn.insertLanding(kept)
    const isTangled = end.kind === 'entangled' || isPartly
    const isHeard = root.line !== null && root.tenant === ask.tenant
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
          ...(work?.isUnseen === true && { isUnseen: true as const }),
          sorting: { kind: 'nobody' },
          word: isHeard ? { id: telling, isGoing: false } : null,
        }
      : null
    const { keptUntilMs } = kept
    const { notThere } = end.kind === 'moved' ? end : {}
    const now = {
      by: kept.landing,
      isOut: toward === 'out',
      atMs,
      keptUntilMs,
      ...(notThere !== undefined && { notThere }),
    }
    txn.updateLanding({
      ...root,
      now: isMoved ? now : root.now,
      tangle: isMoved || isTangled ? tangle : root.tangle,
      couldNot: end.kind === 'stopped' && !isTangled ? { toward, atMs, why: end.stop } : null,
    })
    const isOver = isMoved || isTangled
    // The word of a try before this one is of what is no more.
    if (isOver && root.tangle?.word != null) txn.endTelling(root.tangle.word.id)
    if (isOver && isHeard) {
      txn.insertTelling({
        telling,
        source,
        landing: root.landing,
        tenant: root.tenant,
        line: root.line!,
        askedBy: ask.by,
        to: null,
        what: isMoved ? WHAT[toward] : 'entangled',
        sinceMs: atMs,
      })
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

function handed(txn: WorkspaceTxn, record: LandingRecord | null, by: HandingAct): Handing | null {
  if (record === null || record.tangle === null) return null
  const { sorting, word = null } = record.tangle
  const next = onHanding({ sorting, word }, by)
  if (next !== null) txn.updateLanding({ ...record, tangle: { ...record.tangle, ...next } })
  return next
}

export type SortedOutCommand = Readonly<{ landing: LandingId }> &
  Omit<Extract<HandingAct, { act: 'round-ended' }>, 'act'>

/** Of whoever is at it a round ended: what is in the source still is for whoever asks this to say. */
export function noteSortedOut(
  txn: WorkspaceTxn,
  { landing, ...ended }: SortedOutCommand,
): Readonly<{ kind: 'noted' | 'not-theirs' }> {
  const next = handed(txn, txn.landing(landing), { act: 'round-ended', ...ended })
  return { kind: next === null ? 'not-theirs' : 'noted' }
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

export function sortOut(
  txn: WorkspaceTxn,
  { tenant, operation, landing, line, atMs }: SortOutCommand,
): SortOutResult {
  const digest = `${landing} ${line}`
  const answered = txn.operation(tenant, operation)
  if (answered !== null) return { kind: answered.digest === digest ? 'accepted' : 'conflict' }
  const record = txn.landing(landing)
  const tangle = record?.tangle ?? null
  if (record === null || tangle === null || tangle.sorting.kind === 'sorted')
    return { kind: 'not-entangled' }
  const telling = `${landing}:sort-out:${operation}`
  if (handed(txn, record, { act: 'given', line, word: telling }) === null)
    return { kind: 'no-change' }
  if (tangle.word != null) txn.endTelling(tangle.word.id)
  txn.insertTelling({
    telling,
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

export type WordGoingCommand = Readonly<{ telling: string; line: LineOfWork }>

/** On record before the line hears it, so that whoever names another afterwards knows of this one. */
export function wordGoing(
  txn: WorkspaceTxn,
  { telling, line }: WordGoingCommand,
): Readonly<{ kind: 'going' | 'superseded' }> {
  const owed = txn.telling(telling)
  if (owed === null) return { kind: 'superseded' }
  if (owed.what !== 'entangled') return { kind: 'going' }
  const next = handed(txn, txn.landing(owed.landing), { act: 'going', line, word: telling })
  return { kind: next === null ? 'superseded' : 'going' }
}

export type WordTakenCommand = Readonly<{ telling: string; taken: WordTaken }>

/** Settled once. */
export function wordTaken(
  txn: WorkspaceTxn,
  { telling, taken }: WordTakenCommand,
): Readonly<{ kind: 'acted' }> {
  const owed = txn.telling(telling)
  if (owed === null) return { kind: 'acted' }
  txn.endTelling(telling)
  if (owed.what === 'entangled')
    handed(txn, txn.landing(owed.landing), { act: 'settled', taken, word: telling })
  return { kind: 'acted' }
}
