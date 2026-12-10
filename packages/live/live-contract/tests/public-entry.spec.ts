import { expect, it } from 'vitest'

it('the public entry exports the values, the decisions and the book of legs', async () => {
  const root = (await import('@omne-harness/live-contract')) as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual([
    'EMPTY_BOOK',
    'INTAKE_CARRY',
    'INTAKE_CONTENTS_MOST',
    'LIVE_INTAKE_SOURCES_POINT',
    'NO_LIVE_MODEL',
    'decide',
    'findLeg',
    'follow',
    'followIn',
    'forget',
    'intakeEntryProblem',
    'intakeSourceProblem',
    'isIntakeSourceName',
    'offerTarget',
    'openLeg',
    'recognizeLeg',
    'record',
    'sameLeg',
    'viewOf',
  ])
})

it('the testing entry exports the memory registry and the conformance cases', async () => {
  const testing = (await import('@omne-harness/live-contract/testing')) as Record<string, unknown>
  expect(Object.keys(testing).sort()).toEqual(['createMemoryLegs', 'legsConformance'])
})
