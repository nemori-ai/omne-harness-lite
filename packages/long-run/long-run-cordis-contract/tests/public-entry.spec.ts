import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/long-run-cordis-contract')
const cordis = await import('@omne-harness/long-run-cordis-contract/cordis')

it('exports nothing on the root: the root does not know Cordis', () => {
  expect(Object.keys(rootEntry as Record<string, unknown>)).toEqual([])
})

it('exports the three service definitions, each under its key', () => {
  expect([
    cordis.LongRunsService.provide,
    cordis.LongRunTellingService.provide,
    cordis.LongRunReconcilingService.provide,
  ]).toEqual([cordis.longRunsKey, cordis.longRunTellingKey, cordis.longRunReconcilingKey])
  expect(Object.keys(cordis)).toHaveLength(6)
})
