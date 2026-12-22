import { describe, expect, it } from 'vitest'
import type { Readings } from '../src/driver/lab.ts'
import { readerStartsBetween } from '../src/suites/new-session.ts'

const readings = (readers?: Readings['readers']): Readings => ({
  reads: [],
  commits: [],
  participants: [],
  queries: [],
  ...(readers === undefined ? {} : { readers }),
})

describe('the read Workers a new session started', () => {
  it('counts the starts and stays between two readings, tenant domains apart from the rest', () => {
    const before = readings([
      { domain: 'tenant/org_a', opened: 1, stayed: 0 },
      { domain: 'system.identity', opened: 2, stayed: 0 },
    ])
    const after = readings([
      { domain: 'tenant/org_a', opened: 3, stayed: 2 },
      { domain: 'tenant/org_a/unit', opened: 1, stayed: 0 },
      { domain: 'system.identity', opened: 2, stayed: 0 },
      { domain: 'session/t/s', opened: 1, stayed: 0 },
    ])
    expect(readerStartsBetween(before, after)).toEqual({
      tenantOpened: 3,
      tenantStayed: 2,
      otherOpened: 1,
    })
  })

  it('counts nothing where the provider gives no read Worker readings', () => {
    expect(readerStartsBetween(readings(), readings())).toEqual({
      tenantOpened: 0,
      tenantStayed: 0,
      otherOpened: 0,
    })
  })
})
