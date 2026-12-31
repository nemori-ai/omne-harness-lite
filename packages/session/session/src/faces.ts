import { listTodos } from './todos.ts'
import { fail, succeed } from '@omne-harness/operation-result'
import {
  backgroundCallView,
  forwardedCallView,
  judgeWaiting,
  shortCallId,
  type MutationName,
  type SessionAccess,
  type SessionCallerClass,
  type StopInitiator,
  type SessionCommand,
  type SessionDirectory,
  type SessionFaces,
  type SessionManagement,
  type SessionReconciliation,
  type SessionWork,
  type BackgroundCallRecord,
  type BackgroundCallResolution,
  type BackgroundCallState,
  type BackgroundCallView,
  type Reply,
  type SessionCallStates,
  type WorkReadAccess,
} from '@omne-harness/session-contract'
import type { CommandHandler } from './command.ts'
import type { Current, SessionDependencies } from './dependencies.ts'
import { guarded, OWNERS, unavailable } from './failures.ts'
import { createHistoryPages, type HistoryPages } from './history-pages.ts'
import { readInputFateOf, readPendingOf, readWaitingCallsOf } from './intake-reads.ts'
import { readSnapshot } from './qualify.ts'
import { forwardedCallsOf, leftCallsOf, stoppingLeft, type LeftCalls } from './forwarded-calls.ts'
import type { Reads } from './reads.ts'

type FaceMutations<P> = Pick<
  SessionWork<P> & SessionManagement<P> & SessionReconciliation<P>,
  MutationName
>

export type SessionFacesWithDirectory<P> = SessionFaces<P> &
  Readonly<{ directory: SessionDirectory<P> }>

function accessOf<P>(input: SessionAccess<P>): SessionAccess<P> {
  return { principal: input.principal, tenant: input.tenant, session: input.session }
}

function askedOf<P>(value: Parameters<SessionFaces<P>['history']['begin']>[0]) {
  const { kinds, from, direction, pageBytes, inherited, segment } = value
  return {
    kinds,
    from,
    direction,
    pageBytes,
    ...(inherited === true ? { inherited } : {}),
    ...(segment === undefined ? {} : { segment }),
  }
}

function readSnapshotOf<P>(
  reads: Reads<P>,
  caller: SessionCallerClass,
  operation: 'readWork' | 'loadRecovery',
  value: WorkReadAccess<P>,
) {
  const access = { ...accessOf(value), opensAtRest: value.opensAtRest === true }
  return reads.session(caller, operation, value, view => readSnapshot(view, access, operation))
}

// Who stops a call is the caller class: a person's client, the agent, or the system (I-4).
const INITIATORS: Readonly<Record<SessionCallerClass, StopInitiator>> = {
  intake: 'user',
  coordinator: 'agent',
  maintainer: 'system',
  reader: 'user',
}

function stopCallOf<P>(handle: CommandHandler<P>, caller: SessionCallerClass) {
  return (value: Parameters<SessionWork<P>['stopCall']>[0]) => {
    const { principal, ...rest } = value
    const input = { ...rest, initiator: INITIATORS[caller] }
    return handle(caller, { kind: 'stopCall', input }, principal) as ReturnType<
      SessionWork<P>['stopCall']
    >
  }
}

function readWaitingOf<P>(reads: Reads<P>, caller: SessionCallerClass, value: SessionAccess<P>) {
  return reads.session(caller, 'readWaiting', value, async view => {
    const snapshot = await readSnapshot(view, accessOf(value), 'readWaiting')
    return 'failure' in snapshot ? snapshot : succeed(judgeWaiting(snapshot.ok))
  })
}

// The state of one call as Tool answers it now; an absent or failing port is an unknown state.
async function stateOf<P>(
  port: SessionCallStates | null,
  value: SessionAccess<P>,
  record: BackgroundCallRecord,
): Promise<BackgroundCallState | null> {
  if (port === null) return null
  try {
    const read = await port.read({
      tenant: value.tenant,
      session: value.session,
      producer: record.producer,
    })
    return 'ok' in read ? read.ok : null
  } catch {
    return null
  }
}

async function readBackgroundCallsOf<P>(
  reads: Reads<P>,
  caller: SessionCallerClass,
  value: SessionAccess<P>,
  states: Current<SessionCallStates>,
  leftCalls: LeftCalls<P>,
): Reply<readonly BackgroundCallView[]> {
  const records = await reads.session(caller, 'readBackgroundCalls', value, async view => {
    const snapshot = await readSnapshot(view, accessOf(value), 'readBackgroundCalls')
    if ('failure' in snapshot) return snapshot
    const calls = (snapshot.ok.backgroundCalls ?? []).filter(item => item.settled === undefined)
    return succeed([...calls].sort((left, right) => left.ordinal - right.ordinal))
  })
  if ('failure' in records) return records
  const port = states.current()
  const own = records.ok.map(async record =>
    backgroundCallView(record, await stateOf(port, value, record)),
  )
  const [views, left] = await Promise.all([Promise.all(own), leftCalls(value)])
  return succeed([...views, ...left.map(forwardedCallView)])
}

async function resolveBackgroundCallOf<P>(
  reads: Reads<P>,
  caller: SessionCallerClass,
  value: SessionAccess<P> & Readonly<{ id: string }>,
  leftCalls: LeftCalls<P>,
): Reply<BackgroundCallResolution> {
  const known = await reads.session(caller, 'resolveBackgroundCall', value, async view => {
    const snapshot = await readSnapshot(view, accessOf(value), 'resolveBackgroundCall')
    if ('failure' in snapshot) return snapshot
    const record = snapshot.ok.backgroundCalls?.find(item => shortCallId(item.ordinal) === value.id)
    return succeed(record ?? null)
  })
  if ('failure' in known) return known
  if (known.ok !== null)
    return succeed({ producer: known.ok.producer, settled: known.ok.settled ?? null })
  const left = (await leftCalls(value)).find(item => forwardedCallView(item).id === value.id)
  return left === undefined
    ? fail({ kind: 'not-found' })
    : succeed({ producer: left.producer, settled: null })
}

// The reads that answer from one snapshot of the session.
function snapshotReads<P>(
  reads: Reads<P>,
  caller: SessionCallerClass,
  states: Current<SessionCallStates>,
  leftCalls: LeftCalls<P>,
) {
  return {
    readWork: (value: WorkReadAccess<P>) => readSnapshotOf(reads, caller, 'readWork', value),
    readWaiting: (value: SessionAccess<P>) => readWaitingOf(reads, caller, value),
    readPending: (value: Parameters<SessionWork<P>['readPending']>[0]) =>
      readPendingOf(reads, caller, value),
    readWaitingCalls: (value: SessionAccess<P>) => readWaitingCallsOf(reads, caller, value),
    readInputFate: (value: Parameters<SessionWork<P>['readInputFate']>[0]) =>
      readInputFateOf(reads, caller, value),
    readBackgroundCalls: (value: SessionAccess<P>) =>
      readBackgroundCallsOf(reads, caller, value, states, leftCalls),
    resolveBackgroundCall: (value: SessionAccess<P> & Readonly<{ id: string }>) =>
      resolveBackgroundCallOf(reads, caller, value, leftCalls),
    readCurrentScope: (value: SessionAccess<P>) =>
      reads.session(caller, 'readCurrentScope', value, view =>
        view.readCurrentScope(accessOf(value)),
      ),
  }
}

type Control<P> = SessionWork<P>['control']

/** An archive also takes in the calls its calls left under the scope: its answer counts those Tool can tell of now. */
function controlOf<P>(
  reads: Reads<P>,
  caller: SessionCallerClass,
  states: Current<SessionCallStates>,
  control: Control<P>,
): Control<P> {
  const left = async (value: Parameters<Control<P>>[0]): Promise<number> => {
    const snapshot = await reads.session(caller, 'readBackgroundCalls', value, view =>
      readSnapshot(view, accessOf(value), 'readBackgroundCalls'),
    )
    const task =
      'ok' in snapshot
        ? snapshot.ok.tasks.find(
            item => item.kind === 'scope-release' && item.archive === value.operation,
          )
        : undefined
    if (task?.kind !== 'scope-release') return 0
    const { tenant, session } = value
    const calls = await forwardedCallsOf(states, { tenant, session }, task.scope)
    return 'ok' in calls ? calls.ok.length : 0
  }
  return async value => {
    const answer = await control(value)
    if ('failure' in answer || answer.ok.collapsed == null) return answer
    const { runs, backgroundCalls } = answer.ok.collapsed
    const more = await left(value).catch(() => 0)
    return succeed({
      ...answer.ok,
      collapsed: { runs, backgroundCalls: backgroundCalls + more },
    })
  }
}

function entryReader<P>(
  reads: Reads<P>,
  caller: SessionCallerClass,
  pages: HistoryPages,
): SessionFaces<P>['history']['readEntry'] {
  return value =>
    reads.session(caller, 'history.readEntry', value, view =>
      pages.expandedEntry(
        view,
        accessOf(value),
        'history.readEntry',
        view.history.readEntry({ ...accessOf(value), entry: value.entry, kinds: value.kinds }),
      ),
    )
}

// The history reads of the model view: the current window and the context a compaction is judged in.
function modelViewReads<P>(
  reads: Reads<P>,
  caller: SessionCallerClass,
): Pick<SessionFaces<P>['history'], 'readCompactionContext' | 'readModelView' | 'readForkPoint'> {
  return {
    readForkPoint: value =>
      reads.session(caller, 'history.readModelView', value, view =>
        view.history.readForkPoint({ ...accessOf(value), asking: value.asking }),
      ),
    readCompactionContext: value =>
      reads.session(caller, 'history.readCompactionContext', value, view =>
        view.history.readCompactionContext({
          ...accessOf(value),
          basis: value.basis,
          coverTo: value.coverTo,
        }),
      ),
    readModelView: value =>
      reads.session(caller, 'history.readModelView', value, view =>
        view.history.readModelView({
          ...accessOf(value),
          basis: value.basis,
          after: value.after,
          ...(value.resumeAtEnd ? { resumeAtEnd: true } : {}),
          pageBytes: value.pageBytes,
        }),
      ),
  }
}

// Both lists of the directory are one read of the tenant's sessions (the same access check).
function directoryOf<P>(reads: Reads<P>, caller: SessionCallerClass): SessionDirectory<P> {
  const absent = () =>
    Promise.resolve(fail(unavailable(OWNERS.directory, 'the transaction port offers no directory')))
  return {
    list: value =>
      reads.directory(caller, 'directory.list', value.tenant, port =>
        port.directory === undefined ? absent() : port.directory.list(value),
      ),
    listArchived: value =>
      reads.directory(caller, 'directory.list', value.tenant, port =>
        port.directory === undefined ? absent() : port.directory.listArchived(value),
      ),
  }
}

function reconciliationOf<P>(
  reads: Reads<P>,
  caller: SessionCallerClass,
  receive: SessionReconciliation<P>['receive'],
): SessionReconciliation<P> {
  return {
    receive,
    pending: value => reads.directory(caller, 'pending', value.tenant, port => port.pending(value)),
    references: value =>
      reads.directory(caller, 'references', 'system', port => port.references(value)),
    releasedScopes: value =>
      reads.directory(caller, 'releasedScopes', 'system', port => port.releasedScopes(value)),
  }
}

/** Only a person reloads a session: the session wires the faces of its intake to the reload it runs. */
const notReloading = () =>
  Promise.resolve(fail(unavailable(OWNERS.session, 'only a person reloads')))

const notPausing = () =>
  Promise.resolve(
    fail(unavailable(OWNERS.session, 'only the holder of the unit ends a paused Run')),
  )

export function createFaces<P>(
  input: Readonly<{
    caller: SessionCallerClass
    handle: CommandHandler<P>
    reads: Reads<P>
    dependencies: SessionDependencies<P>
  }>,
): SessionFacesWithDirectory<P> {
  const { caller, handle, reads, dependencies } = input

  const mutation =
    <K extends MutationName>(kind: K) =>
    (value: Parameters<FaceMutations<P>[K]>[0]): ReturnType<FaceMutations<P>[K]> => {
      const { principal, ...rest } = value
      const command = { kind, input: rest } as SessionCommand
      return handle(caller, command, principal) as ReturnType<FaceMutations<P>[K]>
    }

  const leftCalls = leftCallsOf(reads, caller, dependencies.callStates)
  const work: SessionWork<P> = {
    addTodo: mutation('addTodo'),
    removeTodo: mutation('removeTodo'),
    markTodoComplete: mutation('markTodoComplete'),
    listTodos: value => reads.session(caller, 'listTodos', value, view => listTodos(view, value)),
    accept: mutation('accept'),
    withdrawInput: mutation('withdrawInput'),
    takeBackInput: mutation('takeBackInput'),
    ...snapshotReads(reads, caller, dependencies.callStates, leftCalls),
    readCall: value =>
      reads.session(caller, 'readWork', value, view =>
        view.readCall({ ...accessOf(value), producer: value.producer }),
      ),
    readInput: value =>
      reads.session(caller, 'readInput', value, view =>
        view.readInput({ ...accessOf(value), input: value.input }),
      ),
    startRun: mutation('startRun'),
    claim: mutation('claim'),
    reload: mutation('reload'),
    reloadSession: notReloading,
    pauseRun: notPausing,
    compactSession: notReloading,
    recordMessage: mutation('recordMessage'),
    preserveResult: mutation('preserveResult'),
    completeConsumption: mutation('completeConsumption'),
    endCompaction: mutation('endCompaction'),
    noteHandoffLimit: mutation('noteHandoffLimit'),
    completeExternalConsumption: mutation('completeExternalConsumption'),
    bindExternalCall: mutation('bindExternalCall'),
    commitDerived: mutation('commitDerived'),
    release: mutation('release'),
    control: controlOf(reads, caller, dependencies.callStates, mutation('control')),
    finishRun: mutation('finishRun'),
    queryOperation: value =>
      reads.session(caller, 'queryOperation', value, view =>
        view.queryOperation({ ...accessOf(value), operation: value.operation }),
      ),
    loadRecovery: value => readSnapshotOf(reads, caller, 'loadRecovery', value),
    readModelSelection: value =>
      reads.session(caller, 'readModelSelection', value, view =>
        view.readModelSelection(accessOf(value)),
      ),
    cancelRun: mutation('cancelRun'),
    stopCall: stoppingLeft(stopCallOf(handle, caller), leftCalls, dependencies.callControl),
    retryRun: mutation('retryRun'),
    queryControlOperation: value =>
      reads.session(caller, 'queryControlOperation', value, view =>
        view.queryControlOperation({ ...accessOf(value), operation: value.operation }),
      ),
  }

  const management: SessionManagement<P> = {
    inspectIdle: value =>
      reads.session(caller, 'inspectIdle', value, async view => {
        const access = accessOf(value)
        const snapshot = await readSnapshot(view, access, 'inspectIdle')
        if ('failure' in snapshot) return fail(snapshot.failure)
        const time = await guarded(OWNERS.clock, 'clock.sample', () => dependencies.clock.sample())
        if ('failure' in time) return time
        return guarded(OWNERS.idle, 'idle.inspect', () =>
          dependencies.idle.inspect({ ...access, time: time.ok }),
        )
      }),
    recordIdle: mutation('recordIdle'),
    create: mutation('create'),
    completeInitialization: mutation('completeInitialization'),
    change: mutation('change'),
    setResident: mutation('setResident'),
    recordCommand: mutation('recordCommand'),
    requestCompaction: mutation('requestCompaction'),
    startCompaction: mutation('startCompaction'),
    configureAutoArchive: mutation('configureAutoArchive'),
    considerAutoArchive: mutation('considerAutoArchive'),
    interrupt: mutation('interrupt'),
    freeze: mutation('freeze'),
  }

  const reconciliation = reconciliationOf(reads, caller, mutation('receive'))

  const pages = createHistoryPages()
  const history: SessionFaces<P>['history'] = {
    begin: value =>
      reads.session(caller, 'history.begin', value, view =>
        pages.expanded(
          view,
          accessOf(value),
          'history.begin',
          view.history.begin({ ...accessOf(value), ...askedOf(value) }),
        ),
      ),
    next: value =>
      reads.session(caller, 'history.next', value, view =>
        pages.expanded(
          view,
          accessOf(value),
          'history.next',
          view.history.next({ ...accessOf(value), cursor: value.cursor }),
        ),
      ),
    since: value =>
      reads.session(caller, 'history.since', value, view =>
        pages.expanded(
          view,
          accessOf(value),
          'history.since',
          view.history.since({
            ...accessOf(value),
            after: value.after,
            kinds: value.kinds,
            pageBytes: value.pageBytes,
          }),
        ),
      ),
    readEntry: entryReader(reads, caller, pages),
    ...modelViewReads(reads, caller),
  }

  return Object.freeze({
    work: Object.freeze(work),
    management: Object.freeze(management),
    reconciliation: Object.freeze(reconciliation),
    history: Object.freeze(history),
    directory: Object.freeze(directoryOf(reads, caller)),
  })
}
