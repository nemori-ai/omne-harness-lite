import {
  advanceAnswerOf,
  consumptionIdOf,
  controlAnswer,
  startAnswerOf,
  withdrawalAnswer,
  type CommitReceipt,
  type Decision,
  type SessionCommand,
  type WorkSnapshot,
} from '@omne-harness/session-contract'

/** What the writer answers for a command it committed; null when the commit lacks it. */
export function resultOf(
  command: SessionCommand,
  snapshot: WorkSnapshot,
  receipt: CommitReceipt,
  decided: Pick<Extract<Decision, { kind: 'entries' }>, 'withdrawal'>,
): unknown {
  switch (command.kind) {
    case 'addTodo':
    case 'removeTodo':
    case 'markTodoComplete': {
      const item = snapshot.todos?.find(todo =>
        command.kind === 'addTodo'
          ? todo.createdAt === receipt.revision
          : todo.id === command.input.item,
      )
      return item === undefined ? null : { receipt, item }
    }
    case 'create':
      return { receipt, state: snapshot }
    case 'startRun':
      return startAnswerOf(command, snapshot, receipt)
    case 'claim':
    case 'reload':
      return advanceAnswerOf(command, snapshot, receipt)
    case 'finishRun': {
      if (snapshot.run.kind !== 'terminal')
        throw new Error('finishRun committed without a terminal')
      return { receipt, terminal: snapshot.run.terminal }
    }
    case 'preserveResult':
    case 'completeConsumption':
    case 'completeExternalConsumption':
      return receipt.source
    case 'bindExternalCall':
      return { receipt, consumption: consumptionIdOf(command.input.binding) }
    case 'control':
    case 'interrupt':
      return { receipt, ...controlAnswer(snapshot, command) }
    case 'cancelRun':
    case 'stopCall': {
      const progress = snapshot.controls.find(item => item.operation === command.input.operation)
      if (progress === undefined) return null
      return {
        operation: receipt.operation,
        source: receipt.source,
        answer: { kind: 'requested', progress },
      }
    }
    case 'withdrawInput':
      return decided.withdrawal === undefined ? null : withdrawalAnswer(decided.withdrawal, receipt)
    case 'considerAutoArchive':
      return { result: 'archived', receipt }
    default:
      return receipt
  }
}
