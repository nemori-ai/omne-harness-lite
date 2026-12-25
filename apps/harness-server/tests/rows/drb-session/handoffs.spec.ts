import { describe, expect, it } from 'vitest'
import { createDrbServices } from '@omne-harness/drb'
import { createMemoryStore, directoryKind, fakePorts, kindsOf } from '@omne-harness/drb/testing'
import type { Actor, DrbId, HandoffFate, Instant } from '@omne-harness/drb-contract'
import {
  createWorkLines,
  type InputFate,
  type SessionId,
  type WorkSnapshot,
} from '@omne-harness/session-contract'
import { drbHandoffs } from '../../../src/rows/drb-session/handoffs.ts'
import { drbTenantOf } from '../../../src/rows/drb-session/targets.ts'
import { fixtureTenant } from '../../entry/support.ts'

const TENANT = drbTenantOf(fixtureTenant('a'))!
const keyOf = (tenant: unknown) => JSON.stringify(tenant)
const ASKER = { tenant: TENANT, principal: 'ana' }
const PERSON: Actor = { kind: 'person', principal: 'ana' }
const idle = (session: string, more: object = {}): WorkSnapshot =>
  ({
    session,
    lifecycle: 'dormant',
    frozen: null,
    run: { kind: 'none' },
    pending: [],
    ...more,
  }) as unknown as WorkSnapshot

/** DRB's services with the real handoffs adapter over the work of sessions kept as records, and an intake that keeps what it was given. */
function world() {
  const sessions = new Map([
    [
      keyOf(fixtureTenant('a')),
      new Map([
        ['s-live', idle('s-live')],
        ['s-old', idle('s-old', { lifecycle: 'archived' })],
      ]),
    ],
    [keyOf(fixtureTenant('b')), new Map([['s-bob', idle('s-bob')]])],
  ])
  const ofTenant = (tenant: unknown) =>
    sessions.get(keyOf(tenant)) ?? new Map<string, WorkSnapshot>()
  const accepted: {
    session: string
    operation: unknown
    input: unknown
    text: unknown
    role: unknown
    principal: unknown
  }[] = []
  const live = { session: true }
  const asked: { session: unknown; input: unknown; principal: unknown; tenant: string }[] = []
  /** What Session answers for the fate of an input: a fate, a failure kind, or a throw. */
  const fate: { answer: InputFate | 'denied' | 'unavailable' | 'throws' } = { answer: 'denied' }
  /** The fate one session gives, in place of `answer`. */
  const fates = new Map<string, InputFate | 'denied'>()
  const system = 'drb-system'
  const away = { failure: { kind: 'unavailable', owner: 'session', diagnostic: 'away' } } as const
  const lines = createWorkLines<unknown>({
    read: async ({ tenant, session }) =>
      live.session ? (ofTenant(tenant).get(session) ?? 'none') : 'unavailable',
    async accept(request) {
      if (!live.session) return away
      const { continuedBy } = ofTenant(request.tenant).get(request.session)!
      if (continuedBy !== undefined)
        return { failure: { kind: 'continued', successor: continuedBy } }
      const value = request.value as unknown as {
        input: unknown
        message: { role: unknown; blocks: { text: unknown }[] }
      }
      accepted.push({
        session: request.session,
        operation: request.operation,
        input: value.input,
        text: value.message.blocks[0]?.text,
        role: value.message.role,
        principal: request.principal,
      })
      return { ok: {} }
    },
    async fate(request) {
      if (!live.session) return away
      asked.push({
        session: request.session,
        input: request.input,
        principal: request.principal,
        tenant: keyOf(request.tenant),
      })
      const answer = fates.get(request.session) ?? fate.answer
      if (answer === 'throws') throw new Error('the log cannot be read')
      if (answer === 'unavailable') return away
      return answer === 'denied' ? { failure: { kind: 'denied', action: 'fate' } } : { ok: answer }
    },
    cancelRun: async () => away,
  })
  const handoffs = drbHandoffs({
    standing: lines.standing,
    send: request => lines.send({ principal: system, ...request }),
    fate: request => lines.fate({ principal: system, ...request }),
  })
  const ports = fakePorts()
  let minted = 0
  const services = createDrbServices({
    store: createMemoryStore(),
    kinds: kindsOf({ workspace: directoryKind() }),
    ports: () => ({ ...ports.ports(), handoffs }),
    clock: { now: () => '2026-12-01T09:00:00.000Z' as Instant },
    mint: () => `drb_${String((minted += 1)).padStart(8, '0')}` as DrbId,
    kindTimeoutMs: 500,
  })
  async function make(): Promise<DrbId> {
    const made = await services.manage.create(ASKER, PERSON, {
      title: 'Spring',
      purpose: '',
      scope: '',
      members: [],
      request: 'make',
    })
    if (made.kind !== 'done') throw new Error(JSON.stringify(made))
    return made.value.drb.id
  }
  const hand = (drb: DrbId, to: string, request = 'h1') =>
    services.use.handoff(ASKER, PERSON, { drb, to, request, words: 'take the draft over' })
  const handoffsOf = async (drb: DrbId) => {
    const history = await services.manage.history(ASKER, drb, 0, 50)
    return history.kind === 'done'
      ? history.value.filter(each => each.what.kind === 'handoff').map(each => each.what)
      : history
  }
  const fateOf = async (drb: DrbId): Promise<readonly (HandoffFate | null)[]> => {
    const history = await services.manage.history(ASKER, drb, 0, 50, ['handoff'])
    if (history.kind !== 'done') throw new Error(JSON.stringify(history))
    return history.value.map(each => each.fate)
  }
  /** The first session hands its work on to the second, which is there only when `created`. */
  const handOn = (from: string, to: string, created = true) => {
    const mine = ofTenant(fixtureTenant('a'))
    const handed = { ...mine.get(from), continuedBy: to } as unknown as WorkSnapshot
    mine.set(from, handed)
    const relation = { kind: 'handoff', origin: from, chain: [from] }
    if (created) mine.set(to, idle(to, { line: from, relation }))
  }
  return { live, accepted, asked, fate, fates, make, hand, handoffsOf, fateOf, handOn }
}

const refused = (reason: string) => ({
  kind: 'refused',
  refusal: { code: 'refused-by-consumer', reason, next: expect.any(String) },
})

describe('handing a DRB over to a session: each cell of the table', () => {
  it('hands one input to a session that can take it, records one handoff, and answers handed', async () => {
    const w = world()
    const drb = await w.make()
    expect(await w.hand(drb, 's-live')).toEqual({ kind: 'done', value: null })
    expect(w.accepted.map(each => [each.session, each.text, each.role, each.principal])).toEqual([
      ['s-live', `接手 DRB ${drb}：take the draft over`, 'system_reminder', 'drb-system'],
    ])
    expect(await w.handoffsOf(drb)).toEqual([{ kind: 'handoff', to: 's-live', input: 'h1' }])
  })

  it('recalls the same request key: the same input again, so Session makes no second work, and one handoff', async () => {
    const w = world()
    const drb = await w.make()
    await w.hand(drb, 's-live')
    expect(await w.hand(drb, 's-live')).toEqual({ kind: 'done', value: null })
    const [first, second] = w.accepted
    expect([second?.operation, second?.input]).toEqual([first?.operation, first?.input])
    expect(await w.handoffsOf(drb)).toEqual([{ kind: 'handoff', to: 's-live', input: 'h1' }])
  })

  it('refuses an archived session, new key or the same, hands nothing and records nothing', async () => {
    const w = world()
    const drb = await w.make()
    const twice = [await w.hand(drb, 's-old'), await w.hand(drb, 's-old')]
    expect(twice).toEqual([refused('the session is archived'), refused('the session is archived')])
    expect([w.accepted, await w.handoffsOf(drb)]).toEqual([[], []])
  })

  it('refuses a session that is not there or is another tenant’s, new key or the same', async () => {
    const w = world()
    const drb = await w.make()
    const answers = [
      await w.hand(drb, 's-none'),
      await w.hand(drb, 's-none'),
      await w.hand(drb, 's-bob'),
      await w.hand(drb, 's-bob'),
    ]
    expect(answers).toEqual(Array(4).fill(refused('there is no such session of this tenant')))
    expect([w.accepted, await w.handoffsOf(drb)]).toEqual([[], []])
  })

  it('answers unavailable while Session is not there, new key or the same, and records nothing', async () => {
    const w = world()
    const drb = await w.make()
    w.live.session = false
    const twice = [await w.hand(drb, 's-live'), await w.hand(drb, 's-live')]
    expect(twice.map(each => each.kind)).toEqual(['basis-unavailable', 'basis-unavailable'])
    expect([w.accepted, await w.handoffsOf(drb)]).toEqual([[], []])
  })
})

describe('a DRB handed to a session that handed its work on', () => {
  it('goes to the session that goes on, once, though the one named is archived, and is recorded there', async () => {
    const w = world()
    const drb = await w.make()
    w.handOn('s-old', 's-next')
    for (let time = 0; time < 2; time += 1)
      expect(await w.hand(drb, 's-old')).toEqual({ kind: 'done', value: null })
    expect(w.accepted.map(each => each.session)).toEqual(['s-next', 's-next'])
    expect(w.accepted[1]?.operation).toEqual(w.accepted[0]?.operation)
    expect(await w.handoffsOf(drb)).toEqual([{ kind: 'handoff', to: 's-next', input: 'h1' }])
  })

  it('is refused when the session that goes on is archived, and waits while it is not created', async () => {
    const w = world()
    const drb = await w.make()
    w.handOn('s-live', 's-old', false)
    expect(await w.hand(drb, 's-live')).toEqual(refused('the session is archived'))
    const early = world()
    const other = await early.make()
    early.handOn('s-live', 's-next', false)
    expect((await early.hand(other, 's-live')).kind).toBe('basis-unavailable')
    expect([w.accepted, early.accepted, await early.handoffsOf(other)]).toEqual([[], [], []])
  })
})

const RUN = 'run-7' as never
const CELLS: readonly (readonly [
  string,
  InputFate | 'denied' | 'unavailable' | 'throws',
  HandoffFate,
])[] = [
  [
    'pending, never returned',
    { kind: 'pending', returnedFrom: null },
    { kind: 'waiting', returnedFrom: null },
  ],
  [
    'pending, returned from a run',
    { kind: 'pending', returnedFrom: RUN },
    { kind: 'waiting', returnedFrom: 'run-7' },
  ],
  ['taken', { kind: 'taken', run: RUN }, { kind: 'working', run: 'run-7' }],
  [
    'answered, the run still going',
    { kind: 'answered', run: RUN, terminal: 'active' },
    { kind: 'working', run: 'run-7' },
  ],
  [
    'answered, completed',
    { kind: 'answered', run: RUN, terminal: 'completed' },
    { kind: 'ended', outcome: 'completed', run: 'run-7' },
  ],
  [
    'answered, failed',
    { kind: 'answered', run: RUN, terminal: 'failed' },
    { kind: 'ended', outcome: 'failed', run: 'run-7' },
  ],
  [
    'answered, cancelled',
    { kind: 'answered', run: RUN, terminal: 'cancelled' },
    { kind: 'ended', outcome: 'cancelled', run: 'run-7' },
  ],
  [
    'settled with a cancel',
    { kind: 'settled', by: 'cancelled', run: RUN },
    { kind: 'settled', by: 'cancelled' },
  ],
  [
    'settled by archiving',
    { kind: 'settled', by: 'archived', run: null },
    { kind: 'settled', by: 'archived' },
  ],
  [
    'settled by freezing',
    { kind: 'settled', by: 'frozen', run: null },
    { kind: 'settled', by: 'frozen' },
  ],
  [
    'refused by the session',
    { kind: 'refused', reason: 'no such source' },
    { kind: 'not-taken', reason: 'no such source' },
  ],
  ['no such input, or one the caller may not read', 'denied', { kind: 'absent' }],
  ['a session that cannot be read now', 'unavailable', { kind: 'unavailable', reason: 'away' }],
  ['a read that throws', 'throws', { kind: 'unavailable', reason: 'the session did not answer' }],
]

describe('where a handoff went: each cell of the table, read from the fate of its input (DRB-20)', () => {
  it.each(CELLS)('%s', async (_name, answer, expected) => {
    const w = world()
    const drb = await w.make()
    await w.hand(drb, 's-live')
    w.fate.answer = answer
    expect(await w.fateOf(drb)).toEqual([expected])
  })

  it('asks after the very input it handed over, as DRB\u2019s own system part, in the asker\u2019s tenant', async () => {
    const w = world()
    const drb = await w.make()
    await w.hand(drb, 's-live')
    await w.fateOf(drb)
    expect(w.asked).toEqual([
      {
        session: 's-live',
        input: w.accepted[0]!.input,
        principal: 'drb-system',
        tenant: keyOf(fixtureTenant('a')),
      },
    ])
  })

  it('goes on in the next session when the one that took it handed its work on: it is not over with that run', async () => {
    const next = 's-next' as SessionId
    const answered = { kind: 'answered', run: RUN, terminal: 'completed' } as const
    const w = world()
    const drb = await w.make()
    await w.hand(drb, 's-live')
    const seen = []
    for (const fate of [{ kind: 'taken', run: RUN } as const, answered]) {
      w.fates.set('s-live', { ...fate, continuedBy: next })
      seen.push(...(await w.fateOf(drb)))
    }
    const goesOn = { kind: 'working', run: 'run-7', session: 's-next' }
    expect(seen).toEqual([goesOn, goesOn])
    expect(w.asked.map(each => each.session)).toEqual(['s-live', 's-live'])
  })

  it('follows an input that still waited into the next session, and waits there until it is forwarded', async () => {
    const w = world()
    const drb = await w.make()
    await w.hand(drb, 's-live')
    const pending = { kind: 'pending', returnedFrom: null } as const
    w.fates.set('s-live', { ...pending, continuedBy: 's-next' as SessionId })
    w.fates.set('s-next', 'denied')
    expect(await w.fateOf(drb)).toEqual([
      { kind: 'waiting', returnedFrom: null, session: 's-next' },
    ])
    w.fates.set('s-next', { ...pending, continuedBy: 's-last' as SessionId })
    w.fates.set('s-last', { kind: 'answered', run: RUN, terminal: 'completed' })
    expect(await w.fateOf(drb)).toEqual([
      { kind: 'ended', outcome: 'completed', run: 'run-7', session: 's-last' },
    ])
    expect(new Set(w.asked.map(each => each.input))).toEqual(new Set([w.accepted[0]!.input]))
  })

  it('answers unavailable while Session is not there', async () => {
    const w = world()
    const drb = await w.make()
    await w.hand(drb, 's-live')
    w.live.session = false
    expect(await w.fateOf(drb)).toEqual([{ kind: 'unavailable', reason: 'away' }])
  })
})
