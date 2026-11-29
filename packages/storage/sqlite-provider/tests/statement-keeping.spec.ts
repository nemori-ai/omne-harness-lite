import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { participantDecision, participantPolicy, SqlGateway } from '../src/worker/ports.ts'
import { readDecision } from '../src/worker/read-port.ts'
import { readPolicy } from '../src/worker/ports.ts'

let db: DatabaseSync | null = null
afterEach(() => {
  db?.close()
  db = null
})

function opened(): DatabaseSync {
  const made = new DatabaseSync(':memory:')
  db = made
  made.exec('create table t(id integer primary key, a text)')
  made.exec('create table u(id integer primary key, a text)')
  made.exec("insert into t(id, a) values (1, 'one'), (2, 'two')")
  return made
}

function asked(tables: readonly string[]) {
  const decide = readDecision(tables)
  const count = { asks: 0 }
  return {
    count,
    decide: (action: number, arg1: string | null, arg2: string | null) => {
      count.asks += 1
      return decide(action, arg1, arg2)
    },
    policy: readPolicy(tables),
  }
}

const SELECT = 'select id, a from t order by id limit 10'

describe('a statement a policy compiled on a connection', () => {
  it('is not compiled again for the same policy: the decision is not asked a second time, and the rows are the same', () => {
    const made = opened()
    const first = asked(['t'])
    const one = new SqlGateway(made, first.decide, { policy: first.policy })
    const rows = one.execute(SELECT, [])
    one.close()
    expect(first.count.asks).toBeGreaterThan(0)
    const second = asked(['t'])
    const two = new SqlGateway(made, second.decide, { policy: second.policy })
    expect(two.execute(SELECT, [])).toEqual(rows)
    expect(two.execute(SELECT, [])).toEqual(rows)
    two.close()
    expect(second.count.asks).toBe(0)
  })

  it('sees the rows of now, not of when it was compiled', () => {
    const made = opened()
    const policy = asked(['t'])
    const one = new SqlGateway(made, policy.decide, { policy: policy.policy })
    expect(one.execute(SELECT, []).rows).toHaveLength(2)
    one.close()
    made.exec("insert into t(id, a) values (3, 'three')")
    const two = new SqlGateway(made, policy.decide, { policy: policy.policy })
    expect(two.execute(SELECT, []).rows).toHaveLength(3)
    two.close()
  })

  it('is not handed to another policy: a policy that may not read the table is still refused', () => {
    const made = opened()
    const allowed = asked(['t'])
    const one = new SqlGateway(made, allowed.decide, { policy: allowed.policy })
    one.execute(SELECT, [])
    one.close()
    const other = asked(['u'])
    const two = new SqlGateway(made, other.decide, { policy: other.policy })
    expect(() => two.execute(SELECT, [])).toThrow()
    expect(two.violated).toBe(true)
    two.close()
    const again = new SqlGateway(made, other.decide, { policy: other.policy })
    expect(() => again.execute(SELECT, [])).toThrow()
    expect(again.violated).toBe(true)
    again.close()
  })

  it('is dropped when the schema changes: a statement over all columns gives the columns of now', () => {
    const made = opened()
    const policy = asked(['t'])
    const all = 'select * from t order by id limit 10'
    const one = new SqlGateway(made, policy.decide, { policy: policy.policy })
    expect(one.execute(all, []).columns).toEqual(['id', 'a'])
    one.close()
    made.exec('alter table t add column b text')
    const two = new SqlGateway(made, policy.decide, { policy: policy.policy })
    const read = two.execute(all, [])
    two.close()
    expect(read.columns).toEqual(['id', 'a', 'b'])
    expect(read.rows[0]).toHaveLength(3)
  })

  it('keeps telling the row an insert made, each time it runs', () => {
    const made = opened()
    const tables = [['t'], [], []] as const
    const insert = 'insert into t(a) values (?)'
    const ids: (bigint | null)[] = []
    for (const text of ['x', 'y', 'z']) {
      const gateway = new SqlGateway(made, participantDecision(...tables), {
        policy: participantPolicy(...tables),
      })
      ids.push(gateway.execute(insert, [text]).lastInsertRowid)
      expect(gateway.execute('select count(*) from t limit 1', []).lastInsertRowid).toBeNull()
      gateway.close()
    }
    expect(ids).toEqual([3n, 4n, 5n])
  })

  it('counts rows against the ceiling of the gateway that runs it', () => {
    const made = opened()
    const policy = asked(['t'])
    const wide = new SqlGateway(made, policy.decide, { policy: policy.policy, maxRows: 10 })
    expect(wide.execute(SELECT, []).rows).toHaveLength(2)
    wide.close()
    const narrow = new SqlGateway(made, policy.decide, { policy: policy.policy, maxRows: 1 })
    expect(() => narrow.execute(SELECT, [])).toThrow()
    expect(narrow.rowLimitHit).toBe(true)
    narrow.close()
    const after = new SqlGateway(made, policy.decide, { policy: policy.policy, maxRows: 10 })
    expect(after.execute(SELECT, []).rows).toHaveLength(2)
    after.close()
  })

  it('is compiled each time by a gateway that names no policy', () => {
    const made = opened()
    const first = asked(['t'])
    new SqlGateway(made, first.decide).execute(SELECT, [])
    const second = asked(['t'])
    new SqlGateway(made, second.decide).execute(SELECT, [])
    expect(second.count.asks).toBe(first.count.asks)
    expect(second.count.asks).toBeGreaterThan(0)
  })
})

describe('the name of a policy', () => {
  it('is the same for the same tables in another order, and differs when a table differs', () => {
    expect(readPolicy(['b', 'a'])).toBe(readPolicy(['a', 'b']))
    expect(readPolicy(['a'])).not.toBe(readPolicy(['a', 'b']))
    expect(participantPolicy(['a'], ['b'], ['F'])).toBe(participantPolicy(['a'], ['b'], ['f']))
    expect(participantPolicy(['a'], ['b'], [])).not.toBe(participantPolicy(['b'], ['a'], []))
    expect(participantPolicy(['a'], [], [])).not.toBe(readPolicy(['a']))
  })
})
