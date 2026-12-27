import type {
  MutationName,
  SessionCallerClass,
  SessionCommand,
  SessionReadAccessOperation,
} from '@omne-harness/session-contract'

export type FaceOperation =
  | MutationName
  | SessionReadAccessOperation
  | 'pending'
  | 'directory.list'
  | 'references'
  | 'releasedScopes'

const I = 'intake'
const C = 'coordinator'
const M = 'maintainer'
const R = 'reader'

const ADMITTED: Readonly<Record<FaceOperation, readonly SessionCallerClass[]>> = {
  addTodo: [C],
  removeTodo: [C],
  markTodoComplete: [C],
  listTodos: [C],
  accept: [I],
  withdrawInput: [I],
  takeBackInput: [I],
  readWork: [C, M],
  readCurrentScope: [C, M],
  readWaiting: [I],
  readBackgroundCalls: [I, C],
  resolveBackgroundCall: [I, C],
  readInput: [C, M],
  readPending: [I],
  readWaitingCalls: [I],
  readInputFate: [I],
  startRun: [C, M],
  claim: [C, M],
  reload: [I, C],
  recordMessage: [C],
  preserveResult: [C, M],
  completeConsumption: [C],
  completeExternalConsumption: [C],
  bindExternalCall: [C],
  commitDerived: [C],
  release: [C, M],
  control: [I, M],
  finishRun: [C, M],
  queryOperation: [I, C, M],
  loadRecovery: [C, M],
  readModelSelection: [I, M],
  cancelRun: [I, C, M],
  stopCall: [I, C, M],
  retryRun: [I],
  queryControlOperation: [I, M],
  inspectIdle: [M],
  recordIdle: [M],
  create: [I],
  completeInitialization: [I],
  change: [I],
  setResident: [I],
  recordCommand: [I],
  requestCompaction: [I],
  startCompaction: [C],
  endCompaction: [C],
  noteHandoffLimit: [C],
  configureAutoArchive: [I],
  considerAutoArchive: [M],
  interrupt: [I],
  freeze: [C],
  receive: [C, M],
  pending: [M],
  'directory.list': [R],
  references: [M],
  releasedScopes: [M],
  'history.begin': [R],
  'history.next': [R],
  'history.since': [R],
  'history.readEntry': [R],
  'history.readModelView': [R],
  'history.readCompactionInput': [R],
  'history.readCompactionContext': [R],
  'history.readAdoptedRequest': [R],
}

export function admits(caller: SessionCallerClass, operation: FaceOperation): boolean {
  return ADMITTED[operation].includes(caller)
}

export function admitsCommand(caller: SessionCallerClass, command: SessionCommand): boolean {
  if (command.kind === 'accept' && command.input.value.kind === 'business' && caller === C)
    return true
  return admits(caller, command.kind)
}
