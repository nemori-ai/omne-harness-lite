import type { WorkspaceCopies } from '@omne-harness/workspace-contract'
import { tenantText } from '../gate.ts'
import type { CopiesDependencies } from './dependencies.ts'
import { answering } from './landed-asking.ts'
import { committed, readIn } from './trouble.ts'

export const createLetting = <P>({
  store,
}: Pick<CopiesDependencies<P>, 'store'>): Pick<WorkspaceCopies<P>, 'letLand'> => ({
  async letLand(access, line) {
    const tenant = tenantText(access)
    if (tenant === null) return 'no-copy'
    const done = await answering(async () => {
      const mine = readIn(await store.copiesFor(tenant, line)).filter(
        ({ state }) => state.kind !== 'closed',
      )
      for (const { copy } of mine) committed(await store.onCopies('let-land', { tenant, copy }))
      return mine.length === 0 ? ('no-copy' as const) : ('let' as const)
    })
    return typeof done === 'string' ? done : 'unavailable'
  },
})
