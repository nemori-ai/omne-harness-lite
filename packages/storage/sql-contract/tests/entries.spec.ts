import { readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/sql-contract')
const workerEntry = await import('@omne-harness/sql-contract/worker')
const cordisEntry = await import('@omne-harness/sql-contract/cordis')
const registerEntry = await import('@omne-harness/sql-contract/register')
const testingEntry = await import('@omne-harness/sql-contract/testing')

const here = dirname(fileURLToPath(import.meta.url))
const packageRoot = resolve(here, '..')
const src = join(packageRoot, 'src')

function sourceFiles(directory: string): string[] {
  return readdirSync(directory).flatMap(name => {
    const path = join(directory, name)
    if (statSync(path).isDirectory()) return sourceFiles(path)
    return path.endsWith('.ts') ? [path] : []
  })
}

function specifiers(file: string): string[] {
  const text = readFileSync(file, 'utf8')
  return [...text.matchAll(/(?:from|import\()\s*['"]([^'"]+)['"]/g)].map(m => m[1] ?? '')
}

function closure(entry: string): { files: Set<string>; external: Set<string> } {
  const files = new Set<string>()
  const external = new Set<string>()
  const pending = [entry]
  for (let file = pending.pop(); file !== undefined; file = pending.pop()) {
    if (files.has(file)) continue
    files.add(file)
    for (const specifier of specifiers(file)) {
      if (specifier.startsWith('.')) pending.push(resolve(dirname(file), specifier))
      else external.add(specifier)
    }
  }
  return { files, external }
}

describe('runtime exports of the entries', () => {
  it('the root exports the pure functions and nothing else', () => {
    const root = rootEntry
    expect(Object.keys(root).sort()).toEqual([
      'combinationManifest',
      'commandTextBytes',
      'commitAnswer',
      'commitRejectionNature',
      'inputDigestV2',
      'inputDigestV2Written',
      'isOwnerDomain',
      'manifestDigest',
      'noticeIsNewer',
      'readAnswer',
      'readUnavailableNature',
      'registerRejectionNature',
      'requestIsRefused',
      'sessionDomainOf',
      'slotDomainOf',
      'soleReply',
      'textChunks',
    ])
  })

  it('the worker entry exports the text pack pair and nothing else', () => {
    const worker = workerEntry
    expect(Object.keys(worker).sort()).toEqual(['packText', 'unpackText'])
  })

  it('the cordis entry exports the seven services and their keys', () => {
    const cordis = cordisEntry
    expect(Object.keys(cordis).sort()).toEqual([
      'SessionDomainLookupService',
      'SlotDomainLookupService',
      'StorageHostService',
      'StorageService',
      'StorageSyncService',
      'TenantDomainLookupService',
      'TenantDomainsService',
      'sessionDomainLookupKey',
      'slotDomainLookupKey',
      'storageHostKey',
      'storageKey',
      'storageSyncKey',
      'tenantDomainLookupKey',
      'tenantDomainsKey',
    ])
  })

  it('the register entry exports the asking of a registration and nothing else', () => {
    const register = registerEntry
    expect(Object.keys(register).sort()).toEqual([
      'REGISTER_ASKS',
      'registerKnown',
      'registrationText',
    ])
  })

  it('the testing entry exports the doubles and the suites', () => {
    const testing = testingEntry
    expect(Object.keys(testing).sort()).toEqual([
      'COMMIT_REJECT_REASONS',
      'UNWRITTEN_COMMITS',
      'createMemorySqlStorage',
      'createMemoryTenantDomainLookup',
      'faultySqlStorage',
      'refusedCommit',
      'runSqlStorageConformance',
      'runTenantDomainLookupConformance',
      'unavailableRead',
      'unknownCommit',
    ])
  })
})

describe('the package manifest', () => {
  const manifest = JSON.parse(readFileSync(join(packageRoot, 'package.json'), 'utf8')) as {
    exports: Record<string, unknown>
    dependencies: Record<string, string>
  }

  it('declares exactly the five entries', () => {
    expect(Object.keys(manifest.exports)).toEqual([
      '.',
      './worker',
      './cordis',
      './register',
      './testing',
    ])
  })

  it('depends on Cordis only through the catalog and on no other member', () => {
    expect(manifest.dependencies).toEqual({ '@deepseek-ai/cordis': 'catalog:' })
  })
})

describe('Cordis-free entries', () => {
  it.each([
    ['root', 'index.ts'],
    ['worker', 'worker.ts'],
    ['register', 'register-known.ts'],
  ])('the %s entry reaches no Cordis module', (_name, entry) => {
    const { files, external } = closure(join(src, entry))
    expect([...external].filter(name => name.includes('cordis'))).toEqual([])
    expect([...files].filter(file => file.endsWith('cordis.ts'))).toEqual([])
  })

  it('the root reaches no module of the testing entry', () => {
    const { files } = closure(join(src, 'index.ts'))
    expect([...files].filter(file => file.includes('testing'))).toEqual([])
  })
})

describe('forbidden service names', () => {
  const forbidden = [['sql', 'Storage'].join(''), ['Sql', 'Storage', 'Service'].join('')]

  it('no source file uses the forbidden key or definition name', () => {
    for (const file of sourceFiles(src)) {
      const text = readFileSync(file, 'utf8')
      for (const name of forbidden) {
        expect(text.includes(name), `${file} contains ${name}`).toBe(false)
      }
    }
  })

  it('the cordis entry has no export under a forbidden name', () => {
    const cordis = cordisEntry
    for (const name of forbidden) expect(name in cordis).toBe(false)
  })
})
