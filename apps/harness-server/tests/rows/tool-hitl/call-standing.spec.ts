import { Context } from '@deepseek-ai/cordis'
import { OriginSchema } from '@omne-harness/human-intervention'
import { tenantCodec } from '@omne-harness/legal-identity'
import type { ToolCallId } from '@omne-harness/tool-contract'
import { testingTenant } from '@omne-harness/tool-contract/testing'
import { describe, expect, it } from 'vitest'
import { localityKey, type Here, type Locality } from '../../../src/locality/index.ts'
import {
  callStandingsHere,
  callsOnSlots,
  TOOL_CALL_STANDING_TOPIC,
  type CallScheduler,
  type CallStanding,
  type StandingQuestion,
} from '../../../src/rows/tool-hitl/call-standing.ts'
import { toolOriginStanding } from '../../../src/rows/tool-hitl/host.ts'

const QUESTION: StandingQuestion = { tenant: 't', call: 'call-1', wait: 'w' }
const tenant = testingTenant(`org_${'1'.repeat(26)}`, `acc_${'2'.repeat(26)}`)
const TENANT = tenantCodec.encode(tenant)
const queueing = (scheduled: unknown[]): CallScheduler => ({
  async schedule(input) {
    scheduled.push(input)
    return { ok: { queued: true } }
  },
})
const FULL = { failure: { kind: 'unavailable', dependency: 'host', diagnostic: 'full' } } as const
type There = CallStanding | 'down' | 'silent' | 'garbled'

/** A worker that asks the others over a wire of JSON; each other slot answers as the case says. */
async function asking(
  here: CallStanding,
  there: Readonly<Record<string, There>>,
  self = 'worker-1',
  host: (scheduled: unknown[]) => CallScheduler | undefined = queueing,
) {
  const ctx = new Context()
  const seen: unknown[] = []
  let withdrawn = 0
  let side: Here<never, unknown> | undefined
  ctx.provide(localityKey)
  ctx.set(localityKey, {
    slots: () => ['worker-1', ...Object.keys(there)],
    selfSlot: () => (self === '' ? undefined : self),
    body(topic: string, of: (asking: never) => { slot: string }, answering: Here<never, unknown>) {
      expect(topic).toBe(TOOL_CALL_STANDING_TOPIC)
      side = answering
      return {
        async ask(raw: never) {
          const state = there[of(raw).slot]
          if (state === 'down') return { kind: 'unavailable', diagnostic: 'unit_holder_down' }
          if (state === 'silent') return { kind: 'unknown', diagnostic: 'no answer' }
          const given = answering.unpackAsking!(JSON.parse(JSON.stringify(raw)))
          seen.push(given)
          const said = state === 'garbled' ? { standing: 'maybe' } : { standing: state }
          const answer = answering.read(JSON.parse(JSON.stringify(said)))
          return answer === undefined
            ? { kind: 'unknown', diagnostic: 'unreadable' }
            : { kind: 'answered', answer }
        },
        withdraw: () => void (withdrawn += 1),
      }
    },
  } as unknown as Locality)
  const scheduled: unknown[] = []
  let calls: ReturnType<typeof callsOnSlots> | undefined
  const fiber = ctx.plugin(function asker(child: Context) {
    calls = callsOnSlots(
      child,
      async () => here,
      () => host(scheduled),
    )
  })
  await fiber
  return {
    ask: calls!.standing,
    schedule: () => calls!.schedule({ tenant, call: 'call-1' as ToolCallId }),
    answers: (question: unknown) => side!.answer(side!.unpackAsking!(question) as never),
    reads: (raw: unknown) => side!.unpackAsking!(raw),
    scheduled,
    seen,
    withdrawn: () => withdrawn,
    dispose: () => fiber.dispose(),
  }
}

describe('whether the call a card belongs to still waits, asked in the worker the person answers in', () => {
  it.each([
    ['another worker keeps the wait open', 'absent', { 'worker-2': 'in-progress' }, 'in-progress'],
    [
      'the third one does',
      'absent',
      { 'worker-2': 'absent', 'worker-3': 'in-progress' },
      'in-progress',
    ],
    ['another worker closed it', 'absent', { 'worker-2': 'ended' }, 'ended'],
    [
      'this worker keeps it, whatever the others do',
      'in-progress',
      { 'worker-2': 'down' },
      'in-progress',
    ],
    ['no worker has such a call', 'absent', { 'worker-2': 'absent' }, 'absent'],
    ['the worker that may keep it is down', 'absent', { 'worker-2': 'down' }, 'unknown'],
    ['it does not answer', 'absent', { 'worker-2': 'silent' }, 'unknown'],
    ['its answer cannot be read', 'absent', { 'worker-2': 'garbled' }, 'unknown'],
    ['it cannot read its own ledger', 'absent', { 'worker-2': 'unknown' }, 'unknown'],
    ['this worker cannot read its own', 'unknown', { 'worker-2': 'absent' }, 'unknown'],
    [
      'this worker cannot read its own and another keeps it',
      'unknown',
      { 'worker-2': 'in-progress' },
      'in-progress',
    ],
  ] as const)('%s', async (_name, here, there, wanted) => {
    expect(await (await asking(here, there)).ask(QUESTION)).toBe(wanted)
  })

  it('names the slot, the tenant, the call and its wait to the other worker, and no wait when the call itself is asked after', async () => {
    const { ask, seen } = await asking('absent', { 'worker-2': 'absent' })
    await ask(QUESTION)
    await ask({ tenant: 't', call: 'call-1' })
    expect(seen).toEqual([
      { ...QUESTION, slot: 'worker-2' },
      { tenant: 't', call: 'call-1', slot: 'worker-2' },
    ])
  })

  it('a process that is the only one asks itself, and so does one whose way to the others is gone', async () => {
    expect(await (await asking('ended', { 'worker-2': 'in-progress' }, '')).ask(QUESTION)).toBe(
      'ended',
    )
    const gone = await asking('absent', { 'worker-2': 'in-progress' })
    await gone.dispose()
    expect(gone.withdrawn()).toBe(1)
    expect(await gone.ask(QUESTION)).toBe('absent')
  })
})

describe('driving on the call whose card was answered', () => {
  const DRIVE = { tenant: TENANT.ok ? TENANT.value : '', call: 'call-1', drive: true }

  it('the worker that keeps the call schedules it, and the one the person answered in leaves it alone', async () => {
    const asker = await asking('absent', { 'worker-2': 'in-progress' })
    expect(await asker.schedule()).toEqual({ ok: { queued: true } })
    expect([asker.seen, asker.scheduled]).toEqual([[{ ...DRIVE, slot: 'worker-2' }], []])
    const keeper = await asking('in-progress', { 'worker-2': 'absent' })
    expect(await keeper.answers({ ...DRIVE, slot: 'worker-1' })).toEqual({
      standing: 'in-progress',
    })
    expect(keeper.scheduled).toEqual([{ tenant, call: 'call-1' }])
  })

  it('a call this worker keeps is scheduled here, and no other worker is asked', async () => {
    const own = await asking('in-progress', { 'worker-2': 'in-progress' })
    expect(await own.schedule()).toEqual({ ok: { queued: true } })
    expect([own.scheduled, own.seen]).toEqual([[{ tenant, call: 'call-1' }], []])
  })

  it('asking whether a call still waits schedules nothing', async () => {
    const keeper = await asking('in-progress', {})
    expect(await keeper.answers({ ...DRIVE, drive: undefined, slot: 'worker-1' })).toEqual({
      standing: 'in-progress',
    })
    expect(await keeper.ask(QUESTION)).toBe('in-progress')
    expect(keeper.scheduled).toEqual([])
  })

  it.each([
    ['no worker keeps it', 'absent', { 'worker-2': 'absent' }, queueing, 'absent'],
    ['the worker that may keep it is down', 'absent', { 'worker-2': 'down' }, queueing, 'unknown'],
    [
      'the queue here is full',
      'in-progress',
      {},
      () => ({ schedule: async () => FULL }),
      'unknown',
    ],
    ['no host is installed here', 'in-progress', {}, () => undefined, 'unknown'],
  ] as const)('says it was not scheduled when %s', async (_name, here, there, host, why) => {
    const { schedule } = await asking(here, there, 'worker-1', host)
    expect(await schedule()).toMatchObject({ failure: { kind: 'unavailable', diagnostic: why } })
  })

  it.each([
    [{ ...DRIVE, call: 7, slot: 'worker-1' }],
    [{ ...DRIVE, wait: 7, slot: 'worker-1' }],
    [{ tenant: 't', slot: 'worker-1' }],
    [null],
  ])('a question it cannot read is not taken up: %o', async raw => {
    expect((await asking('in-progress', {})).reads(raw)).toBeUndefined()
  })
})

it('a card of a call holds while its wait is open, and no longer when it closed or no worker has it', async () => {
  const origin = OriginSchema.parse({
    kind: 'tool',
    originRef: 'call-1',
    toolCallRef: 'call-1',
    wait: { owner: 'tool', waitId: 'w', incarnation: 'one', destination: 'harness.hitl' },
    positionRef: 'w',
    adoptionRef: 'v1',
    sessionRef: 'session-1',
  })
  const asked: unknown[] = []
  const said = (standing: CallStanding) =>
    toolOriginStanding(
      {
        storage: {} as never,
        owners: {
          sessions: () => undefined,
          calls: async question => {
            asked.push(question)
            return standing
          },
        },
      },
      't',
    )!(origin)
  expect(await said('in-progress')).toBe('in-progress')
  expect(asked).toEqual([QUESTION])
  expect(await said('ended')).toBe('ended')
  expect(await said('absent')).toBe('ended')
  expect(await said('unknown')).toBe('unknown')
})

it.each([
  ['open', 'in-progress'],
  ['opening', 'in-progress'],
  ['closed', 'ended'],
  [undefined, 'absent'],
] as const)('the ledger of this slot keeps the wait as %s: %s', async (phase, wanted) => {
  const records =
    phase === undefined ? [] : [{ key: 'wait:w', record: { wait: { record: { phase } } } }]
  const here = callStandingsHere(
    {
      read: async () => ({
        kind: 'read',
        requestKey: 'k',
        output: { revision: '1', records, definitions: [] },
      }),
    } as never,
    () => ({ lookup: async () => ({ kind: 'ready', domain: {} }) }) as never,
  )
  expect(await here(QUESTION)).toBe(wanted)
})
