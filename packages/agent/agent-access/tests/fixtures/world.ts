import type { AnswerOf, Principal } from '@omne-harness/access-cordis-contract'
import type {
  AgentDefinitionRead,
  AgentDefinitions,
  AgentDefinitionsListed,
} from '@omne-harness/agent-access'
import { agentProtocol, type AgentProtocol } from '@omne-harness/agent-protocol'
import { readJsonText, writeJsonText, type JsonLimits } from '@omne-harness/json-text'

const limits: JsonLimits = {
  maxBytes: 100_000,
  maxDepth: 50,
  maxItems: 10_000,
  maxMembers: 100,
  maxStringLength: 10_000,
  maxNumberLength: 100,
}
export const TENANT = JSON.stringify({
  organization: 'org_00000000000000000000000000',
  account: 'acc_00000000000000000000000000',
})
const operation = agentProtocol.operations['read-agent-definition']
type Answer = AnswerOf<AgentProtocol['operations']['read-agent-definition']>

function tree(value: unknown) {
  const read = readJsonText(JSON.stringify(value), limits)
  if (read.kind !== 'ok') throw new Error('sample is not JSON')
  return read.value
}

/** Reads a wire body by the codec of the operation, as the entry does before it calls the handler. */
export function bodyOf(sample: unknown) {
  const read = operation.body.read(tree(sample), limits)
  if (!read.ok) throw new Error('sample did not read')
  return read.value
}

/** Writes an answer by the codec of its outcome: an answer the protocol cannot carry fails here. */
export function wire(
  answer: Answer | AnswerOf<AgentProtocol['operations']['list-agent-definitions']>,
  of: Readonly<{ outcomes: object }> = operation,
) {
  if (!('body' in answer)) return { outcome: answer.outcome }
  const codec = (of.outcomes as Record<string, unknown>)[answer.outcome] as {
    write(value: unknown, limits: JsonLimits): { ok: boolean; value?: never }
  }
  const written = codec.write(answer.body, limits)
  if (!written.ok || written.value === undefined) throw new Error(`${answer.outcome} did not write`)
  return { outcome: answer.outcome, body: JSON.parse(writeJsonText(written.value)) as unknown }
}

const adoption = (name: string) => ({
  owner: '@omne-harness/server-entry',
  name,
  revision: '1',
  digest: `sha256:${'a'.repeat(64)}`,
})
/** A definition as the wire gives it, read by the codec, so the handler hands the port's value through. */
export const DEFINITION_WIRE = {
  source: 'official',
  adoption: adoption('coding'),
  definition: { name: 'coding', type: 'master' },
  runtime: {
    execution: adoption('coding/execution'),
    entryContract: adoption('coding/entry'),
    requiredIdentities: [{ capability: 'tool', name: 'Files' }],
    modes: { default: 'build' },
    extensions: [],
  },
  digest: `sha256:${'b'.repeat(64)}`,
}
const succeeded = operation.outcomes.succeeded.read(tree(DEFINITION_WIRE), limits)
if (!succeeded.ok) throw new Error('the definition sample did not read')
export const DEFINITION = succeeded.value

export const LISTED = [
  { name: 'coding', type: 'master', summary: 'Writes and verifies code.' },
  { name: 'av-editor', type: 'non-master', summary: 'Makes films with a creator.' },
] as const

type LoginAnswer = 'acting' | 'denied' | 'basis-unavailable' | 'throws'

/** The contribution's ports, with what each answers and what each was asked. */
export function world() {
  const principal = { tenant: TENANT } as unknown as Principal
  const state = {
    login: 'acting' as LoginAnswer,
    read: { kind: 'found', definition: DEFINITION } as AgentDefinitionRead | 'throws',
    listed: { kind: 'listed', definitions: LISTED } as AgentDefinitionsListed | 'throws',
    present: true,
  }
  const listedFor: unknown[] = []
  const actedFor: string[] = []
  const named: Readonly<{ tenant: unknown; name: string }>[] = []
  const definitions: AgentDefinitions = {
    async named(tenant, name) {
      named.push({ tenant, name })
      if (state.read === 'throws') throw new Error('the table is gone')
      return state.read
    },
    async visible(tenant) {
      listedFor.push(tenant)
      if (state.listed === 'throws') throw new Error('the catalog is gone')
      return state.listed
    },
  }
  return {
    state,
    actedFor,
    named,
    listedFor,
    principal,
    principals: {
      async actingFor(_login: unknown, tenant: string) {
        actedFor.push(tenant)
        if (state.login === 'throws') throw new Error('the identity is gone')
        return state.login === 'acting' ? { ok: principal } : { refused: state.login }
      },
    },
    definitions: () => (state.present ? definitions : undefined),
  }
}
