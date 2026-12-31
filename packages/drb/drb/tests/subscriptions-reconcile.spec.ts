import { targetKey, type PortAnswer, type ResourceKind } from '@omne-harness/drb-contract'
import { describe, expect, it } from 'vitest'
import { campaign, entryOf, mailKind, ME, target, thread, whole } from './mail-world.ts'
import { AGENT, ASKER, follow, inner, PERSON, TENANT, valueOf } from './world.ts'

const AWAY: PortAnswer = { kind: 'unavailable', reason: 'Notification is not there' }
const left = (count: number) => ({
  kind: 'unavailable',
  reason: `Notification has not answered ${String(count)} of them yet`,
})
type Campaign = Awaited<ReturnType<typeof campaign>>
/** The doubles of the ports, open to a test that makes one of them answer otherwise. */
const portsOf = (w: Campaign) => w.ports.ports() as { subscriptions: any; consumers: any }
const settle = (w: Campaign, kind: 'subscriptions' | 'unsubscribe-members' = 'subscriptions') =>
  w.services.outbox.settle(TENANT, { kind })

describe('what one pass asks of Notification, and what it counts as left', () => {
  it('asks once for what stands: a later pass writes nothing again, not what was theirs before or was refused either', async () => {
    const w = await campaign()
    w.ports.notified.set(`session:session-1\n${targetKey(target('t1'))}`, {
      recipient: { kind: 'session', consumer: 'session-1' },
      target: target('t1'),
    })
    const followed = valueOf(await w.services.use.subscribe(ASKER, follow('session-1', w.id)))
    expect([followed, w.ports.writes.length]).toEqual([{ following: 3, waiting: [] }, 2])
    w.ports.answers.subscribe = { kind: 'refused', reason: 'not-subscribable' }
    valueOf(await w.services.use.subscribe(ASKER, { recipient: ME, drb: w.id, member: 'li' }))
    w.ports.answers.subscribe = { kind: 'done' }
    expect([await settle(w), await settle(w), w.ports.writes.length]).toEqual([
      { kind: 'done' },
      { kind: 'done' },
      3,
    ])
    const strong = { ...follow('session-1', w.id, 'zhang'), level: 'strong' } as const
    valueOf(await w.services.use.subscribe(ASKER, strong))
    valueOf(await w.services.use.subscribe(ASKER, { ...strong, recipient: ME, member: 'li' }))
    expect(w.ports.writes.length).toBe(3)
    expect(await settle(await campaign())).toEqual({ kind: 'done' })
    expect((await w.rows()).feeds).toEqual([
      { within: w.id, member: 'm1', feed: { source: 'mcp.mail', entries: [entryOf('t1')] } },
      { within: w.id, member: 'm2', feed: null },
      { within: w.id, member: 'm3', feed: { source: 'mcp.mail', entries: [entryOf('t2')] } },
      { within: w.id, member: 'm4', feed: null },
    ])
  })

  it('counts each write and each removal Notification has not answered, and holds a release only for the removals', async () => {
    const w = await campaign()
    w.ports.answers.subscribe = { kind: 'unknown' }
    expect(valueOf(await w.services.use.subscribe(ASKER, follow('session-1', w.id)))).toEqual({
      following: 0,
      waiting: [
        `session:session-1 ${w.id}: not written yet`,
        'session:session-1 mcp.mail reply.received: not written yet',
        'session:session-1 mcp.mail reply.received: not written yet',
      ],
    })
    expect([await settle(w), await settle(w, 'unsubscribe-members')]).toEqual([
      left(3),
      { kind: 'done' },
    ])
    w.ports.answers.subscribe = { kind: 'done' }
    expect(await settle(w)).toEqual({ kind: 'done' })
    w.ports.answers.remove = AWAY
    await w.services.use.unsubscribe(ASKER, follow('session-1', w.id))
    expect([await settle(w), await settle(w, 'unsubscribe-members')]).toEqual([left(3), left(3)])
    expect(w.stands('session:session-1')).toHaveLength(3)
    w.ports.without('subscriptions')
    expect(await settle(w)).toEqual({
      kind: 'unavailable',
      reason: 'nothing adapts the port "subscriptions" of DRB now',
    })
  })

  it('takes a write that throws as not answered, and writes nothing while it cannot tell whether the recipient has it already', async () => {
    const w = await campaign()
    const { subscriptions } = portsOf(w)
    const write = subscriptions.write
    subscriptions.write = () => Promise.reject(new Error('down'))
    const one = follow('session-1', w.id, 'zhang')
    expect(valueOf(await w.services.use.subscribe(ASKER, one))).toEqual({
      following: 0,
      waiting: ['session:session-1 mcp.mail reply.received: not written yet'],
    })
    expect((await w.rows()).written.map(row => row.state)).toEqual(['writing'])
    subscriptions.write = write
    const has = subscriptions.has
    subscriptions.has = async () => AWAY
    const other = follow('session-1', w.id, 'li')
    expect(valueOf(await w.services.use.subscribe(ASKER, other)).following).toBe(0)
    expect([await settle(w), w.ports.writes.map(each => targetKey(each.target))]).toEqual([
      left(1),
      [targetKey(target('t1'))],
    ])
    subscriptions.has = has
    expect([await settle(w), w.stands('session:session-1')]).toEqual([
      { kind: 'done' },
      w.keys(target('t1'), target('t2')),
    ])
  })

  it('removes from Notification a row that is no longer wanted, also one still being written; a refusal to remove ends the row too', async () => {
    const w = await campaign()
    const { subscriptions } = portsOf(w)
    const removed: string[] = []
    const remove = subscriptions.remove
    subscriptions.remove = async (...args: [unknown, unknown, never]) => {
      removed.push(targetKey(args[2]))
      return remove(...args)
    }
    w.ports.answers.subscribe = { kind: 'unknown' }
    valueOf(await w.services.use.subscribe(ASKER, follow('session-1', w.id, 'zhang')))
    valueOf(await w.services.use.unsubscribe(ASKER, follow('session-1', w.id, 'zhang')))
    expect([removed, (await w.rows()).written]).toEqual([[targetKey(target('t1'))], []])
    w.ports.answers.subscribe = { kind: 'done' }
    valueOf(await w.services.use.subscribe(ASKER, follow('session-1', w.id, 'li')))
    w.ports.answers.remove = { kind: 'refused', reason: 'it is gone' }
    valueOf(await w.services.use.unsubscribe(ASKER, follow('session-1', w.id, 'li')))
    expect([removed.length, (await w.rows()).written, await settle(w)]).toEqual([
      2,
      [],
      { kind: 'done' },
    ])
  })
})

describe('how the DRB stands, and whom it reaches', () => {
  it('a DRB that sleeps can be followed, by itself alone; who stops following it then has that one removed', async () => {
    const w = await campaign()
    valueOf(await w.services.close.sleep(ASKER, PERSON, w.id))
    expect(valueOf(await w.services.use.subscribe(ASKER, follow('session-1', w.id)))).toEqual({
      following: 1,
      waiting: [],
    })
    expect(w.stands('session:session-1')).toEqual(w.keys(whole(w.id)))
    valueOf(await w.services.use.unsubscribe(ASKER, follow('session-1', w.id)))
    expect([w.stands('session:session-1'), (await w.rows()).written]).toEqual([[], []])
  })

  it('releasing one DRB ends the intents on that one only', async () => {
    const w = await campaign()
    const other = await w.make('Other', [['wang', thread('t9')]])
    valueOf(await w.services.use.subscribe(ASKER, { recipient: ME, drb: w.id, member: null }))
    valueOf(await w.services.use.subscribe(ASKER, { recipient: ME, drb: other, member: null }))
    const basis = valueOf(await w.services.close.impact(ASKER, w.id, 'release')).basis
    valueOf(await w.services.close.release(ASKER, PERSON, w.id, basis))
    await w.drain()
    expect((await w.rows()).intents.map(each => each.drb)).toEqual([other])
    expect(w.stands('person')).toEqual(w.keys(whole(w.id), whole(other), target('t9')))
  })

  it('a session that leaves ends its own intents, not those of another session or of the person', async () => {
    const w = await campaign()
    valueOf(await w.services.use.use(ASKER, PERSON, 'session-2', w.id, 'u2'))
    valueOf(await w.services.use.subscribe(ASKER, follow('session-1', w.id, 'zhang')))
    valueOf(await w.services.use.subscribe(ASKER, follow('session-2', w.id, 'zhang')))
    valueOf(await w.services.use.subscribe(ASKER, { recipient: ME, drb: w.id, member: 'zhang' }))
    valueOf(await w.services.use.leave(ASKER, AGENT, 'session-1', 'l1'))
    await w.drain()
    expect((await w.rows()).intents.map(each => each.recipient)).toEqual([
      { kind: 'session', consumer: 'session-2' },
      ME,
    ])
    expect([
      w.stands('session:session-1'),
      w.stands('session:session-2'),
      w.stands('person'),
    ]).toEqual([[], w.keys(target('t1')), w.keys(target('t1'))])
  })

  it('takes nothing of a session away while it cannot tell what that session reaches, and all of it once the session reaches nothing', async () => {
    const w = await campaign()
    valueOf(await w.services.use.subscribe(ASKER, follow('session-1', w.id)))
    valueOf(await w.services.use.subscribe(ASKER, { recipient: ME, drb: w.id, member: 'zhang' }))
    const { consumers } = portsOf(w)
    const selected = consumers.selected
    consumers.selected = async () => AWAY
    expect([await settle(w), w.stands('session:session-1').length, w.stands('person')]).toEqual([
      left(3),
      3,
      w.keys(target('t1')),
    ])
    consumers.selected = selected
    w.ports.without('consumers')
    expect([await settle(w), w.stands('session:session-1').length]).toEqual([left(3), 3])
    w.ports.without()
    w.store.unreadable(true)
    expect(await settle(w)).toEqual({
      kind: 'unavailable',
      reason: 'the subscriptions DRB keeps cannot be read now',
    })
    w.store.unreadable(false)
    w.ports.selected.set('session-1', null)
    expect([await settle(w), w.stands('session:session-1'), w.stands('person')]).toEqual([
      { kind: 'done' },
      [],
      w.keys(target('t1')),
    ])
  })

  it('takes over old subscriptions only once they can be read; a refusal settles the asking, nothing is left of it', async () => {
    const w = await campaign()
    const { subscriptions } = portsOf(w)
    const standing = subscriptions.standing
    subscriptions.standing = async () => AWAY
    w.ports.legacy.set(w.id, [{ consumer: 'session-1', origin: { call: 'call-old' } }])
    await settle(w)
    expect((await w.rows()).intents).toEqual([])
    const gone = await w.make('Gone', [])
    const basis = valueOf(await w.services.close.impact(ASKER, gone, 'release')).basis
    valueOf(await w.services.close.release(ASKER, PERSON, gone, basis))
    w.ports.legacy.set(gone, [{ consumer: 'session-1', origin: {} }])
    subscriptions.standing = standing
    w.ports.answers.subscribe = { kind: 'refused', reason: 'not-subscribable' }
    expect(await settle(w)).toEqual({ kind: 'done' })
    expect((await w.rows()).written.map(row => [row.state, row.reason])).toEqual([
      ['refused', 'not-subscribable'],
    ])
    expect((await w.rows()).intents.map(each => [each.drb, each.level, each.origin])).toEqual([
      [w.id, 'weak', { call: 'call-old' }],
    ])
  })
})

describe('how the members are subscribed to, as their kinds answer when a DRB wakes', () => {
  const SEEN = { type: 'thread.seen', scope: { kind: 'all' } } as const
  /** A kind of mail threads that answers as the test switches it; `more` has one event type besides. */
  function switching() {
    const state = { mode: 'told' as 'told' | 'more' | 'thrown' | 'read-only', asked: 0 }
    const kind: ResourceKind = {
      ...mailKind,
      changes: async (ref, asker) => {
        state.asked += 1
        if (state.mode === 'thrown') throw new Error('away')
        if (state.mode === 'read-only') return { state: 'query-only', how: 'read it again' }
        const told = await mailKind.changes(ref, asker)
        if (state.mode === 'told' || told.state !== 'observable') return told
        return { ...told, subscriptions: [...(told.subscriptions ?? []), SEEN] }
      },
    }
    return { state, kind }
  }
  const nap = async (w: Campaign, id = w.id) => {
    valueOf(await w.services.close.sleep(ASKER, PERSON, id))
    await w.drain()
    valueOf(await w.services.close.wake(ASKER, PERSON, id))
    await w.drain()
  }

  it('asks no kind while nobody follows anything', async () => {
    const { state, kind } = switching()
    const w = await campaign(kind)
    const made = state.asked
    await nap(w)
    expect(state.asked).toBe(made)
    valueOf(await w.services.use.subscribe(ASKER, follow('session-1', w.id, 'zhang')))
    const followed = state.asked
    await nap(w)
    expect(state.asked).toBe(followed + 3)
  })

  it('an event type the source of a member came to have is subscribed to once the DRB is adjusted, not before', async () => {
    const { state, kind } = switching()
    const w = await campaign(kind)
    valueOf(await w.services.use.subscribe(ASKER, follow('session-1', w.id, 'zhang')))
    state.mode = 'more'
    await settle(w)
    expect(w.stands('session:session-1')).toEqual(w.keys(target('t1')))
    const add = [{ ref: thread('t3'), role: { name: 'sun', purpose: '' } }]
    valueOf(await w.services.manage.adjust(ASKER, PERSON, w.id, 1, { add }))
    await w.drain()
    const seen = { kind: 'member', source: 'mcp.mail', entry: SEEN } as const
    expect(w.stands('session:session-1')).toEqual(w.keys(target('t1'), seen))
  })

  it('keeps what a member answered before while its kind does not answer, and ends it when the member can only be read', async () => {
    const { state, kind } = switching()
    const w = await campaign(kind)
    valueOf(await w.services.use.subscribe(ASKER, follow('session-1', w.id)))
    const all = w.keys(whole(w.id), target('t1'), target('t2'))
    state.mode = 'thrown'
    await nap(w)
    expect(w.stands('session:session-1')).toEqual(all)
    state.mode = 'read-only'
    await nap(w)
    expect(w.stands('session:session-1')).toEqual(w.keys(whole(w.id)))
  })

  it('reads the members of the DRBs inside that are awake, each DRB once, and of none that sleeps', async () => {
    const { state, kind } = switching()
    const w = await campaign(kind)
    const leaf = await w.make('Leaf', [['wang', thread('t9')]])
    const outer = await w.make('Outer', [
      ['leaf', inner(leaf)],
      ['again', inner(leaf)],
      ['zhang', thread('t1')],
    ])
    valueOf(await w.services.use.use(ASKER, AGENT, 'session-1', outer, 'u2'))
    const made = state.asked
    valueOf(await w.services.use.subscribe(ASKER, follow('session-1', outer)))
    const both = w.keys(whole(outer), target('t1'), target('t9'))
    expect([w.stands('session:session-1'), (await w.rows()).feeds.length, state.asked]).toEqual([
      both,
      2,
      made + 2,
    ])
    valueOf(await w.services.close.sleep(ASKER, PERSON, leaf))
    await w.drain()
    expect(w.stands('session:session-1')).toEqual(w.keys(whole(outer), target('t1')))
    const asleep = state.asked
    const add = [{ ref: thread('t3'), role: { name: 'sun', purpose: '' } }]
    valueOf(await w.services.manage.adjust(ASKER, PERSON, outer, 1, { add }))
    expect(state.asked - asleep).toBe(2)
    valueOf(await w.services.close.wake(ASKER, PERSON, leaf))
    await w.drain()
    expect(w.stands('session:session-1')).toEqual(
      w.keys(whole(outer), target('t1'), target('t3'), target('t9')),
    )
  })
})
