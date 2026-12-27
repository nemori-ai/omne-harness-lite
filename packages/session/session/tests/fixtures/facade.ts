import type {
  SessionCallerClass,
  SessionCommand,
  SessionTransactionPort,
} from '@omne-harness/session-contract'
import {
  creation,
  operationId,
  type SessionTransactionsFixture,
} from '@omne-harness/session-contract/testing'
import type { Harness } from './harness.ts'

const CALLER: Readonly<Record<SessionCommand['kind'], SessionCallerClass>> = {
  addTodo: 'coordinator',
  removeTodo: 'coordinator',
  markTodoComplete: 'coordinator',
  accept: 'intake',
  withdrawInput: 'intake',
  takeBackInput: 'intake',
  startRun: 'coordinator',
  claim: 'coordinator',
  reload: 'coordinator',
  recordMessage: 'coordinator',
  preserveResult: 'coordinator',
  completeConsumption: 'coordinator',
  completeExternalConsumption: 'coordinator',
  bindExternalCall: 'coordinator',
  commitDerived: 'coordinator',
  release: 'coordinator',
  control: 'intake',
  finishRun: 'coordinator',
  create: 'intake',
  completeInitialization: 'intake',
  change: 'intake',
  setResident: 'intake',
  recordCommand: 'intake',
  requestCompaction: 'intake',
  startCompaction: 'coordinator',
  endCompaction: 'coordinator',
  noteHandoffLimit: 'coordinator',
  configureAutoArchive: 'intake',
  considerAutoArchive: 'maintainer',
  recordIdle: 'maintainer',
  interrupt: 'intake',
  cancelRun: 'intake',
  stopCall: 'intake',
  retryRun: 'intake',
  freeze: 'coordinator',
  receive: 'coordinator',
}

export function facadeOf(h: Harness): SessionTransactionPort<string> {
  const coordinator = h.faces('coordinator')
  const intake = h.faces('intake')
  const maintainer = h.faces('maintainer')
  const reader = h.faces('reader')
  return {
    commit: (input => {
      h.relay(input.command.input.operation, input.guards)
      const faces = h.faces(CALLER[input.command.kind])
      const value = { ...input.command.input, principal: input.access.principal }
      const method = (
        {
          ...faces.work,
          ...faces.management,
          ...faces.reconciliation,
        } as unknown as Record<
          string,
          (value: unknown) => ReturnType<SessionTransactionPort<string>['commit']>
        >
      )[input.command.kind]
      if (method === undefined) throw new Error(`no face method ${input.command.kind}`)
      return method(value)
    }) as SessionTransactionPort<string>['commit'],
    readWork: input => coordinator.work.readWork(input),
    readCurrentScope: input => coordinator.work.readCurrentScope(input),
    readCall: input => coordinator.work.readCall(input),
    readInput: input => coordinator.work.readInput(input),
    queryOperation: input => coordinator.work.queryOperation(input),
    readModelSelection: input => intake.work.readModelSelection(input),
    queryControlOperation: input => intake.work.queryControlOperation(input),
    commitEntries: () => {
      throw new Error('commitEntries is not a face operation')
    },
    history: reader.history,
    pending: input => maintainer.reconciliation.pending(input),
    references: input => maintainer.reconciliation.references(input),
    releasedScopes: input => maintainer.reconciliation.releasedScopes(input),
  }
}

export function facadeFixture(h: Harness): SessionTransactionsFixture<string> {
  return {
    port: facadeOf(h),
    access: h.access(),
    otherAccess: h.other(),
    creation: creation(),
    operation: name => operationId(name),
    initializationGuards: command => h.initializationGuards(command),
  }
}
