import {
  ScheduleInstantSchema,
  ScheduleWorkSchema,
  type ScheduleDelivery,
  type ScheduleDeliveryCarrier,
  type ScheduleNoticeAnswer,
  type ScheduleNoticeStanding,
  type ScheduleNoticeState,
  type ScheduleResultCarrier,
} from '@omne-harness/schedule-contract'
import { describe, expect, it } from 'vitest'
import {
  handDelivery,
  resultNoticeOf,
  type DispatchDelivery,
} from '../../src/dispatch/deliveries.ts'
import { createDispatcher } from '../../src/dispatch/dispatcher.ts'
import type { NoticeFacts } from '../../src/dispatch/notices.ts'
import type { DispatchCommand } from '../../src/dispatch/types.ts'

const owner = { kind: 'tenant', tenantId: 't', ownerId: 'o' } as const
const at = ScheduleInstantSchema.parse('2026-12-02T00:00:00.000Z')
const facts = (state: ScheduleNoticeState, change: Partial<NoticeFacts> = {}): NoticeFacts => ({
  state,
  ref: null,
  refusal: null,
  ...change,
})
const delivery = (item: ScheduleDelivery['item'], ref: string | null): ScheduleDelivery => ({
  owner,
  author: { kind: 'human', actorRef: 'person:one' },
  jobId: 'job-1' as never,
  scheduleId: null,
  label: null,
  item,
  carrier: { kind: item, ref },
  target: item === 'return' ? 'ses_master' : null,
  operationKey: `job-1:${item}`,
  outcome: 'succeeded',
  asked: null,
  reason: null,
  executionRef: 'ses_child',
  result: { ref: 'job-1', seriesId: null, scheduledAt: null },
  content: { kind: 'job', jobId: 'job-1' as never, executionRef: 'ses_child' },
  at,
})
const item = (
  state: ScheduleNoticeState,
  of: ScheduleDelivery = delivery('return', null),
): DispatchDelivery => ({ delivery: of, facts: facts(state) })

type Answer = ScheduleNoticeAnswer | ScheduleNoticeStanding
function carriers(answers: Readonly<Record<string, () => Promise<Answer>>>) {
  const calls: string[] = []
  const keyOf = (carrier: ScheduleResultCarrier) =>
    carrier.ref === null ? carrier.kind : `${carrier.kind}:${carrier.ref}`
  const of = (carrier: ScheduleResultCarrier): ScheduleDeliveryCarrier | undefined => {
    const answer = answers[keyOf(carrier)]
    if (answer === undefined) return undefined
    return {
      hand: async given => (calls.push(`hand:${given.operationKey}`), answer() as never),
      query: async given => (calls.push(`query:${given.operationKey}`), answer() as never),
    }
  }
  return { of, calls }
}
function ports(
  of: ((carrier: ScheduleResultCarrier) => ScheduleDeliveryCarrier | undefined) | undefined,
) {
  const commits: DispatchCommand[] = []
  const commit = async (command: DispatchCommand) => (commits.push(command), true)
  return { commits, value: { owner, carrier: of, commit } }
}
const command = (of: ScheduleDelivery, from: NoticeFacts, next: NoticeFacts): DispatchCommand => ({
  kind: 'delivery',
  owner,
  jobId: of.jobId,
  item: of.item,
  from,
  next,
  at,
})

describe('handing one delivery of a concluded Job to its carrier', () => {
  it('waits while its carrier is not there, or the deployment has no carriers', async () => {
    const p = ports(carriers({}).of)
    expect(await handDelivery(p.value, item('pending'), at)).toBe(0)
    expect(await handDelivery({ ...p.value, carrier: undefined }, item('pending'), at)).toBe(0)
    expect(p.commits).toEqual([])
  })

  it('hands it under its operation key and records the receipt', async () => {
    const c = carriers({ return: async () => ({ kind: 'taken', ref: 'job-1:return' }) })
    const p = ports(c.of)
    expect(await handDelivery(p.value, item('pending'), at)).toBe(1)
    expect(c.calls).toEqual(['hand:job-1:return'])
    const of = delivery('return', null)
    expect(p.commits).toEqual([
      command(of, facts('pending'), facts('handed', { ref: 'job-1:return' })),
    ])
  })

  it('records an unknown receipt, asks after it the next time and does not hand it again while it is there', async () => {
    let answer: Answer = { kind: 'unknown' }
    const c = carriers({ return: async () => answer })
    const p = ports(c.of)
    expect(await handDelivery(p.value, item('pending'), at)).toBe(1)
    answer = { kind: 'taken', ref: 'job-1:return' }
    expect(await handDelivery(p.value, item('unknown'), at)).toBe(1)
    expect(c.calls).toEqual(['hand:job-1:return', 'query:job-1:return'])
    const of = delivery('return', null)
    expect(p.commits).toEqual([
      command(of, facts('pending'), facts('unknown')),
      command(of, facts('unknown'), facts('handed', { ref: 'job-1:return' })),
    ])
  })

  it('hands it again only after the carrier answers it has none, and takes a throwing carrier as unknown', async () => {
    const absent = carriers({ return: async () => ({ kind: 'absent' }) })
    const p = ports(absent.of)
    expect(await handDelivery(p.value, item('unknown'), at)).toBe(1)
    const throwing = carriers({
      return: async () => {
        throw new Error('lost')
      },
    })
    const q = ports(throwing.of)
    expect(await handDelivery(q.value, item('pending'), at)).toBe(1)
    const of = delivery('return', null)
    expect([absent.calls, [...p.commits, ...q.commits]]).toEqual([
      ['query:job-1:return'],
      [
        command(of, facts('unknown'), facts('pending')),
        command(of, facts('pending'), facts('unknown')),
      ],
    ])
  })

  it('never touches one handed or refused for good', async () => {
    const c = carriers({ return: async () => ({ kind: 'taken', ref: 'again' }) })
    const p = ports(c.of)
    expect([
      await handDelivery(p.value, item('handed'), at),
      await handDelivery(p.value, item('refused'), at),
    ]).toEqual([0, 0])
    expect([c.calls, p.commits]).toEqual([[], []])
  })
})

describe('a round of the dispatcher with deliveries', () => {
  it('hands each delivery to its own carrier: a published one is not handed again while the archive is retried', async () => {
    const publication = delivery('publication', 'pages')
    const archive = delivery('archive', 'drive')
    let archived: Answer = { kind: 'unavailable' }
    const c = carriers({
      'publication:pages': async () => ({ kind: 'taken', ref: 'p1' }),
      'archive:drive': async () => archived,
    })
    const commits: DispatchCommand[] = []
    const rows: DispatchDelivery[] = [
      { delivery: publication, facts: facts('pending') },
      { delivery: archive, facts: facts('pending') },
    ]
    const empty = { stale: [], due: [], active: false, watch: null, earliest: null, jobs: [] }
    const dispatcher = createDispatcher({
      owner,
      store: {
        pending: async () => ({
          kind: 'ok',
          value: {
            ...empty,
            notices: [],
            deliveries: rows.filter(row => row.facts.state === 'pending'),
          },
        }),
        commit: async (given: DispatchCommand) => {
          commits.push(given)
          if (given.kind === 'delivery') {
            const index = rows.findIndex(row => row.delivery.item === given.item)
            rows[index] = { ...(rows[index] as DispatchDelivery), facts: given.next }
          }
          return { kind: 'committed', replayed: false }
        },
        job: async () => ({ kind: 'ok', value: null }),
      },
      carrier: c.of,
      time: { now: () => Date.parse(at), after: () => () => {}, at: () => () => {} },
      policy: {
        intervalMs: 1000,
        gapMs: 1000,
        roundLimit: 5,
        classifyPages: 1,
        busyWaitMs: 1_800_000,
      },
    } as never)
    await dispatcher.round()
    archived = { kind: 'taken', ref: 'a1' }
    await dispatcher.round()
    // The first round goes on while it moves anything, so the archive is asked twice in it.
    expect(c.calls).toEqual([
      'hand:job-1:publication',
      'hand:job-1:archive',
      'hand:job-1:archive',
      'hand:job-1:archive',
    ])
    expect(commits.filter(given => given.kind === 'delivery')).toEqual([
      command(publication, facts('pending'), facts('handed', { ref: 'p1' })),
      command(archive, facts('pending'), facts('handed', { ref: 'a1' })),
    ])
  })
})

const agentWork = (policy: object) =>
  ScheduleWorkSchema.parse({
    kind: 'agent',
    instruction: { purpose: '整理周报' },
    session: { mode: 'existing', sessionRef: 'ses_one' },
    materials: [],
    returnTo: { kind: 'external', targetRef: 'ses_master' },
    resultPolicy: {
      audience: { kind: 'userDeliverable', target: { kind: 'owner' } },
      publication: { kind: 'provider', providerRef: 'session' },
      resultSeriesId: null,
      archive: { kind: 'none' },
      ...policy,
    },
  })

describe('what a published result tells its audience', () => {
  const handed = facts('handed', { ref: 'p1' })
  it('a publication that took tells notify, inbox each its own event, and silent none', () => {
    const told = (['notify', 'inbox', 'silent'] as const).map(attention =>
      resultNoticeOf(agentWork({ attention }), 'publication', handed),
    )
    expect(told).toEqual(['result.notify', 'result.inbox', null])
  })

  it('tells nothing while the publication has not taken, nor for the other items', () => {
    const work = agentWork({ attention: 'notify' })
    const states = (['pending', 'unknown', 'refused'] as const).map(state =>
      resultNoticeOf(work, 'publication', facts(state)),
    )
    const items = (['return', 'archive'] as const).map(item => resultNoticeOf(work, item, handed))
    expect([...states, ...items]).toEqual([null, null, null, null, null])
  })

  it('an internal audience, silent by the contract, and work with no result policy tell nothing', () => {
    const internal = agentWork({
      audience: { kind: 'masterInternal' },
      publication: { kind: 'none' },
      attention: 'silent',
    })
    const program = ScheduleWorkSchema.parse({ kind: 'program', programRef: 'p', input: {} })
    expect([
      resultNoticeOf(internal, 'publication', handed),
      resultNoticeOf(program, 'publication', handed),
      resultNoticeOf(null, 'publication', handed),
    ]).toEqual([null, null, null])
    expect(() =>
      agentWork({
        audience: { kind: 'masterInternal' },
        publication: { kind: 'none' },
        attention: 'notify',
      }),
    ).toThrow('Internal results require no publication and silent attention')
  })
})
