import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import {
  CACHE_PINNED_STATEMENTS,
  DIRECTORY_CACHE_STATEMENTS,
  DIRECTORY_NAMED_STATEMENTS,
  DIRECTORY_SEQ_STATEMENTS,
  SESSION_LIST_STATEMENTS,
} from '../src/worker/schema.ts'
import { planSessionDirectory } from '../src/worker/session-list.ts'
import type { Executor, Row } from '../src/worker/support.ts'

type SqlCell = Row[string]

function memory(): Executor {
  const db = new DatabaseSync(':memory:')
  for (const statement of [
    ...SESSION_LIST_STATEMENTS,
    ...DIRECTORY_CACHE_STATEMENTS,
    ...DIRECTORY_SEQ_STATEMENTS,
    ...DIRECTORY_NAMED_STATEMENTS,
    ...CACHE_PINNED_STATEMENTS,
  ])
    db.exec(statement)
  return {
    execute(sql, params) {
      const statement = db.prepare(sql)
      const values = params as SQLInputValue[]
      if (/^\s*(select|pragma)/i.test(sql)) {
        const objects = statement.all(...values) as Record<string, SqlCell>[]
        const first = objects[0]
        const columns = first === undefined ? [] : Object.keys(first)
        return {
          columns,
          rows: objects.map(object => columns.map(name => object[name] ?? null)),
          changes: 0n,
        }
      }
      const info = statement.run(...values)
      return { columns: [], rows: [], changes: BigInt(info.changes) }
    },
  }
}

function projected(port: Executor, seq: number, at: string) {
  return planSessionDirectory(port, {
    tenant: 'tenant-a',
    session: 'session-1',
    seq: BigInt(seq),
    at,
    previous: null,
    snapshot: { lifecycle: 'active' },
    entries: [],
  })
}

const cached = (port: Executor) =>
  port.execute(
    'SELECT created_at, last_activity_at, definition, seq FROM sl_directory_cache WHERE tenant = ? AND session = ?',
    ['tenant-a', 'session-1'],
  ).rows[0]

describe('the tenant directory projection', () => {
  it('keeps what a newer seq wrote when an older seq arrives after it', () => {
    const port = memory()
    const first = projected(port, 2, 'T2')
    expect(first.length).toBeGreaterThan(0)
    const late = projected(port, 1, 'T1')
    expect(late).toEqual([])
    const row = port.execute(
      'SELECT last_activity_at, seq FROM sl_directory_cache WHERE tenant = ? AND session = ?',
      ['tenant-a', 'session-1'],
    ).rows[0]
    expect(row?.[0]).toBe('T2')
    expect(row?.[1]).toBe(2)
  })

  it('writes a row for the first commit and for each later seq in order', () => {
    const port = memory()
    projected(port, 1, 'T1')
    expect(projected(port, 2, 'T2').length).toBeGreaterThan(0)
    const row = port.execute(
      'SELECT last_activity_at, seq FROM sl_directory_cache WHERE tenant = ? AND session = ?',
      ['tenant-a', 'session-1'],
    ).rows[0]
    expect(row?.[0]).toBe('T2')
    expect(row?.[1]).toBe(2)
  })

  it('keeps the times and the definition of the session when a later commit is no activity and names none', () => {
    const port = memory()
    const at = { tenant: 'tenant-a', session: 'session-1', entries: [] }
    planSessionDirectory(port, {
      ...at,
      seq: 1n,
      at: 'T1',
      previous: null,
      snapshot: { lifecycle: 'active', definition: { name: 'coding' } } as never,
    })
    const later = planSessionDirectory(port, {
      ...at,
      seq: 2n,
      at: 'T2',
      previous: { lifecycle: 'active' },
      snapshot: { lifecycle: 'active' },
    })
    expect(cached(port)).toEqual(['T1', 'T1', 'coding', 2])
    expect(later[0]).toMatchObject({
      kind: 'directory',
      row: { created_at: 'T1', last_activity_at: 'T1', definition: 'coding', seq: 2 },
    })
  })

  it('has no creation time and no definition for a session first seen after its start', () => {
    const port = memory()
    const seen = planSessionDirectory(port, {
      tenant: 'tenant-a',
      session: 'session-1',
      seq: 5n,
      at: 'T5',
      previous: { lifecycle: 'active' },
      snapshot: { lifecycle: 'active' },
      entries: [],
    })
    expect(cached(port)).toEqual([null, null, '', 5])
    expect(seen[0]).toMatchObject({
      row: { created_at: null, last_activity_at: null, definition: '' },
    })
  })
})

// A payload as the log holds it: the tree codec.plainOf reads.
function tree(value: unknown): unknown {
  if (typeof value === 'string' || typeof value === 'boolean') return { kind: typeof value, value }
  if (Array.isArray(value)) return { kind: 'array', items: value.map(tree) }
  if (typeof value !== 'object' || value === null) return { kind: 'null' }
  return {
    kind: 'object',
    entries: Object.entries(value).map(([key, member]) => ({ key, value: tree(member) })),
  }
}

const entry = (kind: string, payload: unknown) => ({ kind, payload: tree(payload) }) as never
const said = (text: string, toHuman = true) =>
  entry('message.user', {
    message: { blocks: [{ kind: 'text', text, visibility: { toHuman, toModel: true } }] },
  })
const named = (value: string | null) =>
  entry('session.declaration-adopted', {
    declaration: { kind: 'title', value },
    scope: null,
  })
const created = (title?: string) =>
  entry('session.created', { creation: title === undefined ? {} : { title } })

describe('the title of the directory row', () => {
  let seq = 0n
  function commit(port: Executor, entries: readonly never[]) {
    seq += 1n
    const [directory] = planSessionDirectory(port, {
      tenant: 'tenant-a',
      session: 'session-1',
      seq,
      at: `T${String(seq)}`,
      previous: seq === 1n ? null : { lifecycle: 'active' },
      snapshot: { lifecycle: 'active' },
      entries,
    })
    return directory?.kind === 'directory' ? directory.row.title : undefined
  }
  const kept = (port: Executor) =>
    port.execute(
      'SELECT title, named_title FROM sl_directory_cache WHERE tenant = ? AND session = ?',
      ['tenant-a', 'session-1'],
    ).rows[0]

  it('defaults to the first 32 characters a person can read, whitespace folded, and then stays', () => {
    const port = memory()
    expect(commit(port, [created()])).toBeNull()
    expect(commit(port, [said('hidden', false), said('  一二三四五六七八九十\n'.repeat(5))])).toBe(
      '一二三四五六七八九十 一二三四五六七八九十 一二三四五六七八九十',
    )
    expect(commit(port, [said('later words')])).toBe(
      '一二三四五六七八九十 一二三四五六七八九十 一二三四五六七八九十',
    )
  })

  it('counts characters, not code units', () => {
    const port = memory()
    expect(commit(port, [said('😀'.repeat(40))])).toBe('😀'.repeat(32))
  })

  it('takes the title its creation carries before anything a person says', () => {
    const port = memory()
    expect(commit(port, [created('查清构建为什么慢')])).toBe('查清构建为什么慢')
    expect(commit(port, [said('a person speaks')])).toBe('查清构建为什么慢')
  })

  it('shows the name a person gave, keeps the default behind it, and returns to it when the name is cleared', () => {
    const port = memory()
    commit(port, [said('the first words')])
    expect(commit(port, [named('发布前的检查')])).toBe('发布前的检查')
    expect(kept(port)).toEqual(['the first words', '发布前的检查'])
    expect(commit(port, [])).toBe('发布前的检查')
    expect(commit(port, [named('第一版'), named('第二版')])).toBe('第二版')
    expect(commit(port, [named(null)])).toBe('the first words')
    expect(kept(port)).toEqual(['the first words', null])
  })

  it('keeps a name given before the first words, and still learns the default for later', () => {
    const port = memory()
    expect(commit(port, [created(), named('先起的名字')])).toBe('先起的名字')
    expect(commit(port, [said('the first words')])).toBe('先起的名字')
    expect(commit(port, [named(null)])).toBe('the first words')
  })

  it('reads no name from a declaration of another kind', () => {
    const port = memory()
    commit(port, [said('the first words')])
    const other = entry('session.declaration-adopted', {
      declaration: { kind: 'declaration', item: 'title', value: { kind: 'string', value: 'red' } },
      scope: null,
    })
    expect(commit(port, [other])).toBe('the first words')
  })
})

describe('the calls in the background of the directory row', () => {
  it('are the ones the session has no outcome of yet, as the snapshot of the commit holds them', () => {
    const port = memory()
    const call = (ordinal: number, settled?: 'input') =>
      ({ ordinal, ...(settled === undefined ? {} : { settled }) }) as never
    let seq = 0n
    const counted = (backgroundCalls?: readonly never[]) => {
      seq += 1n
      const [directory] = planSessionDirectory(port, {
        tenant: 'tenant-a',
        session: 'session-1',
        seq,
        at: `T${String(seq)}`,
        previous: null,
        snapshot: {
          lifecycle: 'dormant',
          ...(backgroundCalls === undefined ? {} : { backgroundCalls }),
        },
        entries: [],
      })
      return directory?.kind === 'directory' ? directory.row.background_calls : undefined
    }
    expect(counted()).toBe(0)
    expect(counted([call(1), call(2)])).toBe(2)
    expect(counted([call(1, 'input'), call(2)])).toBe(1)
    expect(counted([call(1, 'input'), call(2, 'input')])).toBe(0)
  })
})
