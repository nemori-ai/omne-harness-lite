import type { Context } from '@deepseek-ai/cordis'
import { confirmOptionId } from '@omne-harness/goal-contract'
import { describe, expect, it } from 'vitest'
import { createGoalCards } from '../src/cards.ts'
import type { GoalHost } from '../src/host.ts'

const TENANT = JSON.stringify({
  organization: `org_${'a'.repeat(26)}`,
  account: `acc_${'1'.repeat(26)}`,
})
const NONE = { kind: 'read', value: null }
const AWAY = { kind: 'unavailable' }
type Card = Readonly<{ cardId: string; reply?: Readonly<{ kind: string; optionId?: string }> }>

function answered(
  cards: readonly Card[] | undefined,
  issued: unknown = { ok: 'the coordinator' },
  tenant = TENANT,
) {
  const asked: unknown[] = []
  const host = {
    workPrincipals: () =>
      issued === 'absent'
        ? undefined
        : { forSession: async (whose: unknown) => (asked.push(whose), issued) },
    decidedCards: async (_ctx: Context, access: unknown) => (asked.push(access), cards),
    deciderOf: () => 'the member',
  } as unknown as GoalHost
  const read = createGoalCards({} as Context, host).answered(tenant, 'session-1', 'call-1' as never)
  return read.then(value => ({ value, asked }))
}
const chosen = (optionId: string): Card => ({
  cardId: 'goal',
  reply: { kind: 'selection', optionId },
})

describe('the card a proposed goal put up, read back', () => {
  it('is read as the coordinator of the session whose call put it up', async () => {
    const { asked } = await answered([])
    expect(asked).toMatchObject([
      { actor: 'coordinator', session: 'session-1' },
      { principal: 'the coordinator', call: 'call-1' },
    ])
  })

  it('is no answer while nobody replied, on another card, or for a session that may not be read', async () => {
    expect((await answered([])).value).toEqual(NONE)
    expect((await answered([{ cardId: 'goal' }])).value).toEqual(NONE)
    expect((await answered([{ ...chosen('x'), cardId: 'other' }])).value).toEqual(NONE)
    expect((await answered([], { failure: { kind: 'denied' } })).value).toEqual(NONE)
    expect((await answered([chosen('x')], undefined, 'nobody')).value).toEqual(NONE)
  })

  it('is not known, rather than unanswered, when who reads it or the cards are not to be had', async () => {
    expect((await answered([], 'absent')).value).toEqual(AWAY)
    expect((await answered([], { failure: { kind: 'unavailable' } })).value).toEqual(AWAY)
    expect((await answered(undefined)).value).toEqual(AWAY)
  })

  it('confirms only by the option that names what was confirmed; any other reply declines', async () => {
    const base = { generation: 1, revision: 2, live: true }
    const digest = `sha256:${'a'.repeat(64)}`
    expect((await answered([chosen(confirmOptionId(base, digest))])).value).toMatchObject({
      value: { confirmed: true, digest, base },
    })
    const declined = { confirmed: false, digest: '', by: 'the member', byMember: true }
    expect((await answered([chosen('no')])).value).toMatchObject({ kind: 'read', value: declined })
    const said = [{ cardId: 'goal', reply: { kind: 'text' } }]
    expect((await answered(said)).value).toMatchObject({ kind: 'read', value: declined })
  })
})

describe('the card of a proposal that can no longer be confirmed', () => {
  const closing = (stopCall: GoalHost['stopCall'], tenant = TENANT) =>
    createGoalCards({} as Context, { stopCall } as unknown as GoalHost).close(
      tenant,
      'session-1',
      'ref-1',
    )

  it('is closed by stopping the call that waits for its answer', async () => {
    const stopped: unknown[] = []
    const answer = await closing(async (_ctx, call) => {
      stopped.push(call)
      return 'closed'
    })
    expect(answer).toBe('closed')
    expect(stopped).toMatchObject([{ session: 'session-1', reference: 'ref-1' }])
  })

  it('is not known to be closed when the call cannot be stopped now', async () => {
    expect(await closing(async () => 'unknown')).toBe('unknown')
    expect(await closing(() => Promise.reject(new Error('away')))).toBe('unknown')
  })

  it('of no tenant is no card', async () => {
    expect(await closing(() => Promise.reject(new Error('asked')), 'nobody')).toBe('closed')
  })
})
