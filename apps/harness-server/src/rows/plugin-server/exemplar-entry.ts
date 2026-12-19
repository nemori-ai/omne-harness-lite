import type { Entry } from '@omne-harness/dynamis'
import type { ExemplarItem } from '@omne-harness/plugin-host-local'

const POINT = 'plugin.exemplars'

export function exemplarEntry(name: string, row: string, item: ExemplarItem): Entry<ExemplarItem> {
  return {
    point: POINT,
    key: name,
    id: '',
    scope: [],
    rank: 0,
    digest: `exemplar:${name}@${row}`,
    item,
  }
}
