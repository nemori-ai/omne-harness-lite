import type { AcquisitionState } from '@omne-harness/execution-environment-contract'
import { expect, it } from 'vitest'
import { isOver } from '../src/record.ts'

const state = (kind: AcquisitionState['kind'], more: object = {}) =>
  ({ kind, ...more }) as unknown as AcquisitionState

it.each([
  [state('released'), true],
  [state('settled'), true],
  [state('rejected'), true],
  [state('allocationFailed', { cleanup: { kind: 'settled' } }), true],
  [state('allocationFailed', { cleanup: { kind: 'pending' } }), false],
  [state('acquiring'), false],
  [state('provisional'), false],
  [state('acquired'), false],
  [state('invalidated'), false],
  [state('releasing'), false],
  [state('pendingRelease'), false],
  [state('allocationUnknown'), false],
])('%o lets go of what it was working with: %s', (each, over) => {
  expect(isOver(each)).toBe(over)
})
