import type { Access } from '@omne-harness/legal-identity'
import { decide, standingOf, type LandingId } from '@omne-harness/workspace-contract'
import type { LandingRecord } from '../copy-txn.ts'
import { admitted, NOT_PERMITTED, tenantText, unavailable, type Blocked } from '../gate.ts'
import type { CopiesDependencies } from './dependencies.ts'
import type { Asker } from './landed-told.ts'
import { Hindered, readIn } from './trouble.ts'

export const isAnswer = (value: object): value is Blocked => 'kind' in value

export async function answering<T>(work: () => Promise<T>) {
  try {
    return await work()
  } catch (error) {
    return unavailable(error instanceof Hindered ? error.message : String(error))
  }
}

/** Who asks about what landed, and what of it they may be told. */
export function createLandedAsking<P>({
  store,
  authority,
}: Pick<CopiesDependencies<P>, 'store' | 'authority'>) {
  async function asking(access: Access<P>, workspace: string): Promise<Asker | Blocked> {
    const tenant = tenantText(access)
    if (tenant === null) return NOT_PERMITTED
    const blocked = await admitted(authority, access, 'workspace.view', workspace)
    if (blocked !== null) return blocked
    const state = readIn(await store.state(tenant, workspace))
    if (state === null) return NOT_PERMITTED
    return { tenant, governs: decide(standingOf(state.relation), 'dissociate') === 'allow' }
  }

  async function ofLanding(
    access: Access<P>,
    landing: LandingId,
  ): Promise<Readonly<{ record: LandingRecord; asker: Asker }> | Blocked> {
    const record = readIn(await store.landing(landing))
    if (record === null || record.undoes !== null) return NOT_PERMITTED
    const asker = await asking(access, record.workspace)
    return isAnswer(asker) ? asker : { record, asker }
  }

  return { asking, ofLanding }
}
export type LandedAsking<P> = ReturnType<typeof createLandedAsking<P>>
