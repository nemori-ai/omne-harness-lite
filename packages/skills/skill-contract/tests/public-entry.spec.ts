import { readFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import * as skill from '@omne-harness/skill-contract'

const providerEntry = await import('@omne-harness/skill-contract/provider')
const testingEntry = await import('@omne-harness/skill-contract/testing')

it('exports the skill body port', () => {
  expect(Object.keys(skill).sort()).toEqual([
    'DECLARATION_LIMITS',
    'DECLARATION_PATH',
    'DESCRIPTION_LIMIT',
    'INSPECT_REJECTIONS',
    'MANIFEST_PATH',
    'PAGE_LIMIT',
    'SKILL_ENTRY_SOURCES_POINT',
    'SKILL_NAME_LIMIT',
    'SKILL_PACKAGE_LIMITS',
    'SPECIFICATION_DESCRIPTION_LIMIT',
    'bodyOffsetOf',
    'computeDigest',
    'inferMediaType',
    'isAssetVersion',
    'isControlFile',
    'isPackageDigest',
    'isPackagePath',
    'isSafeReason',
    'isSkillDescription',
    'isSkillName',
    'isSkillSourcePrefix',
    'parseSkillPackage',
    'projectAssetBody',
    'sameCapability',
    'skillBodyContract',
    'skillCategoryDisplay',
    'toPackagePath',
  ])
})

it('exports the snapshot constructor and its guard on the provider entry only', () => {
  const provider = providerEntry
  expect(Object.keys(provider).sort()).toEqual([
    'isSealedSnapshot',
    'packageEntryOf',
    'sealEntries',
    'sealSnapshot',
  ])
  expect(Object.keys(skill)).not.toContain('sealSnapshot')
  expect(Object.keys(skill)).not.toContain('isSealedSnapshot')
})

it('exports the six suites and the four memory doubles on the testing entry', () => {
  const testing = testingEntry
  expect(Object.keys(testing).sort()).toEqual([
    'NotApplicable',
    'createMemoryReadCheck',
    'createMemoryResolution',
    'createMemorySkillEntrySource',
    'createMemorySource',
    'isNotApplicable',
    'runConformanceCase',
    'skillAccessConformance',
    'skillCatalogConformance',
    'skillEntrySourceConformance',
    'skillPackageSourceConformance',
    'skillReadCheckConformance',
    'skillResolutionConformance',
  ])
})

it('reaches neither the testing modules nor a test framework from the root or the provider entry', () => {
  for (const entry of ['index.ts', 'provider.ts']) {
    const reached = walk(join(src, entry))
    const files = [...reached.files].map(file => relative(src, file))
    expect(
      files.filter(file => file.startsWith('testing')),
      entry,
    ).toEqual([])
    expect([...reached.bare].filter(isTestFramework), entry).toEqual([])
  }
})

it('does not import a test framework from the testing entry', () => {
  const reached = walk(join(src, 'testing.ts'))
  expect([...reached.bare].filter(isTestFramework)).toEqual([])
  expect(reached.bare).toContain('node:assert/strict')
})

it('writes the provider entry only as type re-exports and the one runtime re-export of the snapshot module', () => {
  const text = readFileSync(join(src, 'provider.ts'), 'utf8')
  const statements = exportStatements(join(src, 'provider.ts'))
  for (const statement of statements)
    expect(statement).toMatch(
      /^export type \{ [A-Za-z, ]+,? \} from '\.\/[a-z-]+\.ts'$|^export \{ isSealedSnapshot, packageEntryOf, sealEntries, sealSnapshot \} from '\.\/snapshot\.ts'$/,
    )
  const withoutComments = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '')
  const rest = statements.reduce(
    (left, statement) => left.replace(/\s+/g, ' ').replace(statement, ''),
    withoutComments.replace(/\s+/g, ' '),
  )
  expect(rest.replace(/[;\s]/g, '')).toBe('')
})

it('names on the provider entry exactly the types and values that the SPEC gives it', () => {
  expect(exportedNames(join(src, 'provider.ts'))).toEqual([
    'CatalogResolution',
    'PackageLocator',
    'ReadVerdict',
    'Reply',
    'Resolution',
    'SkillPackageSource',
    'SkillReadCheck',
    'SkillRef',
    'SkillResolution',
    'SnapshotDefect',
    'SourceFailure',
    'isSealedSnapshot',
    'packageEntryOf',
    'sealEntries',
    'sealSnapshot',
  ])
})

it('names on the root entry exactly the types and values that the SPEC gives it', () => {
  expect(exportedNames(join(src, 'index.ts'))).toEqual([
    'AssetVersion',
    'ByteRange',
    'Bytes',
    'CatalogEntry',
    'CatalogQuery',
    'CompatibilityHint',
    'DECLARATION_LIMITS',
    'DECLARATION_PATH',
    'DESCRIPTION_LIMIT',
    'DeclaredProjection',
    'EntryDigest',
    'GateFailure',
    'INSPECT_REJECTIONS',
    'InspectFailure',
    'InspectRejectionCode',
    'ListFailure',
    'MANIFEST_PATH',
    'ManifestValue',
    'MediaType',
    'PAGE_LIMIT',
    'PackageDigest',
    'PackageEntry',
    'PackagePath',
    'ParseFailure',
    'ParseInput',
    'PinFailure',
    'RankedDocument',
    'ReadContent',
    'ReadFailure',
    'ReadResult',
    'ReadTarget',
    'ResourceListing',
    'SKILL_ENTRY_SOURCES_POINT',
    'SKILL_NAME_LIMIT',
    'SKILL_PACKAGE_LIMITS',
    'SPECIFICATION_DESCRIPTION_LIMIT',
    'SafeReason',
    'SkillAccess',
    'SkillCatalog',
    'SkillDeclaration',
    'SkillDefinition',
    'SkillEntrySource',
    'SkillFailure',
    'SkillManifest',
    'SkillMaterialBasis',
    'SkillName',
    'SkillPackageSnapshot',
    'SkillSourceEntry',
    'SkillSourceFailure',
    'SkillSourceFile',
    'SkillSourceRead',
    'SkillSourceText',
    'SourceLayer',
    'StandIn',
    'UnsupportedWhat',
    'bodyOffsetOf',
    'computeDigest',
    'inferMediaType',
    'isAssetVersion',
    'isControlFile',
    'isPackageDigest',
    'isPackagePath',
    'isSafeReason',
    'isSkillDescription',
    'isSkillName',
    'isSkillSourcePrefix',
    'parseSkillPackage',
    'projectAssetBody',
    'sameCapability',
    'skillBodyContract',
    'skillCategoryDisplay',
    'toPackagePath',
  ])
})

const src = fileURLToPath(new URL('../src/', import.meta.url))

const SPECIFIER = /(?:\bfrom|\bimport\s*\(?)\s*(['"])([^'"]+)\1/g

const isTestFramework = (specifier: string): boolean =>
  /^(?:vitest|jest|mocha|@vitest\/)/.test(specifier)

function walk(entry: string): { files: Set<string>; bare: Set<string> } {
  const files = new Set<string>()
  const bare = new Set<string>()
  const pending = [entry]
  for (let file = pending.pop(); file !== undefined; file = pending.pop()) {
    if (files.has(file)) continue
    files.add(file)
    for (const match of readFileSync(file, 'utf8').matchAll(SPECIFIER)) {
      const specifier = match[2] ?? ''
      if (specifier.startsWith('.')) pending.push(join(dirname(file), specifier))
      else bare.add(specifier)
    }
  }
  return { files, bare }
}

function exportedNames(entry: string): string[] {
  const text = readFileSync(entry, 'utf8')
  const names: string[] = []
  for (const _star of text.matchAll(/export\s+(?:type\s+)?\*/g)) names.push('*')
  for (const block of text.matchAll(/export\s+(?:type\s+)?\{([^}]*)\}/g))
    for (const part of (block[1] ?? '').split(','))
      if (part.trim() !== '')
        names.push(
          part
            .trim()
            .replace(/^type\s+/, '')
            .split(/\s+as\s+/)
            .pop() ?? '',
        )
  return names.sort()
}

function exportStatements(entry: string): string[] {
  const text = readFileSync(entry, 'utf8')
  return [...text.matchAll(/export\b[^;]*?from\s*(['"])[^'"]+\1/g)].map(match =>
    match[0].replace(/\s+/g, ' '),
  )
}
