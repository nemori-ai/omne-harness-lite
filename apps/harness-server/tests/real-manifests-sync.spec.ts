import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, test } from 'vitest'
import * as cordisExports from '../src/cordis.ts'
import { STUB_EXPORT, serveProfile } from '../src/profile.ts'
import { rowDeclarationOf, type RowDeclaration } from '../src/row.ts'
import type { RowId, RowManifest } from '../src/types.ts'
import { AA_FIXTURE_ROWS } from './fixtures/serve/index.ts'

const KNOWN_GAPS: Readonly<
  Record<string, Readonly<{ patch: string; manifest: Partial<RowManifest> }>>
> = {}

// A variant export stands in for one row id on another transport; it names what it really injects.
const VARIANT_EXPORTS: Readonly<Record<string, Partial<RowManifest>>> = {
  serviceStorageRow: { injects: [], phase: null },
}

const profile = serveProfile()

function sorted(names: readonly string[]): string[] {
  return [...names].sort()
}

function comparable(manifest: RowManifest) {
  return {
    provides: sorted(manifest.provides),
    injects: sorted(manifest.injects),
    phase: manifest.phase,
    sameProviderGroup: manifest.sameProviderGroup,
  }
}

function expectedFor(row: RowId, withGap: boolean): ReturnType<typeof comparable> {
  const table = profile.stubManifests.get(row)
  if (table === undefined) throw new Error(`row "${row}" is not in the stubs table`)
  const gap = withGap ? KNOWN_GAPS[row] : undefined
  return comparable(gap === undefined ? table : { ...table, ...gap.manifest })
}

function checkDeclared(
  exportName: string,
  plugin: unknown,
  withGap: boolean,
  variant?: Partial<RowManifest>,
): RowDeclaration {
  const declaration = rowDeclarationOf(plugin)
  expect(declaration, `export "${exportName}" carries no declaration`).toBeDefined()
  if (declaration === undefined) throw new Error('unreachable')
  const expected = expectedFor(declaration.row, withGap)
  expect(
    comparable(declaration.manifest),
    `row "${declaration.row}" (export ${exportName})`,
  ).toEqual(variant === undefined ? expected : { ...expected, ...variant })
  return declaration
}

describe('real-manifests-sync', () => {
  test('every export of ./cordis except the stub is a declared row equal to its table row', () => {
    for (const [name, plugin] of Object.entries(cordisExports)) {
      if (name === STUB_EXPORT) continue
      checkDeclared(name, plugin, true, VARIANT_EXPORTS[name])
    }
  })

  test('every fixture row with an AA row id equals its table row', () => {
    for (const [name, plugin] of Object.entries(AA_FIXTURE_ROWS)) {
      const declaration = checkDeclared(name, plugin, false)
      expect(profile.stubManifests.has(declaration.row)).toBe(true)
    }
  })

  test('the known gaps name rows of the table and a patch each', () => {
    for (const [row, gap] of Object.entries(KNOWN_GAPS)) {
      expect(profile.stubManifests.has(row as RowId), row).toBe(true)
      expect(gap.patch).toMatch(/^(?:AAP-\d+|R2-D41（Reduce 收件时改装配页、aa-rows、stubs）)$/)
    }
  })

  test('no name of serve mode carries the s0. prefix, in the table, the trusted table or any declaration', () => {
    const names: string[] = []
    for (const manifest of profile.stubManifests.values()) {
      names.push(...manifest.provides, ...manifest.injects)
    }
    for (const visible of profile.visibility.values()) names.push(...visible)
    for (const plugin of [...Object.values(cordisExports), ...Object.values(AA_FIXTURE_ROWS)]) {
      const declaration = rowDeclarationOf(plugin)
      if (declaration !== undefined)
        names.push(...declaration.manifest.provides, ...declaration.manifest.injects)
    }
    expect(names.filter(name => name.startsWith('s0.'))).toEqual([])
  })

  test('the table no longer lists agentHost as a provided name', () => {
    const provided = [...profile.stubManifests.values()].flatMap(m => m.provides)
    expect(provided).not.toContain('agentHost')
    expect(profile.stubManifests.get('agent-host' as RowId)?.provides).toContain(
      'agentPublicationAuthority',
    )
  })
})

function releaseFiles(): string[] {
  const root = fileURLToPath(new URL('..', import.meta.url))
  const files: string[] = []
  const walk = (dir: string) => {
    for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) walk(path)
      else files.push(path)
    }
  }
  walk('src')
  walk('config')
  return files.map(path => join(root, path))
}

describe('窄采用来源的替身已删除', () => {
  test('发行树（src、config）里不再出现采用来源缺件的三个字面量', () => {
    const literals = ['adopted-facts-absent', 'adopted-absent', 'B1-GAP-ADOPTED-REQUEST-SOURCE']
    const files = releaseFiles()
    expect(files.length).toBeGreaterThan(0)
    const hits = files.flatMap(file => {
      const text = readFileSync(file, 'utf8')
      return literals
        .filter(literal => text.includes(literal))
        .map(literal => `${file}: ${literal}`)
    })
    expect(hits).toEqual([])
  })
})
