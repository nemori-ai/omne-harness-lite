import { ingressOperations } from '@omne-harness/session-contract'
import { describe, expect, it } from 'vitest'
import type { LoginIdentity, Principal } from '@omne-harness/access-cordis-contract'
import { readJsonText, writeJsonText, type JsonValue } from '@omne-harness/json-text'
import type { SessionCreation, SessionFailure, SessionId } from '@omne-harness/session-contract'
import { sessionProtocol } from '@omne-harness/session-protocol'
import type { SessionListEntry } from '../src/ports.ts'
import {
  controlOperation,
  createOperation,
  inputIdentity,
  loginEntryOrigin,
  sessionIdentity,
} from '../src/derivation.ts'
import {
  DEFAULT_DEFINITION,
  DEFINITION,
  HANDED_DEFINITION,
  INITIAL_MODEL_SELECTION,
  LOOP_BASIS,
  TARGET_BASIS,
  createWorld,
  fixtureLogin,
  loginIdentity,
  type FixtureLogin,
  type World,
} from './fixtures/world.ts'

const LIMITS = {
  maxBytes: 65536,
  maxDepth: 16,
  maxItems: 4096,
  maxMembers: 256,
  maxStringLength: 65536,
  maxNumberLength: 32,
}

type JsonObject = Extract<JsonValue, { readonly kind: 'object' }>

function json(value: object): JsonObject {
  const read = readJsonText(JSON.stringify(value), LIMITS)
  if (read.kind !== 'ok' || read.value.kind !== 'object')
    throw new Error('fixture json did not read')
  return read.value
}

function userMessage(text: string): JsonObject {
  return json({
    id: 'msg_abcdefghijklmnopqrstuv',
    role: 'user',
    blocks: [{ kind: 'text', id: 'block-1', visibility: { toHuman: true, toModel: true }, text }],
  })
}

const signal = new AbortController().signal
const ops = (world: World) => world.contribution.operations
const as = <P>(principal: P) => ({ principal, messageId: 'm-1', signal })

const ALICE = fixtureLogin('a')
const BOB = fixtureLogin('b')

const TARGET_ROUTE = 'anthropic/claude-sonnet-5'
const LIMITED: SessionFailure = { kind: 'limited', resource: 'pending-inputs', limit: 3 }

async function created(world: World, who: FixtureLogin = ALICE, createCallId = 'create-1') {
  const answer = await ops(world)['create-session'](as(world.issue(who)), {
    createCallId,
    definition: DEFINITION,
    purpose: 'hello',
  })
  if (answer.outcome !== 'succeeded') throw new Error(`fixture create answered ${answer.outcome}`)
  return answer.body.session as SessionId
}

const login = (who: FixtureLogin = ALICE): LoginIdentity => loginIdentity(who)

describe('create-session', () => {
  it('derives the session and the operation from the acting tenant and builds the creation', async () => {
    const world = createWorld()
    const principal = world.issue(ALICE)
    const answer = await ops(world)['create-session'](as(principal), {
      createCallId: 'create-1',
      definition: DEFINITION,
      purpose: 'hello',
    })
    const session = sessionIdentity(ALICE.tenantText, 'create-1')
    expect(answer).toEqual({ outcome: 'succeeded', body: { session, recovered: false } })
    const [call] = world.session.controls.calls()
    expect(call?.method).toBe('create')
    expect(call?.principal).toBe(principal)
    expect(call?.session).toBe(session)
    expect(call?.operation).toBe(createOperation(ALICE.tenantText, 'create-1'))
    expect(call?.input).toMatchObject({
      definition: { name: DEFINITION, candidate: { name: 'assistant@1' } },
      purpose: 'hello',
      workspace: null,
      workspaceAttachment: null,
      initial: null,
      modes: { kind: 'tenant-default', source: { name: 'defaults' } },
      initialModelSelection: INITIAL_MODEL_SELECTION,
    })
  })

  it('carries the loop it is asked for, with the judgment by which it fits the definition (SE-45)', async () => {
    const world = createWorld()
    const answer = await ops(world)['create-session'](as(world.issue(ALICE)), {
      createCallId: 'create-1',
      definition: DEFINITION,
      loop: 'careful',
      purpose: 'hello',
    })
    expect(answer.outcome).toBe('succeeded')
    expect(world.loops.calls().map(({ name, definition }) => ({ name, definition }))).toEqual([
      { name: 'careful', definition: expect.objectContaining({ name: 'assistant@1' }) },
    ])
    expect(world.session.controls.calls()[0]?.input).toMatchObject({
      initialLoop: { name: 'careful', basis: LOOP_BASIS },
    })
  })

  it('starts with the model and the effort it is asked for, when the model takes that effort', async () => {
    const world = createWorld()
    world.targets.answer({
      kind: 'selectable',
      credential: 'available',
      basis: TARGET_BASIS,
      reasoningEfforts: ['low', 'high'],
    })
    const answer = await ops(world)['create-session'](as(world.issue(ALICE)), {
      createCallId: 'create-1',
      definition: DEFINITION,
      model: TARGET_ROUTE,
      reasoningEffort: 'high',
      purpose: 'hello',
    })
    expect(answer.outcome).toBe('succeeded')
    const creation = world.session.controls.calls()[0]?.input as SessionCreation | undefined
    expect(creation?.initialModelSelection).toEqual({
      name: TARGET_ROUTE,
      reasoningEffort: 'high',
      basis: TARGET_BASIS,
    })
  })

  it('an effort the model does not take fails the creation: nothing is created', async () => {
    const world = createWorld()
    world.targets.answer({
      kind: 'selectable',
      credential: 'available',
      basis: TARGET_BASIS,
      reasoningEfforts: ['low'],
    })
    const answer = await ops(world)['create-session'](as(world.issue(ALICE)), {
      createCallId: 'create-1',
      definition: DEFINITION,
      model: TARGET_ROUTE,
      reasoningEffort: 'xhigh',
      purpose: 'hello',
    })
    expect(answer).toEqual({
      outcome: 'invalid',
      body: { model: { reason: 'unsupported-effort' } },
    })
    expect(world.session.controls.calls()).toEqual([])
  })

  it('an effort without a model fails the creation: nothing is created', async () => {
    const world = createWorld()
    const answer = await ops(world)['create-session'](as(world.issue(ALICE)), {
      createCallId: 'create-1',
      definition: DEFINITION,
      reasoningEffort: 'high',
      purpose: 'hello',
    })
    expect(answer).toEqual({
      outcome: 'invalid',
      body: { model: { reason: 'effort-without-model' } },
    })
    expect(world.session.controls.calls()).toEqual([])
  })

  it('asks about no loop when the message names none, and the creation carries none', async () => {
    const world = createWorld()
    await ops(world)['create-session'](as(world.issue(ALICE)), {
      createCallId: 'create-1',
      definition: DEFINITION,
      purpose: 'hello',
    })
    expect(world.loops.calls()).toEqual([])
    expect(world.session.controls.calls()[0]?.input).not.toHaveProperty('initialLoop')
  })

  it.each(['unknown-name', 'disabled', 'not-allowed', 'unfit'] as const)(
    'a loop the session cannot start with (%s) fails the creation with the reason: no other loop is taken instead',
    async reason => {
      const world = createWorld()
      world.loops.answer({ kind: 'refused', reason, detail: 'what is missing' })
      const answer = await ops(world)['create-session'](as(world.issue(ALICE)), {
        createCallId: 'create-1',
        definition: DEFINITION,
        loop: 'careful',
        purpose: 'hello',
      })
      expect(answer).toEqual({
        outcome: 'invalid',
        body: { loop: { reason, detail: 'what is missing' } },
      })
      expect(world.session.controls.calls()).toEqual([])
    },
  )

  it('cannot judge the loop: answers the basis unavailable and creates nothing', async () => {
    for (const fault of ['unavailable', 'throw', 'removed'] as const) {
      const world = createWorld()
      if (fault === 'removed') world.remove('loopTargets')
      else world.loops.answer(fault === 'throw' ? 'throw' : { kind: 'unavailable' })
      const answer = await ops(world)['create-session'](as(world.issue(ALICE)), {
        createCallId: 'create-1',
        definition: DEFINITION,
        loop: 'careful',
        purpose: 'hello',
      })
      expect(answer).toEqual({ outcome: 'basis-unavailable' })
      expect(world.session.controls.calls()).toEqual([])
    }
  })

  it('uses the default definition when the message names none', async () => {
    const world = createWorld({ defaultDefinition: DEFAULT_DEFINITION })
    const answer = await ops(world)['create-session'](as(world.issue(ALICE)), {
      createCallId: 'create-1',
      purpose: 'hello',
    })
    expect(answer.outcome).toBe('succeeded')
    expect(world.session.controls.calls()[0]?.input).toMatchObject({
      definition: { name: DEFAULT_DEFINITION, candidate: { name: 'coding@1' } },
    })
  })

  it('uses the named definition over the default', async () => {
    const world = createWorld({ defaultDefinition: DEFAULT_DEFINITION })
    const answer = await ops(world)['create-session'](as(world.issue(ALICE)), {
      createCallId: 'create-1',
      definition: DEFINITION,
      purpose: 'hello',
    })
    expect(answer.outcome).toBe('succeeded')
    expect(world.session.controls.calls()[0]?.input).toMatchObject({
      definition: { name: DEFINITION, candidate: { name: 'assistant@1' } },
    })
  })

  it('answers invalid without a definition when the deployment marks no default', async () => {
    const world = createWorld()
    const answer = await ops(world)['create-session'](as(world.issue(ALICE)), {
      createCallId: 'create-1',
      purpose: 'hello',
    })
    expect(answer).toEqual({ outcome: 'invalid', body: {} })
    expect(world.session.controls.calls()).toEqual([])
  })

  it('answers invalid to a definition outside the mapping without calling Session', async () => {
    const world = createWorld()
    const answer = await ops(world)['create-session'](as(world.issue(ALICE)), {
      createCallId: 'create-1',
      definition: 'other',
      purpose: 'hello',
    })
    expect(answer).toEqual({ outcome: 'invalid', body: {} })
    expect(world.session.controls.calls()).toEqual([])
  })

  it('answers invalid to a definition that is no master, before a model, a loop or a resource is judged', async () => {
    const world = createWorld()
    const answer = await ops(world)['create-session'](as(world.issue(ALICE)), {
      createCallId: 'create-1',
      definition: HANDED_DEFINITION,
      loop: 'careful',
      purpose: 'hello',
    })
    expect(answer).toEqual({
      outcome: 'invalid',
      body: { definition: { reason: 'not-master' } },
    })
    expect(world.loops.calls()).toEqual([])
    expect(world.session.controls.calls()).toEqual([])
  })

  it('answers recovered to the same createCallId and conflict to another creation', async () => {
    const world = createWorld()
    await created(world)
    const principal = world.issue(ALICE)
    const again = await ops(world)['create-session'](as(principal), {
      createCallId: 'create-1',
      definition: DEFINITION,
      purpose: 'hello',
    })
    expect(again).toMatchObject({ outcome: 'succeeded', body: { recovered: true } })
    const other = await ops(world)['create-session'](as(principal), {
      createCallId: 'create-1',
      definition: DEFINITION,
      purpose: 'different',
    })
    expect(other).toEqual({ outcome: 'conflict', body: {} })
  })

  it.each([
    [LIMITED, { outcome: 'limited', body: { resource: 'pending-inputs', limit: 3 } }],
    [
      { kind: 'invalid', field: 'x', reason: 'y' },
      { outcome: 'invalid', body: { field: 'x', reason: 'y' } },
    ],
    [{ kind: 'denied', action: 'create' }, { outcome: 'denied' }],
    [{ kind: 'commit-unknown', operation: 'op' }, { outcome: 'unknown' }],
    [{ kind: 'unavailable', owner: 'x', diagnostic: 'y' }, { outcome: 'basis-unavailable' }],
    [{ kind: 'archived' }, { outcome: 'basis-unavailable' }],
  ] as const)('maps the Session failure %j', async (failure, expected) => {
    const world = createWorld()
    world.session.controls.failWith(failure as SessionFailure)
    const answer = await ops(world)['create-session'](as(world.issue(ALICE)), {
      createCallId: 'create-1',
      definition: DEFINITION,
      purpose: 'hello',
    })
    expect(answer).toEqual(expected)
  })

  it('answers unknown when Session throws after the call began', async () => {
    const world = createWorld()
    world.session.controls.throwOn('create', new Error('boom'))
    const answer = await ops(world)['create-session'](as(world.issue(ALICE)), {
      createCallId: 'create-1',
      definition: DEFINITION,
      purpose: 'hello',
    })
    expect(answer).toEqual({ outcome: 'unknown' })
  })

  it('answers basis-unavailable to a principal identity cannot describe', async () => {
    const world = createWorld()
    const answer = await ops(world)['create-session'](as({} as Principal), {
      createCallId: 'create-1',
      definition: DEFINITION,
      purpose: 'hello',
    })
    expect(answer).toEqual({ outcome: 'basis-unavailable' })
  })

  it.each(['faces', 'definitions'] as const)(
    'answers basis-unavailable while %s is not on the tree',
    async port => {
      const world = createWorld()
      world.remove(port)
      const answer = await ops(world)['create-session'](as(world.issue(ALICE)), {
        createCallId: 'create-1',
        definition: DEFINITION,
        purpose: 'hello',
      })
      expect(answer).toEqual({ outcome: 'basis-unavailable' })
      expect(world.session.controls.calls()).toEqual([])
    },
  )
})

describe('query-create-session', () => {
  const body = { tenant: ALICE.tenant, createCallId: 'create-1' }

  it('answers succeeded with the session of a committed creation', async () => {
    const world = createWorld()
    const session = await created(world)
    expect(await ops(world)['query-create-session'](as(login()), body)).toEqual({
      outcome: 'succeeded',
      body: { session },
    })
    const query = world.session.controls.calls()[1]
    expect(query?.operation).toBe(createOperation(ALICE.tenantText, 'create-1'))
  })

  it('answers denied to a creation that never committed', async () => {
    const world = createWorld()
    world.session.controls.checkExistenceOnQuery(false)
    world.issue(ALICE)
    expect(await ops(world)['query-create-session'](as(login()), body)).toEqual({
      outcome: 'denied',
    })
  })

  it('answers denied when Session denies the read', async () => {
    const world = createWorld()
    expect(await ops(world)['query-create-session'](as(login()), body)).toEqual({
      outcome: 'denied',
    })
  })

  it('answers basis-unavailable when the read throws', async () => {
    const world = createWorld()
    await created(world)
    world.session.controls.throwOn('queryOperation', new Error('boom'))
    expect(await ops(world)['query-create-session'](as(login()), body)).toEqual({
      outcome: 'basis-unavailable',
    })
  })

  it('answers denied to a target tenant of another account without calling Session', async () => {
    const world = createWorld()
    const answer = await ops(world)['query-create-session'](as(login(BOB)), body)
    expect(answer).toEqual({ outcome: 'denied' })
    expect(world.session.controls.calls()).toEqual([])
  })

  it('answers basis-unavailable while Session is not on the tree', async () => {
    const world = createWorld()
    world.remove('faces')
    expect(await ops(world)['query-create-session'](as(login()), body)).toEqual({
      outcome: 'basis-unavailable',
    })
  })
})

describe('send-input', () => {
  const bodyOf = (session: string, acceptId = 'accept-1') => ({
    tenant: ALICE.tenant,
    session,
    acceptId,
    inputId: 'input-1',
    message: userMessage('hi'),
  })

  it('accepts an ordinary input with the derived identities and the login-entry origin', async () => {
    const world = createWorld()
    const session = await created(world)
    const answer = await ops(world)['send-input'](as(login()), bodyOf(session))
    expect(answer).toEqual({ outcome: 'succeeded', body: { recovered: false } })
    const call = world.session.controls.calls()[1]
    expect(call?.method).toBe('accept')
    expect(call?.operation).toBe(ingressOperations(ALICE.tenantText, session, 'accept-1').message)
    expect(call?.input).toMatchObject({
      kind: 'ordinary',
      input: inputIdentity(ALICE.tenantText, session, 'input-1'),
      message: { role: 'user' },
      origin: loginEntryOrigin(ALICE.account.text, ALICE.loginText),
    })
  })

  it('answers protocol-rejected to a message that is not a user message, before identity', async () => {
    const world = createWorld()
    const session = await created(world)
    world.refuseTargets('throw')
    const answer = await ops(world)['send-input'](as(login()), {
      ...bodyOf(session),
      message: json({ role: 'assistant' }),
    })
    expect(answer).toEqual({ outcome: 'protocol-rejected' })
  })

  it.each([
    [LIMITED, { outcome: 'limited', body: { resource: 'pending-inputs', limit: 3 } }],
    [
      { kind: 'invalid', field: 'x', reason: 'y' },
      { outcome: 'invalid', body: { field: 'x', reason: 'y' } },
    ],
    [{ kind: 'archived' }, { outcome: 'archived', body: {} }],
    [
      { kind: 'frozen', verdict: null },
      { outcome: 'frozen', body: {} },
    ],
    [
      { kind: 'conflict', operation: 'op' },
      { outcome: 'conflict', body: {} },
    ],
    [{ kind: 'denied', action: 'accept' }, { outcome: 'denied' }],
    [{ kind: 'quarantined', diagnostic: 'x' }, { outcome: 'basis-unavailable' }],
    [{ kind: 'unsupported' }, { outcome: 'basis-unavailable' }],
  ] as const)('maps the Session failure %j', async (failure, expected) => {
    const world = createWorld()
    const session = await created(world)
    world.session.controls.failWith(failure as SessionFailure)
    expect(await ops(world)['send-input'](as(login()), bodyOf(session))).toEqual(expected)
  })

  it('answers denied to a session that does not exist', async () => {
    const world = createWorld()
    world.issue(ALICE)
    expect(await ops(world)['send-input'](as(login()), bodyOf('0'.repeat(64)))).toEqual({
      outcome: 'denied',
    })
  })

  it.each(['denied', 'basis-unavailable'] as const)(
    'answers %s when identity refuses the target tenant',
    async refusal => {
      const world = createWorld()
      const session = await created(world)
      world.refuseTargets(refusal)
      expect(await ops(world)['send-input'](as(login()), bodyOf(session))).toEqual({
        outcome: refusal,
      })
      expect(world.session.controls.calls()).toHaveLength(1)
    },
  )

  it('answers basis-unavailable when identity throws', async () => {
    const world = createWorld()
    const session = await created(world)
    world.refuseTargets('throw')
    expect(await ops(world)['send-input'](as(login()), bodyOf(session))).toEqual({
      outcome: 'basis-unavailable',
    })
  })
})

describe('query-send-input', () => {
  const bodyOf = (session: string) => ({ tenant: ALICE.tenant, session, acceptId: 'accept-1' })

  it('answers succeeded to a committed input', async () => {
    const world = createWorld()
    const session = await created(world)
    await ops(world)['send-input'](as(login()), {
      ...bodyOf(session),
      inputId: 'input-1',
      message: userMessage('hi'),
    })
    expect(await ops(world)['query-send-input'](as(login()), bodyOf(session))).toEqual({
      outcome: 'succeeded',
      body: {},
    })
    expect(world.session.controls.calls()[2]?.operation).toBe(
      ingressOperations(ALICE.tenantText, session, 'accept-1').message,
    )
  })

  it('answers not-committed to an input that never committed', async () => {
    const world = createWorld()
    const session = await created(world)
    expect(await ops(world)['query-send-input'](as(login()), bodyOf(session))).toEqual({
      outcome: 'not-committed',
      body: {},
    })
  })

  it('answers denied to a session that does not exist', async () => {
    const world = createWorld()
    world.issue(ALICE)
    expect(await ops(world)['query-send-input'](as(login()), bodyOf('0'.repeat(64)))).toEqual({
      outcome: 'denied',
    })
  })

  it('answers basis-unavailable when the read throws', async () => {
    const world = createWorld()
    const session = await created(world)
    world.session.controls.throwOn('queryOperation', new Error('boom'))
    expect(await ops(world)['query-send-input'](as(login()), bodyOf(session))).toEqual({
      outcome: 'basis-unavailable',
    })
  })

  it('answers denied to a target tenant of another account', async () => {
    const world = createWorld()
    const session = await created(world)
    expect(await ops(world)['query-send-input'](as(login(BOB)), bodyOf(session))).toEqual({
      outcome: 'denied',
    })
  })

  it('answers basis-unavailable while Session is not on the tree', async () => {
    const world = createWorld()
    const session = await created(world)
    world.remove('faces')
    expect(await ops(world)['query-send-input'](as(login()), bodyOf(session))).toEqual({
      outcome: 'basis-unavailable',
    })
  })
})

describe('read-history', () => {
  const first = (session: string, pageBytes = '1024') => ({
    tenant: ALICE.tenant,
    session,
    cursor: null,
    direction: 'forward' as const,
    pageBytes,
  })

  it('reads a first page with the deployment kinds and a next page by its cursor', async () => {
    const world = createWorld()
    const session = await created(world)
    for (const id of ['e1', 'e2'])
      world.session.controls.addEntry(session as SessionId, {
        id,
        kind: 'message.user',
        payload: id,
      })
    const page = await ops(world)['read-history'](as(login()), first(session, '64'))
    expect(page).toMatchObject({
      outcome: 'succeeded',
      body: {
        entries: [{ entryId: 'e1', kind: 'message.user' }],
        next: 'cursor:1',
        exhausted: false,
      },
    })
    expect(world.session.controls.calls()[1]?.input).toEqual({
      kinds: ['message.user', 'message.assistant'],
      pageBytes: 64,
    })
    const next = await ops(world)['read-history'](as(login()), {
      tenant: ALICE.tenant,
      session,
      cursor: 'cursor:1',
    })
    expect(next).toMatchObject({ outcome: 'succeeded', body: { exhausted: true } })
    expect(page).toMatchObject({ body: { upper: '1' } })
    expect(next).toMatchObject({ body: { upper: '1' } })
  })

  it('says which session of the thread a page begins in, and nothing for the first', async () => {
    const world = createWorld()
    const session = await created(world)
    for (const [id, kind] of [
      ['e1', 'message.user'],
      ['e2', 'session.opened'],
    ] as const)
      world.session.controls.addEntry(session as SessionId, { id, kind, payload: id })
    const page = await ops(world)['read-history'](as(login()), first(session, '64'))
    const next = await ops(world)['read-history'](as(login()), {
      tenant: ALICE.tenant,
      session,
      cursor: 'cursor:1',
    })
    expect('body' in page && 'segment' in page.body).toBe(false)
    expect(next).toMatchObject({ outcome: 'succeeded', body: { segment: 2 } })
  })

  it('asks for the prefix of a forked session when the request does, and says whose entries a page holds', async () => {
    const world = createWorld()
    const session = await created(world)
    world.session.controls.addEntry(session as SessionId, {
      id: 'e1',
      kind: 'message.user',
      payload: 'e1',
    })
    const asked = { ...first(session), inherited: true }
    const page = await ops(world)['read-history'](as(login()), asked)
    expect(page).toMatchObject({
      outcome: 'succeeded',
      body: { entries: [{ entryId: 'e1' }], from: 'source-session' },
    })
    expect(world.session.controls.calls()[1]?.input).toEqual({
      kinds: ['message.user', 'message.assistant'],
      pageBytes: 1024,
      inherited: true,
    })
    const plain = await ops(world)['read-history'](as(login()), {
      ...first(session),
      inherited: false,
    })
    expect(plain).toMatchObject({ outcome: 'succeeded' })
    expect((plain as { body: object }).body).not.toHaveProperty('from')
    expect(world.session.controls.calls()[2]?.input).not.toHaveProperty('inherited')
  })

  it('answers invalid to pageBytes over the deployment bound without calling Session', async () => {
    const world = createWorld({ maxPageBytes: 1000 })
    const session = await created(world)
    expect(await ops(world)['read-history'](as(login()), first(session, '1001'))).toEqual({
      outcome: 'invalid',
      body: {},
    })
    expect(world.session.controls.calls()).toHaveLength(1)
  })

  it('answers invalid to a foreign cursor', async () => {
    const world = createWorld()
    const session = await created(world)
    expect(
      await ops(world)['read-history'](as(login()), {
        tenant: ALICE.tenant,
        session,
        cursor: 'foreign',
      }),
    ).toEqual({ outcome: 'invalid', body: {} })
  })

  it('answers denied to a session that does not exist', async () => {
    const world = createWorld()
    world.issue(ALICE)
    expect(await ops(world)['read-history'](as(login()), first('0'.repeat(64)))).toEqual({
      outcome: 'denied',
    })
  })

  it('answers basis-unavailable when the read throws', async () => {
    const world = createWorld()
    const session = await created(world)
    world.session.controls.throwOn('history.begin', new Error('boom'))
    expect(await ops(world)['read-history'](as(login()), first(session))).toEqual({
      outcome: 'basis-unavailable',
    })
  })

  it('answers denied to a target tenant of another account', async () => {
    const world = createWorld()
    const session = await created(world)
    expect(await ops(world)['read-history'](as(login(BOB)), first(session))).toEqual({
      outcome: 'denied',
    })
  })

  it('answers basis-unavailable while Session is not on the tree', async () => {
    const world = createWorld()
    const session = await created(world)
    world.remove('faces')
    expect(await ops(world)['read-history'](as(login()), first(session))).toEqual({
      outcome: 'basis-unavailable',
    })
  })
})

describe('an entry larger than the page bound, in a page and in parts', () => {
  const BOUND = 1000
  const long = `"line"\n${'中'.repeat(400)}${'x'.repeat(900)}😀\u0001`
  const payload = { kind: 'string', value: long } as const
  const text = writeJsonText(payload)
  const first = (session: string) => ({
    tenant: ALICE.tenant,
    session,
    cursor: null,
    direction: 'forward' as const,
    pageBytes: String(BOUND),
  })
  const opened = async () => {
    const world = createWorld({ maxPageBytes: BOUND })
    const session = await created(world)
    world.session.controls.addEntry(session as SessionId, {
      id: 'e1',
      kind: 'message.user',
      payload: 'short',
    })
    world.session.controls.addEntry(session as SessionId, {
      id: 'e2',
      kind: 'message.assistant',
      payload: long,
    })
    return { world, session }
  }

  it('gives the page the entry with its size and no payload, and the small one as it is', async () => {
    const { world, session } = await opened()
    const page = await ops(world)['read-history'](as(login()), first(session))
    if (page.outcome !== 'succeeded') throw new Error(page.outcome)
    expect(page.body.entries[0]).toMatchObject({
      entryId: 'e1',
      payload: { kind: 'string', value: 'short' },
    })
    expect(page.body.entries[1]).toEqual({
      entryId: 'e2',
      revision: '1',
      kind: 'message.assistant',
      payload: { kind: 'null' },
      withheld: { bytes: Buffer.byteLength(text) },
    })
  })

  it('reads the entry back in parts that each fit the bound once written, and join to its text', async () => {
    const { world, session } = await opened()
    const parts: string[] = []
    let offset: number | null = 0
    while (offset !== null) {
      const answer = await ops(world)['read-history-entry'](as(login()), {
        tenant: ALICE.tenant,
        session,
        entryId: 'e2',
        offset,
        partBytes: String(BOUND),
      })
      if (answer.outcome !== 'succeeded') throw new Error(answer.outcome)
      expect(Buffer.byteLength(JSON.stringify(answer.body.text))).toBeLessThanOrEqual(BOUND + 2)
      parts.push(answer.body.text)
      offset = answer.body.next
    }
    expect(parts.length).toBeGreaterThan(1)
    expect(parts.join('')).toBe(text)
  })

  it('answers not-found to an entry the history does not show, and invalid to an offset past the end', async () => {
    const { world, session } = await opened()
    const read = (entryId: string, offset: number, partBytes = String(BOUND)) =>
      ops(world)['read-history-entry'](as(login()), {
        tenant: ALICE.tenant,
        session,
        entryId,
        offset,
        partBytes,
      })
    expect(await read('e9', 0)).toEqual({ outcome: 'not-found', body: {} })
    expect(await read('e2', text.length + 1)).toEqual({ outcome: 'invalid', body: {} })
  })

  it('gives no more than the page bound when a reader asks for a larger part', async () => {
    const { world, session } = await opened()
    const answer = await ops(world)['read-history-entry'](as(login()), {
      tenant: ALICE.tenant,
      session,
      entryId: 'e2',
      offset: 0,
      partBytes: String(BOUND * 8),
    })
    if (answer.outcome !== 'succeeded') throw new Error(answer.outcome)
    expect(Buffer.byteLength(JSON.stringify(answer.body.text)) - 2).toBeLessThanOrEqual(BOUND)
    expect(answer.body.next).not.toBeNull()
  })

  it('answers denied to a target tenant of another account', async () => {
    const { world, session } = await opened()
    expect(
      await ops(world)['read-history-entry'](as(login(BOB)), {
        tenant: ALICE.tenant,
        session,
        entryId: 'e2',
        offset: 0,
        partBytes: String(BOUND),
      }),
    ).toEqual({ outcome: 'denied' })
  })
})

describe('cancel-run', () => {
  const bodyOf = (session: string) => ({
    tenant: ALICE.tenant,
    session,
    controlId: 'control-1',
    run: 'run-1',
    urgency: 'graceful' as const,
  })

  it('answers requested with the control operation derived from the login', async () => {
    const world = createWorld()
    const session = await created(world)
    world.session.controls.addRun(session as SessionId, 'run-1')
    expect(await ops(world)['cancel-run'](as(login()), bodyOf(session))).toEqual({
      outcome: 'succeeded',
      body: { kind: 'requested', controlId: 'control-1', run: 'run-1' },
    })
    expect(world.session.controls.calls()[1]?.operation).toBe(
      controlOperation(ALICE.loginText, ALICE.tenantText, session, 'control-1'),
    )
  })

  it('answers not-found to a run Session does not know', async () => {
    const world = createWorld()
    const session = await created(world)
    expect(await ops(world)['cancel-run'](as(login()), bodyOf(session))).toEqual({
      outcome: 'not-found',
      body: {},
    })
  })

  it.each([
    [
      { kind: 'invalid', field: 'x', reason: 'y' },
      { outcome: 'invalid', body: {} },
    ],
    [
      { kind: 'conflict', operation: 'op' },
      { outcome: 'conflict', body: {} },
    ],
    [{ kind: 'commit-unknown', operation: 'op' }, { outcome: 'unknown' }],
    [LIMITED, { outcome: 'basis-unavailable' }],
  ] as const)('maps the Session failure %j', async (failure, expected) => {
    const world = createWorld()
    const session = await created(world)
    world.session.controls.failWith(failure as SessionFailure)
    expect(await ops(world)['cancel-run'](as(login()), bodyOf(session))).toEqual(expected)
  })

  it('answers denied to a session that does not exist', async () => {
    const world = createWorld()
    world.issue(ALICE)
    expect(await ops(world)['cancel-run'](as(login()), bodyOf('0'.repeat(64)))).toEqual({
      outcome: 'denied',
    })
  })

  it('answers unknown when Session throws after the call began', async () => {
    const world = createWorld()
    const session = await created(world)
    world.session.controls.throwOn('cancelRun', new Error('boom'))
    expect(await ops(world)['cancel-run'](as(login()), bodyOf(session))).toEqual({
      outcome: 'unknown',
    })
  })

  it('answers denied to a target tenant of another account', async () => {
    const world = createWorld()
    const session = await created(world)
    expect(await ops(world)['cancel-run'](as(login(BOB)), bodyOf(session))).toEqual({
      outcome: 'denied',
    })
  })

  it('answers basis-unavailable while Session is not on the tree', async () => {
    const world = createWorld()
    const session = await created(world)
    world.remove('faces')
    expect(await ops(world)['cancel-run'](as(login()), bodyOf(session))).toEqual({
      outcome: 'basis-unavailable',
    })
  })
})

describe('stop-call', () => {
  const bodyOf = (session: string, kind: 'model' | 'tool' = 'model') => ({
    tenant: ALICE.tenant,
    session,
    controlId: 'control-1',
    producer: { kind, call: 'call-1' },
  })

  it('answers with the control operation derived from the login', async () => {
    const world = createWorld()
    const session = await created(world)
    expect(await ops(world)['stop-call'](as(login()), bodyOf(session))).toEqual({
      outcome: 'not-found',
      body: {},
    })
    expect(world.session.controls.calls()[1]?.operation).toBe(
      controlOperation(ALICE.loginText, ALICE.tenantText, session, 'control-1'),
    )
  })

  it('answers not-found to an unbound Tool target, the same as a Model target', async () => {
    const world = createWorld()
    const session = await created(world)
    expect(await ops(world)['stop-call'](as(login()), bodyOf(session, 'tool'))).toEqual({
      outcome: 'not-found',
      body: {},
    })
  })

  it.each([
    [
      { kind: 'invalid', field: 'x', reason: 'y' },
      { outcome: 'invalid', body: {} },
    ],
    [
      { kind: 'conflict', operation: 'op' },
      { outcome: 'conflict', body: {} },
    ],
    [{ kind: 'commit-unknown', operation: 'op' }, { outcome: 'unknown' }],
    [{ kind: 'unsupported' }, { outcome: 'unsupported', body: {} }],
  ] as const)('maps the Session failure %j', async (failure, expected) => {
    const world = createWorld()
    const session = await created(world)
    world.session.controls.failWith(failure as SessionFailure)
    expect(await ops(world)['stop-call'](as(login()), bodyOf(session))).toEqual(expected)
  })

  it('answers denied to a session that does not exist', async () => {
    const world = createWorld()
    world.issue(ALICE)
    expect(await ops(world)['stop-call'](as(login()), bodyOf('0'.repeat(64)))).toEqual({
      outcome: 'denied',
    })
  })

  it('answers unknown when Session throws after the call began', async () => {
    const world = createWorld()
    const session = await created(world)
    world.session.controls.throwOn('stopCall', new Error('boom'))
    expect(await ops(world)['stop-call'](as(login()), bodyOf(session))).toEqual({
      outcome: 'unknown',
    })
  })

  it('answers denied to a target tenant of another account', async () => {
    const world = createWorld()
    const session = await created(world)
    expect(await ops(world)['stop-call'](as(login(BOB)), bodyOf(session))).toEqual({
      outcome: 'denied',
    })
  })

  it('answers basis-unavailable while Session is not on the tree', async () => {
    const world = createWorld()
    const session = await created(world)
    world.remove('faces')
    expect(await ops(world)['stop-call'](as(login()), bodyOf(session))).toEqual({
      outcome: 'basis-unavailable',
    })
  })
})

describe('list-sessions', () => {
  const body = { tenant: ALICE.tenant, cursor: null }
  const entry = (session: string, over: Partial<SessionListEntry> = {}): SessionListEntry => ({
    session,
    createdAt: '2026-11-13T01:00:00Z' as unknown as SessionListEntry['createdAt'],
    lastActivityAt: '2026-11-13T02:00:00Z' as unknown as SessionListEntry['lastActivityAt'],
    lifecycle: 'dormant',
    title: 'hello',
    relation: 'main',
    parent: null,
    origin: null,
    root: session,
    depth: 0,
    attendance: 'attended',
    definition: 'coding',
    archivedAt: null,
    archivedBy: null,
    ...over,
  })

  it('needs a login: the contract asks for one and reads without committing', () => {
    const contract = sessionProtocol.operations['list-sessions']
    expect([contract.identity, contract.effect, contract.limit]).toEqual(['login', 'read', 'small'])
  })

  it('lists the sessions of the target tenant for the principal issued for it, row by row', async () => {
    const world = createWorld()
    const rows = [
      entry('a'.repeat(64)),
      entry('b'.repeat(64), {
        createdAt: null,
        lastActivityAt: null,
        lifecycle: 'archived',
        title: null,
      }),
    ]
    world.listing.answer({ ok: { items: rows, next: 'page-2', completeness: 'partial' } })
    const answer = await ops(world)['list-sessions'](as(login()), {
      ...body,
      cursor: 'page-1',
      limit: 2,
    })
    const plain = rows.map(({ archivedAt: _at, archivedBy: _by, ...row }) => row)
    expect(answer).toEqual({
      outcome: 'succeeded',
      body: { sessions: plain, next: 'page-2', completeness: 'partial' },
    })
    const [call, ...others] = world.listing.calls()
    expect(others).toEqual([])
    expect(call).toMatchObject({
      tenant: ALICE.tenant,
      after: 'page-1',
      limit: 2,
    })
    expect(call?.principal).toMatchObject({ kind: 'acting-for-tenant', tenant: ALICE.tenant })
  })

  it('leaves the list through with an empty page', async () => {
    const world = createWorld()
    expect(await ops(world)['list-sessions'](as(login()), body)).toEqual({
      outcome: 'succeeded',
      body: { sessions: [], next: null, completeness: 'complete' },
    })
  })

  it('uses the deployment default limit when the message says nothing', async () => {
    const world = createWorld({ defaultListLimit: 20, maxListLimit: 30 })
    await ops(world)['list-sessions'](as(login()), body)
    expect(world.listing.calls()[0]).toEqual({
      principal: expect.anything(),
      tenant: ALICE.tenant,
      after: null,
      limit: 20,
      filter: {
        relation: null,
        parent: null,
        attendance: null,
        definition: null,
        conversations: false,
        workspace: null,
      },
      withWorkspaces: false,
    })
  })

  it('accepts a limit at the bound and answers invalid above it without asking the list', async () => {
    const world = createWorld({ defaultListLimit: 10, maxListLimit: 30 })
    expect((await ops(world)['list-sessions'](as(login()), { ...body, limit: 30 })).outcome).toBe(
      'succeeded',
    )
    expect(await ops(world)['list-sessions'](as(login()), { ...body, limit: 31 })).toEqual({
      outcome: 'invalid',
      body: {},
    })
    expect(world.listing.calls()).toHaveLength(1)
  })

  it('answers invalid to a cursor the list does not recognise', async () => {
    const world = createWorld()
    world.listing.answer({ refused: 'invalid' })
    expect(await ops(world)['list-sessions'](as(login()), { ...body, cursor: 'foreign' })).toEqual({
      outcome: 'invalid',
      body: {},
    })
  })

  it.each(['denied', 'basis-unavailable'] as const)(
    'answers %s when the list refuses with it',
    async refused => {
      const world = createWorld()
      world.listing.answer({ refused })
      expect(await ops(world)['list-sessions'](as(login()), body)).toEqual({ outcome: refused })
    },
  )

  it('answers basis-unavailable when the list throws', async () => {
    const world = createWorld()
    world.listing.answer('throw')
    expect(await ops(world)['list-sessions'](as(login()), body)).toEqual({
      outcome: 'basis-unavailable',
    })
  })

  it('answers denied to a target tenant of another account without asking the list', async () => {
    const world = createWorld()
    expect(await ops(world)['list-sessions'](as(login(BOB)), body)).toEqual({ outcome: 'denied' })
    expect(world.listing.calls()).toEqual([])
  })

  it.each(['denied', 'basis-unavailable'] as const)(
    'answers %s when identity refuses the target tenant',
    async refusal => {
      const world = createWorld()
      world.refuseTargets(refusal)
      expect(await ops(world)['list-sessions'](as(login()), body)).toEqual({ outcome: refusal })
      expect(world.listing.calls()).toEqual([])
    },
  )

  it('answers basis-unavailable when identity throws', async () => {
    const world = createWorld()
    world.refuseTargets('throw')
    expect(await ops(world)['list-sessions'](as(login()), body)).toEqual({
      outcome: 'basis-unavailable',
    })
  })

  it('answers basis-unavailable while the session list is not on the tree', async () => {
    const world = createWorld()
    world.remove('listing')
    expect(await ops(world)['list-sessions'](as(login()), body)).toEqual({
      outcome: 'basis-unavailable',
    })
  })
})

describe('interrupt-input (C27)', () => {
  const bodyOf = (session: string, acceptId = 'urgent-1') => ({
    tenant: ALICE.tenant,
    session,
    acceptId,
    inputId: 'input-urgent',
    message: userMessage('stop waiting, read this'),
  })

  it('interrupts the Run there with the urgent input, under the same identities as send-input', async () => {
    const world = createWorld()
    const session = await created(world)
    world.session.controls.addRun(session as SessionId, 'run-1')
    const answer = await ops(world)['interrupt-input'](as(login()), bodyOf(session))
    expect(answer).toEqual({ outcome: 'succeeded', body: { recovered: false, as: 'interrupt' } })
    const call = world.session.controls.calls()[1]
    expect(call?.method).toBe('interrupt')
    expect(call?.operation).toBe(ingressOperations(ALICE.tenantText, session, 'urgent-1').message)
    expect(call?.input).toMatchObject({
      kind: 'ordinary',
      input: inputIdentity(ALICE.tenantText, session, 'input-urgent'),
      origin: loginEntryOrigin(ALICE.account.text, ALICE.loginText),
    })
  })

  it('with no Run there, Session takes it as an ordinary input and the answer says so', async () => {
    const world = createWorld()
    const session = await created(world)
    expect(await ops(world)['interrupt-input'](as(login()), bodyOf(session))).toEqual({
      outcome: 'succeeded',
      body: { recovered: false, as: 'ordinary' },
    })
  })

  it('shares the query of send-input: the same accept id reads committed', async () => {
    const world = createWorld()
    const session = await created(world)
    await ops(world)['interrupt-input'](as(login()), bodyOf(session))
    expect(
      await ops(world)['query-send-input'](as(login()), {
        tenant: ALICE.tenant,
        session,
        acceptId: 'urgent-1',
      }),
    ).toEqual({ outcome: 'succeeded', body: {} })
  })
})
