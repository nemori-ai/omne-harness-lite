import { describe, expect, it } from 'vitest'
import { readTenantText } from '@omne-harness/public-contract'
import { sessionProtocol } from '@omne-harness/session-protocol'
import {
  expectRoundTrip,
  limits,
  readSample as readNew,
  session,
  tenant,
  tree,
} from './fixtures/samples.ts'

const target = { tenant, session }
const userMessage = { role: 'user', blocks: [{ type: 'text', text: 'hello' }], weight: 1 }
const producer = { kind: 'model', call: 'call-1' }
const source = { owner: 'agent', record: 'record-1', revision: '4', digest: 'digest-1' }

type Name = Exclude<
  keyof typeof sessionProtocol.operations,
  | 'list-sessions'
  | 'list-archived-sessions'
  | 'retry-run'
  | 'read-waiting'
  | 'read-pending'
  | 'list-delivered-files'
  | 'read-touched-file'
  | 'search-mentions'
  | 'locate-mention'
  | 'read-waiting-calls'
  | 'read-input-fate'
  | 'search-history'
  | 'reword-search'
  | 'background-call'
  | 'list-background-calls'
  | 'select-model'
  | 'read-model-selection'
  | 'select-resource'
  | 'read-resource-selection'
  | 'read-permission-mode'
  | 'change-permission-mode'
  | 'read-session-defaults'
  | 'read-session-place'
  | 'rename-session'
  | 'pin-session'
  | 'list-session-settings'
  | 'set-session-setting'
  | 'list-session-denials'
  | 'lift-session-denial'
>
type Samples = Readonly<Record<Name, readonly Record<string, unknown>[]>>

const validBodies: Samples = {
  'create-session': [{ createCallId: 'call', definition: 'default', purpose: '' }],
  'query-create-session': [{ tenant, createCallId: 'call' }],
  'send-input': [{ ...target, acceptId: 'accept', inputId: 'input', message: userMessage }],
  'interrupt-input': [{ ...target, acceptId: 'accept', inputId: 'input', message: userMessage }],
  'query-send-input': [{ ...target, acceptId: 'accept' }],
  'read-history': [
    { ...target, cursor: null, direction: 'backward', pageBytes: '65536' },
    { ...target, cursor: null, direction: 'forward', pageBytes: '65536', inherited: true },
    { ...target, cursor: 'opaque-cursor' },
  ],
  'read-history-entry': [
    { ...target, entryId: '12', offset: 0, partBytes: '65536' },
    { ...target, entryId: '12', offset: 70000, partBytes: '1' },
  ],
  'cancel-run': [{ ...target, controlId: 'control', run: 'run-1', urgency: 'graceful' }],
  'archive-session': [{ ...target, controlId: 'control' }],
  'unarchive-session': [{ ...target, controlId: 'control' }],
  'reload-session': [{ ...target, controlId: 'control' }],
  'compact-session': [{ ...target, controlId: 'control' }],
  'withdraw-input': [{ ...target, acceptId: 'accept-1' }],
  'take-back-input': [{ ...target, input: 'input-1' }],
  'select-loop': [
    { ...target, controlId: 'control', loop: 'careful' },
    { ...target, controlId: 'control', loop: null },
  ],
  'read-loop-selection': [{ ...target }],
  'read-call-record': [{ ...target, entry: '42' }],
  'stop-call': [
    { ...target, controlId: 'control', producer },
    { ...target, controlId: 'control', producer, reason: 'not needed' },
    { ...target, controlId: 'control', producer, reason: null },
  ],
}

const invalidBodies: Samples = {
  'create-session': [
    { createCallId: '', definition: 'default', purpose: '' },
    { createCallId: 'call', definition: '', purpose: '' },
    { createCallId: 'call', definition: 'default', purpose: '', extra: 1 },
  ],
  'query-create-session': [{ tenant: 'not-a-tenant', createCallId: 'call' }],
  'send-input': [
    { ...target, acceptId: 'accept', inputId: 'input', message: { role: 'assistant' } },
    { ...target, acceptId: 'accept', message: userMessage },
  ],
  'interrupt-input': [
    { ...target, acceptId: 'accept', inputId: 'input', message: { role: 'assistant' } },
    { ...target, acceptId: 'accept', message: userMessage },
  ],
  'query-send-input': [{ ...target }, { tenant, session: 'short', acceptId: 'accept' }],
  'read-history': [
    { ...target, cursor: null },
    { ...target, cursor: 'opaque-cursor', direction: 'forward', pageBytes: '65536' },
    { ...target, cursor: null, direction: 'sideways', pageBytes: '65536' },
    { ...target, cursor: null, direction: 'forward', pageBytes: '0' },
    { ...target, cursor: null, direction: 'forward', pageBytes: '65536', inherited: 'yes' },
  ],
  'read-history-entry': [
    { ...target, entryId: '12', offset: -1, partBytes: '65536' },
    { ...target, entryId: '12', offset: 0, partBytes: '0' },
    { ...target, entryId: '', offset: 0, partBytes: '65536' },
    { ...target, entryId: '12', partBytes: '65536' },
  ],
  'cancel-run': [{ ...target, controlId: 'control', run: 'run-1', urgency: 'soon' }],
  'archive-session': [{ ...target }, { ...target, controlId: 'control', run: 'run-1' }],
  'unarchive-session': [{ ...target, controlId: '' }],
  'reload-session': [{ ...target, controlId: '' }],
  'compact-session': [{ ...target }, { ...target, controlId: '' }],
  'withdraw-input': [{ ...target }, { ...target, acceptId: '' }],
  'take-back-input': [{ ...target }, { ...target, input: '' }],
  'select-loop': [
    { ...target, controlId: 'control' },
    { ...target, controlId: 'control', loop: 7 },
    { ...target, controlId: '', loop: 'careful' },
  ],
  'read-loop-selection': [{ tenant }],
  'read-call-record': [{ ...target }, { ...target, entry: 42 }],
  'stop-call': [
    { ...target, controlId: 'control', producer: { kind: 'agent', call: 'c' } },
    { ...target, controlId: 'control', producer, reason: 7 },
  ],
}

const successBodies: Samples = {
  'create-session': [{ session, recovered: false }],
  'query-create-session': [{ session }],
  'send-input': [{ recovered: true }],
  'interrupt-input': [
    { recovered: false, as: 'interrupt' },
    { recovered: true, as: 'ordinary' },
  ],
  'query-send-input': [{}],
  'read-history': [
    {
      entries: [{ entryId: 'entry-1', revision: '3', kind: 'user', payload: { a: [1, null] } }],
      next: null,
      exhausted: true,
      scannedThrough: '3',
      upper: '7',
    },
    { entries: [], next: 'next-cursor', exhausted: false, scannedThrough: '', upper: '7' },
    {
      entries: [{ entryId: '22', revision: '3', kind: 'message.user', payload: {} }],
      next: 'next-cursor',
      exhausted: false,
      scannedThrough: '0',
      upper: '7',
      from: 'another-session-0001',
    },
    { entries: [], next: null, exhausted: true, scannedThrough: '0', upper: '7', segment: 2 },
    {
      entries: [
        {
          entryId: '23',
          revision: '4',
          kind: 'message.assistant',
          payload: null,
          withheld: { bytes: 2097152 },
        },
      ],
      next: null,
      exhausted: true,
      scannedThrough: '23',
      upper: '7',
    },
  ],
  'read-history-entry': [
    { text: '{"role":"assist', next: 15 },
    { text: 'ant"}', next: null },
  ],
  'archive-session': [
    { kind: 'archived', controlId: 'control', runs: 1, backgroundCalls: 0 },
    { kind: 'already-archived', controlId: 'control' },
  ],
  'unarchive-session': [
    { kind: 'unarchived', controlId: 'control' },
    { kind: 'not-archived', controlId: 'control' },
  ],
  'reload-session': [{ kind: 'handed-over' }, { kind: 'adopted' }, { kind: 'no-change' }],
  'compact-session': [
    { kind: 'accepted', starts: 'compact-only-run' },
    { kind: 'accepted', starts: 'before-next-request' },
    { kind: 'accepted', starts: 'after-this-run' },
    { kind: 'already', starts: null },
    { kind: 'recalled', starts: null },
  ],
  'take-back-input': [{ recovered: false }, { recovered: true }],
  'withdraw-input': [
    { kind: 'withdrawn', recovered: false },
    { kind: 'already-accepted', recovered: true },
  ],
  'select-loop': [
    { controlId: 'control', loop: 'careful' },
    { controlId: 'control', loop: null },
  ],
  'read-loop-selection': [
    { loop: 'careful', revision: '7' },
    { loop: null, revision: '7' },
    { loop: 'careful', selected: 'named', revision: '7' },
    { loop: 'sha256:1', selected: 'graph', revision: '7' },
    { loop: null, selected: 'none', revision: '7' },
  ],
  'read-call-record': [
    { request: { instruction: '读', n: [1, null] }, answer: { kind: 'withdrawn' } },
  ],
  'cancel-run': [
    { kind: 'requested', controlId: 'control', run: 'run-1' },
    {
      kind: 'ended',
      controlId: 'control',
      run: 'run-1',
      terminal: { outcome: 'cancelled', source },
    },
    {
      kind: 'ended',
      controlId: 'control',
      run: 'run-1',
      terminal: { outcome: 'handed-off', source },
    },
  ],
  'stop-call': [
    { kind: 'requested', controlId: 'control', producer },
    {
      kind: 'ended',
      controlId: 'control',
      producer,
      terminal: { version: '2', outcome: 'interrupted', source },
    },
  ],
}

const tenantId = readTenantText(tenant)

function expectedRequest(sample: Readonly<Record<string, unknown>>): unknown {
  return {
    ...sample,
    ...(Object.hasOwn(sample, 'tenant') ? { tenant: tenantId } : {}),
    ...(Object.hasOwn(sample, 'message') ? { message: tree(sample.message) } : {}),
  }
}

function expectedSuccess(sample: Readonly<Record<string, unknown>>): unknown {
  if (Object.hasOwn(sample, 'request') && Object.hasOwn(sample, 'answer'))
    return { request: tree(sample.request), answer: tree(sample.answer) }
  if (!Array.isArray(sample.entries)) return sample
  const entries = sample.entries as readonly Readonly<Record<string, unknown>>[]
  return { ...sample, entries: entries.map(entry => ({ ...entry, payload: tree(entry.payload) })) }
}

const operations = Object.keys(validBodies) as Name[]
const cases = (samples: Samples) =>
  operations.flatMap(name => samples[name].map(sample => [name, sample] as const))

describe('request bodies', () => {
  it.each(cases(validBodies))(
    '%s: a body the old family accepts reads to the same value',
    (name, sample) => {
      const value = expectRoundTrip(sessionProtocol.operations[name].body, sample)
      expect(value).toEqual(expectedRequest(sample))
    },
  )

  it.each(cases(invalidBodies))('%s: a body the old family rejects is rejected', (name, sample) => {
    expect(readNew(sessionProtocol.operations[name].body, sample).ok).toBe(false)
  })

  it('create-session may leave definition out, which the old family refused', () => {
    const sample = { createCallId: 'call', purpose: 'chat' }
    expect(expectRoundTrip(sessionProtocol.operations['create-session'].body, sample)).toEqual(
      sample,
    )
  })
})

describe('outcome bodies', () => {
  const sameAsOld = cases(successBodies).filter(([name]) => name !== 'read-history')
  it.each(sameAsOld)('%s: a succeeded body reads to the old value', (name, sample) => {
    const value = expectRoundTrip(sessionProtocol.operations[name].outcomes.succeeded, sample)
    expect(value).toEqual(expectedSuccess(sample))
  })

  it.each(successBodies['read-history'])(
    'read-history: the page is the old page plus the pinned revision `upper`',
    sample => {
      const { upper, ...oldPage } = sample
      const codec = sessionProtocol.operations['read-history'].outcomes.succeeded
      expect(expectRoundTrip(codec, sample)).toEqual({
        ...(expectedSuccess(oldPage) as object),
        upper,
      })
      expect(readNew(codec, oldPage).ok).toBe(false)
      expect(readNew(codec, { ...oldPage, upper: 7 }).ok).toBe(false)
    },
  )

  it.each(['create-session', 'send-input'] as const)(
    '%s: limited carries resource and limit',
    name => {
      const sample = { resource: 'input-bytes', limit: 65536 }
      expect(expectRoundTrip(sessionProtocol.operations[name].outcomes.limited, sample)).toEqual(
        sample,
      )
      const wrong = { resource: 'sessions', limit: 1 }
      expect(readNew(sessionProtocol.operations[name].outcomes.limited, wrong)).toMatchObject({
        ok: false,
      })
    },
  )

  it('a refused input may say which field and why, from revision 3', () => {
    for (const name of ['send-input', 'interrupt-input'] as const) {
      const codec = sessionProtocol.operations[name].outcomes.invalid
      expect(
        expectRoundTrip(codec, { field: 'value.message', reason: 'no such command: /nope' }),
      ).toEqual({ field: 'value.message', reason: 'no such command: /nope' })
      expect(readNew(codec, { reason: 3 }).ok).toBe(false)
    }
  })

  // A refused input says its field and reason from revision 3, a refused creation from revision 15.
  const SAYS_WHY: readonly string[] = ['send-input', 'interrupt-input', 'create-session']

  it('every other outcome with a codec has an empty body, as before', () => {
    for (const name of operations)
      for (const [outcome, codec] of Object.entries(sessionProtocol.operations[name].outcomes)) {
        if (outcome === 'succeeded' || outcome === 'limited' || codec === true) continue
        if (name === 'reload-session' && ['invalid', 'frozen', 'conflict'].includes(outcome))
          continue
        if (name === 'compact-session' && ['frozen', 'conflict'].includes(outcome)) continue
        if (name === 'select-loop' && ['invalid', 'no-change'].includes(outcome)) continue
        expect(expectRoundTrip(codec, {})).toEqual({})
        if (outcome === 'invalid' && SAYS_WHY.includes(name)) continue
        expect(readNew(codec, { reason: 'x' }).ok).toBe(false)
      }
  })
})

describe('select-loop', () => {
  it('says the loop it left unchanged, and why a name cannot be chosen', () => {
    const { outcomes } = sessionProtocol.operations['select-loop']
    expect(expectRoundTrip(outcomes['no-change'], { loop: 'careful' })).toEqual({ loop: 'careful' })
    expect(expectRoundTrip(outcomes['no-change'], { loop: null })).toEqual({ loop: null })
    for (const reason of ['unknown-name', 'disabled'])
      expect(expectRoundTrip(outcomes.invalid, { reason, detail: null })).toEqual({
        reason,
        detail: null,
      })
    expect(
      expectRoundTrip(outcomes.invalid, { reason: 'disabled', detail: 'the tenant disabled it' }),
    ).toEqual({ reason: 'disabled', detail: 'the tenant disabled it' })
    expect(readNew(outcomes.invalid, { reason: 'missing', detail: null })).toMatchObject({
      ok: false,
      rejection: { at: ['reason'] },
    })
  })

  it('is new in revision 6, with the read of the selection', () => {
    expect(sessionProtocol.operations['select-loop'].since).toBe(6)
    expect(sessionProtocol.operations['read-loop-selection'].since).toBe(6)
  })

  it('reads one record of the loop by its entry, new in revision 11', () => {
    expect(sessionProtocol.operations['read-call-record'].since).toBe(11)
  })
})

describe('reload-session', () => {
  it('says why it is refused: the reason the candidate is not used, and which tool froze the session', () => {
    const { outcomes } = sessionProtocol.operations['reload-session']
    expect(expectRoundTrip(outcomes.invalid, { reason: 'the new version is refused' })).toEqual({
      reason: 'the new version is refused',
    })
    expect(expectRoundTrip(outcomes.frozen, { capability: 'wordcount' })).toEqual({
      capability: 'wordcount',
    })
    expect(expectRoundTrip(outcomes.frozen, { capability: null })).toEqual({ capability: null })
    expect(readNew(outcomes.invalid, {}).ok).toBe(false)
  })

  it('says why the run could not be handed over: a cancel came first, another advancer, or the session moved', () => {
    const { outcomes } = sessionProtocol.operations['reload-session']
    for (const reason of ['cancelled', 'not-current', 'changed'])
      expect(expectRoundTrip(outcomes.conflict, { reason })).toEqual({ reason })
    expect(readNew(outcomes.conflict, { reason: 'other' }).ok).toBe(false)
    expect(readNew(outcomes.conflict, {}).ok).toBe(false)
  })
})

const STANDING = {
  relation: 'main',
  parent: null,
  origin: null,
  root: session,
  depth: 0,
  attendance: 'attended',
  definition: 'coding',
}
const CHILD = { relation: 'child', parent: session, depth: 1, attendance: 'unattended' }
// A row as a server before these fields writes it: it still reads.
const OLD_ROW = {
  session,
  createdAt: null,
  lastActivityAt: null,
  lifecycle: 'dormant',
  title: null,
}

describe('list-sessions', () => {
  const listing = sessionProtocol.operations['list-sessions']
  const row = {
    session,
    createdAt: '2026-11-13T01:02:03Z',
    lastActivityAt: null,
    lifecycle: 'dormant',
    title: null,
    ...STANDING,
  }

  it.each([
    [{ tenant, cursor: null }],
    [{ tenant, cursor: 'opaque-cursor', limit: 20 }],
    [{ tenant, cursor: null, relation: 'child', parent: session, attendance: 'unattended' }],
    [{ tenant, cursor: null, relation: null, parent: null, attendance: null, definition: null }],
    [{ tenant, cursor: null, definition: 'coding' }],
    [{ tenant, cursor: null, conversations: true }],
    [{ tenant, cursor: null, conversations: false }],
    [{ tenant, cursor: null, workspace: 'wsp_shop', withWorkspaces: true }],
    [{ tenant, cursor: null, workspace: null }],
  ])('reads a body and writes it back as it was', sample => {
    expectRoundTrip(listing.body, sample)
  })

  it('narrows to the conversations a person returns to from revision 17; an earlier caller cannot ask for it', () => {
    const asked = tree({ tenant, cursor: null, conversations: true })
    expect(listing.body.read(asked, limits, 17).ok).toBe(true)
    expect(listing.body.read(asked, limits, 16).ok).toBe(false)
    expect(readNew(listing.body, { tenant, cursor: null, conversations: 'yes' }).ok).toBe(false)
    const archived = sessionProtocol.operations['list-archived-sessions'].body
    expectRoundTrip(archived, { tenant, cursor: null, conversations: true })
  })

  it.each([
    ['without a cursor', { tenant }],
    ['with a limit of zero', { tenant, cursor: null, limit: 0 }],
    ['with a text limit', { tenant, cursor: null, limit: '5' }],
    ['with the old includeArchived', { tenant, cursor: null, includeArchived: true }],
    ['with a tenant that is no tenant', { tenant: 'not-a-tenant', cursor: null }],
    ['with a field it does not have', { tenant, cursor: null, extra: 1 }],
    ['with a relation it does not know', { tenant, cursor: null, relation: 'sibling' }],
    ['with an attendance it does not know', { tenant, cursor: null, attendance: 'nobody' }],
    ['with a parent that is no session', { tenant, cursor: null, parent: 7 }],
  ])('refuses a body %s', (_label, sample) => {
    expect(readNew(listing.body, sample).ok).toBe(false)
  })

  it.each([
    [{ sessions: [], next: null, completeness: 'complete' }],
    [{ sessions: [row], next: 'next-cursor', completeness: 'partial' }],
    [{ sessions: [{ ...row, ...CHILD }], next: null, completeness: 'complete' }],
    [{ sessions: [OLD_ROW], next: null, completeness: 'complete' }],
    [
      {
        sessions: [{ ...row, workspaces: [{ workspace: 'wsp_shop', name: 'shop' }] }],
        next: null,
        completeness: 'complete',
        workspaces: [{ workspace: 'wsp_shop', name: 'shop' }],
        moreWorkspaces: true,
      },
    ],
    [
      {
        sessions: [{ ...row, relation: 'handoff', origin: session }],
        next: null,
        completeness: 'complete',
      },
    ],
    [
      {
        sessions: [{ ...row, title: 'hello', lifecycle: 'archived' }],
        next: null,
        completeness: 'complete',
      },
    ],
  ])('reads a succeeded body and writes it back as it was', sample => {
    expectRoundTrip(listing.outcomes.succeeded, sample)
  })

  it.each([
    ['without completeness', { sessions: [], next: null }],
    ['with another completeness', { sessions: [], next: null, completeness: 'full' }],
    [
      'with another lifecycle',
      { sessions: [{ ...row, lifecycle: 'paused' }], next: null, completeness: 'complete' },
    ],
    [
      'with a time that is not an instant',
      { sessions: [{ ...row, createdAt: 'yesterday' }], next: null, completeness: 'complete' },
    ],
    [
      'with a row without a title',
      { sessions: [{ ...row, title: undefined }], next: null, completeness: 'complete' },
    ],
    [
      'with a row of a relation it does not know',
      { sessions: [{ ...row, relation: 'sibling' }], next: null, completeness: 'complete' },
    ],
    [
      'with a row of a negative depth',
      { sessions: [{ ...row, depth: -1 }], next: null, completeness: 'complete' },
    ],
  ])('refuses a succeeded body %s', (_label, sample) => {
    expect(readNew(listing.outcomes.succeeded, sample).ok).toBe(false)
  })

  it('answers invalid with an empty body', () => {
    expect(expectRoundTrip(listing.outcomes.invalid, {})).toEqual({})
    expect(readNew(listing.outcomes.invalid, { reason: 'x' }).ok).toBe(false)
  })
})

describe('list-archived-sessions', () => {
  const listing = sessionProtocol.operations['list-archived-sessions']
  const row = {
    session,
    createdAt: null,
    lastActivityAt: '2026-11-13T01:02:03Z',
    lifecycle: 'archived',
    title: 'old work',
    ...STANDING,
    archivedAt: '2026-11-14T00:00:00Z',
    archivedBy: 'person',
  }

  it.each([
    [{ tenant, cursor: null }],
    [
      {
        tenant,
        cursor: 'opaque-cursor',
        limit: 20,
        from: '2026-11-01T00:00:00Z',
        to: null,
        by: 'auto',
        titleContains: '构建',
      },
    ],
  ])('reads a body and writes it back as it was', sample => {
    expectRoundTrip(listing.body, sample)
  })

  it.each([
    ['with a time that is no instant', { tenant, cursor: null, from: 'yesterday' }],
    ['with another way of archiving', { tenant, cursor: null, by: 'robot' }],
    ['with a numeric title part', { tenant, cursor: null, titleContains: 3 }],
  ])('refuses a body %s', (_label, sample) => {
    expect(readNew(listing.body, sample).ok).toBe(false)
  })

  it.each([
    [{ sessions: [row], next: null, completeness: 'complete' }],
    [
      {
        sessions: [{ ...row, archivedAt: null, archivedBy: null }],
        next: 'n',
        completeness: 'partial',
      },
    ],
  ])('reads a succeeded body and writes it back as it was', sample => {
    expectRoundTrip(listing.outcomes.succeeded, sample)
  })

  it('refuses an item without the archive fields', () => {
    const { archivedAt: _at, archivedBy: _by, ...plain } = row
    expect(
      readNew(listing.outcomes.succeeded, {
        sessions: [plain],
        next: null,
        completeness: 'complete',
      }),
    ).toMatchObject({ ok: false })
  })
})

describe('withdraw-input', () => {
  it('is new in revision 7 and answers one of the two decisions, saying whether it recalled one', () => {
    const operation = sessionProtocol.operations['withdraw-input']
    expect(operation.since).toBe(7)
    expect(readNew(operation.outcomes.succeeded, { kind: 'dropped', recovered: false }).ok).toBe(
      false,
    )
    expect(readNew(operation.outcomes.succeeded, { kind: 'withdrawn' }).ok).toBe(false)
  })
})
