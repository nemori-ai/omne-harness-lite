import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, describe, expect, test } from 'vitest'
import {
  admitExternal,
  externalKit,
  loadExternal,
  type ExternalLoad,
} from '../src/external-rows.ts'
import members from '../src/contract-members.json' with { type: 'json' }
import type { RowId } from '../src/types.ts'

const plugin = { name: 'ext', apply() {} }
const OFFERED = new Map([
  ['protocolCalls', 'protocolCalls/1'],
  ['deploymentContributions', 'deploymentContributions/1'],
])

function loaded(over: Record<string, unknown> = {}): ExternalLoad {
  return {
    kind: 'loaded',
    declaration: {
      row: 'ext',
      provides: [],
      requires: { protocolCalls: 'protocolCalls/1' },
      ...over,
    },
    plugin,
  }
}

const admit = (load: ExternalLoad, over: Partial<Parameters<typeof admitExternal>[0]> = {}) =>
  admitExternal({
    id: 'ext' as RowId,
    load,
    offered: OFFERED,
    providers: new Map(OFFERED),
    provided: new Set(['media', 'protocolCalls', 'deploymentContributions']),
    ...over,
  })

const reasonOf = (admission: ReturnType<typeof admitExternal>): string =>
  admission.kind === 'refused' ? admission.reason : 'admitted'

describe('admitting an external row', () => {
  test('a row that passes every item is admitted with its declaration and plugin', () => {
    const admission = admit(loaded())
    expect(admission).toMatchObject({ kind: 'admitted', id: 'ext', plugin })
    expect(admission.kind === 'admitted' && admission.declaration.requires).toEqual({
      protocolCalls: 'protocolCalls/1',
    })
  })

  test.each([
    ['manifest-missing'],
    ['manifest-invalid'],
    ['file-missing'],
    ['entry-invalid'],
  ] as const)('a directory that does not load is refused as it was: %s', reason => {
    const admission = admit({ kind: 'refused', reason, detail: 'the reason the loader gave' })
    expect(admission).toEqual({
      kind: 'refused',
      id: 'ext',
      reason,
      detail: 'the reason the loader gave',
    })
  })

  test('a declaration for another row is refused', () => {
    expect(reasonOf(admit(loaded({ row: 'other' })))).toBe('row-mismatch')
  })

  test.each([['media'], ['principalIssuer'], ['dynamis']])(
    'a service not offered to external rows is refused: %s',
    key => {
      const admission = admit(loaded({ requires: { [key]: `${key}/1` } }))
      expect(admission).toMatchObject({ kind: 'refused', reason: 'not-for-external-rows' })
      expect(admission.kind === 'refused' && admission.detail).toContain(key)
    },
  )

  test('an offered service whose provider is not in this tree is refused as missing its contract', () => {
    const providers = new Map([['deploymentContributions', 'deploymentContributions/1']])
    expect(reasonOf(admit(loaded(), { providers }))).toBe('contract-missing')
  })

  test('a required contract the provider does not give is refused, naming both', () => {
    const admission = admit(loaded({ requires: { protocolCalls: 'protocolCalls/2' } }))
    expect(admission).toMatchObject({ kind: 'refused', reason: 'contract-mismatch' })
    expect(admission.kind === 'refused' && admission.detail).toMatch(
      /protocolCalls\/2.*protocolCalls\/1|protocolCalls\/1.*protocolCalls\/2/u,
    )
  })

  test('a service another row already provides is refused', () => {
    expect(reasonOf(admit(loaded({ provides: ['media'] })))).toBe('provides-conflict')
  })

  test('the items are judged in order: the first that fails is the outcome', () => {
    const everything = loaded({
      row: 'other',
      requires: { media: 'media/1' },
      provides: ['media'],
    })
    expect(reasonOf(admit(everything))).toBe('row-mismatch')
    const notOffered = loaded({ requires: { media: 'media/1' }, provides: ['media'] })
    expect(reasonOf(admit(notOffered))).toBe('not-for-external-rows')
    const mismatched = loaded({
      requires: { protocolCalls: 'protocolCalls/2' },
      provides: ['media'],
    })
    expect(reasonOf(admit(mismatched))).toBe('contract-mismatch')
  })
})

const roots: string[] = []
afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true })
})

function directoryWith(files: Record<string, string>, entry = 'row.mjs'): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'external-row-')))
  roots.push(root)
  const listed: Record<string, string> = {}
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(root, path, '..'), { recursive: true })
    writeFileSync(join(root, path), text)
    listed[path] = createHash('sha256').update(text).digest('hex')
  }
  writeFileSync(join(root, 'manifest.json'), JSON.stringify({ format: 1, entry, files: listed }))
  return root
}

const ROW_OK = `export function row() {
  return {
    declaration: { row: 'ext', provides: [], requires: { protocolCalls: 'protocolCalls/1' } },
    plugin: { name: 'ext', apply() {} },
  }
}`

describe('loading an external row from its directory', () => {
  const kit = externalKit(new Set(members))

  test('a directory whose entry gives a declaration and a plugin is loaded', async () => {
    const load = await loadExternal(directoryWith({ 'row.mjs': ROW_OK }), kit)
    expect(load).toMatchObject({
      kind: 'loaded',
      declaration: { row: 'ext', requires: { protocolCalls: 'protocolCalls/1' } },
    })
  })

  test('a directory without a manifest is refused as manifest-missing', async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'external-row-')))
    roots.push(root)
    expect(await loadExternal(root, kit)).toMatchObject({
      kind: 'refused',
      reason: 'manifest-missing',
    })
  })

  test('a manifest that names a file the directory lacks is refused as file-missing', async () => {
    const root = directoryWith({ 'row.mjs': ROW_OK })
    rmSync(join(root, 'row.mjs'))
    expect(await loadExternal(root, kit)).toMatchObject({ kind: 'refused', reason: 'file-missing' })
  })

  test.each([
    ['exports no row', 'export const other = 1'],
    ['row gives no declaration', 'export function row() { return { plugin: { apply() {} } } }'],
    [
      'row declares injects, which an external row does not write',
      `export function row() { return { declaration: { row: 'ext', provides: [], requires: {}, injects: [] }, plugin: { apply() {} } } }`,
    ],
    [
      'a contract name without a major',
      `export function row() { return { declaration: { row: 'ext', provides: [], requires: { protocolCalls: 'protocolCalls' } }, plugin: { apply() {} } } }`,
    ],
    ['row throws', 'export function row() { throw new Error("no") }'],
    [
      'row asks the kit for a package that is not a contract member',
      `export async function row(kit) { await kit.use('@omne-harness/assets'); return {} }`,
    ],
  ])('an entry that %s is refused as entry-invalid', async (_, text) => {
    const load = await loadExternal(directoryWith({ 'row.mjs': text }), kit)
    expect(load).toMatchObject({ kind: 'refused', reason: 'entry-invalid' })
  })
})

describe('the kit of an external row', () => {
  const kit = externalKit(new Set(members))

  test('gives a contract member the server depends on: the same package the process runs', async () => {
    const used = (await kit.use('@omne-harness/legal-identity')) as Record<string, unknown>
    const direct = (await import('@omne-harness/legal-identity')) as Record<string, unknown>
    expect(used['tenantCodec']).toBe(direct['tenantCodec'])
  })

  test.each([['@omne-harness/assets'], ['@omne-harness/dynamis'], ['zod'], ['node:fs']])(
    'refuses a package that is not a contract member: %s',
    async specifier => {
      await expect(kit.use(specifier)).rejects.toThrow(/not a contract member/u)
    },
  )

  test('has no shipped: an external row starts from nothing the release ships', () => {
    expect(Object.keys(kit)).toEqual(['use'])
  })
})

describe('the contract members the kit gives', () => {
  test('are the package names of the contract members in the delivery lines, sorted', () => {
    const script = fileURLToPath(new URL('../scripts/contract-members.mjs', import.meta.url))
    const check = spawnSync(process.execPath, [script, 'check'], { encoding: 'utf8' })
    expect(check.stderr).toBe('')
    expect(check.status).toBe(0)
    expect(members).toEqual([...members].sort())
  })

  test('are packages of the installation, never the server itself', () => {
    expect(members.every(name => name.startsWith('@omne-harness/'))).toBe(true)
    expect(members).not.toContain('@omne-harness/harness-server')
  })
})
