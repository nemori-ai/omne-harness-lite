import type { TenantId } from '@omne-harness/legal-identity'
import {
  capacity,
  positive,
  type DrrQueue,
  type ToolEnvironmentSchedulingPolicy,
} from './environment-policy.ts'
import { createRotation, type SessionRotation } from './session-rotation.ts'

export const tenantKey = (tenant: TenantId): string =>
  JSON.stringify([tenant.organization.text, tenant.account.text])

/** The queue of one tenant, made on first use from the limits the policy gives it. */
export function queueOf<P>(
  queues: Map<string, DrrQueue>,
  rotations: WeakMap<DrrQueue, SessionRotation>,
  policy: ToolEnvironmentSchedulingPolicy<P>,
  tenant: TenantId,
): DrrQueue {
  const key = tenantKey(tenant)
  const existing = queues.get(key)
  if (existing !== undefined) return existing
  const limits = policy.tenant(tenant)
  positive(limits.weight, 'tenant.weight')
  capacity(limits.inFlight, 'tenant.inFlight')
  const queue = {
    credit: 0,
    weight: limits.weight,
    limit: limits.inFlight,
    occupied: 0,
    pending: [],
  }
  queues.set(key, queue)
  rotations.set(queue, createRotation())
  return queue
}
