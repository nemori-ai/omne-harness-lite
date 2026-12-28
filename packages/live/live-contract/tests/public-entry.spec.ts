import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/live-contract')
const testingEntry = await import('@omne-harness/live-contract/testing')

it('the public entry exports the values, the decisions and the book of legs', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual([
    'EMPTY_BOOK',
    'FRONT_OVER',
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
    'latestLeg',
    'offerTarget',
    'openLeg',
    'recognizeLeg',
    'record',
    'sameLeg',
    'viewOf',
  ])
})

it('the testing entry exports the memory registry and the conformance cases', () => {
  const testing = testingEntry as Record<string, unknown>
  expect(Object.keys(testing).sort()).toEqual(['createMemoryLegs', 'legsConformance'])
})
