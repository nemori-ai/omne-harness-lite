import { describe, expect, it } from 'vitest'
import { workspaceProtocol } from '@omne-harness/workspace-protocol'
import { expectRoundTrip, readSample, tenant } from './fixtures/samples.ts'

const { operations, observations } = workspaceProtocol
const ON_TARGET = ['grant-participation', 'grant-admin', 'revoke-admin', 'remove'] as const
const ON_SELF = ['leave', 'destroy'] as const
const CHANGES = [...ON_TARGET, ...ON_SELF]
const QUERIED: readonly string[] = ['register', 'associate', 'dissociate', ...CHANGES]
const COMMITS: readonly string[] = [...QUERIED, 'claim']
const FILES = ['list-files', 'look-at-file', 'read-file', 'find-files']
const READS = ['list', 'describe', ...FILES, ...QUERIED.map(name => `query-${name}`)]
const workspace = 'wsp_00000000000000000000000001'
const instance = 'wsi_00000000000000000000000001'
const registered = { workspace, instance, type: 'directory' }
const registration = { tenant, operation: 'op-1', address: '/Users/me/projects/blog' }

describe('workspace/v1', () => {
  it('is workspace major 1: six reads, ten commits, a query for each commit but the claim, and one observation', () => {
    expect([workspaceProtocol.name, workspaceProtocol.major]).toEqual(['workspace', 1])
    expect(Object.keys(operations).sort()).toEqual([...READS, ...COMMITS].sort())
    expect(Object.keys(observations)).toEqual(['observe-files'])
    for (const [name, operation] of Object.entries(operations)) {
      expect([name, operation.effect]).toEqual([name, READS.includes(name) ? 'read' : 'commit'])
      expect([name, operation.identity, operation.limit, operation.countsAsAccess]).toEqual([
        name,
        'login',
        'small',
        true,
      ])
    }
  })

  it('gives the commit an answer for nothing changed and for an unknown result, and no read either', () => {
    for (const [name, operation] of Object.entries(operations)) {
      const outcomes = Object.keys(operation.outcomes)
      expect([name, outcomes.includes('unknown')]).toEqual([name, COMMITS.includes(name)])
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
      { kind: 'named', name: 'Alice' },
      { kind: 'another-participant' },
      { kind: 'unknown' },
    ])
      expectRoundTrip(frame, {
        kind: 'changed',
        change: { files: ['a'], moved: [{ from: 'a', to: 'b' }], by },
      })
  })
})
