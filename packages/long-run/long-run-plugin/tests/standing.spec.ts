import type { Context } from '@deepseek-ai/cordis'
import { longRunTellingKey } from '@omne-harness/long-run-cordis-contract/cordis'
import { tenantCodec } from '@omne-harness/legal-identity'
import { describe, expect, it } from 'vitest'
import { longRunBlocks, longRunConditions, OPEN_LINES_NEED, openLines } from '../src/standing.ts'

const parsed = tenantCodec.parse(
  JSON.stringify({ organization: `org_${'a'.repeat(26)}`, account: `acc_${'1'.repeat(26)}` }),
)
if (!parsed.ok) throw new Error('fixture tenant')
const TENANT = parsed.value
const access = { principal: 'x', tenant: TENANT, session: 'session-1' } as never
const TOLD = { asked: { asks: ['R1 首页快'] }, open: { yours: 1 } }

function over(service: object | undefined) {
  return { get: (key: unknown) => (key === longRunTellingKey ? service : undefined) } as Context
}

describe('the two blocks of a conversation', () => {
  const both = async (answer: unknown) => {
    let reads = 0
    const service = { told: async () => ((reads += 1), answer) }
    const { asked, open } = longRunBlocks(over(service))
    const values = await Promise.all([asked, open].map(each => each.read(access, {} as never)))
    return { values, reads }
  }

  it('are both made of one read', async () => {
    const { values, reads } = await both({ kind: 'read', value: TOLD })
    expect(values).toEqual([TOLD.asked, TOLD.open])
    expect(reads).toBe(1)
  })

  it('are not there without a book, and not known while it cannot be read or long runs are away', async () => {
    expect((await both({ kind: 'read', value: null })).values).toEqual([null, null])
    expect((await both({ kind: 'unavailable' })).values).toEqual([undefined, undefined])
    const away = longRunBlocks(over(undefined))
    expect(await away.asked.read(access, {} as never)).toBeUndefined()
  })
})

describe('the conversations that have a book', () => {
  const listed = async (service: object | undefined) => {
    const [block] = (openLines(over(service)).blocks ?? []) as unknown as readonly {
      supply(asked: object): Promise<unknown>
    }[]
    return block?.supply({ tenant: TENANT })
  }

  it('are what the conditions of the tool are judged by, one the opposite of the other', async () => {
    const lines = async () => ({ kind: 'read', value: new Set(['line-1', 'line-2']) })
    expect(JSON.stringify(await listed({ lines }))).toContain('line-2')
    expect(longRunConditions['long-run-open'].when).toEqual([{ listed: OPEN_LINES_NEED }])
    expect(longRunConditions['long-run-not-open'].when).toEqual([{ notListed: OPEN_LINES_NEED }])
  })

  it('are not known, never none, while they cannot be read', async () => {
    const lines = async () => ({ kind: 'unavailable' })
    expect(await listed({ lines })).toEqual({ kind: 'unavailable' })
    expect(await listed(undefined)).toEqual({ kind: 'unavailable' })
  })
})
