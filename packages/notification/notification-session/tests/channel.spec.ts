import { describe, expect, it } from 'vitest'
import { sourceRequestIdentities, type SessionFailure } from '@omne-harness/session-contract'
import {
  NOTIFICATION_INPUT_SOURCE,
  notificationInputSource,
  SESSION_INPUT,
  sessionInputChannel,
  UNIT_ORIGIN_OWNER,
  unitOfRecord,
  unitText,
  type Accepted,
  type SessionIntake,
} from '../src/index.ts'
import { LEGAL_TENANT, SESSION, single, TENANT, unit } from './world.ts'

type Asked = Parameters<SessionIntake['accept']>[0]
/** The session input channel goes through Session's own intake, so the principal it is handed opens nothing here. */
const PRINCIPAL = Object.freeze({ kind: 'system', ref: 'notification' })

function world(answer: Accepted | Error = { ok: null }) {
  const asked: Asked[] = []
  const channel = sessionInputChannel({
    minIntervalMs: 600_000,
    intake: {
      async accept(input) {
        asked.push(input)
        if (answer instanceof Error) throw answer
        return answer
      },
    },
  })
  const deliver = (id = 'u1', depth = 1) =>
    channel.deliver({
      principal: PRINCIPAL,
      tenant: TENANT as Parameters<typeof channel.deliver>[0]['tenant'],
      recipient: { kind: 'agent', ref: SESSION },
      address: SESSION,
      unit: unit(id, single('e1'), depth),
    })
  return { asked, channel, deliver }
}

const failure = (kind: SessionFailure['kind']): Accepted => ({
  failure: { kind, owner: 'session', diagnostic: kind } as SessionFailure,
})

describe('the session input channel', () => {
  it('is the channel session-input, stays in this system and takes a session as its address', async () => {
    const { channel } = world()
    expect({ ...channel, address: channel.address.hint, deliver: null }).toEqual({
      name: SESSION_INPUT,
      label: '会话输入',
      address: '一个会话的标识',
      leavesSystem: false,
      defaultMinIntervalMs: 600_000,
      deliver: null,
    })
    expect([await channel.address.accepts(SESSION), await channel.address.accepts('')]).toEqual([
      true,
      false,
    ])
  })

  it('sends a unit as one system reminder of the notification source to the session of the address', async () => {
    const { asked, deliver } = world()
    expect(await deliver('u1', 3)).toEqual({ kind: 'delivered' })
    const ids = sourceRequestIdentities({
      tenant: LEGAL_TENANT,
      source: NOTIFICATION_INPUT_SOURCE,
      request: 'u1',
      session: SESSION as Asked['session'],
    })
    expect(asked).toHaveLength(1)
    const [{ tenant, session, operation, value }] = asked as [Asked]
    expect([tenant, session, operation, value.input, value.source]).toEqual([
      LEGAL_TENANT,
      SESSION,
      ids.accept,
      ids.input,
      NOTIFICATION_INPUT_SOURCE,
    ])
    expect(value.message.role).toBe('system_reminder')
    expect(value.message.blocks).toEqual([
      {
        kind: 'text',
        id: value.message.blocks[0]?.id,
        visibility: { toHuman: true, toModel: true },
        text: unitText(unit('u1', single('e1'))),
      },
    ])
    expect(unitOfRecord(value.origin.record)).toEqual({ unit: 'u1', depth: 3 })
    expect({ ...value, message: null }).toEqual({
      kind: 'ordinary',
      input: ids.input,
      message: null,
      origin: {
        owner: UNIT_ORIGIN_OWNER,
        record: '["notification-unit",1,3,"u1"]',
        revision: '1',
        digest: expect.stringMatching(/^sha256:[0-9a-f]{64}$/u),
      },
      source: NOTIFICATION_INPUT_SOURCE,
    })
    expect([value.message.id, value.message.blocks[0]?.id]).toEqual([
      expect.stringMatching(/^msg_[0-9a-f]{40}$/u),
      expect.stringMatching(/^blk_[0-9a-f]{32}$/u),
    ])
    expect(value.origin.digest.slice(7, 47)).toBe(value.message.id.slice(4))
  })

  it('sends the same unit again as the same input, and another unit as another', async () => {
    const { asked, deliver } = world()
    await deliver('u1')
    await deliver('u1')
    await deliver('u2')
    expect(asked[1]).toEqual(asked[0])
    expect(asked[2]?.operation).not.toBe(asked[0]?.operation)
    expect(asked[2]?.value.input).not.toBe(asked[0]?.value.input)
  })

  it.each([
    ['archived', { kind: 'failed', reason: 'session-archived', retryable: false }],
    ['frozen', { kind: 'failed', reason: 'session-frozen', retryable: false }],
    ['denied', { kind: 'failed', reason: 'session-denied', retryable: false }],
    ['not-found', { kind: 'failed', reason: 'session-not-found', retryable: false }],
    ['invalid', { kind: 'failed', reason: 'session-invalid', retryable: false }],
    ['conflict', { kind: 'failed', reason: 'session-conflict', retryable: false }],
    ['unavailable', { kind: 'unknown' }],
    ['quarantined', { kind: 'unknown' }],
    ['commit-unknown', { kind: 'unknown' }],
  ] as const)('answers a session that says %s with %o', async (kind, result) => {
    expect(await world(failure(kind)).deliver()).toEqual(result)
  })

  it('answers unknown when it is not known whether the input was committed', async () => {
    expect(await world('unknown').deliver()).toEqual({ kind: 'unknown' })
  })

  it('refuses a recipient that is no agent and a tenant that is no tenant before Session is asked', async () => {
    const { asked, channel } = world()
    const delivery = {
      principal: PRINCIPAL,
      tenant: TENANT as Parameters<typeof channel.deliver>[0]['tenant'],
      recipient: { kind: 'agent', ref: SESSION },
      address: SESSION,
      unit: unit('u1', single('e1')),
    } as const
    expect(await channel.deliver({ ...delivery, recipient: { kind: 'person' } })).toEqual({
      kind: 'failed',
      reason: 'not-an-agent',
      retryable: false,
    })
    expect(
      await channel.deliver({ ...delivery, tenant: 'nobody' as typeof delivery.tenant }),
    ).toEqual({ kind: 'failed', reason: 'invalid-tenant', retryable: false })
    expect(asked).toEqual([])
  })
})

describe('whether the session of a place is busy', () => {
  const intake: SessionIntake = { accept: async () => ({ ok: null }) }
  const place = {
    tenant: TENANT as Parameters<
      NonNullable<ReturnType<typeof sessionInputChannel>['busy']>
    >[0]['tenant'],
    recipient: { kind: 'agent', ref: SESSION },
    address: SESSION,
  } as const

  it('has no answer without a way to know whether a session runs', () => {
    expect(sessionInputChannel({ intake, minIntervalMs: 0 }).busy).toBeUndefined()
  })

  it('answers what the session answers, for the tenant and session of the place', async () => {
    const asked: unknown[] = []
    for (const answer of [true, false]) {
      const busy = sessionInputChannel({
        intake,
        minIntervalMs: 0,
        running: async (tenant, session) => (asked.push([tenant, session]), answer),
      }).busy!
      expect(await busy(place)).toBe(answer)
    }
    expect(asked).toEqual([
      [LEGAL_TENANT, SESSION],
      [LEGAL_TENANT, SESSION],
    ])
  })

  it('answers unknown for a person, a tenant that is no tenant, an unknown answer and a throw', async () => {
    const asked: unknown[] = []
    const of = (running: () => Promise<boolean | undefined>) =>
      sessionInputChannel({ intake, minIntervalMs: 0, running }).busy!
    const busy = of(async () => (asked.push('asked'), true))
    expect(await busy({ ...place, recipient: { kind: 'person' } })).toBe('unknown')
    expect(await busy({ ...place, tenant: 'nobody' as typeof place.tenant })).toBe('unknown')
    expect(asked).toEqual([])
    expect(await of(async () => undefined)(place)).toBe('unknown')
    expect(await of(() => Promise.reject(new Error('down')))(place)).toBe('unknown')
  })
})

describe('the input source of deliveries', () => {
  it('accepts the system component it is given and always wakes', () => {
    expect(notificationInputSource('notification')).toEqual({
      name: 'notification.delivery',
      label: 'Notification',
      accepts: { subject: 'system', component: 'notification', screened: false },
      wake: 'always',
    })
  })
})
