import { describe, expect, it } from 'vitest'
import type { DrbId, DrbServices, Instant, MemberCheck, MemberId } from '@omne-harness/drb-contract'
import { sourceProblem } from '@omne-harness/notification-contract'
import {
  memberEvent,
  operationEvent,
  serialDrains,
  wokeEvent,
} from '../../../src/rows/drb-notification/outbox.ts'
import { drbAdmission, drbSource } from '../../../src/rows/drb-notification/source.ts'
import { NOTIFIED, PERSON, TENANT, agent, follow, world } from './world.ts'

const SYSTEM = { tenant: TENANT, principal: 'ana' }

async function released(
  w: ReturnType<typeof world>,
  id: DrbId,
  action: 'release' | 'delete' = 'release',
) {
  const impact = await w.services().close.impact(SYSTEM, id, action)
  if (impact.kind !== 'done') throw new Error(JSON.stringify(impact))
  const done = await w.services().close[action](SYSTEM, PERSON, id, impact.value.basis)
  if (done.kind !== 'done') throw new Error(JSON.stringify(done))
}

const ORDINARY = ['drb.operation', 'drb.member', 'drb.note', 'drb.woke']

describe('DRB as a source of notification', () => {
  it('is a source Notification takes: five types on one DRB, the closing one strong, its scopes closed by it, and a standing 收尾没收完 strong for a person', () => {
    const declared = drbSource(async () => 'open')
    expect(sourceProblem(declared)).toBe(null)
    expect(
      declared.types.map(type => [
        type.name,
        type.kind,
        type.defaults,
        type.subject.presence,
        type.nameable,
      ]),
    ).toEqual([
      ['drb.operation', { kind: 'event' }, { person: 'off', agent: 'off' }, 'required', []],
      ['drb.member', { kind: 'event' }, { person: 'off', agent: 'off' }, 'required', []],
      ['drb.note', { kind: 'event' }, { person: 'off', agent: 'off' }, 'required', []],
      ['drb.woke', { kind: 'event' }, { person: 'off', agent: 'off' }, 'required', []],
      ['drb.released', { kind: 'event' }, { person: 'strong', agent: 'strong' }, 'required', []],
      [
        'drb.unsettled',
        { kind: 'standing', binding: 'drb.unsettled' },
        { person: 'strong', agent: 'off' },
        'required',
        [],
      ],
    ])
    expect([declared.name, declared.scopes.closing]).toEqual(['drb.drbs', 'drb.released'])
    const accepts = declared.types[0]!.subject.accepts!
    expect([accepts('drb_00000001'), accepts('m1'), accepts('drb_')]).toEqual([true, false, false])
  })

  it('admits a DRB awake or asleep, closes one released, deleted or never there, and cannot say without DRB', async () => {
    const w = world()
    const admit = drbAdmission(w.services)
    const awake = await w.make('Awake', [['drafts', '/drafts']])
    const asleep = await w.make('Asleep', [['drafts', '/drafts']])
    await w.services().close.sleep(SYSTEM, PERSON, asleep)
    const gone = await w.make('Gone', [['drafts', '/drafts']])
    await released(w, gone)
    const deleted = await w.make('Deleted', [['drafts', '/drafts']])
    await released(w, deleted, 'delete')
    const answers = await Promise.all(
      [awake, asleep, gone, deleted, 'drb_nevernever', 'not-a-drb'].map(scope =>
        admit(NOTIFIED, scope),
      ),
    )
    expect(answers).toEqual(['open', 'open', 'closed', 'closed', 'closed', 'closed'])
    const away = drbAdmission(() => undefined)
    const broken = drbAdmission(
      () =>
        ({ use: { standing: () => Promise.reject(new Error('down')) } }) as unknown as DrbServices,
    )
    expect([await away(NOTIFIED, awake), await broken(NOTIFIED, awake)]).toEqual([
      'unavailable',
      'unavailable',
    ])
  })
})

describe('the subscriptions port over Notification', () => {
  it('subscribes the session’s own agent to one DRB on its four ordinary types, recalls it, lists it, and ends it on unsubscribe', async () => {
    const w = world()
    const id = await w.make('Spring', [['drafts', '/drafts']])
    w.drbPorts.selected.set('session-1', id)
    w.drbPorts.selected.set('session-2', id)
    const asker = w.askerOf('session-1')
    const followed = { kind: 'done', value: { following: 1, waiting: [] } }
    expect(await w.services().use.subscribe(asker, follow('session-1', id))).toEqual(followed)
    expect(await w.services().use.subscribe(asker, follow('session-1', id))).toEqual(followed)
    const creator = {
      kind: 'agent',
      actorRef: 'agent-of-session-1',
      originatingSessionRef: 'session-1',
      originatingCallRef: 'call-of-session-1',
    }
    const scope = { kind: 'subject', equals: id }
    expect(await w.subscribed('session-1')).toEqual([
      ['drb.operation', scope, 'weak', creator],
      ['drb.member', scope, 'weak', creator],
      ['drb.note', scope, 'weak', creator],
      ['drb.woke', scope, 'weak', creator],
    ])
    expect(await w.port.of(TENANT, id)).toEqual({ kind: 'read', value: ['session-1'] })
    expect(await w.services().use.unsubscribe(asker, follow('session-1', id))).toEqual({
      kind: 'done',
      value: { following: 0, waiting: [] },
    })
    expect([await w.subscribed('session-1'), await w.port.of(TENANT, id)]).toEqual([
      [],
      { kind: 'read', value: [] },
    ])
  })

  it('names who follows by the open call of the session itself; an asker with no call, or the call of another session, is not named', async () => {
    const w = world()
    const id = await w.make('Spring', [['drafts', '/drafts']])
    w.drbPorts.selected.set('session-1', id)
    const one = { kind: 'session', consumer: 'session-1' } as const
    const unnamed = {
      kind: 'unavailable',
      reason: 'a session follows from a tool call of its own; ask in that session',
    }
    expect([
      await w.port.origin(w.askerOf('session-1'), one),
      await w.port.origin(SYSTEM, one),
      await w.port.origin(w.askerOf('session-2'), one),
      await w.port.origin(SYSTEM, { kind: 'person' }),
    ]).toEqual([
      {
        kind: 'read',
        value: {
          kind: 'agent',
          actorRef: 'agent-of-session-1',
          session: 'session-1',
          call: 'call-of-session-1',
        },
      },
      unnamed,
      unnamed,
      { kind: 'read', value: { kind: 'owner' } },
    ])
    expect((await w.services().use.subscribe(SYSTEM, follow('session-1', id))).kind).toBe(
      'basis-unavailable',
    )
    expect(await w.subscribed('session-1')).toEqual([])
  })

  it('takes the sessions of one line of work for one follower, whichever of them asks and however many use the DRB', async () => {
    const w = world()
    const id = await w.make('Spring', [['drafts', '/drafts']])
    w.lines.set('session-2', 'session-1')
    w.drbPorts.selected.set('session-1', id)
    await w.services().use.subscribe(w.askerOf('session-1'), follow('session-1', id))
    w.drbPorts.selected.set('session-2', id)
    w.heads.set('session-1', 'session-2')
    expect(await w.port.of(TENANT, id)).toEqual({ kind: 'read', value: ['session-1'] })
    const origins = [
      await w.port.origin(w.askerOf('session-2'), { kind: 'session', consumer: 'session-1' }),
      await w.port.origin(w.askerOf('session-1'), { kind: 'session', consumer: 'session-2' }),
    ]
    expect(origins).toMatchObject([
      { kind: 'read', value: { session: 'session-2' } },
      { kind: 'read', value: { session: 'session-1' } },
    ])
    const unread = { kind: 'session', consumer: 'unread' } as const
    expect(await w.port.origin(w.askerOf('session-1'), unread)).toEqual({
      kind: 'unavailable',
      reason: 'the session cannot be read now',
    })
    w.drbPorts.selected.set('unread', id)
    expect((await w.port.of(TENANT, id)).kind).toBe('unavailable')
  })

  it('counts what the session that goes on selects, and no earlier one; one work on its way silences no other', async () => {
    const w = world()
    const id = await w.make('Spring', [['drafts', '/drafts']])
    for (const session of ['session-1', 'session-3']) {
      w.drbPorts.selected.set(session, id)
      await w.services().use.subscribe(w.askerOf(session), follow(session, id))
    }
    const following = { kind: 'read', value: ['session-1', 'session-3'] }
    expect(await w.port.of(TENANT, id)).toEqual(following)
    w.heads.set('session-1', null)
    expect(await w.port.of(TENANT, id)).toEqual(following)
    w.lines.set('session-2', 'session-1')
    w.heads.set('session-1', 'session-2')
    expect(await w.port.of(TENANT, id)).toEqual({ kind: 'read', value: ['session-3'] })
  })

  it('writes again after the call that asked has ended, in the name of that call; and removes as the recipient itself', async () => {
    const w = world()
    const id = await w.make('Spring', [['drafts', '/drafts']])
    w.drbPorts.selected.set('session-1', id)
    const one = { kind: 'session', consumer: 'session-1' } as const
    const target = { kind: 'drb', drb: id } as const
    const origin = await w.port.origin(w.askerOf('session-1'), one)
    if (origin.kind !== 'read') throw new Error('no origin')
    w.live.calls = false
    const wanted = { recipient: one, target, level: 'strong', origin: origin.value } as const
    expect([await w.port.has(TENANT, one, target), await w.port.write(TENANT, wanted)]).toEqual([
      { kind: 'read', value: false },
      { kind: 'done' },
    ])
    const creator = {
      kind: 'agent',
      actorRef: 'agent-of-session-1',
      originatingSessionRef: 'session-1',
      originatingCallRef: 'call-of-session-1',
    }
    const scope = { kind: 'subject', equals: id }
    expect(await w.subscribed('session-1')).toEqual(
      ORDINARY.map(type => [type, scope, 'strong', creator]),
    )
    expect(await w.port.standing(TENANT, id)).toEqual({
      kind: 'read',
      value: [{ consumer: 'session-1', origin: origin.value }],
    })
    expect(await w.port.write(TENANT, { ...wanted, origin: { call: 'x' } })).toEqual({
      kind: 'refused',
      reason: 'nobody is named as who follows',
    })
    expect([
      await w.port.has(TENANT, one, target),
      await w.port.remove(TENANT, one, target),
      await w.port.remove(TENANT, one, target),
      await w.port.has(TENANT, one, target),
      await w.subscribed('session-1'),
    ]).toEqual([
      { kind: 'read', value: true },
      { kind: 'done' },
      { kind: 'done' },
      { kind: 'read', value: false },
      [],
    ])
  })

  it('sends an operation under the identity of its record to the sessions subscribed, and marks it handed only once taken', async () => {
    const w = world()
    const id = await w.make('Spring', [['drafts', '/drafts']])
    w.drbPorts.selected.set('session-1', id)
    w.drbPorts.selected.set('session-2', id)
    await w.services().use.subscribe(w.askerOf('session-1'), follow('session-1', id))
    const input = { drb: id, operation: 'drafts.write', input: { path: 'a' }, request: null }
    w.live.sending = false
    await w.services().operate.do(SYSTEM, w.by('session-2'), input)
    await w.drain()
    expect(await w.pending()).toEqual([`operation:${id}:2`])
    w.live.sending = true
    await w.drain()
    expect([
      await w.pending(),
      await w.boxOf(agent('session-1')),
      await w.boxOf(agent('session-2')),
    ]).toEqual([
      [],
      [
        [
          `operation:${id}:2`,
          'drb.operation',
          'Spring：agent（会话 session-2）在「drafts」做了 write',
        ],
      ],
      [],
    ])
  })

  it('sends a remark under the identity of its record to the sessions subscribed, naming who said it and on which member, and to no other', async () => {
    const w = world()
    const id = await w.make('Spring', [['drafts', '/drafts']])
    w.drbPorts.selected.set('session-1', id)
    w.drbPorts.selected.set('session-2', id)
    await w.services().use.subscribe(w.askerOf('session-1'), follow('session-1', id))
    const said = { drb: id, member: 'drafts', words: 'the 12th, not the 11th', request: 'n1' }
    const noted = await w.services().use.note(SYSTEM, w.by('session-2'), said)
    await w.services().use.note(SYSTEM, w.by('session-2'), said)
    await w
      .services()
      .use.note(
        SYSTEM,
        { kind: 'person', principal: 'ana' },
        { ...said, member: null, request: null },
      )
    await w.drain()
    const seq = noted.kind === 'done' ? noted.value.seq : 0
    expect([
      await w.pending(),
      await w.boxOf(agent('session-1')),
      await w.boxOf(agent('session-2')),
    ]).toEqual([
      [],
      [
        [
          `note:${id}:${String(seq)}`,
          'drb.note',
          'Spring：agent（会话 session-2）对「drafts」留了反馈',
        ],
        [`note:${id}:${String(seq + 1)}`, 'drb.note', 'Spring：人留了反馈'],
      ],
      [],
    ])
  })

  it('closes a released DRB for each session subscribed, once, keeps it while Notification is not there, and admits no subscription after', async () => {
    const w = world()
    const id = await w.make('Spring', [['drafts', '/drafts']])
    for (const session of ['session-1', 'session-2', 'session-3'])
      w.drbPorts.selected.set(session, id)
    for (const session of ['session-1', 'session-2'])
      await w.services().use.subscribe(w.askerOf(session), follow(session, id))
    await released(w, id)
    w.live.sending = false
    await w.drain()
    w.live.sending = true
    await w.withoutSource(w.drain)
    expect(await w.pending()).toEqual([`closed:${id}`])
    await w.drain()
    await w.drain()
    const closing = [`closed:${id}`, 'drb.released', 'DRB 已释放：Spring']
    const again = await w.port.write(TENANT, {
      recipient: { kind: 'session', consumer: 'session-3' },
      target: { kind: 'drb', drb: id },
      level: 'weak',
      origin: { kind: 'agent', actorRef: 'a3', session: 'session-3', call: 'call-of-session-3' },
    })
    expect([
      await w.pending(),
      await w.boxOf(agent('session-1')),
      await w.boxOf(agent('session-2')),
      await w.boxOf(agent('session-3')),
      await w.subscribed('session-1'),
      await w.subscribed('session-3'),
      again,
    ]).toEqual([
      [],
      [closing],
      [closing],
      [],
      [],
      [],
      { kind: 'refused', reason: 'Notification answered scope-closed' },
    ])
  })

  it('takes over a subscription that stood before intents were recorded, and writes the ordinary types it did not have', async () => {
    const w = world()
    const id = await w.make('Spring', [['drafts', '/drafts']])
    w.drbPorts.selected.set('session-1', id)
    const scope = { kind: 'subject', equals: id } as const
    const earlier = await w.subscribeDirectly('session-1', ['drb.operation', 'drb.member'], scope)
    expect(earlier).toEqual(['done', 'done'])
    w.live.calls = false
    expect(await w.services().outbox.settle(TENANT, { kind: 'subscriptions' })).toEqual({
      kind: 'done',
    })
    const creator = {
      kind: 'agent',
      actorRef: 'agent-of-session-1',
      originatingSessionRef: 'session-1',
      originatingCallRef: 'call-of-session-1',
    }
    expect(await w.subscribed('session-1')).toEqual(
      ORDINARY.map(type => [type, scope, 'weak', creator]),
    )
    const basis = await w
      .services()
      .close.impact({ tenant: TENANT, principal: 'ana' }, id, 'release')
    expect(basis.kind === 'done' && basis.value.impact.subscribers).toEqual(['session-1'])
  })

  it('tells who follows a DRB that it woke: what was checked, what could not be, and that its sleep was not watched', async () => {
    const w = world()
    const id = await w.make('Spring', [['drafts', '/drafts']])
    w.drbPorts.selected.set('session-1', id)
    await w.services().use.subscribe(w.askerOf('session-1'), follow('session-1', id))
    const ana = { tenant: TENANT, principal: 'ana' }
    await w.services().close.sleep(ana, PERSON, id)
    await w.drain()
    expect(await w.boxOf(agent('session-1'))).toEqual([])
    await w.services().close.wake(ana, PERSON, id)
    await w.drain()
    const [entry] = await w.inboxOf(agent('session-1'))
    expect([await w.pending(), entry?.type, entry?.title]).toEqual([
      [],
      'drb.woke',
      'Spring：醒了，有 1 样核不了',
    ])
    const item = (checks: readonly MemberCheck[]) =>
      ({
        id: 'woke:x:9',
        kind: 'woke',
        drb: id,
        seq: 9,
        by: PERSON,
        checks,
        at: '2026-12-01T09:00:00.000Z' as Instant,
      }) as const
    const unwatched = '它睡着期间的变化没有被感知：要知道现在的样子，重新查看。'
    const drafts = { member: 'm1' as MemberId, role: 'drafts', verified: true }
    const mail = { member: 'm2' as MemberId, role: 'mail', verified: true }
    expect(wokeEvent(TENANT, item([drafts, mail]), 'Spring')).toMatchObject({
      type: 'drb.woke',
      subject: id,
      title: 'Spring：醒了',
      body: `${unwatched}\n醒来时核对到了：「drafts」、「mail」。`,
    })
    const cut = { ...mail, verified: false, note: 'the connection is down' }
    const unsaid = { member: 'm3' as MemberId, role: 'brief', verified: false }
    expect(wokeEvent(TENANT, item([drafts, cut, unsaid]), 'Spring')).toMatchObject({
      title: 'Spring：醒了，有 2 样核不了',
      body: `${unwatched}\n醒来时核对到了：「drafts」。\n核不了：「mail」（the connection is down）、「brief」（没有说明）。`,
    })
  })

  it('tells the sessions subscribed to an outer DRB that a member DRB was released', async () => {
    const w = world()
    const inner = await w.make('Inner', [['drafts', '/drafts']])
    const outer = await w.make('Outer', [['drafts', '/drafts']])
    const added = await w.services().manage.adjust(SYSTEM, PERSON, outer, 1, {
      add: [{ ref: { kind: 'drb', identity: inner }, role: { name: 'inner', purpose: '' } }],
    })
    expect(added.kind).toBe('done')
    w.drbPorts.selected.set('session-1', outer)
    await w.services().use.subscribe(w.askerOf('session-1'), follow('session-1', outer))
    await released(w, inner)
    await w.drain()
    expect([await w.pending(), await w.boxOf(agent('session-1'))]).toEqual([
      [],
      [[`life:${outer}:${inner}:released`, 'drb.member', '成员已释放：Inner']],
    ])
  })

  it('tells a session subscribed to the outer DRB of an operation through an inner one once, and one subscribed to the inner one once', async () => {
    const w = world()
    const left = await w.make('Left', [['drafts', '/drafts']])
    const right = await w.make('Right', [['notes', '/notes']])
    const outer = await w.make('Outer', [])
    const add = (id: DrbId, name: string) => ({
      ref: { kind: 'drb', identity: id },
      role: { name, purpose: '' },
    })
    const added = await w.services().manage.adjust(SYSTEM, PERSON, outer, 1, {
      add: [add(left, 'left'), add(right, 'right')],
    })
    expect(added.kind).toBe('done')
    for (const [session, drb] of [
      ['session-1', outer],
      ['session-2', left],
      ['session-3', outer],
    ] as const) {
      w.drbPorts.selected.set(session, drb)
      await w.services().use.subscribe(w.askerOf(session), follow(session, drb))
    }
    await w.services().use.subscribe(w.askerOf('session-3'), follow('session-3', left))
    const input = { drb: left, operation: 'drafts.write', input: { path: 'a' }, request: null }
    await w.services().operate.do(SYSTEM, w.by('session-2'), input)
    await w.drain()
    const told = [
      `operation:${left}:2`,
      'drb.operation',
      'Left：agent（会话 session-2）在「drafts」做了 write',
    ]
    expect([
      await w.pending(),
      await w.boxOf(agent('session-1')),
      await w.boxOf(agent('session-2')),
      await w.boxOf(agent('session-3')),
    ]).toEqual([[], [told], [told], [told]])
  })

  it('names at most 16 outer DRBs of an event, nearest first, and says how many it leaves out', () => {
    const outers = Array.from(
      { length: 18 },
      (_, at) => `drb_${String(at + 2).padStart(8, '0')}` as DrbId,
    )
    const item = {
      id: 'operation:drb_00000001:2',
      kind: 'operation',
      drb: 'drb_00000001' as DrbId,
      seq: 2,
      by: PERSON,
      member: ['m1'],
      operation: 'write',
      call: null,
      at: '2026-12-01T09:00:00.000Z',
      outers,
    } as const
    const event = operationEvent(TENANT, item as never, { title: 'Leaf', path: 'drafts' })
    expect([event.alsoAbout, event.body]).toEqual([
      outers.slice(0, 16),
      '发起者：人；成员：drafts（m1）；操作：write；没有发出调用。另有 2 份外层没列。',
    ])
    const life = {
      id: 'life',
      kind: 'member-life',
      holder: item.drb,
      member: outers[0],
      how: 'released',
      at: item.at,
    } as const
    expect(memberEvent(TENANT, life as never, { title: 'M', by: null }).alsoAbout).toEqual([])
  })

  it('names a session by the first eight characters of its id in the title, and by all of it in the body', () => {
    const consumer = 'a'.repeat(56) + '0123abcd'
    const by = { kind: 'agent', consumer, principal: 'p' } as const
    const item = {
      id: 'operation:drb_00000001:3',
      kind: 'operation',
      drb: 'drb_00000001' as DrbId,
      seq: 3,
      by,
      member: ['m1'],
      operation: 'write',
      call: null,
      at: '2026-12-01T09:00:00.000Z',
    } as const
    const event = operationEvent(TENANT, item as never, { title: 'Leaf', path: 'drafts' })
    expect([event.title, event.body.startsWith(`发起者：agent（会话 ${consumer}）`)]).toEqual([
      'Leaf：agent（会话 aaaaaaaa…）在「drafts」做了 write',
      true,
    ])
  })

  it('runs one drain at a time per tenant, and one more after it when a commit comes during it', async () => {
    const runs: string[] = []
    let release: () => void = () => {}
    const drain = serialDrains(async tenant => {
      runs.push(tenant)
      if (runs.length === 1) await new Promise<void>(resolve => (release = resolve))
    })
    const first = drain(TENANT)
    const second = drain(TENANT)
    const third = drain(TENANT)
    release()
    await Promise.all([first, second, third])
    await drain(TENANT)
    expect(runs).toEqual([TENANT, TENANT, TENANT])
  })
})
