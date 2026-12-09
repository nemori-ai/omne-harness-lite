import { createHash, randomUUID } from 'node:crypto'
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { expect, it } from 'vitest'
import {
  combinationManifest,
  manifestDigest,
  type SqlMaterialCatalog,
} from '@omne-harness/sql-contract'
import { createSqliteStorage } from '@omne-harness/sqlite-provider'
import { governanceSqlMaterials } from '@omne-harness/governance-local'
import relations, { GOVERNANCE_TABLES } from '../src/migration.ts'
import leases from '../src/lease-migration.ts'
import { config } from './config.ts'
import { databasePort, definition, member, scope, support } from './database.ts'

const lease = (db: DatabaseSync, id: string, definitionKey: string, operation: string) =>
  db
    .prepare(
      "INSERT INTO gc_contribution VALUES ('scope', ?, 'contributor', 'generation', 'epoch', 'registrar', ?, 'active', ?)",
    )
    .run(id, definitionKey, operation)
const rowsOf = (db: DatabaseSync) =>
  ['gc_contribution', 'gc_member', 'gc_member_target'].map(table =>
    db.prepare(`SELECT * FROM ${table} ORDER BY registration_id`).all(),
  )

it('keeps every lease, member and target through the rebuild, and then lets one operation hold a lease for each definition, not two for one', () => {
  const db = new DatabaseSync(':memory:')
  db.exec('PRAGMA foreign_keys = ON')
  const port = databasePort(db)
  relations.up(port)
  scope(db)
  definition(db)
  definition(db, 'next', '2')
  lease(db, 'left', 'definition', 'operation')
  lease(db, 'other', 'definition', 'another')
  member(db, 'left')
  support(db, 'left', 'a')
  expect(() => lease(db, 'right', 'next', 'operation')).toThrow(/UNIQUE constraint/)
  const before = rowsOf(db)
  db.exec('BEGIN')
  leases.up(port)
  expect(leases.verify(port)).toEqual({ kind: 'verified' })
  db.exec('COMMIT')
  expect(rowsOf(db)).toEqual(before)
  expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([])
  lease(db, 'right', 'next', 'operation')
  expect(() => lease(db, 'third', 'next', 'operation')).toThrow(/UNIQUE constraint/)
  expect(() => lease(db, 'left', 'next', 'fresh')).toThrow(/UNIQUE constraint/)
  expect(() =>
    db.prepare("DELETE FROM gc_contribution WHERE registration_id='left'").run(),
  ).toThrow(/FOREIGN KEY constraint/)
  expect(
    db
      .prepare(
        "SELECT registration_id FROM gc_contribution INDEXED BY gc_contribution_current WHERE scope_key='scope' AND epoch='epoch' AND state='active' ORDER BY definition_key, registration_id",
      )
      .all()
      .map(row => row.registration_id),
  ).toEqual(['left', 'other', 'right'])
  db.close()
})

it('says the rebuild failed when a member is left without its lease', () => {
  const db = new DatabaseSync(':memory:', { enableForeignKeyConstraints: false })
  const port = databasePort(db)
  relations.up(port)
  leases.up(port)
  expect(leases.verify(port)).toEqual({ kind: 'verified' })
  db.prepare("INSERT INTO gc_member VALUES ('scope', 'orphan', 'definition', 'epoch')").run()
  expect(leases.verify(port)).toEqual({
    kind: 'failed',
    diagnostic: 'a governance member has no lease after the rebuild',
  })
  db.close()
})

it('upgrades, through the real Worker, a domain an earlier build left with rows in it', async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'governance-leases-')))
  const url = new URL('./lease-migration-writer.mjs', import.meta.url)
  const all = governanceSqlMaterials().migrations
  const domain = {
    scope: { kind: 'tenant' as const, tenant: 'tenant-a' },
    transactionDomain: 'governance-leases',
  }
  const participants = ['governance.activation']
  async function opened(migrations: SqlMaterialCatalog['migrations'], version: string) {
    const materials: SqlMaterialCatalog = {
      catalogProtocol: 'sql-catalog/1',
      participants: [
        {
          participant: 'governance.activation',
          protocol: 'fixture-governance-leases/1',
          moduleUrl: url.href,
          codeDigest: createHash('sha256').update(readFileSync(url)).digest('hex'),
          ownedTables: GOVERNANCE_TABLES,
          readTables: [],
          requiresFacts: [],
          providesFacts: [],
          allowedFunctions: [],
          grouping: 'groupable',
        },
      ],
      migrations,
      readHandlers: [],
      declaredCombinations: { tenant: null, system: null },
    }
    const manifest = combinationManifest({ catalog: materials, participants })
    if (manifest.kind !== 'manifest') throw new Error(JSON.stringify(manifest))
    const made = await createSqliteStorage({
      config: config(root),
      materials,
      closeLeases: { admit: () => ({}), release() {} },
    })
    if (made.kind !== 'created') throw new Error(JSON.stringify(made))
    const combination = {
      ...domain,
      combinationVersion: version,
      manifestDigest: manifestDigest(manifest.manifest),
      participants,
    }
    expect(await made.storage.registerCombination(combination)).toMatchObject({
      kind: 'registered',
    })
    return {
      digest: combination.manifestDigest,
      commit: (facts: Record<string, string>) =>
        made.storage.commit({
          identity: {
            ...domain,
            operation: 'fixture.leases',
            protocolVersion: '2',
            operationKey: randomUUID(),
          },
          combinationVersion: combination.combinationVersion,
          manifestDigest: combination.manifestDigest,
          commands: [{ participant: 'governance.activation', facts }],
        }),
      close: () => made.control.close({ initiator: 'disposal' }),
    }
  }
  const responded = (response: unknown) => ({
    kind: 'committed',
    responses: [{ reply: { response } }],
  })
  try {
    const earlier = await opened(
      all.filter(item => item.id === 'governance-relations-1'),
      'fixture/1',
    )
    expect(await earlier.commit({ step: 'seed' })).toMatchObject(
      responded({ leases: ['left'], members: ['left'], targets: ['left'] }),
    )
    expect(await earlier.commit({ step: 'probe', definition: 'second' })).not.toMatchObject({
      kind: 'committed',
    })
    await earlier.close()
    const current = await opened(all, 'fixture/2')
    expect(current.digest).not.toBe(earlier.digest)
    expect(await current.commit({ step: 'read' })).toMatchObject(
      responded({ leases: ['left'], members: ['left'], targets: ['left'] }),
    )
    expect(await current.commit({ step: 'probe', definition: 'second' })).toMatchObject(
      responded({ leases: ['left', 'right'], members: ['left'], targets: ['left'] }),
    )
    await current.close()
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
