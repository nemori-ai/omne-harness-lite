import {
  capabilityId,
  type AssetStanding,
  type CapabilityId,
  type ManagedAsset,
} from '@omne-harness/assets'
import { createAssetKind } from '@omne-harness/assets-drb'
import type { Asker, Json, ResourceRef, Role, TenantId } from '@omne-harness/drb-contract'

export const ASKER: Asker = { tenant: 'tenant-1' as TenantId, principal: 'p1' }
export const ROLE: Role = { name: 'reviewer', purpose: 'the skill that reviews' }

export const asset = (as: Json | undefined, identity = 'skill:review'): ResourceRef => ({
  kind: 'asset',
  identity,
  ...(as === undefined ? {} : { scope: { as } }),
})

export function capability(category: string, name: string): CapabilityId {
  const made = capabilityId(category, name)
  if (!made.ok) throw new TypeError('the fixture names a category and a name')
  return made.id
}

/** A held asset as the management service describes one, standing as the test says. */
export function held(standing: AssetStanding, title: string | null = 'Review'): ManagedAsset {
  return {
    kind: 'asset',
    row: {
      capability: capability('skill', 'review'),
      layer: 'tenant',
      asset: 'asset-1',
      version: '3',
      selection: 'follow',
      enabled: standing.kind === 'selected',
      holding: 'holding-1',
      origin: 'customized',
      summary: title === null ? null : { title, description: 'reviews a change', facts: [] },
    },
    revision: 1,
    content: { kind: 'data', body: { kind: 'null' } },
    standing,
    settings: false,
  }
}

/** The assets port as a double: the answer is set by the test, and every question is kept. */
export function assetWorld() {
  const asked: CapabilityId[] = []
  let answer: ManagedAsset | Error = held({ kind: 'selected' })
  const kind = createAssetKind({
    async describe(input) {
      asked.push(input.capability)
      if (answer instanceof Error) throw answer
      return answer
    },
  })
  return {
    kind,
    asked,
    answers(next: ManagedAsset | Error) {
      answer = next
    },
  }
}
