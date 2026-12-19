import { describe, expect, it } from 'vitest'
import { createAgentContribution } from '@omne-harness/agent-access'
import { agentProtocol } from '@omne-harness/agent-protocol'
import {
  DEFINITION,
  DEFINITION_WIRE,
  LISTED,
  TENANT,
  bodyOf,
  wire,
  world,
} from './fixtures/world.ts'

const call = { principal: {}, messageId: 'm-1', signal: new AbortController().signal } as never

async function ask(w: ReturnType<typeof world>, name = 'coding') {
  const contribution = createAgentContribution({
    principals: w.principals,
    definitions: w.definitions,
    loops: () => undefined,
  })
  return contribution.operations['read-agent-definition'](call, bodyOf({ tenant: TENANT, name }))
}

describe('read-agent-definition, in the fixed order of an access handler (AG-63)', () => {
  it('asks the definitions for the tenant the login was let act for, by the name, and gives what they found', async () => {
    const w = world()
    const answer = await ask(w)
    expect(answer).toEqual({ outcome: 'succeeded', body: DEFINITION })
    expect(wire(answer)).toEqual({ outcome: 'succeeded', body: DEFINITION_WIRE })
    expect(w.actedFor).toEqual([TENANT])
    expect(w.named).toEqual([
      { tenant: bodyOf({ tenant: TENANT, name: 'coding' }).tenant, name: 'coding' },
    ])
  })

  it.each([
    ['denied', { outcome: 'denied' }],
    ['basis-unavailable', { outcome: 'basis-unavailable' }],
    ['throws', { outcome: 'basis-unavailable' }],
  ] as const)(
    'a login that %s is answered so, and the definitions are not asked',
    async (login, answer) => {
      const w = world()
      w.state.login = login
      expect(await ask(w)).toEqual(answer)
      expect(w.named).toEqual([])
    },
  )

  it('without the definitions the answer is basis-unavailable', async () => {
    const w = world()
    w.state.present = false
    expect(await ask(w)).toEqual({ outcome: 'basis-unavailable' })
  })

  it.each([
    ['no winner', { kind: 'absent' } as const, { outcome: 'not-found', body: {} }],
    [
      'a read that cannot be made',
      { kind: 'unavailable' } as const,
      { outcome: 'basis-unavailable' },
    ],
    ['a throw', 'throws' as const, { outcome: 'basis-unavailable' }],
  ])('%s answers %j', async (_case, read, answer) => {
    const w = world()
    w.state.read = read
    const got = await ask(w)
    expect(got).toEqual(answer)
    expect(wire(got)).toEqual(answer)
  })
})

describe('list-agent-definitions, in the fixed order of an access handler (AG-70)', () => {
  const operation = agentProtocol.operations['list-agent-definitions']
  const tenant = bodyOf({ tenant: TENANT, name: 'coding' }).tenant
  const list = (w: ReturnType<typeof world>) =>
    createAgentContribution({
      principals: w.principals,
      definitions: w.definitions,
      loops: () => undefined,
    }).operations['list-agent-definitions'](call, { tenant })

  it('asks the definitions for the tenant the login was let act for, and gives each its name, type and summary', async () => {
    const w = world()
    const answer = await list(w)
    const body = { definitions: LISTED, unusable: [] }
    expect(answer).toEqual({ outcome: 'succeeded', body })
    expect(wire(answer, operation)).toEqual({ outcome: 'succeeded', body })
    expect(w.actedFor).toEqual([TENANT])
    expect(w.listedFor).toEqual([tenant])
  })

  it('a tenant that sees none is answered an empty list, not an absence', async () => {
    const w = world()
    w.state.listed = { kind: 'listed', definitions: [] }
    expect(await list(w)).toEqual({
      outcome: 'succeeded',
      body: { definitions: [], unusable: [] },
    })
  })

  it('gives the definitions the tenant holds and cannot use, each with why, beside the ones it can', async () => {
    const w = world()
    const unusable = [{ name: 'broken', reason: 'the definition broken is not used: no summary' }]
    w.state.listed = { kind: 'listed', definitions: LISTED, unusable }
    const answer = await list(w)
    expect(answer).toEqual({ outcome: 'succeeded', body: { definitions: LISTED, unusable } })
    expect(wire(answer, operation)).toEqual(answer)
  })

  it.each([
    ['denied', { outcome: 'denied' }],
    ['basis-unavailable', { outcome: 'basis-unavailable' }],
    ['throws', { outcome: 'basis-unavailable' }],
  ] as const)(
    'a login that %s is answered so, and the definitions are not asked',
    async (login, answer) => {
      const w = world()
      w.state.login = login
      expect(await list(w)).toEqual(answer)
      expect(w.listedFor).toEqual([])
    },
  )

  it.each([
    ['no definitions at hand', (w: ReturnType<typeof world>) => void (w.state.present = false)],
    [
      'a list that cannot be known',
      (w: ReturnType<typeof world>) => void (w.state.listed = { kind: 'unavailable' }),
    ],
    ['a throw', (w: ReturnType<typeof world>) => void (w.state.listed = 'throws')],
  ])('%s answers basis-unavailable, never an empty list', async (_case, arrange) => {
    const w = world()
    arrange(w)
    expect(await list(w)).toEqual({ outcome: 'basis-unavailable' })
  })
})
