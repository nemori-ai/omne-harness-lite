import { controlAnswer } from './call-control.ts'
import { consumptionIdOf } from './decide-results.ts'
import { withdrawalAnswer } from './decide-withdrawal.ts'
import type { CommitReceipt } from './faces.ts'
import type { Decision } from './judgments.ts'
import type { SessionCommand } from './ports.ts'
import { advanceAnswerOf, startAnswerOf } from './start-answer.ts'
import type { WorkSnapshot } from './values.ts'

export type Recall = (receipt: CommitReceipt) => unknown

/** What the memory writer answers for a command it committed; null when the commit lacks it. */
export function resultOf(
  command: SessionCommand,
  snapshot: WorkSnapshot,
  decided: Pick<Extract<Decision, { kind: 'entries' }>, 'withdrawal'>,
): Recall | null {
  switch (command.kind) {
    case 'addTodo':
    case 'removeTodo':
    case 'markTodoComplete': {
      const item = snapshot.todos?.find(todo =>
        command.kind === 'addTodo'
          ? todo.createdAt === snapshot.revision
          : todo.id === command.input.item,
      )
      if (item === undefined) return null
      return receipt => ({ receipt, item: Object.freeze({ ...item }) })
    }
    case 'create':
      return receipt => ({ receipt, state: snapshot })
    case 'startRun':
      return receipt => startAnswerOf(command, snapshot, receipt)
    case 'claim':
    case 'reload':
      return receipt => advanceAnswerOf(command, snapshot, receipt)
    case 'finishRun': {
      if (snapshot.run.kind !== 'terminal')
        throw new Error('finishRun committed without a terminal')
      const { terminal } = snapshot.run
      return receipt => ({ receipt, terminal })
    }
    case 'preserveResult':
    case 'completeConsumption':
    case 'completeExternalConsumption':
      return receipt => receipt.source
    case 'bindExternalCall':
      return receipt => ({ receipt, consumption: consumptionIdOf(command.input.binding) })
    case 'control':
    case 'interrupt':
      return receipt => ({ receipt, ...controlAnswer(snapshot, command) })
    case 'cancelRun':
    case 'stopCall': {
      const progress = snapshot.controls.find(item => item.operation === command.input.operation)
      if (progress === undefined) return null
      return receipt => ({
        operation: receipt.operation,
        source: receipt.source,
        answer: { kind: 'requested', progress },
      })
    }
    case 'withdrawInput': {
      const found = decided.withdrawal
      return found === undefined ? null : receipt => withdrawalAnswer(found, receipt)
    }
    case 'considerAutoArchive':
      return receipt => ({ result: 'archived', receipt })
    default:
      return receipt => receipt
  }
}
