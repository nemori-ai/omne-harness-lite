import type { SessionCommand, WorkSnapshot } from '@omne-harness/session-contract'
import {
  NO_FOCUS,
  readHistory,
  type HistoryBasis,
  type HistoryFocus,
  type SessionHistory,
} from './history-index.ts'
import { commandScope } from './input-rows.ts'
import type { Executor } from './support.ts'

// A result decision reads the execution it names, so a binding its Agent records carry is visible before Session interprets it.
// A refused control reads the one it names too: whether that execution is read out is judged from its boundary.
function commandFocus(command: SessionCommand, previous: WorkSnapshot): HistoryFocus {
  const named =
    command.kind === 'preserveResult' || command.kind === 'completeConsumption'
      ? command.input.participation?.execution
      : undefined
  const active =
    (command.kind === 'receive' || command.kind === 'completeExternalConsumption') &&
    previous.run.kind === 'active'
      ? previous.run.execution.execution
      : undefined
  const refused =
    command.kind === 'receive' && command.input.fact.kind === 'control-refused'
      ? command.input.fact.execution
      : undefined
  const execution = named ?? refused ?? active
  const focus = execution === undefined ? NO_FOCUS : { ...NO_FOCUS, executions: [execution] }
  // The unit of an attempt exits after the end of its Run, so its report may come in the next session of the thread.
  return command.kind === 'receive' &&
    command.input.fact.kind === 'agent-exit' &&
    previous.segment !== undefined
    ? { ...focus, attempts: [command.input.fact.advance.attempt] }
    : focus
}

export function commandBasis(
  command: SessionCommand,
  previous: WorkSnapshot | null,
): HistoryBasis | null {
  return previous === null
    ? null
    : { scope: commandScope(command, previous), focus: commandFocus(command, previous) }
}

export function commandHistory(
  port: Executor,
  where: Readonly<{ tenant: string; session: string; previous: WorkSnapshot | null }>,
  basis: HistoryBasis | null,
): SessionHistory | 'too-many' | null {
  const { tenant, session, previous } = where
  return previous === null || basis === null
    ? null
    : readHistory(port, tenant, session, previous, basis.scope, { focus: basis.focus })
}
