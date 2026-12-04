import { describe, expect, it, vi } from 'vitest'
import type { JsonValue } from '@omne-harness/json-text'
import { readJsonText } from '@omne-harness/json-text'
import { ingressOperations } from '@omne-harness/session-contract'
import {
  DEFINITION,
  createWorld,
  fixtureLogin,
  loginIdentity,
  type FixtureLogin,
  type World,
} from './fixtures/world.ts'

const ALICE = fixtureLogin('a')
const BOB = fixtureLogin('b')
const signal = new AbortController().signal
const ops = (world: World) => world.contribution.operations
const as = (login: FixtureLogin) => ({ principal: loginIdentity(login), messageId: 'm-1', signal })

type JsonObject = Extract<JsonValue, { readonly kind: 'object' }>

function userMessage(text: string): JsonObject {
  const read = readJsonText(
    JSON.stringify({
      id: 'msg_abcdefghijklmnopqrstuv',
      role: 'user',
      blocks: [{ kind: 'text', id: 'block-1', visibility: { toHuman: true, toModel: true }, text }],
    }),
    {
      maxBytes: 65536,
      maxDepth: 16,
      maxItems: 4096,
      maxMembers: 256,
      maxStringLength: 65536,
      maxNumberLength: 32,
    },
  )
  if (read.kind !== 'ok' || read.value.kind !== 'object')
    throw new Error('fixture json did not read')
  return read.value
}

async function created(world: World): Promise<string> {
  const answer = await ops(world)['create-session'](
    { principal: world.issue(ALICE), messageId: 'm-0', signal },
    {
      createCallId: 'create-1',
      definition: DEFINITION,
      purpose: 'hello',
    },
  )
  if (answer.outcome !== 'succeeded') throw new Error(`fixture create answered ${answer.outcome}`)
  return answer.body.session
}

const send = (world: World, session: string, acceptId = 'accept-1') =>
  ops(world)['send-input'](as(ALICE), {
    tenant: ALICE.tenant,
    session,
    acceptId,
    inputId: 'input-1',
    message: userMessage('hi'),
  })

const withdraw = (world: World, session: string, who = ALICE, acceptId = 'accept-1') =>
  ops(world)['withdraw-input'](as(who), { tenant: ALICE.tenant, session, acceptId })

const accepts = (world: World) =>
  world.session.controls.calls().filter(call => call.method === 'accept')
const committedKinds = (world: World) =>
  [...world.session.controls.committed().values()].map(commit => commit.kind)

describe('withdraw-input', () => {
  it('withdraws an input still in the request queue, which then leaves it answered conflict', async () => {
    const world = createWorld()
    const session = await created(world)
    world.session.controls.throwOn('accept', new Error('Session is away'))
    const sent = send(world, session)
    await vi.waitFor(() => expect(accepts(world).length).toBeGreaterThanOrEqual(1))
    expect(await withdraw(world, session)).toEqual({
      outcome: 'succeeded',
      body: { kind: 'withdrawn', recovered: false },
    })
    world.session.controls.restore()
    expect(await sent).toEqual({ outcome: 'conflict', body: {} })
    expect(committedKinds(world)).not.toContain('accept')
    expect(world.journal.open().pending).toEqual([])
  })

  it('lets a queued input reopened after a restart leave answered conflict, and commits nothing for it', async () => {
    const world = createWorld()
    const session = await created(world)
    world.session.controls.throwOn('accept', new Error('Session is away'))
    void send(world, session)
    await vi.waitFor(() => expect(accepts(world).length).toBeGreaterThanOrEqual(1))
    expect(await withdraw(world, session)).toMatchObject({ body: { kind: 'withdrawn' } })
    world.restart()
    world.session.controls.restore()
    await vi.waitFor(() => expect(world.journal.open().pending).toEqual([]))
    expect(committedKinds(world)).not.toContain('accept')
  })

  it('recalls the same answer for the same accept id, and says it recalled it', async () => {
    const world = createWorld()
    const session = await created(world)
    await withdraw(world, session)
    expect(await withdraw(world, session)).toEqual({
      outcome: 'succeeded',
      body: { kind: 'withdrawn', recovered: true },
    })
  })

  it('answers already accepted for an input the session admitted', async () => {
    const world = createWorld()
    const session = await created(world)
    expect(await send(world, session)).toMatchObject({ outcome: 'succeeded' })
    expect(await withdraw(world, session)).toEqual({
      outcome: 'succeeded',
      body: { kind: 'already-accepted', recovered: false },
    })
  })

  it('asks Session to commit the withdrawal the contract derives from the accept id', async () => {
    const world = createWorld()
    const session = await created(world)
    await withdraw(world, session)
    const call = world.session.controls.calls().find(item => item.method === 'withdrawInput')
    expect(call?.operation).toBe(
      ingressOperations(ALICE.tenantText, session, 'accept-1').withdrawal,
    )
  })

  it('answers a login of another tenant as it answers a session that does not exist', async () => {
    const world = createWorld()
    const session = await created(world)
    const elsewhere = await withdraw(world, session, BOB)
    expect(elsewhere).toEqual(await withdraw(world, 'f'.repeat(64)))
    expect(elsewhere).toEqual({ outcome: 'denied' })
  })

  it('answers unknown when Session throws, and basis-unavailable when Session is not there', async () => {
    const world = createWorld()
    const session = await created(world)
    world.session.controls.throwOn('withdrawInput', new Error('lost'))
    expect(await withdraw(world, session)).toEqual({ outcome: 'unknown' })
    world.session.controls.restore()
    world.remove('faces')
    expect(await withdraw(world, session)).toEqual({ outcome: 'basis-unavailable' })
  })
})
