import { describe, expect, it } from 'vitest'
import { productionStorageCatalog } from '../../../src/rows/storage/production-catalog.ts'
import {
  NO_SESSION,
  OF_ONE_SESSION,
  SESSION_COLUMNS,
  storedColumns,
} from '../../support/session-columns.ts'

const REGISTRY = 'tests/support/session-columns.ts'
const SAYS_SESSION = /session|^(?:recipient|dispatcher|author)$/u
const tableOf = (column: string) => column.slice(0, column.indexOf('.'))
const named = new Set(Object.keys(SESSION_COLUMNS).map(tableOf))

describe('what the release stores of a session is kept by its line of work, or says why not (HS-86)', async () => {
  const stored = await storedColumns(await productionStorageCatalog())
  const elsewhere = [...stored].filter(([table]) => !OF_ONE_SESSION.test(table))

  it('every table is registered once: with the columns that name a session, or as one that names none', () => {
    const unsaid = elsewhere
      .map(([table]) => table)
      .filter(table => named.has(table) === NO_SESSION.has(table))
    expect(unsaid, `say in ${REGISTRY} which columns of these tables name a session`).toEqual([])
  })

  it('every column named after a session is registered', () => {
    const unsaid = elsewhere
      .flatMap(([table, columns]) =>
        columns.filter(column => SAYS_SESSION.test(column)).map(column => `${table}.${column}`),
      )
      .filter(column => !(column in SESSION_COLUMNS))
    expect(unsaid, `say in ${REGISTRY} what these columns are kept by`).toEqual([])
  })

  it('names only what is stored, and gives a reason for each that stays with one session', () => {
    const all = new Set(
      [...stored].flatMap(([table, columns]) => columns.map(column => `${table}.${column}`)),
    )
    expect(Object.keys(SESSION_COLUMNS).filter(column => !all.has(column))).toEqual([])
    expect([...NO_SESSION].filter(table => !stored.has(table))).toEqual([])
    for (const [column, holds] of Object.entries(SESSION_COLUMNS))
      expect(holds, column).toMatch(/^(?:line|session: \S.+)$/u)
  })
})
