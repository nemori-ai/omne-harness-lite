import { describe, expect, it } from 'vitest'
import { reportInputOf } from '@omne-harness/dispatch'
import type { Dispatch, SessionRef } from '@omne-harness/dispatch-contract'
import {
  forkPointText,
  placeText,
  sourceRequestIdentities,
  type HistoryPage,
  type InputFate,
  type RunId,
  type SessionFailure,
  type SessionPlace,
  type WorkSnapshot,
  MAX_SESSION_DEPTH,
  loopGraphDigest,
} from '@omne-harness/session-contract'
import { testingWorkspace } from '@omne-harness/session-contract/testing'
import { DISPATCH_SOURCES, type Called } from '../src/index.ts'
import {
  LEGAL_TENANT,
  MODES,
  NOWHERE,
  OTHER_TENANT,
  PARENT,
  PEER,
  TENANT,
  dispatchOf,
  work,
  world,
} from './world.ts'

const RUN = 'run_1' as RunId
const POINT = { epoch: 'key/epoch:0', upper: '3', position: '44' }
const failure = (kind: string): { failure: SessionFailure } =>
  ({ failure: { kind, action: 'x', owner: 'x', diagnostic: 'x', operation: 'x' } }) as never
const startOf = (id: string) =>
  sourceRequestIdentities({
    tenant: LEGAL_TENANT,
    source: DISPATCH_SOURCES.instruction,
    request: id,
  })

function entry(kind: string, payload: unknown) {
  const tree = (value: unknown): unknown =>
    value === null
      ? { kind: 'null' }
      : typeof value === 'string'
        ? { kind: 'string', value }
        : typeof value === 'number'
          ? { kind: 'number', lexeme: String(value) }
          : Array.isArray(value)
            ? { kind: 'array', items: value.map(tree) }
            : {
                kind: 'object',
                entries: Object.entries(value as object).map(([key, v]) => ({
                  key,
                  value: tree(v),
                })),
              }
  return { id: `e-${kind}`, kind, payload: tree(payload) }
}
const page = (entries: unknown[], next: string | null = null): { ok: HistoryPage } =>
  ({ ok: { entries, next, exhausted: next === null } }) as never
const said = (...texts: string[]) =>
  entry('message.assistant', {
    message: { role: 'assistant', blocks: texts.map(text => ({ kind: 'text', text })) },
  })
const ended = (run: string, outcome = 'completed') =>
  entry('run.terminal', { terminal: { run, outcome } })

describe('the session of a dispatch', () => {
  it('has one identity for one dispatch of one tenant, the one Session derives for the request', () => {
    const { sessions } = world()
    const dispatch = dispatchOf()
    expect(sessions.sessionOf(TENANT, dispatch.id)).toBe(startOf(dispatch.id).session)
    expect(sessions.sessionOf(TENANT, dispatch.id)).toMatch(/^[0-9a-f]{64}$/u)
    expect(
      sessions.sessionOf(TENANT, dispatchOf({ id: `dsp_${'2'.repeat(64)}` as never }).id),
    ).not.toBe(sessions.sessionOf(TENANT, dispatch.id))
  })
})

describe('the row of a session', () => {
  it('reads how many layers are still below it, the archive, the definition and the permission mode of now from the session itself', async () => {
    const { sessions, script, made } = world()
    script.works.set(PEER, {
      kind: 'read',
      value: work(PEER, { lifecycle: 'archived', tree: { root: PARENT as never, depth: 2 } }),
    })
    expect(await sessions.row(TENANT, PEER)).toEqual({
      kind: 'read',
      value: {
        session: PEER,
        room: MAX_SESSION_DEPTH - 2,
        archived: true,
        agent: 'coding',
        permission: 'auto_permission',
      },
    })
    expect(await sessions.row(TENANT, PARENT)).toMatchObject({
      value: { room: MAX_SESSION_DEPTH, archived: false },
    })
    script.works.set(PEER, {
      kind: 'read',
      value: work(PEER, { tree: { root: PARENT as never, depth: MAX_SESSION_DEPTH } }),
    })
    expect(await sessions.row(TENANT, PEER)).toMatchObject({ value: { room: 0 } })
    expect(made('work')).toEqual([
      { tenant: LEGAL_TENANT, session: PEER },
      { tenant: LEGAL_TENANT, session: PARENT },
      { tenant: LEGAL_TENANT, session: PEER },
    ])
  })

  it('answers that the tenant has no such session, and asks nothing more', async () => {
    const { sessions, made } = world()
    expect(await sessions.row(TENANT, PEER)).toEqual({ kind: 'read', value: null })
    expect(made('modes')).toEqual([])
  })

  it('answers no session for a tenant text that is no tenant, without asking Session', async () => {
    const { sessions, calls } = world()
    expect(await sessions.row(OTHER_TENANT, PARENT)).toEqual({ kind: 'read', value: null })
    expect(calls).toEqual([])
  })

  it('is unavailable when the session or its modes cannot be read', async () => {
    const first = world()
    first.script.works.set(PARENT, { kind: 'unavailable' })
    expect(await first.sessions.row(TENANT, PARENT)).toEqual({ kind: 'unavailable' })
    const second = world()
    second.script.modes = { kind: 'unavailable' }
    expect(await second.sessions.row(TENANT, PARENT)).toEqual({ kind: 'unavailable' })
  })
})

describe('whether the session of a dispatch was ever made (DP-04)', () => {
  const ask = (w: ReturnType<typeof world>, change: Partial<Dispatch> = {}) => {
    const dispatch = dispatchOf(change)
    const { session, input, create } = startOf(dispatch.id)
    const asked = { session: session as unknown as SessionRef, dispatch }
    const stands = (more: Partial<WorkSnapshot>) =>
      w.script.works.set(session, { kind: 'read', value: work(session, more) })
    return { input, create, stands, wasMade: () => w.sessions.wasMade(TENANT, asked) }
  }
  const BEGUN = { pending: ['msg_1'] } as unknown as Partial<WorkSnapshot>
  const DENIED = failure('denied')
  const CONFLICT = failure('conflict')

  it('is made when its starting input is there, and nothing is written', async () => {
    const w = world()
    const { input, wasMade } = ask(w)
    w.script.fates.set(input, { ok: { kind: 'pending', returnedFrom: null } })
    expect(await wasMade()).toBe('made')
    expect(w.made('create')).toEqual([])
  })

  it.each(['delegate', 'handoff'] as const)(
    'where the input is not there, the operation that would make the %s is taken by a session with nothing to do',
    async mode => {
      const w = world()
      const { create, wasMade } = ask(w, { mode })
      expect(await wasMade()).toBe('never')
      const kind = mode === 'handoff' ? 'handoff' : 'child'
      expect(w.made('create')).toMatchObject([
        {
          operation: create,
          creation: { modes: null, standing: { initial: null, relation: { kind } } },
        },
      ])
    },
  )

  it.each<[string, Called<unknown> | Error, string]>([
    ['is done', { ok: null }, 'never'],
    ['was done before', { failure: { kind: 'invalid', field: 'intent', reason: 'r' } }, 'never'],
    ['has no known result', 'unknown', 'unknown'],
    ['is not carried out now', new Error('down'), 'unknown'],
  ])(
    'the session with nothing to do is put away, and it is not known before that %s',
    async (_name, answer, said) => {
      const w = world()
      w.script.archive = answer
      const { wasMade, stands } = ask(w)
      expect(await wasMade()).toBe(said)
      stands({})
      for (const taken of [CONFLICT, DENIED]) {
        w.script.create = taken
        expect(await wasMade()).toBe(said)
      }
      const put = w.made('archive') as { session: string; operation: string }[]
      expect(put[0]).toMatchObject({ session: startOf(dispatchOf().id).session })
      expect(put).toEqual([put[0], put[0], put[0]])
    },
  )

  it.each([
    ['the operation is taken already', CONFLICT],
    ['dispatch may not create any more', DENIED],
  ])('is made where %s, and the session has work', async (_name, answer) => {
    const w = world()
    const { wasMade, stands } = ask(w)
    stands(BEGUN)
    w.script.create = answer
    expect(await wasMade()).toBe('made')
    expect(w.made('archive')).toEqual([])
  })

  it('is never made where dispatch may not create any more and no session is there; it is not known while that cannot be told', async () => {
    const w = world()
    w.script.create = DENIED
    const { wasMade } = ask(w)
    expect(await wasMade()).toBe('never')
    for (const there of [{ kind: 'unavailable' } as const, new Error('down')]) {
      w.script.there = there
      expect(await wasMade()).toBe('unknown')
    }
  })

  it.each<[string, Called<unknown> | Error, string]>([
    ['is refused', { failure: { kind: 'archived' } }, 'never'],
    [
      'is not carried out now',
      { failure: { kind: 'unavailable', owner: 'o', diagnostic: 'd' } },
      'unknown',
    ],
    ['has no known result', 'unknown', 'unknown'],
    ['fails', new Error('down'), 'unknown'],
  ])('when that creation %s', async (_name, answer, said) => {
    const w = world()
    w.script.create = answer
    expect(await ask(w).wasMade()).toBe(said)
  })

  it('is not known while the input cannot be read, and then nothing is written', async () => {
    const w = world()
    const { input, wasMade } = ask(w)
    w.script.fates.set(input, new Error('down'))
    expect(await wasMade()).toBe('unknown')
    expect(w.made('create')).toEqual([])
  })
})

describe('a dispatch whose component may not ask of sessions any more', () => {
  const SELF = startOf(dispatchOf().id).session
  const denied = (stands: Partial<WorkSnapshot> | null) => {
    const w = world()
    w.script.create = failure('denied')
    if (stands !== null) w.script.works.set(SELF, { kind: 'read', value: work(SELF, stands) })
    const dispatch = dispatchOf()
    const started = { ...dispatch, session: SELF as unknown as SessionRef }
    return {
      w,
      create: () =>
        w.sessions.create(TENANT, { session: started.session, dispatch, permission: 'never' }),
      fate: () => w.sessions.startFate(TENANT, started),
      stop: () => w.sessions.cancelStart(TENANT, started),
    }
  }
  const GOING = { run: { kind: 'active', run: RUN } } as unknown as Partial<WorkSnapshot>

  it('goes on where its session is there, and fails where it is not; it is not known while that cannot be told', async () => {
    expect(await denied(GOING).create()).toEqual({ kind: 'created' })
    const { w, create } = denied(null)
    expect(await create()).toEqual({ kind: 'failed', detail: 'denied' })
    w.script.there = { kind: 'unavailable' }
    expect(await create()).toEqual({ kind: 'unknown' })
  })

  it('is followed and stopped by what the session itself tells', async () => {
    const { w, fate, stop } = denied(GOING)
    expect(await fate()).toEqual({ kind: 'read', value: { kind: 'running' } })
    expect(await stop()).toEqual({ kind: 'requested' })
    expect(w.made('cancelRun')).toMatchObject([{ session: SELF, run: RUN }])
    const none = denied(null)
    expect(await none.fate()).toEqual({ kind: 'read', value: { kind: 'absent' } })
    expect(await none.stop()).toMatchObject({ kind: 'stopped' })
  })
})

describe('creating the session of a dispatch', () => {
  it('creates an unattended child of the dispatching session with the instruction as its starting input', async () => {
    const { sessions, made } = world()
    const dispatch = dispatchOf({ expectation: 'three lines' })
    const identities = startOf(dispatch.id)
    const answer = await sessions.create(TENANT, {
      session: identities.session as unknown as SessionRef,
      dispatch,
      permission: 'never',
    })
    expect(answer).toEqual({ kind: 'created' })
    const [call] = made('create') as [{ creation: unknown }]
    expect(call).toMatchObject({
      tenant: LEGAL_TENANT,
      session: identities.session,
      operation: identities.create,
      creation: {
        agent: 'helper',
        place: NOWHERE,
        modes: { ...MODES, permission: 'never' },
        standing: {
          relation: { kind: 'child', parent: PARENT },
          attendance: 'unattended',
          initial: {
            kind: 'ordinary',
            input: identities.input,
            source: 'dispatch.instruction',
            message: { role: 'system_reminder' },
            sender: PARENT,
          },
        },
      },
    })
    const text = JSON.stringify(call.creation)
    for (const part of [dispatch.instruction, 'three lines', dispatch.id, PARENT, 'report'])
      expect(text).toContain(part)
  })

  it('is let carry what its dispatch names, by the names Session keeps a gate by, and is told of nothing where none is', async () => {
    const { sessions, made } = world()
    const gate = { capability: 'tool.Computer', key: 'tool.use' }
    const named = { capabilityId: 'tool.Computer', enforcementKey: 'tool.use' }
    const relationOf = async (allow: Dispatch['allow']) => {
      const dispatch = dispatchOf({ allow })
      const session = startOf(dispatch.id).session as unknown as SessionRef
      await sessions.create(TENANT, { session, dispatch, permission: 'never' })
      const { creation } = made('create').at(-1) as { creation: { standing: { relation: object } } }
      return creation.standing.relation
    }
    const all = await relationOf([{ ...gate, target: 'com.apple.Notes' }, gate])
    expect(all).toMatchObject({ parent: PARENT })
    expect((all as { carried: unknown }).carried).toStrictEqual([
      { ...named, target: 'com.apple.Notes' },
      named,
    ])
    expect(await relationOf([])).not.toHaveProperty('carried')
  })

  it('works in the copies when it has them, under the name of the work, and is not made while they are not laid', async () => {
    const { sessions, made } = world()
    const there = { ...NOWHERE, drb: { drb: 'drb_copies' } } as unknown as SessionPlace
    const isolation = {
      roots: [],
      without: [],
      notes: [],
      copies: { kind: 'laid', roots: [], place: placeText(there) },
      kept: null,
    } as const
    const create = (dispatch: Dispatch) =>
      sessions.create(TENANT, { session: PEER, dispatch, permission: 'never' })
    await create(dispatchOf({ name: '运费', isolation }))
    expect(made('create')).toMatchObject([
      { creation: { place: there, standing: { title: '运费' } } },
    ])
    const unlaid = { ...isolation, copies: { kind: 'unlaid' } } as const
    expect((await create(dispatchOf({ isolation: unlaid }))).kind).toBe('failed')
    expect(made('create')).toHaveLength(1)
  })

  it.each(['delegate', 'handoff'] as const)(
    'gives the session of a %s the loop the dispatch names, with the judgment it was accepted by (C204)',
    async mode => {
      const basis = { owner: 'agent-loops', record: 'careful', revision: 'v1', digest: 'v1' }
      const loop = { name: 'careful', basis }
      const { sessions, made } = world()
      const dispatch = dispatchOf({ mode, loop })
      await sessions.create(TENANT, { session: PEER, dispatch, permission: 'never' })
      expect(made('create')).toMatchObject([{ creation: { standing: { initialLoop: loop } } }])
      const [call] = made('create') as [{ creation: { standing: object } }]
      expect(call.creation).not.toHaveProperty('loopGraph')
      expect(call.creation.standing).not.toHaveProperty('closing')
      expect(call.creation.standing).not.toHaveProperty('once')
    },
  )

  it('creates the session of a workflow unattended, under the definition of the dispatcher, starting with the graph by its digest, withdrawing what is left when it closes, running once, with the input as handed in (C306, C308, DP-14)', async () => {
    const { sessions, made } = world()
    const graph = { start: 'take', nodes: { take: { kind: 'take' } } }
    const dispatch = dispatchOf({
      mode: 'workflow',
      agent: 'coding',
      instruction: 'the eight items',
      loop: { graph },
    })
    await sessions.create(TENANT, { session: PEER, dispatch, permission: 'never' })
    expect(made('create')).toMatchObject([
      {
        creation: {
          agent: 'coding',
          modes: { ...MODES, permission: 'never' },
          loopGraph: graph,
          standing: {
            relation: { kind: 'child', parent: PARENT },
            attendance: 'unattended',
            initialLoop: {
              digest: loopGraphDigest(graph as never),
              basis: { owner: '@omne-harness/dispatch-session', record: `dispatch/${dispatch.id}` },
            },
            closing: 'withdraw',
            once: true,
            initial: {
              source: 'dispatch.instruction',
              message: { role: 'system_reminder', blocks: [{ text: 'the eight items' }] },
            },
          },
        },
      },
    ])
  })

  it('a dispatch that names no loop creates a session that starts with none', async () => {
    const { sessions, made } = world()
    await sessions.create(TENANT, { session: PEER, dispatch: dispatchOf(), permission: 'never' })
    const [call] = made('create') as [{ creation: { standing: object } }]
    expect(call.creation.standing).not.toHaveProperty('initialLoop')
  })

  it('creates an attended main session handed over from the dispatching session, with the defaults of the tenant', async () => {
    const { sessions, made } = world()
    const dispatch = dispatchOf({ mode: 'handoff' })
    await sessions.create(TENANT, {
      session: startOf(dispatch.id).session as unknown as SessionRef,
      dispatch,
      permission: 'never',
    })
    expect(made('create')).toMatchObject([
      {
        creation: {
          modes: null,
          standing: { relation: { kind: 'handoff', origin: PARENT }, attendance: 'attended' },
        },
      },
    ])
    expect(made('modes')).toEqual([])
  })

  const PLACES = [
    ['nothing selected', NOWHERE],
    [
      'a workspace',
      {
        workspace: testingWorkspace('wsp_00000000000000000000000001'),
        workspaceAttachment: { instance: 'i1', basis: 'b1' },
      },
    ],
    ['a DRB', { ...NOWHERE, drb: { drb: 'drb_1', basis: 'in-use@1' } }],
    ['nothing any more: all it had was taken away', { ...NOWHERE, emptied: true }],
    ['a sealed place', { ...NOWHERE, sealed: true }],
    [
      'a DRB, with a mark taken along',
      {
        ...NOWHERE,
        drb: { drb: 'drb_1', basis: 'in-use@1' },
        carried: [{ mark: 'root/api/repo#1', name: 'repo' }] as never,
      },
    ],
  ] as const satisfies readonly (readonly [string, SessionPlace])[]
  const MODES_OF_DISPATCH = ['spawn', 'delegate', 'handoff', 'workflow'] as const

  it.each(
    PLACES.flatMap(([name, place]) =>
      MODES_OF_DISPATCH.map(mode => [mode, name, place as SessionPlace] as const),
    ),
  )(
    'gives the session of a %s the place its dispatch was accepted at, whatever the dispatching session selected since: %s',
    async (mode, _name, place) => {
      const { sessions, script, made } = world()
      const since = { drb: 'drb_since', basis: 'in-use@9' }
      const changed = { kind: 'workspace', value: null, workspaceAttachment: null, drb: since }
      script.works.set(PARENT, {
        kind: 'read',
        value: work(PARENT, { changes: [changed as never] }),
      })
      const context = mode === 'spawn' ? forkPointText(POINT) : null
      const loop = mode === 'workflow' ? { graph: { start: 'end' } } : null
      const dispatch = dispatchOf({ mode, context, loop, place: placeText(place) } as never)
      const asked = { session: PEER, dispatch, permission: 'never' }
      expect(await sessions.create(TENANT, asked)).toEqual({ kind: 'created' })
      expect((made('create') as [{ creation: { place: unknown } }])[0].creation.place).toEqual(
        place,
      )
    },
  )

  it.each([null, 'not a place', '{"workspace":"not-a-workspace"}'])(
    'makes no session for a dispatch that does not say where it works: %s',
    async place => {
      const { sessions, made } = world()
      const dispatch = dispatchOf({ place })
      expect(
        await sessions.create(TENANT, { session: PEER, dispatch, permission: 'never' }),
      ).toEqual({ kind: 'failed', detail: 'the dispatch does not say where its session works' })
      expect(made('create')).toEqual([])
    },
  )

  it('says where a session works now, with the evidence its owner gave at the check, or why no session can be made there', async () => {
    const { sessions, script, made } = world()
    const at = { ...NOWHERE, drb: { drb: 'drb_1', basis: 'in-use@1' } }
    const parent = work(PARENT, { creation: at as never })
    script.works.set(PARENT, { kind: 'read', value: parent })
    const now = { ...NOWHERE, drb: { drb: 'drb_1', basis: 'in-use@2' }, carried: ['mark'] as never }
    script.place = { kind: 'read', value: { kind: 'usable', place: now } }
    expect(await sessions.placeOf(TENANT, PARENT)).toEqual({
      kind: 'read',
      value: { kind: 'usable', place: placeText(now) },
    })
    expect(made('checkPlace')).toEqual([
      { tenant: LEGAL_TENANT, session: PARENT, place: at, work: parent },
    ])
    const unusable = { kind: 'unusable', detail: 'the DRB drb_1: it was released' } as const
    script.place = { kind: 'read', value: unusable }
    expect(await sessions.placeOf(TENANT, PARENT)).toEqual({ kind: 'read', value: unusable })
  })

  it('does not say where a session works while it, or whether the place can be used, cannot be read', async () => {
    for (const place of [{ kind: 'unavailable' } as const, new Error('down')]) {
      const { sessions, script } = world()
      script.place = place
      expect(await sessions.placeOf(TENANT, PARENT)).toEqual({ kind: 'unavailable' })
    }
    for (const read of [{ kind: 'unavailable' }, { kind: 'read', value: null }] as const) {
      const { sessions, script, made } = world()
      script.works.set(PARENT, read)
      expect(await sessions.placeOf(TENANT, PARENT)).toEqual({ kind: 'unavailable' })
      expect(made('checkPlace')).toEqual([])
    }
    const { sessions } = world()
    expect(await sessions.placeOf(OTHER_TENANT, PARENT)).toEqual({ kind: 'unavailable' })
  })

  it.each([
    ['a refusal', failure('archived'), { kind: 'failed', detail: 'archived' }],
    ['a denial', failure('denied'), { kind: 'failed', detail: 'denied' }],
    [
      'an invalid creation',
      { failure: { kind: 'invalid', field: 'creation.relation', reason: 'depth' } },
      { kind: 'failed', detail: 'invalid: creation.relation: depth' },
    ],
    ['a commit of unknown result', failure('commit-unknown'), { kind: 'unknown' }],
    ['an unavailable session', failure('unavailable'), { kind: 'unknown' }],
    ['a quarantined session', failure('quarantined'), { kind: 'unknown' }],
    ['a call of unknown result', 'unknown', { kind: 'unknown' }],
    ['a thrown call', new Error('down'), { kind: 'unknown' }],
  ] as const)('answers %s of the creation as it is', async (_name, answer, expected) => {
    const { sessions, script } = world()
    script.create = answer as never
    const dispatch = dispatchOf()
    expect(await sessions.create(TENANT, { session: PEER, dispatch, permission: 'never' })).toEqual(
      expected,
    )
  })

  it('does not create while the modes of the dispatching session cannot be read', async () => {
    const { sessions, script, made } = world()
    script.modes = { kind: 'unavailable' }
    const dispatch = dispatchOf()
    expect(await sessions.create(TENANT, { session: PEER, dispatch, permission: 'never' })).toEqual(
      {
        kind: 'unknown',
      },
    )
    expect(made('create')).toEqual([])
  })
})

describe('where the starting input of the session is', () => {
  const fateOf = async (
    fate: InputFate | { failure: SessionFailure } | Error,
    pages: unknown[] = [],
    child: Partial<WorkSnapshot> = {},
    mode: 'delegate' | 'workflow' = 'delegate',
  ) => {
    const { sessions, script, made } = world()
    const dispatch = dispatchOf({ mode })
    const identities = startOf(dispatch.id)
    script.fates.set(
      identities.input,
      fate instanceof Error || 'failure' in fate ? (fate as never) : { ok: fate },
    )
    script.works.set(identities.session, { kind: 'read', value: work(identities.session, child) })
    script.pages.push(...(pages as never[]))
    const session = identities.session as unknown as SessionRef
    const answer = await sessions.startFate(TENANT, { id: dispatch.id, session, mode })
    return { answer, made, identities }
  }

  describe('of a workflow, whose one run is the whole of its work (C307)', () => {
    const failedAt = (end: unknown) =>
      entry('run.terminal', { terminal: { run: RUN, outcome: 'failed' }, end })
    const NODE_FAILED = {
      kind: 'node-failed',
      node: 'fan/read',
      category: 'tool',
      failureKind: 'invalid',
      diagnostic: 'no such file',
    }

    it('answers with the last reply once that run completed, with no wait for the session to be quiet', async () => {
      const completed: InputFate = { kind: 'answered', run: RUN, terminal: 'completed' }
      const late = { backgroundPlaceholders: ['consumption-1'] } as never
      const { answer } = await fateOf(
        completed,
        [page([ended(RUN), said('the summary')])],
        late,
        'workflow',
      )
      expect(answer).toEqual({ kind: 'read', value: { kind: 'ended', reply: 'the summary' } })
    })

    it('is running while that run goes on, and reads no history', async () => {
      const going: InputFate = { kind: 'answered', run: RUN, terminal: 'active' }
      const { answer, made } = await fateOf(going, [], {}, 'workflow')
      expect(answer).toEqual({ kind: 'read', value: { kind: 'running' } })
      expect(made('history')).toEqual([])
    })

    const endedRun = (outcome: 'completed' | 'failed') =>
      ({ run: { kind: 'terminal', terminal: { run: RUN, outcome } } }) as never

    it.each([
      ['answered by', { kind: 'answered', run: RUN, terminal: 'failed' }],
      ['given back by', { kind: 'pending', returnedFrom: RUN }],
      ['never taken by', { kind: 'pending', returnedFrom: null }],
    ] as const)(
      'answers failed with the node it stopped at when the input is %s a run that failed',
      async (_name, fate) => {
        const { answer } = await fateOf(
          fate,
          [page([failedAt({ failure: NODE_FAILED }), entry('run.started', {})])],
          endedRun('failed'),
          'workflow',
        )
        expect(answer).toEqual({
          kind: 'read',
          value: { kind: 'failed', detail: 'the run failed at node fan/read: no such file' },
        })
      },
    )

    it('answers with the last reply when its run completed without taking the starting input', async () => {
      const untaken: InputFate = { kind: 'pending', returnedFrom: null }
      const { answer } = await fateOf(
        untaken,
        [page([ended(RUN), said('computed')])],
        endedRun('completed'),
        'workflow',
      )
      expect(answer).toEqual({ kind: 'read', value: { kind: 'ended', reply: 'computed' } })
    })

    it.each([
      ['is running while its run goes on before it takes the input', 'active', 'running'],
      ['waits while no run has started', 'none', 'waiting'],
    ] as const)('%s, and reads no history', async (_name, run, expected) => {
      const untaken: InputFate = { kind: 'pending', returnedFrom: null }
      const state = run === 'active' ? { kind: 'active', run: RUN } : { kind: 'none' }
      const { answer, made } = await fateOf(untaken, [], { run: state } as never, 'workflow')
      expect(answer).toEqual({ kind: 'read', value: { kind: expected } })
      expect(made('history')).toEqual([])
    })

    it('is unavailable while the work of its session cannot be read, and absent with no session', async () => {
      const untaken: InputFate = { kind: 'pending', returnedFrom: null }
      const { sessions, script } = world()
      const dispatch = dispatchOf({ mode: 'workflow' })
      const identities = startOf(dispatch.id)
      script.fates.set(identities.input, { ok: untaken })
      const at = {
        id: dispatch.id,
        session: identities.session as never,
        mode: 'workflow' as const,
      }
      script.works.set(identities.session, { kind: 'unavailable' })
      expect(await sessions.startFate(TENANT, at)).toEqual({ kind: 'unavailable' })
      script.works.set(identities.session, { kind: 'read', value: null })
      expect(await sessions.startFate(TENANT, at)).toEqual({
        kind: 'read',
        value: { kind: 'absent' },
      })
    })

    it('answers failed with the reason alone when the end names no node, and is unavailable when the end cannot be read', async () => {
      const failed: InputFate = { kind: 'answered', run: RUN, terminal: 'failed' }
      const reason = { kind: 'no-reply', cause: null, upstreamStatus: null, diagnostic: 'over' }
      const { answer } = await fateOf(
        failed,
        [page([failedAt({ failure: reason }), entry('run.started', {})])],
        {},
        'workflow',
      )
      expect(answer).toEqual({
        kind: 'read',
        value: { kind: 'failed', detail: 'the run failed: over' },
      })
      expect((await fateOf(failed, [new Error('down')], {}, 'workflow')).answer).toEqual({
        kind: 'unavailable',
      })
    })

    it('answers failed with the node alone when the end gives no reason', async () => {
      const failed: InputFate = { kind: 'answered', run: RUN, terminal: 'failed' }
      const { diagnostic: _said, ...silent } = NODE_FAILED
      const { answer } = await fateOf(
        failed,
        [page([failedAt({ failure: silent }), entry('run.started', {})])],
        {},
        'workflow',
      )
      expect(answer).toEqual({
        kind: 'read',
        value: { kind: 'failed', detail: 'the run failed at node fan/read' },
      })
    })

    it('an ordinary dispatch says no node of the run that failed', async () => {
      const failed: InputFate = { kind: 'pending', returnedFrom: RUN }
      const { answer } = await fateOf(failed, [
        page([failedAt({ failure: NODE_FAILED }), entry('run.started', {})]),
      ])
      expect(answer).toEqual({
        kind: 'read',
        value: { kind: 'failed', detail: 'the run failed: no such file' },
      })
    })
  })

  it.each([
    ['pending', { kind: 'pending', returnedFrom: null }, { kind: 'waiting' }],
    ['taken by a run', { kind: 'taken', run: RUN }, { kind: 'running' }],
    [
      'answered while the run goes on',
      { kind: 'answered', run: RUN, terminal: 'active' },
      { kind: 'running' },
    ],
    [
      'answered by a run that was cancelled',
      { kind: 'answered', run: RUN, terminal: 'cancelled' },
      { kind: 'cancelled', detail: 'the run was cancelled' },
    ],
    [
      'settled by a cancellation',
      { kind: 'settled', by: 'cancelled', run: RUN },
      { kind: 'cancelled', detail: 'settled by cancelled' },
    ],
    [
      'settled by the archive',
      { kind: 'settled', by: 'archived', run: null },
      { kind: 'cancelled', detail: 'settled by archived' },
    ],
    [
      'refused',
      { kind: 'refused', reason: 'too-large' },
      { kind: 'failed', detail: 'refused: too-large' },
    ],
  ] as const)('answers an input that is %s', async (_name, fate, expected) => {
    expect((await fateOf(fate as InputFate)).answer).toEqual({ kind: 'read', value: expected })
  })

  it('answers that the session has no such input', async () => {
    expect((await fateOf(failure('denied'))).answer).toEqual({
      kind: 'read',
      value: { kind: 'absent' },
    })
  })

  it.each([
    ['another failure', failure('unavailable')],
    ['a thrown read', new Error('down')],
  ])('is unavailable on %s', async (_name, answer) => {
    expect((await fateOf(answer)).answer).toEqual({ kind: 'unavailable' })
  })

  it('answers, once the session is quiet, with the text of the last assistant message of its latest run', async () => {
    const completed: InputFate = { kind: 'answered', run: RUN, terminal: 'completed' }
    const { answer, made } = await fateOf(completed, [
      page([ended('run_2')], 'c1'),
      page([said('first part', 'second part'), said('an earlier step'), entry('run.started', {})]),
    ])
    expect(answer).toEqual({
      kind: 'read',
      value: { kind: 'ended', reply: 'first part\nsecond part' },
    })
    expect(made('history')).toMatchObject([
      { kinds: ['message.assistant', 'run.started', 'run.terminal'], cursor: null },
      { cursor: 'c1' },
    ])
  })

  it.each([
    ['a run goes on', { run: { kind: 'active' } }],
    ['an input waits', { pending: ['input-1'] }],
    ['a call is in the background', { backgroundPlaceholders: ['consumption-1'] }],
  ] as const)(
    'answers that the work goes on while %s after its first run, and reads no history',
    async (_name, child) => {
      const completed: InputFate = { kind: 'answered', run: RUN, terminal: 'completed' }
      const { answer, made } = await fateOf(completed, [], child as Partial<WorkSnapshot>)
      expect(answer).toEqual({ kind: 'read', value: { kind: 'running' } })
      expect(made('history')).toEqual([])
    },
  )

  it('is between two runs once the last completed and a call in the background can open another', async () => {
    const completed: InputFate = { kind: 'answered', run: RUN, terminal: 'completed' }
    const between = (outcome: string) => ({
      run: { kind: 'terminal', terminal: { run: 'run_2', outcome } },
      backgroundPlaceholders: ['consumption-1'],
    })
    const of = async (outcome: string) =>
      (await fateOf(completed, [], between(outcome) as unknown as Partial<WorkSnapshot>)).answer
    expect(await of('completed')).toEqual({ kind: 'read', value: { kind: 'between' } })
    expect(await of('failed')).toEqual({ kind: 'read', value: { kind: 'running' } })
  })

  it.each([
    ['an input that opens no run', { pending: ['input-1'], quietInputs: ['input-1'] }],
    [
      'the input a failed run gave back, for a person to go on with',
      { pending: ['input-1'], awaitingPerson: true },
    ],
  ] as const)('is over with only %s left', async (_name, child) => {
    const completed: InputFate = { kind: 'answered', run: RUN, terminal: 'completed' }
    const { answer } = await fateOf(
      completed,
      [page([ended(RUN), said('done')])],
      child as unknown as Partial<WorkSnapshot>,
    )
    expect(answer).toEqual({ kind: 'read', value: { kind: 'ended', reply: 'done' } })
  })

  it.each([
    ['failed', { kind: 'failed', detail: 'the run failed' }],
    ['cancelled', { kind: 'cancelled', detail: 'the run was cancelled' }],
  ] as const)('answers by the latest run when it %s', async (outcome, expected) => {
    const completed: InputFate = { kind: 'answered', run: RUN, terminal: 'completed' }
    const { answer } = await fateOf(completed, [page([ended('run_2', outcome), said('x')])])
    expect(answer).toEqual({ kind: 'read', value: expected })
  })

  it('is running after a run that handed off, whose work goes on in the next session: neither ended nor cancelled', async () => {
    const handedOff = () => [page([ended('run_2', 'handed-off'), said('handing over')])]
    const completed: InputFate = { kind: 'answered', run: RUN, terminal: 'completed' }
    const untaken: InputFate = { kind: 'pending', returnedFrom: null }
    const past = { run: { kind: 'terminal', terminal: { run: RUN, outcome: 'handed-off' } } }
    const delegate = await fateOf(completed, handedOff())
    const workflow = await fateOf(untaken, handedOff(), past as never, 'workflow')
    for (const { answer } of [delegate, workflow])
      expect(answer).toEqual({ kind: 'read', value: { kind: 'running' } })
  })

  it('says no node of the latest run that failed at one, for an ordinary dispatch', async () => {
    const completed: InputFate = { kind: 'answered', run: RUN, terminal: 'completed' }
    const failedAt = entry('run.terminal', {
      terminal: { run: 'run_2', outcome: 'failed' },
      end: { failure: { kind: 'node-failed', node: 'fan/read', diagnostic: 'no such file' } },
    })
    const { answer } = await fateOf(completed, [page([failedAt, said('x')])])
    expect(answer).toEqual({
      kind: 'read',
      value: { kind: 'failed', detail: 'the run failed: no such file' },
    })
  })

  describe('answered by the failure of its run', () => {
    const failed: InputFate = { kind: 'answered', run: RUN, terminal: 'failed' }
    const failedFor = (diagnostic?: string) =>
      entry('run.terminal', {
        terminal: { run: RUN, outcome: 'failed' },
        ...(diagnostic === undefined ? {} : { end: { failure: { diagnostic } } }),
      })

    it('answers failed with the reason the end of that run gives', async () => {
      const { answer } = await fateOf(failed, [
        page([failedFor('no such file'), entry('run.started', {})]),
      ])
      expect(answer).toEqual({
        kind: 'read',
        value: { kind: 'failed', detail: 'the run failed: no such file' },
      })
    })

    it('answers failed without a reason when the end gives none or a later run ended otherwise', async () => {
      const bare = await fateOf(failed, [page([failedFor(), entry('run.started', {})])])
      const later = await fateOf(failed, [page([ended('run_2'), said('x')])])
      for (const { answer } of [bare, later])
        expect(answer).toEqual({
          kind: 'read',
          value: { kind: 'failed', detail: 'the run failed' },
        })
    })

    it('is unavailable when the end cannot be read', async () => {
      expect((await fateOf(failed, [])).answer).toEqual({ kind: 'unavailable' })
    })
  })

  describe('given back by a run that failed before it said a word', () => {
    const returned: InputFate = { kind: 'pending', returnedFrom: RUN }
    const blocked = 'the model call was blocked and there is nobody to wait for'
    const failedFor = (diagnostic?: string) =>
      entry('run.terminal', {
        terminal: { run: RUN, outcome: 'failed' },
        ...(diagnostic === undefined ? {} : { end: { failure: { diagnostic } } }),
      })

    it('answers failed with the reason the end of that run gives', async () => {
      const { answer } = await fateOf(returned, [
        page([failedFor(blocked), entry('run.started', {})]),
      ])
      expect(answer).toEqual({
        kind: 'read',
        value: { kind: 'failed', detail: `the run failed: ${blocked}` },
      })
    })

    it('answers failed without a reason when the end gives none', async () => {
      const { answer } = await fateOf(returned, [page([failedFor(), entry('run.started', {})])])
      expect(answer).toEqual({ kind: 'read', value: { kind: 'failed', detail: 'the run failed' } })
    })

    it('is running while another run of the session goes on, and reads no history', async () => {
      const child = { run: { kind: 'active' } } as Partial<WorkSnapshot>
      const { answer, made } = await fateOf(returned, [], child)
      expect(answer).toEqual({ kind: 'read', value: { kind: 'running' } })
      expect(made('history')).toEqual([])
    })

    it('still waits when a later run ended otherwise, and is unavailable when the end cannot be read', async () => {
      const later = await fateOf(returned, [page([ended('run_2'), said('x')])])
      expect(later.answer).toEqual({ kind: 'read', value: { kind: 'waiting' } })
      expect((await fateOf(returned, [])).answer).toEqual({ kind: 'unavailable' })
    })

    it('answers that the session is not there, and is unavailable when its work cannot be read', async () => {
      const { sessions, script, port } = world()
      const dispatch = dispatchOf()
      const identities = startOf(dispatch.id)
      script.fates.set(identities.input, { ok: returned })
      const start = {
        id: dispatch.id,
        session: identities.session as unknown as SessionRef,
        mode: dispatch.mode,
      }
      script.works.set(identities.session, { kind: 'read', value: null })
      expect(await sessions.startFate(TENANT, start)).toEqual({
        kind: 'read',
        value: { kind: 'absent' },
      })
      script.works.set(identities.session, { kind: 'unavailable' })
      expect(await sessions.startFate(TENANT, start)).toEqual({ kind: 'unavailable' })
      Object.assign(port, { work: () => Promise.reject(new Error('down')) })
      expect(await sessions.startFate(TENANT, start)).toEqual({ kind: 'unavailable' })
    })
  })

  it('answers that the session is not there, and is unavailable when its work cannot be read', async () => {
    const completed: InputFate = { kind: 'answered', run: RUN, terminal: 'completed' }
    const { sessions, script } = world()
    const dispatch = dispatchOf()
    const identities = startOf(dispatch.id)
    script.fates.set(identities.input, { ok: completed })
    const session = identities.session as unknown as SessionRef
    script.works.set(identities.session, { kind: 'read', value: null })
    expect(
      await sessions.startFate(TENANT, { id: dispatch.id, session, mode: dispatch.mode }),
    ).toEqual({
      kind: 'read',
      value: { kind: 'absent' },
    })
    script.works.set(identities.session, { kind: 'unavailable' })
    expect(
      await sessions.startFate(TENANT, { id: dispatch.id, session, mode: dispatch.mode }),
    ).toEqual({
      kind: 'unavailable',
    })
  })

  it('answers a run that ended without a word with a text that says so', async () => {
    const completed: InputFate = { kind: 'answered', run: RUN, terminal: 'completed' }
    const silent = await fateOf(completed, [page([ended(RUN), entry('run.started', {})])])
    expect(silent.answer).toEqual({
      kind: 'read',
      value: { kind: 'ended', reply: 'The run ended without a final reply.' },
    })
  })

  it.each([
    ['the history cannot be read', [failure('unavailable')]],
    ['the end of the run is not in the history that can be read', [page([said('x')])]],
    ['the end of the run has an outcome not known here', [page([ended(RUN, 'other'), said('x')])]],
    [
      'the pages do not end within the bound',
      Array.from({ length: 9 }, () => page([said('x')], 'more')),
    ],
  ])('is unavailable when %s', async (_name, pages) => {
    const completed: InputFate = { kind: 'answered', run: RUN, terminal: 'completed' }
    expect((await fateOf(completed, pages)).answer).toEqual({ kind: 'unavailable' })
  })
})

describe('sending an input of a dispatch', () => {
  const report = (text = 'done') =>
    ({
      to: PARENT,
      input: reportInputOf(dispatchOf().id),
      source: 'dispatch.report',
      text,
      from: { session: PEER, agent: 'helper' },
    }) as const

  it('sends a report as a system reminder under the identity derived from the dispatch', async () => {
    const { sessions, made } = world()
    expect(await sessions.send(TENANT, report())).toEqual({ kind: 'sent' })
    const identities = sourceRequestIdentities({
      tenant: LEGAL_TENANT,
      source: DISPATCH_SOURCES.report,
      request: report().input,
      session: PARENT as never,
    })
    expect(made('accept')).toMatchObject([
      {
        tenant: LEGAL_TENANT,
        session: PARENT,
        operation: identities.accept,
        value: {
          kind: 'ordinary',
          input: identities.input,
          source: 'dispatch.report',
          message: { role: 'system_reminder' },
        },
      },
    ])
    const text = JSON.stringify(made('accept'))
    for (const part of ['done', PEER, 'helper']) expect(text).toContain(part)
  })

  it.each([
    ['by itself', '', false],
    ['with what became of its copy', 'the copy is kept', true],
  ])('sends the word that there is no report %s', async (_name, text, more) => {
    const { sessions, made } = world()
    const failure = { cause: 'run-failed', detail: 'it broke' } as const
    const word = { ...report(text), dispatch: 'dsp_1', failure } as never
    expect(await sessions.send(TENANT, word)).toEqual({ kind: 'sent' })
    const sent = JSON.stringify(made('accept'))
    for (const part of ['ended without a report', 'dsp_1', 'run-failed: it broke', PEER])
      expect(sent).toContain(part)
    expect(sent.includes('\\n\\nthe copy is kept')).toBe(more)
    expect(sent).not.toContain('\\n\\n"')
  })

  it('opens an outcome with the call it is of when the session has it in the background, and waits while that cannot be read', async () => {
    const { sessions, script, made } = world()
    const producer = { kind: 'tool', call: 'tool:call-7' }
    const label = { tool: 'Agents', command: 'dispatch', intent: 'look it up', preview: '' }
    script.thread = work(PARENT, {
      backgroundCalls: [{ producer, ordinal: 4, startedIn: 1, label }] as never,
    })
    const of = async (call: string) => {
      expect(await sessions.send(TENANT, { ...report(), call })).toEqual({ kind: 'sent' })
      return JSON.stringify(made('accept').at(-1))
    }
    const opening = 'This is background call b4 (Agents dispatch: look it up).\\n\\n'
    expect(await of('call-7')).toContain(opening)
    expect(await of('call-8')).not.toContain('This is background call')
    script.thread = 'unavailable'
    expect(await sessions.send(TENANT, { ...report(), call: 'call-7' })).toEqual({
      kind: 'unknown',
    })
    expect(made('accept')).toHaveLength(2)
  })

  it('sends a message with the session of the sender, its definition and what it is to the receiver', async () => {
    const { sessions, script, made } = world()
    script.works.set(PEER, {
      kind: 'read',
      value: work(PEER, {
        relation: { kind: 'child', parent: PARENT as never, basis: {} as never },
        tree: { root: PARENT as never, depth: 1 },
      }),
    })
    const message = { ...report('hello'), source: 'dispatch.message', input: 'message/1' } as const
    expect(await sessions.send(TENANT, message)).toEqual({ kind: 'sent' })
    const text = JSON.stringify(made('accept'))
    for (const part of ['hello', PEER, 'helper', 'child', 'dispatch.message'])
      expect(text).toContain(part)
  })

  const of = (relation: object, root: string, depth: number) =>
    ({ relation: { ...relation, basis: {} }, tree: { root, depth } }) as never
  it.each([
    ['parent', of({ kind: 'main' }, PEER, 0), of({ kind: 'child', parent: PEER }, PEER, 1)],
    [
      'sibling',
      of({ kind: 'child', parent: 'p' }, 'p', 1),
      of({ kind: 'child', parent: 'p' }, 'p', 1),
    ],
    [
      'handed-off',
      of({ kind: 'handoff', origin: PARENT }, PEER, 0),
      of({ kind: 'main' }, PARENT, 0),
    ],
    [
      'handed-from',
      of({ kind: 'main' }, PEER, 0),
      of({ kind: 'handoff', origin: PEER }, PARENT, 0),
    ],
  ] as const)(
    'says the sender is %s to the receiver, by the sessions they are',
    async (relation, sender, receiver) => {
      const { sessions, script, made } = world()
      script.works.set(PEER, { kind: 'read', value: work(PEER, sender) })
      script.works.set(PARENT, { kind: 'read', value: work(PARENT, receiver) })
      await sessions.send(TENANT, { ...report('hello'), source: 'dispatch.message', input: 'm/1' })
      expect(made('accept')).toMatchObject([{ value: { said: { relation } } }])
    },
  )

  it('carries what it said as data beside the words for people: who sent it, what it is to the receiver, the text', async () => {
    const { sessions, script, made } = world()
    script.works.set(PEER, {
      kind: 'read',
      value: work(PEER, {
        relation: { kind: 'child', parent: PARENT as never, basis: {} as never },
        tree: { root: PARENT as never, depth: 1 },
      }),
    })
    const message = { ...report('hello'), source: 'dispatch.message', input: 'message/1' } as const
    await sessions.send(TENANT, message)
    const dispatch = dispatchOf().id
    await sessions.send(TENANT, { ...report('done'), dispatch })
    const said = (made('accept') as { value: { said?: unknown } }[]).map(call => call.value.said)
    expect(said).toEqual([
      { from: PEER, agent: 'helper', relation: 'child', text: 'hello' },
      { from: PEER, agent: 'helper', relation: 'child', text: 'done', dispatch },
    ])
  })

  it.each([
    ['an archived session', failure('archived'), { kind: 'refused', reason: 'archived' }],
    ['a frozen session', failure('frozen'), { kind: 'refused', reason: 'archived' }],
    [
      'a session the tenant does not have',
      failure('denied'),
      { kind: 'refused', reason: 'no-such-session' },
    ],
    [
      'a session that is not found',
      failure('not-found'),
      { kind: 'refused', reason: 'no-such-session' },
    ],
    ['a commit of unknown result', failure('commit-unknown'), { kind: 'unknown' }],
    ['a full queue', failure('limited'), { kind: 'unknown' }],
    ['a call of unknown result', 'unknown', { kind: 'unknown' }],
    ['a thrown call', new Error('down'), { kind: 'unknown' }],
  ] as const)('answers %s as it is', async (_name, answer, expected) => {
    const { sessions, script } = world()
    script.accept = answer as never
    expect(await sessions.send(TENANT, report())).toEqual(expected)
  })
})

describe('stopping the run the starting input started', () => {
  const stop = async (
    fate: InputFate | { failure: SessionFailure },
    cancel?: unknown,
    workflow?: Readonly<{ pages: unknown[]; child?: Partial<WorkSnapshot> }>,
  ) => {
    const { sessions, script, made } = world()
    const dispatch = {
      ...dispatchOf(),
      ...(workflow === undefined ? {} : { mode: 'workflow' as const }),
    }
    script.pages.push(...((workflow?.pages ?? []) as never[]))
    const identities = startOf(dispatch.id)
    if (workflow?.child !== undefined)
      script.works.set(identities.session, {
        kind: 'read',
        value: work(identities.session, workflow.child),
      })
    script.fates.set(identities.input, 'failure' in fate ? fate : { ok: fate })
    if (cancel !== undefined) script.cancel = cancel as never
    const session = identities.session as unknown as SessionRef
    const answer = await sessions.cancelStart(TENANT, {
      id: dispatch.id,
      session,
      mode: dispatch.mode,
    })
    return { answer, made, identities }
  }

  it('asks Session to cancel the run that took the input, under one operation identity', async () => {
    const first = await stop({ kind: 'taken', run: RUN })
    expect(first.answer).toEqual({ kind: 'requested' })
    const [call] = first.made('cancelRun') as [{ operation: string; run: string; session: string }]
    expect(call).toMatchObject({
      tenant: LEGAL_TENANT,
      session: first.identities.session,
      run: RUN,
    })
    const again = await stop({ kind: 'answered', run: RUN, terminal: 'active' })
    expect((again.made('cancelRun') as [{ operation: string }])[0].operation).toBe(call.operation)
    expect(call.operation).toMatch(/^sop_[0-9a-f]{64}$/u)
  })

  it('asks for the run that goes on now when the first one is over', async () => {
    const over: InputFate = { kind: 'answered', run: RUN, terminal: 'completed' }
    const { sessions, script, made } = world()
    const dispatch = dispatchOf()
    const { input, session } = startOf(dispatch.id)
    script.fates.set(input, { ok: over })
    const goes = (run: object) =>
      void script.works.set(session, { kind: 'read', value: work(session, { run } as never) })
    const asked = {
      id: dispatch.id,
      session: session as unknown as SessionRef,
      mode: dispatch.mode,
    }
    goes({ kind: 'active', run: 'run_2' })
    expect(await sessions.cancelStart(TENANT, asked)).toEqual({ kind: 'requested' })
    goes({ kind: 'active', run: 'run_3' })
    await sessions.cancelStart(TENANT, asked)
    const calls = made('cancelRun') as { run: string; operation: string }[]
    expect(calls.map(({ run }) => run)).toEqual(['run_2', 'run_3'])
    expect(new Set(calls.map(({ operation }) => operation)).size).toBe(2)
    goes({ kind: 'none' })
    expect((await sessions.cancelStart(TENANT, asked)).kind).toBe('stopped')
    script.works.set(session, { kind: 'unavailable' })
    expect((await sessions.cancelStart(TENANT, asked)).kind).toBe('unknown')
  })

  it.each([
    ['the run ended', { kind: 'answered', run: RUN, terminal: 'cancelled' }],
    ['the run completed', { kind: 'answered', run: RUN, terminal: 'completed' }],
    ['the input was settled', { kind: 'settled', by: 'cancelled', run: RUN }],
    ['the input was refused', { kind: 'refused', reason: 'x' }],
    ['the session has no such input', failure('denied')],
  ] as const)('answers stopped, and cancels nothing, when %s', async (_name, fate) => {
    const { answer, made } = await stop(fate as InputFate)
    expect(answer).toEqual({ kind: 'stopped', nodes: { done: [], stopped: [] } })
    expect(made('cancelRun')).toEqual([])
  })

  it('answers requested while the input waits for a run, and cancels nothing yet', async () => {
    const { answer, made } = await stop({ kind: 'pending', returnedFrom: null })
    expect(answer).toEqual({ kind: 'requested' })
    expect(made('cancelRun')).toEqual([])
  })

  it.each([
    ['the cancellation has no known result', failure('commit-unknown')],
    ['the cancellation was refused', failure('denied')],
  ])('answers unknown when %s', async (_name, cancel) => {
    expect((await stop({ kind: 'taken', run: RUN }, cancel)).answer).toEqual({ kind: 'unknown' })
  })

  it('answers unknown when the fate cannot be read', async () => {
    expect((await stop(failure('unavailable'))).answer).toEqual({ kind: 'unknown' })
  })

  describe('of a workflow, whose stop holds once its execution settled (C307)', () => {
    const CANCELLED: InputFate = { kind: 'answered', run: RUN, terminal: 'cancelled' }
    const standing = {
      exits: [
        { node: 'take', exit: 'taken', times: 1 },
        { node: 'hold', exit: 'result', times: 0 },
      ],
      shares: [],
      stopped: [{ node: 'hold', times: 1 }],
    }
    const noted = (run: string) => entry('history.annotated', { run, terminal: {}, standing })

    it('answers stopped, with the nodes it left by an exit and those it was stopped at, once Session noted the standing it ended on', async () => {
      const { answer, made } = await stop(CANCELLED, undefined, { pages: [page([noted(RUN)])] })
      expect(answer).toEqual({ kind: 'stopped', nodes: { done: ['take'], stopped: ['hold'] } })
      expect(made('cancelRun')).toEqual([])
    })

    it('answers requested while the run has ended and its execution has not settled', async () => {
      const cancelledOnly = entry('run.terminal', {
        terminal: { run: RUN, outcome: 'cancelled' },
        end: { conclusion: 'cancelled', failure: null },
      })
      const { answer } = await stop(CANCELLED, undefined, {
        pages: [page([cancelledOnly, noted('run_other')])],
      })
      expect(answer).toEqual({ kind: 'requested' })
    })

    it('reads the standing of a run that ended by itself on its terminal entry', async () => {
      const completed: InputFate = { kind: 'answered', run: RUN, terminal: 'completed' }
      const ended = entry('run.terminal', {
        terminal: { run: RUN, outcome: 'completed' },
        end: { conclusion: 'complete', failure: null, standing },
      })
      const { answer } = await stop(completed, undefined, { pages: [page([ended])] })
      expect(answer).toEqual({ kind: 'stopped', nodes: { done: ['take'], stopped: ['hold'] } })
    })

    it('reads the standing of the run when the cancel settled the input that run took, and stops at once when no run took it', async () => {
      const settledBy: InputFate = { kind: 'settled', by: 'cancelled', run: RUN }
      const before = await stop(settledBy, undefined, { pages: [page([])] })
      expect(before.answer).toEqual({ kind: 'requested' })
      const after = await stop(settledBy, undefined, { pages: [page([noted(RUN)])] })
      expect(after.answer).toEqual({
        kind: 'stopped',
        nodes: { done: ['take'], stopped: ['hold'] },
      })
      const untaken: InputFate = { kind: 'settled', by: 'cancelled', run: null }
      expect((await stop(untaken, undefined, { pages: [] })).answer).toEqual({
        kind: 'stopped',
        nodes: { done: [], stopped: [] },
      })
    })

    describe('when its run never took the starting input', () => {
      const UNTAKEN: InputFate = { kind: 'pending', returnedFrom: null }

      it('reads the standing of that run once it ended, and cancels nothing', async () => {
        const child = { run: { kind: 'terminal', terminal: { run: RUN, outcome: 'failed' } } }
        const { answer, made } = await stop(UNTAKEN, undefined, {
          pages: [page([noted(RUN)])],
          child: child as never,
        })
        expect(answer).toEqual({ kind: 'stopped', nodes: { done: ['take'], stopped: ['hold'] } })
        expect(made('cancelRun')).toEqual([])
      })

      it.each([
        ['it goes on', { kind: 'active', run: RUN }],
        [
          'its work goes on in the next session',
          { kind: 'terminal', terminal: { run: RUN, outcome: 'handed-off' } },
        ],
      ])('asks Session to cancel that run while %s', async (_name, run) => {
        const child = { run }
        const { answer, made } = await stop(UNTAKEN, undefined, {
          pages: [],
          child: child as never,
        })
        expect(answer).toEqual({ kind: 'requested' })
        expect(made('cancelRun')).toMatchObject([{ run: RUN }])
      })

      it('cancels nothing yet while no run has started', async () => {
        const { answer, made } = await stop(UNTAKEN, undefined, {
          pages: [],
          child: { run: { kind: 'none' } },
        })
        expect(answer).toEqual({ kind: 'requested' })
        expect(made('cancelRun')).toEqual([])
      })

      it('answers stopped with no session, and unknown while the work of its session cannot be read', async () => {
        expect((await stop(UNTAKEN, undefined, { pages: [] })).answer).toEqual({
          kind: 'stopped',
          nodes: { done: [], stopped: [] },
        })
        const { sessions, script, made } = world()
        const dispatch = dispatchOf({ mode: 'workflow' })
        const identities = startOf(dispatch.id)
        script.fates.set(identities.input, { ok: UNTAKEN })
        script.works.set(identities.session, { kind: 'unavailable' })
        const session = identities.session as unknown as SessionRef
        expect(
          await sessions.cancelStart(TENANT, { id: dispatch.id, session, mode: 'workflow' }),
        ).toEqual({ kind: 'unknown' })
        expect(made('cancelRun')).toEqual([])
      })
    })

    it('answers unknown when the history cannot be read', async () => {
      expect((await stop(CANCELLED, undefined, { pages: [] })).answer).toEqual({ kind: 'unknown' })
    })

    it('answers stopped at once, with no node, when the starting input was refused: no run took it and no history is read', async () => {
      const refused: InputFate = { kind: 'refused', reason: 'archived' }
      const { answer, made } = await stop(refused, undefined, { pages: [page([noted(RUN)])] })
      expect(answer).toEqual({ kind: 'stopped', nodes: { done: [], stopped: [] } })
      expect(made('history')).toEqual([])
    })

    it('answers unknown when the read of the history is thrown', async () => {
      const thrown = await stop(CANCELLED, undefined, { pages: [new Error('down')] })
      expect(thrown.answer).toEqual({ kind: 'unknown' })
    })

    it('asks the history of the session of the dispatch for the entries a standing is kept on, page after page until it finds that of the run', async () => {
      const cancelledOnly = entry('run.terminal', {
        terminal: { run: RUN, outcome: 'cancelled' },
        end: { conclusion: 'cancelled', failure: null },
      })
      const { answer, made, identities } = await stop(CANCELLED, undefined, {
        pages: [page([cancelledOnly], 'c1'), page([noted(RUN)])],
      })
      expect(answer).toEqual({ kind: 'stopped', nodes: { done: ['take'], stopped: ['hold'] } })
      expect(made('history')).toMatchObject([
        {
          tenant: LEGAL_TENANT,
          session: identities.session,
          kinds: ['run.terminal', 'history.annotated'],
          cursor: null,
        },
        { cursor: 'c1' },
      ])
    })

    it('reads a standing that counts no stopped call, and a count that is no number, as none', async () => {
      const bare = {
        exits: [
          { node: 'take', exit: 'taken', times: 1 },
          { node: 'odd', exit: 'result' },
        ],
        shares: [],
      }
      const { answer } = await stop(CANCELLED, undefined, {
        pages: [page([entry('history.annotated', { run: RUN, terminal: {}, standing: bare })])],
      })
      expect(answer).toEqual({ kind: 'stopped', nodes: { done: ['take'], stopped: [] } })
    })
  })
})
