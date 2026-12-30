import { describe, expect, it } from 'vitest'
import type { SessionDenial } from '../src/index.ts'
import {
  DEFINITION,
  createWorld,
  fixtureLogin,
  loginIdentity,
  type World,
} from './fixtures/world.ts'

const signal = new AbortController().signal
const ops = (world: World) => world.contribution.operations
const ALICE = fixtureLogin('a')
const login = { principal: loginIdentity(ALICE), messageId: 'm-1', signal }
const GATE = { capabilityId: 'tool.Shell', enforcementKey: 'tool.run' }
const denial = (target?: string): SessionDenial => ({
  ...GATE,
  title: 'Shell：执行',
  ...(target === undefined ? {} : { target }),
  liftedBy: {
    kind: 'permission-assignment',
    ...GATE,
    definition: {
      origin: { kind: 'independent', providerId: 'p', definitionRef: 'd' },
      itemId: 'run',
      revision: '1',
    },
    rule: null,
    expectedRevision: '4',
    authorization: { owner: 'authorization', record: 'own-login', revision: '1', digest: 'd' },
  },
})

async function world(held: readonly SessionDenial[] = [denial()]) {
  const made = createWorld()
  const answer = await ops(made)['create-session'](
    { ...login, principal: made.issue(ALICE) },
    { createCallId: 'create-1', definition: DEFINITION, purpose: 'hello' },
  )
  if (answer.outcome !== 'succeeded') throw new Error(`fixture create answered ${answer.outcome}`)
  made.holdDenials(held)
  const at = { tenant: ALICE.tenant, session: answer.body.session }
  return {
    made,
    at,
    list: () => ops(made)['list-session-denials'](login, at),
    lift: (target?: string, controlId = 'control-1') =>
      ops(made)['lift-session-denial'](login, {
        ...at,
        controlId,
        ...GATE,
        ...(target === undefined ? {} : { target }),
      }),
    declared: () =>
      made.session.controls
        .calls()
        .filter(({ method }) => method === 'change')
        .map(({ input }) => input),
  }
}

describe('what a person prohibited for one session', () => {
  it('is listed by gate and by target, in its title, and never with how it is written', async () => {
    const { list } = await world([denial(), denial('https://a.test')])
    const said = { ...GATE, title: 'Shell：执行' }
    expect(await list()).toEqual({
      outcome: 'succeeded',
      body: { denials: [said, { ...said, target: 'https://a.test' }] },
    })
  })

  it('is taken back by the declaration made for it, for the one named', async () => {
    const { lift, declared } = await world([denial(), denial('https://a.test')])
    expect(await lift('https://a.test')).toEqual({
      outcome: 'succeeded',
      body: { controlId: 'control-1' },
    })
    expect(declared()).toEqual([denial('https://a.test').liftedBy])
  })

  it('answers not-found for one that is not there, and writes nothing', async () => {
    const { lift, declared } = await world([denial('https://a.test')])
    expect(await lift()).toEqual({ outcome: 'not-found', body: {} })
    expect(await lift('https://b.test')).toEqual({ outcome: 'not-found', body: {} })
    expect(declared()).toEqual([])
  })

  it.each([
    [{ kind: 'changed', revision: '9' }, 'conflict'],
    [{ kind: 'denied', action: 'change' }, 'denied'],
    [{ kind: 'commit-unknown', operation: 'op', session: 's' }, 'unknown'],
  ])('answers a write that ended %j as %s', async (failure, outcome) => {
    const { made, lift } = await world()
    made.session.controls.failNext(failure as never)
    expect(await lift()).toMatchObject({ outcome })
  })

  it('is told apart by the thing it is of, the gate and the target, each alone', async () => {
    const other = (gate: Partial<typeof GATE>): SessionDenial => ({ ...denial(), ...gate })
    const { lift, declared } = await world([
      other({ capabilityId: 'tool.Files' }),
      other({ enforcementKey: 'tool.read' }),
    ])
    expect(await lift()).toEqual({ outcome: 'not-found', body: {} })
    expect(declared()).toEqual([])
  })

  it('is told to nobody who may not reach the session', async () => {
    const { made, at } = await world()
    const bob = { principal: loginIdentity(fixtureLogin('b')), messageId: 'm-2', signal }
    const listed = await ops(made)['list-session-denials'](bob, at)
    const lifted = await ops(made)['lift-session-denial'](bob, { ...at, controlId: 'c', ...GATE })
    expect([listed.outcome, lifted.outcome]).toEqual(['denied', 'denied'])
    expect(made.session.controls.calls().filter(({ method }) => method === 'change')).toEqual([])
  })

  it.each([
    [{ failure: { kind: 'denied', action: 'read' } }, 'denied'],
    [{ failure: { kind: 'unavailable', diagnostic: 'away' } }, 'basis-unavailable'],
  ])('says why when the work of the session answers %j', async (answer, outcome) => {
    const { made, list, lift, declared } = await world()
    made.holdWork(answer as never)
    expect(await list()).toMatchObject({ outcome })
    expect(await lift()).toMatchObject({ outcome })
    expect(declared()).toEqual([])
  })

  it('is no empty list while the session or what is prohibited cannot be read', async () => {
    const { made, list, lift } = await world()
    made.remove('denials')
    expect(await list()).toEqual({ outcome: 'basis-unavailable' })
    expect(await lift()).toEqual({ outcome: 'basis-unavailable' })
  })
})
