import { describe, expect, it } from 'vitest'
import type { AuthorityAction } from '@omne-harness/notification'
import {
  sourceNameSchema,
  tenantIdSchema,
  type Actor,
  type CallContext,
  type Destination,
  type RecipientRef,
} from '@omne-harness/notification-contract'
import { createNotificationAuthority, mayDo } from '../../../src/rows/notification/authority.ts'

const person: RecipientRef = { kind: 'person' }
const agent = (ref: string): RecipientRef & { kind: 'agent' } => ({ kind: 'agent', ref })
const owner: Actor = { kind: 'owner' }
const agentA: Actor = { kind: 'agent', recipient: agent('session-a') }
const system: Actor = { kind: 'system', source: sourceNameSchema.parse('extensions.changes') }
const ACTORS = [
  ['the owner', owner],
  ['an agent', agentA],
  ['a source of the system', system],
] as const
const RECIPIENTS = [
  ['the person', person],
  ['the agent itself', agent('session-a')],
  ['another agent', agent('session-b')],
] as const
const SOURCES = [
  'owner.posts',
  'agent.posts',
  'schedule.jobs',
  'notification.system',
  'extensions.changes',
] as const
const TOWARDS = ['read-inbox', 'dispose', 'manage-destinations'] as const

const isOwn = (actor: Actor, recipient: RecipientRef) =>
  actor.kind === 'owner'
    ? recipient.kind === 'person'
    : actor.kind === 'agent' && recipient.kind === 'agent' && recipient.ref === actor.recipient.ref
const ownSource = (actor: Actor) =>
  actor.kind === 'owner' ? 'owner.posts' : actor.kind === 'agent' ? 'agent.posts' : actor.source

describe('who may do what with notifications', () => {
  describe.each(ACTORS)('%s', (_name, actor) => {
    it.each(SOURCES)('sends as %s only when that is its own source', source => {
      const own = ownSource(actor)
      expect(mayDo(actor, { kind: 'send-as', source: sourceNameSchema.parse(source) })).toBe(
        source === own,
      )
    })

    describe.each(RECIPIENTS)('towards %s', (_who, recipient) => {
      it.each(TOWARDS)('%s: only its own inbox, and destinations only for the owner', kind => {
        const expected =
          isOwn(actor, recipient) && (kind !== 'manage-destinations' || actor.kind === 'owner')
        expect(mayDo(actor, { kind, recipient })).toBe(expected)
      })

      it('subscribes: the owner for any recipient of the tenant, an agent for itself', () => {
        expect(mayDo(actor, { kind: 'subscribe-for', recipient })).toBe(
          actor.kind === 'owner' || isOwn(actor, recipient),
        )
      })

      it('configures attention: the owner for any recipient of the tenant, an agent for itself', () => {
        expect(mayDo(actor, { kind: 'configure-attention', recipient })).toBe(
          actor.kind === 'owner' || isOwn(actor, recipient),
        )
      })

      it('admits the person, the actor itself, and any agent a source of the system names; no other agent', () => {
        expect(mayDo(actor, { kind: 'be-recipient', recipient })).toBe(
          recipient.kind === 'person' || actor.kind === 'system' || isOwn(actor, recipient),
        )
      })
    })

    it('lists the catalogue and knows every source', () => {
      expect(mayDo(actor, { kind: 'list-catalog' })).toBe(true)
      for (const source of SOURCES)
        expect(mayDo(actor, { kind: 'know-source', source: sourceNameSchema.parse(source) })).toBe(
          true,
        )
    })
  })
})

describe('who may be named', () => {
  const handoffs: Actor = { kind: 'system', source: sourceNameSchema.parse('schedule.handoffs') }
  const master = agent('ses_master')

  it('a source of the system names the agent of a session: the return of a timed handoff to its master', () => {
    expect(mayDo(handoffs, { kind: 'be-recipient', recipient: master })).toBe(true)
  })

  it('an agent still cannot name another agent', () => {
    expect(mayDo(agentA, { kind: 'be-recipient', recipient: master })).toBe(false)
  })

  it('the owner still names only the person, never an agent', () => {
    expect([
      mayDo(owner, { kind: 'be-recipient', recipient: master }),
      mayDo(owner, { kind: 'be-recipient', recipient: person }),
    ]).toEqual([false, true])
  })
})

describe('a named agent and the tenant', () => {
  const tenant = tenantIdSchema.parse('tenant/o/a')
  const handoffs: Actor = { kind: 'system', source: sourceNameSchema.parse('schedule.handoffs') }
  const naming = (ref: string): AuthorityAction => ({ kind: 'be-recipient', recipient: agent(ref) })
  const asked: string[] = []
  const authority = createNotificationAuthority({
    sessionOfTenant: async (given, session) => {
      asked.push(`${given}:${session}`)
      if (session === 'unread') return undefined
      if (session === 'throws') throw new Error('lost')
      return session === 'ses_here'
    },
  })

  it('is refused when the session it names is not of this tenant, and is no answer while that cannot be read', async () => {
    const ctx: CallContext = { tenant, subject: {}, actor: handoffs }
    expect(
      await Promise.all(
        ['ses_here', 'ses_elsewhere', 'unread', 'throws'].map(ref =>
          authority.decide(ctx, naming(ref)),
        ),
      ),
    ).toEqual(['allowed', 'denied', 'unavailable', 'unavailable'])
    expect(asked).toEqual([
      'tenant/o/a:ses_here',
      'tenant/o/a:ses_elsewhere',
      'tenant/o/a:unread',
      'tenant/o/a:throws',
    ])
  })

  it('asks nothing when the kind rule already refuses, nor for the person', async () => {
    asked.length = 0
    const asAgent: CallContext = { tenant, subject: {}, actor: agentA }
    expect([
      await authority.decide(asAgent, naming('ses_here')),
      await authority.decide(
        { tenant, subject: {}, actor: handoffs },
        { kind: 'be-recipient', recipient: person },
      ),
    ]).toEqual(['denied', 'allowed'])
    expect(asked).toEqual([])
  })
})

describe('the owner subscribing for an agent', () => {
  const tenant = tenantIdSchema.parse('tenant/o/a')
  const subscribing = (ref: string): AuthorityAction => ({
    kind: 'subscribe-for',
    recipient: agent(ref),
  })
  const asked: string[] = []
  const authority = createNotificationAuthority({
    sessionOfTenant: async (given, session) => {
      asked.push(`${given}:${session}`)
      if (session === 'unread') return undefined
      return session === 'ses_here'
    },
  })
  const as = (actor: Actor): CallContext => ({ tenant, subject: {}, actor })

  it('is allowed for an agent of this tenant, refused for one of another tenant, and no answer while that cannot be read', async () => {
    expect(
      await Promise.all(
        ['ses_here', 'ses_elsewhere', 'unread'].map(ref =>
          authority.decide(as(owner), subscribing(ref)),
        ),
      ),
    ).toEqual(['allowed', 'denied', 'unavailable'])
    expect(asked).toEqual(['tenant/o/a:ses_here', 'tenant/o/a:ses_elsewhere', 'tenant/o/a:unread'])
  })

  it('leaves an agent subscribing only for itself, and asks nothing for the person or for an agent itself', async () => {
    asked.length = 0
    const self: Actor = { kind: 'agent', recipient: agent('ses_here') }
    expect([
      await authority.decide(as(self), subscribing('ses_other')),
      await authority.decide(as(self), subscribing('ses_here')),
      await authority.decide(as(owner), { kind: 'subscribe-for', recipient: person }),
    ]).toEqual(['denied', 'allowed', 'allowed'])
    expect(asked).toEqual([])
  })
})

describe('the authority port', () => {
  const tenant = tenantIdSchema.parse('tenant/o/a')
  const ctx = (actor: Actor): CallContext => ({ tenant, subject: {}, actor })
  const authority = createNotificationAuthority({ sessionOfTenant: async () => true })
  const destination = (channel: string) => ({ channel }) as unknown as Destination

  it('answers allowed or denied from the actor of the context, at every call', async () => {
    const read: AuthorityAction = { kind: 'read-inbox', recipient: person }
    expect(await authority.decide(ctx(owner), read)).toBe('allowed')
    expect(await authority.decide(ctx(agentA), read)).toBe('denied')
    expect(await authority.decide(ctx(owner), read)).toBe('allowed')
  })

  it('discloses everything to the surfaces of the application and only the title elsewhere', async () => {
    expect(await authority.disclosure(tenant, destination('in-app'))).toEqual({ kind: 'full' })
    expect(await authority.disclosure(tenant, destination('mail'))).toEqual({
      kind: 'title-only',
    })
  })
})
