import type { Context } from '@deepseek-ai/cordis'
import { tenantCodec } from '@omne-harness/legal-identity'
import {
  createWorkLines,
  inputSourceName,
  sourceRequestIdentities,
  type SessionFailure,
  type SessionId,
} from '@omne-harness/session-contract'
import { describe, expect, it } from 'vitest'
import {
  SESSIONS_PORT,
  sessionsPort,
  sessionsPortEntry,
  viaHolder,
} from '../../../src/rows/session-input-sources/port.ts'
import { fixtureTenant } from '../../entry/support.ts'

const TENANT = fixtureTenant('a')
const tenantText = (() => {
  const text = tenantCodec.encode(TENANT)
  if (!text.ok) throw new Error('no tenant text')
  return text.value
})()
const CALLER = { principal: 'alice-acting', tenant: tenantText, plugin: 'courier' }
const SEND = {
  source: 'courier.parcels',
  session: 'ses_one',
  text: 'parcel 7 arrived',
  request: 'r-1',
}

type Asked = Record<string, any>
function portAnswering(answer: (asked: Asked) => unknown, caller = CALLER) {
  const asked: Asked[] = []
  const lines = createWorkLines<unknown>({
    read: async () => 'unavailable',
    cancelRun: async () => ({ ok: {} }),
    fate: async () => ({ failure: { kind: 'denied', action: 'fate' } }),
    accept: async request => {
      asked.push(request)
      return answer(request) as never
    },
  })
  const port = sessionsPort(() => lines)(caller) as { send(input: unknown): Promise<unknown> }
  return { send: port.send, asked }
}
const accepted = () => ({ ok: { recovered: false } })
const ids = (request = 'r-1', source = 'courier.parcels', session = 'ses_one') =>
  sourceRequestIdentities({
    tenant: TENANT,
    source: inputSourceName(source),
    request,
    session: session as SessionId,
  })

describe('the sessions port: one input of a source of this plugin, as the caller', () => {
  it('asks Session to accept an ordinary user input under the source, with ids from the request', async () => {
    const { send, asked } = portAnswering(accepted)
    expect(await send(SEND)).toEqual({
      outcome: 'done',
      value: { session: 'ses_one', input: ids().input },
    })
    const [request] = asked
    expect(request).toMatchObject({
      principal: 'alice-acting',
      tenant: TENANT,
      session: 'ses_one',
      operation: ids().accept,
      value: {
        kind: 'ordinary',
        input: ids().input,
        source: 'courier.parcels',
        message: { role: 'user', blocks: [{ kind: 'text', text: 'parcel 7 arrived' }] },
        origin: { owner: 'plugin:courier', record: 'r-1', revision: '1' },
      },
    })
    expect('wake' in request!.value).toBe(false)
  })

  it('the same request is the same input and operation; another request, source or session is another', async () => {
    const { send, asked } = portAnswering(accepted)
    await send(SEND)
    await send(SEND)
    await send({ ...SEND, request: 'r-2' })
    await send({ ...SEND, source: 'courier.notes' })
    await send({ ...SEND, session: 'ses_two' })
    await send({ ...SEND, text: 'other words' })
    const seen = asked.map(each => [each.operation, each.value.input])
    expect(seen[1]).toEqual(seen[0])
    expect(seen[5]).toEqual(seen[0])
    expect(new Set(seen.slice(0, 5).map(each => each.join(' '))).size).toBe(4)
    expect(JSON.stringify(asked[0]?.value)).toBe(JSON.stringify(asked[1]?.value))
    expect(seen[2]).toEqual([ids('r-2').accept, ids('r-2').input])
  })

  it('goes on to the session that continues the work, as the input the request is there', async () => {
    const line = new Map([
      ['ses_one', 'ses_two'],
      ['ses_two', 'ses_three'],
    ])
    const { send, asked } = portAnswering(({ session }) => {
      const successor = line.get(session)
      return successor === undefined ? accepted() : { failure: { kind: 'continued', successor } }
    })
    const at = (session: string) => ids('r-1', SEND.source, session)
    expect(await send(SEND)).toEqual({
      outcome: 'done',
      value: { session: 'ses_three', input: at('ses_three').input },
    })
    expect(asked.map(each => [each.session, each.operation, each.value.input])).toEqual(
      ['ses_one', 'ses_two', 'ses_three'].map(session => [
        session,
        at(session).accept,
        at(session).input,
      ]),
    )
    expect(asked[2]?.value.message).toEqual(asked[0]?.value.message)
  })

  it('is unavailable while the session that continues the work is not created yet', async () => {
    const { send } = portAnswering(({ session }) => ({
      failure:
        session === 'ses_one'
          ? { kind: 'continued', successor: 'ses_two' }
          : { kind: 'denied', action: 'accept' },
    }))
    expect(await send(SEND)).toMatchObject({ outcome: 'unavailable' })
  })

  it('passes wake only when it is given', async () => {
    const { send, asked } = portAnswering(accepted)
    await send({ ...SEND, wake: false })
    await send({ ...SEND, wake: true })
    expect(asked.map(each => each.value.wake)).toEqual([false, true])
  })
})

describe('the sessions port: what it refuses before asking Session', () => {
  it('refuses a source that is not of this plugin, by its name, without asking', async () => {
    const { send, asked } = portAnswering(accepted)
    for (const source of ['mail.parcels', 'session.member', 'courierx.parcels'])
      expect(await send({ ...SEND, source })).toEqual({
        outcome: 'refused',
        reason: `not-its-source: ${source} is not a source of courier`,
      })
    expect(asked).toEqual([])
  })

  it('refuses what is no send, naming the field', async () => {
    const { send, asked } = portAnswering(accepted)
    const cases: readonly (readonly [unknown, string])[] = [
      [null, 'invalid: the input is { source, session, text, request, wake? }'],
      ['words', 'invalid: the input is { source, session, text, request, wake? }'],
      [{ ...SEND, source: 'Courier' }, 'invalid: source is <plugin>.<name>'],
      [{ ...SEND, source: undefined }, 'invalid: source is <plugin>.<name>'],
      [{ ...SEND, session: '' }, 'invalid: session is the id of a session'],
      [{ ...SEND, text: '' }, 'invalid: text is a text that is not empty'],
      [{ ...SEND, text: 7 }, 'invalid: text is a text that is not empty'],
      [{ ...SEND, request: undefined }, 'invalid: request is a text that is not empty'],
      [{ ...SEND, wake: 'yes' }, 'invalid: wake is true or false'],
    ]
    for (const [input, reason] of cases)
      expect(await send(input)).toEqual({ outcome: 'refused', reason })
    expect(asked).toEqual([])
  })

  it('is unavailable without Session or for a tenant text that is no tenant', async () => {
    const absent = sessionsPort(() => undefined)(CALLER) as {
      send(input: unknown): Promise<unknown>
    }
    expect(await absent.send(SEND)).toEqual({
      outcome: 'unavailable',
      reason: 'Session is not there now',
    })
    const odd = portAnswering(accepted, { ...CALLER, tenant: 'not a tenant' })
    expect(await odd.send(SEND)).toEqual({
      outcome: 'unavailable',
      reason: 'Session is not there now',
    })
    expect(odd.asked).toEqual([])
  })
})

describe("the sessions port: Session's answer", () => {
  const failing = (failure: SessionFailure) => portAnswering(() => ({ failure })).send(SEND)

  it('a caller that is not a person of the tenant (the work principal of an agent) is refused as Session refuses it', async () => {
    expect(await failing({ kind: 'denied', action: 'accept' })).toEqual({
      outcome: 'refused',
      reason: 'denied',
    })
  })

  it('a source Session does not admit is refused with the field and the reason', async () => {
    const reason = 'subject-not-accepted'
    expect(await failing({ kind: 'invalid', field: 'value.source', reason })).toEqual({
      outcome: 'refused',
      reason: `invalid: value.source: ${reason}`,
    })
    expect(await failing({ kind: 'archived' })).toEqual({ outcome: 'refused', reason: 'archived' })
    for (const kind of ['not-found', 'login-required'] as const)
      expect(await failing({ kind })).toEqual({ outcome: 'refused', reason: `denied: ${kind}` })
  })

  it('a commit whose end is not known is unknown; a Session that cannot answer is unavailable', async () => {
    expect(await failing({ kind: 'commit-unknown', operation: ids().accept })).toEqual({
      outcome: 'unknown',
    })
    expect(
      await failing({ kind: 'unavailable', owner: 'session-intake', diagnostic: 'x' }),
    ).toEqual({ outcome: 'unavailable', reason: 'session-intake: x' })
    expect(await failing({ kind: 'quarantined', diagnostic: 'y' })).toEqual({
      outcome: 'unavailable',
      reason: 'y',
    })
    expect(await failing({ kind: 'limited', resource: 'pending-inputs', limit: 3 })).toEqual({
      outcome: 'unavailable',
      reason: 'pending-inputs is full',
    })
  })

  it('is the item sessions on plugin.ports and says that the request makes the input', () => {
    const ctx = { intercept: () => ({ get: () => undefined }) } as unknown as Context
    const entry = sessionsPortEntry(ctx)
    expect([entry.point, entry.key, Object.keys(entry.item.methods)]).toEqual([
      'plugin.ports',
      SESSIONS_PORT,
      ['send'],
    ])
    expect(JSON.stringify(entry.item.methods.send.takes)).toContain(
      'the same request is the same input',
    )
  })
})

describe('an input to a session another worker holds is taken by that worker', () => {
  const calls = (told: unknown) => ({
    call: async () => told as never,
    withdraw: () => undefined,
  })
  const lost = (said: { kind: string; diagnostic?: string }) => ({ lost: said.kind })

  it('passes the outcome of the holder on as it was given', async () => {
    const said = await viaHolder(
      calls({ kind: 'answered', answer: { ok: { input: 'inp_1' } } }),
      'accept',
      { session: 'ses_1' },
      lost,
    )
    expect(said).toEqual({ ok: { input: 'inp_1' } })
  })

  it('a holder that cannot say, or an answer that is no outcome, goes to the caller as not known', async () => {
    for (const [told, kind] of [
      [{ kind: 'unavailable', diagnostic: 'unit_holder_down' }, 'unavailable'],
      [{ kind: 'unknown', diagnostic: 'unit_holder_unreachable' }, 'unknown'],
      [{ kind: 'answered', answer: 'done' }, 'unknown'],
      [{ kind: 'absent' }, 'unknown'],
    ] as const)
      expect(await viaHolder(calls(told), 'accept', { session: 'ses_1' }, lost)).toEqual({
        lost: kind,
      })
  })
})
