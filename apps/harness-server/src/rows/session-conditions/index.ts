import type { Context, Plugin } from '@deepseek-ai/cordis'
import { agentConditionsKey, agentRunCancelsKey } from '@omne-harness/agent-cordis-contract/cordis'
import { fail, succeed } from '@omne-harness/operation-result'
import {
  createSessionConditionsPlugin,
  type SessionConditionsInput,
} from '@omne-harness/session-adapters/cordis'
import {
  adoptedModes,
  definitionMappingsKey,
  type DefinitionReading,
} from '../agent-adoptions/definition-mappings.ts'
import { sessionKey } from '@omne-harness/session-cordis-contract/cordis'
import {
  sessionDomainLookupKey,
  storageKey,
  tenantDomainLookupKey,
} from '@omne-harness/sql-contract/cordis'
import { defineRow } from '../../row.ts'
import { lendStepNotes } from './step-notes.ts'

export function defaultModesOf(
  mappings: Pick<DefinitionReading, 'modesFor'>,
): SessionConditionsInput['defaultModes'] {
  return input => {
    const entry = mappings.modesFor(input.definition.name)
    const { source } = input
    // The log of a session keeps only the digest of the modes it was created in; the deployment may start others by now.
    const modes = adoptedModes(entry, source)
    return Promise.resolve(
      modes === undefined
        ? fail({
            kind: 'unavailable',
            diagnostic: `no modes of "${entry.name}" stand for the source the creation named`,
          })
        : succeed({
            modes,
            basis: {
              owner: source.owner,
              record: source.name,
              revision: source.revision,
              digest: source.digest,
            },
          }),
    )
  }
}

const INJECTS = [
  definitionMappingsKey,
  sessionKey,
  storageKey,
  tenantDomainLookupKey,
  sessionDomainLookupKey,
]

const plugin: Plugin.Object = {
  name: 'session-conditions',
  inject: INJECTS,
  async apply(ctx: Context) {
    lendStepNotes(ctx)
    await ctx.plugin(
      createSessionConditionsPlugin<unknown>({
        defaultModes: defaultModesOf(ctx[definitionMappingsKey]),
      }),
    )
  },
}

export const sessionConditionsRow = defineRow({
  row: 'session-conditions',
  implementation: 'real',
  swap: 'rerun',
  manifest: {
    provides: [agentConditionsKey, agentRunCancelsKey],
    injects: INJECTS,
    sameProviderGroup: null,
  },
  lifecycle: { kind: 'none' },
  plugin,
})
