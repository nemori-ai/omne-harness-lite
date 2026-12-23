import { describe, expect, it } from 'vitest'
import type { Principal } from '@omne-harness/access-cordis-contract'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import { answerCard } from '../../../src/rows/browser/handoff-cards.ts'

const tenantOf = (account: string): TenantId => {
  const parsed = tenantCodec.parse(
    JSON.stringify({ organization: 'org_0123456789abcdefghjkmnpqrs', account }),
  )
  if (!parsed.ok) throw new Error('tenant fixture did not parse')
  return parsed.value
}
const tenant = tenantOf('acc_0123456789abcdefghjkmnpqrs')

type Asked = [operation: string, body: Record<string, any>]
const ref = { request: { requestId: 'r' }, cardId: 'h1' }
const item = (call: string) => ({
  origin: { kind: 'tool', toolCallRef: call },
  card: { kind: 'pending', ref: { ...ref, call }, revision: '3' },
})
const page = (calls: readonly string[], next: string | null = null) => ({
  outcome: 'succeeded',
  body: { items: calls.map(item), next },
})
const decided = { outcome: 'succeeded', body: { kind: 'decided' } }

async function answer(
  answers: readonly unknown[],
  waits: 'yes' | 'no' | 'unknown' = 'no',
  did: 'done' | 'cannot' = 'done',
) {
  const asked: Asked[] = []
  const left = [...answers]
  const said = await answerCard(
    (async (operation: string, body: Record<string, any>) => {
      asked.push([operation, body])
      return left.shift()
    }) as never,
    async () => waits,
    { tenant, call: 'call-1', did, id: 'browser-return/call-1' },
  )
  return { said, asked }
}

describe('giving a tab back as the answer to its card', () => {
  it('picks the card of the call among those that wait, on whatever page, and answers it as its options say', async () => {
    const { said, asked } = await answer([page(['call-7'], 'more'), page(['call-1']), decided])
    expect(said).toBe('answered')
    expect(asked.map(([operation, body]) => [operation, body['cursor'] ?? null])).toEqual([
      ['list-cards', null],
      ['list-cards', 'more'],
      ['submit-reply', null],
    ])
    expect(asked[2]?.[1]).toMatchObject({
      card: { ...ref, call: 'call-1' },
      expectedRevision: '3',
      reply: { kind: 'selection', optionId: 'o1' },
      replyId: 'browser-return/call-1',
    })
    const cannot = await answer([page(['call-1']), decided], 'no', 'cannot')
    expect(cannot.asked[1]?.[1]['reply']).toEqual({ kind: 'selection', optionId: 'o2' })
  })

  it.each([
    ['answered before', { outcome: 'succeeded', body: { kind: 'already-decided' } }, 'answered'],
    ['closed meanwhile', { outcome: 'succeeded', body: { kind: 'invalidated' } }, 'gone'],
    ['changed meanwhile', { outcome: 'conflict' }, 'waits'],
    ['nobody knows', { outcome: 'unknown' }, 'unknown'],
    ['not executed', undefined, 'unknown'],
  ])('says of a card %s', async (_name, submitted, said) => {
    expect((await answer([page(['call-1']), submitted])).said).toBe(said)
  })

  it('asks the call itself when no card of it waits', async () => {
    expect((await answer([page([])], 'no')).said).toBe('gone')
    expect((await answer([page([])], 'yes')).said).toBe('waits')
    expect((await answer([page([])], 'unknown')).said).toBe('unknown')
    expect((await answer([{ outcome: 'basis-unavailable' }])).said).toBe('unknown')
  })
})
