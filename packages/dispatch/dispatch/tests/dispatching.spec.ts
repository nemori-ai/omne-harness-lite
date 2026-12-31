import { describe, expect, it, vi } from 'vitest'
import type { DispatchId, SessionRef } from '@omne-harness/dispatch-contract'
import { reportInputOf } from '@omne-harness/dispatch'
import { FAKE_LOOP_BASIS, sessionNamed, tenantOf } from '@omne-harness/dispatch/testing'
import { ASKING, PARENT, TENANT, read, started, valueOf, world } from './world.ts'

const ASK = {
  mode: 'delegate',
  agent: 'helper',
  instruction: 'look into it',
  call: 'call-1',
} as const
const refused = (reason: string) => ({ kind: 'refused', reason })

describe('a dispatch is accepted once and creates one session (DP-06, DP-12)', () => {
  it('registers the dispatch, creates the session with the permission mode of the dispatcher now, and starts', async () => {
    const w = world()
    w.sessions.seat(TENANT, { session: PARENT, permission: 'never' })
    const outcome = await w.registry.dispatch(w.ctx(), { ...ASK, expectation: 'three bullets' })
    const dispatch = valueOf(outcome)
    expect(outcome).toMatchObject({ kind: 'done', recalled: false })
    expect(dispatch).toMatchObject({
      tenant: TENANT,
      dispatcher: PARENT,
      call: 'call-1',
      mode: 'delegate',
      agent: 'helper',
      expectation: 'three bullets',
      state: 'started',
      report: null,
      delivery: null,
    })
    expect(dispatch.id).toMatch(/^dsp_[0-9a-f]{64}$/u)
    expect(w.sessions.created).toHaveLength(1)
    expect(w.sessions.created[0]?.creation).toMatchObject({
      session: dispatch.session,
      permission: 'never',
      dispatch: {
        id: dispatch.id,
        mode: 'delegate',
        dispatcher: PARENT,
        instruction: 'look into it',
      },
    })
    expect(w.woken).toEqual([TENANT])
  })

  it('recalls the same dispatch when the same call asks again, and creates no second session', async () => {
    const w = world()
    const first = valueOf(await w.registry.dispatch(w.ctx(), ASK))
    const again = await w.registry.dispatch(w.ctx(), ASK)
    expect(again).toMatchObject({ kind: 'done', recalled: true, value: { id: first.id } })
    expect(w.sessions.created).toHaveLength(1)
    expect(w.store.rows(TENANT)).toHaveLength(1)
  })

  it('refuses another request under the identity of the same call', async () => {
    const w = world()
    await w.registry.dispatch(w.ctx(), ASK)
    expect(await w.registry.dispatch(w.ctx(), { ...ASK, instruction: 'something else' })).toEqual(
      refused('conflict'),
    )
    expect(await w.registry.dispatch(w.ctx(), { ...ASK, agent: 'coding' })).toEqual(
      refused('conflict'),
    )
    expect(w.definitions.graphAsked).toEqual([])
  })

  it('asks the storage as often for an inner step of a workflow as for any other dispatch', async () => {
    const w = world()
    const graph = { start: 'end', nodes: {} }
    const carrier = valueOf(
      await w.registry.dispatch(w.ctx(), { mode: 'workflow', graph, instruction: 'x', call: 'w' }),
    )
    const asked: string[] = []
    const store = w.store as unknown as Record<string, unknown>
    for (const [name, port] of Object.entries(store))
      if (typeof port === 'function')
        store[name] = (...given: unknown[]) => {
          asked.push(name)
          return port(...given)
        }
    const askedBy = async (session: SessionRef) => {
      asked.length = 0
      const made = valueOf(await w.registry.dispatch(w.ctx(session), ASK))
      return { isInnerStep: made.isInnerStep, asked: [...asked] }
    }
    const advanced = ['dispatch', 'apply', 'dispatch', 'dispatch', 'dispatch']
    const usual = ['dispatch', 'openOf', 'accept', ...advanced]
    expect(await askedBy(PARENT)).toEqual({ isInnerStep: false, asked: usual })
    expect(await askedBy(carrier.session)).toEqual({ isInnerStep: true, asked: usual })
  })

  it('creates the same session again when the creation had no known result', async () => {
    const w = world()
    w.sessions.createNext('unknown-created')
    const accepted = valueOf(await w.registry.dispatch(w.ctx(), ASK))
    expect(accepted.state).toBe('accepted')
    await w.rebuilt().reconcile(TENANT)
    expect((await read(w, accepted.id)).state).toBe('started')
    expect(w.sessions.created).toHaveLength(1)
    expect(w.sessions.created[0]?.creation.session).toBe(accepted.session)
  })

  it('withdraws a dispatch whose dispatcher is archived or gone before its session is created, and creates none', async () => {
    for (const gone of [false, true]) {
      const w = world()
      w.sessions.createNext('unknown')
      const accepted = valueOf(await w.registry.dispatch(w.ctx(), ASK))
      if (gone) w.sessions.remove(TENANT, PARENT)
      else w.sessions.archive(TENANT, PARENT)
      await w.registry.reconcile(TENANT)
      expect(await read(w, accepted.id)).toMatchObject({ state: 'withdrawn', stop: 'not-needed' })
      expect(w.sessions.created).toEqual([])
    }
  })

  it('takes no step, and does not fail, while a fact it needs cannot be read', async () => {
    const w = world()
    w.sessions.createNext('unknown')
    const accepted = valueOf(await w.registry.dispatch(w.ctx(), ASK))
    const begun = await started(w, 'call-2')
    w.sessions.fate(begun.session, { kind: 'ended', reply: 'done' })
    w.sessions.readable(false)
    await expect(w.registry.advance(TENANT, accepted.id)).resolves.toBeUndefined()
    await expect(w.registry.advance(TENANT, begun.id)).resolves.toBeUndefined()
    w.store.readable(false)
    await expect(w.registry.advance(TENANT, begun.id)).resolves.toBeUndefined()
    w.store.readable(true)
    w.sessions.readable(true)
    expect((await read(w, accepted.id)).state).toBe('accepted')
    expect((await read(w, begun.id)).state).toBe('started')
    expect(w.sessions.created).toHaveLength(1)
  })

  it('fails the dispatch with the reason when the session cannot be created', async () => {
    const w = world()
    w.sessions.createNext('failed')
    expect(valueOf(await w.registry.dispatch(w.ctx(), ASK))).toMatchObject({
      state: 'failed',
      failure: { cause: 'session-not-created', detail: 'the session could not be created' },
    })
  })

  it('does not know the outcome when the commit of the acceptance has no known result, and recalls it afterwards', async () => {
    const w = world()
    w.store.failNext('unknown-after-commit')
    expect(await w.registry.dispatch(w.ctx(), ASK)).toEqual({ kind: 'unknown' })
    expect(await w.registry.dispatch(w.ctx(), ASK)).toMatchObject({ kind: 'done', recalled: true })
    expect(w.store.rows(TENANT)).toHaveLength(1)
  })
})

describe('a dispatch that names a loop (C204, DP-13)', () => {
  const NAMED = { ...ASK, loop: 'careful' } as const
  const MISSING = 'the definition references no tool named Shell'

  it('is judged against the target definition as the dispatcher sees it; the record and the session to create carry the loop with its judgment', async () => {
    const w = world()
    const dispatch = valueOf(await w.registry.dispatch(w.ctx(), NAMED))
    const loop = { name: 'careful', basis: FAKE_LOOP_BASIS }
    expect(dispatch.loop).toEqual(loop)
    expect(w.definitions.fitAsked).toEqual([[TENANT, { loop: 'careful', agent: 'helper' }, PARENT]])
    expect(w.sessions.created[0]?.creation.dispatch.loop).toEqual(loop)
  })

  it('names none: nothing is asked, and the record carries none', async () => {
    const w = world()
    expect(valueOf(await w.registry.dispatch(w.ctx(), ASK)).loop).toBeNull()
    expect(
      valueOf(await w.registry.dispatch(w.ctx(), { ...ASK, call: 'call-2', loop: null })).loop,
    ).toBeNull()
    expect(w.definitions.fitAsked).toEqual([])
  })

  it('one that does not fit is refused with what is missing: nothing is registered and no session is created', async () => {
    const w = world()
    w.definitions.loop({ kind: 'unfit', detail: MISSING })
    expect(await w.registry.dispatch(w.ctx(), NAMED)).toEqual({
      kind: 'refused',
      reason: 'loop-unfit',
      detail: MISSING,
    })
    expect(w.store.rows(TENANT)).toEqual([])
    expect(w.sessions.created).toEqual([])
  })

  it('cannot be judged now: the basis is unavailable, and nothing is registered', async () => {
    const w = world()
    w.definitions.loop('unreadable')
    expect(await w.registry.dispatch(w.ctx(), NAMED)).toEqual({ kind: 'basis-unavailable' })
    expect(w.store.rows(TENANT)).toEqual([])
  })

  it('what is missing is said with its own refusal only: another refusal that comes first carries none', async () => {
    const w = world()
    const deep = sessionNamed('deep')
    w.sessions.seat(TENANT, { session: deep, room: 0 })
    w.definitions.loop({ kind: 'unfit', detail: MISSING })
    expect(await w.registry.dispatch(w.ctx(deep), NAMED)).toEqual(refused('too-deep'))
  })

  it('is not asked about under a definition the tenant does not see', async () => {
    const w = world()
    expect(await w.registry.dispatch(w.ctx(), { ...NAMED, agent: 'nobody' })).toEqual(
      refused('unknown-agent'),
    )
    expect(w.definitions.fitAsked).toEqual([])
  })

  it('asked again under the same call it is recalled without another judgment; another loop under that call is a conflict', async () => {
    const w = world()
    const first = valueOf(await w.registry.dispatch(w.ctx(), NAMED))
    w.definitions.loop({ kind: 'unfit', detail: MISSING })
    expect(await w.registry.dispatch(w.ctx(), NAMED)).toMatchObject({
      kind: 'done',
      recalled: true,
      value: { id: first.id, loop: first.loop },
    })
    expect(w.definitions.fitAsked).toHaveLength(1)
    expect(await w.registry.dispatch(w.ctx(), { ...NAMED, loop: 'other' })).toEqual(
      refused('conflict'),
    )
    expect(await w.registry.dispatch(w.ctx(), ASK)).toEqual(refused('conflict'))
    expect(w.store.rows(TENANT)).toHaveLength(1)
  })
})

describe('a workflow: a graph run in a session of its own, under the definition of the dispatcher (C305, C306)', () => {
  const GRAPH = { start: 'take', nodes: { take: { kind: 'take' } } }
  const RUN = {
    mode: 'workflow',
    graph: GRAPH,
    instruction: 'the eight items',
    call: 'call-run',
  } as const
  const PROBLEMS = [
    'node "ask": the kind "model" is not one a workflow has',
    'node "read": no tool named Shell',
  ]

  it('is checked by Agent against the dispatcher; the record and the session to create carry the graph and the definition the dispatcher runs', async () => {
    const w = world()
    const dispatch = valueOf(await w.registry.dispatch(w.ctx(), RUN))
    expect(dispatch).toMatchObject({
      mode: 'workflow',
      agent: 'coding',
      instruction: 'the eight items',
      expectation: null,
      shape: null,
      loop: { graph: GRAPH },
    })
    expect(w.definitions.graphAsked).toEqual([[TENANT, { graph: GRAPH, agent: 'coding' }, PARENT]])
    expect(w.definitions.fitAsked).toEqual([])
    expect(w.sessions.created[0]?.creation.dispatch).toMatchObject({
      mode: 'workflow',
      agent: 'coding',
      loop: { graph: GRAPH },
    })
  })

  it('one that does not check or fit is refused with every place, before its depth is judged: nothing is registered and no session is created (DP-13)', async () => {
    const w = world()
    const deep = sessionNamed('deep')
    w.sessions.seat(TENANT, { session: deep, room: 0 })
    w.definitions.graph({ kind: 'problems', problems: PROBLEMS })
    for (const at of [PARENT, deep])
      expect(await w.registry.dispatch(w.ctx(at), RUN)).toEqual({
        kind: 'refused',
        reason: 'graph-refused',
        detail: PROBLEMS.join('\n'),
      })
    expect(w.store.rows(TENANT)).toEqual([])
    expect(w.sessions.created).toEqual([])
  })

  it('needs as many layers below the dispatcher as its graph does (DP-09)', async () => {
    const w = world()
    const second = sessionNamed('second')
    w.sessions.seat(TENANT, { session: second, room: 1 })
    w.definitions.graph({ kind: 'fits', layers: 2 })
    expect(await w.registry.dispatch(w.ctx(second), RUN)).toEqual(refused('too-deep'))
    expect(w.store.rows(TENANT)).toEqual([])
    w.definitions.graph({ kind: 'fits', layers: 1 })
    expect(valueOf(await w.registry.dispatch(w.ctx(second), RUN)).mode).toBe('workflow')
  })

  it('cannot be checked now: the basis is unavailable, and nothing is registered', async () => {
    const w = world()
    w.definitions.graph('unreadable')
    expect(await w.registry.dispatch(w.ctx(), RUN)).toEqual({ kind: 'basis-unavailable' })
    expect(w.store.rows(TENANT)).toEqual([])
  })

  it('is not checked when the tenant no longer sees the definition the dispatcher runs', async () => {
    const w = world()
    const retired = sessionNamed('retired')
    w.sessions.seat(TENANT, { session: retired, agent: 'retired' })
    expect(await w.registry.dispatch(w.ctx(retired), RUN)).toEqual(refused('unknown-agent'))
    expect(w.definitions.graphAsked).toEqual([])
  })

  it('asked again under the same call it is recalled without another check; another graph or request under that call is a conflict', async () => {
    const w = world()
    const first = valueOf(await w.registry.dispatch(w.ctx(), RUN))
    w.definitions.graph({ kind: 'problems', problems: PROBLEMS })
    expect(await w.registry.dispatch(w.ctx(), RUN)).toMatchObject({
      kind: 'done',
      recalled: true,
      value: { id: first.id, agent: 'coding', loop: first.loop },
    })
    expect(w.definitions.graphAsked).toHaveLength(1)
    const other = { ...RUN, graph: { ...GRAPH, start: 'other' } }
    expect(await w.registry.dispatch(w.ctx(), other)).toEqual(refused('conflict'))
    expect(await w.registry.dispatch(w.ctx(), { ...ASK, call: RUN.call })).toEqual(
      refused('conflict'),
    )
    expect(w.store.rows(TENANT)).toHaveLength(1)
  })

  it.each([
    ['an agent', { agent: 'helper' }],
    ['a loop', { loop: 'careful' }],
    ['an expectation', { expectation: 'three bullets' }],
    ['a shape', { shape: null }],
  ])(
    'names no definition, loop, expectation or shape: one that names %s is not a request',
    async (_name, more) => {
      const w = world()
      expect(await w.registry.dispatch(w.ctx(), { ...RUN, ...more } as never)).toEqual(
        refused('invalid-request'),
      )
      expect(w.authority.asked).toEqual([])
    },
  )

  it('an ordinary request carries no graph', async () => {
    const w = world()
    expect(await w.registry.dispatch(w.ctx(), { ...ASK, graph: GRAPH } as never)).toEqual(
      refused('invalid-request'),
    )
  })
})

describe('a workflow asked for by the name of a workflow definition (C309)', () => {
  const GRAPH = { start: 'take', nodes: { take: { kind: 'take' } } }
  const SHAPE = {
    type: 'object',
    properties: { city: { type: 'string' } },
    required: ['city'],
    additionalProperties: false,
  }
  const HELD = { version: 'v3', graph: GRAPH, input: null, outcome: null }
  const NAMED = {
    mode: 'workflow',
    definition: 'triage',
    instruction: 'the eight items',
    call: 'call-named',
  } as const

  it('resolves the name to the exact version as the dispatcher sees it, takes its graph, and from there is a graph handed in', async () => {
    const w = world()
    w.definitions.workflow('triage', HELD)
    const dispatch = valueOf(await w.registry.dispatch(w.ctx(), NAMED))
    expect(dispatch).toMatchObject({
      mode: 'workflow',
      agent: 'coding',
      shape: null,
      loop: { graph: GRAPH, definition: { name: 'triage', version: 'v3' } },
    })
    expect(w.definitions.workflowAsked).toEqual([[TENANT, 'triage']])
    expect(w.definitions.graphAsked).toEqual([[TENANT, { graph: GRAPH, agent: 'coding' }, PARENT]])
    expect(w.sessions.created[0]?.creation.dispatch).toMatchObject({ loop: { graph: GRAPH } })
  })

  it('hands on the models its caller set for the steps, and refuses the graph where they do not fit (#2805)', async () => {
    const w = world()
    w.definitions.workflow('triage', HELD)
    const models = { sort: { model: 'cheap/one', effort: 'low' } } as const
    valueOf(await w.registry.dispatch(w.ctx(), { ...NAMED, models }))
    expect(w.definitions.workflowAsked).toEqual([[TENANT, 'triage', models]])
    const off = world()
    off.definitions.workflow('triage', { problems: ['models.sort: no step of that name'] })
    expect(await off.registry.dispatch(off.ctx(), { ...NAMED, models })).toEqual({
      kind: 'refused',
      reason: 'graph-refused',
      detail: 'models.sort: no step of that name',
    })
    expect(off.store.rows(TENANT)).toEqual([])
  })

  it('holds the outcome to the shape the definition declares for it', async () => {
    const w = world()
    w.definitions.workflow('triage', { ...HELD, outcome: SHAPE })
    expect(valueOf(await w.registry.dispatch(w.ctx(), NAMED)).shape).toEqual(SHAPE)
  })

  it('refuses a name no definition is found by: no graph is judged, nothing is registered, no session is created', async () => {
    const w = world()
    expect(await w.registry.dispatch(w.ctx(), NAMED)).toEqual(refused('no-such-workflow'))
    expect(w.definitions.graphAsked).toEqual([])
    expect(w.store.rows(TENANT)).toEqual([])
    expect(w.sessions.created).toEqual([])
  })

  it('holds the input to the shape the definition declares, and refuses one that does not fit saying where', async () => {
    const w = world()
    w.definitions.workflow('triage', { ...HELD, input: SHAPE })
    expect(await w.registry.dispatch(w.ctx(), NAMED)).toEqual({
      kind: 'refused',
      reason: 'input-unfit',
      detail: 'the input is not JSON',
    })
    expect(w.store.rows(TENANT)).toEqual([])
    const fitting = { ...NAMED, instruction: '{"city": "Paris"}' }
    expect(valueOf(await w.registry.dispatch(w.ctx(), fitting)).state).toBe('started')
  })

  it('is unavailable while the definition cannot be read, and registers nothing', async () => {
    const w = world()
    w.definitions.workflow('triage', 'unreadable')
    expect(await w.registry.dispatch(w.ctx(), NAMED)).toEqual({ kind: 'basis-unavailable' })
    expect(w.store.rows(TENANT)).toEqual([])
  })

  it('asked again under the same call it is recalled with the shape of the outcome its definition declared when it was accepted', async () => {
    const w = world()
    w.definitions.workflow('triage', { ...HELD, outcome: SHAPE })
    const first = valueOf(await w.registry.dispatch(w.ctx(), NAMED))
    expect(await w.registry.dispatch(w.ctx(), NAMED)).toMatchObject({
      kind: 'done',
      recalled: true,
      value: { id: first.id, shape: SHAPE },
    })
  })

  it('asked again under the same call it is recalled with the version it was accepted with, though the definition changed since; another name or a graph under that call is a conflict', async () => {
    const w = world()
    w.definitions.workflow('triage', HELD)
    const first = valueOf(await w.registry.dispatch(w.ctx(), NAMED))
    w.definitions.workflow('triage', { ...HELD, version: 'v4', outcome: SHAPE })
    expect(await w.registry.dispatch(w.ctx(), NAMED)).toMatchObject({
      kind: 'done',
      recalled: true,
      value: { id: first.id, shape: null, loop: { definition: { version: 'v3' } } },
    })
    expect(w.definitions.workflowAsked).toHaveLength(1)
    expect(await w.registry.dispatch(w.ctx(), { ...NAMED, definition: 'other' })).toEqual(
      refused('conflict'),
    )
    const handed = { mode: 'workflow', graph: GRAPH, instruction: NAMED.instruction } as const
    expect(await w.registry.dispatch(w.ctx(), { ...handed, call: NAMED.call })).toEqual(
      refused('conflict'),
    )
  })
})

describe('what is refused when it is asked for', () => {
  it.each([
    ['denied', refused('not-permitted')],
    ['unavailable', { kind: 'basis-unavailable' }],
    ['throws', { kind: 'basis-unavailable' }],
  ] as const)('an authority that answers %s', async (answer, expected) => {
    const w = world()
    w.authority.answer('dispatch', answer)
    expect(await w.registry.dispatch(w.ctx(), ASK)).toEqual(expected)
    expect(w.store.rows(TENANT)).toEqual([])
    expect(w.authority.asked.map(item => item.action)).toEqual(['dispatch'])
  })

  it('a request that does not parse, before anything is asked', async () => {
    const w = world()
    expect(await w.registry.dispatch(w.ctx(), { ...ASK, mode: 'fork' } as never)).toEqual(
      refused('invalid-request'),
    )
    expect(await w.registry.dispatch(w.ctx(), { ...ASK, instruction: '' })).toEqual(
      refused('invalid-request'),
    )
    expect(w.authority.asked).toEqual([])
  })

  it('a definition the tenant does not see, and a handoff to one that is not master (DP-09)', async () => {
    const w = world()
    expect(await w.registry.dispatch(w.ctx(), { ...ASK, agent: 'nobody' })).toEqual(
      refused('unknown-agent'),
    )
    expect(await w.registry.dispatch(w.ctx(), { ...ASK, mode: 'handoff' })).toEqual(
      refused('agent-not-master'),
    )
  })

  it('a spawn or a delegate from a session on the deepest layer, while a handoff still goes (DP-09)', async () => {
    const w = world()
    const deep = sessionNamed('deep')
    w.sessions.seat(TENANT, { session: deep, room: 0 })
    expect(await w.registry.dispatch(w.ctx(deep), ASK)).toEqual(refused('too-deep'))
    expect(await w.registry.dispatch(w.ctx(deep), { ...ASK, mode: 'spawn' })).toEqual(
      refused('too-deep'),
    )
    expect(
      valueOf(await w.registry.dispatch(w.ctx(deep), { ...ASK, mode: 'handoff', agent: 'coding' })),
    ).toMatchObject({ state: 'handed-off' })
  })

  it('one more open dispatch than the limit, and the limit frees when one ends', async () => {
    const w = world(2)
    const first = await started(w, 'call-1')
    await started(w, 'call-2')
    expect(await w.registry.dispatch(w.ctx(), { ...ASK, call: 'call-3' })).toEqual(
      refused('too-many-open'),
    )
    await w.registry.report(w.ctx(first.session), 'done')
    expect(valueOf(await w.registry.dispatch(w.ctx(), { ...ASK, call: 'call-3' })).state).toBe(
      'started',
    )
  })

  it('a withdrawn dispatch whose stop is not confirmed takes no place, and is reconciled until it is', async () => {
    const w = world(1)
    const first = await started(w, 'call-1')
    w.sessions.cancelAnswers('requested')
    expect(valueOf(await w.registry.withdraw(w.ctx(), first.id))).toMatchObject({
      state: 'withdrawn',
      stop: 'requested',
    })
    expect(valueOf(await w.registry.dispatch(w.ctx(), { ...ASK, call: 'call-2' })).state).toBe(
      'started',
    )
    expect(await w.store.unfinished(TENANT)).toMatchObject({
      kind: 'read',
      value: expect.arrayContaining([expect.objectContaining({ id: first.id, stop: 'requested' })]),
    })
    w.sessions.cancelAnswers('stopped')
    await w.rebuilt().reconcile(TENANT)
    expect(await read(w, first.id)).toMatchObject({ state: 'withdrawn', stop: 'confirmed' })
  })

  it('a spawn whose session has no moment to fork at, while a delegate needs none', async () => {
    const w = world()
    w.copies.answer({ kind: 'none' })
    expect(await w.registry.dispatch(w.ctx(), { ...ASK, mode: 'spawn' })).toEqual(
      refused('context-unavailable'),
    )
    expect(valueOf(await w.registry.dispatch(w.ctx(), ASK)).state).toBe('started')
    expect(w.copies.asked).toEqual([[TENANT, PARENT, ASKING]])
  })

  it('a spawn no model step made asks for the end of the conversation now, and says why it has none', async () => {
    const w = world()
    const unasked = { ...w.ctx(), asking: null }
    w.copies.answer({ kind: 'none' })
    expect(await w.registry.dispatch(unasked, { ...ASK, mode: 'spawn' })).toEqual({
      ...refused('context-unavailable'),
      detail:
        'this conversation has a tool call that is not answered yet, so it has no moment to fork at now',
    })
    w.copies.answer({ kind: 'moment', moment: 'epoch-1#4' })
    const spawned = valueOf(await w.registry.dispatch(unasked, { ...ASK, mode: 'spawn' }))
    expect([spawned.state, spawned.context]).toEqual(['started', 'epoch-1#4'])
    expect(w.copies.asked).toEqual([
      [TENANT, PARENT, null],
      [TENANT, PARENT, null],
    ])
  })

  it('fixes the moment of the conversation when a spawn is accepted, and keeps it when the same call asks again', async () => {
    const w = world()
    w.copies.answer({ kind: 'moment', moment: 'epoch-1#4' })
    const spawned = valueOf(await w.registry.dispatch(w.ctx(), { ...ASK, mode: 'spawn' }))
    expect(spawned.context).toBe('epoch-1#4')
    expect(w.sessions.created[0]?.creation.dispatch.context).toBe('epoch-1#4')
    w.copies.answer({ kind: 'moment', moment: 'epoch-1#9' })
    const again = await w.registry.dispatch(w.ctx(), { ...ASK, mode: 'spawn' })
    expect(again).toMatchObject({ kind: 'done', recalled: true, value: { context: 'epoch-1#4' } })
    expect(valueOf(await w.registry.dispatch(w.ctx(), { ...ASK, call: 'call-2' })).context).toBe(
      null,
    )
  })

  it('registers no spawn while the moment cannot be read', async () => {
    const w = world()
    w.copies.answer('unreadable')
    expect(await w.registry.dispatch(w.ctx(), { ...ASK, mode: 'spawn' })).toEqual({
      kind: 'basis-unavailable',
    })
    expect(await w.store.unfinished(TENANT)).toEqual({ kind: 'read', value: [] })
    Object.assign(w.copies, { moment: () => Promise.reject(new Error('down')) })
    expect(await w.registry.dispatch(w.ctx(), { ...ASK, mode: 'spawn' })).toEqual({
      kind: 'basis-unavailable',
    })
  })

  it('answers that its basis is unavailable when a fact it needs cannot be read', async () => {
    const w = world()
    w.definitions.readable(false)
    expect(await w.registry.dispatch(w.ctx(), ASK)).toEqual({ kind: 'basis-unavailable' })
    expect(w.store.rows(TENANT)).toEqual([])
  })
})

describe('the one report and its one place (DP-01, DP-02, DP-03)', () => {
  it('hands the report to the call that still waits: it is the result of the call', async () => {
    const w = world()
    const dispatch = await started(w)
    const reported = valueOf(
      await w.registry.report(w.ctx(dispatch.session), 'here is what I found'),
    )
    expect(reported).toMatchObject({
      state: 'reported',
      report: { text: 'here is what I found', origin: 'report' },
      delivery: { kind: 'delivered', to: 'result' },
    })
    expect(w.waits.answers.get('call-1')).toMatchObject({
      id: dispatch.id,
      state: 'reported',
      report: { text: 'here is what I found' },
    })
    expect(w.sessions.sent).toEqual([])
  })

  it('recalls the same report and refuses another one', async () => {
    const w = world()
    const dispatch = await started(w)
    const child = w.ctx(dispatch.session)
    await w.registry.report(child, 'the report')
    expect(await w.registry.report(child, 'the report')).toMatchObject({
      kind: 'done',
      recalled: true,
    })
    expect(await w.registry.report(child, 'a second report')).toEqual(refused('already-reported'))
    expect((await read(w, dispatch.id)).report?.text).toBe('the report')
    expect(w.waits.answers.size).toBe(1)
  })

  it('sends the report into the dispatching session when the wait is closed, under one identity', async () => {
    const w = world()
    const dispatch = await started(w)
    w.waits.close('call-1')
    const reported = valueOf(await w.registry.report(w.ctx(dispatch.session), 'late report'))
    expect(reported.delivery).toEqual({ kind: 'delivered', to: 'input' })
    expect(w.sessions.sent).toEqual([
      {
        tenant: TENANT,
        to: PARENT,
        input: reportInputOf(dispatch.id),
        source: 'dispatch.report',
        text: 'late report',
        call: 'call-1',
        from: { session: dispatch.session, agent: 'helper' },
        dispatch: dispatch.id,
      },
    ])
    expect(w.waits.answers.size).toBe(0)
  })

  it('sends nothing while the wait cannot be read, and goes on when it can', async () => {
    const w = world()
    const dispatch = await started(w)
    w.waits.unreadable(true)
    const held = valueOf(await w.registry.report(w.ctx(dispatch.session), 'the report'))
    expect(held.delivery).toEqual({ kind: 'pending' })
    expect(w.sessions.sent).toEqual([])
    w.waits.unreadable(false)
    await w.registry.reconcile(TENANT)
    expect((await read(w, dispatch.id)).delivery).toEqual({ kind: 'delivered', to: 'result' })
    expect(w.sessions.sent).toEqual([])
  })

  it('sends the input again under the same identity when the first send had no known result', async () => {
    const w = world()
    const dispatch = await started(w)
    w.waits.close('call-1')
    w.sessions.sendNext('unknown-sent')
    const held = valueOf(await w.registry.report(w.ctx(dispatch.session), 'the report'))
    expect(held.delivery).toEqual({ kind: 'pending' })
    await w.rebuilt().reconcile(TENANT)
    expect((await read(w, dispatch.id)).delivery).toEqual({ kind: 'delivered', to: 'input' })
    expect(w.sessions.sent).toHaveLength(1)
    expect(w.sessions.counts().sends).toBe(2)
  })

  it('sends the input when the first send did not arrive, once', async () => {
    const w = world()
    const dispatch = await started(w)
    w.waits.close('call-1')
    w.sessions.sendNext('unknown')
    await w.registry.report(w.ctx(dispatch.session), 'the report')
    expect(w.sessions.sent).toEqual([])
    await w.registry.reconcile(TENANT)
    await w.registry.reconcile(TENANT)
    expect(w.sessions.sent).toHaveLength(1)
    expect((await read(w, dispatch.id)).delivery).toEqual({ kind: 'delivered', to: 'input' })
  })

  it('says into the dispatching session why no report comes, once, when the work failed after the wait was closed', async () => {
    const w = world()
    const dispatch = await started(w)
    w.waits.close('call-1')
    w.sessions.fate(dispatch.session, { kind: 'failed', detail: 'the model gave no reply' })
    await w.registry.reconcile(TENANT)
    await w.registry.reconcile(TENANT)
    expect(await read(w, dispatch.id)).toMatchObject({
      state: 'failed',
      delivery: { kind: 'delivered', to: 'input' },
    })
    expect(w.sessions.sent).toMatchObject([
      {
        to: PARENT,
        input: reportInputOf(dispatch.id),
        source: 'dispatch.report',
        call: 'call-1',
        failure: { cause: 'run-failed', detail: 'the model gave no reply' },
      },
    ])
  })

  it('sends only after the wait answered closed', async () => {
    const w = world()
    const delivered = await started(w, 'call-1')
    await w.registry.report(w.ctx(delivered.session), 'to the waiting call')
    expect(w.sessions.counts()).toEqual({ sends: 0 })
    const late = await started(w, 'call-2')
    w.waits.close('call-2')
    const reported = valueOf(await w.registry.report(w.ctx(late.session), 'the report'))
    expect(reported.delivery).toEqual({ kind: 'delivered', to: 'input' })
    expect(w.sessions.counts()).toEqual({ sends: 1 })
  })

  it('records the report as undeliverable when the dispatching session is gone', async () => {
    const w = world()
    const dispatch = await started(w)
    w.waits.close('call-1')
    w.sessions.remove(TENANT, PARENT)
    const reported = valueOf(await w.registry.report(w.ctx(dispatch.session), 'the report'))
    expect(reported.delivery).toEqual({ kind: 'undeliverable' })
  })

  it('records the report as undeliverable when the dispatching session is archived, and keeps it readable', async () => {
    const w = world()
    const dispatch = await started(w)
    await w.registry.report(w.ctx(dispatch.session), 'the report')
    const other = await started(w, 'call-2')
    w.waits.close('call-2')
    w.sessions.fate(other.session, { kind: 'ended', reply: 'the final reply' })
    w.sessions.archive(TENANT, PARENT)
    await w.registry.reconcile(TENANT)
    expect(await read(w, other.id)).toMatchObject({
      state: 'reported',
      report: { text: 'the final reply', origin: 'final-reply' },
      delivery: { kind: 'undeliverable' },
    })
    expect(w.sessions.sent).toEqual([])
  })

  it('never leaves a report of an open dispatcher at neither place once the steps are taken', async () => {
    for (const closeWait of [false, true]) {
      const w = world()
      const dispatch = await started(w)
      if (closeWait) w.waits.close('call-1')
      await w.registry.report(w.ctx(dispatch.session), 'the report')
      await w.registry.reconcile(TENANT)
      const { delivery } = await read(w, dispatch.id)
      expect(delivery).toEqual({ kind: 'delivered', to: closeWait ? 'input' : 'result' })
      expect(w.waits.answers.size + w.sessions.sent.length).toBe(1)
    }
  })

  it('refuses a report of a session no dispatch created', async () => {
    const w = world()
    expect(await w.registry.report(w.ctx(), 'I was not dispatched')).toEqual(
      refused('not-dispatched'),
    )
  })
})

describe('the end of the run without a report', () => {
  it('makes the final reply the report when the run ends normally', async () => {
    const w = world()
    const dispatch = await started(w)
    w.sessions.fate(dispatch.session, { kind: 'ended', reply: 'all done' })
    await w.registry.reconcile(TENANT)
    expect(await read(w, dispatch.id)).toMatchObject({
      state: 'reported',
      report: { text: 'all done', origin: 'final-reply' },
      delivery: { kind: 'delivered', to: 'result' },
    })
  })

  it.each(['failed', 'cancelled'] as const)(
    'fails the dispatch when the run is %s, and the call gets the failure',
    async kind => {
      const w = world()
      const dispatch = await started(w)
      w.sessions.fate(dispatch.session, { kind, detail: 'the model refused' })
      await w.registry.reconcile(TENANT)
      expect(await read(w, dispatch.id)).toMatchObject({
        state: 'failed',
        failure: { cause: `run-${kind}`, detail: 'the model refused' },
        delivery: { kind: 'delivered', to: 'result' },
      })
      expect(w.waits.answers.get('call-1')).toMatchObject({ state: 'failed' })
    },
  )

  it('keeps the report that was handed back when the run ends afterwards', async () => {
    const w = world()
    const dispatch = await started(w)
    await w.registry.report(w.ctx(dispatch.session), 'the report')
    w.sessions.fate(dispatch.session, { kind: 'failed', detail: 'later failure' })
    await w.registry.reconcile(TENANT)
    expect(await read(w, dispatch.id)).toMatchObject({
      state: 'reported',
      report: { text: 'the report' },
    })
  })

  it('goes on waiting while the run goes on, and while its fate cannot be read', async () => {
    const w = world()
    const dispatch = await started(w)
    await w.registry.reconcile(TENANT)
    w.sessions.readable(false)
    await w.registry.reconcile(TENANT)
    w.sessions.readable(true)
    expect((await read(w, dispatch.id)).state).toBe('started')
  })
})

describe('a withdrawal and a report exclude each other (DP-04, DP-05)', () => {
  it('withdraws a started dispatch, answers the waiting call, and asks the run to stop', async () => {
    const w = world()
    const dispatch = await started(w)
    const withdrawn = valueOf(await w.registry.withdraw(w.ctx(), dispatch.id))
    expect(withdrawn).toMatchObject({
      state: 'withdrawn',
      stop: 'confirmed',
      delivery: { kind: 'delivered', to: 'result' },
    })
    expect(w.waits.answers.get('call-1')).toMatchObject({ state: 'withdrawn' })
    expect(w.sessions.cancelled).toEqual([dispatch.session])
  })

  it('reports the stop as asked for until it is confirmed', async () => {
    const w = world()
    const dispatch = await started(w)
    w.sessions.cancelAnswers('requested')
    expect(valueOf(await w.registry.withdraw(w.ctx(), dispatch.id)).stop).toBe('requested')
    w.sessions.cancelAnswers('stopped')
    await w.rebuilt().reconcile(TENANT)
    expect((await read(w, dispatch.id)).stop).toBe('confirmed')
  })

  it('refuses a report after the withdrawal, and a withdrawal after the report', async () => {
    const w = world()
    const first = await started(w, 'call-1')
    await w.registry.withdraw(w.ctx(), first.id)
    expect(await w.registry.report(w.ctx(first.session), 'too late')).toEqual(refused('withdrawn'))
    expect((await read(w, first.id)).report).toBeNull()
    const second = await started(w, 'call-2')
    await w.registry.report(w.ctx(second.session), 'in time')
    expect(await w.registry.withdraw(w.ctx(), second.id)).toEqual(refused('already-reported'))
    expect((await read(w, second.id)).state).toBe('reported')
  })

  it('recalls a withdrawal made twice, and lets only the dispatcher withdraw', async () => {
    const w = world()
    const dispatch = await started(w)
    expect(await w.registry.withdraw(w.ctx(dispatch.session), dispatch.id)).toEqual(
      refused('not-permitted'),
    )
    await w.registry.withdraw(w.ctx(), dispatch.id)
    expect(await w.registry.withdraw(w.ctx(), dispatch.id)).toMatchObject({
      kind: 'done',
      recalled: true,
    })
    expect(await w.registry.withdraw(w.ctx(), `dsp_${'0'.repeat(64)}` as DispatchId)).toEqual(
      refused('no-such-dispatch'),
    )
  })

  it('records that a withdrawn dispatch whose wait is closed has nowhere to go, and sends no input', async () => {
    const w = world()
    const dispatch = await started(w)
    w.waits.close('call-1')
    expect(valueOf(await w.registry.withdraw(w.ctx(), dispatch.id)).delivery).toEqual({
      kind: 'wait-closed',
    })
    expect(w.sessions.sent).toEqual([])
  })
})

describe('the dispatch, its session and the dispatching call live apart (DP-07)', () => {
  it('keeps the dispatch started and its session running when the wait of the call closes', async () => {
    const w = world()
    const dispatch = await started(w)
    w.waits.close('call-1')
    await w.rebuilt().reconcile(TENANT)
    expect((await read(w, dispatch.id)).state).toBe('started')
    expect(w.sessions.cancelled).toEqual([])
  })

  it('withdraws the open dispatches of a dispatcher that is archived, and leaves the ended ones', async () => {
    const w = world()
    const open = await started(w, 'call-1')
    const reported = await started(w, 'call-2')
    await w.registry.report(w.ctx(reported.session), 'done')
    w.sessions.archive(TENANT, PARENT)
    expect(await w.registry.dispatcherArchived(TENANT, PARENT)).toBe('done')
    expect(await read(w, open.id)).toMatchObject({ state: 'withdrawn' })
    expect(await read(w, reported.id)).toMatchObject({
      state: 'reported',
      delivery: { kind: 'delivered', to: 'result' },
    })
  })
  it('finds by itself, when it reconciles, that the dispatcher of a started dispatch is archived or gone', async () => {
    for (const gone of [false, true]) {
      const w = world()
      const open = await started(w, 'call-1')
      const reported = await started(w, 'call-2')
      await w.registry.report(w.ctx(reported.session), 'done')
      if (gone) w.sessions.remove(TENANT, PARENT)
      else w.sessions.archive(TENANT, PARENT)
      await w.rebuilt().reconcile(TENANT)
      expect(await read(w, open.id)).toMatchObject({ state: 'withdrawn' })
      expect(w.sessions.cancelled).toEqual([open.session])
      expect(await read(w, reported.id)).toMatchObject({ state: 'reported' })
    }
  })

  it('counts a run that was cancelled or failed after its dispatcher was archived as taken back, not as failed', async () => {
    for (const kind of ['cancelled', 'failed'] as const) {
      const w = world()
      const open = await started(w)
      w.sessions.fate(open.session, { kind, detail: 'the session was archived' })
      w.sessions.archive(TENANT, PARENT)
      await w.registry.reconcile(TENANT)
      expect(await read(w, open.id)).toMatchObject({ state: 'withdrawn', failure: null })
      const alive = world()
      const other = await started(alive)
      alive.sessions.fate(other.session, { kind, detail: 'it broke' })
      await alive.registry.reconcile(TENANT)
      expect(await read(alive, other.id)).toMatchObject({
        state: 'failed',
        failure: { cause: `run-${kind}`, detail: 'it broke' },
      })
    }
  })

  it('leaves a started dispatch where it is while the dispatcher cannot be read', async () => {
    const w = world()
    const open = await started(w)
    w.sessions.archive(TENANT, PARENT)
    w.sessions.readable(false)
    await w.registry.reconcile(TENANT)
    expect((await read(w, open.id)).state).toBe('started')
    w.sessions.readable(true)
    await w.registry.reconcile(TENANT)
    expect((await read(w, open.id)).state).toBe('withdrawn')
  })
})

describe('a handoff is handed over when its session exists', () => {
  it('ends as handed-off with the session, and has no report and no withdrawal', async () => {
    const w = world()
    const handoff = valueOf(
      await w.registry.dispatch(w.ctx(), { ...ASK, mode: 'handoff', agent: 'coding' }),
    )
    expect(handoff).toMatchObject({
      state: 'handed-off',
      delivery: { kind: 'delivered', to: 'result' },
    })
    expect(w.sessions.created[0]?.creation.dispatch.mode).toBe('handoff')
    expect(await w.registry.report(w.ctx(handoff.session), 'a report')).toEqual(
      refused('no-report-in-this-mode'),
    )
    expect(await w.registry.withdraw(w.ctx(), handoff.id)).toEqual(
      refused('cannot-withdraw-a-handoff'),
    )
  })
})

describe('messages (DP-08, DP-10, DP-11)', () => {
  const other = sessionNamed('other')

  it('sends a message to any open session of the tenant, with who it is from', async () => {
    const w = world()
    w.sessions.seat(TENANT, { session: other, agent: 'helper' })
    const sent = await w.registry.message(w.ctx(), {
      to: other,
      text: 'how is it going?',
      id: 'm1',
    })
    expect(sent).toMatchObject({ kind: 'done', value: { to: other } })
    expect(w.sessions.sent).toMatchObject([
      {
        to: other,
        source: 'dispatch.message',
        text: 'how is it going?',
        from: { session: PARENT, agent: 'coding' },
      },
    ])
  })

  it('recalls the same message, and changes no dispatch', async () => {
    const w = world()
    const dispatch = await started(w)
    const ask = { to: dispatch.session, text: 'any news?', id: 'm1' }
    await w.registry.message(w.ctx(), ask)
    await w.registry.message(w.ctx(), ask)
    await w.registry.message(w.ctx(dispatch.session), { to: PARENT, text: 'not yet', id: 'm1' })
    expect(w.sessions.sent).toHaveLength(2)
    expect(await read(w, dispatch.id)).toMatchObject({ state: 'started', report: null })
  })

  it('answers the same for a session that does not exist and one of another tenant', async () => {
    const w = world()
    const foreign = tenantOf('2')
    w.sessions.seat(foreign, { session: other })
    const missing = await w.registry.message(w.ctx(), {
      to: sessionNamed('gone'),
      text: 'hi',
      id: 'm1',
    })
    const elsewhere = await w.registry.message(w.ctx(), { to: other, text: 'hi', id: 'm2' })
    expect(missing).toEqual(refused('no-such-session'))
    expect(elsewhere).toEqual(missing)
    expect(w.sessions.sent).toEqual([])
  })

  it('refuses a message to an archived session, to itself, and from a sender that may not send', async () => {
    const w = world()
    w.sessions.seat(TENANT, { session: other, archived: true })
    expect(await w.registry.message(w.ctx(), { to: other, text: 'hi', id: 'm1' })).toEqual(
      refused('archived'),
    )
    expect(await w.registry.message(w.ctx(), { to: PARENT, text: 'hi', id: 'm2' })).toEqual(
      refused('to-self'),
    )
    w.authority.answer('message', 'denied')
    expect(await w.registry.message(w.ctx(), { to: other, text: 'hi', id: 'm3' })).toEqual(
      refused('not-permitted'),
    )
  })

  it('does not know whether a message arrived when the send has no known result', async () => {
    const w = world()
    w.sessions.seat(TENANT, { session: other })
    w.sessions.sendNext('unknown-sent')
    const ask = { to: other, text: 'hi', id: 'm1' }
    expect(await w.registry.message(w.ctx(), ask)).toEqual({ kind: 'unknown' })
    expect(await w.registry.message(w.ctx(), ask)).toMatchObject({ kind: 'done' })
    expect(w.sessions.sent).toHaveLength(1)
  })
})

describe('reading (DP-08, DP-11)', () => {
  it('reads a dispatch of the tenant and lists by dispatcher, by session and by state', async () => {
    const w = world()
    const first = await started(w, 'call-1')
    const second = await started(w, 'call-2')
    await w.registry.report(w.ctx(second.session), 'done')
    const list = async (query: Parameters<typeof w.registry.list>[1]) =>
      valueOf(await w.registry.list(w.ctx(), query)).map(item => item.id)
    expect(await list({ by: { dispatcher: PARENT } })).toEqual([first.id, second.id])
    expect(await list({ by: { dispatcher: PARENT }, states: ['reported'] })).toEqual([second.id])
    expect(await list({ by: { sessions: [first.session, sessionNamed('x')] } })).toEqual([first.id])
  })

  it('answers that there is no such dispatch for one of another tenant, as for one that never was', async () => {
    const w = world()
    const dispatch = await started(w)
    const foreign = w.ctx(sessionNamed('theirs'), tenantOf('2'))
    const theirs = await w.registry.show(foreign, dispatch.id)
    expect(theirs).toEqual(refused('no-such-dispatch'))
    expect(await w.registry.show(w.ctx(), `dsp_${'0'.repeat(64)}` as DispatchId)).toEqual(theirs)
    expect(await w.registry.withdraw(foreign, dispatch.id)).toEqual(refused('no-such-dispatch'))
    expect(valueOf(await w.registry.list(foreign, { by: { dispatcher: PARENT } }))).toEqual([])
  })

  it('answers that its basis is unavailable when the registry cannot be read', async () => {
    const w = world()
    const dispatch = await started(w)
    w.store.readable(false)
    expect(await w.registry.show(w.ctx(), dispatch.id)).toEqual({ kind: 'basis-unavailable' })
    expect(await w.registry.reconcile(TENANT)).toBe('unavailable')
  })
})

describe('a report held to the shape the dispatcher declared (C208)', () => {
  const SHAPE = {
    type: 'object',
    properties: { n: { type: 'integer' } },
    required: ['n'],
    additionalProperties: false,
  }
  const shapedStart = async (w: ReturnType<typeof world>) =>
    valueOf(await w.registry.dispatch(w.ctx(), { ...ASK, shape: SHAPE }))

  it('refuses a shape outside the subset at acceptance, saying where, and registers nothing', async () => {
    const w = world()
    expect(await w.registry.dispatch(w.ctx(), { ...ASK, shape: { type: 'string' } })).toEqual({
      kind: 'refused',
      reason: 'shape-outside-subset',
      detail: 'the report shape is not of type object',
    })
    expect(w.sessions.created).toEqual([])
  })

  it('keeps the shape, and asking again with another shape is another request', async () => {
    const w = world()
    expect(await shapedStart(w)).toMatchObject({ shape: SHAPE })
    expect(await w.registry.dispatch(w.ctx(), ASK)).toEqual(refused('conflict'))
  })

  it('refuses a report that does not fit, saying where; the one that fits is the report', async () => {
    const w = world()
    const dispatch = await shapedStart(w)
    expect(await w.registry.report(w.ctx(dispatch.session), '{"n": 1.5}')).toEqual({
      kind: 'refused',
      reason: 'unfit',
      detail: 'the report does not fit its schema: the value/n is not a whole number',
    })
    expect(await read(w, dispatch.id)).toMatchObject({ state: 'started' })
    expect(valueOf(await w.registry.report(w.ctx(dispatch.session), '{"n": 2}'))).toMatchObject({
      state: 'reported',
    })
  })

  it('fails the dispatch when the run ends without a report and its final reply does not fit', async () => {
    const w = world()
    const dispatch = await shapedStart(w)
    w.sessions.fate(dispatch.session, { kind: 'ended', reply: 'all done' })
    await w.registry.reconcile(TENANT)
    expect(await read(w, dispatch.id)).toMatchObject({
      state: 'failed',
      failure: { cause: 'report-unfit', detail: 'the report is not JSON' },
      delivery: { kind: 'delivered', to: 'result' },
    })
  })
})

describe('the dispatching call closed by a withdrawal or a stop, found by its call (C208, C308)', () => {
  const WORKFLOW = {
    mode: 'workflow',
    graph: { start: 'take', nodes: { take: { kind: 'take' } } },
    instruction: 'the eight items',
    call: 'call-run',
  } as const

  it('withdraws the dispatch of a withdrawn call and asks its run to stop; told again, it is recalled', async () => {
    const w = world()
    const dispatch = await started(w)
    expect(await w.registry.callClosed(TENANT, dispatch.call, 'withdrawn')).toBe('done')
    expect(await read(w, dispatch.id)).toMatchObject({ state: 'withdrawn' })
    expect(w.sessions.cancelled).toEqual([dispatch.session])
    expect(await w.registry.callClosed(TENANT, dispatch.call, 'withdrawn')).toBe('done')
    expect(w.sessions.cancelled).toEqual([dispatch.session])
  })

  it('answers unavailable when the withdrawal is not committed, and asks no run to stop', async () => {
    const w = world()
    const dispatch = await started(w)
    w.store.failNext('rolled-back')
    expect(await w.registry.callClosed(TENANT, dispatch.call, 'withdrawn')).toBe('unavailable')
    expect(await read(w, dispatch.id)).toMatchObject({ state: 'started' })
    expect(w.sessions.cancelled).toEqual([])
  })

  it('leaves a dispatch whose report came first as it is', async () => {
    const w = world()
    const dispatch = await started(w)
    await w.registry.report(w.ctx(dispatch.session), 'done')
    expect(await w.registry.callClosed(TENANT, dispatch.call, 'withdrawn')).toBe('done')
    expect(await read(w, dispatch.id)).toMatchObject({ state: 'reported' })
  })

  it('leaves the dispatch of a stopped call going, and stops nothing', async () => {
    const w = world()
    const dispatch = await started(w)
    expect(await w.registry.callClosed(TENANT, dispatch.call, 'stopped')).toBe('done')
    expect(await read(w, dispatch.id)).toMatchObject({ state: 'started', stop: null })
    expect(w.sessions.cancelled).toEqual([])
  })

  it('leaves a workflow going when its call ended and no control stopped it: nothing is withdrawn', async () => {
    const w = world()
    const workflow = valueOf(await w.registry.dispatch(w.ctx(), WORKFLOW))
    expect(await w.registry.callClosed(TENANT, 'call-run', 'ended')).toBe('done')
    expect(await read(w, workflow.id)).toMatchObject({ state: 'started', stop: null })
    expect(w.sessions.cancelled).toEqual([])
  })

  it('withdraws a workflow whose call was stopped, saying a stop of its call stopped it', async () => {
    const w = world()
    const workflow = valueOf(await w.registry.dispatch(w.ctx(), WORKFLOW))
    w.sessions.cancelAnswers('requested')
    expect(await w.registry.callClosed(TENANT, 'call-run', 'stopped')).toBe('done')
    expect(await read(w, workflow.id)).toMatchObject({
      state: 'withdrawn',
      stop: 'requested',
      interrupted: { by: 'call-stopped', nodes: null },
      delivery: null,
    })
    expect(w.sessions.cancelled).toEqual([workflow.session])
  })

  it('says the archive stopped a workflow whose call was withdrawn because its dispatcher was archived, whichever word comes first', async () => {
    const w = world()
    const workflow = valueOf(await w.registry.dispatch(w.ctx(), WORKFLOW))
    w.sessions.cancelAnswers('requested')
    w.sessions.archive(TENANT, PARENT)
    expect(await w.registry.callClosed(TENANT, 'call-run', 'withdrawn')).toBe('done')
    const taken = await w.store.dispatch(TENANT, workflow.id)
    expect(taken).toMatchObject({
      value: { state: 'withdrawn', interrupted: { by: 'dispatcher-archived', nodes: null } },
    })
    expect(await w.registry.dispatcherArchived(TENANT, PARENT)).toBe('done')
    expect(await w.store.dispatch(TENANT, workflow.id)).toEqual(taken)
  })

  it('answers unavailable for a withdrawn call while the session of its dispatcher cannot be read: who stopped it is not guessed', async () => {
    const w = world()
    const workflow = valueOf(await w.registry.dispatch(w.ctx(), WORKFLOW))
    w.sessions.readable(false, 'rows')
    expect(await w.registry.callClosed(TENANT, 'call-run', 'withdrawn')).toBe('unavailable')
    expect(await w.store.dispatch(TENANT, workflow.id)).toMatchObject({
      value: { state: 'started' },
    })
  })

  it('confirms the stop of a workflow only once every dispatch its session waits on has stopped (DP-14, NoOrphanAfterEnd)', async () => {
    const w = world()
    const workflow = valueOf(await w.registry.dispatch(w.ctx(), WORKFLOW))
    w.sessions.seat(TENANT, { session: workflow.session })
    const node = valueOf(
      await w.registry.dispatch(w.ctx(workflow.session), {
        mode: 'delegate',
        agent: 'helper',
        instruction: 'one part',
        call: 'call-node',
      }),
    )
    expect(await w.registry.callClosed(TENANT, 'call-run', 'stopped')).toBe('done')
    expect(await read(w, workflow.id)).toMatchObject({ state: 'withdrawn', stop: 'requested' })

    expect(await w.registry.callClosed(TENANT, 'call-node', 'withdrawn')).toBe('done')
    const stopped = await w.store.dispatch(TENANT, node.id)
    expect(stopped).toMatchObject({ value: { state: 'withdrawn', stop: 'confirmed' } })
    await w.registry.advance(TENANT, workflow.id)
    expect(await read(w, workflow.id)).toMatchObject({
      stop: 'confirmed',
      interrupted: { by: 'call-stopped', nodes: { done: [], stopped: [] } },
    })
  })

  it('holds the stop of a workflow while one of two dispatches of its session is withdrawn and not yet confirmed stopped, or the registry cannot be read', async () => {
    const w = world()
    const workflow = valueOf(await w.registry.dispatch(w.ctx(), WORKFLOW))
    w.sessions.seat(TENANT, { session: workflow.session })
    const node = (call: string) =>
      w.registry.dispatch(w.ctx(workflow.session), {
        mode: 'delegate',
        agent: 'helper',
        instruction: `the part of ${call}`,
        call,
      })
    const [first, second] = [valueOf(await node('call-a')), valueOf(await node('call-b'))]
    expect(await w.registry.callClosed(TENANT, 'call-a', 'withdrawn')).toBe('done')
    expect(await w.store.dispatch(TENANT, first.id)).toMatchObject({ value: { stop: 'confirmed' } })
    w.sessions.cancelAnswers('requested')
    expect(await w.registry.callClosed(TENANT, 'call-b', 'withdrawn')).toBe('done')
    expect(await w.store.dispatch(TENANT, second.id)).toMatchObject({
      value: { state: 'withdrawn', stop: 'requested' },
    })
    expect(await w.registry.callClosed(TENANT, 'call-run', 'stopped')).toBe('done')

    w.sessions.cancelAnswers('stopped')
    await w.registry.advance(TENANT, workflow.id)
    expect(await read(w, workflow.id)).toMatchObject({ stop: 'requested' })
    await w.registry.advance(TENANT, second.id)
    const listed = vi.spyOn(w.store, 'list').mockResolvedValueOnce({ kind: 'unavailable' })
    await w.registry.advance(TENANT, workflow.id)
    expect(listed).toHaveBeenCalledWith(TENANT, { by: { dispatcher: workflow.session } })
    expect(await read(w, workflow.id)).toMatchObject({ stop: 'requested' })
    await w.registry.advance(TENANT, workflow.id)
    expect(await read(w, workflow.id)).toMatchObject({ stop: 'confirmed' })
  })

  it('says its dispatcher stopped a workflow that session withdrew', async () => {
    const w = world()
    const workflow = valueOf(await w.registry.dispatch(w.ctx(), WORKFLOW))
    w.sessions.cancelAnswers('requested')
    valueOf(await w.registry.withdraw(w.ctx(), workflow.id))
    expect(await read(w, workflow.id)).toMatchObject({
      interrupted: { by: 'dispatcher', nodes: null },
    })
  })

  it('says its dispatcher stopped a workflow whose call was withdrawn while that session is there', async () => {
    const w = world()
    const workflow = valueOf(await w.registry.dispatch(w.ctx(), WORKFLOW))
    w.sessions.cancelAnswers('requested')
    expect(await w.registry.callClosed(TENANT, 'call-run', 'withdrawn')).toBe('done')
    expect(await read(w, workflow.id)).toMatchObject({
      interrupted: { by: 'dispatcher', nodes: null },
    })
  })

  it('answers unavailable while the registry cannot be read, and withdraws nothing', async () => {
    const w = world()
    const dispatch = await started(w)
    w.store.readable(false)
    expect(await w.registry.callClosed(TENANT, dispatch.call, 'withdrawn')).toBe('unavailable')
    w.store.readable(true)
    expect(await read(w, dispatch.id)).toMatchObject({ state: 'started' })
    expect(w.sessions.cancelled).toEqual([])
  })

  it('confirms the stop of an ordinary dispatch though a dispatch its session made goes on: that one is not withdrawn (DP-07)', async () => {
    const w = world()
    const dispatch = await started(w)
    w.sessions.seat(TENANT, { session: dispatch.session })
    const below = valueOf(
      await w.registry.dispatch(w.ctx(dispatch.session), {
        mode: 'delegate',
        agent: 'helper',
        instruction: 'one part',
        call: 'call-below',
      }),
    )
    expect(await w.registry.callClosed(TENANT, dispatch.call, 'withdrawn')).toBe('done')
    expect(await read(w, dispatch.id)).toMatchObject({ state: 'withdrawn', stop: 'confirmed' })
    expect(await w.store.dispatch(TENANT, below.id)).toMatchObject({ value: { state: 'started' } })
  })

  it('answers done for a call no open dispatch is of, and changes nothing', async () => {
    const w = world()
    const dispatch = await started(w)
    expect(await w.registry.callClosed(TENANT, 'call-elsewhere', 'withdrawn')).toBe('done')
    expect(await read(w, dispatch.id)).toMatchObject({ state: 'started' })
  })
})

describe('a dispatch driven from several sides at once', () => {
  it('is driven once: whoever else asks waits for the creation that goes on', async () => {
    const w = world()
    const release = w.sessions.holdCreations()
    const asked = w.registry.dispatch(w.ctx(), ASK)
    await vi.waitFor(async () =>
      expect(await w.store.openOf(TENANT, PARENT)).toEqual({ kind: 'read', value: 1 }),
    )
    const others = [w.registry.reconcile(TENANT), w.registry.reconcile(TENANT)]
    await new Promise(resolve => setTimeout(resolve, 5))
    expect(release()).toBe(1)
    expect(valueOf(await asked)).toMatchObject({ state: 'started' })
    expect(await Promise.all(others)).toEqual(['done', 'done'])
  })
})

describe('work taken back when nobody heard whether its session was made (DP-04, DP-05)', () => {
  it('a session whose creation was answered to nobody is stopped when its work is taken back', async () => {
    const w = world()
    w.sessions.createNext('unknown-created')
    const lost = valueOf(await w.registry.dispatch(w.ctx(), ASK))
    await w.registry.withdraw(w.ctx(), lost.id)
    expect(w.sessions.cancelled).toEqual([lost.session])
    expect(await read(w, lost.id)).toMatchObject({ state: 'withdrawn', stop: 'confirmed' })
  })

  it('a session that was not made when its work was taken back can never be made after that', async () => {
    const w = world()
    w.sessions.createNext('unknown')
    const lost = valueOf(await w.registry.dispatch(w.ctx(), ASK))
    await w.registry.withdraw(w.ctx(), lost.id)
    expect(await read(w, lost.id)).toMatchObject({ state: 'withdrawn', stop: 'not-needed' })
    await w.sessions.create(TENANT, { session: lost.session, dispatch: lost, permission: 'never' })
    expect([w.sessions.created, w.sessions.cancelled]).toEqual([[], []])
  })

  it('whether a session was made is asked until it is known, over restarts; the call is told after ten minutes that it is not', async () => {
    const w = world()
    w.sessions.createNext('unknown-created')
    const { id, call, session } = valueOf(await w.registry.dispatch(w.ctx(), ASK))
    w.sessions.makingKnown(false)
    const taken = valueOf(await w.registry.withdraw(w.ctx(), id))
    expect(taken).toMatchObject({ stop: 'start-not-known', delivery: null })
    w.clock.advance(9 * 60_000)
    await w.rebuilt().reconcile(TENANT)
    expect(w.waits.handed).toEqual([])
    w.clock.advance(60_000)
    await w.rebuilt().reconcile(TENANT)
    expect(w.waits.answers.get(call)).toMatchObject({ state: 'withdrawn', stop: 'start-not-known' })
    await w.rebuilt().reconcile(TENANT)
    expect([w.sessions.asked.length > 3, w.waits.handed.length]).toEqual([true, 1])
    w.sessions.makingKnown(true)
    await w.rebuilt().reconcile(TENANT)
    expect(w.sessions.cancelled).toContain(session)
    expect(await read(w, id)).toMatchObject({ stop: 'confirmed', delivery: { kind: 'delivered' } })
    expect(w.waits.handed).toHaveLength(1)
  })

  it('a run that was taken back is asked to stop also while its call cannot be read', async () => {
    const w = world()
    const { id, session } = await started(w)
    w.waits.unreadable(true)
    await w.registry.withdraw(w.ctx(), id)
    expect(w.sessions.cancelled).toEqual([session])
  })
})

describe('work whose session nobody can tell of, though nobody took it back (DP-05)', () => {
  const NEVER = Array.from({ length: 12 }, () => 'unknown' as const)

  const RUN = {
    mode: 'workflow',
    graph: { start: 'take', nodes: { take: { kind: 'take' } } },
    instruction: 'the eight items',
    call: 'call-run',
  } as const

  async function unheard(asked: typeof ASK | typeof RUN = ASK) {
    const w = world()
    w.sessions.createNext(...NEVER)
    const { id, call, session } = valueOf(await w.registry.dispatch(w.ctx(), asked))
    w.clock.advance(9 * 60_000)
    await w.rebuilt().reconcile(TENANT)
    expect(w.waits.handed).toEqual([])
    w.clock.advance(60_000)
    await w.rebuilt().reconcile(TENANT)
    expect(w.waits.answers.get(call)).toMatchObject({ state: 'accepted' })
    await w.rebuilt().reconcile(TENANT)
    expect(w.waits.handed).toHaveLength(1)
    expect((await read(w, id)).state).toBe('accepted')
    w.sessions.createNext()
    return { w, id, session, call }
  }

  it('its call is told so after ten minutes and once, over restarts; the report then comes as an input', async () => {
    const { w, id, session } = await unheard()
    await w.rebuilt().reconcile(TENANT)
    expect((await read(w, id)).state).toBe('started')
    await w.registry.report(w.ctx(session), 'the work is done')
    expect(w.sessions.sent).toMatchObject([{ to: PARENT, text: 'the work is done' }])
    expect((await read(w, id)).delivery).toEqual({ kind: 'delivered', to: 'input' })
  })

  it('and so does why it failed', async () => {
    const { w, id, call } = await unheard()
    w.sessions.createNext('failed')
    await w.rebuilt().reconcile(TENANT)
    const failure = { cause: 'session-not-created', detail: 'the session could not be created' }
    expect(w.sessions.sent).toMatchObject([{ to: PARENT, call, text: '', failure }])
    expect(await read(w, id)).toMatchObject({
      state: 'failed',
      delivery: { kind: 'delivered', to: 'input' },
    })
  })

  it('and so does that a workflow was cancelled in its own session, once it has stopped', async () => {
    const { w, id, session, call } = await unheard(RUN)
    await w.rebuilt().reconcile(TENANT)
    w.sessions.fate(session, { kind: 'cancelled', detail: 'a person stopped it' })
    await w.rebuilt().reconcile(TENANT)
    expect(w.sessions.sent).toMatchObject([
      { to: PARENT, call, text: '', failure: { cause: 'run-cancelled' } },
    ])
    expect(w.sessions.sent[0]?.failure?.detail).toContain('Nodes that finished: ')
    expect(await read(w, id)).toMatchObject({ state: 'withdrawn', stop: 'confirmed' })
  })

  it('is not begun before its call has that word: whatever the call takes, it takes once', async () => {
    const w = world()
    w.sessions.createNext(...NEVER)
    const { id, session } = valueOf(await w.registry.dispatch(w.ctx(), ASK))
    w.clock.advance(10 * 60_000)
    w.waits.unreadable(true)
    await w.rebuilt().reconcile(TENANT)
    w.sessions.createNext()
    await w.rebuilt().reconcile(TENANT)
    expect(await read(w, id)).toMatchObject({ state: 'accepted', delivery: { kind: 'pending' } })
    expect(w.sessions.created).toEqual([])
    w.waits.unreadable(false)
    await w.rebuilt().reconcile(TENANT)
    await w.registry.report(w.ctx(session), 'the work is done')
    expect(w.waits.handed.at(-1)?.outcome.state).toBe('accepted')
    expect(w.sessions.sent).toMatchObject([{ to: PARENT, text: 'the work is done' }])
  })
})
