import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/screen')
const testingEntry = await import('@omne-harness/screen/testing')

it('the root entry exports the backend contract, its shared functions and the choice by system', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual([
    'ScreenRefused',
    'diagnoseScreen',
    'libraryBackend',
    'macosRequestScreenAccess',
    'macosScreenPermission',
    'monitorsProblem',
    'regionWithin',
    'screenBackendFor',
    'selfCheck',
    'windowBackendFor',
  ])
})

it('the testing entry exports the window backend contract suite and a stand-in over a scene', () => {
  const testing = testingEntry as Record<string, unknown>
  expect(Object.keys(testing).sort()).toEqual([
    'pngOf',
    'screenContractCases',
    'windowBackendOfScene',
    'windowContractCases',
  ])
})
