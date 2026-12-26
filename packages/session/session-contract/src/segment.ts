import type { EntryId, InputId, RunId } from './identity.ts'
import type { SessionLoopSelection } from './loop-selection.ts'
import type { HandoffBaton, ResidentSegment, ResidentTool, WorkSnapshot } from './values.ts'
import type { ResidentAdoption } from './values.ts'

/** The session a work thread is at: which one it is, and the entry it begins with. Absent: the first one. */
export type SessionSegment = Readonly<{ ordinal: number; from: EntryId }>

/** The handoff the active Run wrote down: that Run only closes from here on. */
export type SavedHandoff = Readonly<{ run: RunId; baton: HandoffBaton }>

/** The input that goes on with the work of the Runs that handed off, until the Run that takes it ends. */
export type GoingOn = Readonly<{
  input: InputId
  runs: readonly RunId[]
  loop: SessionLoopSelection
}>

/** The residents as one whole: what a request of the session declares and opens with. */
export type ResidentSet = Readonly<{
  residents: readonly ResidentTool[]
  residentKeys: ResidentAdoption['keys']
  segments: readonly ResidentSegment[]
}>

export const segmentOf = (snapshot: Pick<WorkSnapshot, 'segment'>): number =>
  snapshot.segment?.ordinal ?? 1

/** Whether an entry belongs to the context of the current session. */
export const inSegment = (snapshot: Pick<WorkSnapshot, 'segment'>, entry: string): boolean =>
  snapshot.segment === undefined || BigInt(entry) >= BigInt(snapshot.segment.from)

/** The residents in force: those of the session, or until its first adoption those of the session before. */
export const residentsNow = (
  snapshot: Pick<WorkSnapshot, 'residents' | 'residentKeys' | 'segments' | 'inherited'>,
): ResidentSet =>
  snapshot.inherited ?? {
    residents: snapshot.residents,
    residentKeys: snapshot.residentKeys ?? [],
    segments: snapshot.segments ?? [],
  }

/** The Run writes nothing but its end: it saved a handoff. */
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
  | 'inherited'
  | 'handedOff'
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
  | 'entriesProgress'
  | 'historyIndex'
  | 'touchedFiles'
  | 'heardPlaces'
  | 'workspaceVisits'
  | 'workspaceVisit'

/** What stays as it is when a session follows another: it is of the work, not of what the model read. */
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

/** The session half as the next session begins with it. What names an execution or a call keeps its identity and stays. */
export function nextSession(closed: WorkSnapshot, segment: SessionSegment): Next {
  return {
    segment,
    inherited: residentsNow(closed),
    handedOff: undefined,
    frozen: null,
    definition: closed.definition,
    residents: [],
    residentKeys: [],
    segments: undefined,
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
    entriesProgress: closed.entriesProgress,
    historyIndex: closed.historyIndex,
    touchedFiles: closed.touchedFiles,
    heardPlaces: closed.heardPlaces,
    workspaceVisits: undefined,
    workspaceVisit: undefined,
  }
}
