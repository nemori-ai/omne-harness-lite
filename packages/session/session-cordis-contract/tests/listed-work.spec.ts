import { describe, expect, it } from 'vitest'
import type { TenantId } from '@omne-harness/legal-identity'
import {
  listedWorkContribution,
  type ListedWorkSource,
} from '@omne-harness/session-cordis-contract/cordis'

const T1 = 't1' as unknown as TenantId
const LIST = [{ line: 's1', says: null }]
const asked: unknown[] = []
const contribution = listedWorkContribution({
  key: 'probe.work' as never,
  need: 'session.driven-work',
  purpose: 'which works go on by themselves',
  read: (async (tenant: TenantId) => (
    asked.push(tenant),
    LIST
  )) as unknown as ListedWorkSource['read'],
})

describe('a list of works as a block of the tenant', () => {
  it('is read anew for the tenant that asks, for the coordinator, and cannot be left out', async () => {
    const [block] = contribution.blocks as unknown as [{ declaration: object; supply: Function }]
    expect(block.declaration).toMatchObject({
      key: 'probe.work',
      consumers: ['coordinator'],
      required: true,
      carriesPrevious: false,
      volatility: 'per-read',
    })
    expect([await block.supply({ tenant: T1 }), asked]).toEqual([LIST, [T1]])
  })

  it('answers the one need it was given, which goes on without it', () => {
    expect(contribution.needs).toMatchObject([
      {
        key: 'probe.work',
        need: {
          name: 'session.driven-work',
          consumer: 'coordinator',
          purpose: 'which works go on by themselves',
          necessity: 'optional',
        },
      },
    ])
  })

  it('holds a line and what is told of it: an empty name or an empty word is no work', () => {
    const { shape } = (contribution.needs as unknown as [{ need: { shape: Schema } }])[0].need
    const takes = (value: unknown) => shape.safeParse(value).success
    expect([[], LIST, [{ line: 'a line of works', says: 'busy' }]].map(takes)).toEqual([
      true,
      true,
      true,
    ])
    expect(
      [[{ line: '', says: null }], [{ line: 's1', says: '' }], [{ line: 's1' }]].map(takes),
    ).toEqual([false, false, false])
  })
})
type Schema = Readonly<{ safeParse(value: unknown): Readonly<{ success: boolean }> }>
