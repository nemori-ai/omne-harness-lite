import type {
  ScopeAdmission,
  SourceName,
  SourceScopes,
  SubscriptionChange,
  TenantId,
} from '@omne-harness/notification-contract'
import type { NotificationSources } from './registries.ts'

/** How long a source may take to say whether a scope is open before the answer is `unavailable`. */
export const SCOPE_ADMIT_TIMEOUT_MS = 5_000

/** The scopes of a source that closes them. Null: it does not. */
function scopesOf(
  sources: NotificationSources,
  source: SourceName,
  tenant: TenantId,
): SourceScopes | null | 'unavailable' {
  try {
    const found = sources.lookup(source, tenant)
    if (found.kind !== 'registered') return 'unavailable'
    return found.declaration.scopes ?? null
  } catch {
    return 'unavailable'
  }
}

async function ask(
  scopes: SourceScopes,
  tenant: TenantId,
  scope: string,
  timeoutMs: number,
): Promise<ScopeAdmission> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<'unavailable'>(resolve => {
    timer = setTimeout(() => resolve('unavailable'), timeoutMs)
  })
  try {
    const asked = Promise.resolve().then(() => scopes.admit(tenant, scope))
    const answer: unknown = await Promise.race([asked, late])
    return answer === 'open' || answer === 'closed' ? answer : 'unavailable'
  } catch {
    return 'unavailable'
  } finally {
    clearTimeout(timer)
  }
}

/** What the source answers about the scope a change is on; `unscoped` when its source does not close scopes or the change is not on one. */
export async function admitScope(
  sources: NotificationSources,
  change: SubscriptionChange,
  tenant: TenantId,
  timeoutMs: number,
): Promise<ScopeAdmission | 'unscoped'> {
  if (change.scope.kind !== 'subject') return 'unscoped'
  const scopes = scopesOf(sources, change.source, tenant)
  if (scopes === null) return 'unscoped'
  if (scopes === 'unavailable') return 'unavailable'
  return ask(scopes, tenant, change.scope.equals, timeoutMs)
}
