import { describe, expect, it } from 'vitest'
import { workspaceProtocol } from '@omne-harness/workspace-protocol'
import { expectRoundTrip, readSample, tenant } from './fixtures/samples.ts'

const { operations, observations } = workspaceProtocol
const ON_TARGET = ['grant-participation', 'grant-admin', 'revoke-admin', 'remove'] as const
const ON_SELF = ['leave', 'destroy'] as const
const CHANGES = [...ON_TARGET, ...ON_SELF, 'set-rules-reach'] as const
const QUERIED: readonly string[] = ['register', 'associate', 'dissociate', ...CHANGES]
const COPIES = [
  'undo-landing',
  'redo-landing',
  'sort-out-landing',
  'discard-copy',
  'bring-back-copy',
]
const OF_COPIES: readonly string[] = [...COPIES, 'continue-copy']
const COMMITS: readonly string[] = [...QUERIED, 'claim', ...OF_COPIES]
const FILES = ['list-files', 'look-at-file', 'read-file', 'find-files']
const LATER_READS = ['seek-file']
const LONG = ['write-file', 'send-file-part', 'merge-files', 'read-conventions']
const WRITES = ['write-file', 'send-file-part', 'declare-convention']
const AROUND = ['query-write-file', 'merge-files', 'read-overwritten', 'read-changes']
const CONVENTIONS = ['read-conventions', 'query-declare-convention']
const READS = [
  'list',
  'describe',
  ...FILES,
  ...LATER_READS,
  ...AROUND,
  ...CONVENTIONS,
  ...[...QUERIED, ...OF_COPIES].map(name => `query-${name}`),
  'list-copies',
  'look-at-copy',
  'list-landings',
  'read-landing',
  'read-landed-file',
]
const workspace = 'wsp_00000000000000000000000001'
const instance = 'wsi_00000000000000000000000001'
const registered = { workspace, instance, type: 'directory' }
const registration = { tenant, operation: 'op-1', address: '/Users/me/projects/blog' }

describe('workspace/v1', () => {
  it('is workspace major 1: reads, commits, a query for each commit but a part and the claim, and two observations', () => {
    expect([workspaceProtocol.name, workspaceProtocol.major]).toEqual(['workspace', 1])
    expect(Object.keys(operations).sort()).toEqual([...READS, ...COMMITS, ...WRITES].sort())
    expect(Object.keys(observations)).toEqual(['observe-files', 'observe-copies'])
    for (const [name, operation] of Object.entries(operations)) {
      expect([name, operation.effect]).toEqual([name, READS.includes(name) ? 'read' : 'commit'])
      expect([name, operation.identity, operation.limit, operation.countsAsAccess]).toEqual([
        name,
        'login',
        LONG.includes(name) ? 'input' : 'small',
        true,
      ])
    }
  })

  it('gives the commit an answer for nothing changed and for an unknown result, and no read either', () => {
    for (const [name, operation] of Object.entries(operations)) {
      const outcomes = Object.keys(operation.outcomes)
      expect([name, outcomes.includes('unknown')]).toEqual([
        name,
        [...COMMITS, ...WRITES].includes(name),
      ])
      expect([name, outcomes.includes('no-change')]).toEqual([name, COMMITS.includes(name)])
      for (const fixed of ['denied', 'basis-unavailable', 'protocol-rejected'])
        expect([name, fixed, outcomes.includes(fixed)]).toEqual([name, fixed, true])
    }
  })
})

describe('claiming a directory', () => {
  it('carries the operation name and the address, and answers the instance and how it came to be one', () => {
    const { body, outcomes } = operations.claim
    const claiming = { tenant, operation: 'op-1', address: '/Users/me/projects/blog' }
    expectRoundTrip(body, claiming)
    for (const bad of [
      { ...claiming, address: '' },
      { ...claiming, operation: '' },
      { ...claiming, type: 'git' },
    ])
      expect([bad, readSample(body, bad).ok]).toEqual([bad, false])
    for (const by of ['known', 'associated', 'registered']) {
      expectRoundTrip(outcomes.succeeded, { workspace, instance, by })
      expectRoundTrip(outcomes['no-change'], { workspace, instance, by })
    }
    expect(readSample(outcomes.succeeded, { workspace, instance, by: 'other' }).ok).toBe(false)
  })
})

describe('registering', () => {
  it('carries the operation name, the address and an optional type; the query takes the same body', () => {
    for (const name of ['register', 'query-register'] as const) {
      expectRoundTrip(operations[name].body, registration)
      expectRoundTrip(operations[name].body, { ...registration, type: 'git' })
      for (const bad of [
        { ...registration, operation: '' },
        { ...registration, address: '' },
        { ...registration, type: '' },
        { ...registration, type: null },
        { ...registration, tenant: 'nobody' },
        { tenant, operation: 'op-1' },
        { ...registration, extra: true },
      ])
        expect([name, bad, readSample(operations[name].body, bad).ok]).toEqual([name, bad, false])
    }
  })

  it('answers the workspace, the instance and the type, or a reason, or nothing', () => {
    expectRoundTrip(operations.register.outcomes.succeeded, registered)
    expectRoundTrip(operations.register.outcomes['no-change'], registered)
    expectRoundTrip(operations.register.outcomes.invalid, { reason: 'occupied' })
    expectRoundTrip(operations.register.outcomes.conflict, {})
    expectRoundTrip(operations['query-register'].outcomes.succeeded, registered)
    expectRoundTrip(operations['query-register'].outcomes['not-committed'], {})
    expect(readSample(operations.register.outcomes.succeeded, { workspace, instance }).ok).toBe(
      false,
    )
    expect(readSample(operations.register.outcomes.invalid, { reason: '' }).ok).toBe(false)
  })
})

describe('listing and describing', () => {
  const summary = { workspace, type: 'directory', standing: 'owner' }

  it('lists the workspaces of the tenant with its standing in each', () => {
    expectRoundTrip(operations.list.body, { tenant })
    expectRoundTrip(operations.list.outcomes.succeeded, { workspaces: [] })
    expectRoundTrip(operations.list.outcomes.succeeded, {
      workspaces: [
        summary,
        { ...summary, standing: 'participant' },
        { ...summary, standing: 'admin' },
      ],
    })
    expect(
      readSample(operations.list.outcomes.succeeded, {
        workspaces: [{ ...summary, standing: 'none' }],
      }).ok,
    ).toBe(false)
  })

  it('describes one workspace with each instance and what a look at it found', () => {
    expectRoundTrip(operations.describe.body, { tenant, workspace })
    expect(readSample(operations.describe.body, { tenant, workspace: '' }).ok).toBe(false)
    const at = (availability: unknown) => ({ instance, address: '/a', availability })
    expectRoundTrip(operations.describe.outcomes.succeeded, {
      ...summary,
      instances: [
        at({ kind: 'available', directory: '/a', basis: 'unpinned' }),
        at({ kind: 'unavailable', reason: 'not-found' }),
        at({ kind: 'unknown' }),
      ],
    })
    expectRoundTrip(operations.describe.outcomes['not-found'], {})
    for (const bad of [
      { kind: 'available', directory: '/a' },
      { kind: 'gone' },
      { kind: 'unavailable' },
    ])
      expect(
        readSample(operations.describe.outcomes.succeeded, { ...summary, instances: [at(bad)] }).ok,
      ).toBe(false)
  })
})

describe('changing who takes part, leaving and destroying', () => {
  const other = JSON.stringify({
    organization: 'org_00000000000000000000000001',
    account: 'acc_00000000000000000000000001',
  })
  const ending = { tenant, operation: 'op-2', workspace }

  it('a change to another tenant names the workspace and the target; its query takes the same body', () => {
    for (const change of ON_TARGET)
      for (const name of [change, `query-${change}`] as const) {
        const body = operations[name].body
        expectRoundTrip(body, { ...ending, target: other })
        for (const bad of [
          ending,
          { ...ending, target: 'nobody' },
          { ...ending, target: other, operation: '' },
          { ...ending, target: other, workspace: '' },
          { ...ending, target: other, extra: true },
        ])
          expect([name, bad, readSample(body, bad).ok]).toEqual([name, bad, false])
      }
  })

  it('leaving and destroying name the workspace and no target', () => {
    for (const change of ON_SELF)
      for (const name of [change, `query-${change}`] as const) {
        const body = operations[name].body
        expectRoundTrip(body, ending)
        for (const bad of [
          { ...ending, target: other },
          { tenant, operation: 'op-2' },
        ])
          expect([name, bad, readSample(body, bad).ok]).toEqual([name, bad, false])
      }
  })

  it('how far the rules reach is said of the workspace for oneself, in one of two words', () => {
    for (const name of ['set-rules-reach', 'query-set-rules-reach'] as const) {
      const { body } = operations[name]
      for (const rules of ['everywhere', 'own-files']) expectRoundTrip(body, { ...ending, rules })
      for (const bad of [
        ending,
        { ...ending, rules: 'always' },
        { ...ending, rules: 'everywhere', target: other },
      ])
        expect([name, bad, readSample(body, bad).ok]).toEqual([name, bad, false])
    }
  })

  it('a change answers nothing, or a reason; its query answers whether it was committed', () => {
    for (const change of CHANGES) {
      const { outcomes } = operations[change]
      expectRoundTrip(outcomes.succeeded, {})
      expectRoundTrip(outcomes['no-change'], {})
      expectRoundTrip(outcomes.conflict, {})
      expectRoundTrip(outcomes.invalid, { reason: 'not-a-participant' })
      expect(readSample(outcomes.invalid, {}).ok).toBe(false)
      const query = operations[`query-${change}`].outcomes
      expectRoundTrip(query.succeeded, {})
      expectRoundTrip(query['not-committed'], {})
      expect(Object.keys(query)).not.toContain('invalid')
    }
  })
})

describe('associating and dissociating an instance', () => {
  const named = { tenant, operation: 'op-3', workspace }
  const associating = { ...named, address: '/work/feature' }
  const dissociating = { ...named, instance: 'wsi_00000000000000000000000002' }

  it('an association names the workspace and an address, and answers the instance; its query takes the same body', () => {
    for (const name of ['associate', 'query-associate'] as const) {
      expectRoundTrip(operations[name].body, associating)
      for (const bad of [named, { ...associating, address: 7 }, { ...associating, instance: 'x' }])
        expect([name, bad, readSample(operations[name].body, bad).ok]).toEqual([name, bad, false])
      expectRoundTrip(operations[name].outcomes.succeeded, { instance: dissociating.instance })
      expect(readSample(operations[name].outcomes.succeeded, {}).ok).toBe(false)
    }
    expectRoundTrip(operations.associate.outcomes['no-change'], { instance: dissociating.instance })
    expectRoundTrip(operations.associate.outcomes.invalid, { reason: 'not-the-same-resource' })
    expectRoundTrip(operations.associate.outcomes.conflict, {})
    expectRoundTrip(operations['query-associate'].outcomes['not-committed'], {})
  })

  it('a dissociation names the workspace and the instance, and answers nothing', () => {
    for (const name of ['dissociate', 'query-dissociate'] as const) {
      expectRoundTrip(operations[name].body, dissociating)
      for (const bad of [named, { ...dissociating, address: '/a' }])
        expect([name, bad, readSample(operations[name].body, bad).ok]).toEqual([name, bad, false])
      expectRoundTrip(operations[name].outcomes.succeeded, {})
    }
    expectRoundTrip(operations.dissociate.outcomes.invalid, { reason: 'not-found' })
  })
})

describe('the files of an instance', () => {
  const at = { tenant, workspace, instance, path: 'src' }
  const skipped = [{ why: 'binary', count: 2, first: ['a.png', 'b\nc.png'] }]

  it('every operation names the instance and a path, and says of nothing there what is missing', () => {
    for (const name of FILES as ('list-files' | 'look-at-file' | 'read-file' | 'find-files')[]) {
      const { body, outcomes, since } = operations[name]
      const asked = name === 'find-files' ? { ...at, pattern: { by: 'name', name: 'cart' } } : at
      expect(since).toBe(2)
      expectRoundTrip(body, asked)
      for (const bad of [
        { ...asked, path: '' },
        { ...asked, instance: undefined },
        { ...asked, root: '/etc' },
      ])
        expect([name, bad, readSample(body, bad).ok]).toEqual([name, bad, false])
      expectRoundTrip(outcomes['not-found'], { what: 'path' })
      expectRoundTrip(outcomes['not-found'], { what: 'instance', reason: 'replaced' })
      expect(readSample(outcomes['not-found'], { what: 'instance' }).ok).toBe(false)
      expectRoundTrip(outcomes.invalid, { reason: 'through-link' })
    }
  })

  it('lists a page of files, directories and links, whatever their names are', () => {
    const { body, outcomes } = operations['list-files']
    expectRoundTrip(body, { ...at, after: 'a\nb', limit: 100 })
    const entries = [
      { name: 'a\u0001.ts', ignored: false, kind: 'file', bytes: 0, modifiedMs: 1 },
      { name: '中文', ignored: true, kind: 'directory', modifiedMs: 1 },
      { name: 'out', ignored: false, kind: 'link' },
    ]
    expectRoundTrip(outcomes.succeeded, { entries, skipped, next: 'out' })
    expectRoundTrip(outcomes.succeeded, { entries: [], skipped: [], next: null })
    for (const { name: _, ...look } of entries)
      expectRoundTrip(operations['look-at-file'].outcomes.succeeded, look)
    const untimed = { name: 'x', ignored: false, kind: 'file', bytes: 0 }
    expect(readSample(outcomes.succeeded, { entries: [untimed], skipped: [], next: null }).ok).toBe(
      false,
    )
  })

  it('says of a file whether it can be written here, and why not; a client of an older revision reads the rest', () => {
    const { succeeded } = operations['look-at-file'].outcomes
    const file = { ignored: false, kind: 'file', bytes: 0, modifiedMs: 1 }
    expectRoundTrip(succeeded, { ...file, saving: { kind: 'offered' } })
    for (const why of ['platform', 'file-system', 'nowhere-to-keep', 'no-access', 'too-large'])
      expectRoundTrip(succeeded, { ...file, saving: { kind: 'absent', why } })
    expect(readSample(succeeded, { ...file, saving: { kind: 'absent' } }).ok).toBe(false)
  })

  it('gives a file the mark it is found by once it was moved, and says where it is now or how far it looked', () => {
    const { body, outcomes, since } = operations['seek-file']
    expect(since).toBe(6)
    expectRoundTrip(body, { ...at, mark: '7:9' })
    expect(readSample(body, at).ok).toBe(false)
    expectRoundTrip(outcomes.succeeded, { path: 'lib/a.ts', isWhole: true })
    expectRoundTrip(outcomes.succeeded, { path: null, isWhole: false })
    expectRoundTrip(outcomes['not-found'], { what: 'instance', reason: 'replaced' })
    const file = { ignored: false, kind: 'file', bytes: 0, modifiedMs: 1 }
    const { succeeded } = operations['look-at-file'].outcomes
    expectRoundTrip(succeeded, { ...file, mark: '7:9', spelled: 'src/Cart.ts' })
  })

  it('reads a part, with the version and the size of the whole', () => {
    const { body, outcomes } = operations['read-file']
    expectRoundTrip(body, { ...at, from: 0, limit: 512 })
    expect(readSample(body, { ...at, from: -1 }).ok).toBe(false)
    const part = { version: 'sha256:00', bytes: 9, from: 3, part: 'AAEC' }
    expectRoundTrip(outcomes.succeeded, part)
    expectRoundTrip(outcomes.succeeded, { ...part, part: '' })
  })

  it('finds by a name, a text or an expression, and goes on from a place', () => {
    const { body, outcomes } = operations['find-files']
    for (const pattern of [
      { by: 'name', name: '*.ts' },
      { by: 'text', text: ' ' },
      { by: 'regex', regex: '^a' },
    ])
      expectRoundTrip(body, {
        ...at,
        pattern,
        ignoreCase: true,
        everything: false,
        after: { path: 'src/a.ts', line: 3 },
        limit: 5,
      })
    expect(readSample(body, { ...at, pattern: { by: 'name', regex: 'a' } }).ok).toBe(false)
    const hits = [
      { path: 'src/a.ts', kind: 'file', line: { number: 3, excerpt: 'const a' } },
      { path: 'src', kind: 'directory', line: null },
    ]
    expectRoundTrip(outcomes.succeeded, { hits, skipped, end: { kind: 'complete' } })
    for (const stopped of ['hits', 'entries', 'time'])
      expectRoundTrip(outcomes.succeeded, {
        hits: [],
        skipped: [],
        end: { kind: 'more', after: { path: 'src/a.ts' }, stopped },
      })
  })

  it('observes one instance: a frame says that files may have changed, and which when that is known', () => {
    const { open, frame, identity, since } = observations['observe-files']
    expect([identity, since]).toEqual(['login', 2])
    expectRoundTrip(open, { tenant, workspace, instance })
    expect(readSample(open, { tenant }).ok).toBe(false)
    expectRoundTrip(frame, { kind: 'changed' })
    for (const by of [
      { kind: 'named', name: 'agent' },
      { kind: 'named', name: 'person', who: 'person' },
      { kind: 'another-participant' },
      { kind: 'unknown' },
    ])
      expectRoundTrip(frame, {
        kind: 'changed',
        change: { files: ['a'], moved: [{ from: 'a', to: 'b' }], by },
      })
  })
})

describe('writing a file', () => {
  const operation = { id: 'w-1', atMs: 1_766_000_000_000 }
  const on = { tenant, workspace, instance, operation }
  const version = `sha256:${'0'.repeat(64)}`
  const whole = { kind: 'whole', bytes: 'AAEC' }
  const parts = { kind: 'parts', count: 3, version }

  it('takes a content whole or in parts, over a version or where nothing is, and what was seen of what goes away', () => {
    const { body, since } = operations['write-file']
    expect(since).toBe(3)
    const at = { ...on, path: 'src/a.ts' }
    const seen = { kind: 'file', version }
    for (const write of [
      { kind: 'put', content: whole, over: version },
      { kind: 'put', content: parts, over: null },
      { kind: 'make-directory' },
      { kind: 'move', to: 'src/b.ts', seen },
      { kind: 'remove', seen },
      { kind: 'remove', seen: { kind: 'directory', modifiedMs: 7 } },
    ])
      expectRoundTrip(body, { ...at, write })
    for (const bad of [
      { ...at, write: { kind: 'put', content: whole } },
      { ...at, write: { kind: 'remove' } },
      { ...at, operation: 'w-1', write: { kind: 'make-directory' } },
      { ...on, write: { kind: 'make-directory' } },
    ])
      expect([bad, readSample(body, bad).ok]).toEqual([bad, false])
  })

  it('answers what is there now, what is full, and why this delivery did nothing', () => {
    const { outcomes } = operations['write-file']
    expectRoundTrip(outcomes.succeeded, { version, overwritten: null, leftover: 'left' })
    expectRoundTrip(outcomes.succeeded, { version: null, overwritten: 'aside', leftover: null })
    expectRoundTrip(outcomes.conflict, { path: 'src/a.ts', present: version, overwritten: null })
    expectRoundTrip(outcomes.conflict, { path: 'a', present: null, overwritten: 'aside' })
    for (const room of [
      { what: 'disk' },
      { what: 'overwritten', freesAtMs: 7 },
      { what: 'too-large-to-keep', mostBytes: 7 },
    ])
      expectRoundTrip(outcomes.limited, room)
    for (const why of [
      { why: 'asked-before' },
      { why: 'forgotten', afterMs: 7 },
      { why: 'ahead', nowMs: 7 },
      { why: 'parts-missing', of: 'content', missing: [0, 2] },
      { why: 'parts-unseen', of: 'content' },
    ])
      expectRoundTrip(outcomes['not-committed'], why)
  })

  it('is asked about by its name, and answers how it ended', () => {
    const { body, outcomes } = operations['query-write-file']
    expectRoundTrip(body, on)
    for (const end of [
      { kind: 'written', version, overwritten: 'aside', leftover: 'left' },
      { kind: 'conflict', path: 'a', present: null, overwritten: null },
      { kind: 'refused', reason: 'shared' },
      { kind: 'full', room: { what: 'overwritten', freesAtMs: 7 } },
      { kind: 'absent' },
      { kind: 'unavailable' },
      { kind: 'unknown', overwritten: 'aside', leftover: null },
      { kind: 'instance-unavailable', reason: 'replaced' },
    ])
      expectRoundTrip(outcomes.succeeded, { kind: 'ended', end })
    expectRoundTrip(outcomes.succeeded, { kind: 'never-seen' })
    expectRoundTrip(outcomes.succeeded, { kind: 'forgotten', afterMs: 7 })
  })

  it('sends a long content in parts, each with its digest', () => {
    const { body, outcomes } = operations['send-file-part']
    for (const of of ['content', 'base', 'left', 'right'])
      expectRoundTrip(body, { ...on, of, index: 0, version, bytes: 'AAEC' })
    for (const why of ['other-bytes', 'too-late']) expectRoundTrip(outcomes.conflict, { why })
    expectRoundTrip(outcomes.limited, {})
  })

  it('merges three contents and says which side every change came from', () => {
    const { body, outcomes } = operations['merge-files']
    expectRoundTrip(body, { ...on, base: whole, left: parts, right: whole })
    const span = { start: 0, count: 1 }
    const spans = { base: span, left: span, right: span }
    const merged = { ...spans, by: 'right', merged: span }
    expectRoundTrip(outcomes.succeeded, { kind: 'merged', version, bytes: 3, changes: [merged] })
    expectRoundTrip(outcomes.succeeded, {
      kind: 'overlapping',
      overlaps: [spans],
      changes: [{ ...spans, by: 'both' }],
    })
    expectRoundTrip(outcomes.succeeded, { kind: 'not-lines' })
    expectRoundTrip(outcomes.unsupported, { reason: 'no git' })
    expectRoundTrip(outcomes['not-committed'], {
      why: 'parts-missing',
      of: 'left',
      missing: [1],
    })
  })

  it('reads what was put aside by the name the write gave, with the path it was written to', () => {
    const { body, outcomes } = operations['read-overwritten']
    const { operation: _, ...at } = on
    expectRoundTrip(body, { ...at, overwritten: 'aside', from: 3, limit: 5 })
    const part = { version, bytes: 9, from: 3, part: 'AAEC', path: 'src/a.ts', atMs: 7 }
    expectRoundTrip(outcomes.succeeded, part)
  })

  it('tells what was changed after a position: who did it by name or not, and each file of it', () => {
    const { body, outcomes } = operations['read-changes']
    const { operation: _, ...at } = on
    expectRoundTrip(body, { ...at, after: 0 })
    expect(readSample(body, { ...at }).ok).toBe(false)
    const files = [
      { kind: 'written', path: 'src/a.ts', version },
      { kind: 'written', path: 'src/a.ts', version: null },
      { kind: 'removed', path: 'src/b.ts' },
      { kind: 'moved', from: 'src/c.ts', path: 'lib/c.ts' },
    ]
    const changes = [
      { position: 3, by: { kind: 'agent' }, files },
      { position: 4, by: { kind: 'another-participant' }, files: [] },
    ]
    expectRoundTrip(outcomes.succeeded, { changes, position: 4, isAll: false, isWhole: true })
    expect(readSample(outcomes.succeeded, { changes, position: 4, isAll: false }).ok).toBe(false)
    expectRoundTrip(outcomes['not-found'], { what: 'instance', reason: 'replaced' })
  })
})

describe('the conventions of directories', () => {
  const on = { tenant, workspace, instance }
  const from = { plugin: 'obsidian-vault', version: 'sha256:1' }

  it('reads what is declared and what the directories looked at look like', () => {
    const { body, outcomes, since } = operations['read-conventions']
    expect(since).toBe(4)
    expectRoundTrip(body, { ...on, lookedAt: ['.', 'docs'] })
    expect(readSample(body, on).ok).toBe(false)
    const named = { path: 'docs', convention: 'obsidian-vault' }
    const directories = [
      { kind: 'in-effect', isThere: true, title: 'Obsidian 库' },
      { kind: 'not-installed', isThere: false, stocked: null },
      {
        kind: 'not-installed',
        isThere: true,
        stocked: { ...from, title: 'Obsidian 库', standing: 'disabled' },
      },
      { kind: 'conflict', by: ['a', 'b'] },
      { kind: 'uninterpreted', reason: 'undeclared' },
    ].map(standing => ({ ...named, writtenIn: 'shared', standing }))
    const proposal = { ...named, title: 'Obsidian 库', offer: '按知识库看' }
    expectRoundTrip(outcomes.succeeded, {
      declared: { kind: 'read', directories, total: 2_000 },
      proposed: [
        { ...proposal, from: null },
        { ...proposal, from },
      ],
    })
    for (const declared of [
      { kind: 'unreadable', file: '.omne/workspace.json', reason: 'line 1' },
      { kind: 'file-refused', file: '.omne/workspace.json', refused: 'is-link' },
    ])
      expectRoundTrip(outcomes.succeeded, { declared, proposed: [] })
  })

  const aside = [
    { what: 'overwritten', id: 'kept-1' },
    { what: 'leftover', id: 'kept-2' },
  ]

  it('declares one, a plugin first where one is needed, and says at which step it stopped', () => {
    const { body, outcomes, since } = operations['declare-convention']
    expect(since).toBe(4)
    const operation = { id: 'c-1', atMs: 7 }
    const asked = { ...on, path: 'docs', operation, convention: 'obsidian-vault' }
    expectRoundTrip(body, { ...asked, act: 'follow', into: 'shared', install: from })
    expectRoundTrip(body, { ...asked, act: 'withdraw', into: 'shared', install: null })
    expectRoundTrip(body, { ...asked, act: 'not-here', into: 'local', install: null })
    for (const odd of [
      { act: 'follow', into: 'elsewhere' },
      { act: 'forget', into: 'local' },
    ])
      expect(readSample(body, { ...asked, ...odd, install: null }).ok).toBe(false)
    expectRoundTrip(outcomes.succeeded, { changed: true, aside })
    const because = [
      { kind: 'conflict' },
      { kind: 'overridden' },
      { kind: 'unavailable' },
      { kind: 'unreadable', file: '.omne/workspace.json', reason: 'line 1' },
      { kind: 'file-refused', file: '.omne/workspace.json', refused: 'shared' },
      { kind: 'not-editable', file: '.omne/workspace.json' },
      { kind: 'refused', reason: 'is-link' },
      { kind: 'full', room: { what: 'disk' } },
    ]
    for (const each of because)
      expectRoundTrip(outcomes['not-committed'], {
        why: 'not-declared',
        isInstalled: true,
        because: each,
        aside,
      })
    for (const why of [
      { why: 'not-installed', reason: 'disabled', detail: null },
      { why: 'not-installed', reason: 'refused', detail: 'a word' },
      { why: 'forgotten', afterMs: 7 },
      { why: 'ahead', nowMs: 7 },
    ])
      expectRoundTrip(outcomes['not-committed'], why)
  })

  it('is asked about with the same body', () => {
    const { body, outcomes, since } = operations['query-declare-convention']
    expect(since).toBe(4)
    expect(body).toBe(operations['declare-convention'].body)
    for (const fate of [
      { kind: 'declared', aside },
      { kind: 'unknown' },
      { kind: 'not-declared', isInstalled: true, aside: [] },
      { kind: 'not-declared', isInstalled: null, aside },
    ])
      expectRoundTrip(outcomes.succeeded, fate)
  })
})
