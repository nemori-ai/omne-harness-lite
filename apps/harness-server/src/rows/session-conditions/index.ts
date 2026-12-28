import type { Context, Plugin } from '@deepseek-ai/cordis'
import { agentConditionsKey, agentRunCancelsKey } from '@omne-harness/agent-cordis-contract/cordis'
import { fail, succeed } from '@omne-harness/operation-result'
import {
  createSessionConditionsPlugin,
  type SessionConditionsInput,
} from '@omne-harness/session-adapters/cordis'
import {
  definitionMappingsKey,
  modesAdoptionOf,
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
    const current = modesAdoptionOf(entry)
    const same = (Object.keys(current) as (keyof typeof current)[]).every(
      key => current[key] === input.source[key],
    )
    if (!same)
      return Promise.resolve(
        fail({
          kind: 'unavailable',
          diagnostic: `the modes of "${entry.name}" no longer stand for the source the creation named`,
        }),
      )
    return Promise.resolve(
      succeed({
        modes: entry.modes,
        basis: {
          owner: current.owner,
          record: current.name,
          revision: current.revision,
          digest: current.digest,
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
