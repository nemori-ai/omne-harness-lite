import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import type { DomainRef } from '@omne-harness/sql-contract'
import type { DirectoryReconcilerOptions } from './directory-reconcile.ts'

const RECOVERED_AT_ONCE = 8

type Options = Pick<DirectoryReconcilerOptions, 'sessions' | 'leftHere'>
type Walk = (
  tenant: string,
  each: (view: DomainRef, session: string) => Promise<boolean>,
) => Promise<void>

type Comparing = Readonly<{
  walk: Walk
  one(tenant: string, view: DomainRef, session: string, recovers: boolean): Promise<boolean>
  isClosed(): boolean
}>

/** Compares the sessions of a tenant that the last life of this process left, a few at once: a read of the tenant waits for all of them. */
async function recoverLeft(options: Options, tenant: string, input: Comparing): Promise<void> {
  const { walk, one, isClosed } = input
  const due: Readonly<{ view: DomainRef; session: string }>[] = []
  await walk(tenant, async (view, session) => {
    const found = await options.sessions.lookup({ tenant, session })
    if (found.kind === 'ready' && (await options.leftHere(found.domain)))
      due.push({ view, session })
    return true
  })
  const line = due.values()
  const work = async (): Promise<void> => {
    for (const { view, session } of line) if (!isClosed()) await one(tenant, view, session, true)
  }
  await Promise.all(Array.from({ length: RECOVERED_AT_ONCE }, work))
}

/** Each tenant is recovered once, when it is first asked about. */
export function createRecovery(
  options: Options,
  input: Comparing,
): (tenant: string) => Promise<void> {
  const recovering = new Map<string, Promise<void>>()
  return tenant => {
    const running = recovering.get(tenant) ?? recoverLeft(options, tenant, input)
    recovering.set(tenant, running)
    return running
  }
}

/** A read of the tenant view that waits for what the last life of this process left of that tenant: what it committed and did not project is written again before the view is trusted. */
export function afterRecovery<I extends Readonly<{ tenant: TenantId }>, T>(
  recovered: (tenant: string) => Promise<unknown>,
  read: (input: I) => Promise<T>,
): (input: I) => Promise<T> {
  return async input => {
    const tenant = tenantCodec.encode(input.tenant)
    if (tenant.ok) await recovered(tenant.value).catch(() => undefined)
    return read(input)
  }
}
