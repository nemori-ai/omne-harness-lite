import { expect, it } from 'vitest'
import handler, { READS } from '../../src/storage/read.ts'

/** The read port of the storage refuses a statement without one, and what it refused is told as unavailable for ever. */
const HAS_LIMIT = /\blimit\b/iu

it.each(Object.keys(READS))(
  'the read %s says of every statement how many rows it takes at most',
  read => {
    const statements: string[] = []
    const port = {
      execute(sql: string) {
        statements.push(sql)
        return { rows: [] }
      },
    }
    expect(handler.read({ read, args: ['a', '1', '1', '1'] }, port as never)).toMatchObject({
      kind: 'read',
    })
    expect(statements.length).toBeGreaterThan(0)
    expect(statements.filter(sql => !HAS_LIMIT.test(sql))).toEqual([])
  },
)
