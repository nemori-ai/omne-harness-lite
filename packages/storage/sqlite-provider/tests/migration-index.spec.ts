import { createHash } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { constants, DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { SqlMaterialCatalog } from '@omne-harness/sql-contract'
import { SqlGateway, functionsStatementsCanCall, migrationDecision } from '../src/worker/ports.ts'
import {
  DOMAIN,
  buildMaterials,
  createProvider,
  digestOf,
  kindOf,
  makeWorkspace,
  registration,
  type Built,
  type Provider,
  type Workspace,
} from './support.ts'

let workspace: Workspace
let provider: Provider | null = null

beforeEach(async () => {
  workspace = await makeWorkspace()
})

afterEach(async () => {
  await provider?.control.close({ initiator: 'disposal' }).catch(() => undefined)
  provider = null
  await workspace.remove()
})

const INDEX_MIGRATION = `
export default {
  owner: 'ledger', id: '0001-base',
  up(port) {
    port.execute('create table t_ledger(id integer primary key autoincrement, note text not null)', [])
    port.execute('create index t_ledger_note_idx on t_ledger(note)', [])
  },
  verify(port) { port.execute('select count(*) from t_ledger', []); return { kind: 'verified' } },
}
`

async function withIndexMigration(): Promise<Built> {
  const base = await buildMaterials(workspace)
  const file = join(workspace.materialsDir, 'migration-ledger-index.mjs')
  await writeFile(file, INDEX_MIGRATION, 'utf8')
  const checksum = createHash('sha256').update(INDEX_MIGRATION, 'utf8').digest('hex')
  const moduleUrl = new URL(`file:///${file.replaceAll('\\', '/')}`).href
  const catalog: SqlMaterialCatalog = {
    ...base.catalog,
    migrations: base.catalog.migrations.map(item =>
      item.owner === 'ledger' ? { ...item, moduleUrl, checksum } : item,
    ),
  }
  return { catalog, files: base.files, digest: participants => digestOf(catalog, participants) }
}

describe('index creation in a migration', () => {
  it('succeeds: the domain registers and the index exists in the file', async () => {
    const built = await withIndexMigration()
    provider = await createProvider(workspace, built)
    const result = await provider.storage.registerCombination(registration(built))
    expect(kindOf(result)).toBe('registered')
    await provider.control.close({ initiator: 'disposal' })
    provider = null
    const file = join(
      workspace.storageRoot,
      'domains',
      `${Buffer.from(DOMAIN).toString('hex')}.sqlite`,
    )
    const db = new DatabaseSync(file, { readOnly: true, timeout: 5000 })
    try {
      expect(
        db
          .prepare("select name from sqlite_schema where type = 'index' and name = ?")
          .all('t_ledger_note_idx'),
      ).toHaveLength(1)
    } finally {
      db.close()
    }
  })
})

describe('REINDEX in a migration', () => {
  function gatewayOf(owned: readonly string[]): { gateway: SqlGateway; db: DatabaseSync } {
    const db = new DatabaseSync(':memory:')
    db.exec(
      'create table t_a(id integer primary key, v text); create table t_b(id integer primary key, v text);' +
        'create index t_b_v_idx on t_b(v)',
    )
    return {
      gateway: new SqlGateway(db, migrationDecision(owned, [], functionsStatementsCanCall(db))),
      db,
    }
  }

  it('denies REINDEX of an index or a table the owner does not own', () => {
    const { gateway, db } = gatewayOf(['t_a'])
    try {
      expect(() => gateway.execute('reindex t_b_v_idx', [])).toThrow()
      expect(() => gateway.execute('reindex t_b', [])).toThrow()
      expect(() => gateway.execute('create index t_b_other_idx on t_b(id)', [])).toThrow()
    } finally {
      gateway.close()
      db.close()
    }
  })

  it('allows the REINDEX raised by creating an index on an owned table', () => {
    const { gateway, db } = gatewayOf(['t_a'])
    try {
      expect(() => gateway.execute('create index t_a_v_idx on t_a(v)', [])).not.toThrow()
    } finally {
      gateway.close()
      db.close()
    }
  })
})

describe('ADD COLUMN in a migration', () => {
  function gatewayOf(owned: readonly string[]): { gateway: SqlGateway; db: DatabaseSync } {
    const db = new DatabaseSync(':memory:')
    db.exec(
      'create table t_a(id integer primary key, v text) strict; create table t_b(id integer primary key, v text) strict;' +
        "insert into t_a(v) values ('kept')",
    )
    return {
      gateway: new SqlGateway(db, migrationDecision(owned, [], functionsStatementsCanCall(db))),
      db,
    }
  }

  it('allows the quick check SQLite runs when a STRICT owned table gains a checked column', () => {
    const { gateway, db } = gatewayOf(['t_a'])
    try {
      gateway.execute('alter table t_a add column w text check(w is null or length(w) > 0)', [])
      expect(gateway.violated).toBe(false)
      expect(db.prepare('select v, w from t_a').all()).toEqual([{ v: 'kept', w: null }])
    } finally {
      gateway.close()
      db.close()
    }
  })

  // SQLite 3.55 began to call the first two; what it asks is put to the port, whichever version runs here.
  it.each(['sqlite_fail', 'sqlite_check_type', 'sqlite_of_a_later_version'])(
    'allows %s, which SQLite calls itself and a statement cannot',
    name => {
      const { gateway, db } = gatewayOf(['t_a'])
      try {
        expect(gateway.judge(constants.SQLITE_FUNCTION, null, name)).toBe(constants.SQLITE_OK)
        expect(() => gateway.execute(`select ${name}('no', 1)`, [])).toThrow(/no such function/u)
      } finally {
        gateway.close()
        db.close()
      }
    },
  )

  it('denies a function that is neither of its own list nor of SQLite itself', () => {
    const { gateway, db } = gatewayOf(['t_a'])
    try {
      expect(gateway.judge(constants.SQLITE_FUNCTION, null, 'of_an_extension')).toBe(
        constants.SQLITE_DENY,
      )
    } finally {
      gateway.close()
      db.close()
    }
  })

  // Each on its own gateway: a refused statement closes the port, and every later one would throw for that.
  it.each([
    ['a read of a table it neither owns nor requires', 'select v from t_b'],
    ['another pragma on an owned table', 'pragma table_info(t_a)'],
    ['the quick check of a table it does not own', 'pragma quick_check(t_b)'],
    ['the quick check of the whole file', 'pragma quick_check'],
    ['the quick check read as a table', "select * from pragma_quick_check('t_b')"],
    ['a column added to a table it does not own', 'alter table t_b add column w text'],
    ['a function of SQLite a statement can call', 'select sqlite_version()'],
    ['an owned table renamed', 'alter table t_a rename to t_c'],
    ['a column of an owned table dropped', 'alter table t_a drop column v'],
  ])('denies %s', (_, sql) => {
    const { gateway, db } = gatewayOf(['t_a'])
    try {
      expect(() => gateway.execute(sql, [])).toThrow(/not authorized|is prohibited/u)
      expect(gateway.violated).toBe(true)
    } finally {
      gateway.close()
      db.close()
    }
  })
})
