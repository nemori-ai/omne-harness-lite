import { describe, expect, it } from 'vitest'
import { revisionOf } from '@omne-harness/public-contract'
import { drbProtocol } from '@omne-harness/drb-protocol'
import { expectRoundTrip, readSample, tenant } from './fixtures/samples.ts'

const { operations, observations } = drbProtocol
const at = '2026-11-30T10:01:00Z'
const person = { kind: 'person', principal: 'p1' }
const agent = { kind: 'agent', principal: 'p1', consumer: 'session-1' }
const member = {
  id: 'm1',
  ref: { kind: 'workspace', identity: '/drafts', scope: { path: 'posters' } },
  role: { name: 'drafts', purpose: 'the drafts' },
}
const drb = {
  id: 'drb_00000001',
  definition: {
    revision: 2,
    title: 'Spring',
    purpose: 'the campaign',
    scope: '',
    members: [member, { ...member, id: 'm2', ref: { kind: 'drb', identity: 'drb_00000002' } }],
    sleep: { kind: 'idle', afterMinutes: 30 },
  },
  minted: 2,
  createdBy: agent,
  derivedFrom: null,
  life: { state: 'open', sleep: 'awake' },
  createdAt: at,
  updatedAt: at,
}
const released = {
  ...drb,
  definition: { ...drb.definition, sleep: { kind: 'never', reason: 'kept awake' } },
  derivedFrom: { drb: 'drb_00000009', revision: 1 },
  life: { state: 'released', at, by: person },
}
const operation = {
  name: 'write',
  summary: 'write in this directory',
  parameters: { type: 'object' },
  effect: 'internal',
  conditions: [],
}
const memberView = {
  member,
  resolved: { state: 'found', title: '/drafts', describe: 'a directory' },
  availability: { state: 'ready' },
  operations: { state: 'supported', list: [operation] },
  changes: { state: 'query-only', how: 'search reads it again' },
}
const refusal = {
  code: 'released',
  reason: 'this DRB was released',
  next: 'derive makes a new one',
}

const READS = ['list', 'show', 'history', 'impact', 'attached']
const COMMITS = [
  'create',
  'derive',
  'adjust',
  'use',
  'leave',
  'subscribe',
  'unsubscribe',
  'follow',
  'unfollow',
  'handoff',
  'note',
  'do',
  'release',
  'delete',
  'attach',
  'detach',
  'make-main',
  'replace',
  'set-read-only',
  'name',
  'for-new-session',
]
const INPUT = ['create', 'derive', 'adjust', 'handoff', 'note', 'do']

describe('drbs/v2', () => {
  it('is drbs major 2 with its reads, its commits and one observation, each for a login', () => {
    expect([drbProtocol.name, drbProtocol.major]).toEqual(['drbs', 2])
    expect(Object.keys(operations).sort()).toEqual([...READS, ...COMMITS].sort())
    expect(Object.keys(observations)).toEqual(['changed'])
    for (const [name, each] of Object.entries(operations))
      expect([name, each.identity, each.effect, each.limit, each.countsAsAccess]).toEqual([
        name,
        'login',
        READS.includes(name) ? 'read' : 'commit',
        INPUT.includes(name) ? 'input' : 'small',
        true,
      ])
  })

  it('answers a refusal as a value with code, reason and next; unknown only for commits', () => {
    for (const [name, each] of Object.entries(operations)) {
      const outcomes = Object.keys(each.outcomes)
      expect([name, outcomes.includes('unknown')]).toEqual([name, COMMITS.includes(name)])
      expectRoundTrip(each.outcomes.invalid, refusal)
      expectRoundTrip(each.outcomes.invalid, { ...refusal, detail: { basis: 'b2' } })
      expect(readSample(each.outcomes.invalid, { ...refusal, next: undefined }).ok).toBe(false)
      expect([name, outcomes.includes('not-found')]).toEqual([name, name !== 'list'])
    }
  })
})

describe('reading', () => {
  it('lists in use or released by words, a page at most a hundred', () => {
    const body = { tenant, state: 'open', text: 'spring', limit: 20 }
    expectRoundTrip(operations.list.body, body)
    expectRoundTrip(operations.list.body, { ...body, state: 'released', text: '' })
    for (const bad of [
      { ...body, state: 'deleted' },
      { ...body, limit: 101 },
      { ...body, more: 1 },
    ])
      expect(readSample(operations.list.body, bad).ok).toBe(false)
    expectRoundTrip(operations.list.outcomes.succeeded, { drbs: [drb, released] })
  })

  it('shows one with members, who uses it, who subscribed and the record', () => {
    expectRoundTrip(operations.show.body, { tenant, drb: 'drb_00000001' })
    const view = {
      drb,
      standing: 'awake',
      members: [
        memberView,
        {
          ...memberView,
          resolved: { state: 'basis-unavailable', reason: 'boom' },
          availability: { state: 'missing', condition: 'a grant', next: 'grant it' },
          operations: { state: 'unsupported', reason: 'read only' },
          changes: { state: 'observable', source: 'workspace', filter: null },
        },
        {
          ...memberView,
          resolved: { state: 'not-found' },
          availability: { state: 'basis-unavailable', reason: 'boom' },
          changes: { state: 'unsupported', reason: 'none' },
        },
      ],
      aggregate: { ready: 1, notReady: 1, unknown: 1 },
      users: { kind: 'read', value: [{ ref: 'session-1', idleSince: null }] },
      subscribers: { kind: 'unavailable', reason: 'notification is away' },
      recent: [
        { seq: 1, at, by: agent, what: { kind: 'created', revision: 1 } },
        {
          seq: 2,
          at,
          by: person,
          what: {
            kind: 'operation',
            member: ['m1'],
            operation: 'write',
            request: null,
            intent: 'x',
          },
        },
        { seq: 3, at, by: person, what: { kind: 'call', of: 2, call: 'call-1' } },
        { seq: 4, at, by: person, what: { kind: 'no-call', of: 2, reason: 'refused' } },
        { seq: 5, at, by: person, what: { kind: 'handoff', to: 'session-2', input: 'r1' } },
        { seq: 6, at, by: person, what: { kind: 'used', consumer: 'session-2' } },
        { seq: 7, at, by: person, what: { kind: 'unsettled-at-release', call: 'call-1' } },
      ],
      pending: [{ member: 'm1', event: 'release', since: at, reason: 'still busy' }],
    }
    expectRoundTrip(operations.show.outcomes.succeeded, view)
    expectRoundTrip(operations.show.outcomes.succeeded, { ...view, recorded: 7 })
    expectRoundTrip(operations.show.outcomes.succeeded, {
      ...view,
      drb: released,
      standing: 'released',
      members: null,
      aggregate: null,
    })
    expect(
      readSample(operations.show.outcomes.succeeded, { ...view, standing: 'deleted' }).ok,
    ).toBe(false)
  })

  it('reads the record after a sequence number', () => {
    expectRoundTrip(operations.history.body, { tenant, drb: 'drb_1', after: 0, limit: 50 })
    expectRoundTrip(operations.history.outcomes.succeeded, { entries: [] })
  })

  it('from revision 2 a handoff carries where its input went, show keeps the latest handoffs, and history reads by kind', () => {
    const handed = {
      seq: 5,
      at,
      by: person,
      what: { kind: 'handoff', to: 'session-2', input: 'r1' },
    }
    const fates = [
      { kind: 'waiting', returnedFrom: null },
      { kind: 'waiting', returnedFrom: 'run-1' },
      { kind: 'working', run: 'run-2' },
      { kind: 'ended', outcome: 'completed', run: 'run-2' },
      { kind: 'ended', outcome: 'failed', run: 'run-2' },
      { kind: 'ended', outcome: 'cancelled', run: 'run-2' },
      { kind: 'settled', by: 'archived' },
      { kind: 'not-taken', reason: 'no such source' },
      { kind: 'absent' },
      { kind: 'unavailable', reason: 'Session is not there now' },
      { kind: 'waiting', returnedFrom: null, session: 'session-3' },
      { kind: 'working', run: 'run-2', session: 'session-3' },
      { kind: 'ended', outcome: 'completed', run: 'run-3', session: 'session-3' },
      { kind: 'settled', by: 'archived', session: 'session-3' },
      { kind: 'not-taken', reason: 'no such source', session: 'session-3' },
    ]
    const entries = fates.map(fate => ({ ...handed, fate }))
    expectRoundTrip(operations.history.outcomes.succeeded, { entries })
    expectRoundTrip(operations.history.body, {
      tenant,
      drb: 'drb_1',
      after: 0,
      limit: 50,
      kinds: ['handoff', 'operation'],
    })
    const bad = [
      { kind: 'ended', outcome: 'done', run: 'run-2' },
      { kind: 'working' },
      { kind: 'settled', by: 'timeout' },
      { kind: 'done' },
    ]
    const accepted = bad.map(
      fate =>
        readSample(operations.history.outcomes.succeeded, { entries: [{ ...handed, fate }] }).ok,
    )
    const kinds = { tenant, drb: 'drb_1', after: 0, limit: 50, kinds: ['handover'] }
    expect([...accepted, readSample(operations.history.body, kinds).ok]).toEqual(
      Array(5).fill(false),
    )
  })

  it('from revision 3 a member says what it last was when it cannot tell now, and how its changes are subscribed to and watched', () => {
    const scope = { kind: 'subject', equals: 's1' }
    const told = (availability: object, changes: object) => ({
      drb,
      members: [{ ...memberView, availability, changes }],
    })
    const observable = { state: 'observable', source: 'schedule.jobs', filter: { scope } }
    const samples = [
      told({ state: 'basis-unavailable', reason: 'the connection is down' }, observable),
      told(
        {
          state: 'basis-unavailable',
          reason: 'the connection is down',
          lastKnown: { state: 'ready', at },
        },
        {
          ...observable,
          subscriptions: [
            { type: 'started', scope },
            { type: 'reply.received', scope: { kind: 'all' }, filter: { thread: { equals: 't' } } },
            { type: 'result.inbox', scope: { kind: 'subject-prefix', prefix: 'job/' } },
            { type: 'failed' },
          ],
          standing: { state: 'interrupted', since: at, reason: 'the connection is down' },
        },
      ),
      told(
        { state: 'ready' },
        { ...observable, subscriptions: [], standing: { state: 'watching' } },
      ),
    ]
    for (const sample of samples) expectRoundTrip(operations.create.outcomes.succeeded, sample)
    const bad = [
      told(
        { state: 'basis-unavailable', reason: 'r', lastKnown: { state: 'gone', at } },
        observable,
      ),
      told({ state: 'ready' }, { ...observable, standing: { state: 'interrupted' } }),
      told({ state: 'ready' }, { ...observable, subscriptions: [{ scope }] }),
      told(
        { state: 'ready' },
        { ...observable, subscriptions: [{ type: 'a', scope: { kind: 'near' } }] },
      ),
    ]
    expect(bad.map(each => readSample(operations.create.outcomes.succeeded, each).ok)).toEqual(
      Array(4).fill(false),
    )
    expect(revisionOf(drbProtocol)).toBe(6)
  })

  it('from revision 3 carries what a waking found of each member, apart from the entries, in show and in history', () => {
    const waking = {
      seq: 7,
      at,
      by: agent,
      members: [
        { member: 'm1', role: 'drafts', verified: true },
        { member: 'm2', role: 'mail', verified: false, note: 'the connection is down' },
      ],
    }
    expectRoundTrip(operations.history.outcomes.succeeded, { entries: [], wakes: [waking] })
    expectRoundTrip(operations.history.outcomes.succeeded, { entries: [], wakes: [] })
    const bad = [
      { ...waking, members: [{ member: 'm1', role: 'drafts' }] },
      { ...waking, members: [{ member: 'm1', role: 'drafts', verified: 'yes' }] },
      { at, by: agent, members: [] },
    ]
    expect(
      bad.map(
        each =>
          readSample(operations.history.outcomes.succeeded, { entries: [], wakes: [each] }).ok,
      ),
    ).toEqual([false, false, false])
  })

  it('from revision 3 a read says whether it left something out: more on a list and a history, the whole count of the record on a view', () => {
    expectRoundTrip(operations.list.outcomes.succeeded, { drbs: [], more: true })
    expectRoundTrip(operations.history.outcomes.succeeded, { entries: [], more: false })
    expect(readSample(operations.list.outcomes.succeeded, { drbs: [], more: 'yes' }).ok).toBe(false)
    expect(readSample(operations.history.outcomes.succeeded, { entries: [], more: 1 }).ok).toBe(
      false,
    )
  })

  it('from revision 3 follows one member by its name and answers how many subscriptions stand', () => {
    const body = { tenant, drb: 'drb_1', consumer: 'session-1', filter: null }
    expectRoundTrip(operations.subscribe.body, body)
    expectRoundTrip(operations.subscribe.body, { ...body, member: 'mail' })
    expectRoundTrip(operations.unsubscribe.body, {
      tenant,
      drb: 'drb_1',
      consumer: 's',
      member: 'a/b',
    })
    const waiting = ['session:session-1 mcp.mail reply.received: not written yet']
    expectRoundTrip(operations.subscribe.outcomes.succeeded, { following: 2, waiting })
    expectRoundTrip(operations.subscribe.outcomes.succeeded, {})
    expectRoundTrip(operations.unsubscribe.outcomes.succeeded, { following: 0, waiting: [] })
    expect(readSample(operations.subscribe.body, { ...body, member: 7 }).ok).toBe(false)
  })

  it('from revision 4 the person who asks follows a DRB or one member and ends it, and a view lists who follows what', () => {
    const body = { tenant, drb: 'drb_1' }
    for (const name of ['follow', 'unfollow'] as const) {
      expectRoundTrip(operations[name].body, body)
      expectRoundTrip(operations[name].body, { ...body, member: 'spring/mail' })
      expectRoundTrip(operations[name].outcomes.succeeded, { following: 1, waiting: [] })
      expect(readSample(operations[name].body, { ...body, consumer: 's' }).ok).toBe(false)
      expect([operations[name].since, operations[name].effect]).toEqual([4, 'commit'])
    }
    const VIEW = {
      drb,
      standing: 'awake',
      members: null,
      aggregate: null,
      users: { kind: 'read', value: [] },
      subscribers: { kind: 'read', value: [] },
      recent: [],
      pending: [],
    }
    const mine = { recipient: { kind: 'person' }, member: ['m1'], level: 'weak' }
    const session = {
      recipient: { kind: 'session', consumer: 'session-1' },
      member: null,
      level: 'strong',
    }
    const shown = readSample(operations.show.outcomes.succeeded, { ...VIEW, follows: [mine] })
    expect(shown.ok).toBe(true)
    expectRoundTrip(operations.show.outcomes.succeeded, { ...VIEW, follows: [mine, session] })
    expectRoundTrip(operations.show.outcomes.succeeded, VIEW)
    const odd = { ...mine, level: 'loud' }
    expect(readSample(operations.show.outcomes.succeeded, { ...VIEW, follows: [odd] }).ok).toBe(
      false,
    )
  })

  it('from revision 6 a list gives those only for one session when asked, and says how many it left out', () => {
    const body = { tenant, state: 'open', text: '', limit: 10 }
    expectRoundTrip(operations.list.body, { ...body, unnamed: true })
    expect(readSample(operations.list.body, { ...body, unnamed: 'yes' }).ok).toBe(false)
    const only = { ...drb, definition: { ...drb.definition, title: 'a、b', onlyFor: 'ses_1' } }
    expectRoundTrip(operations.list.outcomes.succeeded, { drbs: [only], more: false, unnamed: 2 })
  })

  it('from revision 6 every operation on what is attached to a session answers one shape, and says what was seen', () => {
    const what = member.ref
    const seen = { kind: 'drb', drb: 'drb_1', revision: 2 }
    const body = { tenant, session: 'ses_1', controlId: 'c1', seen, what }
    const place = {
      ref: what,
      name: 'shop',
      role: member.role,
      main: true,
      readonly: false,
      writable: true,
      brought: null,
      standing: { state: 'usable', directory: '/work/shop' },
    }
    const away = {
      ...place,
      main: false,
      readonly: true,
      writable: false,
      brought: { drb: 'drb_2', title: 'Site' },
      standing: { state: 'missing', reason: 'it was moved' },
    }
    const drbOf = { drb: 'drb_1', title: 'shop、docs', named: false }
    const mark = 'drb_1/m2#3'
    const why = { why: 'its work is in a copy', instead: '/copy' }
    const held = [
      { mark, name: 'docs', directories: ['/work/docs'], attached: true, ref: place.ref },
      { mark: 'drb_9/m1#bars', name: 'copy', directories: [], attached: false, ...why },
    ]
    const attached = { seen, drb: drbOf, places: [place, away], held }
    const answer = {
      changed: true,
      along: ['ses_2'],
      unfinished: ['3 files are not merged'],
      freed: ['docs'],
      still: [
        { place: 'docs', mark, marked: 'docs' },
        { place: 'src', mark, marked: 'copy', ...why },
      ],
    }
    expectRoundTrip(operations.attached.body, { tenant, session: 'ses_1' })
    for (const name of ['attach', 'replace', 'set-read-only'] as const) {
      expectRoundTrip(operations[name].body, { ...body, readonly: true })
      expectRoundTrip(operations[name].body, { ...body, readonly: false, way: 'copy' })
      expectRoundTrip(operations[name].body, { ...body, readonly: false, frees: [mark] })
      expect(readSample(operations[name].body, body).ok).toBe(false)
    }
    for (const name of ['detach', 'make-main'] as const) {
      for (const each of [seen, { kind: 'none', emptied: true }, { kind: 'resource', ref: what }])
        expectRoundTrip(operations[name].body, { ...body, seen: each })
      expect(readSample(operations[name].body, { ...body, seen: undefined }).ok).toBe(false)
    }
    const naming = { tenant, session: 'ses_1', controlId: 'c1', revision: 2, title: 'Site' }
    expectRoundTrip(operations.name.body, naming)
    expect(readSample(operations.name.body, { ...naming, title: '' }).ok).toBe(false)
    for (const name of [
      'attached',
      'attach',
      'detach',
      'make-main',
      'replace',
      'set-read-only',
      'name',
    ] as const) {
      expect(operations[name].since).toBe(6)
      expectRoundTrip(operations[name].outcomes.succeeded, { ...answer, attached })
      expectRoundTrip(operations[name].outcomes.succeeded, { ...answer, attached: null })
      if (name === 'attached') continue
      const { conflict } = operations[name].outcomes
      expectRoundTrip(conflict, { kind: 'changed', attached })
      expectRoundTrip(conflict, { kind: 'shared', sessions: ['ses_2'], attached })
      expect(readSample(conflict, { kind: 'shared', attached }).ok).toBe(false)
    }
  })

  it('from revision 2 leaves a remark on a DRB or a member under an optional request key, and reads it back in the record', () => {
    const whole = { tenant, drb: 'drb_1', member: null, words: 'the 12th', request: null }
    expectRoundTrip(operations.note.body, whole)
    expectRoundTrip(operations.note.body, { ...whole, member: 'spring/final', request: 'n1' })
    expectRoundTrip(operations.note.outcomes.succeeded, { seq: 7 })
    expectRoundTrip(operations.note.outcomes['no-change'], { seq: 7 })
    const said = { seq: 7, at, by: person, member: ['m1', 'm2'], words: 'the 12th', request: 'n1' }
    expectRoundTrip(operations.history.outcomes.succeeded, {
      entries: [],
      notes: [said, { ...said, seq: 8, by: agent, member: null, request: null }],
    })
    const asEntry = { seq: 7, at, by: person, what: { kind: 'note', ...said } }
    expect(readSample(operations.history.outcomes.succeeded, { entries: [asEntry] }).ok).toBe(false)
    expect(readSample(operations.note.body, { ...whole, words: undefined }).ok).toBe(false)
    expect(operations.note.since).toBe(2)
  })

  it('reads the impact of a release or a delete with its basis', () => {
    for (const action of ['release', 'delete'])
      expectRoundTrip(operations.impact.body, { tenant, drb: 'drb_1', action })
    expect(readSample(operations.impact.body, { tenant, drb: 'drb_1', action: 'sleep' }).ok).toBe(
      false,
    )
    expectRoundTrip(operations.impact.outcomes.succeeded, {
      action: 'release',
      impact: {
        users: ['session-1'],
        subscribers: [],
        schedules: ['job-1'],
        unsettled: ['call-1'],
      },
      basis: 'b1',
      stays: ['the members and what is in them'],
      seenSeq: 4,
      calls: ['call-1'],
    })
  })
})

describe('committing', () => {
  const describing = { title: 'Spring', purpose: '', scope: '', request: 'r1' }

  it('creates with members and a request key, and recalls it as no change', () => {
    const body = { tenant, ...describing, members: [{ ref: member.ref, role: member.role }] }
    expectRoundTrip(operations.create.body, body)
    expectRoundTrip(operations.create.body, { ...body, sleep: { kind: 'never', reason: '' } })
    expect(readSample(operations.create.body, { ...body, title: '' }).ok).toBe(false)
    expect(readSample(operations.create.body, { ...body, request: undefined }).ok).toBe(false)
    expectRoundTrip(operations.create.outcomes.succeeded, { drb, members: [memberView] })
    expectRoundTrip(operations.create.outcomes['no-change'], { drb, members: [] })
  })

  it('derives from another, keeping, referring and adding', () => {
    expectRoundTrip(operations.derive.body, {
      tenant,
      ...describing,
      from: 'drb_1',
      keep: [{ member: 'm1' }, { member: 'm2', ref: member.ref, role: member.role }],
      reference: true,
      add: [],
    })
  })

  it('adjusts on an expected revision', () => {
    const body = { tenant, drb: 'drb_1', expected: 2, change: {} }
    expectRoundTrip(operations.adjust.body, body)
    expectRoundTrip(operations.adjust.body, {
      ...body,
      change: {
        title: 'Summer',
        purpose: 'p',
        scope: 's',
        sleep: { kind: 'idle', afterMinutes: 5 },
        remove: ['m1'],
        add: [{ ref: member.ref, role: member.role, at: 0 }],
        move: [{ id: 'm2', to: 0 }],
        roles: [{ id: 'm2', role: member.role }],
        readonly: [{ id: 'm2', readonly: true }],
      },
    })
    expect(readSample(operations.adjust.body, { ...body, expected: 0 }).ok).toBe(false)
    expectRoundTrip(operations.adjust.outcomes.succeeded, { drb, added: ['m3'] })
  })

  it('asks a named session to use or leave, subscribes a consumer, and hands over', () => {
    expectRoundTrip(operations.use.body, {
      tenant,
      drb: 'drb_1',
      session: 'session-2',
      controlId: 'c1',
    })
    expect(readSample(operations.use.body, { tenant, drb: 'drb_1', controlId: 'c1' }).ok).toBe(
      false,
    )
    expect(readSample(operations.use.body, { tenant, drb: 'drb_1', session: 'session-2' }).ok).toBe(
      false,
    )
    expect(readSample(operations.leave.body, { tenant, session: 'session-2' }).ok).toBe(false)
    expectRoundTrip(operations.use.outcomes.succeeded, {})
    expectRoundTrip(operations.leave.body, { tenant, session: 'session-2', controlId: 'c1' })
    expectRoundTrip(operations.leave.outcomes.succeeded, { left: 'drb_1' })
    expectRoundTrip(operations.leave.outcomes.succeeded, { left: null })
    expectRoundTrip(operations.subscribe.body, {
      tenant,
      drb: 'drb_1',
      consumer: 'session-2',
      filter: { member: 'm1' },
    })
    expectRoundTrip(operations.unsubscribe.body, { tenant, drb: 'drb_1', consumer: 'session-2' })
    expectRoundTrip(operations.handoff.body, {
      tenant,
      drb: 'drb_1',
      to: 'session-2',
      request: 'h1',
      words: 'take it from here',
    })
  })

  it('does an operation of a member and answers the call it made', () => {
    const body = {
      tenant,
      drb: 'drb_1',
      operation: 'drafts.write',
      input: { path: 'a' },
      request: null,
    }
    expectRoundTrip(operations.do.body, body)
    expectRoundTrip(operations.do.body, { ...body, request: 'k1' })
    expect(readSample(operations.do.body, { ...body, operation: '' }).ok).toBe(false)
    expectRoundTrip(operations.do.outcomes.succeeded, { call: 'call-1', result: { ok: true } })
    expectRoundTrip(operations.do.outcomes['no-change'], { call: 'call-1', result: null })
  })

  it('releases and deletes on a basis', () => {
    for (const name of ['release', 'delete'] as const) {
      expectRoundTrip(operations[name].body, { tenant, drb: 'drb_1', basis: 'b1' })
      expect(readSample(operations[name].body, { tenant, drb: 'drb_1', basis: '' }).ok).toBe(false)
      expectRoundTrip(operations[name].outcomes.succeeded, { drb: released, pending: [] })
    }
  })
})

describe('the observation', () => {
  it('opens on a tenant and says only that something may have changed', () => {
    expectRoundTrip(observations.changed.open, { tenant })
    expectRoundTrip(observations.changed.frame, { kind: 'changed' })
    expect(readSample(observations.changed.frame, { kind: 'changed', drb: 'drb_1' }).ok).toBe(false)
    expect(observations.changed.ends).toEqual([])
  })
})
