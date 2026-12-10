import { spawnSync } from 'node:child_process'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, describe, expect, test } from 'vitest'
import {
  admitExternal,
  admitExternalRows,
  externalKit,
  loadExternal,
  offeredBy,
  type ExternalLoad,
} from '../src/external-rows.ts'
import type { RowSpec } from '../src/loader.ts'
import members from '../src/contract-members.json' with { type: 'json' }
import { externalRowDirectory } from './support/external-row.ts'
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

const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'external-rows-')))
afterAll(() => rmSync(scratch, { recursive: true, force: true }))

const directoryWith = (files: Record<string, string>): string =>
  externalRowDirectory(scratch, files)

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
    const root = realpathSync(mkdtempSync(join(scratch, 'external-row-')))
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
    ['throws when it is imported', 'throw new Error("at import")'],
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

  test.each(members.map(name => [name]))(
    'gives every one it promises: the server depends on %s',
    async name => {
      await expect(externalKit(new Set(members)).use(name)).resolves.toBeTypeOf('object')
    },
  )

  test('are packages of the installation, never the server itself', () => {
    expect(members.every(name => name.startsWith('@omne-harness/'))).toBe(true)
    expect(members).not.toContain('@omne-harness/harness-server')
  })
})

describe('the external rows of one start', () => {
  const kit = externalKit(new Set(members))
  const rowOf = (id: string, provides: readonly string[] = []) => `export function row() {
  return {
    declaration: { row: '${id}', provides: ${JSON.stringify(provides)}, requires: { protocolCalls: 'protocolCalls/1' } },
    plugin: { name: '${id}', apply() {} },
  }
}`
  const official = (
    id: string,
    provides: readonly string[],
    contracts: Record<string, string> = {},
  ): RowSpec =>
    ({
      row: { id, plugin: id, config: {}, source: 'distribution' },
      manifest: { provides, injects: [], phase: null, sameProviderGroup: null },
      plugin: { apply() {} },
      contracts,
    }) as unknown as RowSpec
  const directory = (id: string, root: string) =>
    ({ id: id as RowId, directory: root, config: {}, source: 'operator' }) as const

  test('the services offered are those a release row offers under its contract name', () => {
    expect(
      offeredBy([
        { forExternalRows: ['protocolCalls'], contracts: { protocolCalls: 'protocolCalls/1' } },
        { contracts: { media: 'media/1' } },
        { forExternalRows: ['deploymentContributions'], contracts: {} },
      ]),
    ).toEqual(new Map([['protocolCalls', 'protocolCalls/1']]))
  })

  test('each row is judged in the order of the tree against the rows of this start; one admitted takes its names first', async () => {
    const entry = official('server-entry', ['protocolCalls'], { protocolCalls: 'protocolCalls/1' })
    const admissions = await admitExternalRows(
      [
        directory('ext-a', directoryWith({ 'row.mjs': rowOf('ext-a', ['shared']) })),
        directory('ext-b', directoryWith({ 'row.mjs': rowOf('ext-b', ['shared']) })),
        directory('ext-c', directoryWith({ 'row.mjs': rowOf('ext-c', ['media']) })),
      ],
      [entry, official('media', ['media'])],
      OFFERED,
      kit,
    )
    expect(admissions.map(reasonOf)).toEqual(['admitted', 'provides-conflict', 'provides-conflict'])
  })

  test('a row whose offered provider is not in this start is refused as missing its contract', async () => {
    const admissions = await admitExternalRows(
      [directory('ext', directoryWith({ 'row.mjs': rowOf('ext') }))],
      [official('media', ['media'])],
      OFFERED,
      kit,
    )
    expect(admissions.map(reasonOf)).toEqual(['contract-missing'])
  })
})
