import { describe, expect, it } from 'vitest'
import { sessionProtocol } from '@omne-harness/session-protocol'
import { expectRoundTrip, readSample, session, tenant } from './fixtures/samples.ts'

const table = {
  'create-session': { identity: 'acting-tenant', effect: 'commit', limit: 'small' },
  'query-create-session': { identity: 'login', effect: 'read', limit: 'small' },
  'send-input': { identity: 'login', effect: 'commit', limit: 'input' },
  'interrupt-input': { identity: 'login', effect: 'commit', limit: 'input' },
  'query-send-input': { identity: 'login', effect: 'read', limit: 'small' },
  'withdraw-input': { identity: 'login', effect: 'commit', limit: 'small' },
  'take-back-input': { identity: 'login', effect: 'commit', limit: 'small' },
  'read-history': { identity: 'login', effect: 'read', limit: 'small' },
  'read-history-entry': { identity: 'login', effect: 'read', limit: 'small' },
  'read-waiting': { identity: 'login', effect: 'read', limit: 'small' },
  'read-pending': { identity: 'login', effect: 'read', limit: 'small' },
  'list-delivered-files': { identity: 'login', effect: 'read', limit: 'small' },
  'read-touched-file': { identity: 'login', effect: 'read', limit: 'small' },
  'search-mentions': { identity: 'login', effect: 'read', limit: 'small' },
  'locate-mention': { identity: 'login', effect: 'read', limit: 'small' },
  'read-waiting-calls': { identity: 'login', effect: 'read', limit: 'small' },
  'read-input-fate': { identity: 'login', effect: 'read', limit: 'small' },
  'search-history': { identity: 'login', effect: 'read', limit: 'small' },
  'reword-search': { identity: 'login', effect: 'read', limit: 'small' },
  'list-sessions': { identity: 'login', effect: 'read', limit: 'small' },
  'list-archived-sessions': { identity: 'login', effect: 'read', limit: 'small' },
  'archive-session': { identity: 'login', effect: 'commit', limit: 'small' },
  'unarchive-session': { identity: 'login', effect: 'commit', limit: 'small' },
  'reload-session': { identity: 'login', effect: 'commit', limit: 'small' },
  'compact-session': { identity: 'login', effect: 'commit', limit: 'small' },
  'cancel-run': { identity: 'login', effect: 'commit', limit: 'small' },
  'stop-call': { identity: 'login', effect: 'commit', limit: 'small' },
  'retry-run': { identity: 'login', effect: 'commit', limit: 'small' },
  'background-call': { identity: 'login', effect: 'commit', limit: 'small' },
  'list-background-calls': { identity: 'login', effect: 'read', limit: 'small' },
  'select-model': { identity: 'login', effect: 'commit', limit: 'small' },
  'read-model-selection': { identity: 'login', effect: 'read', limit: 'small' },
  'read-resource-selection': { identity: 'login', effect: 'read', limit: 'small' },
  'select-resource': { identity: 'login', effect: 'commit', limit: 'small' },
  'select-loop': { identity: 'login', effect: 'commit', limit: 'small' },
  'read-loop-selection': { identity: 'login', effect: 'read', limit: 'small' },
  'read-call-record': { identity: 'login', effect: 'read', limit: 'small' },
  'read-permission-mode': { identity: 'login', effect: 'read', limit: 'small' },
  'change-permission-mode': { identity: 'login', effect: 'commit', limit: 'small' },
  'read-session-defaults': { identity: 'login', effect: 'read', limit: 'small' },
  'read-session-place': { identity: 'login', effect: 'read', limit: 'small' },
  'rename-session': { identity: 'login', effect: 'commit', limit: 'small' },
  'pin-session': { identity: 'login', effect: 'commit', limit: 'small' },
  'list-session-settings': { identity: 'login', effect: 'read', limit: 'small' },
  'set-session-setting': { identity: 'login', effect: 'commit', limit: 'small' },
  'list-session-denials': { identity: 'login', effect: 'read', limit: 'small' },
  'lift-session-denial': { identity: 'login', effect: 'commit', limit: 'small' },
} as const

const outcomes = {
  'create-session': ['limited', 'invalid', 'conflict', 'unknown'],
  'query-create-session': ['unknown'],
  'send-input': ['limited', 'invalid', 'archived', 'frozen', 'conflict', 'unknown'],
  'interrupt-input': ['limited', 'invalid', 'archived', 'frozen', 'conflict', 'unknown'],
  'query-send-input': ['not-committed', 'unknown'],
  'withdraw-input': ['unknown'],
  'take-back-input': ['archived', 'conflict', 'unknown'],
  'read-history': ['invalid'],
  'read-history-entry': ['not-found', 'invalid'],
  'read-waiting': ['invalid'],
  'read-pending': ['invalid'],
  'list-delivered-files': ['invalid'],
  'read-touched-file': ['invalid'],
  'search-mentions': ['invalid'],
  'locate-mention': ['invalid'],
  'read-waiting-calls': ['invalid'],
  'read-input-fate': ['invalid'],
  'search-history': ['invalid', 'limited'],
  'reword-search': [],
  'list-sessions': ['invalid'],
  'list-archived-sessions': ['invalid'],
  'archive-session': ['invalid', 'conflict', 'unknown'],
  'unarchive-session': ['invalid', 'conflict', 'unknown'],
  'reload-session': ['invalid', 'archived', 'frozen', 'conflict', 'unknown'],
  'compact-session': ['archived', 'frozen', 'conflict', 'unknown'],
  'cancel-run': ['invalid', 'conflict', 'not-found', 'unknown'],
  'stop-call': ['invalid', 'conflict', 'not-found', 'unknown', 'unsupported'],
  'retry-run': ['invalid', 'archived', 'frozen', 'not-found', 'no-change', 'conflict', 'unknown'],
  'background-call': ['invalid', 'conflict', 'unknown'],
  'list-background-calls': ['invalid'],
  'select-model': ['invalid', 'archived', 'frozen', 'conflict', 'not-found', 'unknown'],
  'read-model-selection': ['invalid'],
  'read-resource-selection': ['not-found'],
  'select-resource': ['invalid', 'archived', 'frozen', 'conflict', 'not-found', 'unknown'],
  'select-loop': ['no-change', 'invalid', 'archived', 'frozen', 'not-found', 'conflict', 'unknown'],
  'read-loop-selection': ['not-found'],
  'read-call-record': ['not-found'],
  'read-permission-mode': ['invalid'],
  'change-permission-mode': ['invalid', 'no-change', 'conflict', 'unknown'],
  'read-session-defaults': [],
  'read-session-place': [],
  'rename-session': ['invalid', 'not-found', 'conflict', 'unknown'],
  'pin-session': ['not-found', 'conflict', 'unknown'],
  'list-session-settings': ['not-found'],
  'set-session-setting': ['invalid', 'not-found', 'not-writable', 'conflict', 'unknown'],
  'list-session-denials': ['not-found'],
  'lift-session-denial': ['invalid', 'not-found', 'conflict', 'unknown'],
} as const
const always = ['succeeded', 'protocol-rejected', 'basis-unavailable', 'denied']

const operations = sessionProtocol.operations

describe('session/v2', () => {
  it('is session major 2 with exactly the operations of the table and two observations', () => {
    expect(sessionProtocol.name).toBe('session')
    expect(sessionProtocol.major).toBe(2)
    expect(Object.keys(operations).sort()).toEqual(Object.keys(table).sort())
    expect(Object.keys(sessionProtocol.observations)).toEqual([
      'observe-sessions',
      'observe-session',
    ])
  })

  it.each(Object.entries(table))(
    '%s has the identity, effect and limit of the table',
    (name, row) => {
      const operation = operations[name as keyof typeof table]
      expect({
        identity: operation.identity,
        effect: operation.effect,
        limit: operation.limit,
      }).toEqual(row)
      expect(operation.countsAsAccess).toBe(true)
      expect('carriesCredential' in operation).toBe(false)
    },
  )

  it.each(Object.entries(outcomes))('%s answers the old outcomes', (name, own) => {
    const operation = operations[name as keyof typeof outcomes]
    expect(Object.keys(operation.outcomes).sort()).toEqual([...always, ...own].sort())
    for (const fixed of ['protocol-rejected', 'basis-unavailable', 'denied', 'unknown'])
      if (fixed in operation.outcomes)
        expect(operation.outcomes[fixed as keyof typeof operation.outcomes]).toBe(true)
  })

  it('no session operation can answer stage-not-provided', () => {
    for (const operation of Object.values(operations))
      expect('stage-not-provided' in operation.outcomes).toBe(false)
  })
})

describe('list-sessions', () => {
  it('is a login read of the small limit, and `invalid` is its only own outcome', () => {
    const operation = operations['list-sessions']
    expect(operation.identity).toBe('login')
    expect(operation.effect).toBe('read')
    expect(operation.limit).toBe('small')
    expect(Object.keys(operation.outcomes).filter(name => !always.includes(name))).toEqual([
      'invalid',
    ])
  })
})

describe('read-session-defaults', () => {
  it('names the definition a creation without a name takes, or null, since minor 16', () => {
    const operation = operations['read-session-defaults']
    expect(operation.since).toBe(16)
    expectRoundTrip(operation.body, { tenant })
    expect(readSample(operation.body, {}).ok).toBe(false)
    expect(readSample(operation.body, { tenant, extra: 1 }).ok).toBe(false)
    expectRoundTrip(operation.outcomes.succeeded, { definition: 'coding' })
    expectRoundTrip(operation.outcomes.succeeded, { definition: null })
    expect(readSample(operation.outcomes.succeeded, {}).ok).toBe(false)
    expect(readSample(operation.outcomes.succeeded, { definition: '' }).ok).toBe(false)
  })
})

describe('read-session-place', () => {
  it('names the conversation a session belongs to, the session before it and its parent, since minor 17', () => {
    const operation = operations['read-session-place']
    expect(operation.since).toBe(17)
    expectRoundTrip(operation.body, { tenant, session })
    expect(readSample(operation.body, { tenant }).ok).toBe(false)
    const answer = operation.outcomes.succeeded
    expectRoundTrip(answer, { conversation: session, earlier: null, parent: null })
    expectRoundTrip(answer, { conversation: session, earlier: session, parent: session })
    expect(readSample(answer, { conversation: session }).ok).toBe(false)
    expect(readSample(answer, { conversation: null, earlier: null, parent: null }).ok).toBe(false)
  })

  it('carries the title of the session since minor 20, so a page that no list row names can show it', () => {
    const answer = operations['read-session-place'].outcomes.succeeded
    const placed = { conversation: session, earlier: null, parent: session }
    expectRoundTrip(answer, { ...placed, title: '查清构建为什么慢' })
    expectRoundTrip(answer, { ...placed, title: null })
    expect(readSample(answer, { ...placed, title: 7 }).ok).toBe(false)
  })
})

describe('rename-session', () => {
  it('takes a name or null for a session under a control identity, and answers the name as kept, since minor 20', () => {
    const operation = operations['rename-session']
    expect(operation.since).toBe(20)
    expectRoundTrip(operation.body, { tenant, session, controlId: 'c-1', title: '发布前的检查' })
    expectRoundTrip(operation.body, { tenant, session, controlId: 'c-1', title: '' })
    expectRoundTrip(operation.body, { tenant, session, controlId: 'c-1', title: null })
    expect(readSample(operation.body, { tenant, session, controlId: 'c-1' }).ok).toBe(false)
    expect(readSample(operation.body, { tenant, session, title: null }).ok).toBe(false)
    const answer = operation.outcomes.succeeded
    expectRoundTrip(answer, { controlId: 'c-1', title: '发布前的检查' })
    expectRoundTrip(answer, { controlId: 'c-1', title: null })
    expect(readSample(answer, { controlId: 'c-1', title: '' }).ok).toBe(false)
  })
})

describe('pin-session', () => {
  it('pins or lets go a session under a control identity; the list puts the pinned first when asked, since minor 23', () => {
    const operation = operations['pin-session']
    expect(operation.since).toBe(23)
    for (const pinned of [true, false]) {
      expectRoundTrip(operation.body, { tenant, session, controlId: 'c-1', pinned })
      expectRoundTrip(operation.outcomes.succeeded, { controlId: 'c-1', pinned })
    }
    expect(readSample(operation.body, { tenant, session, controlId: 'c-1' }).ok).toBe(false)
    const list = operations['list-sessions'].body
    expectRoundTrip(list, { tenant, cursor: null, pinnedFirst: true })
    expectRoundTrip(list, { tenant, cursor: null })
    const observed = sessionProtocol.observations['observe-sessions']
    expect(observed.since).toBe(23)
    expectRoundTrip(observed.open, { tenant })
    expectRoundTrip(observed.frame, { kind: 'changed' })
  })
})

describe('the settings of one session', () => {
  const setting = { providerId: 'session', definitionId: 'handoffs', item: 'unlimited' }
  const [unset, on] = [{ kind: 'unset' }, { kind: 'set', value: { kind: 'boolean', value: true } }]

  it('are read with what was set for the session, what holds without it and whether it is locked, since minor 33', () => {
    const operation = operations['list-session-settings']
    expect(operation.since).toBe(33)
    expectRoundTrip(operation.body, { tenant, session })
    const shown = {
      setting,
      title: '不限交接次数',
      purpose: '',
      appliesAt: '',
      consequence: null,
      valueSchema: { kind: 'object', entries: [] },
      own: on,
      outer: unset,
      effective: { value: on, source: 'session' },
      locked: false,
    }
    expectRoundTrip(operation.outcomes.succeeded, { settings: [] })
    expectRoundTrip(operation.outcomes.succeeded, {
      settings: [shown, { ...shown, own: unset, effective: { value: unset, source: null } }],
    })
    const elsewhere = { ...shown, effective: { value: on, source: 'organization' } }
    expect(readSample(operation.outcomes.succeeded, { settings: [elsewhere] }).ok).toBe(false)
    const told = { settings: [{ ...shown, opening: 'It costs more.' }] }
    expectRoundTrip(operation.outcomes.succeeded, told)
  })

  it('are set or cleared one by one under a control identity, since minor 33', () => {
    const operation = operations['set-session-setting']
    expect(operation.since).toBe(33)
    const body = { tenant, session, controlId: 'c-1', setting }
    for (const value of [on, unset]) expectRoundTrip(operation.body, { ...body, value })
    expect(readSample(operation.body, body).ok).toBe(false)
    expectRoundTrip(operation.outcomes['not-writable'], { reason: 'locked' })
  })
})

describe('the query operations', () => {
  it('the two queries are reads that still answer unknown', () => {
    for (const name of ['query-create-session', 'query-send-input'] as const) {
      expect(operations[name].effect).toBe('read')
      expect(operations[name].outcomes.unknown).toBe(true)
    }
  })

  it('only the two inputs take the input limit', () => {
    const input = Object.entries(operations).filter(([, operation]) => operation.limit === 'input')
    expect(input.map(([name]) => name).sort()).toEqual(['interrupt-input', 'send-input'])
  })

  it('only create-session needs an acting tenant', () => {
    const acting = Object.entries(operations).filter(
      ([, operation]) => operation.identity === 'acting-tenant',
    )
    expect(acting.map(([name]) => name)).toEqual(['create-session'])
  })
})

describe('what is prohibited for one session', () => {
  const gate = { capabilityId: 'tool.Shell', enforcementKey: 'tool.run' }
  const site = { ...gate, target: 'https://a.test' }

  it('is read by gate and by target, in the title of the gate, since minor 38', () => {
    const operation = operations['list-session-denials']
    expect(operation.since).toBe(38)
    expectRoundTrip(operation.body, { tenant, session })
    const denials = [gate, site].map(each => ({ ...each, title: 'Shell：执行' }))
    expectRoundTrip(operation.outcomes.succeeded, { denials })
    expectRoundTrip(operation.outcomes.succeeded, { denials: [] })
  })

  it('is taken back one by one under a control identity, since minor 38', () => {
    const operation = operations['lift-session-denial']
    expect(operation.since).toBe(38)
    for (const each of [gate, site])
      expectRoundTrip(operation.body, { tenant, session, controlId: 'c-1', ...each })
    expect(readSample(operation.body, { tenant, session, controlId: 'c-1' }).ok).toBe(false)
    expectRoundTrip(operation.outcomes.succeeded, { controlId: 'c-1' })
  })
})
