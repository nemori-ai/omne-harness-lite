import { describe, expect, it } from 'vitest'
import {
  createWorkPort,
  sourceRequestIdentities,
  type SessionFailure,
  type WorkPorts,
  type WorkRead,
  type WorkSnapshot,
} from '@omne-harness/session-contract'
import {
  NOTIFICATION_INPUT_SOURCE,
  notificationInputSource,
  SESSION_INPUT,
  sessionInputChannel,
  UNIT_ORIGIN_OWNER,
  unitOfRecord,
  unitText,
} from '../src/index.ts'
import { LEGAL_TENANT, SESSION, single, TENANT, unit } from './world.ts'

type Intake = WorkPorts
type Asked = Parameters<Intake['accept']>[0]
type Accepted = Readonly<{ ok: unknown }> | Readonly<{ failure: SessionFailure }>
/** The session input channel goes through Session's own intake, so the principal it is handed opens nothing here. */
const PRINCIPAL = Object.freeze({ kind: 'system', ref: 'notification' })

function world(answer: Accepted = { ok: null }, read: Intake['read'] = async () => 'unavailable') {
  const asked: Asked[] = []
  const work = createWorkPort({
    callOf: () => null,
    read,
    accept: async input => (asked.push(input), answer),
    fate: async () => ({ failure: { kind: 'denied', action: 'fate' } }),
    cancelRun: async () => ({ ok: null }),
  })
  const channel = sessionInputChannel({ minIntervalMs: 600_000, work })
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
    expect({ ...channel, address: channel.address.hint, busy: null, deliver: null }).toEqual({
      name: SESSION_INPUT,
      label: '会话输入',
      address: '一个会话的标识',
      leavesSystem: false,
      defaultMinIntervalMs: 600_000,
      busy: null,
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
    ['not-found', { kind: 'failed', reason: 'session-denied', retryable: false }],
    ['invalid', { kind: 'failed', reason: 'session-invalid', retryable: false }],
    ['conflict', { kind: 'delivered' }],
    ['unavailable', { kind: 'unknown' }],
    ['quarantined', { kind: 'unknown' }],
    ['commit-unknown', { kind: 'unknown' }],
  ] as const)('answers a session that says %s with %o', async (kind, result) => {
    expect(await world(failure(kind)).deliver()).toEqual(result)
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

describe('whether the work at a place is busy', () => {
  const record = (more: object = {}) =>
    ({
      session: SESSION,
      lifecycle: 'active',
      frozen: null,
      run: { kind: 'none' },
      pending: [],
      ...more,
    }) as unknown as WorkSnapshot
  const RUNNING = { run: { kind: 'active', run: 'r1' } }
  const place = {
    tenant: TENANT as Parameters<
      NonNullable<ReturnType<typeof sessionInputChannel>['busy']>
    >[0]['tenant'],
    recipient: { kind: 'agent', ref: SESSION },
    address: SESSION,
  } as const
  const busyIn = (read: WorkRead, at: object = {}) =>
    world({ ok: null }, async () => read).channel.busy!({ ...place, ...at })
  const BETWEEN = { pending: ['g'], goingOn: { input: 'g', runs: ['r1'], loop: null } }

  it.each([
    ['a turn is in progress', record(RUNNING), true],
    ['none is', record(), false],
    ['an input waits for a turn', record({ pending: ['i'] }), false],
    ['the last turn handed off and the next one is to begin', record(BETWEEN), true],
    ['it did, and waits for a person', record({ ...BETWEEN, awaitingPerson: true }), false],
    ['it cannot be read', 'unavailable', 'unknown'],
    ['there is no such session', 'none', 'unknown'],
  ] as const)('when %s', async (_name, read, answer) => {
    expect(await busyIn(read)).toBe(answer)
  })

  it('is not known for a person and for a tenant that is no tenant', async () => {
    expect(await busyIn(record(RUNNING), { recipient: { kind: 'person' } })).toBe('unknown')
    expect(await busyIn(record(RUNNING), { tenant: 'nobody' })).toBe('unknown')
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
