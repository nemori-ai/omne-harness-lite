import {
  sourceRequestIdentities,
  type Adoption,
  type SessionFailure,
  type SessionId,
  type SessionWork,
} from '@omne-harness/session-contract'
import { describe, expect, it } from 'vitest'
import {
  createLegInputFate,
  createLegSessionInput,
  LEG_INPUT_TEXT,
  LIVE_LEG_SOURCE,
  legHandshake,
  loginEntryEvidence,
  type LegLoopCheck,
  type LegSessionPorts,
} from '../src/index.ts'
import { asked, open, registry, stateOf, T1, textOf } from './world.ts'

type Accept = SessionWork<string>['accept']
type Asked = Parameters<Accept>[0]

const DEFINITION = { name: 'coding@1' } as unknown as Adoption
const ERIN = { principal: 'p-erin', tenant: T1, account: 'acc-erin', login: 'login-erin' }
const RECEIPT = { revision: '1', recovered: false } as never

function ports(
  given: Partial<{
    loop: LegLoopCheck
    definition: Awaited<ReturnType<LegSessionPorts<string>['definition']>>
    failure: SessionFailure
    caller: 'denied' | 'unavailable'
  }> = {},
) {
  const accepted: Asked[] = []
  const checked: unknown[] = []
  const accept: Accept = async input => {
    accepted.push(input)
    return given.failure === undefined ? { ok: RECEIPT } : { failure: given.failure }
  }
  const made: LegSessionPorts<string> = {
    caller: async () => given.caller ?? ERIN,
    definition: async () => given.definition ?? DEFINITION,
    loop: async input => {
      checked.push(input)
      return given.loop ?? { kind: 'selectable' }
    },
    accept: () => accept,
  }
  return { made, accepted, checked }
}

const LOGIN_ENTRY = loginEntryEvidence(ERIN.account, ERIN.login)

describe('the input a leg gives the session', () => {
  it('is one input of the member, from the source live.leg, carrying the leg, that selects the loop live in the same commit', async () => {
    const { made, accepted, checked } = ports()
    const legs = registry(createLegSessionInput(made))
    const leg = await open(legs)
    const ids = sourceRequestIdentities({
      tenant: T1,
      source: LIVE_LEG_SOURCE.name,
      request: leg.leg,
      session: 'ses_1' as SessionId,
    })
    expect(checked).toEqual([
      { principal: 'p-erin', tenant: T1, name: 'live', definition: DEFINITION },
    ])
    expect(accepted).toHaveLength(1)
    const [{ value, ...rest }] = accepted as [Asked]
    if (value.kind !== 'ordinary') throw new Error('not an ordinary input')
    const { message, ...fields } = value
    expect(rest).toEqual({
      principal: 'p-erin',
      tenant: T1,
      session: 'ses_1',
      operation: ids.accept,
      reselect: { loop: 'live', authorization: LOGIN_ENTRY },
    })
    expect(fields).toEqual({
      kind: 'ordinary',
      input: ids.input,
      origin: LOGIN_ENTRY,
      source: 'live.leg',
      said: { leg: legHandshake(leg) },
    })
    expect([
      message.role,
      message.blocks.map(block => ('text' in block ? block.text : null)),
      message.blocks.map(block => block.visibility),
    ]).toEqual(['user', [LEG_INPUT_TEXT], [{ toHuman: false, toModel: true }]])
    expect(await stateOf(legs)).toEqual({ leg, state: 'ready' })
  })

  it('gives the same leg as the same operation and the same input each time', async () => {
    const { made, accepted } = ports()
    const port = createLegSessionInput(made)
    const leg = { tenant: textOf(T1), session: 'ses_1', leg: 'leg-1' }
    const input = { tenant: leg.tenant, session: leg.session, login: 'login-erin', leg }
    expect([await port(input), await port(input)]).toEqual([
      { kind: 'accepted' },
      { kind: 'accepted' },
    ])
    expect(accepted[1]).toEqual(accepted[0])
  })

  it('gives nothing to the session when the loop live does not hold, and the leg ends as not opened with the reason', async () => {
    const loop = { kind: 'refused', reason: 'not-allowed' } as const
    const { made, accepted } = ports({ loop })
    const legs = registry(createLegSessionInput(made))
    const reply = await legs.offer(asked())
    expect(accepted).toEqual([])
    const leg = reply.kind === 'leg' ? reply.view.leg : null
    expect(reply).toEqual({
      kind: 'leg',
      view: {
        leg,
        state: 'ended',
        reason: { kind: 'not-opened', cause: { by: 'session', reason: 'not-allowed' } },
      },
    })
  })

  it('gives nothing when the check of the loop cannot answer now, and says so; the leg stays ready', async () => {
    const { made, accepted } = ports({ loop: { kind: 'unavailable' } })
    const port = createLegSessionInput(made)
    const legs = registry(port)
    const leg = await open(legs)
    expect([
      accepted,
      await stateOf(legs),
      await port({ tenant: leg.tenant, session: leg.session, login: 'login-erin', leg }),
    ]).toEqual([[], { leg, state: 'ready' }, { kind: 'not-given' }])
  })

  it('answers each other refusal of the session with its kind; what was read before giving and is not there now as not given; a commit that is not known as not known', async () => {
    const leg = { tenant: textOf(T1), session: 'ses_1', leg: 'leg-1' }
    const input = { tenant: leg.tenant, session: leg.session, login: 'login-erin', leg }
    const answer = (given: Parameters<typeof ports>[0]) =>
      createLegSessionInput(ports(given).made)(input)
    const frozen: SessionFailure = { kind: 'frozen', verdict: null }
    const invalid: SessionFailure = { kind: 'invalid', field: 'reselect', reason: 'graph' }
    const unknown: SessionFailure = { kind: 'commit-unknown', operation: 'sop_x' as never }
    const away: SessionFailure = { kind: 'unavailable', owner: 'agent', diagnostic: 'starting' }
    expect(
      await Promise.all([
        answer({ failure: frozen }),
        answer({ failure: { kind: 'archived' } }),
        answer({ failure: invalid }),
        answer({ failure: unknown }),
        answer({ failure: away }),
        answer({ caller: 'denied' }),
        answer({ caller: 'unavailable' }),
        answer({ definition: { failure: { kind: 'not-found' } } }),
        answer({ definition: 'unavailable' }),
      ]),
    ).toEqual([
      { kind: 'refused', reason: 'frozen' },
      { kind: 'refused', reason: 'archived' },
      { kind: 'refused', reason: 'invalid' },
      { kind: 'unknown' },
      { kind: 'not-given' },
      { kind: 'refused', reason: 'denied' },
      { kind: 'not-given' },
      { kind: 'refused', reason: 'not-found' },
      { kind: 'not-given' },
    ])
  })
})

describe('where the input of a leg is', () => {
  const leg = { tenant: textOf(T1), session: 'ses_1', leg: 'leg-1' }
  const asking = { tenant: leg.tenant, session: leg.session, login: 'login-erin', leg }
  type Fate = Awaited<ReturnType<SessionWork<string>['readInputFate']>>
  const fateOf = (
    answer: Fate | Error,
    caller: LegSessionPorts<string>['caller'] = async () => ERIN,
  ) => {
    const asked: unknown[] = []
    const port = createLegInputFate<string>({
      caller,
      fate: () => async input => {
        asked.push(input)
        if (answer instanceof Error) throw answer
        return answer
      },
    })
    return { port, asked }
  }

  it('asks Session for the input the leg gave, as the member that gave it', async () => {
    const { port, asked } = fateOf({ ok: { kind: 'pending', returnedFrom: null } })
    expect(await port(asking)).toEqual('waiting')
    const ids = sourceRequestIdentities({
      tenant: T1,
      source: LIVE_LEG_SOURCE.name,
      request: 'leg-1',
      session: 'ses_1' as SessionId,
    })
    expect(asked).toEqual([{ principal: 'p-erin', tenant: T1, session: 'ses_1', input: ids.input }])
  })

  it.each([
    [{ ok: { kind: 'taken', run: 'r1' } }, 'taken'],
    [{ ok: { kind: 'answered', run: 'r1', terminal: 'completed' } }, 'taken'],
    [{ ok: { kind: 'settled', by: 'cancelled', run: null } }, 'gone'],
    [{ ok: { kind: 'refused', reason: 'returned' } }, 'gone'],
    [{ failure: { kind: 'denied' } }, 'gone'],
    [{ failure: { kind: 'unavailable' } }, 'unknown'],
    [new Error('down'), 'unknown'],
  ] as const)('%o is %s', async (answer, expected) => {
    expect(await fateOf(answer as never).port(asking)).toEqual(expected)
  })

  it('is not known while the login is not read or Session is not there', async () => {
    expect(
      await fateOf({ ok: { kind: 'pending', returnedFrom: null } }, async () => 'unavailable').port(
        asking,
      ),
    ).toEqual('unknown')
    const absent = createLegInputFate<string>({ caller: async () => ERIN, fate: () => undefined })
    expect(await absent(asking)).toEqual('unknown')
  })
})
