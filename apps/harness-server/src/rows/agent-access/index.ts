import type { Context } from '@deepseek-ai/cordis'
import { accessRegistryKey } from '@omne-harness/access-cordis-contract/cordis'
import type {
  AgentDefinitionRead,
  AgentDefinitions,
  AgentPrincipals,
} from '@omne-harness/agent-access'
import { createAgentAccessPlugin } from '@omne-harness/agent-access/cordis'
import { principalIssuerKey } from '@omne-harness/identity/cordis'
import { readJsonText, type JsonLimits, type JsonValue } from '@omne-harness/json-text'
import { defineRow } from '../../row.ts'
import {
  contentDigest,
  definitionMappingsKey,
  type DefinitionLookup,
  type DefinitionReading,
} from '../agent-adoptions/definition-mappings.ts'
import { HELD_DEFINITION_OWNER } from '../agent-adoptions/held-definitions.ts'
import { memberActingOfCall } from '../server-entry/identity.ts'

const LIMITS: JsonLimits = {
  maxBytes: 4_000_000,
  maxDepth: 64,
  maxItems: 100_000,
  maxMembers: 10_000,
  maxStringLength: 1_000_000,
  maxNumberLength: 100,
}

function principalsOf(ctx: Context): AgentPrincipals {
  const actForMember = memberActingOfCall(ctx)
  return {
    async actingFor(login, tenant) {
      const issued = await actForMember(login, tenant)
      return issued.outcome === 'issued' ? { ok: issued.principal } : { refused: issued.outcome }
    },
  }
}

function jsonOf(value: unknown): JsonValue {
  const read = readJsonText(JSON.stringify(value), LIMITS)
  if (read.kind !== 'ok')
    throw new Error('agent-access: a definition is not JSON within the limits')
  return read.value
}

/** What a tenant sees under a name: the source, the adoption, the definition, the runtime without resident references, and one digest of the three. */
function readOf(lookup: DefinitionLookup): AgentDefinitionRead {
  if (lookup.kind !== 'found') return { kind: lookup.kind }
  const { entry, side } = lookup
  const { owner, name, revision, digest } = entry.candidate
  const adoption = { owner, name, revision, digest }
  const runtime = {
    execution: entry.execution,
    entryContract: entry.entryContract,
    requiredIdentities: entry.requiredIdentities,
    modes: entry.modes,
    extensions: side.extensions,
    ...(entry.initialModelSelection === undefined
      ? {}
      : { initialModelSelection: entry.initialModelSelection }),
  }
  return {
    kind: 'found',
    definition: {
      source: owner === HELD_DEFINITION_OWNER ? 'held' : 'official',
      adoption,
      definition: jsonOf(side.definition),
      runtime: {
        execution: runtime.execution,
        entryContract: runtime.entryContract,
        requiredIdentities: runtime.requiredIdentities,
        modes: jsonOf(runtime.modes),
        extensions: runtime.extensions.map(jsonOf),
        ...(runtime.initialModelSelection === undefined
          ? {}
          : { initialModelSelection: jsonOf(runtime.initialModelSelection) }),
      },
      digest: contentDigest({ adoption, definition: side.definition, runtime }),
    },
  }
}

/** The definitions port over the reading of the definition table, for the tenant the plugin hands it. */
export function agentDefinitionsOf(reading: Pick<DefinitionReading, 'named'>): AgentDefinitions {
  return { named: async (tenant, name) => readOf(await reading.named({ tenant }, name)) }
}

const plugin = createAgentAccessPlugin({
  principals: principalsOf,
  definitions: ctx => {
    const mappings = ctx.get(definitionMappingsKey)
    return mappings === undefined ? undefined : agentDefinitionsOf(mappings)
  },
})

export const agentAccessRow = defineRow({
  row: 'agent-access',
  implementation: 'real',
  swap: 'implementation',
  manifest: {
    provides: [],
    injects: [accessRegistryKey, principalIssuerKey],
    sameProviderGroup: null,
  },
  lifecycle: { kind: 'none' },
  plugin: { ...plugin, inject: [accessRegistryKey, principalIssuerKey] },
})
