import type { Context } from '@deepseek-ai/cordis'
import type { TenantId } from '@omne-harness/legal-identity'
import type { Outcome } from '@omne-harness/operation-result'
import { decodeScopeRef, type ReplayRef } from '@omne-harness/runtime-context-contract'
import { runtimeContextKey } from '@omne-harness/runtime-context-cordis-contract/cordis'
import type { SessionId } from '@omne-harness/session-contract'
import { under, type ParentScope } from './context-scope-readers.ts'
import { sameSession, type FollowedLog } from './followed-log.ts'

type Bound = Readonly<{ tenant: TenantId; session: SessionId }>

/** Drops what the holder and Runtime Context keep for a session this process lets go of. The index stays: by it a
 *  scope is found again, and its records are then read from the log anew. */
export function letGoWhenTold<P>(
  ctx: Context,
  held: Readonly<{
    index: ReadonlyMap<string, Bound>
    states: Map<string, Readonly<{ replay: ReplayRef | null }>>
    followed: FollowedLog
    settledThrough: Map<string, unknown>
    parentScope: ParentScope | undefined
    serialize(key: string, task: () => Promise<void>): Promise<void>
    keyOf(bound: Bound): string | undefined
    coordinator(bound: Bound): Promise<Outcome<P, string>>
    forget(scope: string): void
    stopped(): boolean
    warn(line: string): void
  }>,
): void {
  async function drop(bound: Bound, ref: string, principal: P): Promise<void> {
    const replay = held.states.get(ref)?.replay
    const scope = decodeScopeRef({ ref })
    if (replay && 'ok' in scope)
      await ctx[runtimeContextKey].letGo(principal, {
        scope: under(held.parentScope, scope.ok, bound.tenant),
        tenant: bound.tenant,
        replay,
      })
    held.states.delete(ref)
    held.forget(ref)
  }

  async function letGo(bound: Bound, key: string): Promise<void> {
    const principal = await held.coordinator(bound)
    if ('failure' in principal || held.stopped()) return
    held.followed.forget(key)
    held.settledThrough.delete(key)
    for (const [ref, owner] of held.index)
      if (held.states.has(ref) && sameSession(owner, bound)) await drop(bound, ref, principal.ok)
  }

  ctx.on('session-cordis-contract/let-go', (tenant, session) => {
    const bound = { tenant, session }
    const key = held.keyOf(bound)
    if (held.stopped() || key === undefined) return
    return held
      .serialize(key, () => letGo(bound, key))
      .catch((cause: unknown) => held.warn(`a session was not let go: ${String(cause)}`))
  })
}
