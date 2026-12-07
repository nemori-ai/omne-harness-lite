import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const member = fileURLToPath(new URL('..', import.meta.url))
/** What a core member of DRB may depend on: DRB itself, storage, Dynamis, Cordis and zod (DRB-18, the second principle of the spec). */
const ALLOWED = [
  '@deepseek-ai/cordis',
  '@omne-harness/drb',
  '@omne-harness/drb-contract',
  '@omne-harness/drb-cordis-contract',
  '@omne-harness/dynamis',
  '@omne-harness/dynamis-cordis',
  '@omne-harness/sql-contract',
  '@omne-harness/sqlite-provider',
  'zod',
]
const TOOLING = ['@omne-harness/drb-local', '@types/node', 'typescript', 'vitest']

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry =>
    entry.isDirectory() ? sources(join(dir, entry.name)) : [join(dir, entry.name)],
  )
}
const packageOf = (specifier: string): string =>
  specifier
    .split('/')
    .slice(0, specifier.startsWith('@') ? 2 : 1)
    .join('/')

describe('drb-local depends on DRB, storage, Dynamis and Cordis only', () => {
  it('in its manifest', () => {
    const manifest = JSON.parse(readFileSync(join(member, 'package.json'), 'utf8')) as {
      dependencies?: Record<string, string>
      devDependencies?: Record<string, string>
    }
    const declared = [
      ...Object.keys(manifest.dependencies ?? {}),
      ...Object.keys(manifest.devDependencies ?? {}),
    ]
    expect(declared.filter(name => !ALLOWED.includes(name) && !TOOLING.includes(name))).toEqual([])
  })

  it('in what its sources and tests import', () => {
    const self = fileURLToPath(import.meta.url)
    const files = [...sources(join(member, 'src')), ...sources(join(member, 'tests'))].filter(
      file => file !== self,
    )
    const imported = files.flatMap(file =>
      [...readFileSync(file, 'utf8').matchAll(/from '([^'.][^']*)'/gu)].map(match => match[1]!),
    )
    const outside = imported
      .filter(specifier => !specifier.startsWith('node:'))
      .map(packageOf)
      .filter(name => !ALLOWED.includes(name) && !TOOLING.includes(name))
    expect([...new Set(outside)]).toEqual([])
    expect(imported.length).toBeGreaterThan(20)
  })
})
