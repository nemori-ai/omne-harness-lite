import { Context } from '@deepseek-ai/cordis'
import { OriginSchema } from '@omne-harness/human-intervention'
import { describe, expect, it } from 'vitest'
import { localityKey, type Here, type Locality } from '../../../src/locality/index.ts'
import {
  callStandingsHere,
  callStandingsOnSlots,
  TOOL_CALL_STANDING_TOPIC,
  type CallStanding,
  type CallStandings,
  type StandingQuestion,
} from '../../../src/rows/tool-hitl/call-standing.ts'
import { toolOriginStanding } from '../../../src/rows/tool-hitl/host.ts'

const QUESTION: StandingQuestion = { tenant: 't', call: 'call-1', wait: 'w' }
type There = CallStanding | 'down' | 'silent' | 'garbled'

/** A worker that asks the others over a wire of JSON; each other slot answers as the case says. */
async function asking(
  here: CallStanding,
  there: Readonly<Record<string, There>>,
  self = 'worker-1',
) {
  const ctx = new Context()
  const seen: unknown[] = []
  let withdrawn = 0
  ctx.provide(localityKey)
  ctx.set(localityKey, {
    slots: () => ['worker-1', ...Object.keys(there)],
    selfSlot: () => (self === '' ? undefined : self),
    body(topic: string, of: (asking: never) => { slot: string }, side: Here<never, unknown>) {
      expect(topic).toBe(TOOL_CALL_STANDING_TOPIC)
      return {
        async ask(raw: never) {
          const state = there[of(raw).slot]
          if (state === 'down') return { kind: 'unavailable', diagnostic: 'unit_holder_down' }
          if (state === 'silent') return { kind: 'unknown', diagnostic: 'no answer' }
          const given = side.unpackAsking!(JSON.parse(JSON.stringify(raw)))
          seen.push(given)
          const said = state === 'garbled' ? { standing: 'maybe' } : { standing: state }
          const answer = side.read(JSON.parse(JSON.stringify(said)))
          return answer === undefined
            ? { kind: 'unknown', diagnostic: 'unreadable' }
            : { kind: 'answered', answer }
        },
        withdraw: () => void (withdrawn += 1),
      }
    },
  } as unknown as Locality)
  let ask: CallStandings | undefined
  const fiber = ctx.plugin(function asker(child: Context) {
    ask = callStandingsOnSlots(child, async () => here)
  })
  await fiber
  return { ask: ask!, seen, withdrawn: () => withdrawn, dispose: () => fiber.dispose() }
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
