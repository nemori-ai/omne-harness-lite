import { createHash } from 'node:crypto'
import {
  isLoopPointPosition,
  type EnabledExtension,
  type ExtensionInput,
  type ExtensionInvocationResult,
  type ExtensionPosition,
  type LoopExtensionDeclaration,
  type LoopPointInput,
} from '@omne-harness/agent-contract'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import type { LongRunTelling } from '@omne-harness/long-run-contract'

export const LONG_RUN_CHECK_OWNER = '@omne-harness/long-run-check'
const NAME = 'long_run_check'
const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex')

const DECLARATION: LoopExtensionDeclaration = Object.freeze({
  name: NAME,
  position: 'before_terminal',
  power: 'veto',
  implementation: Object.freeze({ kind: 'builtin', builtinName: NAME }),
  onError: 'treat_as_veto',
  unavailability: 'veto',
})
/** The one trusted system extension of long runs. */
export const LONG_RUN_CHECK_MEMBERS: readonly EnabledExtension<ExtensionPosition>[] = Object.freeze(
  [
    Object.freeze({
      declaration: DECLARATION,
      implementation: Object.freeze({
        owner: LONG_RUN_CHECK_OWNER,
        name: NAME,
        revision: '1',
        digest: sha256(`${LONG_RUN_CHECK_OWNER}:${NAME}/1`),
      }),
    }),
  ],
)

export type LongRunCheckPorts<P> = Readonly<{
  /** Asked for on every call: absent while long runs are away. */
  telling(): LongRunTelling | undefined
  /** The session this principal works for, or null when it works for none. */
  sessionOf(principal: P, tenant: TenantId): Promise<string | null | 'unavailable'>
}>
export type LongRunCheck<P> = Readonly<{
  members: readonly EnabledExtension<ExtensionPosition>[]
  invoke(
    access: Readonly<{ principal: P; tenant: TenantId }>,
    member: EnabledExtension<ExtensionPosition>,
    input: ExtensionInput | LoopPointInput,
  ): Promise<ExtensionInvocationResult>
}>

const OBSERVED: ExtensionInvocationResult = { kind: 'output', value: { kind: 'observed' } }
const VETO: ExtensionInvocationResult = {
  kind: 'output',
  value: { kind: 'veto', reason: 'something asked in this conversation has no outcome yet' },
}

/** The basis of the check is away or its write is not known: the Agent waits and asks the same check again. */
function unresolved({ execution, passage }: ExtensionInput): ExtensionInvocationResult {
  const recovery = {
    owner: LONG_RUN_CHECK_OWNER,
    record: passage,
    revision: '1',
    digest: sha256(`${execution}/${passage}`),
  }
  return { kind: 'invocationUnresolved', start: { kind: 'unknown' }, recovery }
}

const endsWell = ({ subject }: ExtensionInput): boolean =>
  'proposed' in subject && subject.proposed.kind === 'complete'

/** Before a round ends well: what still needs an outcome is put in front of the agent and the round goes on. A round that failed or was stopped ends as it does. */
export function createLongRunCheck<P>(ports: LongRunCheckPorts<P>): LongRunCheck<P> {
  return {
    members: LONG_RUN_CHECK_MEMBERS,
    async invoke({ principal, tenant }, _member, input) {
      if (isLoopPointPosition(input.position)) return OBSERVED
      const at = input as ExtensionInput
      const text = tenantCodec.encode(tenant)
      if (!text.ok || !endsWell(at)) return OBSERVED
      const session = await ports.sessionOf(principal, tenant)
      if (session === null) return OBSERVED
      const telling = ports.telling()
      if (session === 'unavailable' || telling === undefined) return unresolved(at)
      const caller = { tenant: text.value, subject: principal }
      const check = `${at.execution}/${at.passage}`
      const answer = await telling.ending(caller, { session, check })
      if (answer.kind === 'refused')
        return {
          kind: 'errored',
          error: `the check of the book was refused: ${answer.reason.kind}`,
        }
      if (answer.kind !== 'done') return unresolved(at)
      return answer.value.kind === 'send-on' ? VETO : OBSERVED
    },
  }
}
