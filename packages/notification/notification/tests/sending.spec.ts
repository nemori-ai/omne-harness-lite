import { describe, expect, it } from 'vitest'
import { context, subscriptionKey } from '@omne-harness/notification/testing'
import type { Subscription } from '@omne-harness/notification-contract'
import { createSending } from '@omne-harness/notification'
import { agent, declared, defaults, person, request, source, typeName, world } from './world.ts'

const unavailable = { kind: 'basis-unavailable' }
const refused = (reason: string) => ({ kind: 'refused', reason })

describe('accepting a send', () => {
  it('puts the notification in the inbox in the commit that accepts the send', async () => {
    const w = world()
    const outcome = await w.sending.send(w.ctx, request('e1'))
    expect(outcome).toMatchObject({
      kind: 'done',
      recalled: false,
      value: { recipients: [person] },
    })
    expect(w.store.commits()).toBe(1)
    expect((await w.list()).map(entry => entry.title)).toEqual(['Title e1'])
    expect(w.wakes).toEqual([w.ctx.tenant])
  })

  it('accepts a send that nobody receives', async () => {
    const w = world(declared({ defaults: { person: 'off', agent: 'off' } }))
    const outcome = await w.sending.send(w.ctx, request('e1'))
    expect(outcome).toMatchObject({ kind: 'done', recalled: false, value: { recipients: [] } })
    expect(await w.list()).toEqual([])
    expect(await w.sending.querySend(w.ctx, request('e1').identity)).toMatchObject({
      value: { kind: 'accepted', notifications: [] },
    })
  })

  it('writes level, cause and note into the notification when it accepts', async () => {
    const w = world()
    const subscription: Subscription = {
      recipient: agent('a'),
      source,
      type: typeName,
      scope: { kind: 'subject-prefix', prefix: 'repo/' },
      level: 'strong',
      note: 'triage it',
      term: { kind: 'standing' },
      creator: { kind: 'human', actorRef: 'owner' },
      expired: false,
    }
    const facts = w.store.facts(w.ctx.tenant)
    facts.recipients.set('agent:a', agent('a'))
    facts.subscriptions.set(subscriptionKey(subscription), subscription)
    await w.sending.send(w.ctx, request('e1'))
    facts.subscriptions.set(subscriptionKey(subscription), { ...subscription, level: 'off' })
    expect(await w.list(agent('a'))).toMatchObject([
      { level: 'strong', cause: { kind: 'subscription', note: 'triage it' } },
    ])
  })

  it('expires a once subscription in the commit that hits it', async () => {
    const w = world()
    const once: Subscription = {
      recipient: agent('a'),
      source,
      type: typeName,
      scope: { kind: 'all' },
      level: 'strong',
      note: null,
      term: { kind: 'once' },
      creator: { kind: 'human', actorRef: 'owner' },
      expired: false,
    }
    const facts = w.store.facts(w.ctx.tenant)
    facts.recipients.set('agent:a', agent('a'))
    facts.subscriptions.set(subscriptionKey(once), once)
    await w.sending.send(w.ctx, request('e1'))
    expect(w.store.commits()).toBe(1)
    expect(w.store.facts(w.ctx.tenant).subscriptions.get(subscriptionKey(once))?.expired).toBe(true)
    await w.sending.send(w.ctx, request('e2'))
    expect((await w.list(agent('a'))).map(entry => entry.identity.eventId)).toEqual(['e1'])
  })

  it('expires only the once subscription that set the level, not another of the recipient', async () => {
    const w = world()
    const standing = {
      recipient: agent('a'),
      source: 'demo.things',
      type: 'changed',
      level: 'weak',
      note: null,
    } as const
    await w.subscriptions.set(w.ctx, {
      ...standing,
      scope: { kind: 'all' },
      term: { kind: 'standing' },
    })
    await w.subscriptions.set(w.ctx, {
      ...standing,
      scope: { kind: 'subject-prefix', prefix: 'repo/' },
      level: 'strong',
      term: { kind: 'once' },
    })
    await w.sending.send(w.ctx, request('e1'))
    await w.sending.send(w.ctx, request('e2'))
    expect((await w.list(agent('a'))).map(entry => entry.level)).toEqual(['strong', 'weak'])
    const listed = await w.subscriptions.list(w.ctx, agent('a'))
    expect(listed).toMatchObject({ value: [{ expired: false }, { expired: true }] })
  })

  it('does not deliver the event to the recipient that emitted it', async () => {
    const w = world(declared({ defaults: { person: 'weak', agent: 'weak' } }))
    w.store.facts(w.ctx.tenant).recipients.set('agent:a', agent('a'))
    w.store.facts(w.ctx.tenant).recipients.set('agent:b', agent('b'))
    const origin = { emitter: agent('a'), depth: 1 }
    const outcome = await w.sending.send(w.ctx, request('e1', { origin, named: [agent('a')] }))
    expect(outcome).toMatchObject({ value: { recipients: [person, agent('b')] } })
  })

  it('marks an earlier notification with the same replace key as superseded', async () => {
    const w = world()
    await w.sending.send(w.ctx, request('old', { replaceKey: 'progress' }))
    await w.sending.send(w.ctx, request('new', { replaceKey: 'progress' }))
    const [old, next] = await w.list()
    expect(old?.marks.supersededBy).toEqual(w.ref('new').identity)
    expect(next?.marks.supersededBy).toBeNull()
    const facts = w.store.facts(w.ctx.tenant)
    expect([...facts.notifications.values()].map(record => record.quiet)).toEqual([false, true])
  })

  it('gives the same people the same notifications, as strong and in the same stead, whatever place the source says', async () => {
    const sent = async (placeOf: (at: number) => string | null | undefined) => {
      const w = world(declared({ defaults: { person: 'weak', agent: 'weak' } }))
      const wanted = {
        source: 'demo.things',
        type: 'changed',
        level: 'strong',
        note: null,
      } as const
      await w.subscriptions.set(w.ctx, {
        ...wanted,
        recipient: agent('a'),
        scope: { kind: 'subject-prefix', prefix: 'repo/b' },
        term: { kind: 'standing' },
      })
      const events = [
        { subject: 'repo/a' },
        { subject: 'repo/b', named: [agent('b')] },
        { replaceKey: 'progress' },
        { replaceKey: 'progress', renotify: true },
        { origin: { emitter: agent('a'), depth: 1 } },
      ]
      for (const [at, event] of events.entries()) {
        const place = placeOf(at)
        await w.sending.send(
          w.ctx,
          request(`e${at}`, { ...event, ...(place === undefined ? {} : { place }) }),
        )
      }
      const records = [...w.store.facts(w.ctx.tenant).notifications.values()]
      const lists = await Promise.all([person, agent('a'), agent('b')].map(each => w.list(each)))
      return {
        quiet: records.map(record => record.quiet),
        lists: lists.map(list => list.map(({ place: _place, ...rest }) => rest)),
      }
    }
    const without = await sent(() => undefined)
    expect(without.lists.map(list => list.length)).toEqual([5, 4, 4])
    expect(await sent(() => null)).toEqual(without)
    expect(await sent(() => 'repo/b')).toEqual(without)
    expect(await sent(at => ['b', 'progress', 'agent:b', 'a', 'person'][at] ?? null)).toEqual(
      without,
    )
  })

  it('is not quiet when the send asks to remind again', async () => {
    const w = world()
    await w.sending.send(w.ctx, request('old', { replaceKey: 'progress' }))
    await w.sending.send(w.ctx, request('new', { replaceKey: 'progress', renotify: true }))
    const records = [...w.store.facts(w.ctx.tenant).notifications.values()]
    expect(records.map(record => record.quiet)).toEqual([false, false])
  })
})

describe('the order of the checks', () => {
  it('refuses an invalid request before it asks the authority', async () => {
    const w = world()
    const bad = { ...request('e1'), identity: { tenant: 't1', source: 'Demo', eventId: 'e1' } }
    expect(await w.sending.send(w.ctx, bad)).toEqual(refused('invalid-source-name'))
    expect(w.authority.asked()).toEqual([])
  })

  it('refuses a body above the limit even when the authority would deny', async () => {
    const w = world()
    w.authority.answer(() => 'denied')
    const big = request('e1', { content: { title: 'T', body: 'x'.repeat(1001), locator: null } })
    expect(await w.sending.send(w.ctx, big)).toEqual({ ...refused('too-large'), limit: 1000 })
  })

  it('does not tell a subject without authority whether the identity was accepted', async () => {
    const w = world()
    await w.sending.send(w.ctx, request('e1'))
    w.authority.answer(() => 'denied')
    expect(await w.sending.send(w.ctx, request('e1'))).toEqual(refused('not-permitted'))
    expect(await w.sending.querySend(w.ctx, request('e1').identity)).toEqual(
      refused('not-permitted'),
    )
  })

  it('refuses an identity of another tenant', async () => {
    const w = world()
    expect(await w.sending.send(w.ctx, request('e1', {}, 't2'))).toEqual(refused('not-permitted'))
    expect(await w.sending.querySend(w.ctx, request('e1', {}, 't2').identity)).toEqual(
      refused('not-permitted'),
    )
    expect(w.store.commits()).toBe(0)
  })

  it('answers basis-unavailable when the authority cannot answer or fails', async () => {
    const w = world()
    w.authority.answer(() => 'unavailable')
    expect(await w.sending.send(w.ctx, request('e1'))).toEqual(unavailable)
    w.authority.answer(() => 'throw')
    expect(await w.sending.send(w.ctx, request('e1'))).toEqual(unavailable)
    expect(w.store.commits()).toBe(0)
  })

  it('recalls an accepted send after its source is gone', async () => {
    const w = world()
    await w.sending.send(w.ctx, request('e1'))
    w.unregister()
    const again = await w.sending.send(w.ctx, request('e1'))
    expect(again).toMatchObject({ kind: 'done', recalled: true, value: { recipients: [person] } })
    expect(w.store.commits()).toBe(1)
    expect(w.wakes).toHaveLength(1)
    expect(await w.sending.send(w.ctx, request('e2'))).toEqual(unavailable)
  })

  it('refuses the same identity with other content and keeps the first', async () => {
    const w = world()
    await w.sending.send(w.ctx, request('e1'))
    const other = request('e1', { content: { title: 'Other', body: 'Other', locator: null } })
    expect(await w.sending.send(w.ctx, other)).toEqual(refused('conflict'))
    expect((await w.list()).map(entry => entry.title)).toEqual(['Title e1'])
  })

  it('refuses an undeclared type, a standing type and a subject the type rejects', async () => {
    const standing = declared({
      name: 'blocked' as never,
      kind: { kind: 'standing', binding: 'demo.blocked' },
    })
    const strict = declared({
      name: 'strict' as never,
      subject: { presence: 'required', hint: '', accepts: subject => subject.startsWith('ok/') },
    })
    const w = world(declared(), standing, strict)
    expect(await w.sending.send(w.ctx, request('e1', { type: 'nope' }))).toEqual(
      refused('unknown-event-type'),
    )
    expect(await w.sending.send(w.ctx, request('e2', { type: 'blocked' }))).toEqual(
      refused('standing-type'),
    )
    expect(await w.sending.send(w.ctx, request('e3', { type: 'strict' }))).toEqual(
      refused('invalid-subject'),
    )
    expect(w.store.commits()).toBe(0)
  })

  it('answers basis-unavailable when a rule of the declaration cannot answer', async () => {
    const broken = declared({
      subject: {
        presence: 'optional',
        hint: '',
        accepts() {
          throw new Error('rule failed')
        },
      },
    })
    const w = world(broken)
    expect(await w.sending.send(w.ctx, request('e1'))).toEqual(unavailable)
  })

  it('asks whether each named recipient may be one, and refuses when it may not', async () => {
    const w = world()
    w.authority.answer((_ctx, action) => (action.kind === 'be-recipient' ? 'denied' : 'allowed'))
    expect(await w.sending.send(w.ctx, request('e1', { named: [agent('a')] }))).toEqual(
      refused('recipient-not-admissible'),
    )
    w.authority.answer(() => 'allowed')
    const outcome = await w.sending.send(w.ctx, request('e1', { named: [agent('a')] }))
    expect(outcome).toMatchObject({ kind: 'done', value: { recipients: [person, agent('a')] } })
    expect(await w.list(agent('a'))).toMatchObject([{ cause: { kind: 'named' }, level: 'weak' }])
  })

  it('refuses a causal depth above the limit', async () => {
    const w = world()
    const deep = request('e1', { origin: { emitter: agent('a'), depth: 4 } })
    expect(await w.sending.send(w.ctx, deep)).toEqual(refused('causal-depth-exceeded'))
  })
})

describe('what the store answers', () => {
  it('answers basis-unavailable when the commit is rolled back, and nothing is written', async () => {
    const w = world()
    w.store.fail('rolled-back')
    expect(await w.sending.send(w.ctx, request('e1'))).toEqual(unavailable)
    expect(await w.list()).toEqual([])
    expect(w.wakes).toEqual([])
  })

  it('says why the store did not write, and that it would refuse the same again', async () => {
    const w = world()
    Object.assign(w.store, {
      accept: async () => ({ kind: 'rolled-back', said: 'command_limit: 9 > 8', lasting: true }),
    })
    expect(await w.sending.send(w.ctx, request('e1'))).toEqual({
      kind: 'basis-unavailable',
      said: 'command_limit: 9 > 8',
      lasting: true,
    })
  })

  it('answers basis-unavailable when the earlier send cannot be read', async () => {
    const w = world()
    w.store.fail('read-unavailable')
    expect(await w.sending.send(w.ctx, request('e1'))).toEqual(unavailable)
    w.store.fail('read-unavailable')
    expect(await w.sending.querySend(w.ctx, request('e1').identity)).toEqual(unavailable)
  })

  it.each([
    ['was lost', 'unknown-lost', false],
    ['was written', 'unknown-applied', true],
  ] as const)(
    'stays unknown when the commit %s, and the same identity settles it',
    async (_c, fault, recalled) => {
      const w = world()
      w.store.fail(fault)
      expect(await w.sending.send(w.ctx, request('e1'))).toEqual({ kind: 'unknown' })
      const again = await w.sending.send(w.ctx, request('e1'))
      expect(again).toMatchObject({ kind: 'done', recalled })
      expect(await w.list()).toHaveLength(1)
    },
  )
})

describe('asking about an earlier send', () => {
  it('answers the marks of each notification, or that nothing was submitted', async () => {
    const w = world()
    expect(await w.sending.querySend(w.ctx, request('e1').identity)).toEqual({
      kind: 'done',
      recalled: false,
      value: { kind: 'not-submitted' },
    })
    await w.sending.send(w.ctx, request('e1'))
    await w.inbox.mark(w.ctx, w.ref('e1'), 'seen')
    expect(await w.sending.querySend(w.ctx, request('e1').identity)).toMatchObject({
      value: {
        kind: 'accepted',
        notifications: [{ recipient: person, marks: { seenAt: w.clock.now() } }],
      },
    })
  })

  it('keeps tenants apart', async () => {
    const w = world()
    await w.sending.send(w.ctx, request('e1'))
    const other = context('t2')
    expect(await w.sending.querySend(other, request('e1', {}, 't2').identity)).toMatchObject({
      value: { kind: 'not-submitted' },
    })
  })
})

describe('what sending asks, and what it does when the store knows more than it read', () => {
  it('asks whether the subject may send as the source, to send and to query', async () => {
    const w = world()
    await w.sending.send(w.ctx, request('e1'))
    await w.sending.querySend(w.ctx, request('e1').identity)
    const sendAs = { kind: 'send-as', source }
    expect(w.authority.asked()).toEqual([sendAs, sendAs])
  })

  it('does not ask about the named recipients of a send it recalls', async () => {
    const w = world()
    const named = request('e1', { named: [agent('a')] })
    await w.sending.send(w.ctx, named)
    const asked = w.authority.asked().length
    expect(await w.sending.send(w.ctx, named)).toMatchObject({ kind: 'done', recalled: true })
    expect(w.authority.asked().slice(asked)).toEqual([{ kind: 'send-as', source }])
  })

  /** A sending whose read of the earlier send comes back empty, as when another send commits in between. */
  function racing(w: ReturnType<typeof world>, accepted?: (tenant: unknown) => void) {
    const store = { ...w.store, send: async () => ({ kind: 'read', value: null }) as const }
    return createSending({
      authority: w.authority,
      store,
      sources: w.sources,
      clock: w.clock,
      limits: { bodyLength: 1000, causalDepth: 3 },
      defaults,
      ...(accepted === undefined ? {} : { accepted }),
    })
  }

  it('recalls a send the transaction finds already written, and wakes nobody for it', async () => {
    const w = world()
    await w.sending.send(w.ctx, request('e1'))
    const woken: unknown[] = []
    const late = racing(w, tenant => void woken.push(tenant))
    expect(await late.send(w.ctx, request('e1'))).toEqual({
      kind: 'done',
      recalled: true,
      value: { identity: { ...request('e1').identity }, recipients: [person] },
    })
    expect(woken).toEqual([])
    expect(w.store.commits()).toBe(1)
    expect(await late.send(w.ctx, request('e2'))).toMatchObject({ kind: 'done', recalled: false })
    expect(woken).toEqual([w.ctx.tenant])
  })

  it('refuses as a conflict a send the transaction finds written with other content', async () => {
    const w = world()
    await w.sending.send(w.ctx, request('e1'))
    const other = request('e1', { content: { title: 'Other', body: '', locator: null } })
    expect(await racing(w).send(w.ctx, other)).toEqual(refused('conflict'))
    expect((await w.list()).map(entry => entry.title)).toEqual(['Title e1'])
  })

  it('sends without anyone to wake', async () => {
    const w = world()
    expect(await racing(w).send(w.ctx, request('e9'))).toMatchObject({
      kind: 'done',
      recalled: false,
    })
  })

  it('a source registry that cannot be read is an unavailable basis, and a recall still works', async () => {
    const w = world()
    await w.sending.send(w.ctx, request('e1'))
    const broken = createSending({
      authority: w.authority,
      store: w.store,
      sources: {
        ...w.sources,
        lookup: () => {
          throw new Error('registry is down')
        },
      },
      clock: w.clock,
      limits: { bodyLength: 1000, causalDepth: 3 },
      defaults,
    })
    expect(await broken.send(w.ctx, request('e2'))).toEqual(unavailable)
    expect(await broken.send(w.ctx, request('e1'))).toMatchObject({ kind: 'done', recalled: true })
  })

  it('a query answers the refusal of an identity that is not one, and what the authority answers', async () => {
    const w = world()
    await w.sending.send(w.ctx, request('e1'))
    expect(await w.sending.querySend(w.ctx, { ...request('e1').identity, source: 'Bad' })).toEqual(
      refused('invalid-source-name'),
    )
    expect(await w.sending.querySend(w.ctx, { ...request('e1').identity, eventId: '' })).toEqual(
      refused('invalid-request'),
    )
    w.authority.answer(() => 'unavailable')
    expect(await w.sending.querySend(w.ctx, request('e1').identity)).toEqual(unavailable)
    w.authority.answer(() => 'denied')
    expect(await w.sending.querySend(w.ctx, request('e1').identity)).toEqual(
      refused('not-permitted'),
    )
  })
})
