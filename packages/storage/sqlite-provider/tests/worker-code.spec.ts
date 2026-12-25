import { createHash } from 'node:crypto'
import { copyFile, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build } from 'esbuild'
import { afterAll, describe, expect, it } from 'vitest'
import type { SqlMaterialCatalog, WorkerCode } from '@omne-harness/sql-contract'
import { runSqlStorageConformance } from '@omne-harness/sql-contract/testing'
import { createSqliteStorage } from '../src/index.ts'
import { workerEntrySource, workerModules } from '../src/worker-code.ts'
import { buildReadMaterials, readRequest } from './read-support.ts'
import {
  BOTH,
  buildMaterials,
  commitRequest,
  defaultConfig,
  digestOf,
  leases,
  makeWorkspace,
  registration,
  type Built,
  type Workspace,
} from './support.ts'

const roots: string[] = []

afterAll(async () => {
  for (const root of roots) await rm(root, { recursive: true, force: true })
})

async function folder(): Promise<string> {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'sqlite-worker-code-')))
  roots.push(root)
  return root
}

async function builtOf(
  catalog: SqlMaterialCatalog,
  without: readonly string[] = [],
): Promise<WorkerCode> {
  const outfile = join(await folder(), 'storage-worker.mjs')
  const files = new Map(
    [...workerModules(catalog)].filter(([, file]) => !without.some(name => file.includes(name))),
  )
  await build({
    stdin: { contents: workerEntrySource(files), resolveDir: '/', loader: 'js' },
    bundle: true,
    platform: 'node',
    format: 'esm',
    conditions: ['source'],
    outfile,
    logLevel: 'silent',
  })
  const digest = createHash('sha256')
    .update(await readFile(outfile))
    .digest('hex')
  return { moduleUrl: pathToFileURL(outfile).href, digest }
}

async function opened(workspace: Workspace, materials: SqlMaterialCatalog) {
  const created = await createSqliteStorage({
    config: defaultConfig(workspace.storageRoot),
    materials,
    closeLeases: leases,
  })
  if (created.kind !== 'created') throw new Error(created.problems.join('; '))
  return created
}

async function materialsIn(): Promise<Readonly<{ workspace: Workspace; built: Built }>> {
  const workspace = await makeWorkspace()
  roots.push(workspace.root)
  return { workspace, built: await buildMaterials(workspace) }
}

describe('storage threads that run one built file', () => {
  it('pass the contract suite', async () => {
    await runSqlStorageConformance({
      durability: 'process',
      async create({ materials }) {
        const created = await createSqliteStorage({
          config: defaultConfig(join(await folder(), 'storage')),
          materials: { ...materials, workerCode: await builtOf(materials) },
          closeLeases: leases,
        })
        if (created.kind !== 'created') throw new Error(created.problems.join('; '))
        return created
      },
    })
  }, 120_000)

  it.each([
    { from: 'the built file', withCode: true, answers: 'registered' },
    { from: 'the module files', withCode: false, answers: 'rejected_before_accept' },
  ])(
    'run the modules of $from: with the module files gone a registration is $answers',
    async ({ withCode, answers }) => {
      const { workspace, built } = await materialsIn()
      const code = withCode ? { workerCode: await builtOf(built.catalog) } : {}
      const { storage, control } = await opened(workspace, { ...built.catalog, ...code })
      for (const file of Object.values(built.files)) await rm(file)
      expect((await storage.registerCombination(registration(built))).kind).toBe(answers)
      await control.close({ initiator: 'disposal' })
    },
  )

  it('read on a thread of their own: a read of a committed domain is answered with the handler file gone', async () => {
    const workspace = await makeWorkspace()
    roots.push(workspace.root)
    const built = await buildReadMaterials(workspace)
    const workerCode = await builtOf(built.catalog)
    const { storage, control } = await opened(workspace, { ...built.catalog, workerCode })
    await storage.registerCombination(registration(built))
    expect((await storage.commit(commitRequest(built))).kind).toBe('committed')
    for (const { moduleUrl } of built.catalog.readHandlers) await rm(fileURLToPath(moduleUrl))
    expect(await storage.read(readRequest('rows', { limit: 5 }))).toMatchObject({
      kind: 'read',
      output: { count: 1 },
    })
    await control.close({ initiator: 'disposal' })
  })

  it('load from its file a module that was not built in', async () => {
    const { workspace, built } = await materialsIn()
    const workerCode = await builtOf(built.catalog, ['participant-ledger'])
    const { storage, control } = await opened(workspace, { ...built.catalog, workerCode })
    expect((await storage.registerCombination(registration(built))).kind).toBe('registered')
    const answer = await storage.commit(commitRequest(built))
    expect(answer.kind).toBe('committed')
    await control.close({ initiator: 'disposal' })
  })

  it('are refused when the built file is not the one the catalogue names', async () => {
    const { workspace, built } = await materialsIn()
    const workerCode = await builtOf(built.catalog)
    const file = fileURLToPath(workerCode.moduleUrl)
    await writeFile(file, `${await readFile(file, 'utf8')}\n`)
    expect(
      await createSqliteStorage({
        config: defaultConfig(workspace.storageRoot),
        materials: { ...built.catalog, workerCode },
        closeLeases: leases,
      }),
    ).toEqual({
      kind: 'rejected',
      reason: 'material_invalid',
      problems: ['material_digest_mismatch: worker code'],
    })
  })

  it('leave the manifest as it is', async () => {
    const { built } = await materialsIn()
    const workerCode = { moduleUrl: 'file:///built.mjs', digest: '0'.repeat(64) }
    expect(digestOf({ ...built.catalog, workerCode }, BOTH)).toBe(digestOf(built.catalog, BOTH))
  })

  it('hold a file once for each thing it is told in its address, and leave out a second file with the same bytes and one told where others are', async () => {
    const { catalog } = (await materialsIn()).built
    const [first, ...rest] = catalog.participants
    if (first === undefined) throw new Error('no participant')
    const twin = join(await folder(), 'twin.mjs')
    await copyFile(fileURLToPath(first.moduleUrl), twin)
    const heldWith = (...moduleUrls: string[]) =>
      [
        ...workerModules({
          ...catalog,
          participants: [...rest, ...moduleUrls.map(moduleUrl => ({ ...first, moduleUrl }))],
        }),
      ].filter(([key]) => key.startsWith(first.codeDigest))
    const file = fileURLToPath(first.moduleUrl)
    const plain = [first.codeDigest, file]
    const told = [`${first.codeDigest}?phase=ready`, `${file}?phase=ready`]
    const { href } = pathToFileURL(twin)
    expect(heldWith(first.moduleUrl)).toEqual([plain])
    expect(heldWith(first.moduleUrl, `${first.moduleUrl}?phase=ready`)).toEqual([plain, told])
    expect(heldWith(first.moduleUrl, href)).toEqual([])
    expect(heldWith(`${first.moduleUrl}?beside=${encodeURIComponent(href)}`)).toEqual([])
    expect(heldWith(`${first.moduleUrl}?phase=ready`, href)).toEqual([
      told,
      [first.codeDigest, twin],
    ])
  })
})
