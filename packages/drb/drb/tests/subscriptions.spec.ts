import {
  targetKey,
  NO_CONTRIBUTION,
  type DrbId,
  type ResourceKind,
  type ResourceRef,
  type Target,
} from '@omne-harness/drb-contract'
import { describe, expect, it } from 'vitest'
import { AGENT, ASKER, dir, follow, inner, PERSON, TENANT, valueOf, world } from './world.ts'

const thread = (identity: string): ResourceRef => ({ kind: 'mail', identity })
const entryOf = (identity: string) => ({
  type: 'reply.received',
  scope: { kind: 'all' } as const,
  filter: { thread: { equals: identity } },
})
const target = (identity: string): Target => ({
  kind: 'member',
  source: 'mcp.mail',
  entry: entryOf(identity),
})
const whole = (drb: DrbId): Target => ({ kind: 'drb', drb })
/** A kind of mail threads: each is followed by one event type of one source; the thread `mute` cannot be. */
const mailKind: ResourceKind = {
  title: 'Mail thread',
  reference: 'a thread by its id: {"kind":"mail","identity":"t1"}',
  resolve: async ref => ({ state: 'found', title: ref.identity, describe: 'a thread' }),
  availability: async () => ({ state: 'ready' }),
  operations: async () => ({ state: 'unsupported', reason: 'threads are only read here' }),
  changes: async ref =>
    ref.identity === 'mute'
      ? { state: 'unsupported', reason: 'this thread reports nothing' }
      : {
          state: 'observable',
          source: 'mcp.mail',
          filter: {},
          subscriptions: [entryOf(ref.identity)],
          standing: { state: 'watching' },
        },
  contributes: async () => NO_CONTRIBUTION,
  settle: async () => ({ state: 'done' }),
}
const SESSION = { kind: 'session', consumer: 'session-1' } as const
const ME = { kind: 'person' } as const

async function campaign() {
  const w = world(['/hidden'], { kinds: { mail: mailKind } })
  const id = await w.make('Spring', [
    ['zhang', thread('t1')],
    ['drafts', dir('/drafts')],
    ['li', thread('t2')],
    ['quiet', thread('mute')],
  ])
  valueOf(await w.services.use.use(ASKER, AGENT, 'session-1', id, 'u1'))
  /** What stands in the notification double for a recipient, as target keys. */
  const stands = (recipient: string) =>
    [...w.ports.notified.keys()]
      .filter(key => key.startsWith(`${recipient}\n`))
      .map(key => key.slice(recipient.length + 1))
      .sort()
  const keys = (...targets: readonly Target[]) => targets.map(targetKey).sort()
  const rows = async () => {
    const read = await w.store.following(TENANT)
    if (read.kind !== 'read') throw new Error('not read')
    return read.value
  }
  return { ...w, id, stands, keys, rows }
}

describe('following a DRB as a whole or by one member', () => {
  it('writes the DRB itself and every member that can be subscribed to for the whole, and one member alone when it is named', async () => {
    const w = await campaign()
    const followed = await w.services.use.subscribe(ASKER, follow('session-1', w.id))
    expect(followed).toEqual({ kind: 'done', value: { following: 3, waiting: [] } })
    expect(w.stands('session:session-1')).toEqual(w.keys(whole(w.id), target('t1'), target('t2')))
    expect(w.ports.writes.map(each => each.origin)).toEqual(
      Array(3).fill({ wrote: 'session:session-1' }),
    )
    const mine = { recipient: ME, drb: w.id, member: 'li' }
    expect(await w.services.use.subscribe(ASKER, mine)).toEqual({
      kind: 'done',
      value: { following: 1, waiting: [] },
    })
    expect(w.stands('person')).toEqual(w.keys(target('t2')))
    expect((await w.rows()).intents.map(each => [each.recipient, each.member, each.level])).toEqual(
      [
        [SESSION, null, 'weak'],
        [ME, ['m3'], 'weak'],
      ],
    )
  })

  it('refuses a member that can only be read, saying how; one that reports nothing; and a name that is no member', async () => {
    const w = await campaign()
    const answers = []
    for (const member of ['drafts', 'quiet', 'nobody', 'zhang/deeper'])
      answers.push(await w.services.use.subscribe(ASKER, follow('session-1', w.id, member)))
    expect(
      answers.map(each =>
        each.kind === 'refused' ? [each.refusal.code, each.refusal.reason] : each,
      ),
    ).toEqual([
      ['query-only', 'its changes can only be read: search reads it again'],
      ['unsupported', 'this thread reports nothing'],
      ['member-not-found', 'no member "nobody"'],
      ['member-not-found', 'no member "deeper"'],
    ])
    expect([(await w.rows()).intents, w.ports.writes]).toEqual([[], []])
  })

  it('keeps one subscription for one target however many intents ask for it, at the strongest level', async () => {
    const w = await campaign()
    const leaf = await w.make('Leaf', [['zhang', thread('t1')]])
    const outer = await w.make('Outer', [
      ['leaf', inner(leaf)],
      ['zhang', thread('t1')],
    ])
    valueOf(await w.services.use.use(ASKER, AGENT, 'session-1', outer, 'u2'))
    valueOf(await w.services.use.subscribe(ASKER, follow('session-1', outer)))
    valueOf(
      await w.services.use.subscribe(ASKER, {
        ...follow('session-1', outer, 'leaf/zhang'),
        level: 'strong',
      }),
    )
    expect(w.stands('session:session-1')).toEqual(w.keys(whole(outer), target('t1')))
    const written = w.ports.writes.filter(
      each => targetKey(each.target) === targetKey(target('t1')),
    )
    expect(written.map(each => each.level)).toEqual(['weak', 'strong'])
    expect((await w.rows()).written.filter(row => row.target.kind === 'member')).toEqual([
      {
        recipient: SESSION,
        target: target('t1'),
        level: 'strong',
        origin: { wrote: 'session:session-1' },
        state: 'written',
      },
    ])
  })
})

describe('what stands follows how the DRB stands', () => {
  it('keeps only the DRB itself while it sleeps, brings the members back when it wakes, and takes a member added later', async () => {
    const w = await campaign()
    valueOf(await w.services.use.subscribe(ASKER, follow('session-1', w.id)))
    valueOf(await w.services.use.subscribe(ASKER, { recipient: ME, drb: w.id, member: 'zhang' }))
    expect(await w.drain()).toEqual(['subs:1', 'subs:2'])
    valueOf(await w.services.close.sleep(ASKER, PERSON, w.id))
    expect(await w.drain()).toEqual(['subs:3'])
    expect([w.stands('session:session-1'), w.stands('person')]).toEqual([w.keys(whole(w.id)), []])
    valueOf(await w.services.close.wake(ASKER, PERSON, w.id))
    await w.drain()
    expect([w.stands('session:session-1'), w.stands('person')]).toEqual([
      w.keys(whole(w.id), target('t1'), target('t2')),
      w.keys(target('t1')),
    ])
    const add = [{ ref: thread('t3'), role: { name: 'wang', purpose: '' } }]
    valueOf(await w.services.manage.adjust(ASKER, PERSON, w.id, 1, { add }))
    await w.drain()
    expect(w.stands('session:session-1')).toEqual(
      w.keys(whole(w.id), target('t1'), target('t2'), target('t3')),
    )
  })

  it('never removes a subscription the recipient had before DRB asked', async () => {
    const w = await campaign()
    w.ports.notified.set(`session:session-1\n${targetKey(target('t1'))}`, {
      recipient: SESSION,
      target: target('t1'),
    })
    valueOf(await w.services.use.subscribe(ASKER, follow('session-1', w.id)))
    expect((await w.rows()).written.map(row => [targetKey(row.target), row.state]).sort()).toEqual(
      [
        [targetKey(whole(w.id)), 'written'],
        [targetKey(target('t1')), 'theirs'],
        [targetKey(target('t2')), 'written'],
      ].sort(),
    )
    valueOf(await w.services.close.sleep(ASKER, PERSON, w.id))
    await w.drain()
    expect(w.stands('session:session-1')).toEqual(w.keys(whole(w.id), target('t1')))
    expect((await w.rows()).written.map(row => row.state)).toEqual(['written'])
  })

  it('ends the intent and what was written when the recipient stops following', async () => {
    const w = await campaign()
    valueOf(await w.services.use.subscribe(ASKER, follow('session-1', w.id)))
    valueOf(await w.services.use.subscribe(ASKER, follow('session-1', w.id, 'zhang')))
    valueOf(await w.services.use.unsubscribe(ASKER, follow('session-1', w.id)))
    expect(w.stands('session:session-1')).toEqual(w.keys(target('t1')))
    valueOf(await w.services.use.unsubscribe(ASKER, follow('session-1', w.id, 'zhang')))
    expect([w.stands('session:session-1'), await w.rows()]).toEqual([
      [],
      { intents: [], feeds: expect.any(Array), written: [] },
    ])
  })
})

describe('what Notification does not answer', () => {
  it('is not taken as written: the answer says what waits, and the next handing over asks again', async () => {
    const w = await campaign()
    w.ports.answers.subscribe = { kind: 'unknown' }
    const followed = valueOf(
      await w.services.use.subscribe(ASKER, follow('session-1', w.id, 'zhang')),
    )
    expect(followed).toEqual({
      following: 0,
      waiting: ['session:session-1 mcp.mail reply.received: not written yet'],
    })
    expect([(await w.rows()).written.map(row => row.state), await w.drain()]).toEqual([
      ['writing'],
      [],
    ])
    w.ports.answers.subscribe = { kind: 'done' }
    expect(await w.drain()).toEqual(['subs:1'])
    expect([w.stands('session:session-1'), (await w.rows()).written.map(row => row.state)]).toEqual(
      [w.keys(target('t1')), ['written']],
    )
    w.ports.answers.origin = { kind: 'unavailable', reason: '' }
    expect((await w.services.use.subscribe(ASKER, follow('session-1', w.id))).kind).toBe(
      'basis-unavailable',
    )
  })

  it('keeps a refusal with its reason and does not ask again', async () => {
    const w = await campaign()
    w.ports.answers.subscribe = { kind: 'refused', reason: 'not-subscribable' }
    const followed = valueOf(
      await w.services.use.subscribe(ASKER, follow('session-1', w.id, 'zhang')),
    )
    expect(followed).toEqual({
      following: 0,
      waiting: ['session:session-1 mcp.mail reply.received: not-subscribable'],
    })
    expect([await w.drain(), w.ports.writes.length]).toEqual([['subs:1'], 1])
  })
})

describe('releasing a DRB that is followed', () => {
  it('ends the intents in the commit, removes what was written for its members, and only then hands over that the source is closed; the subscription to the DRB itself is left for Notification to close', async () => {
    const w = await campaign()
    valueOf(await w.services.use.subscribe(ASKER, follow('session-1', w.id)))
    expect(await w.drain()).toEqual(['subs:1'])
    const basis = valueOf(await w.services.close.impact(ASKER, w.id, 'release')).basis
    valueOf(await w.services.close.release(ASKER, PERSON, w.id, basis))
    expect((await w.rows()).intents).toEqual([])
    w.ports.answers.remove = { kind: 'unavailable', reason: 'Notification is not there' }
    expect(await w.drain()).toEqual([])
    expect(w.stands('session:session-1')).toEqual(w.keys(whole(w.id), target('t1'), target('t2')))
    w.ports.answers.remove = { kind: 'done' }
    expect(await w.drain()).toEqual([`unsub:${w.id}`, `closed:${w.id}`])
    expect([w.stands('session:session-1'), (await w.rows()).written]).toEqual([
      w.keys(whole(w.id)),
      [],
    ])
    expect((await w.services.use.subscribe(ASKER, follow('session-1', w.id))).kind).toBe('refused')
  })
})

describe('subscriptions that stood before intents were recorded', () => {
  it('are taken over as intents on the whole DRB at the first pass, written by who wrote them', async () => {
    const w = await campaign()
    w.ports.legacy.set(w.id, [{ consumer: 'session-1', origin: { call: 'call-old' } }])
    expect((await w.services.outbox.settle(TENANT, 'subscriptions')).kind).toBe('done')
    expect(
      (await w.rows()).intents.map(each => [each.recipient, each.member, each.origin]),
    ).toEqual([[SESSION, null, { call: 'call-old' }]])
    expect(w.ports.writes.map(each => [each.target, each.origin])).toEqual([
      [whole(w.id), { call: 'call-old' }],
    ])
    w.ports.legacy.set(w.id, [{ consumer: 'session-2', origin: {} }])
    await w.services.outbox.settle(TENANT, 'subscriptions')
    expect((await w.rows()).intents).toHaveLength(1)
  })
})
