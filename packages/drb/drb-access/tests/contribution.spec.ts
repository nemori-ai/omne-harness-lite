import { describe, expect, it } from 'vitest'
import { SESSION_SIDE, storeOnlyFor } from '@omne-harness/drb/testing'
import type { DrbId, TenantId } from '@omne-harness/drb-contract'
import { drbProtocol } from '@omne-harness/drb-protocol'
import { CUT, OTHER, PERSON, TENANT, dir, role, world, type Name } from './fixtures/world.ts'

const at = (minute: number) => `2026-11-30T10:${String(minute).padStart(2, '0')}:00.000Z`
const person = { kind: 'person', principal: PERSON }
const ON_PLACE = {
  tenant: TENANT,
  session: 'session-2',
  controlId: 'c1',
  seen: { kind: 'none', emptied: false },
  what: dir('/drafts'),
}
const SAMPLES: Readonly<Record<Name, (drb: string) => unknown>> = {
  list: () => ({ tenant: TENANT, state: 'open', text: '', limit: 10 }),
  show: drb => ({ tenant: TENANT, drb }),
  history: drb => ({ tenant: TENANT, drb, after: 0, limit: 10 }),
  create: () => ({ tenant: TENANT, title: 't', purpose: '', scope: '', members: [], request: 'x' }),
  derive: drb => ({
    tenant: TENANT,
    title: 't',
    purpose: '',
    scope: '',
    request: 'd',
    from: drb,
    keep: [],
    reference: false,
    add: [],
  }),
  adjust: drb => ({ tenant: TENANT, drb, expected: 1, change: { title: 'Summer' } }),
  use: drb => ({ tenant: TENANT, drb, session: 'session-2', controlId: 'c1' }),
  leave: () => ({ tenant: TENANT, session: 'session-2', controlId: 'c1' }),
  subscribe: drb => ({ tenant: TENANT, drb, consumer: 'session-2', filter: null }),
  unsubscribe: drb => ({ tenant: TENANT, drb, consumer: 'session-2' }),
  follow: drb => ({ tenant: TENANT, drb }),
  unfollow: drb => ({ tenant: TENANT, drb }),
  handoff: drb => ({ tenant: TENANT, drb, to: 'session-2', request: 'h1', words: 'go on' }),
  note: drb => ({ tenant: TENANT, drb, member: null, words: 'the 12th', request: null }),
  do: drb => ({
    tenant: TENANT,
    drb,
    operation: 'drafts.write',
    input: { path: 'a.md' },
    request: null,
  }),
  impact: drb => ({ tenant: TENANT, drb, action: 'release' }),
  release: drb => ({ tenant: TENANT, drb, basis: 'b' }),
  attached: () => ({ tenant: TENANT, session: 'session-2' }),
  attach: () => ({ ...ON_PLACE, readonly: false }),
  replace: () => ({ ...ON_PLACE, readonly: false }),
  'set-read-only': () => ({ ...ON_PLACE, readonly: true }),
  detach: () => ON_PLACE,
  'make-main': () => ON_PLACE,
  'for-new-session': () => ({
    tenant: TENANT,
    createCallId: 'c',
    places: [{ what: dir('/drafts'), readonly: false }],
  }),
  name: () => ({
    tenant: TENANT,
    session: 'session-2',
    controlId: 'c1',
    revision: 1,
    title: 'Site',
  }),
  delete: drb => ({ tenant: TENANT, drb, basis: 'b' }),
}
const NAMES = Object.keys(drbProtocol.operations) as Name[]
const READS = NAMES.filter(name => drbProtocol.operations[name].effect === 'read')

describe('steps one to three, for every operation', () => {
  it.each(NAMES)(
    '%s: a login refused is denied, one not known is an unavailable basis',
    async name => {
      const w = world()
      const drb = await w.make()
      for (const [login, outcome] of [
        ['denied', 'denied'],
        ['basis-unavailable', 'basis-unavailable'],
        ['throws', 'basis-unavailable'],
      ] as const) {
        w.state.login = login
        expect(await w.call(name, SAMPLES[name](drb))).toEqual({ outcome })
      }
      expect(w.state.logins.every(tenant => tenant === TENANT)).toBe(true)
    },
  )

  it.each(NAMES)('%s: without the services of DRB the basis is unavailable', async name => {
    const w = world()
    const drb = await w.make()
    w.state.faces = undefined
    expect(await w.call(name, SAMPLES[name](drb))).toEqual({ outcome: 'basis-unavailable' })
  })

  it.each(NAMES)(
    '%s: a service that throws is unavailable for a read, unknown for a commit',
    async name => {
      const w = world()
      const drb = await w.make()
      const boom = () => Promise.reject(new Error('boom'))
      const broken = new Proxy({}, { get: () => boom })
      w.state.faces = {
        manage: broken,
        use: broken,
        operate: broken,
        close: broken,
        attached: broken,
      } as never
      expect(await w.call(name, SAMPLES[name](drb))).toEqual({
        outcome: READS.includes(name) ? 'basis-unavailable' : 'unknown',
      })
    },
  )
})

describe('managing, through the real services', () => {
  it('creates as the person, recalls the same request as no change, and lists and shows it', async () => {
    const w = world()
    const body = {
      tenant: TENANT,
      title: 'Spring',
      purpose: 'the campaign',
      scope: 'this year',
      members: [
        { ref: dir('/drafts'), role: role('drafts') },
        { ref: dir('/offline/x'), role: role('archive') },
      ],
      request: 'r1',
      sleep: { kind: 'idle', afterMinutes: 30 },
    }
    const made = await w.call('create', body)
    expect([made.outcome, made.body.drb.createdBy, made.body.drb.definition.sleep]).toEqual([
      'succeeded',
      person,
      { kind: 'idle', afterMinutes: 30 },
    ])
    expect(made.body.members.map((each: any) => each.availability)).toEqual([
      { state: 'ready' },
      { state: 'unavailable', reason: 'the disk is away' },
    ])
    expect(await w.call('create', body)).toEqual({ outcome: 'no-change', body: made.body })
    const listed = await w.call('list', {
      tenant: TENANT,
      state: 'open',
      text: 'spring',
      limit: 10,
    })
    expect(listed).toEqual({
      outcome: 'succeeded',
      body: { drbs: [made.body.drb], more: false, unnamed: 0 },
    })
    const first = await w.call('list', { tenant: TENANT, state: 'open', text: '', limit: 1 })
    expect([first.body.drbs.length, first.body.more]).toEqual([1, false])
    const shown = await w.call('show', { tenant: TENANT, drb: made.body.drb.id })
    expect([shown.outcome, shown.body.standing, shown.body.aggregate]).toEqual([
      'succeeded',
      'awake',
      { ready: 1, notReady: 1, unknown: 0 },
    ])
    expect(shown.body.recent).toEqual([
      { seq: 1, at: at(1), by: person, what: { kind: 'created', revision: 1 } },
    ])
  })

  it('leaves out those only for one session and says how many; asked for, one is shown by its roles and for whom it is', async () => {
    const w = world()
    const members = [
      { ref: dir('/site'), role: role('site') },
      { ref: dir('/docs'), role: role('docs') },
    ]
    await storeOnlyFor(w.store, TENANT as TenantId, 'drb_onlyforone' as DrbId, 'session-1', members)
    const body = { tenant: TENANT, state: 'open', text: '', limit: 10 }
    expect((await w.call('list', body)).body).toEqual({ drbs: [], more: false, unnamed: 1 })
    const all = (await w.call('list', { ...body, unnamed: true })).body
    expect([all.unnamed, all.drbs.map((each: any) => each.definition)]).toEqual([
      0,
      [expect.objectContaining({ title: 'site、docs', onlyFor: 'session-1' })],
    ])
  })

  it('carries what a member last was, how its changes are subscribed to and whether it is watched; a kind of revision 2 carries none', async () => {
    const w = world()
    const feed = (identity: string) => ({ ref: { kind: 'feed', identity }, role: role(identity) })
    const body = {
      tenant: TENANT,
      title: 'Feeds',
      purpose: '',
      scope: '',
      members: [feed('live'), feed('cut'), feed('plain')],
      request: 'feeds',
    }
    const made = await w.call('create', body)
    const told = made.body.members.map((each: any) => [each.availability, each.changes])
    const legacy = (identity: string) => ({
      state: 'observable',
      source: 'feed.items',
      filter: { feed: identity },
    })
    const subscriptions = (identity: string) => [
      { type: 'item.added', scope: { kind: 'subject', equals: identity } },
      { type: 'item.removed', filter: { tag: { in: ['a', 'b'] } } },
    ]
    expect(told).toEqual([
      [
        { state: 'ready' },
        {
          ...legacy('live'),
          subscriptions: subscriptions('live'),
          standing: { state: 'watching' },
        },
      ],
      [
        { state: 'basis-unavailable', reason: 'cut off', lastKnown: { state: 'ready', at: CUT } },
        {
          ...legacy('cut'),
          subscriptions: subscriptions('cut'),
          standing: { state: 'interrupted', since: CUT, reason: 'cut off' },
        },
      ],
      [{ state: 'ready' }, legacy('plain')],
    ])
  })

  it('answers not found for the DRB of another tenant, and for one that is not there', async () => {
    const w = world()
    const drb = await w.make('Theirs', OTHER)
    for (const sample of [
      { tenant: TENANT, drb },
      { tenant: TENANT, drb: 'drb_99999999' },
    ]) {
      const shown = await w.call('show', sample)
      expect([shown.outcome, shown.body.code]).toEqual(['not-found', 'not-found'])
    }
    expect((await w.call('show', { tenant: OTHER, drb })).outcome).toBe('succeeded')
  })

  it('adjusts on the expected revision and refuses a stale one with the revision now', async () => {
    const w = world()
    const drb = await w.make()
    const adjusted = await w.call('adjust', {
      tenant: TENANT,
      drb,
      expected: 1,
      change: { title: 'Summer', add: [{ ref: dir('/assets'), role: role('assets') }] },
    })
    expect([adjusted.outcome, adjusted.body.drb.definition.revision, adjusted.body.added]).toEqual([
      'succeeded',
      2,
      ['m2'],
    ])
    const stale = await w.call('adjust', { tenant: TENANT, drb, expected: 1, change: {} })
    expect([stale.outcome, stale.body.code]).toEqual(['invalid', 'stale-revision'])
    const one = await w.call('history', { tenant: TENANT, drb, after: 0, limit: 1 })
    expect([one.body.entries.map((each: any) => each.seq), one.body.more]).toEqual([[1], true])
    const rest = await w.call('history', { tenant: TENANT, drb, after: 1, limit: 1 })
    expect([rest.body.entries.map((each: any) => each.seq), rest.body.more]).toEqual([[2], false])
    const shown = await w.call('show', { tenant: TENANT, drb })
    expect(shown.body.recorded).toBe(2)
  })

  it('derives a new one from it and reads the record after a sequence number', async () => {
    const w = world()
    const drb = await w.make()
    const derived = await w.call('derive', {
      tenant: TENANT,
      title: 'Autumn',
      purpose: '',
      scope: '',
      request: 'd1',
      from: drb,
      keep: [{ member: 'm1' }],
      reference: false,
      add: [],
    })
    expect([
      derived.outcome,
      derived.body.drb.derivedFrom,
      derived.body.drb.definition.members.map((each: any) => each.ref),
    ]).toEqual(['succeeded', { drb, revision: 1 }, [dir('/drafts')]])
    expect(await w.call('history', { tenant: TENANT, drb, after: 1, limit: 10 })).toEqual({
      outcome: 'succeeded',
      body: { entries: [], more: false },
    })
  })
})

describe('a DRB the idle check put to sleep, read by a person', () => {
  it('shows it asleep, and its record says the system slept it, without waking it', async () => {
    const w = world()
    const drb = await w.make()
    const system = { kind: 'system', component: 'drb.idle-check' } as const
    const asker = { tenant: TENANT as never, principal: PERSON }
    expect((await w.services.close.sleep(asker, system, drb as never)).kind).toEqual('done')
    const shown = await w.call('show', { tenant: TENANT, drb })
    const record = await w.call('history', { tenant: TENANT, drb, after: 1, limit: 10 })
    expect([
      shown.outcome,
      shown.body.standing,
      record.body.entries.map((each: any) => [each.by, each.what.kind]),
    ]).toEqual(['succeeded', 'sleeping', [[system, 'slept']]])
  })

  it('carries what a waking found of each member apart from the entries, in show and in the history read by kind', async () => {
    const w = world()
    const drb = await w.make()
    const asker = { tenant: TENANT as never, principal: PERSON }
    expect((await w.services.close.sleep(asker, person as never, drb as never)).kind).toEqual(
      'done',
    )
    expect((await w.services.close.wake(asker, person as never, drb as never)).kind).toEqual('done')
    const members = [
      {
        member: 'm1',
        role: 'drafts',
        verified: false,
        note: 'its kind does not say whether it checked',
      },
    ]
    const shown = await w.call('show', { tenant: TENANT, drb })
    const woke = await w.call('history', {
      tenant: TENANT,
      drb,
      after: 0,
      limit: 10,
      kinds: ['woke'],
    })
    const slept = await w.call('history', {
      tenant: TENANT,
      drb,
      after: 0,
      limit: 10,
      kinds: ['slept'],
    })
    const wakes = [{ seq: 4, at: at(6), by: person, members }]
    expect([
      shown.body.recent.map((each: any) => each.what.kind),
      shown.body.wakes,
      woke.body,
      slept.body.wakes,
    ]).toEqual([
      ['created', 'slept', 'woke'],
      wakes,
      {
        entries: [{ seq: 3, at: at(4), by: person, what: { kind: 'woke', revision: 1 } }],
        wakes,
        more: false,
      },
      undefined,
    ])
  })
})

describe('using, through the real services', () => {
  it('asks the named session to use it and to leave, and records the person', async () => {
    const w = world()
    const drb = await w.make()
    expect(
      await w.call('use', { tenant: TENANT, drb, session: 'session-2', controlId: 'c1' }),
    ).toEqual({
      outcome: 'succeeded',
      body: {},
    })
    expect(w.ports.selected.get('session-2')).toBe(drb)
    expect(w.ports.selecting).toEqual([
      { by: 'person', consumer: 'session-2', to: { kind: 'drb', drb }, request: 'c1' },
    ])
    expect(
      await w.call('leave', { tenant: TENANT, session: 'session-2', controlId: 'c2' }),
    ).toEqual({
      outcome: 'succeeded',
      body: { left: drb },
    })
    const record = await w.call('history', { tenant: TENANT, drb, after: 1, limit: 10 })
    expect(record.body.entries.map((each: any) => [each.by, each.what])).toEqual([
      [SESSION_SIDE, { kind: 'used', consumer: 'session-2' }],
      [SESSION_SIDE, { kind: 'left', consumer: 'session-2' }],
    ])
    expect(w.ports.selecting.at(-1)).toEqual({
      by: 'person',
      consumer: 'session-2',
      to: { kind: 'emptied' },
      request: 'c2',
    })
  })

  it('answers a session that refuses as invalid, and the port that is not there as unavailable', async () => {
    const w = world()
    const drb = await w.make()
    w.ports.answers.select = { kind: 'refused', reason: 'archived' }
    const refused = await w.call('use', {
      tenant: TENANT,
      drb,
      session: 'session-2',
      controlId: 'c1',
    })
    expect(refused).toEqual({
      outcome: 'invalid',
      body: { code: 'refused-by-consumer', reason: 'archived', next: 'show says how it stands' },
    })
    w.ports.without('consumers')
    expect(
      await w.call('use', { tenant: TENANT, drb, session: 'session-2', controlId: 'c1' }),
    ).toEqual({
      outcome: 'basis-unavailable',
    })
  })

  it('the person who asks follows the DRB and ends it; the view lists who follows what', async () => {
    const w = world()
    const drb = await w.make()
    const body = { tenant: TENANT, drb }
    const follows = async () => (await w.call('show', body)).body.follows
    expect(await follows()).toEqual([])
    expect(await w.call('follow', body)).toEqual({
      outcome: 'succeeded',
      body: { following: 1, waiting: [] },
    })
    expect(await follows()).toEqual([
      { recipient: { kind: 'person' }, member: null, level: 'weak' },
    ])
    const one = await w.call('follow', { ...body, member: 'drafts' })
    expect([one.outcome, one.body.code]).toEqual(['invalid', 'query-only'])
    expect(await w.call('unfollow', body)).toEqual({
      outcome: 'succeeded',
      body: { following: 0, waiting: [] },
    })
    expect(await follows()).toEqual([])
  })

  it('subscribes and unsubscribes a consumer, and hands over to a named session', async () => {
    const w = world()
    const drb = await w.make()
    const sample = { tenant: TENANT, drb, consumer: 'session-2', filter: null }
    w.ports.selected.set('session-2', drb as never)
    expect(await w.call('subscribe', { ...sample, filter: { member: 'm1' } })).toEqual({
      outcome: 'invalid',
      body: {
        code: 'invalid-request',
        reason: 'a DRB is followed as a whole or by one member: it takes no filter',
        next: 'name the member to follow one member',
      },
    })
    expect(await w.call('subscribe', sample)).toEqual({
      outcome: 'succeeded',
      body: { following: 1, waiting: [] },
    })
    expect([...(w.ports.subscribed.get(drb as never) ?? [])]).toEqual(['session-2'])
    const one = await w.call('subscribe', { ...sample, member: 'drafts' })
    expect([one.outcome, one.body.code, one.body.reason]).toEqual([
      'invalid',
      'query-only',
      'its changes can only be read: search reads it again',
    ])
    expect(await w.call('unsubscribe', { tenant: TENANT, drb, consumer: 'session-2' })).toEqual({
      outcome: 'succeeded',
      body: { following: 0, waiting: [] },
    })
    expect([...(w.ports.subscribed.get(drb as never) ?? [])]).toEqual([])
    const handed = await w.call('handoff', {
      tenant: TENANT,
      drb,
      to: 'session-2',
      request: 'h1',
      words: 'go on',
    })
    expect([handed.outcome, w.ports.handed]).toEqual([
      'succeeded',
      [{ to: 'session-2', input: 'h1', words: `接手 DRB ${drb}：go on` }],
    ])
    const ended = { kind: 'ended', outcome: 'completed', run: 'run-4' } as const
    w.ports.fates.set('session-2/h1', { kind: 'read', value: ended })
    const what = { kind: 'handoff', to: 'session-2', input: 'h1' }
    const byKind = { tenant: TENANT, drb, after: 0, limit: 10, kinds: ['handoff'] }
    const read = await w.call('history', byKind)
    const shown = await w.call('show', { tenant: TENANT, drb })
    expect([
      read.body.entries.map((each: any) => [each.what, each.fate]),
      shown.body.handoffs.map((each: any) => [each.what, each.fate]),
      shown.body.recent.filter((each: any) => 'fate' in each).length,
    ]).toEqual([[[what, ended]], [[what, ended]], 1])
  })
})

describe('leaving a remark, through the real services', () => {
  it('records it once under a request key, names a member as do names it, and refuses one that is not there', async () => {
    const w = world()
    const drb = await w.make()
    const said = { tenant: TENANT, drb, member: 'drafts', words: 'too dark', request: 'n1' }
    const first = await w.call('note', said)
    const again = await w.call('note', said)
    const missing = await w.call('note', { ...said, member: 'nowhere', request: 'n2' })
    const record = await w.call('history', {
      tenant: TENANT,
      drb,
      after: 0,
      limit: 10,
      kinds: ['note'],
    })
    expect([
      first.outcome,
      [again.outcome, again.body.seq === first.body.seq],
      [missing.outcome, missing.body.code],
      [
        record.body.entries,
        record.body.notes.map((each: any) => [each.by, each.words, each.member.length]),
      ],
    ]).toEqual([
      'succeeded',
      ['no-change', true],
      ['invalid', 'unknown-member'],
      [[], [[person, 'too dark', 1]]],
    ])
  })
})

describe('working through it, through the real services', () => {
  const doing = (drb: string, more: object = {}) => ({
    tenant: TENANT,
    drb,
    operation: 'drafts.write',
    input: { path: 'a.md' },
    request: null,
    ...more,
  })

  it('calls the target tool once in the name of the person and answers the call', async () => {
    const w = world()
    const drb = await w.make()
    expect(await w.call('do', doing(drb))).toEqual({
      outcome: 'succeeded',
      body: {
        call: 'call-1',
        result: { did: 'write', args: { path: '/drafts/a.md' } },
      },
    })
    expect(w.ports.calls.map(each => [each.asker.principal, each.target])).toEqual([
      [PERSON, { tool: 'Files', command: 'write' }],
    ])
    const record = await w.call('history', { tenant: TENANT, drb, after: 1, limit: 10 })
    expect(record.body.entries.map((each: any) => [each.by, each.what.kind])).toEqual([
      [person, 'operation'],
      [person, 'call'],
    ])
  })

  it('recalls the same request key as no change, refuses out of scope, and answers unknown as unknown', async () => {
    const w = world()
    const drb = await w.make()
    const send = doing(drb, { operation: 'drafts.send', request: 'k1' })
    expect((await w.call('do', send)).outcome).toBe('succeeded')
    expect((await w.call('do', send)).outcome).toBe('no-change')
    expect(w.ports.calls).toHaveLength(1)
    const out = await w.call('do', doing(drb, { input: { path: '../x' } }))
    expect([out.outcome, out.body.code]).toEqual(['invalid', 'out-of-scope'])
    w.ports.answerCalls(() => ({ kind: 'unknown', call: 'call-9' }))
    expect(await w.call('do', doing(drb))).toEqual({ outcome: 'unknown' })
    w.ports.without('programCalls')
    expect(await w.call('do', doing(drb))).toEqual({ outcome: 'basis-unavailable' })
  })
})

describe('closing, through the real services', () => {
  it('releases on the basis of the impact, and on an old basis answers the new one', async () => {
    const w = world()
    const drb = await w.make()
    const impact = await w.call('impact', { tenant: TENANT, drb, action: 'release' })
    expect([impact.outcome, impact.body.action, impact.body.impact]).toEqual([
      'succeeded',
      'release',
      { users: [], subscribers: [], schedules: [], unsettled: [] },
    ])
    await w.call('use', { tenant: TENANT, drb, session: 'session-2', controlId: 'c1' })
    const stale = await w.call('release', { tenant: TENANT, drb, basis: impact.body.basis })
    const again = await w.call('impact', { tenant: TENANT, drb, action: 'release' })
    expect([stale.outcome, stale.body.code, stale.body.detail]).toEqual([
      'invalid',
      'impact-changed',
      { basis: again.body.basis },
    ])
    const released = await w.call('release', { tenant: TENANT, drb, basis: again.body.basis })
    expect([released.outcome, released.body.drb.life]).toEqual([
      'succeeded',
      { state: 'released', at: at(5), by: person },
    ])
  })

  it('deletes a released one on its basis, after which it is not found', async () => {
    const w = world()
    const drb = await w.make()
    const release = await w.call('impact', { tenant: TENANT, drb, action: 'release' })
    await w.call('release', { tenant: TENANT, drb, basis: release.body.basis })
    const impact = await w.call('impact', { tenant: TENANT, drb, action: 'delete' })
    expect(
      (await w.call('delete', { tenant: TENANT, drb, basis: impact.body.basis })).outcome,
    ).toBe('succeeded')
    expect((await w.call('show', { tenant: TENANT, drb })).outcome).toBe('not-found')
  })
})
