import { describe, expect, it } from 'vitest'
import type { SessionFailure, SessionId } from '@omne-harness/session-contract'
import {
  createWorld,
  DEFINITION,
  fixtureLogin,
  loginIdentity,
  type World,
} from './fixtures/world.ts'

const signal = new AbortController().signal
const ops = (world: World) => world.contribution.operations
const as = <P>(principal: P) => ({ principal, messageId: 'm-1', signal })
const ALICE = fixtureLogin('a')
const BOB = fixtureLogin('b')

async function created(world: World) {
  const answer = await ops(world)['create-session'](as(world.issue(ALICE)), {
    createCallId: 'create-1',
    definition: DEFINITION,
    purpose: 'hello',
  })
  if (answer.outcome !== 'succeeded') throw new Error(`fixture create answered ${answer.outcome}`)
  return answer.body.session as SessionId
}

const list = (world: World, session: string, who = ALICE) =>
  ops(world)['list-delivered-files'](as(loginIdentity(who)), { tenant: ALICE.tenant, session })

const ref = (key: string) => ({
  storage: 'local',
  key,
  mediaType: 'text/markdown',
  bytes: '12',
  digest: `sha256:${key}`,
})
const seen = { toHuman: true, toModel: false }
const file = (id: string, name: string, more: object = {}) => ({
  kind: 'file',
  id,
  name,
  visibility: seen,
  ref: ref(id),
  ...more,
})
const said = (id: string, blocks: readonly unknown[]) => ({ message: { id, blocks } })

describe('list-delivered-files', () => {
  it('lists every named file a person may see, oldest first, from every page of the history', async () => {
    const world = createWorld({ maxPageBytes: 64 })
    const session = await created(world)
    const add = (id: string, kind: string, payload: unknown) =>
      world.session.controls.addEntry(session, { id, kind, payload: payload as never })
    add(
      'e1',
      'message.tool',
      said('m1', [{ kind: 'text', id: 't', text: 'done' }, file('f1', 'a.md')]),
    )
    add('e2', 'message.assistant', said('m2', [file('f2', 'b.md'), file('f3', 'c.md')]))
    add('e3', 'message.tool', said('m3', [file('f4', 'a.md')]))
    const answer = await list(world, session)
    expect(answer).toMatchObject({ outcome: 'succeeded' })
    const body = (answer as unknown as { body: { files: { message: string; block: string }[] } })
      .body
    expect(body.files.map(each => [each.message, each.block])).toEqual([
      ['m1', 'f1'],
      ['m2', 'f2'],
      ['m2', 'f3'],
      ['m3', 'f4'],
    ])
    expect(JSON.stringify(body.files[0])).toContain(
      '"key":"name","value":{"kind":"string","value":"a.md"}',
    )
    const reads = world.session.controls.calls().filter(call => call.method.startsWith('history.'))
    expect(reads.length).toBeGreaterThan(1)
    expect(reads[0]?.input).toMatchObject({ kinds: ['message.assistant', 'message.tool'] })
  })

  it('leaves out what is not a delivered file: no name, not for a person, half a reference, another kind', async () => {
    const world = createWorld()
    const session = await created(world)
    world.session.controls.addEntry(session, {
      id: 'e1',
      kind: 'message.tool',
      payload: said('m1', [
        file('f1', ''),
        file('f2', 'hidden.md', { visibility: { toHuman: false, toModel: true } }),
        file('f3', 'half.md', { ref: { ...ref('f3'), key: '' } }),
        { ...file('f4', 'picture.png'), kind: 'image' },
        file('f5', 'kept.md'),
      ]) as never,
    })
    world.session.controls.addEntry(session, { id: 'e2', kind: 'message.tool', payload: 'odd' })
    expect(await list(world, session)).toMatchObject({
      outcome: 'succeeded',
      body: { files: [{ message: 'm1', block: 'f5' }] },
    })
  })

  it('stops at the next page once its caller gave the call up', async () => {
    const world = createWorld({ maxPageBytes: 64 })
    const session = await created(world)
    for (const id of ['e1', 'e2', 'e3'])
      world.session.controls.addEntry(session, {
        id,
        kind: 'message.tool',
        payload: said(id, [file(id, `${id}.md`)]) as never,
      })
    const given = new AbortController()
    given.abort()
    const answer = await ops(world)['list-delivered-files'](
      { principal: loginIdentity(ALICE), messageId: 'm-1', signal: given.signal },
      { tenant: ALICE.tenant, session },
    )
    expect(answer).toEqual({ outcome: 'basis-unavailable' })
    expect(
      world.session.controls.calls().filter(call => call.method.startsWith('history.')),
    ).toEqual([])
  })

  it('a reference whose size is not written as text is half a reference', async () => {
    const world = createWorld()
    const session = await created(world)
    world.session.controls.addEntry(session, {
      id: 'e1',
      kind: 'message.tool',
      payload: said('m1', [file('f1', 'n.md', { ref: { ...ref('f1'), bytes: 12 } })]) as never,
    })
    expect(await list(world, session)).toMatchObject({ outcome: 'succeeded', body: { files: [] } })
  })

  it('answers an empty list for a session that delivered nothing', async () => {
    const world = createWorld()
    const session = await created(world)
    expect(await list(world, session)).toMatchObject({ outcome: 'succeeded', body: { files: [] } })
  })

  it('answers denied to another account, and what Session refuses as it refuses it', async () => {
    const world = createWorld()
    const session = await created(world)
    expect(await list(world, session, BOB)).toEqual({ outcome: 'denied' })
    world.session.controls.failWith({
      kind: 'invalid',
      field: 'cursor',
      reason: 'x',
    } as SessionFailure)
    expect(await list(world, session)).toEqual({ outcome: 'invalid', body: {} })
  })

  it('answers basis-unavailable while Session is not on the tree, and when a read throws', async () => {
    const world = createWorld()
    const session = await created(world)
    world.session.controls.throwOn('history.begin', new Error('boom'))
    expect(await list(world, session)).toEqual({ outcome: 'basis-unavailable' })
    world.remove('faces')
    expect(await list(world, session)).toEqual({ outcome: 'basis-unavailable' })
  })
})
