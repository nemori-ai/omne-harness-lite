import { parseInstant } from '@omne-harness/utc-instant'
import { expect, it } from 'vitest'
import { createBoundAccounts, type BoundAccountsPorts } from '../src/model/bound-accounts.ts'

const parsed = parseInstant('2027-01-01T00:05:00Z')
if (!parsed.ok) throw new Error('fixture instant')
const expiresAt = parsed.value
const START = Date.parse('2027-01-01T00:00:00Z')
const PLATFORM = 'slack/T1'
const turns = async () => {
  for (let turn = 0; turn < 10; turn += 1) await Promise.resolve()
}

function world() {
  let now = START
  const bound: { platform: string; account: string }[] = []
  const due: { at: number; fire: () => void }[] = []
  const script = { reads: 0, away: false }
  const answer = (body: unknown) =>
    script.away ? { outcome: 'unavailable' } : { outcome: 'succeeded', body }
  const client = {
    'list-bound-accounts': async () => {
      script.reads += 1
      return answer({ accounts: [...bound] })
    },
    'begin-account-binding': async () => answer({ code: 'ACDE3467', expiresAt }),
    'remove-account-binding': async () => {
      bound.length = 0
      return answer({})
    },
  } as unknown as BoundAccountsPorts['client']
  const model = createBoundAccounts({
    client,
    now: () => now,
    after(ms, fire) {
      const timer = { at: now + ms, fire }
      due.push(timer)
      return () => void due.splice(due.indexOf(timer), 1)
    },
  })
  return {
    bound,
    script,
    model,
    due,
    async passes(ms: number) {
      const end = now + ms
      for (let next = due[0]; next !== undefined && next.at <= end; next = due[0]) {
        due.shift()
        now = next.at
        next.fire()
        await turns()
      }
      now = end
    },
  }
}

it('shows a code until the account is bound, and looks no longer than somebody watches', async () => {
  const w = world()
  const stop = w.model.subscribe(() => {})
  await turns()
  expect(w.due).toEqual([])
  await w.model.asks(PLATFORM)
  expect(w.model.getState().code).toMatchObject({ platform: PLATFORM, code: 'ACDE3467' })
  await w.passes(6_000)
  expect(w.model.getState().code).not.toBeNull()
  w.bound.push({ platform: PLATFORM, account: 'U1' })
  await w.passes(3_000)
  expect(w.model.getState()).toMatchObject({ code: null, accounts: [{ account: 'U1' }] })
  expect(w.due).toEqual([])
  await w.model.asks(PLATFORM)
  stop()
  const { reads } = w.script
  await w.passes(60_000)
  expect(w.script.reads).toBe(reads)
})

it('lets go of a code that is out of its time', async () => {
  const w = world()
  w.model.subscribe(() => {})
  await w.model.asks(PLATFORM)
  await w.passes(301_000)
  expect(w.model.getState().code).toBeNull()
})

it('says so in words when it gets no code, cannot read, or does not know whether it took one off', async () => {
  const w = world()
  w.script.away = true
  await w.model.asks(PLATFORM)
  expect(w.model.getState().failed).toContain('没拿到绑定码')
  await w.model.takesOff(PLATFORM)
  expect(w.model.getState()).toMatchObject({ read: 'unavailable' })
  expect(w.model.getState().failed).toContain('不知道解绑了没有')
})
