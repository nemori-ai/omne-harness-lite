import type {
  AgentJournalAttachment,
  AgentJournalRecording,
  ExecutionMutation,
  Reply,
} from '@omne-harness/agent-contract'

type Writes<P> = AgentJournalAttachment<P> & AgentJournalRecording<P>

type Through<P> = <A>(
  method: keyof Writes<P> & string,
  input: Pick<ExecutionMutation<P>, 'tenant' | 'execution'>,
  call: (journal: Writes<P>) => Reply<A>,
) => Reply<A>

/** The writes of a Journal, each handed to the Journal `through` finds for its input. */
export function forwardedWrites<P>(through: Through<P>): Writes<P> {
  return {
    attach: input => through('attach', input, journal => journal.attach(input)),
    detach: input => through('detach', input, journal => journal.detach(input)),
    submit: input => through('submit', input, journal => journal.submit(input)),
    control: input => through('control', input, journal => journal.control(input)),
    acknowledge: input => through('acknowledge', input, journal => journal.acknowledge(input)),
    abandon: input => through('abandon', input, journal => journal.abandon(input)),
    recordResult: input => through('recordResult', input, journal => journal.recordResult(input)),
    recordControl: input =>
      through('recordControl', input, journal => journal.recordControl(input)),
  }
}
