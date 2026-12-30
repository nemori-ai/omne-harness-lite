import { describe, expect, it } from 'vitest'
import { createGeneralValues } from '../src/model/general-values.ts'

const TENANT =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}'
const SETTING = { providerId: 'deep-research', definitionId: 'report', item: 'web-page' }
const OFF = { kind: 'boolean', value: false } as const

function values(described: unknown, answered: unknown) {
  const sent: unknown[] = []
  const give = (answer: unknown) => {
    if (answer instanceof Error) throw answer
    return answer
  }
  const client = {
    'describe-setting': async (body: unknown) => (sent.push(['describe', body]), give(described)),
    'set-setting': async (...asked: unknown[]) => (sent.push(['set', ...asked]), give(answered)),
  }
  return { sent, values: createGeneralValues(client as never, () => 'op-1') }
}
const READ = { outcome: 'succeeded', body: { item: { revision: '7' } } }

describe('a setting of no asset, set from another page', () => {
  it('is written over the revision it was read at', async () => {
    const { sent, values: general } = values(READ, { outcome: 'succeeded', body: {} })
    expect(await general.set(TENANT, SETTING, OFF)).toBeNull()
    const target = {
      tenant: expect.anything(),
      owner: { kind: 'independent', providerId: 'deep-research', definitionId: 'report' },
      item: 'web-page',
    }
    expect(sent).toEqual([
      ['describe', target],
      [
        'set',
        {
          ...target,
          operation: 'op-1',
          expectedRevision: '7',
          value: { kind: 'ordinary', value: OFF },
        },
        { messageId: 'op-1' },
      ],
    ])
  })

  it.each([
    ['it holds already', READ, { outcome: 'no-change' }, null],
    ['it changed in between', READ, { outcome: 'conflict' }, 'conflict'],
    ['it is not there', { outcome: 'not-visible' }, READ, 'not-visible'],
    ['no answer came', READ, new Error('gone'), 'unknown'],
  ])('says what came of it when %s', async (_, described, answered, said) => {
    expect(await values(described, answered).values.set(TENANT, SETTING, OFF)).toBe(said)
  })

  it('asks nothing for a tenant it cannot read', async () => {
    const { sent, values: general } = values(READ, READ)
    expect(await general.set('nobody', SETTING, OFF)).toBe('invalid')
    expect(sent).toEqual([])
  })
})
