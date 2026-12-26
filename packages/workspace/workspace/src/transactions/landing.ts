import {
  actingIn,
  aheadOf,
  askToLand,
  askToUndo,
  copyAfterLanding,
  decide,
  endUndoing,
  expirePlace,
  giveTurn,
  leaveQueue,
  onCopy,
  recordInPlace,
  sendBack,
  standingOf,
  stepAway,
  waitInPlace,
  type CheckpointId,
  type CopyRefusal,
  type InstanceId,
  type LandingExit,
  type LandingId,
  type OperationId,
} from '@omne-harness/workspace-contract'
import type {
  CopyRecord,
  LandingAsk,
  LandingTerms,
  OwedTelling,
  SourceStanding,
  UndoAsk,
  WorkInHand,
} from '../copy-txn.ts'
import type { WorkspaceTxn } from '../txn.ts'
import { putStandingOf, standingAt } from './landing-standing.ts'

/** What one attempt of a run to come to its end was answered: the same attempt is answered the same again. */
export type PassEnd =
  | Readonly<{ kind: 'landed'; landing: LandingId }>
  | Readonly<{ kind: 'sent-back'; cause: string; isInPlace: boolean; timesSentBack: number }>
  | Readonly<{ kind: 'stopped'; reason: string; landing: LandingId | null }>
  | Readonly<{ kind: 'called-away' }>

export type AskToLandCommand = Readonly<{
  tenant: string
  copy: InstanceId
  pass: OperationId
  /** The identity its landing gets when it has none yet. */
  landing: LandingId
  terms: LandingTerms
  about: string
  uncheckedFor: string | null
  hasChanges: boolean
  hasMarkers: boolean
  atMs: number
}>
export type AskToLandResult =
  | Readonly<{ kind: 'waiting'; landing: LandingId; ahead: number }>
  | Readonly<{ kind: 'ended'; end: PassEnd }>
  | Readonly<{ kind: 'nothing-to-land' }>
  | Readonly<{ kind: 'refused'; reason: CopyRefusal }>
  | Readonly<{ kind: 'not-permitted' | 'conflict' }>

const setCopy = (txn: WorkspaceTxn, record: CopyRecord, change: Partial<CopyRecord>): void =>
  txn.updateCopy({ ...record, ...change })

function concludePass(
  txn: WorkspaceTxn,
  tenant: string,
  { pass, copy }: LandingAsk,
  end: PassEnd,
): void {
  if (pass === null) return
  txn.insertOperation({ tenant, operation: pass, kind: 'land', digest: copy, value: end })
}

export function askForLanding(txn: WorkspaceTxn, command: AskToLandCommand): AskToLandResult {
  const { tenant, copy, pass, atMs } = command
  const answered = txn.operation(tenant, pass)
  if (answered !== null)
    return answered.kind === 'land' && answered.digest === copy
      ? { kind: 'ended', end: answered.value as PassEnd }
      : { kind: 'conflict' }
  const record = txn.copy(copy)
  if (record === null || record.origin.tenant !== tenant) return { kind: 'not-permitted' }
  if (txn.relation(record.workspace, tenant) === null) return { kind: 'not-permitted' }
  const standing = standingAt(txn, record.origin.source)
  const known = standing.asks.find(ask => ask.copy === copy)
  const waiting = (queue = standing.queue, landing = known?.landing ?? command.landing) =>
    ({ kind: 'waiting', landing, ahead: aheadOf(queue, copy) }) as const
  if (known?.pass === pass) return waiting()

  const decision = onCopy(record.state, 'finish', { ...command, nowMs: atMs, keepMs: 0 })
  if (decision.kind === 'refused') return decision
  if (decision.kind === 'unchanged' && record.state.kind !== 'landing') {
    if (known !== undefined) putStandingOf(txn, withoutCopy(standing, copy))
    return { kind: 'nothing-to-land' }
  }
  const { landing = command.landing } = known ?? {}
  const { terms, about, uncheckedFor } = command
  const ask: LandingAsk = {
    copy,
    landing,
    pass,
    terms: known?.terms ?? terms,
    about,
    uncheckedFor,
    askedAtMs: known?.askedAtMs ?? atMs,
  }
  const queue = askToLand(standing.queue, copy)
  const asks = [...standing.asks.filter(each => each.copy !== copy), ask]
  putStandingOf(txn, { ...standing, queue, asks })
  if (decision.kind === 'do')
    setCopy(txn, record, { state: decision.next, reason: null, changedAtMs: atMs })
  return waiting(queue, landing)
}

const withoutCopy = (standing: SourceStanding, copy: InstanceId): SourceStanding => ({
  ...standing,
  queue: leaveQueue(standing.queue, copy),
  asks: standing.asks.filter(ask => ask.copy !== copy),
})

type Closing = Readonly<{
  tenant: string
  landing: LandingId
  copy: CopyRecord | null
  undoes: LandingId | null
  about: string
  timesSentBack: number
  askedAtMs: number
  keepMs: number
}>

/** Null when nothing came to the source: then there is nothing to keep word of. */
function insertRecord(
  txn: WorkspaceTxn,
  work: WorkInHand | null,
  closing: Closing,
  isPartly: boolean,
  atMs: number,
): LandingId | null {
  if (work?.hasWritten !== true) return null
  const { copy, tenant, landing, keepMs, ...said } = closing
  const position = txn.latestLanding(work.source) + 1
  // A landing that was written on after it had stopped has a record for each time.
  const name = txn.landing(landing) === null ? landing : (`${landing}~${position}` as LandingId)
  txn.insertLanding({
    ...said,
    landing: name,
    source: work.source,
    position,
    tenant,
    line: copy?.origin.line ?? null,
    name: copy?.origin.name ?? '',
    isPartly,
    checked: work.checked,
    rounds: work.rounds,
    files: work.files,
    recordedAtMs: work.recordedAtMs,
    endedAtMs: atMs,
    keptUntilMs: atMs + keepMs,
  })
  return name
}

type Landing = Readonly<{ standing: SourceStanding; ask: LandingAsk; copy: CopyRecord }>

/** Only the one that has the place is written for: whoever worked for an earlier one is told that it is over. */
function landingInPlace(txn: WorkspaceTxn, source: InstanceId, landing: LandingId): Landing | null {
  const standing = standingAt(txn, source)
  const acting = actingIn(standing.queue)
  if (acting?.kind !== 'landing') return null
  const ask = standing.asks.find(each => each.copy === acting.copy)
  const copy = txn.copy(acting.copy)
  return ask?.landing !== landing || copy === null ? null : { standing, ask, copy }
}

function endLanding(
  txn: WorkspaceTxn,
  { standing, ask, copy }: Landing,
  exit: Exclude<LandingExit, 'sent-back'>,
  reason: string | null,
  atMs: number,
): LandingId | null {
  const { source } = standing
  const work = txn.workInHand(source)
  const isPartly = exit !== 'landed' && work?.hasWritten === true
  const turn = standing.queue.turns.find(each => each.copy === copy.copy)
  const landed = insertRecord(
    txn,
    work,
    {
      tenant: copy.origin.tenant,
      landing: ask.landing,
      copy,
      undoes: null,
      about: ask.about,
      timesSentBack: turn?.timesSentBack ?? 0,
      askedAtMs: ask.askedAtMs,
      keepMs: ask.terms.keepMs,
    },
    isPartly,
    atMs,
  )
  txn.endWork(source)
  putStandingOf(txn, withoutCopy(standing, copy.copy))
  const wasPartly = copy.state.kind === 'landing' && copy.state.isRecorded && work === null
  setCopy(txn, copy, {
    state: copyAfterLanding(exit, isPartly || wasPartly),
    reason,
    changedAtMs: atMs,
    ...(exit === 'landed' && work !== null && { origin: { ...copy.origin, base: work.into } }),
  })
  return landed
}

export type OfLanding = Readonly<{ source: InstanceId; landing: LandingId; atMs: number }>
export type Acted = Readonly<{ kind: 'acted' }>
/** Somebody else has the place now, or nobody. */
export type NotInPlace = Readonly<{ kind: 'not-in-place' }>
const ACTED: Acted = { kind: 'acted' }
const NOT_IN_PLACE: NotInPlace = { kind: 'not-in-place' }

export type NextTurnCommand = Readonly<{ source: InstanceId; atMs: number }>
export type NextTurnResult = Readonly<{
  acting:
    | Readonly<{ kind: 'landing'; ask: LandingAsk; copy: CopyRecord }>
    | Readonly<{ kind: 'undoing'; ask: UndoAsk }>
    | null
  /** What is on record goes on where it was, whoever began it. */
  work: WorkInHand | null
}>

/** Takes the place back when its time is up, and hands it to the next. Asked again it answers the same. */
export function nextTurn(txn: WorkspaceTxn, { source, atMs }: NextTurnCommand): NextTurnResult {
  expireAt(txn, source, atMs)
  const standing = standingAt(txn, source)
  const queue = giveTurn(standing.queue)
  if (queue !== standing.queue) putStandingOf(txn, { ...standing, queue })
  const acting = actingIn(queue)
  const work = txn.workInHand(source)
  if (acting === null) return { acting: null, work: null }
  if (acting.kind === 'undoing') {
    const ask = standing.undoings.find(({ operation }) => operation === acting.operation)
    return { acting: ask === undefined ? null : { kind: 'undoing', ask }, work }
  }
  const ask = standing.asks.find(each => each.copy === acting.copy)
  const copy = txn.copy(acting.copy)
  return {
    acting: ask === undefined || copy === null ? null : { kind: 'landing', ask, copy },
    work,
  }
}

function expireAt(txn: WorkspaceTxn, source: InstanceId, atMs: number): void {
  const standing = standingAt(txn, source)
  const { queue, expired } = expirePlace(standing.queue, atMs)
  if (expired === null) return
  const ask = standing.asks.find(each => each.copy === expired.copy)
  const copy = txn.copy(expired.copy)
  if (ask === undefined || copy === null) return putStandingOf(txn, { ...standing, queue })
  if (copy.state.kind === 'landing')
    concludePass(txn, copy.origin.tenant, ask, { kind: 'called-away' })
  if (expired.isPartly) {
    endLanding(txn, { standing, ask, copy }, 'stopped', 'out-of-time', atMs)
    return
  }
  const asks = standing.asks.map(each => (each === ask ? { ...ask, pass: null } : each))
  putStandingOf(txn, { ...standing, queue, asks })
  if (copy.state.kind === 'landing')
    setCopy(txn, copy, {
      state: copyAfterLanding('stopped', copy.state.isRecorded),
      reason: 'out-of-time',
      changedAtMs: atMs,
    })
}

export type WaitForSessionCommand = OfLanding & Readonly<{ untilMs: number | null }>

export function waitForSession(
  txn: WorkspaceTxn,
  { source, landing, untilMs }: WaitForSessionCommand,
): Acted | NotInPlace {
  const found = landingInPlace(txn, source, landing)
  if (found === null) return NOT_IN_PLACE
  const { standing, copy } = found
  putStandingOf(txn, { ...standing, queue: waitInPlace(standing.queue, copy.copy, untilMs) })
  return ACTED
}

export type RecordWorkCommand = Readonly<{
  work: WorkInHand
  /** The source as it was taken in; null while undoing. */
  base: CheckpointId | null
  atMs: number
}>

/** From this commit on it will be written: whoever takes over goes on with it. */
export function recordWork(
  txn: WorkspaceTxn,
  { work, base, atMs }: RecordWorkCommand,
): Acted | NotInPlace {
  const { source, landing } = work
  const found = landingInPlace(txn, source, landing)
  if (found === null) {
    if (undoingInPlace(txn, source, landing) === null) return NOT_IN_PLACE
    txn.putWork(work)
    return ACTED
  }
  const { standing, copy } = found
  txn.putWork(work)
  putStandingOf(txn, { ...standing, queue: recordInPlace(standing.queue, copy.copy) })
  setCopy(txn, copy, {
    state: { kind: 'landing', isRecorded: true },
    changedAtMs: atMs,
    ...(base !== null && { origin: { ...copy.origin, base } }),
  })
  return ACTED
}

export type NoteWorkCommand = Readonly<{ source: InstanceId; landing: LandingId }> &
  Pick<WorkInHand, 'aside' | 'rounds' | 'hasWritten' | 'files'>

export function noteWork(
  txn: WorkspaceTxn,
  { source, landing, ...came }: NoteWorkCommand,
): Acted | NotInPlace {
  const known = txn.workInHand(source)
  if (known?.landing !== landing) return NOT_IN_PLACE
  txn.putWork({ ...known, ...came })
  return ACTED
}

export type SendBackCommand = OfLanding & Readonly<{ cause: string; base: CheckpointId | null }>
export type SendBackResult = Readonly<{ kind: 'sent-back'; end: PassEnd }> | NotInPlace

export function sendBackToAgent(txn: WorkspaceTxn, command: SendBackCommand): SendBackResult {
  const { source, landing, cause, base, atMs } = command
  const found = landingInPlace(txn, source, landing)
  if (found === null) return NOT_IN_PLACE
  const { standing, ask } = found
  const { tenant } = found.copy.origin
  const copy: CopyRecord =
    base === null ? found.copy : { ...found.copy, origin: { ...found.copy.origin, base } }
  const work = txn.workInHand(source)
  const isPartly = work?.hasWritten === true
  const { queue, outcome } = sendBack(
    standing.queue,
    copy.copy,
    { cause, isPartly },
    atMs,
    ask.terms,
  )
  if (outcome === 'given-up') {
    const half = endLanding(txn, { ...found, copy }, 'stopped', cause, atMs)
    const end: PassEnd = { kind: 'stopped', reason: cause, landing: half }
    concludePass(txn, tenant, ask, end)
    return { kind: 'sent-back', end }
  }
  if (work !== null && !isPartly) txn.endWork(source)
  const asks = standing.asks.map(each => (each === ask ? { ...ask, pass: null } : each))
  putStandingOf(txn, { ...standing, queue, asks })
  setCopy(txn, copy, {
    state: copyAfterLanding('sent-back', isPartly),
    reason: cause,
    changedAtMs: atMs,
  })
  const turn = queue.turns.find(each => each.copy === copy.copy)
  const end: PassEnd = {
    kind: 'sent-back',
    cause,
    isInPlace: outcome === 'rework-in-place',
    timesSentBack: turn?.timesSentBack ?? 0,
  }
  concludePass(txn, tenant, ask, end)
  return { kind: 'sent-back', end }
}

export type CallAwayCommand = Readonly<{
  tenant: string
  copy: InstanceId
  pass: OperationId
  atMs: number
}>

/** `goes-on`: it is on record, so it is written all the same. */
export function callAway(
  txn: WorkspaceTxn,
  { tenant, copy, pass, atMs }: CallAwayCommand,
): Readonly<{ kind: 'called-away' | 'goes-on' }> {
  const record = txn.copy(copy)
  if (record === null || record.origin.tenant !== tenant) return { kind: 'called-away' }
  const standing = standingAt(txn, record.origin.source)
  const ask = standing.asks.find(each => each.copy === copy)
  if (ask?.pass !== pass) return { kind: 'called-away' }
  const queue = stepAway(standing.queue, copy)
  if (queue === standing.queue) return { kind: 'goes-on' }
  const asks = standing.asks.map(each => (each === ask ? { ...ask, pass: null } : each))
  putStandingOf(txn, { ...standing, queue, asks })
  concludePass(txn, tenant, ask, { kind: 'called-away' })
  const wasPartly = record.state.kind === 'landing' && record.state.isRecorded
  setCopy(txn, record, { state: copyAfterLanding('stopped', wasPartly), changedAtMs: atMs })
  return { kind: 'called-away' }
}

export type EndLandingCommand = OfLanding &
  Readonly<{
    /** Null: all of it is in the source. */
    reason: string | null
    tell: readonly OwedTelling[]
  }>
export type EndLandingResult = Readonly<{ kind: 'ended'; landing: LandingId | null }> | NotInPlace

export function endOfLanding(txn: WorkspaceTxn, command: EndLandingCommand): EndLandingResult {
  const { source, landing, reason, atMs } = command
  const found = landingInPlace(txn, source, landing)
  if (found === null) return NOT_IN_PLACE
  const landed = endLanding(txn, found, reason === null ? 'landed' : 'stopped', reason, atMs)
  command.tell.forEach(txn.insertTelling)
  const end: PassEnd =
    reason === null
      ? { kind: 'landed', landing: landed ?? landing }
      : { kind: 'stopped', reason, landing: landed }
  concludePass(txn, found.copy.origin.tenant, found.ask, end)
  return { kind: 'ended', landing: landed }
}

export type AskToUndoCommand = Omit<UndoAsk, 'askedAtMs'> & Readonly<{ atMs: number }>
export type AskToUndoResult = Readonly<{
  kind: 'waiting' | 'undone-already' | 'kept-no-more' | 'not-permitted' | 'conflict'
}>

/** Its own tenant may undo a landing, and whoever governs the workspace. */
export function askForUndoing(txn: WorkspaceTxn, command: AskToUndoCommand): AskToUndoResult {
  const { tenant, operation, of, atMs, ...rest } = command
  const answered = txn.operation(tenant, operation)
  if (answered !== null) return { kind: answered.digest === of ? 'undone-already' : 'conflict' }
  const landed = txn.landing(of)
  const source = landed === null ? null : txn.instance(landed.source)
  if (landed === null || source === null) return { kind: 'not-permitted' }
  const caller = standingOf(txn.relation(source.workspace, tenant))
  const isOwn = landed.tenant === tenant && caller !== 'none'
  if (!isOwn && decide(caller, 'dissociate') !== 'allow') return { kind: 'not-permitted' }
  const standing = standingAt(txn, landed.source)
  const asked = standing.undoings.find(ask => ask.of === of)
  if (asked !== undefined)
    return { kind: asked.operation === operation ? 'waiting' : 'undone-already' }
  if (txn.undoingOf(of) !== null) return { kind: 'undone-already' }
  if (landed.keptUntilMs <= atMs) return { kind: 'kept-no-more' }
  putStandingOf(txn, {
    ...standing,
    queue: askToUndo(standing.queue, operation),
    undoings: [...standing.undoings, { ...rest, tenant, operation, of, askedAtMs: atMs }],
  })
  return { kind: 'waiting' }
}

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

export type EndUndoingCommand = OfLanding &
  Readonly<{ isEntangled: boolean; tell: readonly OwedTelling[] }>

/** `isEntangled`: it could not be taken out from under what came later. What was taken out before that is kept as a record. */
export function endOfUndoing(txn: WorkspaceTxn, command: EndUndoingCommand): EndLandingResult {
  const { source, landing, isEntangled, tell, atMs } = command
  const found = undoingInPlace(txn, source, landing)
  if (found === null) return NOT_IN_PLACE
  const { standing, ask } = found
  const undone = insertRecord(
    txn,
    txn.workInHand(source),
    {
      tenant: ask.tenant,
      landing,
      copy: null,
      undoes: ask.of,
      about: '',
      timesSentBack: 0,
      askedAtMs: ask.askedAtMs,
      keepMs: ask.keepMs,
    },
    isEntangled,
    atMs,
  )
  txn.endWork(source)
  putStandingOf(txn, {
    ...standing,
    queue: endUndoing(standing.queue, ask.operation),
    undoings: standing.undoings.filter(each => each !== ask),
  })
  txn.insertOperation({
    tenant: ask.tenant,
    operation: ask.operation,
    kind: 'undo',
    digest: ask.of,
    value: { landing: undone, isEntangled },
  })
  tell.forEach(txn.insertTelling)
  return { kind: 'ended', landing: undone }
}

export function tellingTaken(txn: WorkspaceTxn, { telling }: Readonly<{ telling: string }>): Acted {
  txn.endTelling(telling)
  return ACTED
}
