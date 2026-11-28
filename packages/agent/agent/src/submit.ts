import type {
  Access,
  AgentExecutionId,
  AgentExecutionInput,
  AgentJournal,
  CommandReceipt,
  Failure,
  InputHandoff,
  JournalSubmitLineage,
  MessageHandoff,
  Reply,
} from '@omne-harness/agent-contract'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import { rejectedInput } from './loop/initial-admission.ts'

export type SubmitInput<P> = Parameters<AgentExecutionInput<P>['submit']>[0]

export type SubmitPorts<P> = Readonly<{
  journal: Pick<AgentJournal<P>, 'load' | 'submit' | 'inputAcceptance'>
  handoff: Pick<MessageHandoff<P>, 'prepare'>
}>

/** Whether the execution has ended, read from whichever record it keeps. */
export type Ended<P> = (
  input: Access<P> & Readonly<{ execution: AgentExecutionId }>,
) => Reply<boolean>

function requestOf<P>(input: SubmitInput<P>): InputHandoff {
  const { execution, operation, value } = input
  return {
    kind: 'input',
    reference: { kind: 'input', execution, entry: operation, input: value.id },
    entry: { kind: 'submit', operation, execution, value },
    source: { kind: 'external-input', input: value.id },
  }
}

export function submitInput<P>(
  ports: SubmitPorts<P>,
  input: SubmitInput<P>,
): Promise<Outcome<CommandReceipt, Failure>> {
  return submitAccepting(ports, input, async at => {
    const loaded = await ports.journal.load(at)
    return 'failure' in loaded ? loaded : succeed(loaded.ok.state.kind === 'ended')
  })
}

export async function submitAccepting<P>(
  ports: Readonly<{
    journal: Pick<AgentJournal<P>, 'submit' | 'inputAcceptance'>
    handoff: Pick<MessageHandoff<P>, 'prepare'>
  }>,
  input: SubmitInput<P>,
  ended: Ended<P>,
): Promise<Outcome<CommandReceipt, Failure>> {
  const { principal, tenant, execution, operation } = input
  const access = { principal, tenant }
  const accept = async (lineage: JournalSubmitLineage) => {
    try {
      return await ports.journal.submit({ ...input, lineage })
    } catch {
      return fail({ kind: 'commit-unknown' as const, operation })
    }
  }
  const found = await ports.journal.inputAcceptance({ ...access, execution, input: input.value.id })
  if ('failure' in found) return found
  const original = found.ok
  if (original !== null)
    return accept({
      kind: original.entry.operation === operation ? 'new-input' : 'recognize-input',
      original,
    })
  const over = await ended({ ...access, execution })
  if ('failure' in over) return over
  if (over.ok) return fail({ kind: 'terminal' })
  const request = requestOf(input)
  const fixed = await ports.handoff.prepare({ ...access, kind: 'submit', request })
  if ('failure' in fixed) return fixed
  const { decision } = fixed.ok
  if (decision.kind === 'rejected') return fail(rejectedInput(request, decision))
  return accept({
    kind: 'new-input',
    original: { entry: request.entry, handoff: request.reference, outcome: fixed.ok },
  })
}
