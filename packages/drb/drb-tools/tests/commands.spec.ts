import { describe, expect, it } from 'vitest'
import { directoryKind, storeOnlyFor } from '@omne-harness/drb/testing'
import type { DrbId, DrbServices } from '@omne-harness/drb-contract'
import { SESSION, TENANT, caller, dir, domain, member, type Domain } from './world.ts'

const FIRST = 'drb_00000001'
const ONLY = 'drb_onlyforone' as DrbId
const NOT_FOUND = 'refused not-found: no such DRB. Next: find lists the DRBs of this tenant.'
const NO_CONSUMERS = 'cannot be answered now: nothing adapts the port "consumers" of DRB now'
const drafts = member('files', dir('/drafts'))

/** A domain with one DRB of one directory, made by the caller; `use` makes its session use it. */
async function oneDrb(use = false) {
  const d = domain()
  const a = caller(d)
  const id = await a.make('poster', [drafts], use ? { use: true } : {})
  return { d, a, id }
}

describe('show', () => {
  it('is not permitted when the call is not the agent of a session, and unavailable when that cannot be told', async () => {
    const denied = caller(domain(), { caller: async () => ({ kind: 'denied' }) })
    expect(await denied.failure('show')).toEqual({
      kind: 'unsupported',
      reason: 'this call does not act as the agent of a session of this tenant',
    })
    const unknown = caller(domain(), {
      caller: async () => ({ kind: 'unavailable', reason: 'the verifier is away' }),
    })
    expect(await unknown.failure('leave')).toEqual({
      kind: 'unavailable',
      operation: 'DRB.leave',
      reason: 'cannot be answered now: the verifier is away',
    })
  })

  it('without drb tells that the session uses none, and how to get one', async () => {
    expect(await caller(domain()).ok('show')).toEqual({
      head: 'done DRB show',
      value: {
        drb: null,
        next: 'this session uses no DRB: give drb, find one and use it, or attach something with create',
      },
    })
  })

  it('without drb shows the DRB the session uses, with what each member can do', async () => {
    const { a, id } = await oneDrb(true)
    const { value } = await a.ok('show')
    expect(value.drb).toBe(id)
    expect(value.state).toBe('awake')
    expect(value.users).toEqual([{ ref: SESSION, idleSince: null }])
    expect(value.members.map((each: any) => each.operations.map((op: any) => op.name))).toEqual([
      ['search', 'write', 'send'],
    ])
    expect(await a.ok('show', { drb: id })).toEqual({ head: 'done DRB show', value })
  })

  it('answers a DRB that is not there as a refusal the model reads', async () => {
    expect(await caller(domain()).failure('show', { drb: FIRST })).toEqual({
      kind: 'invalid',
      reason: NOT_FOUND,
    })
  })

  it('answers unavailable when the selection of the session cannot be read', async () => {
    const a = caller(domain(), {
      selected: async () => ({ kind: 'unavailable', reason: 'the session log is away' }),
    })
    expect(await a.failure('show')).toEqual({
      kind: 'unavailable',
      operation: 'DRB.show',
      reason: 'cannot be answered now: the session log is away',
    })
  })

  it('answers unavailable when the DRB services are not there', async () => {
    const a = caller(domain(), { services: () => undefined })
    expect(await a.failure('show', { drb: FIRST })).toEqual({
      kind: 'unavailable',
      operation: 'DRB.show',
      reason: 'cannot be answered now: the DRB services are not available now',
    })
  })
})

describe('do', () => {
  it('does an operation of a member of the DRB the session uses, through the target tool', async () => {
    const { d, a } = await oneDrb(true)
    expect(await a.ok('do', { operation: 'files.write', input: { path: 'a.md' } })).toEqual({
      head: 'done DRB do',
      value: {
        call: 'call-1',
        result: { did: 'write', args: { path: '/drafts/a.md' } },
        recalled: false,
      },
    })
    expect(d.ports.calls.map(({ target, args }) => ({ target, args }))).toEqual([
      { target: { tool: 'Files', command: 'write' }, args: { path: '/drafts/a.md' } },
    ])
  })

  it('reaches a member of a nested DRB by <member>/<member>.<operation>', async () => {
    const d = domain()
    const a = caller(d)
    const inner = await a.make('inner', [drafts])
    const outer = await a.make('outer', [member('box', { kind: 'drb', identity: inner })])
    await a.ok('do', { drb: outer, operation: 'box/files.search', input: { path: 'x' } })
    expect(d.ports.calls.map(({ target, args }) => ({ target, args }))).toEqual([
      { target: { tool: 'Files', command: 'find' }, args: { path: '/drafts/x' } },
    ])
  })

  it('refuses an outside effect without a request, and sends nothing', async () => {
    const { d, a } = await oneDrb(true)
    expect(await a.failure('do', { operation: 'files.send', input: { path: 'a' } })).toEqual({
      kind: 'invalid',
      reason:
        'refused request-required: this operation has an effect outside: it takes a request key. Next: give request: your own id of this one act, the same again when you ask what became of it.',
    })
    expect(d.ports.calls).toEqual([])
  })

  it('answers unknown when the call may have been made, and the same request recalls it without sending again', async () => {
    const { d, a } = await oneDrb(true)
    d.ports.answerCalls((_call, id) => ({ kind: 'unknown', call: id }))
    const send = { operation: 'files.send', input: { path: 'a' }, request: 'r1' }
    const failure = await a.failure('do', send)
    expect(failure).toMatchObject({ kind: 'unknown', operation: 'DRB.do' })
    expect(failure.reason).toContain('the same operation with the same request recalls that call')
    expect(await a.ok('do', send)).toEqual({
      head: 'done DRB do',
      value: { call: 'call-1', result: { outcomeOf: 'call-1', ended: true }, recalled: true },
    })
    expect(d.ports.calls).toHaveLength(1)
  })

  it('answers unavailable when nothing makes program calls now', async () => {
    const { d, a } = await oneDrb(true)
    d.ports.without('programCalls')
    expect(await a.failure('do', { operation: 'files.write', input: { path: 'a' } })).toEqual({
      kind: 'unavailable',
      operation: 'DRB.do',
      reason: 'cannot be answered now: nothing adapts the port "program-calls" of DRB now',
    })
  })

  it('fails and says how to get a DRB when neither the call nor the session names one', async () => {
    const failure = await caller(domain()).failure('do', { operation: 'files.write' })
    expect(failure).toEqual({
      kind: 'invalid',
      reason:
        'this session uses no DRB: give drb, find one and use it, or attach something with create',
    })
  })
})

describe('find', () => {
  it('finds the DRBs of the tenant by state', async () => {
    const { a, id } = await oneDrb()
    expect(await a.ok('find')).toEqual({
      head: 'done DRB find',
      value: {
        drbs: [
          {
            drb: id,
            title: 'poster',
            purpose: 'for poster',
            scope: '',
            revision: 1,
            state: 'open',
          },
        ],
        more: false,
      },
    })
    expect(await a.ok('find', { state: 'released' })).toEqual({
      head: 'done DRB find',
      value: { drbs: [], more: false },
    })
  })

  it('leaves out those only for one session and says how many, and shows them by their roles when asked', async () => {
    const { d, a, id } = await oneDrb()
    const part = (name: string) => ({ ref: dir(`/${name}`), role: { name, purpose: '' } })
    const members = [part('files'), part('notes')]
    await storeOnlyFor(d.store, TENANT, ONLY, 'session-9', members)
    const found = async (params: object) => {
      const { drbs, ...rest } = (await a.ok('find', params)).value as {
        drbs: { drb: string; title: string; onlyFor?: string }[]
      }
      return { drbs: drbs.map(each => [each.drb, each.title, each.onlyFor]), ...rest }
    }
    expect(await found({})).toEqual({ drbs: [[id, 'poster', undefined]], more: false, unnamed: 1 })
    expect(await found({ unnamed: true, text: 'notes' })).toEqual({
      drbs: [[ONLY, 'files、notes', 'session-9']],
      more: false,
    })
  })

  it('answers unavailable when the storage cannot be read', async () => {
    const { d, a } = await oneDrb()
    d.store.unreadable(true)
    expect(await a.failure('find')).toMatchObject({
      kind: 'unavailable',
      reason: 'cannot be answered now: the DRB storage cannot be read now',
    })
  })
})

describe('create', () => {
  it('with use makes the DRB and this session uses it; the same request recalls it', async () => {
    const d = domain()
    const a = caller(d)
    const input = { title: 'poster', purpose: 'p', scope: '', members: [drafts], request: 'k1' }
    const made = await a.ok('create', { ...input, use: true })
    expect(made.value).toMatchObject({ drb: FIRST, revision: 1, recalled: false, used: true })
    expect(d.ports.selected.get(SESSION)).toBe(FIRST)
    expect((await a.ok('create', input)).value).toMatchObject({ drb: FIRST, recalled: true })
  })

  it('tells a use the session refused as it is, and the DRB stays made', async () => {
    const d = domain()
    d.ports.answers.select = { kind: 'refused', reason: 'this session is archived' }
    const made = await caller(d).ok('create', {
      title: 'poster',
      purpose: 'p',
      scope: '',
      members: [drafts],
      request: 'k1',
      use: true,
    })
    expect(made.value).toMatchObject({
      drb: FIRST,
      used: 'refused refused-by-consumer: this session is archived. Next: show says how it stands.',
    })
  })

  it('refuses a member the caller cannot see', async () => {
    const failure = await caller(domain()).failure('create', {
      title: 'poster',
      purpose: 'p',
      scope: '',
      members: [member('secret', dir('/hidden'))],
      request: 'k1',
    })
    expect(failure.reason).toMatch(/^refused member-not-found: member 1 "secret"/)
  })

  it('answers unknown when the commit is not known, and says the same request recalls it', async () => {
    const d = domain()
    d.store.failNext('unknown')
    const failure = await caller(d).failure('create', {
      title: 'poster',
      purpose: 'p',
      scope: '',
      members: [drafts],
      request: 'k1',
    })
    expect(failure).toMatchObject({ kind: 'unknown', operation: 'DRB.create' })
    expect(failure.reason).toContain('same request recalls it')
  })
})

describe('use and leave', () => {
  it('asks the session to change its selection under the key of this call', async () => {
    const { d, a, id } = await oneDrb()
    await a.ok('use', { drb: id })
    await a.ok('leave')
    await caller(d, { call: 'call-2' }).ok('create', {
      title: 'two',
      purpose: '',
      scope: '',
      members: [],
      request: 'k2',
      use: true,
    })
    expect(d.ports.selecting).toEqual([
      { by: 'agent', consumer: SESSION, to: { kind: 'drb', drb: id }, request: 'call-of-agent' },
      { by: 'agent', consumer: SESSION, to: { kind: 'emptied' }, request: 'call-of-agent' },
      {
        by: 'agent',
        consumer: SESSION,
        to: { kind: 'drb', drb: 'drb_00000002' },
        request: 'call-2',
      },
    ])
  })

  it('use makes this session use the DRB, leave stops it', async () => {
    const { d, a, id } = await oneDrb()
    expect(await a.ok('use', { drb: id })).toMatchObject({
      head: 'done DRB use',
      value: { using: id },
    })
    expect(d.ports.selected.get(SESSION)).toBe(id)
    const left = await a.ok('leave')
    expect(left).toMatchObject({ head: 'done DRB leave', value: { left: id } })
    expect((left.value as { now: string }).now).toContain('files are out of reach')
    expect(d.ports.selected.get(SESSION)).toBe(null)
    expect(await a.ok('leave')).toEqual({ head: 'done DRB leave', value: { left: null } })
  })

  it('tells the model as it is when the session refuses the use', async () => {
    const { d, a, id } = await oneDrb()
    d.ports.answers.select = { kind: 'refused', reason: 'this session is archived' }
    expect(await a.failure('use', { drb: id })).toEqual({
      kind: 'invalid',
      reason:
        'refused refused-by-consumer: this session is archived. Next: show says how it stands.',
    })
  })

  it('answers unavailable when the session port is not there', async () => {
    const { d, a, id } = await oneDrb()
    d.ports.without('consumers')
    expect(await a.failure('use', { drb: id })).toMatchObject({ reason: NO_CONSUMERS })
    expect(await a.failure('leave')).toMatchObject({ kind: 'unavailable', reason: NO_CONSUMERS })
  })

  it('refuses to use a DRB that is not there', async () => {
    expect(await caller(domain()).failure('use', { drb: FIRST })).toEqual({
      kind: 'invalid',
      reason: NOT_FOUND,
    })
  })
})

describe('adjust', () => {
  it('changes the DRB at the revision read, and the revision goes up by one', async () => {
    const { a, id } = await oneDrb()
    const adjusted = await a.ok('adjust', {
      drb: id,
      revision: 1,
      title: 'final poster',
      add: [{ ...member('done', dir('/done')), at: 0 }],
      roles: [{ member: 'm1', role: { name: 'drafts', purpose: 'the drafts' } }],
    })
    expect(adjusted.value).toMatchObject({
      drb: id,
      title: 'final poster',
      revision: 2,
      added: ['m2'],
    })
    const shown = await a.ok('show', { drb: id })
    expect(shown.value.members.map((each: any) => each.role.name)).toEqual(['done', 'drafts'])
  })

  it('refuses a stale revision and gives the current one', async () => {
    const { a, id } = await oneDrb()
    await a.ok('adjust', { drb: id, revision: 1, title: 'two' })
    expect(await a.failure('adjust', { drb: id, revision: 1, title: 'three' })).toEqual({
      kind: 'invalid',
      reason:
        'refused stale-revision: this DRB is at revision 2. Next: show reads it again. Detail: {"current":2}',
    })
  })

  it('answers unavailable when the storage cannot be read', async () => {
    const { d, a, id } = await oneDrb()
    d.store.unreadable(true)
    expect(await a.failure('adjust', { drb: id, revision: 1 })).toMatchObject({
      kind: 'unavailable',
    })
  })
})

describe('subscribe and unsubscribe', () => {
  it('show tells who follows the DRB and which member while someone does, and leaves the word out when nobody does', async () => {
    const { a, id } = await oneDrb(true)
    expect('follows' in (await a.ok('show')).value).toBe(false)
    await a.ok('subscribe')
    expect((await a.ok('show')).value.follows).toEqual([
      { recipient: { kind: 'session', consumer: SESSION }, member: null, level: 'weak' },
    ])
    expect((await a.ok('show')).value.drb).toBe(id)
  })

  it('subscribe takes the level: strong reaches the session at once, and asking again changes the one it has', async () => {
    const { a } = await oneDrb(true)
    await a.ok('subscribe', { level: 'strong' })
    expect((await a.ok('show')).value.follows).toEqual([
      { recipient: { kind: 'session', consumer: SESSION }, member: null, level: 'strong' },
    ])
    await a.ok('subscribe', { level: 'weak' })
    expect((await a.ok('show')).value.follows).toEqual([
      { recipient: { kind: 'session', consumer: SESSION }, member: null, level: 'weak' },
    ])
  })

  it('following one member answers what it brings: the source and the subscriptions, as show lists them', async () => {
    const changes = {
      state: 'observable',
      source: 'mcp.mail',
      filter: { thread: 't-42' },
      subscriptions: [
        { type: 'reply.received', scope: { kind: 'all' }, filter: { thread: { equals: 't-42' } } },
      ],
    } as const
    const d = domain({ mail: { ...directoryKind(), changes: async () => changes } })
    const a = caller(d)
    const thread = member('thread', { kind: 'mail', identity: 'mail' })
    const id = await a.make('poster', [drafts, thread], { use: true })
    expect((await a.ok('subscribe', { member: 'thread', level: 'strong' })).value).toEqual({
      subscribed: id,
      member: 'thread',
      level: 'strong',
      brings: changes,
      following: 1,
      waiting: [],
    })
    expect((await a.ok('subscribe')).value).toEqual({ subscribed: id, following: 2, waiting: [] })
  })

  it('reads what a member brings only after that member was followed, and the follow is done whatever that read answers', async () => {
    const changes = {
      state: 'observable',
      source: 'mcp.mail',
      filter: null,
      subscriptions: [{ type: 'reply.received', scope: { kind: 'all' }, filter: {} }],
    } as const
    const d = domain({ mail: { ...directoryKind(), changes: async () => changes } })
    const thread = member('thread', { kind: 'mail', identity: 'mail' })
    const id = await caller(d).make('poster', [drafts, thread], { use: true })
    const real = await d.services.manage.show(
      { tenant: 'tenant-1' as never, principal: 'principal-1' },
      id as never,
    )
    if (real.kind !== 'done') throw new Error(JSON.stringify(real))
    /** The services with `show` counted, and answered by `answer` when one is given. */
    const watching = (of: Domain, answer?: () => unknown) => {
      const seen = { shows: 0, follows: [] as string[][] }
      const services = {
        ...of.services,
        manage: {
          ...of.services.manage,
          show: async (...args: Parameters<DrbServices['manage']['show']>) => {
            seen.shows += 1
            return answer === undefined ? of.services.manage.show(...args) : answer()
          },
        },
        use: {
          ...of.services.use,
          subscribe: async (...args: Parameters<DrbServices['use']['subscribe']>) => {
            seen.follows.push(Object.keys(args[1]))
            return of.services.use.subscribe(...args)
          },
        },
      } as unknown as DrbServices
      return { seen, a: caller(of, { services: () => services }) }
    }
    const plain = watching(d)
    await plain.a.ok('subscribe')
    await plain.a.failure('subscribe', { member: 'files' })
    expect(plain.seen).toEqual({
      shows: 0,
      follows: [
        ['recipient', 'drb', 'member'],
        ['recipient', 'drb', 'member'],
      ],
    })
    const followed = { subscribed: id, member: 'thread', following: 1, waiting: [] }
    for (const answer of [
      () => ({ kind: 'basis-unavailable', reason: 'the store is away' }),
      () => Promise.reject(new Error('boom')),
      () => ({ kind: 'done', value: { ...real.value, members: null } }),
      () => ({ kind: 'done', value: { ...real.value, members: [] } }),
    ]) {
      const blind = watching(d, answer)
      expect((await blind.a.ok('subscribe', { member: 'thread' })).value).toEqual(followed)
      expect(blind.seen.shows).toBe(1)
    }
  })

  it('follow the DRB the session uses', async () => {
    const { d, a, id } = await oneDrb(true)
    expect(await a.ok('subscribe')).toEqual({
      head: 'done DRB subscribe',
      value: { subscribed: id, following: 1, waiting: [] },
    })
    expect([...(d.ports.subscribed.get(id) ?? [])]).toEqual([SESSION])
    expect(await a.ok('unsubscribe')).toEqual({
      head: 'done DRB unsubscribe',
      value: { unsubscribed: id },
    })
    expect([...(d.ports.subscribed.get(id) ?? [])]).toEqual([])
  })

  it('say what does not stand yet, with what the notifications answered', async () => {
    const { d, a, id } = await oneDrb(true)
    d.ports.answers.subscribe = { kind: 'refused', reason: 'not-subscribable' }
    expect((await a.ok('subscribe')).value).toEqual({
      subscribed: id,
      following: 0,
      waiting: [`session:${SESSION} ${id}: not-subscribable`],
    })
  })

  it('follow one member alone, and refuse one that can only be read saying how', async () => {
    const { d, a } = await oneDrb(true)
    expect((await a.failure('subscribe', { member: 'files' })).reason).toBe(
      'refused query-only: its changes can only be read: search reads it again. Next: read it again when you need it.',
    )
    expect((await a.failure('subscribe', { member: 'nobody' })).reason).toBe(
      'refused member-not-found: no member "nobody". Next: show lists the members; name one by its id or its role.',
    )
    expect(d.ports.writes).toEqual([])
  })

  it('answer unavailable to following while nothing adapts the subscriptions', async () => {
    const { d, a } = await oneDrb(true)
    d.ports.without('subscriptions')
    const reason = 'cannot be answered now: nothing adapts the port "subscriptions" of DRB now'
    expect(await a.failure('subscribe')).toMatchObject({ kind: 'unavailable', reason })
  })
})

describe('handoff', () => {
  const handing = { to: 'session-2', message: 'go on with the poster', request: 'h1' }

  it('hands work to the named session', async () => {
    const { d, a, id } = await oneDrb(true)
    expect(await a.ok('handoff', handing)).toEqual({
      head: 'done DRB handoff',
      value: { drb: id, handedTo: 'session-2' },
    })
    expect(d.ports.handed).toEqual([
      { to: 'session-2', input: 'h1', words: `接手 DRB ${id}：go on with the poster` },
    ])
  })

  it('is refused when that session cannot take it, and is given to no other', async () => {
    const { d, a } = await oneDrb(true)
    d.ports.answers.hand = { kind: 'refused', reason: 'session-2 is archived' }
    expect((await a.failure('handoff', handing)).reason).toBe(
      'refused refused-by-consumer: session-2 is archived. Next: show says how it stands.',
    )
    expect(d.ports.handed).toEqual([])
  })

  it('answers unavailable while nothing adapts the handoffs', async () => {
    const { d, a } = await oneDrb(true)
    d.ports.without('handoffs')
    expect(await a.failure('handoff', handing)).toMatchObject({ kind: 'unavailable' })
  })

  it('show and history say where the handoff went, as the session side answers now; history reads by kind', async () => {
    const { d, a } = await oneDrb(true)
    await a.ok('handoff', handing)
    const working = { kind: 'working', run: 'run-3' } as const
    d.ports.fates.set('session-2/h1', { kind: 'read', value: working })
    const shown = (await a.ok('show')).value
    const read = (await a.ok('history', { kinds: ['handoff'] })).value.records
    const what = { kind: 'handoff', to: 'session-2', input: 'h1' }
    expect([
      shown.handoffs.map((each: any) => [each.what, each.fate]),
      shown.recent.filter((each: any) => 'fate' in each).length,
      read.map((each: any) => [each.what, each.fate]),
    ]).toEqual([[[what, working]], 1, [[what, working]]])
    expect((await a.failure('history', { kinds: ['handover'] })).kind).toBe('invalid')
  })
})

describe('note', () => {
  it('leaves a remark on the DRB this session uses or on one member, once under a request key, and hands nothing to any session', async () => {
    const { d, a, id } = await oneDrb(true)
    const whole = await a.ok('note', { message: 'the date is the 12th' })
    const first = await a.ok('note', { message: 'too dark', member: 'files', request: 'n1' })
    const again = await a.ok('note', { message: 'too dark', member: 'files', request: 'n1' })
    const said = (await a.ok('history', { kinds: ['note'] })).value.records
    expect([
      whole.head,
      whole.value.drb,
      [first.value.recalled, again.value.recalled, again.value.noted === first.value.noted],
      said.map((each: any) => [each.what.words, each.what.member?.length ?? null]),
      d.ports.handed,
    ]).toEqual([
      'done DRB note',
      id,
      [false, true, true],
      [
        ['the date is the 12th', null],
        ['too dark', 1],
      ],
      [],
    ])
  })

  it('refuses a member that is not there and says how a member is named', async () => {
    const { a } = await oneDrb(true)
    expect((await a.failure('note', { message: 'x', member: 'nowhere' })).reason).toBe(
      'refused unknown-member: no member "nowhere". Next: show lists the members; a member is named as do names it.',
    )
  })
})

describe('history', () => {
  it('reads what was done with the DRB, the operation and the call it led to', async () => {
    const { a, id } = await oneDrb(true)
    await a.ok('do', { operation: 'files.write', input: { path: 'a' } })
    const { value } = await a.ok('history')
    expect(value.drb).toBe(id)
    expect(value.records.map((each: any) => each.what.kind)).toEqual([
      'created',
      'used',
      'operation',
      'call',
    ])
    expect(value.records.at(-1).what).toEqual({ kind: 'call', of: 3, call: 'call-1' })
    expect(value.records[0].by).toEqual({ kind: 'agent', principal: 'agent-1', consumer: SESSION })
    expect((await a.ok('history', { after: value.after })).value.records).toEqual([])
  })

  it('refuses a DRB that is not there, and answers unavailable when the storage cannot be read', async () => {
    const d = domain()
    expect(await caller(d).failure('history', { drb: FIRST })).toEqual({
      kind: 'invalid',
      reason: NOT_FOUND,
    })
    d.store.unreadable(true)
    expect(await caller(d).failure('history', { drb: FIRST })).toMatchObject({
      kind: 'unavailable',
    })
  })
})

describe('impact, release and delete', () => {
  it('release takes effect on the basis impact gave', async () => {
    const { a, id } = await oneDrb(true)
    const { value } = await a.ok('impact', { drb: id, action: 'release' })
    expect(value.impact).toEqual({
      users: [SESSION],
      subscribers: [],
      schedules: [],
      unsettled: [],
    })
    expect(value.basis).toMatch(/^sha256:/)
    expect(await a.ok('release', { drb: id, basis: value.basis })).toEqual({
      head: 'done DRB release',
      value: { drb: id, state: 'released', stillSettling: [] },
    })
    expect(
      (await a.failure('do', { drb: id, operation: 'files.write', input: { path: 'a' } })).reason,
    ).toMatch(/^refused /)
  })

  it('release on a basis that is out of date is refused with the new basis', async () => {
    const { a, id } = await oneDrb()
    const before = (await a.ok('impact', { drb: id, action: 'release' })).value.basis
    await a.ok('use', { drb: id })
    const now = (await a.ok('impact', { drb: id, action: 'release' })).value.basis
    expect(await a.failure('release', { drb: id, basis: before })).toEqual({
      kind: 'invalid',
      reason: `refused impact-changed: what this touches changed since the impact was read. Next: read the impact again and confirm the new basis. Detail: {"basis":"${now}"}`,
    })
  })

  it('delete on a basis that is out of date is refused; on the current one it takes effect', async () => {
    const { a, id } = await oneDrb()
    const before = (await a.ok('impact', { drb: id, action: 'delete' })).value.basis
    await a.ok('use', { drb: id })
    expect((await a.failure('delete', { drb: id, basis: before })).reason).toMatch(
      /^refused impact-changed: /,
    )
    const now = (await a.ok('impact', { drb: id, action: 'delete' })).value.basis
    expect((await a.ok('delete', { drb: id, basis: now })).value).toEqual({
      drb: id,
      state: 'deleted',
      stillSettling: [],
    })
    expect(await a.failure('show', { drb: id })).toEqual({ kind: 'invalid', reason: NOT_FOUND })
  })

  it('impact answers unavailable while the users cannot be read', async () => {
    const { d, a, id } = await oneDrb()
    const down = 'the session directory is down'
    const DOWN = `cannot be answered now: ${down}`
    const consumers = d.ports.ports().consumers
    if (consumers !== undefined)
      consumers.using = async () => ({ kind: 'unavailable', reason: down })
    expect(await a.failure('impact', { drb: id, action: 'release' })).toMatchObject({
      kind: 'unavailable',
      reason: DOWN,
    })
    expect(await a.failure('release', { drb: id, basis: 'sha256:x' })).toMatchObject({
      kind: 'unavailable',
      reason: DOWN,
    })
  })
})

describe('derive', () => {
  it('makes a new DRB from another, keeping the members it names', async () => {
    const { a, id } = await oneDrb()
    const derived = await a.ok('derive', {
      from: id,
      title: 'poster 2',
      purpose: 'again',
      scope: '',
      request: 'd1',
      keep: [{ member: 'm1' }],
    })
    expect(derived.value).toMatchObject({ drb: 'drb_00000002', title: 'poster 2', recalled: false })
    expect(derived.value.members.map((each: any) => each.ref)).toEqual([dir('/drafts')])
  })

  it('refuses a member the source does not have, and a source that is not there', async () => {
    const { a, id } = await oneDrb()
    const base = { title: 't', purpose: '', scope: '', request: 'd1' }
    expect(
      (await a.failure('derive', { ...base, from: id, keep: [{ member: 'm9' }] })).reason,
    ).toMatch(/^refused unknown-member: /)
    expect(await a.failure('derive', { ...base, from: 'drb_00000009' })).toEqual({
      kind: 'invalid',
      reason: NOT_FOUND,
    })
  })

  it('answers unavailable when the storage cannot be read', async () => {
    const { d, a, id } = await oneDrb()
    d.store.unreadable(true)
    const failure = await a.failure('derive', {
      from: id,
      title: 't',
      purpose: '',
      scope: '',
      request: 'd1',
    })
    expect(failure).toMatchObject({ kind: 'unavailable' })
  })
})

describe('what the executor gives the call', () => {
  it('a refusal is a failed call with the refusal as its reason, never a success', async () => {
    const a = caller(domain())
    await expect(a.executed('show', { drb: FIRST })).rejects.toThrow(NOT_FOUND)
    expect(await a.executed('show')).toMatch(/^done DRB show\n/)
  })
})
