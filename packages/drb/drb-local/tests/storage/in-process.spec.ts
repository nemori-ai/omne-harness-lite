import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import { storeConformance } from '@omne-harness/drb/testing'
import { marksIn, type DrbId } from '@omne-harness/drb-contract'
import {
  aroundOf,
  HOLDERS,
  IN_USE,
  listOf,
  listStatement,
  ONLY_FOR,
  sqlTxn,
  unnamedStatement,
  USED_IN,
} from '../../src/storage/facts.ts'
import migration from '../../src/storage/migration.ts'
import holders from '../../src/storage/migration-holders.ts'
import onlyFor from '../../src/storage/migration-only-for.ts'
import { TABLES } from '../../src/storage/schema.ts'
import { createInProcessStore, portOf } from './in-process.ts'

describe('the SQL scripts and reads conform to the repository contract, in the test process', () => {
  it.each(storeConformance)('$name', async conformance => {
    await expect(conformance.run(async () => createInProcessStore())).resolves.toBeUndefined()
  })
})

const planOf = (db: DatabaseSync, { sql, params }: ReturnType<typeof listStatement>) =>
  db
    .prepare(`EXPLAIN QUERY PLAN ${sql}`)
    .all(...(params as never[]))
    .map(row => (row as { detail: string }).detail)
    .join('\n')

describe('the migration', () => {
  it('creates every table it declares and verifies them', () => {
    const db = new DatabaseSync(':memory:')
    migration.up(portOf(db))
    expect(migration.verify(portOf(db))).toEqual({ kind: 'verified' })
    const names = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
      .all()
      .map(row => (row as { name: string }).name)
    expect(names).toEqual([...TABLES].sort())
  })

  it('does not verify a database that lacks a table', () => {
    const db = new DatabaseSync(':memory:')
    migration.up(portOf(db))
    db.exec('DROP TABLE drb_outbox')
    expect(() => migration.verify(portOf(db))).toThrow(/drb_outbox/)
  })

  it('lists the DRBs of a state by the index on state and time, not by a scan of the table', () => {
    const db = new DatabaseSync(':memory:')
    migration.up(portOf(db))
    onlyFor.up(portOf(db))
    const query = { state: 'open', text: 'spring campaign', limit: 10 } as const
    expect(planOf(db, listStatement(query))).toMatch(/USING INDEX drb_drbs_state/)
    const all = listStatement({ ...query, unnamed: true })
    expect(planOf(db, all)).toMatch(/USING INDEX drb_drbs_state/)
  })

  it('finds the DRBs only for one consumer, and counts all of those, by their own index', () => {
    const db = new DatabaseSync(':memory:')
    migration.up(portOf(db))
    onlyFor.up(portOf(db))
    expect(onlyFor.verify(portOf(db))).toEqual({ kind: 'verified' })
    const one = { sql: ONLY_FOR, params: ['session-1'] }
    expect(planOf(db, one)).toMatch(/USING INDEX drb_drbs_only_for \(state=\? AND only_for=\?\)/)
    const count = unnamedStatement({ state: 'open', text: 'spring', limit: 10 })
    expect(planOf(db, count)).toMatch(/USING INDEX drb_drbs_only_for/)
    db.exec('DROP INDEX drb_drbs_only_for')
    expect(onlyFor.verify(portOf(db))).toMatchObject({ kind: 'failed' })
  })

  it('says which DRB holds which of those stored before it, and finds the holders of one, and the ones in use, by index', () => {
    const db = new DatabaseSync(':memory:')
    migration.up(portOf(db))
    onlyFor.up(portOf(db))
    const [INNER, OUTER] = ['drb_00000001', 'drb_00000002'] as const
    const role = { name: 'part', purpose: '' }
    const by = { kind: 'person', principal: 'p1' }
    const at = '2026-11-30T09:00:00.000Z'
    const put = db.prepare(
      "INSERT INTO drb_drbs (id, state, updated_at, hay, record) VALUES (?, 'open', ?, '', ?)",
    )
    const held = { ref: { kind: 'drb', identity: INNER }, role }
    for (const [id, members] of [
      [INNER, []],
      [
        OUTER,
        [
          { id: 'm1', ...held },
          { id: 'm2', ...held },
        ],
      ],
    ] as const) {
      const sleep = { kind: 'never', reason: '' }
      const definition = { revision: 1, title: id, purpose: '', scope: '', members, sleep }
      const life = { state: 'open', sleep: 'awake' }
      const times = { createdAt: at, updatedAt: at }
      const row = { id, tenant: 't1', definition, minted: 2, createdBy: by, derivedFrom: null }
      put.run(id, at, JSON.stringify({ ...row, life, ...times }))
    }
    holders.up(portOf(db))
    expect(holders.verify(portOf(db))).toEqual({ kind: 'verified' })
    expect(aroundOf(portOf(db), [INNER as DrbId]).map(drb => drb.id)).toEqual([INNER, OUTER])
    const plan = (sql: string, params: (string | number)[]) => planOf(db, { sql, params })
    expect(plan(HOLDERS, [INNER]).split('\n')).toEqual([
      expect.stringMatching(/^SEARCH h USING PRIMARY KEY \(inner=\?\)/),
      expect.stringMatching(/^SEARCH d USING INDEX .*\(id=\?\)/),
      expect.stringMatching(/ORDER BY/),
    ])
    expect(plan(IN_USE, ['', 9])).toMatch(/USING INDEX drb_drbs_in_use \(id>\?\)/)
    expect(plan(USED_IN, ['', OUTER])).not.toMatch(/SCAN/)
    db.exec('DROP INDEX drb_drbs_in_use')
    expect(holders.verify(portOf(db))).toMatchObject({ kind: 'failed' })
  })

  it('reads what a run adopted before directories were told by name: as a row of that version has it', () => {
    const db = new DatabaseSync(':memory:')
    migration.up(portOf(db))
    const DRB = 'drb_fqda6arx9ho02ir20k95y5z89a'
    const shop = { read: '/w/shop', write: '/w/shop' }
    const docs = { read: '/w/docs', write: '/w/docs' }
    const source = {
      kind: 'workspace',
      workspace: 'wsp_mdh9wn0dywwa824e07jebvpfpf',
      instance: 'wsi_nq7jgmpqpweqp9yt3n66jzh2vb',
    }
    const layer = [{ key: `workspace:${source.workspace}`, source, from: ['m1'] }]
    const roots = [
      { directory: '/w/shop', scope: shop, from: ['m1'] },
      { directory: '/w/docs', scope: docs, from: ['m2'] },
    ]
    const put = db.prepare('INSERT INTO drb_adoptions (key, drb, record) VALUES (?, ?, ?)')
    put.run('run_1', DRB, JSON.stringify({ drb: DRB, revision: 1, roots, layer }))
    expect(sqlTxn(portOf(db)).adoption('run_1')).toEqual({
      drb: DRB,
      revision: 1,
      roots: [
        { ...roots[0], name: 'shop', writable: true },
        { ...roots[1], name: 'docs', writable: true },
      ],
      layer,
      lacking: [],
    })
  })

  it('opens what was stored before it: a directory says it is one, and a place for reading only which time it was marked', () => {
    const db = new DatabaseSync(':memory:')
    migration.up(portOf(db))
    const role = { name: 'part', purpose: '' }
    const at = '2026-11-30T09:00:00.000Z'
    const workspace = (identity: string, scope: object = {}) => ({
      kind: 'workspace',
      identity,
      scope: { instance: 'wsi_1', ...scope },
    })
    const note = { kind: 'note', identity: 'n', scope: { readonly: true } }
    const refs = [workspace('w'), workspace('r', { readonly: true }), note]
    const members = refs.map((ref, index) => ({ id: `m${String(index + 1)}`, ref, role }))
    const by = { kind: 'person', principal: 'p1' }
    const stored = (id: string, more: object, life: object) => ({
      id,
      tenant: 't1',
      definition: {
        revision: 5,
        title: id,
        purpose: '',
        scope: '',
        members,
        sleep: { kind: 'never', reason: '' },
        ...more,
      },
      minted: 3,
      createdBy: by,
      derivedFrom: null,
      life,
      createdAt: at,
      updatedAt: at,
    })
    const put = db.prepare(
      "INSERT INTO drb_drbs (id, state, updated_at, hay, record) VALUES (?, ?, ?, '', ?)",
    )
    const [OPEN, GONE] = ['drb_00000001', 'drb_00000002'] as const
    const rows = [
      stored(OPEN, {}, { state: 'open', sleep: 'awake' }),
      stored(GONE, { title: '', members: [] }, { state: 'deleted', at, by }),
    ]
    for (const row of rows)
      put.run(row.id, (row.life as { state: string }).state, at, JSON.stringify(row))
    onlyFor.up(portOf(db))

    const txn = sqlTxn(portOf(db))
    const [w, r, n] = txn.drb(OPEN as DrbId)!.definition.members
    expect([w, r, n]).toEqual([
      { ...members[0], directory: true },
      { ...members[1], directory: true, mark: { no: 5, lets: [refs[0]] } },
      members[2],
    ])
    expect(txn.drb(GONE as DrbId)?.life.state).toBe('deleted')
    expect(marksIn(id => txn.drb(id) ?? undefined, OPEN as DrbId)).toHaveLength(1)
    const query = { state: 'open', text: '', limit: 9 } as const
    expect(listOf(portOf(db), query)).toMatchObject({ drbs: [{ id: OPEN }], unnamed: 0 })
  })
})
