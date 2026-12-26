import { tenantEquals } from '@omne-harness/legal-identity'
import type { LetGoInput, LetGoResult, ReplayRef } from '@omne-harness/runtime-context-contract'
import { CLOSED, isFailure, ownScope, type ScopeState, type World } from './world.js'

// A supply, a read or a commit that began before finds another state of the scope, or none, and ends without effect.
function forgetScope<P>(world: World<P>, s: ScopeState): void {
  const { ref } = s.scope
  s.replayEpoch++
  s.epoch++
  s.fence = 'closed'
  world.targetsVersion++
  world.cache.dropScope(ref)
  world.scopes.delete(ref)
  for (const [id, e] of world.eligibilities) if (e.scope.ref === ref) world.eligibilities.delete(id)
  for (const [id, session] of world.sessions) if (session.scope === ref) world.sessions.delete(id)
  for (const slot of world.incompatible)
    if (slot.startsWith(`${ref}\0`)) world.incompatible.delete(slot)
}

export function createLetGo<P>(world: World<P>) {
  return async function letGo(principal: P, raw: LetGoInput): Promise<LetGoResult> {
    if (world.closed) return { kind: 'refused', reason: 'closed' }
    const scope = ownScope(raw.scope)
    if (!scope) return { kind: 'invalid', reason: 'malformed-input' }
    const { tenant } = raw
    const replay: ReplayRef = { replay: raw.replay.replay }
    const decided = await world.decide(() =>
      world.trust.authority.holder(principal, { kind: 'let-go', scope, tenant, replay }),
    )
    if (isFailure(decided))
      return decided.kind === 'invalid' ? { kind: 'unknown', cause: 'authority' } : decided
    const unbound = await world.bound(scope, tenant)
    if (unbound) return unbound
    if (world.closed) return CLOSED
    if (!decided.current()) return { kind: 'refused', reason: 'unauthorized' }
    const s = world.state(scope)
    if (s === undefined) return { kind: 'let-go' }
    if (!tenantEquals(s.tenant, tenant)) return { kind: 'refused', reason: 'unauthorized' }
    if (s.replay?.ref.replay !== replay.replay)
      return { kind: 'invalid', reason: 'replay-conflict' }
    forgetScope(world, s)
    return { kind: 'let-go' }
  }
}
