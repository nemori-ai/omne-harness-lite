import { afterEach, expect, it } from 'vitest'
import {
  GetRequestSchema,
  GetWaitSchema,
  InvalidateWaitSchema,
  RegisterRequestSchema,
  SubmitReplySchema,
  type RegisterRequest,
} from '@omne-harness/human-intervention'
import {
  IndependentCommandSchema,
  independentControlCommands,
  type HitlGuards,
} from '@omne-harness/human-intervention-local'
import { operationKey } from '../src/encoding.ts'
import { inspectRelations } from '../verification/relations.ts'
import {
  closeOriginWorlds,
  openOriginWorld,
  pool,
  switchableGuards,
  switchableStanding,
} from './origin-world.ts'
import { database } from './world.ts'

const SESSION = 'session-1'
afterEach(closeOriginWorlds)

function toolRegistration(request: RegisterRequest): RegisterRequest {
  return RegisterRequestSchema.parse({
    ...request,
    origin: {
      kind: 'tool',
      originRef: 'tool-call/1',
      wait: { ...request.origin.wait, owner: 'tool', waitId: 'call-1/wait-1' },
      positionRef: 'call-1',
      adoptionRef: 'v1',
      toolCallRef: 'call-1',
      sessionRef: SESSION,
      runRef: 'run-1',
    },
    questions: [
      ...request.questions,
      {
        kind: 'question',
        cardId: 'approve',
        title: 'Delete the file?',
        description: 'The agent wants to delete notes.txt',
        declineConsequence: 'No verdict; the action does not run',
        options: [
          { id: 'allow', label: 'Allow', description: 'Run it' },
          { id: 'deny', label: 'Deny', description: 'Do not run it' },
        ],
      },
    ],
  })
}
const open = (guards: HitlGuards, tool = true) =>
  openOriginWorld(guards, tool ? toolRegistration : undefined)
type World = Awaited<ReturnType<typeof open>>
async function registerIndependent(w: World) {
  const request = RegisterRequestSchema.parse({
    ...w.request,
    operation: w.operation('register-independent'),
    preparationRef: 'prepared-independent',
    origin: {
      kind: 'agent-extension',
      originRef: 'form',
      wait: { ...w.request.origin.wait, owner: 'independent', waitId: 'independent-1' },
      positionRef: 'step-a',
      adoptionRef: 'v1',
    },
    questions: w.request.questions.slice(0, 1),
  })
  const prepare = IndependentCommandSchema.parse({
    kind: 'prepare',
    operation: w.operation('prepare-independent'),
    preparation: {
      registration: request,
      readers: [w.request.operation.actorRef],
      responders: [w.request.operation.actorRef],
      compatibleImplementations: ['v1'],
    },
  })
  const prepared = await w.world.storage.commit({
    identity: {
      ...w.world.combination,
      operation: 'hitl.command',
      protocolVersion: '2',
      operationKey: operationKey(w.operation('prepare-independent')),
    },
    combinationVersion: w.world.combination.combinationVersion,
    manifestDigest: w.world.combination.manifestDigest,
    commands: independentControlCommands(prepare),
  })
  if (prepared.kind !== 'committed') throw new Error(JSON.stringify(prepared))
  const registered = await w.app.registerRequest(w.principal, request)
  if (registered.kind !== 'registered') throw new Error(JSON.stringify(registered))
  return request
}
function waitQuery(w: World) {
  return GetWaitSchema.parse({ protocol: 'hitl/1', waitRef: w.request.origin.wait })
}

it('registers a tool card batch and lists it in the pool and in its session, each card with its decline consequence', async () => {
  const { state, guards } = switchableGuards()
  const w = await open(guards)
  const registered = await w.app.registerRequest(w.principal, w.request)
  if (registered.kind !== 'registered') throw new Error(JSON.stringify(registered))
  expect(state.calls).toEqual([w.request.origin])
  const independent = await registerIndependent(w)

  const expected = w.request.questions.map(question => ({
    origin: w.request.origin,
    card: { kind: 'pending', question },
  }))
  const inSession = await pool(w, { sessionRef: SESSION })
  expect(inSession).toMatchObject(expected)
  expect(inSession.map(item => item.card.question.declineConsequence)).toEqual([
    'Skip this question',
    'No verdict; the action does not run',
  ])
  expect(await pool(w, { sessionRef: SESSION, originKind: 'tool' })).toEqual(inSession)
  expect(await pool(w, { originKind: 'tool' })).toEqual(inSession)
  expect(await pool(w, { sessionRef: 'session-2' })).toEqual([])
  expect(await pool(w, { sessionRef: SESSION, originKind: 'agent-extension' })).toEqual([])
  expect((await pool(w, { originKind: 'agent-extension' })).map(item => item.origin)).toEqual([
    independent.origin,
  ])
  const all = await pool(w)
  expect(all.slice(0, 2)).toEqual(inSession)
  expect(all.map(item => item.origin.kind)).toEqual(['tool', 'tool', 'agent-extension'])

  expect(
    await w.app.getRequest(
      w.principal,
      GetRequestSchema.parse({ protocol: 'hitl/1', requestRef: registered.requestRef }),
    ),
  ).toMatchObject({ kind: 'found', request: { origin: w.request.origin } })
  expect(await w.app.getWait(w.principal, waitQuery(w))).toMatchObject({
    kind: 'found',
    wait: { state: 'waiting' },
  })

  const reply = await w.app.submitReply(
    w.principal,
    SubmitReplySchema.parse({
      protocol: 'hitl/1',
      operation: w.operation('reply'),
      cardRef: registered.cards[1],
      expectedRevision: registered.revision,
      reply: { kind: 'decline' },
    }),
  )
  expect(reply).toMatchObject({ kind: 'decided' })
  expect(state.calls).toEqual([w.request.origin, independent.origin, w.request.origin])
  expect(
    (await pool(w, { sessionRef: SESSION, states: ['decided'] })).map(item => item.card.ref),
  ).toEqual([registered.cards[1]])
  expect(
    (await pool(w, { sessionRef: SESSION, states: ['pending'] })).map(i => i.card.ref),
  ).toEqual([registered.cards[0]])
  const db = database(w.world.root)
  try {
    expect(inspectRelations(db)).toEqual([])
  } finally {
    db.close()
  }
}, 30000)

it('returns unavailable when a session-bound origin gets no guard, for both registration and reply', async () => {
  const { state, guards } = switchableGuards()
  const w = await open(guards)
  state.verdict = 'none'
  expect(await w.app.registerRequest(w.principal, w.request)).toEqual({
    kind: 'unavailable',
    reason: 'session-guard-missing',
    operationRef: w.request.operation,
  })
  expect(await pool(w)).toEqual([])
  expect(await w.app.getWait(w.principal, waitQuery(w))).toMatchObject({ kind: 'not-found' })

  state.verdict = 'live'
  const registered = await w.app.registerRequest(w.principal, w.request)
  if (registered.kind !== 'registered') throw new Error(JSON.stringify(registered))
  state.verdict = 'none'
  const reply = SubmitReplySchema.parse({
    protocol: 'hitl/1',
    operation: w.operation('reply'),
    cardRef: registered.cards[0],
    expectedRevision: registered.revision,
    reply: { kind: 'selection', optionId: 'yes' },
  })
  expect(await w.app.submitReply(w.principal, reply)).toEqual({
    kind: 'unavailable',
    reason: 'session-guard-missing',
    operationRef: reply.operation,
  })
  expect((await pool(w, { states: ['pending'] })).map(item => item.card.ref)).toEqual(
    registered.cards,
  )
}, 30000)

it('rolls back the whole registration when the original work guard rejects', async () => {
  const { state, guards } = switchableGuards()
  const w = await open(guards)
  state.verdict = 'ended'
  const rejected = {
    kind: 'conflict',
    reason: 'guard-rejected',
    operationRef: w.request.operation,
  }
  expect(await w.app.registerRequest(w.principal, w.request)).toEqual(rejected)
  expect(await w.app.registerRequest(w.principal, w.request)).toEqual({
    ...rejected,
    reason: 'operation-sealed',
  })
  expect(await pool(w)).toEqual([])
  expect(await w.app.getWait(w.principal, waitQuery(w))).toMatchObject({ kind: 'not-found' })
}, 30000)

it('rolls back the whole reply when the original work guard rejects, but never guards invalidation', async () => {
  const { state, guards } = switchableGuards()
  const w = await open(guards)
  const registered = await w.app.registerRequest(w.principal, w.request)
  if (registered.kind !== 'registered') throw new Error(JSON.stringify(registered))
  state.verdict = 'ended'
  const reply = SubmitReplySchema.parse({
    protocol: 'hitl/1',
    operation: w.operation('reply'),
    cardRef: registered.cards[0],
    expectedRevision: registered.revision,
    reply: { kind: 'text', text: 'go ahead' },
  })
  expect(await w.app.submitReply(w.principal, reply)).toEqual({
    kind: 'conflict',
    reason: 'guard-rejected',
    operationRef: reply.operation,
  })
  expect(await pool(w, { states: ['decided'] })).toEqual([])
  expect(await w.app.getWait(w.principal, waitQuery(w))).toMatchObject({
    kind: 'found',
    wait: { state: 'waiting' },
  })

  const calls = state.calls.length
  const invalidated = await w.app.invalidateWait(
    w.principal,
    InvalidateWaitSchema.parse({
      protocol: 'hitl/1',
      operation: w.operation('invalidate'),
      waitRef: w.request.origin.wait,
      terminalEvidenceRef: 'session-archived',
      reason: 'archived',
    }),
  )
  expect(invalidated).toMatchObject({ kind: 'invalidated', affected: 2 })
  expect(state.calls).toHaveLength(calls)
  expect((await pool(w, { states: ['invalidated'] })).map(item => item.card.ref)).toEqual(
    registered.cards,
  )

  const late = SubmitReplySchema.parse({ ...reply, operation: w.operation('late-reply') })
  expect(await w.app.submitReply(w.principal, late)).toEqual({
    kind: 'invalidated',
    reason: 'archived',
    operationRef: late.operation,
  })
}, 30000)

it('tells a late reply the decision of a card that was answered before the original work ended', async () => {
  const { state, guards } = switchableGuards()
  const w = await open(guards)
  const registered = await w.app.registerRequest(w.principal, w.request)
  if (registered.kind !== 'registered') throw new Error(JSON.stringify(registered))
  const reply = SubmitReplySchema.parse({
    protocol: 'hitl/1',
    operation: w.operation('reply'),
    cardRef: registered.cards[0],
    expectedRevision: registered.revision,
    reply: { kind: 'text', text: 'go ahead' },
  })
  const decided = await w.app.submitReply(w.principal, reply)
  if (decided.kind !== 'decided') throw new Error(JSON.stringify(decided))
  state.verdict = 'ended'
  const late = SubmitReplySchema.parse({
    ...reply,
    operation: w.operation('late-reply'),
    reply: { kind: 'text', text: 'something else' },
  })
  expect(await w.app.submitReply(w.principal, late)).toMatchObject({
    kind: 'already-decided',
    decision: { reply: { kind: 'text', text: 'go ahead' } },
    operationRef: late.operation,
  })
}, 30000)

it('passes an origin without a session to the assembly and registers it without a guard', async () => {
  const { state, guards } = switchableGuards()
  const w = await open(guards, false)
  const registered = await w.app.registerRequest(w.principal, w.request)
  expect(registered).toMatchObject({ kind: 'registered' })
  expect(state.calls).toEqual([w.request.origin])
  expect((await pool(w, { originKind: 'agent-extension' })).map(item => item.origin)).toEqual([
    w.request.origin,
  ])
}, 30000)

it('asks the owner of a session origin before a registration and a reply, and commits with no guard of it', async () => {
  const { state: guarded, guards } = switchableGuards()
  const { state, standing } = switchableStanding()
  const w = await openOriginWorld(guards, toolRegistration, standing)
  const registered = await w.app.registerRequest(w.principal, w.request)
  if (registered.kind !== 'registered') throw new Error(JSON.stringify(registered))
  expect(state.asked).toEqual([w.request.origin])
  expect(guarded.calls).toEqual([])
  const reply = SubmitReplySchema.parse({
    protocol: 'hitl/1',
    operation: w.operation('reply'),
    cardRef: registered.cards[0],
    expectedRevision: registered.revision,
    reply: { kind: 'selection', optionId: 'yes' },
  })
  expect(await w.app.submitReply(w.principal, reply)).toMatchObject({ kind: 'decided' })
  expect(state.asked).toEqual([w.request.origin, w.request.origin])
  expect(guarded.calls).toEqual([])
}, 30000)

it('registers nothing and takes no reply once the owner says the work ended, and leaves the card to its invalidation', async () => {
  const { guards } = switchableGuards()
  const { state, standing } = switchableStanding()
  const w = await openOriginWorld(guards, toolRegistration, standing)
  state.answer = 'ended'
  const rejected = { kind: 'conflict', reason: 'guard-rejected', operationRef: w.request.operation }
  expect(await w.app.registerRequest(w.principal, w.request)).toEqual(rejected)
  expect(await pool(w)).toEqual([])
  state.answer = 'in-progress'
  const registered = await w.app.registerRequest(w.principal, w.request)
  if (registered.kind !== 'registered') throw new Error(JSON.stringify(registered))
  state.answer = 'ended'
  const reply = SubmitReplySchema.parse({
    protocol: 'hitl/1',
    operation: w.operation('reply'),
    cardRef: registered.cards[0],
    expectedRevision: registered.revision,
    reply: { kind: 'selection', optionId: 'yes' },
  })
  expect(await w.app.submitReply(w.principal, reply)).toEqual({
    kind: 'conflict',
    reason: 'guard-rejected',
    operationRef: reply.operation,
  })
  expect((await pool(w, { states: ['pending'] })).map(item => item.card.ref)).toEqual(
    registered.cards,
  )
  const invalidated = await w.app.invalidateWait(
    w.principal,
    InvalidateWaitSchema.parse({
      protocol: 'hitl/1',
      operation: w.operation('invalidate'),
      waitRef: w.request.origin.wait,
      terminalEvidenceRef: 'run-ended',
      reason: 'archived',
    }),
  )
  expect(invalidated.kind).toBe('invalidated')
  expect(state.asked).toHaveLength(3)
}, 30000)

it.each(['unknown', 'throws'] as const)(
  'answers unavailable while the owner of the origin cannot say: %s',
  async answer => {
    const { guards } = switchableGuards()
    const { state, standing } = switchableStanding()
    const w = await openOriginWorld(guards, toolRegistration, standing)
    state.answer = answer
    expect(await w.app.registerRequest(w.principal, w.request)).toEqual({
      kind: 'unavailable',
      reason: 'origin-standing-unknown',
      operationRef: w.request.operation,
    })
    expect(await pool(w)).toEqual([])
  },
  30000,
)

it('does not ask about an origin without a session', async () => {
  const { guards } = switchableGuards()
  const { state, standing } = switchableStanding()
  const w = await openOriginWorld(guards, undefined, standing)
  const registered = await w.app.registerRequest(w.principal, w.request)
  expect(registered.kind).toBe('registered')
  expect(state.asked).toEqual([])
}, 30000)
