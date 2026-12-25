import type { Outcome } from '@omne-harness/drb-contract'
import { describe, expect, it } from 'vitest'
import type {
  DrbId,
  MemberId,
  ResourceKind,
  SelectedMember,
  Selection,
} from '@omne-harness/drb-contract'
import { directoryKind, unfitKind } from '../src/testing/index.ts'
import {
  AGENT,
  ASKER,
  codeOf,
  dir,
  follow,
  inner,
  OTHER,
  PERSON,
  role,
  TENANT,
  valueOf,
  world,
} from './world.ts'

const m = (n: number) => `m${String(n)}` as MemberId
const at = (path: string) => ({
  directory: path,
  name: path.slice(1),
  writable: true,
  scope: { read: [path], write: [path] },
})
const placed = (
  from: readonly MemberId[],
  within: DrbId,
  name: string,
  path: string,
): SelectedMember => {
  const gave = { state: 'given', roots: [at(path)] } as const
  return { from, within, ref: dir(path), role: role(name), directory: true, gave }
}

describe('building and reading a DRB', () => {
  it('makes a DRB once per request key, and says of each member whether it can be used', async () => {
    const w = world()
    const made = valueOf(
      await w.services.manage.create(ASKER, AGENT, {
        title: 'Spring',
        purpose: 'the campaign',
        scope: 'this year',
        members: [
          { ref: dir('/materials'), role: role('materials') },
          { ref: dir('/offline/x'), role: role('archive') },
        ],
        request: 'r1',
      }),
    )
    expect([made.recalled, made.drb.createdBy, made.drb.definition.sleep]).toEqual([
      false,
      AGENT,
      { kind: 'never', reason: 'no sleep policy was given' },
    ])
    expect(made.members.map(each => [each.member.role.name, each.availability])).toEqual([
      ['materials', { state: 'ready' }],
      ['archive', { state: 'unavailable', reason: 'the disk is away' }],
    ])
    const input = {
      title: 'Spring',
      purpose: 'the campaign',
      scope: 'this year',
      members: [],
      request: 'r1',
    }
    expect(codeOf(await w.services.manage.create(ASKER, AGENT, input))).toBe('request-conflict')
  })

  it('refuses a member the asker cannot see by its place and role and says how one of its kind is written, and names the kinds when the kind is none of them', async () => {
    const w = world()
    const create = (ref: Parameters<typeof dir>[0] | { kind: string; identity: string }) =>
      w.services.manage.create(ASKER, AGENT, {
        title: 't',
        purpose: '',
        scope: '',
        members: [
          { ref: dir('/ok'), role: role('ok') },
          { ref: typeof ref === 'string' ? dir(ref) : ref, role: role('second') },
        ],
        request: 'r',
      })
    expect(await create('/hidden')).toEqual({
      kind: 'refused',
      refusal: {
        code: 'member-not-found',
        reason: 'member 2 "second" (workspace) is not there, or you may not see it',
        next: 'name a resource you can see, written as a directory by its path: {"kind":"workspace","identity":"/drafts","scope":{"path":"sub"}}',
      },
    })
    expect(await create({ kind: 'mail', identity: 'x' })).toEqual({
      kind: 'refused',
      refusal: {
        code: 'unknown-kind',
        reason: 'member 2 "second" (mail): no kind of resource is called "mail" here',
        next: 'use one of: drb, workspace, broken; DRB help create shows how each is written',
      },
    })
    expect(valueOf(await w.services.manage.kinds(ASKER))).toEqual([
      {
        kind: 'drb',
        title: 'DRB',
        reference: 'another DRB by its id, no scope: {"kind":"drb","identity":"drb_…"}',
      },
      {
        kind: 'workspace',
        title: 'Directory',
        reference:
          'a directory by its path: {"kind":"workspace","identity":"/drafts","scope":{"path":"sub"}}',
      },
      { kind: 'broken', title: 'Broken', reference: 'anything: {"kind":"broken","identity":"x"}' },
    ])
    expect(w.store.commits()).toBe(0)
  })

  it('shows each member by what its kind answers; a kind that throws leaves only its member unknown', async () => {
    const w = world()
    const id = await w.make('Spring', [
      ['materials', dir('/materials')],
      ['odd', { kind: 'broken', identity: 'b' }],
    ])
    w.ports.selected.set('session-1', id)
    const view = valueOf(await w.services.manage.show(ASKER, id))
    expect([
      view.standing,
      view.aggregate && [view.aggregate.ready, view.aggregate.notReady, view.aggregate.unknown],
    ]).toEqual(['awake', [1, 0, 1]])
    const [materials, odd] = view.members ?? []
    expect(materials?.operations).toEqual([
      expect.objectContaining({ name: 'search', effect: 'internal', conditions: [] }),
      expect.objectContaining({ name: 'write', effect: 'internal' }),
      expect.objectContaining({ name: 'send', effect: 'external' }),
    ])
    expect([materials?.resolved.state, materials?.changes]).toEqual([
      'found',
      { state: 'query-only', how: 'search reads it again' },
    ])
    expect([odd?.availability, odd?.operations]).toEqual([
      { state: 'basis-unavailable', reason: 'the resource kind "broken" did not answer: boom' },
      { unsupported: 'the resource kind "broken" did not answer: boom' },
    ])
    expect(view.users).toEqual({ kind: 'read', value: [{ ref: 'session-1', idleSince: null }] })
    expect(view.recent.map(entry => entry.what.kind)).toEqual(['created'])
  })

  it('answers a DRB of another tenant and one that never was as not found; a port nothing adapts adds no user and no subscriber', async () => {
    const w = world()
    const id = await w.make('Spring', [])
    expect(codeOf(await w.services.manage.show(OTHER, id))).toBe('not-found')
    expect(codeOf(await w.services.manage.show(ASKER, 'drb_zzzzzzzz' as DrbId))).toBe('not-found')
    w.ports.without('consumers', 'subscriptions')
    const view = valueOf(await w.services.manage.show(ASKER, id))
    expect([view.users, view.subscribers]).toEqual([
      { kind: 'read', value: [] },
      { kind: 'read', value: [] },
    ])
    const away = { kind: 'unavailable' as const, reason: 'the sessions are away' }
    const given = w.ports.ports()
    ;(given as { consumers: unknown }).consumers = { ...given.consumers, using: async () => away }
    expect(valueOf(await w.services.manage.show(ASKER, id)).users).toEqual(away)
    w.ports.without('consumers', 'subscriptions')
    w.store.unreadable(true)
    expect(await w.services.manage.show(ASKER, id)).toEqual({
      kind: 'basis-unavailable',
      reason: 'the DRB storage cannot be read now',
    })
  })

  it('adjusts at the revision read, and says the revision it stands at and the cycle it would make', async () => {
    const w = world()
    const a = await w.make('a', [['materials', dir('/materials')]])
    const b = await w.make('b', [['all of a', inner(a)]])
    const adjusted = valueOf(
      await w.services.manage.adjust(ASKER, PERSON, a, 1, {
        add: [{ ref: dir('/drafts'), role: role('drafts') }],
      }),
    )
    expect([adjusted.drb.definition.revision, adjusted.added]).toEqual([2, [m(2)]])
    expect(await w.services.manage.adjust(ASKER, PERSON, a, 1, { title: 'x' })).toMatchObject({
      refusal: { code: 'stale-revision', detail: { current: 2 } },
    })
    expect(
      await w.services.manage.adjust(ASKER, PERSON, a, 2, {
        add: [{ ref: inner(b), role: role('b') }],
      }),
    ).toMatchObject({
      refusal: { code: 'cycle', detail: { through: [a, b, a] } },
    })
    const unseen = { add: [{ ref: dir('/hidden'), role: role('h') }] }
    expect(codeOf(await w.services.manage.adjust(ASKER, PERSON, a, 2, unseen))).toBe(
      'member-not-found',
    )
    expect(
      valueOf(await w.services.manage.history(ASKER, a, 0, 10)).map(entry => [
        entry.what.kind,
        entry.by.kind,
      ]),
    ).toEqual([
      ['created', 'agent'],
      ['adjusted', 'person'],
    ])
  })

  it('derives a new DRB that keeps, replaces or holds what it came from, and takes over nothing else', async () => {
    const w = world()
    const from = await w.make('Spring', [
      ['materials', dir('/materials')],
      ['drafts', dir('/drafts')],
    ])
    const derived = valueOf(
      await w.services.manage.derive(ASKER, PERSON, {
        from,
        title: 'Autumn',
        purpose: 'next one',
        scope: '',
        keep: [{ member: m(1) }, { member: m(2), ref: dir('/drafts-2'), role: role('new drafts') }],
        reference: true,
        add: [{ ref: dir('/finals'), role: role('finals') }],
        request: 'd1',
      }),
    )
    expect(derived.drb.id).not.toBe(from)
    expect(derived.drb.derivedFrom).toEqual({ drb: from, revision: 1 })
    expect(
      derived.drb.definition.members.map(member => [member.role.name, member.ref.identity]),
    ).toEqual([
      ['materials', '/materials'],
      ['new drafts', '/drafts-2'],
      ['Spring', from],
      ['finals', '/finals'],
    ])
    const base = { from, title: 'x', purpose: '', scope: '', keep: [], add: [], request: 'd2' }
    expect(
      codeOf(
        await w.services.manage.derive(ASKER, PERSON, {
          ...base,
          reference: false,
          keep: [{ member: m(9) }],
        }),
      ),
    ).toBe('unknown-member')
    const basis = valueOf(await w.services.close.impact(ASKER, from, 'release')).basis
    valueOf(await w.services.close.release(ASKER, PERSON, from, basis))
    expect(
      codeOf(await w.services.manage.derive(ASKER, PERSON, { ...base, reference: true })),
    ).toBe('released')
    const after = valueOf(
      await w.services.manage.derive(ASKER, PERSON, {
        ...base,
        reference: false,
        keep: [{ member: m(1) }],
      }),
    )
    expect(after.drb.definition.members.map(member => member.ref.identity)).toEqual(['/materials'])
  })
})

describe('doing something through a DRB', () => {
  const setup = async () => {
    const w = world()
    const inside = await w.make('inner', [['notes', dir('/notes')]])
    const id = await w.make('Spring', [
      ['materials', dir('/root', 'materials')],
      ['drafts', dir('/root/drafts')],
      ['more', inner(inside)],
    ])
    const run = (operation: string, input: object, request: string | null = null) =>
      w.services.operate.do(ASKER, AGENT, { drb: id, operation, input: input as never, request })
    return { ...w, id, inside, run }
  }

  it('binds the input to the scope of the member, records the operation, calls the tool once in the name of the caller, and gives its result as it is', async () => {
    const w = await setup()
    const done = valueOf(await w.run('drafts.write', { path: 'a/../poster.md', text: 'hi' }))
    expect(done).toEqual({
      call: 'call-1',
      result: { did: 'write', args: { path: '/root/drafts/poster.md', text: 'hi' } },
      recalled: false,
    })
    expect(w.ports.calls).toEqual([
      {
        asker: ASKER,
        target: { tool: 'Files', command: 'write' },
        args: { path: '/root/drafts/poster.md', text: 'hi' },
        on: { drb: w.id },
      },
    ])
    expect(
      valueOf(await w.services.manage.history(ASKER, w.id, 1, 10)).map(entry => entry.what),
    ).toEqual([
      {
        kind: 'operation',
        member: [m(2)],
        operation: 'write',
        request: null,
        intent: expect.any(String),
      },
      { kind: 'call', of: 2, call: 'call-1' },
    ])
    expect(valueOf(await w.run('m1.search', { path: 'logo.png' })).result).toEqual({
      did: 'find',
      args: { path: '/root/materials/logo.png' },
    })
    expect(valueOf(await w.run('more/notes.search', { path: 'x' })).result).toEqual({
      did: 'find',
      args: { path: '/notes/x' },
    })
  })

  it('refuses what leaves the scope, what names no member or no operation, and an outside effect without a request key, before anything is recorded or called', async () => {
    const w = await setup()
    const refusals = [
      await w.run('drafts.write', { path: '../materials/logo.png' }),
      await w.run('drafts.write', { path: '/etc/passwd' }),
      await w.run('nobody.write', { path: 'a' }),
      await w.run('drafts.fly', { path: 'a' }),
      await w.run('more.search', { path: 'a' }),
      await w.run('drafts', { path: 'a' }),
      await w.run('drafts/.write', { path: 'a' }),
      await w.run('drafts.send', { path: 'a' }),
    ]
    expect(refusals.map(codeOf)).toEqual([
      'out-of-scope',
      'out-of-scope',
      'unknown-member',
      'unknown-operation',
      'unsupported',
      'invalid-operation',
      'invalid-operation',
      'request-required',
    ])
    expect([w.ports.calls, valueOf(await w.services.manage.history(ASKER, w.id, 1, 10))]).toEqual([
      [],
      [],
    ])
  })

  it('does an outside effect once per request key: asked again it answers what the first call came to, and another intent is a conflict', async () => {
    const w = await setup()
    const first = valueOf(await w.run('drafts.send', { path: 'poster.md' }, 'k1'))
    w.ports.live.add('call-1')
    const again = valueOf(await w.run('drafts.send', { path: 'poster.md' }, 'k1'))
    expect([first.call, again]).toEqual([
      'call-1',
      { call: 'call-1', result: { outcomeOf: 'call-1', ended: false }, recalled: true },
    ])
    expect(codeOf(await w.run('drafts.send', { path: 'other.md' }, 'k1'))).toBe('request-conflict')
    expect(w.ports.calls).toHaveLength(1)
  })

  it('keeps an outcome that is not known as not known, and a call the tool refused as not made', async () => {
    const w = await setup()
    w.ports.answerCalls(() => ({ kind: 'unknown', call: null }))
    expect(await w.run('drafts.send', { path: 'a' }, 'k1')).toEqual({ kind: 'unknown' })
    w.ports.answerCalls(null)
    expect(await w.run('drafts.send', { path: 'a' }, 'k1')).toEqual({ kind: 'unknown' })
    expect(w.ports.calls).toHaveLength(1)
    w.ports.answerCalls(() => ({ kind: 'refused', reason: 'the person said no' }))
    expect(await w.run('drafts.send', { path: 'b' }, 'k2')).toMatchObject({
      refusal: { code: 'refused-by-tool', reason: 'the person said no' },
    })
    expect(codeOf(await w.run('drafts.send', { path: 'b' }, 'k2'))).toBe('not-made')
    w.ports.answerCalls(() => {
      throw new Error('the wire broke')
    })
    expect(await w.run('drafts.write', { path: 'c' })).toEqual({ kind: 'unknown' })
    expect(valueOf(await w.services.close.impact(ASKER, w.id, 'release')).impact.unsettled).toEqual(
      ['operation #2', 'operation #5'],
    )
  })

  it('notes a call as soon as the tool names it, once, so a call whose end is not known is still found (806)', async () => {
    const w = await setup()
    w.ports.answerCalls(async (_call, id, accepted) => {
      await accepted?.(id)
      return { kind: 'unknown', call: null }
    })
    expect(await w.run('drafts.send', { path: 'a' }, 'k1')).toEqual({ kind: 'unknown' })
    w.ports.answerCalls(async (_call, id, accepted) => {
      await accepted?.(id)
      return { kind: 'called', call: id, result: null }
    })
    expect(valueOf(await w.run('drafts.send', { path: 'b' }, 'k2')).call).toBe('call-2')
    const notes = valueOf(await w.services.manage.history(ASKER, w.id, 1, 10))
      .map(entry => entry.what)
      .filter(what => what.kind === 'call')
    expect(notes).toEqual([
      { kind: 'call', of: 2, call: 'call-1' },
      { kind: 'call', of: 4, call: 'call-2' },
    ])
  })

  it('does nothing through a released DRB, nor through an inner one that was released', async () => {
    const w = await setup()
    const basis = valueOf(await w.services.close.impact(ASKER, w.inside, 'release')).basis
    valueOf(await w.services.close.release(ASKER, PERSON, w.inside, basis))
    expect(codeOf(await w.run('more/notes.search', { path: 'x' }))).toBe('unknown-member')
    const outer = valueOf(await w.services.close.impact(ASKER, w.id, 'release')).basis
    valueOf(await w.services.close.release(ASKER, PERSON, w.id, outer))
    expect(codeOf(await w.run('drafts.write', { path: 'a' }))).toBe('released')
    expect(w.ports.calls).toEqual([])
  })
})

describe('using, handing over and ending a DRB', () => {
  it('hands the consumer the request key of each use and leave, the same key again on a resend', async () => {
    const w = world()
    const id = await w.make('Spring', [])
    w.ports.answers.select = { kind: 'unknown' }
    expect(await w.services.use.use(ASKER, AGENT, 'session-1', id, 'u1')).toEqual({
      kind: 'unknown',
    })
    w.ports.answers.select = { kind: 'done' }
    valueOf(await w.services.use.use(ASKER, AGENT, 'session-1', id, 'u1'))
    valueOf(await w.services.use.leave(ASKER, AGENT, 'session-1', 'l1'))
    expect(w.ports.selecting).toEqual([
      { by: 'agent', consumer: 'session-1', to: { kind: 'drb', drb: id }, request: 'u1' },
      { by: 'agent', consumer: 'session-1', to: { kind: 'drb', drb: id }, request: 'u1' },
      { by: 'agent', consumer: 'session-1', to: { kind: 'emptied' }, request: 'l1' },
    ])
  })

  it('asks the consumer to select it and records who began and stopped using it; a consumer that refuses changes nothing', async () => {
    const w = world()
    const id = await w.make('Spring', [])
    valueOf(await w.services.use.use(ASKER, AGENT, 'session-1', id, 'u1'))
    expect(w.ports.selected.get('session-1')).toBe(id)
    w.ports.answers.select = { kind: 'refused', reason: 'the session is archived' }
    expect(await w.services.use.use(ASKER, PERSON, 'session-2', id, 'u2')).toMatchObject({
      refusal: { code: 'refused-by-consumer', reason: 'the session is archived' },
    })
    w.ports.answers.select = { kind: 'done' }
    expect(valueOf(await w.services.use.leave(ASKER, AGENT, 'session-1', 'l1'))).toEqual({
      changed: true,
      left: id,
    })
    expect(valueOf(await w.services.use.leave(ASKER, AGENT, 'session-1', 'l2'))).toEqual({
      changed: false,
      left: null,
    })
    expect(
      valueOf(await w.services.manage.history(ASKER, id, 1, 10)).map(entry => entry.what),
    ).toEqual([
      { kind: 'used', consumer: 'session-1' },
      { kind: 'left', consumer: 'session-1' },
    ])
  })

  it('hands over to the consumer named and to no other, and subscribes only one whose selection reaches it', async () => {
    const w = world()
    const id = await w.make('Spring', [])
    const input = { drb: id, to: 'session-2', request: 'h1', words: 'please go on' }
    w.ports.answers.hand = { kind: 'refused', reason: 'it cannot take over' }
    expect(codeOf(await w.services.use.handoff(ASKER, PERSON, input))).toBe('refused-by-consumer')
    w.ports.answers.hand = { kind: 'done' }
    valueOf(await w.services.use.handoff(ASKER, PERSON, input))
    expect(w.ports.handed).toEqual([
      { to: 'session-2', input: 'h1', words: `接手 DRB ${id}：please go on` },
    ])
    expect(await w.services.use.subscribe(ASKER, follow('session-1', id))).toEqual({
      kind: 'refused',
      refusal: {
        code: 'out-of-reach',
        reason: 'what this consumer selected does not reach this DRB',
        next: 'use it, or a DRB that has it as a member, first',
      },
    })
    expect(w.ports.subscribed.get(id)).toBeUndefined()
    valueOf(await w.services.use.use(ASKER, AGENT, 'session-1', id, 'u1'))
    valueOf(await w.services.use.subscribe(ASKER, follow('session-1', id)))
    expect([...(w.ports.subscribed.get(id) ?? [])]).toEqual(['session-1'])
    w.ports.without('subscriptions', 'handoffs')
    expect(await w.services.use.subscribe(ASKER, follow('session-1', id))).toEqual({
      kind: 'basis-unavailable',
      reason: 'nothing adapts the port "subscriptions" of DRB now',
    })
    expect((await w.services.use.handoff(ASKER, PERSON, input)).kind).toBe('basis-unavailable')
  })

  it('takes every change of what a consumer reaches in one place: subscriptions out of reach end, who left and who came is noted once', async () => {
    const w = world()
    const leaf = await w.make('Leaf', [])
    const outer = await w.make('Outer', [['leaf', inner(leaf)]])
    const other = await w.make('Other', [])
    const by = { kind: 'system', component: 'session' } as const
    valueOf(await w.services.use.use(ASKER, AGENT, 'session-1', outer, 'u1'))
    valueOf(await w.services.use.subscribe(ASKER, follow('session-1', leaf)))
    valueOf(await w.services.use.subscribe(ASKER, follow('session-1', outer)))
    const following = async () => {
      await w.drain()
      const read = await w.store.following(TENANT)
      if (read.kind !== 'read') throw new Error('not read')
      return [
        read.value.intents.map(each => each.drb),
        w.ports.subscribed.get(leaf),
        w.ports.subscribed.get(outer),
      ]
    }
    valueOf(await w.services.use.moved(ASKER, by, 'session-1', outer))
    expect(await following()).toEqual([
      [leaf, outer],
      new Set(['session-1']),
      new Set(['session-1']),
    ])
    const held = await w.store.get(ASKER.tenant, outer)
    const member = held.kind === 'read' ? held.value?.definition.members[0]?.id : undefined
    valueOf(await w.services.manage.adjust(ASKER, PERSON, outer, 1, { remove: [member!] }))
    expect(await following()).toEqual([[outer], new Set(), new Set(['session-1'])])
    valueOf(await w.services.use.moved(ASKER, by, 'session-1', null))
    expect(await following()).toEqual([[], new Set(), new Set()])
    expect(other).not.toBe(outer)
    const noted = async (id: DrbId) =>
      valueOf(await w.services.manage.history(ASKER, id, 1, 10)).map(e => [e.by, e.what])
    expect([await noted(outer), await noted(leaf)]).toEqual([
      [
        [by, { kind: 'used', consumer: 'session-1' }],
        [PERSON, { kind: 'adjusted', revision: 2 }],
        [by, { kind: 'left', consumer: 'session-1' }],
      ],
      [],
    ])
  })

  it('marks a quick change from A to B to C by state: told twice or late, each begins and stops once', async () => {
    const w = world()
    const [a, b, c] = [await w.make('A', []), await w.make('B', []), await w.make('C', [])]
    const by = { kind: 'system', component: 'session' } as const
    valueOf(await w.services.use.use(ASKER, AGENT, 'session-1', a, 'u1'))
    const told = [b, c, c, c].map(to => w.services.use.moved(ASKER, by, 'session-1', to))
    expect((await Promise.all(told)).map(each => each.kind)).toEqual([
      'done',
      'done',
      'done',
      'done',
    ])
    const marks = async (id: DrbId) =>
      valueOf(await w.services.manage.history(ASKER, id, 1, 10)).map(e => e.what.kind)
    expect([await marks(a), await marks(b), await marks(c)]).toEqual([
      ['used', 'left'],
      ['used', 'left'],
      ['used'],
    ])
  })

  it('makes up in the idle pass what a session side never told: who uses what by the consumers port, the record brought to it once', async () => {
    const w = world()
    const [a, b, c] = [await w.make('A', []), await w.make('B', []), await w.make('C', [])]
    valueOf(await w.services.use.use(ASKER, AGENT, 'session-1', a, 'u1'))
    valueOf(await w.services.use.use(ASKER, PERSON, 'session-3', c, 'u3'))
    valueOf(await w.services.use.subscribe(ASKER, follow('session-1', a)))
    w.ports.follow(async () => undefined)
    w.ports.selected.set('session-1', b)
    w.ports.selected.set('session-2', c)
    w.ports.selected.set('session-3', null)
    const sweep = { kind: 'system', component: 'drb.idle-check' } as const
    const passes = [await w.services.close.idle(ASKER, sweep)]
    const users = async (id: DrbId) =>
      valueOf(await w.services.manage.history(ASKER, id, 1, 10)).map(e => [
        e.by.kind,
        e.what.kind,
        (e.what as { consumer: string }).consumer,
      ])
    const after = [await users(a), await users(b), await users(c)]
    passes.push(await w.services.close.idle(ASKER, sweep))
    await w.drain()
    expect([passes, after, await users(a), w.ports.subscribed.get(a)]).toEqual([
      [0, 1].map(() => ({
        kind: 'done',
        value: { slept: [], woke: [], released: [], unread: [], due: null, asleep: 0 },
      })),
      [
        [
          ['system', 'used', 'session-1'],
          ['system', 'left', 'session-1'],
        ],
        [['system', 'used', 'session-1']],
        [
          ['system', 'used', 'session-3'],
          ['system', 'used', 'session-2'],
          ['system', 'left', 'session-3'],
        ],
      ],
      after[0],
      new Set(),
    ])
  })

  it('asks whether the named consumer can take over before handing, and records one handoff per request key', async () => {
    const w = world()
    const id = await w.make('Spring', [])
    const input = { drb: id, to: 'session-2', request: 'h1', words: 'please go on' }
    w.ports.answers.able = { kind: 'refused', reason: 'the session is archived' }
    expect(await w.services.use.handoff(ASKER, PERSON, input)).toMatchObject({
      refusal: { code: 'refused-by-consumer', reason: 'the session is archived' },
    })
    expect(w.ports.handed).toEqual([])
    w.ports.answers.able = { kind: 'done' }
    valueOf(await w.services.use.handoff(ASKER, PERSON, input))
    valueOf(await w.services.use.handoff(ASKER, PERSON, input))
    valueOf(await w.services.use.handoff(ASKER, PERSON, { ...input, to: 'session-3' }))
    expect(
      valueOf(await w.services.manage.history(ASKER, id, 1, 10)).map(entry => entry.what),
    ).toEqual([
      { kind: 'handoff', to: 'session-2', input: 'h1' },
      { kind: 'handoff', to: 'session-3', input: 'h1' },
    ])
  })

  it('gives no impact and closes nothing while one of the four ports cannot be read', async () => {
    const cases = [
      ['consumers', 'using'],
      ['subscriptions', 'of'],
      ['schedules', 'intending'],
      ['programCalls', 'unsettled'],
    ] as const
    for (const [name, method] of cases) {
      const w = world()
      const id = await w.make('book', [['drafts', dir('/drafts')]])
      valueOf(
        await w.services.operate.do(ASKER, AGENT, {
          drb: id,
          operation: 'drafts.write',
          input: { path: 'a' },
          request: null,
        }),
      )
      const port = w.ports.ports()[name] as unknown as Record<string, unknown>
      port[method] = async () => ({ kind: 'unavailable', reason: `${name} is down` })
      const down = { kind: 'basis-unavailable', reason: `${name} is down` }
      expect(await w.services.close.impact(ASKER, id, 'release'), name).toEqual(down)
      expect(await w.services.close.release(ASKER, PERSON, id, 'any'), name).toEqual(down)
      expect(valueOf(await w.services.manage.show(ASKER, id)).drb.life.state, name).toBe('open')
    }
  })

  it('refuses an actor that is no person and no agent of a session, at every entry that records one, and stores nothing', async () => {
    const w = world()
    const id = await w.make('book', [['drafts', dir('/drafts')]])
    const bad = { kind: 'person', principal: { id: 'p1' } } as never
    const refusedAs = async (outcome: Promise<Outcome<unknown>>) => codeOf(await outcome)
    const { manage, use, operate, close } = w.services
    const input = { title: 'x', purpose: '', scope: '', members: [], request: 'r-bad' }
    expect(await refusedAs(manage.create(ASKER, bad, input))).toBe('invalid-actor')
    expect(await refusedAs(use.use(ASKER, bad, 'session-1', id, 'u1'))).toBe('invalid-actor')
    expect(await refusedAs(use.leave(ASKER, bad, 'session-1', 'l1'))).toBe('invalid-actor')
    const doing = { drb: id, operation: 'drafts.write', input: { path: 'a' }, request: null }
    expect(await refusedAs(operate.do(ASKER, bad, doing))).toBe('invalid-actor')
    expect(await refusedAs(close.release(ASKER, bad, id, 'any'))).toBe('invalid-actor')
    expect(await refusedAs(close.sleep(ASKER, bad, id))).toBe('invalid-actor')
    const listed = valueOf(await manage.list(ASKER, { state: 'open', text: '', limit: 10 }))
    expect(listed.drbs.map(each => each.id)).toEqual([id])
    expect(w.ports.calls).toEqual([])
  })

  it('counts a session that selected an outer DRB among the users of the inner ones it reaches, and not past one that is released', async () => {
    const w = world()
    const inside = await w.make('inside', [['drafts', dir('/drafts')]])
    const middle = await w.make('middle', [['inside', inner(inside)]])
    const outer = await w.make('outer', [['middle', inner(middle)]])
    const apart = await w.make('apart', [['notes', dir('/notes')]])
    w.ports.selected.set('session-outer', outer).set('session-inside', inside)
    w.ports.selected.set('session-apart', apart)
    const users = async (id: typeof inside) =>
      valueOf(await w.services.close.impact(ASKER, id, 'release')).impact.users
    expect(await users(inside)).toEqual(['session-outer', 'session-inside'])
    expect(await users(middle)).toEqual(['session-outer'])
    expect(await users(apart)).toEqual(['session-apart'])
    const shown = valueOf(await w.services.manage.show(ASKER, inside))
    expect(shown.users).toEqual({
      kind: 'read',
      value: [
        { ref: 'session-outer', idleSince: null },
        { ref: 'session-inside', idleSince: null },
      ],
    })
    const basis = valueOf(await w.services.close.impact(ASKER, middle, 'release')).basis
    valueOf(await w.services.close.release(ASKER, PERSON, middle, basis))
    expect(await users(inside)).toEqual(['session-inside'])
  })

  it('reads the impact with a basis that does not depend on the order of what was read, and releases only on the basis that holds now', async () => {
    const w = world()
    const id = await w.make('Spring', [
      ['drafts', dir('/drafts')],
      ['slow', dir('/stuck/x')],
    ])
    w.ports.selected.set('session-2', id).set('session-1', id)
    w.ports.subscribed.set(id, new Set(['session-1']))
    w.ports.scheduled.set(id, ['schedule-7'])
    valueOf(
      await w.services.operate.do(ASKER, AGENT, {
        drb: id,
        operation: 'drafts.write',
        input: { path: 'a' },
        request: null,
      }),
    )
    w.ports.live.add('call-1')
    const impact = valueOf(await w.services.close.impact(ASKER, id, 'release'))
    expect(impact.impact).toEqual({
      users: ['session-2', 'session-1'],
      subscribers: ['session-1'],
      schedules: ['schedule-7'],
      unsettled: ['call-1'],
    })
    w.ports.selected.delete('session-2')
    w.ports.selected.set('session-2', id)
    expect(valueOf(await w.services.close.impact(ASKER, id, 'release')).basis).toBe(impact.basis)
    expect(valueOf(await w.services.close.impact(ASKER, id, 'delete')).basis).not.toBe(impact.basis)
    w.ports.selected.set('session-3', id)
    const changed = await w.services.close.release(ASKER, PERSON, id, impact.basis)
    expect(changed).toMatchObject({
      refusal: { code: 'impact-changed', detail: { basis: expect.stringMatching(/^sha256:/u) } },
    })
    const basis = valueOf(await w.services.close.impact(ASKER, id, 'release')).basis
    const released = valueOf(await w.services.close.release(ASKER, PERSON, id, basis))
    expect([released.drb.life.state, released.pending]).toEqual(['released', ['slow']])
    expect(
      valueOf(await w.services.manage.history(ASKER, id, 3, 10)).map(entry => entry.what),
    ).toEqual([
      { kind: 'unsettled-at-release', call: 'call-1' },
      { kind: 'released', revision: 1 },
    ])
    const view = valueOf(await w.services.manage.show(ASKER, id))
    expect([
      view.standing,
      view.members,
      view.pending.map(each => [each.member, each.event, each.reason]),
    ]).toEqual(['released', null, [[m(2), 'release', 'still busy']]])
    expect(codeOf(await w.services.close.release(ASKER, PERSON, id, basis))).toBe(
      'already-released',
    )
    expect(codeOf(await w.services.close.impact(ASKER, id, 'release'))).toBe('already-released')
    expect(codeOf(await w.services.use.use(ASKER, AGENT, 'session-9', id, 'u9'))).toBe('released')
  })

  it('deletes only what is of the DRB itself, a DRB in use with what a release takes, and then it is not found', async () => {
    const w = world()
    const id = await w.make('Spring', [['drafts', dir('/drafts')]])
    expect(codeOf(await w.services.close.delete(ASKER, PERSON, id, 'not the basis'))).toBe(
      'impact-changed',
    )
    const basis = valueOf(await w.services.close.impact(ASKER, id, 'delete')).basis
    const deleted = valueOf(await w.services.close.delete(ASKER, PERSON, id, basis))
    expect([deleted.drb.life.state, deleted.pending]).toEqual(['deleted', []])
    expect(codeOf(await w.services.manage.show(ASKER, id))).toBe('not-found')
    expect(codeOf(await w.services.manage.history(ASKER, id, 0, 10))).toBe('not-found')
    expect(codeOf(await w.services.close.delete(ASKER, PERSON, id, basis))).toBe('already-deleted')
    const kept = await w.make('Kept', [])
    valueOf(
      await w.services.close.release(
        ASKER,
        PERSON,
        kept,
        valueOf(await w.services.close.impact(ASKER, kept, 'release')).basis,
      ),
    )
    expect(valueOf(await w.services.close.delete(ASKER, PERSON, kept, '')).drb.life.state).toBe(
      'deleted',
    )
  })

  it('does not say a commit happened when it is not known, nor that it did not', async () => {
    const w = world()
    const id = await w.make('Spring', [])
    w.store.failNext('unknown')
    expect(await w.services.manage.adjust(ASKER, PERSON, id, 1, { title: 'x' })).toEqual({
      kind: 'unknown',
    })
    w.store.failNext('rolled-back')
    expect(await w.services.manage.adjust(ASKER, PERSON, id, 2, { title: 'y' })).toEqual({
      kind: 'basis-unavailable',
      reason: 'the DRB storage did not commit',
    })
  })

  it('lets a DRB sleep and wake, and its members finish what that asks', async () => {
    const w = world()
    const id = await w.make('Spring', [
      ['slow', dir('/stuck/x')],
      ['drafts', dir('/drafts')],
    ])
    const slept = valueOf(await w.services.close.sleep(ASKER, PERSON, id))
    expect([slept.drb.life, slept.pending]).toEqual([
      { state: 'open', sleep: 'sleeping' },
      ['slow'],
    ])
    expect(valueOf(await w.services.close.sleep(ASKER, PERSON, id)).pending).toEqual([])
    expect(valueOf(await w.services.close.wake(ASKER, PERSON, id)).drb.life).toEqual({
      state: 'open',
      sleep: 'awake',
    })
  })

  it('says how a DRB stands from its own row: awake, asleep, released, deleted, or never there', async () => {
    const w = world()
    const id = await w.make('Spring', [['drafts', dir('/drafts')]])
    const standing = async () => valueOf(await w.services.use.standing(ASKER, id))
    const seen = [await standing()]
    valueOf(await w.services.close.sleep(ASKER, PERSON, id))
    seen.push(await standing())
    const basis = valueOf(await w.services.close.impact(ASKER, id, 'release')).basis
    valueOf(await w.services.close.release(ASKER, PERSON, id, basis))
    seen.push(await standing())
    valueOf(await w.services.close.delete(ASKER, PERSON, id, 'any'))
    seen.push(await standing())
    seen.push(valueOf(await w.services.use.standing(ASKER, 'drb_nevernever' as DrbId)))
    seen.push(valueOf(await w.services.use.standing(OTHER, id)))
    expect(seen).toEqual(['awake', 'sleeping', 'released', 'deleted', 'absent', 'absent'])
  })

  it('says it cannot tell how a DRB stands while its row cannot be read, not that it is not there', async () => {
    const w = world()
    const id = await w.make('Spring', [['drafts', dir('/drafts')]])
    w.store.unreadable(true)
    expect((await w.services.use.standing(ASKER, id)).kind).toBe('basis-unavailable')
  })
})

describe('what a session that selected a DRB gets', () => {
  it('takes the roots and the sources of every member it reaches, once each in member order, and names the members that could not be read', async () => {
    const w = world()
    const inside = await w.make('inner', [
      ['notes', dir('/notes')],
      ['again', dir('/materials')],
    ])
    const id = await w.make('Spring', [
      ['materials', dir('/materials')],
      ['more', inner(inside)],
      ['odd', { kind: 'broken', identity: 'b' }],
    ])
    expect(valueOf(await w.services.selection.of(ASKER, id))).toEqual({
      state: 'usable',
      revision: 1,
      roots: [
        { ...at('/materials'), from: [m(1)] },
        { ...at('/notes'), from: [m(2), m(1)] },
      ],
      layer: [
        { key: 'guidance:/materials', source: '/materials', from: [m(1)] },
        { key: 'guidance:/notes', source: '/notes', from: [m(2), m(1)] },
      ],
      members: [
        placed([m(1)], id, 'materials', '/materials'),
        placed([m(2), m(1)], inside, 'notes', '/notes'),
        placed([m(2), m(2)], inside, 'again', '/materials'),
        {
          from: [m(3)],
          within: id,
          ref: { kind: 'broken', identity: 'b' },
          role: role('odd'),
          gave: { state: 'unread', reason: 'the resource kind "broken" did not answer: boom' },
        },
      ],
    })
    const basis = valueOf(await w.services.close.impact(ASKER, id, 'release')).basis
    valueOf(await w.services.close.release(ASKER, PERSON, id, basis))
    expect(valueOf(await w.services.selection.of(ASKER, id))).toEqual({
      state: 'unusable',
      reason: 'this DRB was released: nothing is done through it any more',
    })
    expect(valueOf(await w.services.selection.of(OTHER, id))).toEqual({
      state: 'unusable',
      reason: 'no such DRB',
    })
  })
})

describe('what a turn adopts from a DRB under a key', () => {
  /** A directory kind that counts what it is asked to contribute, and fails while told to. */
  function counted() {
    const base = directoryKind()
    const state = { asked: 0, failing: false }
    const kind: ResourceKind = {
      ...base,
      contributes: (ref, asker) => {
        state.asked += 1
        return state.failing ? Promise.reject(new Error('away')) : base.contributes(ref, asker)
      },
    }
    return { kind, state }
  }

  it('records it once: the same key answers what it recorded without asking a member, another key asks again', async () => {
    const c = counted()
    const w = world([], { kinds: { counted: c.kind } })
    const id = await w.make('Spring', [['notes', { kind: 'counted', identity: '/notes' }]])
    const first = valueOf(await w.services.selection.adopt(ASKER, id, 'run-1'))
    const { members, ...given } = valueOf(await w.services.selection.of(ASKER, id)) as Extract<
      Selection,
      { state: 'usable' }
    >
    expect(first).toEqual({ ...given, lacking: [] })
    expect(members.map(member => member.gave.state)).toEqual(['given'])
    expect(first).toMatchObject({ state: 'usable', revision: 1, layer: [{ from: [m(1)] }] })
    const asked = c.state.asked
    expect(valueOf(await w.services.selection.adopt(ASKER, id, 'run-1'))).toEqual(first)
    expect(valueOf(await w.services.selection.adopted(ASKER, 'run-1'))).toEqual(first)
    expect(c.state.asked).toBe(asked)
    valueOf(await w.services.selection.adopt(ASKER, id, 'run-2'))
    expect(c.state.asked).toBe(asked + 1)
    expect(valueOf(await w.services.selection.adopted(ASKER, 'run-3'))).toBeNull()
    expect(valueOf(await w.services.selection.adopted(OTHER, 'run-1'))).toBeNull()
  })

  it('refuses a key to another DRB, and keeps what the key recorded', async () => {
    const w = world()
    const a = await w.make('A', [['notes', dir('/notes')]])
    const b = await w.make('B', [['drafts', dir('/drafts')]])
    const recorded = valueOf(await w.services.selection.adopt(ASKER, a, 'run-1'))
    expect(codeOf(await w.services.selection.adopt(ASKER, b, 'run-1'))).toBe('key-taken')
    expect(valueOf(await w.services.selection.adopted(ASKER, 'run-1'))).toEqual(recorded)
  })

  it('records what the others gave while one does not answer, and which it was; the same key keeps that, and the next key asks it again', async () => {
    const c = counted()
    const w = world([], { kinds: { counted: c.kind } })
    const id = await w.make('Spring', [
      ['notes', dir('/notes')],
      ['slow', { kind: 'counted', identity: '/slow' }],
    ])
    c.state.failing = true
    const without = valueOf(await w.services.selection.adopt(ASKER, id, 'run-1'))
    expect(without).toMatchObject({
      state: 'usable',
      layer: [{ from: [m(1)] }],
      lacking: [{ from: [m(2)], name: 'slow', reason: expect.stringContaining('away') }],
    })
    c.state.failing = false
    expect(valueOf(await w.services.selection.adopt(ASKER, id, 'run-1'))).toEqual(without)
    expect(valueOf(await w.services.selection.adopt(ASKER, id, 'run-2'))).toMatchObject({
      layer: [{ from: [m(1)] }, { from: [m(2)] }],
      lacking: [],
    })
    expect(valueOf(await w.services.selection.adopted(ASKER, 'run-1'))).toEqual(without)
  })

  it('records nothing for a DRB not in use, and drops what keys recorded once the DRB is deleted', async () => {
    const w = world()
    const id = await w.make('Spring', [['notes', dir('/notes')]])
    valueOf(await w.services.selection.adopt(ASKER, id, 'run-1'))
    const gone = await w.make('Gone', [['drafts', dir('/drafts')]])
    const basis = valueOf(await w.services.close.impact(ASKER, gone, 'release')).basis
    valueOf(await w.services.close.release(ASKER, PERSON, gone, basis))
    expect(valueOf(await w.services.selection.adopt(ASKER, gone, 'run-2'))).toMatchObject({
      state: 'unusable',
    })
    expect(valueOf(await w.services.selection.adopted(ASKER, 'run-2'))).toBeNull()
    const removal = valueOf(await w.services.close.impact(ASKER, id, 'delete')).basis
    valueOf(await w.services.close.delete(ASKER, PERSON, id, removal))
    expect(valueOf(await w.services.selection.adopted(ASKER, 'run-1'))).toBeNull()
  })

  it('answers unknown when the commit is not known, and basis unavailable when the record cannot be read', async () => {
    const w = world()
    const id = await w.make('Spring', [['notes', dir('/notes')]])
    w.store.failNext('unknown')
    expect(await w.services.selection.adopt(ASKER, id, 'run-1')).toEqual({ kind: 'unknown' })
    w.store.unreadable(true)
    expect(codeOf(await w.services.selection.adopted(ASKER, 'run-1'))).toBe('basis-unavailable')
    expect(codeOf(await w.services.selection.adopt(ASKER, id, 'run-1'))).toBe('basis-unavailable')
  })
})

describe('一种资源答得出话、但答得不合声明时，只有那一样成员受影响', () => {
  it('这份 DRB 照答，别的成员照常，坏的那一样标成不可用并带原因', async () => {
    const w = world([], { kinds: { unfit: unfitKind } })
    const id = await w.make('Spring', [
      ['materials', dir('/materials')],
      ['odd', { kind: 'unfit', identity: 'u' }],
    ])
    const view = valueOf(await w.services.manage.show(ASKER, id))
    expect(view.standing, 'the whole DRB still answers').toBe('awake')
    const [materials, odd] = view.members ?? []
    expect(materials?.resolved.state, 'the other member is untouched').toBe('found')
    expect(materials?.operations).toEqual([
      expect.objectContaining({ name: 'search' }),
      expect.objectContaining({ name: 'write' }),
      expect.objectContaining({ name: 'send' }),
    ])
    expect(odd?.availability, 'the one that answered wrongly').toMatchObject({
      state: 'basis-unavailable',
    })
    expect(JSON.stringify(odd?.availability)).toContain('unfit')
    expect(odd?.operations).toMatchObject({ unsupported: expect.stringContaining('unfit') })
  })
})
