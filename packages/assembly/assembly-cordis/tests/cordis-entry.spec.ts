import { expect, it } from 'vitest'

const cordisEntry = await import('@omne-harness/assembly-cordis/cordis')

it('the cordis entry exports the entry of a row, the step that swaps its generation and the supervision of rows', () => {
  const cordis = cordisEntry as Record<string, unknown>
  expect(Object.keys(cordis).sort()).toEqual([
    'EntryRefused',
    'RowSupervisor',
    'SupervisionRefused',
    'defineEntry',
    'liveEdges',
    'rowOwner',
    'swapRow',
  ])
})
