import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/runtime-context-contract')
const testingEntry = await import('@omne-harness/runtime-context-contract/testing')
it('root exports only the ten pure operations', () => {
  expect(Object.keys(rootEntry).sort()).toEqual(
    [
      'declarationDigest',
      'decodeScopeRef',
      'decodeContextBlockKey',
      'judgeNeed',
      'judgeBinding',
      'judgeRegistration',
      'reduceStep',
      'diffForReminder',
      'renderSnapshotReminder',
      'renderChangeReminder',
    ].sort(),
  )
})
it('testing entry exposes the suite and explicitly non-durable stand-in', () => {
  const testing = testingEntry
  expect(Object.keys(testing).sort()).toEqual(
    [
      'createMemoryRuntimeContext',
      'createTestAuthorityPorts',
      'runtimeContextConformance',
      'runConformanceCase',
      'NotApplicable',
      'RUNTIME_CONTEXT_OBLIGATIONS',
      'RUNTIME_CONTEXT_TRUST_OBLIGATIONS',
      'createTestRuntimeContextTrust',
      'runtimeContextTrustConformance',
    ].sort(),
  )
  const ports = testing.createTestAuthorityPorts()
  expect(testing.createMemoryRuntimeContext(ports).durability).toBe('none')
  expect(() => testing.createMemoryRuntimeContext({ ...ports, replayCapacity: -1 })).toThrow(
    RangeError,
  )
})
