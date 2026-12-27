import { createSessionSearchLog } from '../src/search-log.ts'
import { describe, expect, it } from 'vitest'
import {
  RELATIONS_TO_REFERENCE,
  relationToReference,
  type DirectoryStanding,
  type Relation,
  type RelationToReference,
  type SessionCommand,
  type SessionDirectory,
  type SessionListFilter,
  type SessionListItem,
} from '@omne-harness/session-contract'
import {
  evidence,
  operationId,
  sessionId,
  testingWorkspace,
} from '@omne-harness/session-contract/testing'
import { indexOf, referenceOf } from '../src/worker/list-standing.ts'
import { listFilters, listStatements } from '../src/worker/read-session-list.ts'
import { LISTED_WORKSPACE_ROWS } from '../src/worker/schema.ts'
import { app, TENANT_A, TENANT_B, textOf, type App } from './fixtures/app.ts'
import { clockOf, T } from './fixtures/clock.ts'

type Listing = Parameters<SessionDirectory<string>['list']>[0]

const basis = evidence('dispatch')
const child = (parent: string) => ({
  relation: { kind: 'child', parent: sessionId(parent), basis } satisfies Relation,
  attendance: 'unattended' as const,
})
const TREE = ['r', 'a', 'b', 'a1', 'a2', 'b1', 'x', 'h'] as const

// r has the children a and b; a has a1 and a2; b has b1; x is another root; a handed h off.
async function tree(a: App): Promise<void> {
  await a.create(TENANT_A, 'r')
  await a.create(TENANT_A, 'a', child('r'))
  await a.create(TENANT_A, 'b', child('r'))
  await a.create(TENANT_A, 'a1', child('a'))
  await a.create(TENANT_A, 'a2', child('a'))
  await a.create(TENANT_A, 'b1', child('b'))
  await a.create(TENANT_A, 'x')
  await a.create(TENANT_A, 'h', {
    relation: { kind: 'handoff', origin: sessionId('a'), basis },
  })
}

const directoryOf = (a: App): SessionDirectory<string> => {
  if (a.port.directory === undefined) throw new Error('the port offers no directory')
  return a.port.directory
}

const list = (a: App, input: Partial<Listing> = {}) =>
  directoryOf(a).list({ principal: 'tester', tenant: TENANT_A, after: null, limit: 100, ...input })

async function items(a: App, input: Partial<Listing> = {}): Promise<readonly SessionListItem[]> {
  const page = await list(a, input)
  if (!('ok' in page)) throw new Error(JSON.stringify(page))
  return page.ok.items
}

const sessions = async (a: App, input: Partial<Listing> = {}) =>
  (await items(a, input)).map(item => item.session as string).sort()

const port = (a: App) => ({
  execute: (sql: string, params: readonly unknown[]) =>
    a.provider.select('dom_0', sql, params as never),
})

const place = (a: App, session: string): DirectoryStanding => {
  const found = referenceOf(port(a) as never, textOf(TENANT_A), session)
  if (found === null) throw new Error(`no row of ${session}`)
  return found
}

describe('every row of the directory carries its standing', () => {
  it('answers relation, root, depth, attendance and definition from the creation', async () => {
    const a = await app()
    await tree(a)
    const rows = Object.fromEntries((await items(a)).map(item => [item.session, item]))
    expect(rows['r']).toMatchObject({
      relation: { kind: 'main' },
      root: 'r',
      depth: 0,
      attendance: 'attended',
      definition: 'assistant',
      toReference: null,
    })
    expect(rows['a1']).toMatchObject({
      relation: { kind: 'child', parent: 'a' },
      root: 'r',
      depth: 2,
      attendance: 'unattended',
    })
    expect(rows['h']).toMatchObject({
      relation: { kind: 'handoff', origin: 'a' },
      root: 'h',
      depth: 0,
      attendance: 'attended',
    })
  })

  it('filters by kind, parent, root, attendance, definition, lifecycle and title', async () => {
    const a = await app()
    await tree(a)
    await a.accept(TENANT_A, 'b', 'needle')
    port(a).execute(
      "UPDATE sl_session_list SET definition = 'worker' WHERE tenant = ? AND session = 'x'",
      [textOf(TENANT_A)],
    )
    const by = (filter: SessionListFilter) => sessions(a, { filter })
    expect(await by({ kind: 'child' })).toEqual(['a', 'a1', 'a2', 'b', 'b1'])
    expect(await by({ kind: 'handoff' })).toEqual(['h'])
    expect(await by({ parent: sessionId('a') })).toEqual(['a1', 'a2'])
    expect(await by({ root: sessionId('r') })).toEqual(['a', 'a1', 'a2', 'b', 'b1', 'r'])
    expect(await by({ attendance: 'attended' })).toEqual(['h', 'r', 'x'])
    expect(await by({ definition: 'worker' })).toEqual(['x'])
    expect(await by({ kind: 'child', root: sessionId('r'), parent: sessionId('b') })).toEqual([
      'b1',
    ])
    expect(await sessions(a, { titleContains: 'needle' })).toEqual(['b'])
    expect(await sessions(a, { lifecycle: 'frozen' })).toEqual([])
    expect(await sessions(a, { lifecycle: 'dormant' })).toHaveLength(TREE.length)
  })
})

describe('the words of a title', () => {
  const titled = async () => {
    const a = await app()
    for (const [session, title] of [
      ['one', '修复：登录 API'],
      ['two', 'Ａｐｉ design'],
      ['three', 'nothing here'],
      ['four', null],
      ['five', 'old api, archived'],
    ] as const) {
      await a.create(TENANT_A, session)
      port(a).execute('UPDATE sl_session_list SET title = ? WHERE session = ?', [title, session])
    }
    port(a).execute("UPDATE sl_session_list SET lifecycle = 'archived' WHERE session = 'five'", [])
    return a
  }

  it('narrow both lists, whatever their case and width, and go by the title of now (C6)', async () => {
    const a = await titled()
    const by = (titleContains: string) => sessions(a, { titleContains })
    expect(await by('api')).toEqual(['one', 'two'])
    expect(await by('ＡＰＩ')).toEqual(['one', 'two'])
    expect(await by('修复:')).toEqual(['one'])
    expect(await by('%')).toEqual([])
    expect(await by('')).toEqual(['four', 'one', 'three', 'two'])
    const archived = await directoryOf(a).listArchived({
      principal: 'tester',
      tenant: TENANT_A,
      after: null,
      limit: 10,
      from: null,
      to: null,
      by: null,
      titleContains: 'API',
    })
    expect(archived).toMatchObject({ ok: { items: [{ session: 'five' }] } })
    port(a).execute("UPDATE sl_session_list SET title = 'renamed' WHERE session = 'one'", [])
    expect(await by('api')).toEqual(['two'])
    expect(await by('RENAMED')).toEqual(['one'])
  })

  it('page like any list, and say which workspaces the sessions found work in', async () => {
    const a = await titled()
    const first = await directoryOf(a).list({
      principal: 'tester',
      tenant: TENANT_A,
      after: null,
      limit: 1,
      titleContains: 'api',
      withWorkspaces: true,
    })
    if ('failure' in first) throw new Error('list')
    expect(first.ok).toMatchObject({ workspaces: [], completeness: 'complete' })
    const next = await directoryOf(a).list({
      principal: 'tester',
      tenant: TENANT_A,
      after: first.ok.next,
      limit: 1,
      titleContains: 'api',
    })
    if ('failure' in next) throw new Error('list')
    const found = [...first.ok.items, ...next.ok.items].map(item => item.session as string)
    expect(found.sort()).toEqual(['one', 'two'])
    expect(next.ok.next).toBeNull()
  })
})

describe('the workspaces each session works in', () => {
  const at = (workspace: string, name = workspace, instance = `i-${workspace}`) => ({
    workspace,
    instance,
    name,
    writable: true,
  })
  const inDrb = (...attached: readonly ReturnType<typeof at>[]) => ({
    drb: { drb: 'drb_1', basis: 'in-use@1' },
    attached,
  })
  async function three(): Promise<App> {
    const a = await app({ clock: clockOf(Array.from({ length: 40 }, (_, at) => T(at))) })
    await a.create(TENANT_A, 'shop', inDrb(at('wsp_shop', 'shop')))
    await a.create(TENANT_A, 'both', inDrb(at('wsp_docs', 'docs'), at('wsp_shop', 'shop')))
    await a.create(TENANT_A, 'none')
    await a.create(TENANT_B, 'theirs', inDrb(at('wsp_theirs', 'theirs')))
    return a
  }

  it('are on its row, the main one first, each once whatever instances and directories of it are attached', async () => {
    const a = await three()
    await a.create(TENANT_A, 'twice', inDrb(at('wsp_shop', 'shop'), at('wsp_shop', 'src', 'i-2')))
    const rows = Object.fromEntries((await items(a)).map(item => [item.session, item.workspaces]))
    expect(rows).toEqual({
      shop: [{ workspace: 'wsp_shop', name: 'shop' }],
      both: [
        { workspace: 'wsp_docs', name: 'docs' },
        { workspace: 'wsp_shop', name: 'shop' },
      ],
      none: [],
      twice: [{ workspace: 'wsp_shop', name: 'shop' }],
    })
  })

  it('follow the last change of the session, and an activity after it keeps them', async () => {
    const a = await three()
    const change = {
      kind: 'change' as const,
      input: {
        tenant: TENANT_A,
        session: sessionId('shop'),
        operation: operationId('move'),
        declaration: {
          kind: 'workspace' as const,
          value: null,
          workspaceAttachment: null,
          drb: { drb: 'drb_1', basis: 'in-use@2' },
          attached: [at('wsp_docs', 'docs')],
          by: { who: 'person' as const, session: 'this' as const },
          basis: evidence('move'),
        },
      },
    }
    const access = a.access(TENANT_A, 'shop')
    expect(await a.port.commit({ access, command: change, guards: [] })).toHaveProperty('ok')
    const docs = [{ workspace: 'wsp_docs', name: 'docs' }]
    const row = async () => (await items(a)).find(item => item.session === 'shop')?.workspaces
    expect(await row()).toEqual(docs)
    await a.accept(TENANT_A, 'shop', 'more')
    expect(await row()).toEqual(docs)
  })

  it('are told to the history search with the head of each log, or that they were never written down (SH-9)', async () => {
    const a = await three()
    await a.create(TENANT_A, 'old')
    port(a).execute("UPDATE sl_session_list SET attached = NULL WHERE session = 'old'", [])
    const listed = await createSessionSearchLog(a.storageOptions).sessions(TENANT_A)
    if ('failure' in listed) throw new Error('unavailable')
    expect(Object.fromEntries(listed.ok.map(item => [item.session, item.workspaces]))).toEqual({
      shop: ['wsp_shop'],
      both: ['wsp_docs', 'wsp_shop'],
      none: [],
      old: null,
    })
  })

  it('narrow either list to the sessions that have one attached, main or not; an identity is matched whole, never a name', async () => {
    const a = await three()
    await a.create(TENANT_A, 'odd', inDrb(at('wsp_odd', '"workspace":"wsp_docs"')))
    const by = (workspace: string) => sessions(a, { filter: { workspace } })
    expect(await by('wsp_shop')).toEqual(['both', 'shop'])
    expect(await by('wsp_docs')).toEqual(['both'])
    expect(await by('wsp_sho')).toEqual([])
    expect(await by('shop')).toEqual([])
    expect(await by('wsp_theirs')).toEqual([])
    port(a).execute("UPDATE sl_session_list SET lifecycle = 'archived' WHERE session = 'both'", [])
    const archived = await directoryOf(a).listArchived({
      principal: 'tester',
      tenant: TENANT_A,
      after: null,
      limit: 10,
      from: null,
      to: null,
      by: null,
      titleContains: null,
      filter: { workspace: 'wsp_docs' },
    })
    expect(archived).toMatchObject({
      ok: { items: [{ session: 'both', workspaces: [{ name: 'docs' }, { name: 'shop' }] }] },
    })
    expect(await by('wsp_docs')).toEqual([])
  })

  it('are all told beside a page when asked, by the name the latest session gives, whatever workspace the page is narrowed to', async () => {
    const a = await three()
    await a.create(TENANT_A, 'renamed', inDrb(at('wsp_shop', 'store')))
    const told = async (input: Partial<Listing> = {}) => {
      const page = await list(a, { limit: 1, withWorkspaces: true, ...input })
      return 'ok' in page ? page.ok.workspaces : page
    }
    const all = [
      { workspace: 'wsp_shop', name: 'store' },
      { workspace: 'wsp_docs', name: 'docs' },
    ]
    expect(await told()).toEqual(all)
    expect(await told({ filter: { workspace: 'wsp_docs' } })).toEqual(all)
    expect(await told({ filter: { kind: 'child' } })).toEqual([])
    const plain = await list(a)
    expect('ok' in plain && 'workspaces' in plain.ok).toBe(false)
  })

  it('that are more than one answer tells are said to be more, the ones used last first', async () => {
    const a = await app()
    await a.create(TENANT_A, 's0', inDrb(at('wsp_0', 'w0')))
    const { columns } = port(a).execute('SELECT * FROM sl_session_list', [])
    const written: Record<string, string> = {
      session: "'s' || n",
      attached: `REPLACE(attached, 'wsp_0', 'wsp_' || n)`,
    }
    port(a).execute(
      `WITH RECURSIVE copies(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM copies WHERE n < ?)
        INSERT INTO sl_session_list (${columns.join(', ')})
        SELECT ${columns.map(column => written[column] ?? column).join(', ')}
        FROM sl_session_list, copies`,
      [BigInt(LISTED_WORKSPACE_ROWS)],
    )
    const told = async () => {
      const page = await list(a, { limit: 1, withWorkspaces: true })
      return 'ok' in page ? page.ok : page
    }
    const cut = await told()
    expect(cut).toMatchObject({ moreWorkspaces: true })
    expect('workspaces' in cut && cut.workspaces).toHaveLength(LISTED_WORKSPACE_ROWS)
    port(a).execute("DELETE FROM sl_session_list WHERE session = 's0'", [])
    const whole = await told()
    expect(whole).not.toHaveProperty('moreWorkspaces')
    expect('workspaces' in whole && whole.workspaces).toHaveLength(LISTED_WORKSPACE_ROWS)
  })
})

describe('the DRB each session selects', () => {
  const inDrb = (drb: string) => ({ drb: { drb, basis: 'in-use@1' }, attached: [] })
  const selected = async (a: App, drbs: SessionListFilter['drbs']) => {
    const filter = drbs === undefined ? {} : { filter: { drbs } }
    const found = await items(a, filter)
    return Object.fromEntries(found.map(item => [item.session, item.selects]))
  }
  async function four(): Promise<App> {
    const a = await app({ clock: clockOf(Array.from({ length: 40 }, (_, at) => T(at))) })
    await a.create(TENANT_A, 'one', inDrb('drb_1'))
    await a.create(TENANT_A, 'two', inDrb('drb_2'))
    await a.create(TENANT_A, 'none')
    await a.create(TENANT_B, 'theirs', inDrb('drb_1'))
    return a
  }

  it('narrows either list to those that select one of these, or any, each with whether it has work to do by itself; who does not ask is told nothing', async () => {
    const a = await four()
    expect(await a.accept(TENANT_A, 'one', 'go')).toHaveProperty('ok')
    const one = { drb: 'drb_1', working: true }
    const two = { drb: 'drb_2', working: false }
    expect(await selected(a, ['drb_1'])).toEqual({ one })
    expect(await selected(a, ['drb_2', 'drb_9'])).toEqual({ two })
    expect(await selected(a, 'any')).toEqual({ one, two })
    expect(await selected(a, [])).toEqual({})
    expect(await selected(a, undefined)).toEqual({
      one: undefined,
      two: undefined,
      none: undefined,
    })
    port(a).execute("UPDATE sl_session_list SET lifecycle = 'archived' WHERE session = 'two'", [])
    expect(await selected(a, 'any')).toEqual({ one })
    const kept = await directoryOf(a).listArchived({
      principal: 'tester',
      tenant: TENANT_A,
      after: null,
      limit: 10,
      from: null,
      to: null,
      by: null,
      titleContains: null,
      filter: { drbs: 'any' },
    })
    expect(kept).toMatchObject({ ok: { items: [{ session: 'two', selects: two }] } })
  })

  it('follows the last change of the session, and an activity after it keeps it', async () => {
    const a = await four()
    const declaration = {
      kind: 'workspace' as const,
      value: null,
      workspaceAttachment: null,
      attached: [],
      by: { who: 'person' as const, session: 'this' as const },
      basis: evidence('move'),
    }
    const change = async (operation: string, more: object) =>
      a.port.commit({
        access: a.access(TENANT_A, 'one'),
        command: {
          kind: 'change',
          input: {
            tenant: TENANT_A,
            session: sessionId('one'),
            operation: operationId(operation),
            declaration: { ...declaration, ...more },
          },
        },
        guards: [],
      })
    const drb = { drb: 'drb_3', basis: 'in-use@1' }
    expect(await change('to-3', { drb })).toHaveProperty('ok')
    await a.accept(TENANT_A, 'one', 'more')
    expect(await selected(a, ['drb_1', 'drb_3'])).toEqual({ one: { drb: 'drb_3', working: true } })
    expect(await change('leave', { emptied: true })).toHaveProperty('ok')
    expect(await selected(a, ['drb_1', 'drb_3'])).toEqual({})
  })

  it('of a row written before it was kept is not known: such a session is in every such list, until its own store says', async () => {
    const a = await four()
    port(a).execute("UPDATE sl_session_list SET selected_drb = '?' WHERE session = 'none'", [])
    const unknown = { drb: null, working: false }
    expect(await selected(a, ['drb_9'])).toEqual({ none: unknown })
    expect((await selected(a, 'any'))['none']).toEqual(unknown)
    await a.accept(TENANT_A, 'none', 'go')
    expect(await selected(a, ['drb_9'])).toEqual({})
  })

  it('is found by its own index', async () => {
    const a = await four()
    const [found] = listStatements(
      { tenant: 't', after: null },
      listFilters({ filter: { drbs: ['drb_1'] } }, null),
      indexOf({ drbs: ['drb_1'] }),
    )
    const plan = port(a)
      .execute(`EXPLAIN QUERY PLAN ${found![0]}`, [...found![1], 10n])
      .rows.map(row => row.at(-1))
      .join('\n')
    expect(plan).toMatch(/sl_session_list_drb_idx/)
  })
})

describe('a session whose attached workspaces were never written down', () => {
  const shop = testingWorkspace('wsp_00000000000000000000000001')
  const placed = { workspace: shop, workspaceAttachment: { instance: 'i-1', basis: 'b' } }
  const drb = { drb: { drb: 'drb_1', basis: 'in-use@1' } }

  it('is on the list by the workspace it selected, without a name; one of a DRB says nothing of them, and the list narrowed to a workspace says it may lack rows', async () => {
    const a = await app()
    await a.create(TENANT_A, 'direct', placed)
    await a.create(TENANT_A, 'through', drb)
    await a.create(TENANT_A, 'none')
    const rows = Object.fromEntries((await items(a)).map(item => [item.session, item.workspaces]))
    expect(rows).toEqual({
      direct: [{ workspace: shop.text, name: null }],
      through: undefined,
      none: [],
    })
    const all = await list(a)
    expect(all).toMatchObject({ ok: { completeness: 'complete' } })
    const narrowed = { filter: { workspace: shop.text } }
    expect(await list(a, { ...narrowed, withWorkspaces: true })).toMatchObject({
      ok: {
        items: [{ session: 'direct' }],
        completeness: 'partial',
        workspaces: [{ workspace: shop.text, name: null }],
        moreWorkspaces: true,
      },
    })
    port(a).execute("DELETE FROM sl_session_list WHERE session = 'through'", [])
    expect(await list(a, narrowed)).toMatchObject({ ok: { completeness: 'complete' } })
    const named = { workspace: shop.text, instance: 'i-1', name: 'shop', writable: true }
    await a.create(TENANT_A, 'later', { ...placed, attached: [named] })
    await a.accept(TENANT_A, 'direct', 'more')
    expect(await list(a, { withWorkspaces: true })).toMatchObject({
      ok: { workspaces: [{ workspace: shop.text, name: 'shop' }] },
    })
  })
})

describe('the conversations a person returns to', () => {
  it('lists no session an agent sent out; one handed off, and the one it was handed from, are rows like any other', async () => {
    const a = await app()
    await tree(a)
    expect(await sessions(a, { filter: { conversations: true } })).toEqual(['h', 'r', 'x'])
    expect(await sessions(a)).toHaveLength(TREE.length)
  })

  it('goes with the other filters, and a page of it holds as many rows as asked', async () => {
    const a = await app()
    await tree(a)
    expect(await sessions(a, { filter: { conversations: true, kind: 'handoff' } })).toEqual(['h'])
    expect(await sessions(a, { filter: { conversations: true, kind: 'child' } })).toEqual([])
    const first = await list(a, { filter: { conversations: true }, limit: 2 })
    if (!('ok' in first)) throw new Error(JSON.stringify(first))
    expect(first.ok.items).toHaveLength(2)
    const rest = await list(a, { filter: { conversations: true }, limit: 2, after: first.ok.next })
    if (!('ok' in rest)) throw new Error(JSON.stringify(rest))
    expect(rest.ok.items).toHaveLength(1)
    expect(rest.ok.next).toBeNull()
  })

  it('the archived list follows the same rule: an archived child is not a row', async () => {
    const a = await app()
    await tree(a)
    for (const session of ['a1', 'x']) {
      const archive: SessionCommand = {
        kind: 'control',
        input: {
          tenant: TENANT_A,
          session: sessionId(session),
          operation: operationId(`archive-${session}`),
          intent: { kind: 'archive' },
        },
      }
      await a.port.commit({ access: a.access(TENANT_A, session), command: archive, guards: [] })
    }
    const archived = async (filter: SessionListFilter) => {
      const page = await directoryOf(a).listArchived({
        principal: 'tester',
        tenant: TENANT_A,
        after: null,
        limit: 10,
        from: null,
        to: null,
        by: null,
        titleContains: null,
        filter,
      })
      if (!('ok' in page)) throw new Error(JSON.stringify(page))
      return page.ok.items.map(item => item.session as string).sort()
    }
    expect(await archived({ conversations: true })).toEqual(['x'])
    expect(await archived({})).toEqual(['a1', 'x'])
    expect(await sessions(a, { filter: { conversations: true } })).toEqual(['h', 'r'])
  })
})

describe('what each row is to a reference', () => {
  it('answers on every row the value the two rows give, for every reference', async () => {
    const a = await app()
    await tree(a)
    for (const reference of TREE) {
      const answered = Object.fromEntries(
        (await items(a, { reference: sessionId(reference) })).map(item => [
          item.session,
          item.toReference,
        ]),
      )
      const expected = Object.fromEntries(
        TREE.map(session => [session, relationToReference(place(a, session), place(a, reference))]),
      )
      expect(answered, reference).toEqual(expected)
    }
  })

  it('filters by each of the ten values to exactly the rows that carry it', async () => {
    const a = await app()
    await tree(a)
    const seen = new Set<RelationToReference>()
    for (const reference of TREE)
      for (const value of RELATIONS_TO_REFERENCE) {
        const expected = TREE.filter(
          session => relationToReference(place(a, session), place(a, reference)) === value,
        ).sort()
        const found = await sessions(a, {
          reference: sessionId(reference),
          filter: { toReference: value },
        })
        expect(found, `${value} of ${reference}`).toEqual(expected)
        if (found.length > 0) seen.add(value)
      }
    expect([...seen].sort()).toEqual([...RELATIONS_TO_REFERENCE].sort())
  })

  it('carries the relation into the archived list too', async () => {
    const a = await app()
    await tree(a)
    const archive: SessionCommand = {
      kind: 'control',
      input: {
        tenant: TENANT_A,
        session: sessionId('a1'),
        operation: operationId('archive'),
        intent: { kind: 'archive' },
      },
    }
    await a.port.commit({ access: a.access(TENANT_A, 'a1'), command: archive, guards: [] })
    const page = await directoryOf(a).listArchived({
      principal: 'tester',
      tenant: TENANT_A,
      after: null,
      limit: 10,
      from: null,
      to: null,
      by: null,
      titleContains: null,
      reference: sessionId('a'),
      filter: { toReference: 'child' },
    })
    expect(page).toMatchObject({
      ok: {
        items: [{ session: 'a1', relation: { kind: 'child', parent: 'a' }, toReference: 'child' }],
      },
    })
    expect(
      await sessions(a, { reference: sessionId('a'), filter: { toReference: 'child' } }),
    ).toEqual(['a2'])
  })

  it('denies a reference the tenant does not have, and one of another tenant alike', async () => {
    const a = await app()
    await tree(a)
    await a.create(TENANT_B, 'elsewhere')
    const denied = { failure: { kind: 'denied', action: 'directory.list' } }
    expect(await list(a, { reference: sessionId('nobody') })).toEqual(denied)
    expect(await list(a, { reference: sessionId('elsewhere') })).toEqual(denied)
    expect(await list(a, { filter: { toReference: 'child' } })).toEqual({
      failure: { kind: 'invalid', field: 'reference', reason: 'the filter names no reference' },
    })
    const unknown = { toReference: 'cousin' } as unknown as SessionListFilter
    expect(await list(a, { reference: sessionId('a'), filter: unknown })).toEqual({
      failure: { kind: 'invalid', field: 'filter.toReference', reason: 'not a relation' },
    })
  })

  it('binds a cursor to the filter it was made under', async () => {
    const a = await app()
    await tree(a)
    const filter = { kind: 'child' } as const
    const first = await list(a, { filter, limit: 2 })
    if (!('ok' in first) || first.ok.next === null) throw new Error('a second page was expected')
    const rest = await list(a, { filter, limit: 10, after: first.ok.next })
    expect(rest).toMatchObject({ ok: { next: null } })
    if (!('ok' in rest)) throw new Error('rest')
    const all = [...first.ok.items, ...rest.ok.items].map(item => item.session).sort()
    expect(all).toEqual(['a', 'a1', 'a2', 'b', 'b1'])
    expect(await list(a, { filter: { kind: 'main' }, limit: 10, after: first.ok.next })).toEqual({
      failure: { kind: 'invalid', field: 'after', reason: 'the cursor is of another filter' },
    })
  })
})

describe('the filters land on the indexes', () => {
  const plans = (a: App, filter: SessionListFilter, reference: string | null) => {
    const filters = listFilters({ filter }, reference === null ? null : place(a, reference))
    return listStatements({ tenant: textOf(TENANT_A), after: null }, filters).map(([sql, params]) =>
      port(a)
        .execute(`EXPLAIN QUERY PLAN ${sql}`, [...params, 10n])
        .rows.map(row => String(row[3]))
        .join(' | '),
    )
  }

  it.each([
    ['its children', { toReference: 'child' }, 'a', 'sl_session_list_parent_idx'],
    ['its siblings', { toReference: 'sibling' }, 'a', 'sl_session_list_parent_idx'],
    ['the layers below', { toReference: 'lower' }, 'r', 'sl_session_list_root_idx'],
    ['the layers above', { toReference: 'upper' }, 'a1', 'sl_session_list_root_idx'],
    ['the rest of its tree', { toReference: 'rest' }, 'a1', 'sl_session_list_root_idx'],
    ['one tree by its root', { root: sessionId('r') }, null, 'sl_session_list_root_idx'],
    ['one parent', { parent: sessionId('a') }, null, 'sl_session_list_parent_idx'],
  ] as const)('reads %s through an index of the list', async (_name, filter, reference, index) => {
    const a = await app()
    await tree(a)
    for (const plan of plans(a, filter, reference)) {
      expect(plan).toContain(`USING INDEX ${index}`)
      expect(plan).not.toMatch(/\bSCAN\b|SUBQUERY/u)
    }
  })

  it('reads the conversations along the activity index, never the whole table', async () => {
    const a = await app()
    await tree(a)
    for (const plan of plans(a, { conversations: true }, null)) {
      expect(plan).toContain('USING INDEX sl_session_list_activity_idx')
      expect(plan).not.toMatch(/\bSCAN\b|SUBQUERY/u)
    }
  })

  it('reads what a session handed off through an index, never the whole table', async () => {
    const a = await app()
    await tree(a)
    for (const plan of plans(a, { toReference: 'handed-off' }, 'a')) {
      expect(plan).toMatch(/USING INDEX sl_session_list_(origin|activity)_idx/u)
      expect(plan).not.toMatch(/\bSCAN\b|SUBQUERY/u)
    }
  })
})

describe('a page of one tree costs the same among ten thousand other sessions', () => {
  const INSERT =
    "INSERT INTO sl_session_list (tenant, session, created_at, last_activity_at, lifecycle, title, version, relation_kind, parent, origin, root, depth, attendance, definition) VALUES (?, ?, ?, ?, 'dormant', NULL, 1, ?, ?, NULL, ?, ?, 'attended', 'assistant')"
  const at = (n: number) => `2026-01-01T00:${String(n % 60).padStart(2, '0')}:00.000Z`

  // One root, seven children, six grandchildren under each: fifty sessions.
  function seedTree(a: App): void {
    const tenant = textOf(TENANT_A)
    port(a).execute(INSERT, [tenant, 't', at(0), at(0), 'main', null, 't', 0n])
    for (let c = 0; c < 7; c += 1) {
      port(a).execute(INSERT, [tenant, `t-${c}`, at(c), at(c), 'child', 't', 't', 1n])
      for (let g = 0; g < 6; g += 1)
        port(a).execute(INSERT, [tenant, `t-${c}-${g}`, at(g), at(g), 'child', `t-${c}`, 't', 2n])
    }
  }

  function seedOthers(a: App, count: number): void {
    const tenant = textOf(TENANT_A)
    for (let n = 0; n < count; n += 1) {
      const id = `o-${String(n).padStart(5, '0')}`
      port(a).execute(INSERT, [tenant, id, at(n), at(n), 'main', null, id, 0n])
    }
  }

  // The least of many runs: what the read costs when nothing else holds the machine.
  function cost(a: App, filter: SessionListFilter): number {
    const filters = listFilters({ filter }, place(a, 't'))
    const statements = listStatements({ tenant: textOf(TENANT_A), after: null }, filters)
    let least = Number.POSITIVE_INFINITY
    for (let run = 0; run < 40; run += 1) {
      const started = performance.now()
      for (const [sql, params] of statements) port(a).execute(sql, [...params, 51n])
      least = Math.min(least, performance.now() - started)
    }
    return least
  }

  it.each([
    ['its children', { toReference: 'child' }, 7],
    ['the whole tree', { root: sessionId('t') }, 50],
  ] as const)(
    'reads %s in the same order of time with and without the others',
    { tags: ['slow'] },
    async (_name, filter, size) => {
      const alone = await app()
      seedTree(alone)
      const among = await app()
      seedTree(among)
      seedOthers(among, 10_000)
      const found = await sessions(among, { reference: sessionId('t'), filter, limit: 100 })
      expect(found).toHaveLength(size)
      expect(cost(among, filter) / cost(alone, filter)).toBeLessThan(10)
    },
  )
})
