import type { DrbId, RecordEntry, TenantId } from '@omne-harness/drb-contract'
import type { DrbStore, StoreRead } from '../store.ts'

const PAGE = 1000

/** Reads the record of a DRB after `after` to its end, page by page: however long it is, no entry is left out. `enough` ends the walk early. */
export async function recordsOf(
  store: Pick<DrbStore, 'records'>,
  tenant: TenantId,
  drb: DrbId,
  after = 0,
  enough: (read: readonly RecordEntry[]) => boolean = () => false,
): Promise<StoreRead<readonly RecordEntry[]>> {
  const read: RecordEntry[] = []
  let from = after
  for (;;) {
    const page = await store.records(tenant, drb, from, PAGE)
    if (page.kind === 'unavailable') return page
    read.push(...page.value)
    const last = page.value.at(-1)
    if (last === undefined || page.value.length < PAGE || enough(read))
      return { kind: 'read', value: read }
    from = last.seq
  }
}
