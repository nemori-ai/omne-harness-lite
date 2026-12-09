import type { Access, AgentReceivedProvider, Failure } from '@omne-harness/agent-contract'
import { tenantCodec } from '@omne-harness/legal-identity'
import { fail, type Outcome } from '@omne-harness/operation-result'
import type { ContentBlock } from '@omne-harness/content-block'

type CompleteProvider<P> = AgentReceivedProvider<P, ContentBlock> & {
  received: NonNullable<AgentReceivedProvider<P, ContentBlock>['received']>
}
export function sessionView<P>(
  select: (input: Access<P>) => CompleteProvider<P>,
): CompleteProvider<P> {
  const invoke = <T>(
    input: Access<P>,
    action: string,
    read: (view: CompleteProvider<P>) => Promise<Outcome<T, Failure>>,
  ): Promise<Outcome<T, Failure>> =>
    tenantCodec.encode(input.tenant).ok
      ? read(select(input))
      : Promise.resolve(
          fail(
            action.startsWith('received.')
              ? {
                  kind: 'invalid',
                  field: 'tenant',
                  reason: 'not a tenant minted by legal-identity',
                }
              : { kind: 'denied', action },
          ),
        )
  return {
    journal: {
      capabilities: {
        coordination: 'coordinated',
        participants: new Set(['message', 'context-transition', 'custody', 'processed']),
      },
      attach: input => invoke(input, 'journal.attach', view => view.journal.attach(input)),
      detach: input => invoke(input, 'journal.detach', view => view.journal.detach(input)),
      submit: input => invoke(input, 'journal.submit', view => view.journal.submit(input)),
      control: input => invoke(input, 'journal.control', view => view.journal.control(input)),
      acknowledge: input =>
        invoke(input, 'journal.acknowledge', view => view.journal.acknowledge(input)),
      abandon: input => invoke(input, 'journal.abandon', view => view.journal.abandon(input)),
      recordResult: input =>
        invoke(input, 'journal.recordResult', view => view.journal.recordResult(input)),
      recordControl: input =>
        invoke(input, 'journal.recordControl', view => view.journal.recordControl(input)),
      inputs: input => invoke(input, 'journal.inputs', view => view.journal.inputs(input)),
      reach: input => invoke(input, 'journal.reach', view => view.journal.reach(input)),
      query: input => invoke(input, 'journal.query', view => view.journal.query(input)),
      inputAcceptance: input =>
        invoke(input, 'journal.inputAcceptance', view => view.journal.inputAcceptance(input)),
      output: {
        read: input =>
          invoke(input, 'journal.output.read', view => view.journal.output.read(input)),
        async *events(input) {
          if (!tenantCodec.encode(input.tenant).ok) {
            yield fail<Failure>({ kind: 'denied', action: 'output.events' })
            return
          }
          yield* select(input).journal.output.events(input)
        },
      },
    },
    entries: {
      record: input => invoke(input, 'entries.record', view => view.entries.record(input)),
      read: input => invoke(input, 'entries.read', view => view.entries.read(input)),
      receivedOf: input =>
        invoke(input, 'entries.receivedOf', view => view.entries.receivedOf(input)),
    },
    materials: {
      preserve: input =>
        invoke(input, 'materials.preserve', view => view.materials.preserve(input)),
      read: input => invoke(input, 'materials.read', view => view.materials.read(input)),
      describe: input =>
        invoke(input, 'materials.describe', view => view.materials.describe(input)),
    },
    received: {
      commit: input => invoke(input, 'received.commit', view => view.received.commit(input)),
      query: input => invoke(input, 'received.query', view => view.received.query(input)),
    },
  }
}
