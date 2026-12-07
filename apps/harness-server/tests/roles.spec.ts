import { describe, expect, test } from 'vitest'
import { ConfigError } from '../src/config-schema.ts'
import { loadTree } from '../src/plugin-tree.ts'
import { rowsFor, rowsOf } from '../src/roles.ts'
import { pluginRows, type Role } from '../src/types.ts'

const allowlist = ['stubPlugin'] as const
const row = (id: string, roles?: readonly Role[]) => ({
  id,
  plugin: 'stubPlugin',
  config: {},
  ...(roles === undefined ? {} : { roles }),
})
const load = (distribution: unknown) => loadTree(distribution, undefined, allowlist)

function configError(run: () => unknown): ConfigError {
  try {
    run()
  } catch (error) {
    if (error instanceof ConfigError) return error
    throw error
  }
  throw new Error('expected ConfigError')
}

describe('the profile of a distribution', () => {
  test('defaults to single when the distribution says nothing', () => {
    expect(load({ rows: [row('a')] }).profile).toBe('single')
  })

  test('reads the daemon profile when the distribution names it', () => {
    expect(load({ profile: 'daemon', rows: [row('a')] }).profile).toBe('daemon')
  })

  test('rejects a profile it does not know', () => {
    const error = configError(() => load({ profile: 'cluster', rows: [row('a')] }))
    expect(error.code).toBe('invalid-config')
  })
})

describe('the roles of a row', () => {
  test('a row that names no role runs in the worker', () => {
    const tree = load({ rows: [row('a')] })
    expect(rowsOf(tree.rows[0]!)).toEqual(['worker'])
  })

  test('a row keeps the roles it names', () => {
    const tree = load({ rows: [row('a', ['daemon', 'storage'])] })
    expect(rowsOf(tree.rows[0]!)).toEqual(['daemon', 'storage'])
  })

  test('rejects a role it does not know', () => {
    const error = configError(() =>
      load({ rows: [row('a', ['foreman'] as unknown as readonly Role[])] }),
    )
    expect(error.code).toBe('invalid-config')
  })

  test('rejects an empty list of roles', () => {
    const error = configError(() => load({ rows: [row('a', [])] }))
    expect(error.code).toBe('invalid-config')
  })

  test('keeps the roles of a row the operator inserts', () => {
    const tree = loadTree(
      { rows: [row('a')] },
      { ops: [{ kind: 'insert', after: 'a', row: row('b', ['storage']) }] },
      allowlist,
    )
    expect(tree.rows.map(r => [r.id, rowsOf(r)])).toEqual([
      ['a', ['worker']],
      ['b', ['storage']],
    ])
  })
})

describe('rowsFor', () => {
  const rows = () =>
    pluginRows(
      load({
        profile: 'daemon',
        rows: [
          row('front', ['daemon']),
          row('store', ['storage']),
          row('work', ['worker']),
          row('both', ['daemon', 'worker']),
        ],
      }).rows,
    )

  test('takes exactly the rows that name the role', () => {
    expect(rowsFor('daemon', rows()).map(r => r.id)).toEqual(['front', 'both'])
    expect(rowsFor('storage', rows()).map(r => r.id)).toEqual(['store'])
    expect(rowsFor('worker', rows()).map(r => r.id)).toEqual(['work', 'both'])
  })

  test('takes a row that names no role as a worker row', () => {
    const tree = load({ rows: [row('a')] })
    expect(rowsFor('worker', pluginRows(tree.rows)).map(r => r.id)).toEqual(['a'])
    expect(rowsFor('daemon', pluginRows(tree.rows))).toEqual([])
  })
})
