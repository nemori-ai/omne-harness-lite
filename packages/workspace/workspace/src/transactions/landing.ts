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
  onCopy,
  recordInPlace,
  sendBack,
  standingOf,
  stepAway,
  turnAway,
  waitInPlace,
  type CheckEnd,
  type CheckpointId,
  type ClashMet,
  type CopyRefusal,
  type FilesNamed,
  type InstanceId,
  type LandingEnd,
  type LandingExit,
  type LandingId,
  type LandingStop,
  type OperationId,
  type Rework,
} from '@omne-harness/workspace-contract'
import {
  withMark,
  type Brought,
  type CheckAsked,
  type ClashHeld,
  type CopyMore,
  type CopyRecord,
  type LandingAsk,
  type LandingTerms,
  type OwedTelling,
  type SourceStanding,
  type Taking,
  type UndoAsk,
  type WorkInHand,
} from '../copy-txn.ts'
import type { WorkspaceTxn } from '../txn.ts'
import { putStandingOf, standingAt, withoutCopy } from './landing-standing.ts'

export type AskToLandCommand = Readonly<{
  tenant: string
  copy: InstanceId
  pass: OperationId
  landing: LandingId
  terms: LandingTerms
  about: string
  uncheckedFor: string | null
  hasChanges: boolean
  marked: FilesNamed
  /** How the copy is now; null where it could not be read. */
  at: CheckpointId | null
  atMs: number
}>
export type AskToLandResult =
  | Readonly<{ kind: 'waiting'; landing: LandingId; ahead: number }>
  | Readonly<{ kind: 'ended'; end: LandingEnd }>
  | Readonly<{ kind: 'nothing-to-land' }>
  | Readonly<{ kind: 'refused'; reason: CopyRefusal }>
  | Readonly<{ kind: 'not-permitted' | 'conflict' }>

const setCopy = (txn: WorkspaceTxn, record: CopyRecord, change: Partial<CopyRecord>): void =>
  txn.updateCopy({ ...record, ...change })

function concludePass(
  txn: WorkspaceTxn,
  tenant: string,
  { pass, copy }: LandingAsk,
  end: LandingEnd,
): void {
  if (pass === null) return
  txn.insertOperation({ tenant, operation: pass, kind: 'land', digest: copy, value: end })
}

const askedAgain = (check: CheckAsked, atMs: number): CheckAsked => ({
  ...check,
  askedAtMs: atMs,
  untilMs: atMs + (check.untilMs - check.askedAtMs),
})

export function askForLanding(txn: WorkspaceTxn, command: AskToLandCommand): AskToLandResult {
  const { tenant, copy, pass, atMs } = command
  const answered = txn.operation(tenant, pass)
  if (answered !== null)
    return answered.kind === 'land' && answered.digest === copy
      ? { kind: 'ended', end: answered.value as LandingEnd }
      : { kind: 'conflict' }
  const record = txn.copy(copy)
  if (record === null || record.origin.tenant !== tenant) return { kind: 'not-permitted' }
  if (txn.relation(record.workspace, tenant) === null) return { kind: 'not-permitted' }
  const standing = standingAt(txn, record.origin.source)
  const known = standing.asks.find(ask => ask.copy === copy)
  const waiting = (queue = standing.queue, landing = known?.landing ?? command.landing) =>
    ({ kind: 'waiting', landing, ahead: aheadOf(queue, copy) }) as const
  if (known?.pass === pass) return waiting()

  const { landing = command.landing } = known ?? {}
  const { terms, about, uncheckedFor, marked } = command
  const ask: LandingAsk = {
    copy,
    landing,
    pass,
    terms: known?.terms ?? terms,
    about,
    uncheckedFor,
    askedAtMs: known?.askedAtMs ?? atMs,
    taking: known?.taking ?? null,
    check: known?.check?.end === null ? askedAgain(known.check, atMs) : null,
  }
  const hasMarkers = marked.count > 0
  const facts = { hasChanges: command.hasChanges, hasMarkers, nowMs: atMs, keepMs: 0 }
  const decision = onCopy(record.state, 'finish', facts)
  if (decision.kind === 'refused')
    return decision.reason === 'markers-left'
      ? { kind: 'ended', end: turnedAway(txn, { standing, ask, copy: record }, command) }
      : decision
  if (decision.kind === 'unchanged' && record.state.kind !== 'landing') {
    if (known !== undefined) putStandingOf(txn, withoutCopy(standing, record))
    return { kind: 'nothing-to-land' }
  }
  const queue = askToLand(standing.queue, copy)
  const asks = [...standing.asks.filter(each => each.copy !== copy), ask]
  putStandingOf(txn, { ...standing, queue, asks })
  if (decision.kind === 'do')
    setCopy(txn, record, { state: decision.next, why: null, changedAtMs: atMs })
  return waiting(queue, landing)
}

/** Its marks are still there, so it does not even queue: told to the agent as often as anything else it is sent back for. */
function turnedAway(
  txn: WorkspaceTxn,
  { standing, ask, copy }: Landing,
  { marked, at, atMs, tenant }: AskToLandCommand,
): LandingEnd {
  const rework: Rework = { kind: 'markers-left', files: marked }
  const cause = `markers-left:${at ?? ask.pass}`
  const { queue, outcome } = turnAway(standing.queue, copy.copy, cause, ask.terms)
  const asks = [...standing.asks.filter(each => each.copy !== copy.copy), ask]
  const turned = { standing: { ...standing, asks }, ask, copy }
  if (outcome === 'given-up') {
    const { clash } = copy.more
    const stop: LandingStop = {
      kind: 'given-up',
      rework:
        clash === null
          ? rework
          : {
              kind: 'clashing',
              clashes: clash.clashes,
              count: clash.clashes.length,
              source: clash.source,
            },
    }
    const end: LandingEnd = { kind: 'stopped', stop, landing: endLanding(txn, turned, stop, atMs) }
    concludePass(txn, tenant, ask, end)
    return end
  }
  putStandingOf(txn, { ...withAsk(turned, { pass: null }), queue })
  setCopy(txn, copy, {
    state: copy.state.kind === 'open' ? copyAfterLanding('sent-back', false) : copy.state,
    why: rework,
    changedAtMs: atMs,
    more: withMark(copy.more, { kind: 'sent-back', atMs, why: rework.kind }),
  })
  const timesSentBack = queue.turns.find(each => each.copy === copy.copy)?.timesSentBack ?? 0
  const isInPlace = outcome === 'rework-in-place'
  const end: LandingEnd = { kind: 'sent-back', rework, isInPlace, timesSentBack }
  concludePass(txn, tenant, ask, end)
  return end
}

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
  const name = txn.landing(landing) === null ? landing : (`${landing}~${position}` as LandingId)
  txn.insertLanding({
    ...said,
    landing: name,
    workspace: txn.instance(work.source)?.workspace ?? copy?.workspace ?? '',
    source: work.source,
    position,
    tenant,
    copy: copy?.copy ?? null,
    line: copy?.origin.line ?? null,
    name: copy?.origin.name ?? '',
    isPartly,
    checked: work.checked,
    rounds: work.rounds,
    files: work.files,
    ...(work.isUnseen === true && { isUnseen: true as const }),
    putAside: work.aside.map(({ path, kept }) => ({ path, kept })),
    settled: copy?.more.settling ?? [],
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

/** Of a landing that ended half done: what is there now was on record then. */
const isPartlyThere = ({ state }: CopyRecord): boolean =>
  (state.kind === 'landing' && state.isRecorded) || (state.kind === 'rework' && state.isPartly)

const unfinished = (
  { origin: { source, tenant, line } }: CopyRecord,
  landing: LandingId,
  sinceMs: number,
): OwedTelling => ({
  telling: `${landing}:unfinished`,
  source,
  landing,
  tenant,
  line,
  what: 'unfinished',
  sinceMs,
})

function afterLanding(
  more: CopyMore,
  exit: LandingExit,
  landing: LandingId | null,
  atMs: number,
): CopyMore {
  const left = exit === 'landed' ? { ...more, clash: null, settling: [] } : more
  return landing === null ? left : withMark(left, { kind: 'landed', atMs, landing })
}

function endLanding(
  txn: WorkspaceTxn,
  { standing, ask, copy }: Landing,
  stop: LandingStop | null,
  atMs: number,
): LandingId | null {
  const exit: LandingExit = stop === null ? 'landed' : 'stopped'
  const { source } = standing
  const hand = txn.workInHand(source)
  const work = hand?.landing === ask.landing ? hand : null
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
  if (isPartly && landed !== null) txn.insertTelling(unfinished(copy, landed, atMs))
  if (work !== null) txn.endWork(source)
  putStandingOf(txn, withoutCopy(standing, copy))
  const wasPartly = work === null && isPartlyThere(copy)
  const base = exit === 'landed' ? (work?.into ?? null) : (work?.baseIfStopped ?? null)
  setCopy(txn, copy, {
    state: copyAfterLanding(exit, isPartly || wasPartly),
    why: stop,
    changedAtMs: atMs,
    ...(base !== null && { origin: { ...copy.origin, base } }),
    more: afterLanding(copy.more, exit, landed, atMs),
  })
  return landed
}

export type OfLanding = Readonly<{ source: InstanceId; landing: LandingId; atMs: number }>
export type Acted = Readonly<{ kind: 'acted' }>
export type NotInPlace = Readonly<{ kind: 'not-in-place' }>
const ACTED: Acted = { kind: 'acted' }
const NOT_IN_PLACE: NotInPlace = { kind: 'not-in-place' }

export type NextTurnCommand = Readonly<{ source: InstanceId; atMs: number }>
export type NextTurnResult = Readonly<{
  acting:
    | Readonly<{ kind: 'landing'; ask: LandingAsk; copy: CopyRecord }>
    | Readonly<{ kind: 'undoing'; ask: UndoAsk }>
    | null
  work: WorkInHand | null
  over: SourceStanding['over']
  isNew: boolean
}>

/** Takes the place back when its time is up, and hands it to the next. */
export function nextTurn(txn: WorkspaceTxn, { source, atMs }: NextTurnCommand): NextTurnResult {
  expireAt(txn, source, atMs)
  const standing = standingAt(txn, source)
  const queue = giveTurn(standing.queue)
  const { over } = standing
  if (queue !== standing.queue) putStandingOf(txn, { ...standing, queue })
  const acting = actingIn(queue)
  const work = txn.workInHand(source)
  const isNew = queue !== standing.queue
  if (acting === null) return { acting: null, work: null, over, isNew }
  if (acting.kind === 'undoing') {
    const ask = standing.undoings.find(({ operation }) => operation === acting.operation)
    return { acting: ask === undefined ? null : { kind: 'undoing', ask }, work, over, isNew }
  }
  const ask = standing.asks.find(each => each.copy === acting.copy)
  const copy = txn.copy(acting.copy)
  return {
    acting: ask === undefined || copy === null ? null : { kind: 'landing', ask, copy },
    work,
    over,
    isNew,
  }
}

const OUT_OF_TIME: LandingStop = { kind: 'out-of-time' }

function expireAt(txn: WorkspaceTxn, source: InstanceId, atMs: number): void {
  const standing = standingAt(txn, source)
  const { queue, expired } = expirePlace(standing.queue, atMs)
  if (expired === null) return
  const ask = standing.asks.find(each => each.copy === expired.copy)
  const copy = txn.copy(expired.copy)
  if (ask === undefined || copy === null) {
    putStandingOf(txn, { ...standing, queue })
    return
  }
  if (copy.state.kind === 'landing')
    concludePass(txn, copy.origin.tenant, ask, { kind: 'called-away' })
  if (expired.isPartly) {
    endLanding(txn, { standing, ask, copy }, OUT_OF_TIME, atMs)
    return
  }
  const asks = standing.asks.map(each => (each === ask ? { ...ask, pass: null } : each))
  putStandingOf(txn, { ...standing, queue, asks })
  if (copy.state.kind === 'landing')
    setCopy(txn, copy, {
      state: copyAfterLanding('stopped', copy.state.isRecorded),
      why: OUT_OF_TIME,
      changedAtMs: atMs,
    })
}

const withAsk = ({ standing, ask }: Landing, change: Partial<LandingAsk>): SourceStanding => ({
  ...standing,
  asks: standing.asks.map(each => (each === ask ? { ...ask, ...change } : each)),
})

export type WantCheckCommand = OfLanding & Readonly<{ check: Omit<CheckAsked, 'end'> | null }>

/** The session of the line hears of it the next time it asks how far the landing is, and has the place until then. */
export function wantCheck(
  txn: WorkspaceTxn,
  { source, landing, check }: WantCheckCommand,
): Acted | NotInPlace {
  const found = landingInPlace(txn, source, landing)
  if (found === null) return NOT_IN_PLACE
  const { queue } = found.standing
  putStandingOf(txn, {
    ...withAsk(found, { check: check === null ? null : { ...check, end: null } }),
    queue: waitInPlace(queue, found.copy.copy, check?.untilMs ?? null),
  })
  return ACTED
}

export type CheckEndedCommand = Readonly<{
  tenant: string
  copy: InstanceId
  id: string
  end: CheckEnd
  isPrepared: boolean
}>

export function checkEnded(
  txn: WorkspaceTxn,
  { tenant, copy, id, end, isPrepared }: CheckEndedCommand,
): Readonly<{ kind: 'taken' | 'not-wanted' }> {
  const record = txn.copy(copy)
  if (record === null || record.origin.tenant !== tenant) return { kind: 'not-wanted' }
  const standing = standingAt(txn, record.origin.source)
  const ask = standing.asks.find(each => each.copy === copy)
  const check = ask?.check
  if (ask === undefined || check?.id !== id || check.end !== null) return { kind: 'not-wanted' }
  const found = { standing, ask, copy: record }
  const queue = waitInPlace(standing.queue, copy, null)
  putStandingOf(txn, { ...withAsk(found, { check: { ...check, end } }), queue })
  if (isPrepared) setCopy(txn, record, { more: { ...record.more, prepared: check.checkpoint } })
  return { kind: 'taken' }
}

export type NoteTakingCommand = OfLanding & Readonly<{ taking: Taking }>

/** Before the first file of the copy is written: after a stop it is known how the copy was. */
export function noteTaking(
  txn: WorkspaceTxn,
  { source, landing, taking }: NoteTakingCommand,
): Acted | NotInPlace {
  const found = landingInPlace(txn, source, landing)
  if (found === null) return NOT_IN_PLACE
  putStandingOf(txn, withAsk(found, { taking }))
  return ACTED
}

const withBrought = (
  more: CopyMore,
  brought: Brought | null,
  notTaken: readonly ClashMet[],
  atMs: number,
): CopyMore =>
  brought === null && notTaken.length === 0
    ? more
    : withMark(more, {
        kind: 'took',
        atMs,
        ...(brought ?? { files: { count: 0, first: [] }, by: [] }),
        notTaken,
      })

export type TakenInCommand = OfLanding & Readonly<{ base: CheckpointId; brought: Brought | null }>

function countRounds(txn: WorkspaceTxn, source: InstanceId): void {
  const work = txn.workInHand(source)
  if (work === null) return
  const baseIfStopped = work.aside.length > 0 ? work.baseIfStopped : null
  txn.putWork({ ...work, baseIfStopped, roundsInBase: work.rounds.length })
}

export function takenIn(
  txn: WorkspaceTxn,
  { source, landing, base, brought, atMs }: TakenInCommand,
): Acted | NotInPlace {
  const found = landingInPlace(txn, source, landing)
  if (found === null) return NOT_IN_PLACE
  putStandingOf(txn, withAsk(found, { taking: null, check: null }))
  setCopy(txn, found.copy, {
    origin: { ...found.copy.origin, base },
    changedAtMs: atMs,
    more: withBrought(found.copy.more, brought, [], atMs),
  })
  countRounds(txn, source)
  return ACTED
}

export type RecordWorkCommand = Readonly<{
  work: WorkInHand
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
  Pick<
    WorkInHand,
    'at' | 'aside' | 'lookedAt' | 'rounds' | 'hasWritten' | 'isUnseen' | 'files' | 'baseIfStopped'
  >

export function noteWork(
  txn: WorkspaceTxn,
  { source, landing, ...came }: NoteWorkCommand,
): Acted | NotInPlace {
  const known = txn.workInHand(source)
  if (known?.landing !== landing) return NOT_IN_PLACE
  txn.putWork({ ...known, ...came })
  return ACTED
}

const CLASHES_KEPT = 30
const alsoClashing = (known: readonly ClashMet[], met: readonly ClashMet[]): readonly ClashMet[] =>
  [...new Map([...known, ...met].map(clash => [clash.path, clash])).values()].slice(-CLASHES_KEPT)

export type SendBackCommand = OfLanding &
  Readonly<{
    cause: string
    rework: Rework
    base: CheckpointId | null
    clash: ClashHeld | null
    brought: Brought | null
  }>
export type SendBackResult = Readonly<{ kind: 'sent-back'; end: LandingEnd }> | NotInPlace

export function sendBackToAgent(txn: WorkspaceTxn, command: SendBackCommand): SendBackResult {
  const { source, landing, cause, rework, base, clash, brought, atMs } = command
  const found = landingInPlace(txn, source, landing)
  if (found === null) return NOT_IN_PLACE
  const { standing, ask } = found
  const { tenant } = found.copy.origin
  const { origin, more: known } = found.copy
  const settling =
    rework.kind === 'clashing' ? alsoClashing(known.settling, rework.clashes) : known.settling
  const more = withBrought({ ...known, clash, settling }, brought, [], atMs)
  const copy: CopyRecord = { ...found.copy, more, origin: { ...origin, base: base ?? origin.base } }
  if (base !== null) countRounds(txn, source)
  const work = txn.workInHand(source)
  const isPartly = work?.hasWritten === true || (work === null && isPartlyThere(copy))
  const { queue, outcome } = sendBack(
    standing.queue,
    copy.copy,
    { cause, isPartly },
    atMs,
    ask.terms,
  )
  if (outcome === 'given-up') {
    const stop: LandingStop = { kind: 'given-up', rework }
    const half = endLanding(txn, { ...found, copy }, stop, atMs)
    const end: LandingEnd = { kind: 'stopped', stop, landing: half }
    concludePass(txn, tenant, ask, end)
    return { kind: 'sent-back', end }
  }
  if (work !== null && !isPartly) txn.endWork(source)
  putStandingOf(txn, { ...withAsk(found, { pass: null, taking: null, check: null }), queue })
  setCopy(txn, copy, {
    state: copyAfterLanding('sent-back', isPartly),
    why: rework,
    changedAtMs: atMs,
    more: withMark(more, { kind: 'sent-back', atMs, why: rework.kind }),
  })
  const turn = queue.turns.find(each => each.copy === copy.copy)
  const end: LandingEnd = {
    kind: 'sent-back',
    rework,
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
    stop: LandingStop | null
    tell: readonly OwedTelling[]
  }>
export type EndLandingResult = Readonly<{ kind: 'ended'; landing: LandingId | null }> | NotInPlace

export function endOfLanding(txn: WorkspaceTxn, command: EndLandingCommand): EndLandingResult {
  const { source, landing, stop, atMs } = command
  const found = landingInPlace(txn, source, landing)
  if (found === null) return NOT_IN_PLACE
  const landed = endLanding(txn, found, stop, atMs)
  command.tell.forEach(txn.insertTelling)
  const end: LandingEnd =
    stop === null
      ? { kind: 'landed', landing: landed ?? landing }
      : { kind: 'stopped', stop, landing: landed }
  concludePass(txn, found.copy.origin.tenant, found.ask, end)
  return { kind: 'ended', landing: landed }
}

export type AskToUndoCommand = Omit<UndoAsk, 'askedAtMs'> & Readonly<{ atMs: number }>
export type AskToUndoResult = Readonly<{
  kind: 'waiting' | 'undone-already' | 'kept-no-more' | 'not-permitted' | 'conflict'
}>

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

export type HoldsLetGoCommand = Readonly<{ source: InstanceId; landings: readonly LandingId[] }>

export function holdsLetGo(txn: WorkspaceTxn, { source, landings }: HoldsLetGoCommand): Acted {
  const standing = standingAt(txn, source)
  const over = standing.over.filter(({ landing }) => !landings.includes(landing))
  if (over.length < standing.over.length) putStandingOf(txn, { ...standing, over })
  return ACTED
}
