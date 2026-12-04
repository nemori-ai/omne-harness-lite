import { withdrawalAnswer } from '@omne-harness/session-contract'
import type {
  CommitReceipt,
  Decision,
  SessionCommand,
  WorkSnapshot,
} from '@omne-harness/session-contract'
import { canonical as canonicalText } from './session-values.ts'

export type Recall = (receipt: CommitReceipt) => unknown

/** What the writer answers for a command it committed, and recalls for it later. */
export function resultOf(
  command: SessionCommand,
  snapshot: WorkSnapshot,
  decided: Pick<Extract<Decision, { kind: 'entries' }>, 'withdrawal'>,
): Recall {
  const kind = command.kind
  switch (command.kind) {
    case 'create':
      return receipt => ({ receipt, state: snapshot })
    case 'startRun': {
      if (snapshot.run.kind !== 'active' || snapshot.run.advance === null)
        throw new Error('startRun committed without an active Run')
      const { advance, adoption, initial, execution } = snapshot.run
      return receipt => ({
        receipt,
        advance,
        adopted: adoption,
        initial,
        execution: execution.execution,
      })
    }
    case 'claim':
    case 'reload': {
      if (snapshot.run.kind !== 'active' || snapshot.run.advance === null)
        throw new Error(`${kind} committed without an advance`)
      const { advance } = snapshot.run
      return receipt => ({ receipt, advance })
    }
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
      return receipt => ({
        receipt,
        consumption: snapshot.consumptions.find(
          item => canonicalText(item.binding) === canonicalText(command.input.binding),
        )?.id,
      })
    case 'control':
    case 'interrupt': {
      const progress = snapshot.controls.find(item => item.operation === command.input.operation)
      return receipt => ({ receipt, progress: progress ?? null })
    }
    case 'cancelRun':
    case 'stopCall': {
      const progress = snapshot.controls.find(item => item.operation === command.input.operation)
      if (progress === undefined) throw new Error(`${command.kind} committed without a control`)
      return receipt => ({
        operation: receipt.operation,
        source: receipt.source,
        answer: { kind: 'requested', progress },
      })
    }
    case 'withdrawInput': {
      const found = decided.withdrawal
      if (found === undefined) throw new Error('withdrawInput committed without its facts')
      return receipt => withdrawalAnswer(found, receipt)
    }
    case 'considerAutoArchive':
      return receipt => ({ result: 'archived', receipt })
    default:
      return receipt => receipt
  }
}
