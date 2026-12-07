import {
  decodeRevision,
  type Adoption,
  type ModelProfile,
  type ModelProfileDefinition,
} from '@omne-harness/model-contract'
import type { SupplierPort } from '@omne-harness/model'
import { officialAnthropicProfiles } from '@omne-harness/pi-ai-anthropic'
import { officialOpenAiProfiles } from '@omne-harness/pi-ai-openai'
import { labProfiles } from './lab.ts'

const PROFILE: Adoption = {
  owner: 'model-host-local-tests',
  name: 'profile',
  revision: '1',
  digest: '0'.repeat(64),
}

/** The factory profile of the record a supplier adoption names, among the products and the lab. */
export function officialProfile(
  input: Readonly<{ supplier: Adoption; retryPolicy: Adoption }>,
): ModelProfile<'llm'> {
  const official = { retryPolicy: input.retryPolicy, compactionTriggerPercent: '80' }
  const definitions: readonly ModelProfileDefinition<'llm'>[] = [
    ...officialOpenAiProfiles(official),
    ...officialAnthropicProfiles(official),
    ...labProfiles(official),
  ]
  const { owner, name } = input.supplier
  const definition = definitions.find(
    item => item.suppliers[0].adoption.owner === owner && item.suppliers[0].adoption.name === name,
  )
  if (definition === undefined) throw new Error(`no official profile of ${owner} ${name}`)
  const revision = decodeRevision('1')
  if (!('ok' in revision)) throw new Error('revision')
  return {
    identity: { kind: 'llm', scope: { kind: 'factory' }, route: name },
    adoption: PROFILE,
    revision: revision.ok,
    updatedAt: '2026-10-23T00:00:00Z',
    availability: 'active',
    definition,
  }
}

export function factorySupplier<P>(): SupplierPort<P> {
  return ({ supplier }) => ({
    ok: {
      adoption: supplier.adoption,
      provider: supplier.provider,
      model: supplier.model,
      credential: { layer: 'official' },
    },
  })
}
