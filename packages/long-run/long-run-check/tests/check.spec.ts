import { describe, expect, it } from 'vitest'
import type { ExtensionInput } from '@omne-harness/agent-contract'
import { accountCodec, organizationCodec, tenant } from '@omne-harness/legal-identity'
import type { Ends, LongRunOutcome } from '@omne-harness/long-run-contract'
import { createLongRunCheck, LONG_RUN_CHECK_MEMBERS } from '@omne-harness/long-run-check'

const organization = organizationCodec.parse('org_c0nf0rmance000000000000000')
const account = accountCodec.parse('acc_c0nf0rmance000000000000000')
if (!organization.ok || !account.ok) throw new Error('illegal test tenant')
const TENANT = tenant(organization.value, account.value)
const ending = (kind: string, position = 'before_terminal') =>
  ({
    position,
    execution: 'e1',
    passage: 'p1',
    subject: { proposed: { kind } },
  }) as unknown as ExtensionInput

function check(answer: LongRunOutcome<Ends>, session: string | null = 'line', isThere = true) {
  const asked: unknown[] = []
  const telling = {
    ending: async (_caller: unknown, input: unknown) => {
      asked.push(input)
      return answer
    },
  }
  const { invoke } = createLongRunCheck<string>({
    telling: () => (isThere ? (telling as never) : undefined),
    sessionOf: async () => session,
  })
  const run = (input = ending('complete')) =>
    invoke({ principal: 'work', tenant: TENANT }, LONG_RUN_CHECK_MEMBERS[0]!, input)
  return { asked, run }
}
const done = (value: Ends) => ({ kind: 'done', value, recalled: false }) as const
const OBSERVED = { kind: 'output', value: { kind: 'observed' } }

describe('the check before a round ends', () => {
  it('sends the round on while something needs an outcome, and asks as this one passage', async () => {
    const { asked, run } = check(done({ kind: 'send-on', text: 'x' }))
    expect(await run()).toMatchObject({ value: { kind: 'veto' } })
    expect(asked).toEqual([{ session: 'line', check: 'e1/p1' }])
  })

  it('lets it end otherwise', async () => {
    expect(await check(done({ kind: 'pass' })).run()).toEqual(OBSERVED)
  })

  it.each([
    ['a round that failed', ending('failed'), 'line'],
    ['another place of the loop', ending('complete', 'default.after_compaction'), 'line'],
    ['work of no session', ending('complete'), null],
  ])('asks nothing for %s', async (_what, input, session) => {
    const { asked, run } = check(done({ kind: 'send-on', text: 'x' }), session)
    expect([await run(input), asked]).toEqual([OBSERVED, []])
  })

  it('waits while the book, or long runs themselves, are away', async () => {
    const waits = { kind: 'invocationUnresolved' }
    expect(await check({ kind: 'basis-unavailable' }).run()).toMatchObject(waits)
    expect(await check({ kind: 'unknown' }).run()).toMatchObject(waits)
    expect(await check(done({ kind: 'pass' }), 'unavailable').run()).toMatchObject(waits)
    expect(await check(done({ kind: 'pass' }), 'line', false).run()).toMatchObject(waits)
  })

  it('does not take a refusal for a pass', async () => {
    const { run } = check({ kind: 'refused', reason: { kind: 'denied' } })
    expect(await run()).toMatchObject({ kind: 'errored' })
  })
})
