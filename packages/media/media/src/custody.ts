import { fail, succeed } from '@omne-harness/operation-result'
import type { Custody } from '@omne-harness/media-contract'
import { tenantText, unavailable, writeFailure, type MediaDependencies } from './deps.ts'
import type { Objects } from './objects.ts'
import { createProducts } from './products.ts'

const invalidReference = fail({ kind: 'invalid-reference' } as const)

export function createCustody(deps: MediaDependencies, objects: Objects): Custody {
  const { index } = deps

  const products = createProducts(deps, objects)

  return {
    put: products.put,

    async hold(input) {
      const tenant = tenantText(input.tenant)
      const row = await objects.resolve(tenant, input.ref)
      if ('failure' in row) return row
      const held = await index.holdIfLive({
        key: row.ok.key,
        tenant: row.ok.tenant,
        holder: input.holder,
      })
      if ('ok' in held) return succeed({ facts: objects.committed(held.ok).facts })
      return held.failure.kind === 'not-live'
        ? invalidReference
        : writeFailure('index', held.failure)
    },

    async describe(input) {
      const row = await objects.resolve(tenantText(input.tenant), input.ref)
      if ('failure' in row) return row
      const { name } = row.ok
      return succeed({
        state: row.ok.state === 'held' ? 'held' : 'staged',
        facts: objects.committed(row.ok).facts,
        ...(name === undefined ? {} : { name }),
      })
    },

    async sweep(input) {
      const tenant = tenantText(input.tenant)
      const { limit } = input
      let earliest = await index.earliestExpiry(tenant)
      if ('failure' in earliest) return unavailable('index')
      const now = deps.clock.now()
      let overLimit = false
      if (earliest.ok !== null && Date.parse(earliest.ok) <= Date.parse(now)) {
        const expired = await index.markDeletingIfExpired({ tenant, now, limit })
        if ('failure' in expired) return writeFailure('index', expired.failure)
        overLimit = expired.ok.length >= limit
        earliest = await index.earliestExpiry(tenant)
        if ('failure' in earliest) return unavailable('index')
      }
      const deleting = await index.listDeleting(tenant, limit)
      if ('failure' in deleting) return unavailable('index')
      let removed = 0
      for (const row of deleting.ok) if (await objects.erase(row)) removed += 1
      const more = overLimit || deleting.ok.length >= limit || removed < deleting.ok.length
      return succeed({ removed, more, next: earliest.ok })
    },
  }
}
