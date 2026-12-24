import { describe, expect, it } from 'vitest'
import { describeImport, memberPath, walkModules, type ModuleKind } from './module-graph.ts'

const rootEntry = await import('@omne-harness/tool-cordis-contract')
const testingEntry = await import('@omne-harness/tool-cordis-contract/testing')

it('root entry exports no values; the definitions are at ./cordis', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root)).toEqual([])
})

it('the testing entry exports the registration and G7 suites, their non-durable doubles, the holder-reference reader double, the two scripted adoption doubles and the resident-key round trip, the dynamics skeleton and the case helpers', () => {
  const testing = testingEntry
  expect(Object.keys(testing).sort()).toEqual([
    'NotApplicable',
    'TOOL_DYNAMICS_CRITERIA',
    'createMemoryToolBindingRegistry',
    'createMemoryToolRegistrations',
    'createMemoryToolResidencyReader',
    'createScriptedAdoptionPoint',
    'createScriptedToolGenerations',
    'isNotApplicable',
    'memoryToolBindingRegistryFixture',
    'memoryToolRegistrationFixture',
    'registrationAnswers',
    'residentKeyRoundTripConformance',
    'runConformanceCase',
    'runToolDynamicsSuite',
    'toolBindingRegistryConformance',
    'toolLoaderSourceConformance',
    'toolRegistrationConformance',
    'toolResidencyReaderConformance',
  ])
  expect(testing.createMemoryToolRegistrations().durability).toBe('none')
  expect(testing.createMemoryToolBindingRegistry([]).durability).toBe('none')
  expect(testing.createMemoryToolResidencyReader().durability).toBe('none')
  expect(testing.createScriptedToolGenerations().durability).toBe('none')
  expect(testing.createScriptedAdoptionPoint().durability).toBe('none')
})

describe('the testing entry has no Tool implementation and no Cordis at run time', () => {
  const entries: readonly (readonly [ModuleKind, string])[] = [
    ['source', 'src/testing.ts'],
    ['javascript', 'dist/testing.js'],
    ['declaration', 'dist/testing.d.ts'],
  ]
  it.each(entries)('in the %s graph from %s', (kind, entry) => {
    const graph = walkModules(memberPath(entry), kind)
    const implementations = graph.imports.filter(edge =>
      /^@omne-harness\/tool(-host-local)?(\/|$)/u.test(edge.specifier),
    )
    expect(implementations.map(describeImport)).toEqual([])
    if (kind === 'javascript') {
      const cordis = graph.imports.filter(edge => edge.specifier.startsWith('@deepseek-ai/cordis'))
      expect(cordis.map(describeImport)).toEqual([])
    }
  })
})
