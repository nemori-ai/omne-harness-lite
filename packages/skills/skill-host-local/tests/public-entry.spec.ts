import { readFile } from 'node:fs/promises'
import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/skill-host-local')
const cordisEntry = await import('@omne-harness/skill-host-local/cordis')

it('the root entry exports the two sources, the reader of a package in a directory, the decisions, their asset inputs and the index of them, the Skills it brings, and nothing else at run time', () => {
  const root: Record<string, unknown> = rootEntry
  expect(Object.keys(root).sort()).toEqual([
    'OFFICIAL_SKILLS',
    'createContentStoreSource',
    'createDirectorySource',
    'createSkillDecisions',
    'directoryPackageReader',
    'indexedInputs',
    'publishedCandidate',
    'skillInputsFromAssets',
    'stackedInputs',
  ])
})

it('has the root entry and a Cordis entry that carries only the Skill category contribution and its factory', async () => {
  const manifest: unknown = JSON.parse(
    await readFile(new URL('../package.json', import.meta.url), 'utf8'),
  )
  const exports: unknown =
    typeof manifest === 'object' && manifest !== null ? Reflect.get(manifest, 'exports') : undefined
  expect(Object.keys(Object(exports))).toEqual(['.', './cordis'])
  expect(Object.keys(cordisEntry).sort()).toEqual(['skillCategory', 'skillCategoryPlugin'])
})
