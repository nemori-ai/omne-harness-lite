import type { EntryId, InputId, RunId } from './identity.ts'
import type { SessionLoopSelection } from './loop-selection.ts'
import type { HandoffBaton, WorkSnapshot } from './values.ts'

/** The session a work thread is at: which one it is, and the entry it begins with. Absent: the first one. */
export type SessionSegment = Readonly<{ ordinal: number; from: EntryId }>

export type SavedHandoff = Readonly<{ run: RunId; baton: HandoffBaton }>

/** The input that goes on with the work of the Runs that handed off, until the Run that takes it ends. */
export type GoingOn = Readonly<{
  input: InputId
  runs: readonly RunId[]
  loop: SessionLoopSelection
}>

export const segmentOf = (snapshot: Pick<WorkSnapshot, 'segment'>): number =>
  snapshot.segment?.ordinal ?? 1

export const inSegment = (snapshot: Pick<WorkSnapshot, 'segment'>, entry: string): boolean =>
  snapshot.segment === undefined || BigInt(entry) >= BigInt(snapshot.segment.from)

const wrong = (field: 'segment' | 'withoutMessages', reason: string) =>
  ({ kind: 'invalid', field, reason }) as const
export const NO_SUCH_SEGMENT = wrong('segment', 'the work thread has no such session')

export function segmentRefusal(
  asked: Readonly<{ segment?: number; inherited?: true; withoutMessages?: true }>,
): ReturnType<typeof wrong> | null {
  if (asked.inherited === true && asked.withoutMessages === true)
    return wrong('withoutMessages', 'not with inherited')
  if (asked.segment === undefined) return null
  if (asked.inherited === true) return wrong('segment', 'not with inherited')
  return Number.isSafeInteger(asked.segment) && asked.segment >= 1 ? null : NO_SUCH_SEGMENT
}

export const handsOff = (snapshot: Pick<WorkSnapshot, 'run' | 'handedOff'>): boolean =>
  snapshot.run.kind === 'active' && snapshot.handedOff?.run === snapshot.run.run

/** Which Run a control that names `run` reaches: the one that goes on with its work, or none yet. */
export function workOf(
  snapshot: Pick<WorkSnapshot, 'run' | 'goingOn'>,
  run: RunId,
): RunId | 'not-started' {
  if (snapshot.goingOn?.runs.includes(run) !== true) return run
  return snapshot.run.kind === 'active' ? snapshot.run.run : 'not-started'
}

/** What belongs to the session and not to its work thread: each of these is answered when a session follows another. */
type SessionField =
  | 'segment'
  | 'adoptsAnew'
  | 'handedOff'
  | 'limitTold'
  | 'outOfHandoffs'
  | 'frozen'
  | 'definition'
  | 'residents'
  | 'residentKeys'
  | 'segments'
  | 'run'
  | 'executions'
  | 'handed'
  | 'taken'
  | 'unanswered'
  | 'deliveredTail'
  | 'takenBack'
  | 'waiting'
  | 'callWaits'
  | 'unansweredCalls'
  | 'compactionRequest'
  | 'consumptions'
  | 'callRegistrations'
  | 'workEntryIndex'
  | 'controls'
  | 'unresolved'
  | 'backgroundPlaceholders'
  | 'takenInCalls'
  | 'entriesProgress'
  | 'historyIndex'
  | 'touchedFiles'
  | 'heardPlaces'
  | 'workspaceVisits'
  | 'workspaceVisit'

type ThreadField =
  | 'tenant'
  | 'session'
  | 'revision'
  | 'interpreter'
  | 'source'
  | 'lifecycle'
  | 'execution'
  | 'declarations'
  | 'permissions'
  | 'authorizations'
  | 'revisions'
  | 'pending'
  | 'creation'
  | 'tasks'
  | 'idle'
  | 'todos'
  | 'relation'
  | 'tree'
  | 'attendance'
  | 'resident'
  | 'children'
  | 'autoArchive'
  | 'awaitingPerson'
  | 'goingOn'
  | 'spokenTitle'
  | 'backgroundCalls'
  | 'backgroundOrdinal'
  | 'uncountedInputs'
  | 'quietInputs'
  | 'ridingInputs'
  | 'deferredInputs'
  | 'liveFrames'
  | 'releasedScopes'
  | 'contextScopes'
  | 'contextRecords'
  | 'workspaceBackgroundVisits'
  | 'changes'
  | 'initialization'

type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false
/** Every field has one owner. A new one that names none, or both, does not compile. */
export const FIELDS_HAVE_ONE_OWNER: Same<SessionField | ThreadField, keyof WorkSnapshot> &
  Same<SessionField & ThreadField, never> = true

type Next = { readonly [K in SessionField]: WorkSnapshot[K] | undefined }

export function nextSession(closed: WorkSnapshot, segment: SessionSegment): Next {
  return {
    segment,
    adoptsAnew: true,
    handedOff: undefined,
    limitTold: undefined,
    outOfHandoffs: undefined,
    frozen: null,
    definition: closed.definition,
    residents: closed.residents,
    residentKeys: closed.residentKeys,
    segments: closed.segments,
    run: closed.run,
    executions: closed.executions,
    handed: [],
    taken: [],
    unanswered: undefined,
    deliveredTail: undefined,
    takenBack: undefined,
    waiting: [],
    callWaits: [],
    unansweredCalls: undefined,
    compactionRequest: undefined,
    consumptions: closed.consumptions,
    callRegistrations: closed.callRegistrations,
    workEntryIndex: closed.workEntryIndex,
    controls: closed.controls,
    unresolved: closed.unresolved,
    backgroundPlaceholders: closed.backgroundPlaceholders,
    takenInCalls: closed.takenInCalls,
    entriesProgress: closed.entriesProgress,
    historyIndex: closed.historyIndex,
    touchedFiles: closed.touchedFiles,
    heardPlaces: closed.heardPlaces,
    workspaceVisits: undefined,
    workspaceVisit: undefined,
  }
}

type Resident = Pick<WorkSnapshot, 'adoptsAnew' | 'residents' | 'residentKeys' | 'segments'>
/** The first entry of what a session adopts puts an end to what is resident from the one before. */
export function beginAdoption(draft: { -readonly [K in keyof Resident]: Resident[K] }): void {
  if (draft.adoptsAnew !== true) return
  delete draft.adoptsAnew
  delete draft.residentKeys
  delete draft.segments
  draft.residents = []
}
