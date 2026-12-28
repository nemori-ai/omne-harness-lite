import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/workspace-protocol')
const testingEntry = await import('@omne-harness/workspace-protocol/testing')

it('the public entry exports the protocol', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root)).toEqual(['workspaceProtocol'])
})

it('the testing entry exports the fake of the copies and the way three lines go', () => {
  expect(Object.keys(testingEntry).sort()).toEqual([
    'CREW_STEPS',
    'KEPT_COPY_MS',
    'KEPT_LANDING_MS',
    'crewOf',
    'fakeCopies',
  ])
})
