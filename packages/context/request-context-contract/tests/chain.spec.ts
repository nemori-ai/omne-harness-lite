import { describe, expect, it } from 'vitest'
import { chainFor } from '../src/chain.ts'
import type { PrefixBreakReason } from '../src/values.ts'
import { tenant, tenantOf } from './fixtures.ts'

const CALL = 'mcall_adopted'
const inputOf = (purpose: string, adoptedTenant = tenant) =>
  ({
    identity: { purpose, access: { principal: 'p', tenant } },
    adopted: { call: { tenant: adoptedTenant, call: CALL } },
  }) as never

describe('the chain an assembled request states', () => {
  it.each([
    ['unchanged', 'none'],
    ['system-prompt-changed', 'system-prompt'],
    ['tool-set-changed', 'tool-set'],
    ['compaction', 'compaction'],
    ['extension-altered', 'extension'],
    ['content-withdrawn', 'withdrawn'],
    ['media-heard', 'media-heard'],
  ] as const)('continues the adopted call and names %s as %s', (reason, change) => {
    expect(chainFor(inputOf('main'), reason as PrefixBreakReason)).toEqual({
      followUp: 'expected',
      change,
      continues: CALL,
    })
  })

  it('begins a chain of its own on another model, with no adopted call, or with a call of another tenant', () => {
    const first = { followUp: 'expected', change: 'none', continues: null }
    expect(chainFor(inputOf('main'), 'model-changed')).toEqual(first)
    expect(
      chainFor({ ...(inputOf('main') as object), adopted: null } as never, 'unchanged'),
    ).toEqual(first)
    expect(chainFor(inputOf('main', tenantOf('1')), 'unchanged')).toEqual(first)
  })

  it('expects no follow-up of a request that is not the main loop', () => {
    expect(chainFor(inputOf('compaction'), 'unchanged')).toMatchObject({ followUp: 'none' })
  })
})
