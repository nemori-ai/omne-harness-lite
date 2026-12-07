import { describe, expect, it } from 'vitest'
import { createAgentContribution } from '@omne-harness/agent-access'
import { DEFINITION, DEFINITION_WIRE, TENANT, bodyOf, wire, world } from './fixtures/world.ts'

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
