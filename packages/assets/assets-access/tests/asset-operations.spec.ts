import type { AnswerOf } from '@omne-harness/access-cordis-contract'
import {
  capabilityId,
  type AssetRow,
  type CapabilityId,
  type CategoryEffect,
  type CategoryElsewhere,
  type CategoryPortrait,
  type PortraitAnswer,
} from '@omne-harness/assets'
import { assetsProtocol } from '@omne-harness/assets-protocol'
import { readJsonText, type JsonLimits, type JsonValue } from '@omne-harness/json-text'
import { describe, expect, it } from 'vitest'
import { createAssetsContribution } from '../src/contribution.ts'
import type {
  CategoriesPort,
  ChangeListener,
  ManagementPort,
  TargetTenantPrincipals,
} from '../src/ports.ts'
import { fixtureLogin, loginIdentity, type FixtureLogin } from './fixtures/world.ts'

const limits: JsonLimits = {
  maxBytes: 1_000_000,
  maxDepth: 50,
  maxItems: 10_000,
  maxMembers: 100,
  maxStringLength: 1_000_000,
  maxNumberLength: 100,
}

type Operations = (typeof assetsProtocol)['operations']
type Name =
  | 'list-assets'
  | 'describe-asset'
  | 'describe-asset-portrait'
  | 'create-asset'
  | 'begin-asset-upload'
  | 'append-asset-upload'
  | 'commit-asset-upload'
  | 'check-asset'
  | 'read-asset-version'
  | 'set-asset-enabled'
  | 'remove-asset'
  | 'query-asset-operation'
type Method = keyof ManagementPort

const ALICE = fixtureLogin('a')
const BOB = fixtureLogin('b')

function id(category: string, name: string): CapabilityId {
  const made = capabilityId(category, name)
  if (!made.ok) throw new Error('id')
  return made.id
}

const ROW: AssetRow = {
  capability: id('skill', 'review'),
  layer: 'tenant',
  asset: 'skill/review',
  version: 'sha256:00',
  selection: 'follow',
  enabled: false,
  holding: 'held-1',
  origin: 'customized',
  summary: { title: 'Review', description: 'Reviews.', facts: [{ name: 'files', text: '2' }] },
}
const ROW_WIRE = {
  category: 'skill',
  name: 'review',
  version: 'sha256:00',
  selection: 'follow',
  enabled: false,
  holding: 'held-1',
  origin: 'customized',
  summary: { title: 'Review', description: 'Reviews.', facts: [{ name: 'files', text: '2' }] },
}

const bodies = (target: FixtureLogin): Record<Name, unknown> => ({
  'list-assets': { tenant: target.tenantText, category: 'skill', after: null, limit: 10 },
  'describe-asset': { tenant: target.tenantText, category: 'skill', name: 'review' },
  'describe-asset-portrait': { tenant: target.tenantText, category: 'skill', name: 'review' },
  'create-asset': {
    tenant: target.tenantText,
    operation: 'op-1',
    category: 'note',
    name: 'a',
    body: { a: 1 },
  },
  'begin-asset-upload': {
    tenant: target.tenantText,
    operation: 'up-1',
    category: 'skill',
    name: 'review',
    manifest: [{ path: 'SKILL.md', bytes: 9 }],
  },
  'append-asset-upload': {
    tenant: target.tenantText,
    upload: 'up-1',
    path: 'SKILL.md',
    offset: 0,
    bytes: 'IyBSZXZpZXcK',
  },
  'commit-asset-upload': { tenant: target.tenantText, upload: 'up-1' },
  'check-asset': {
    tenant: target.tenantText,
    category: 'skill',
    name: 'review',
    expect: 'absent',
    content: { kind: 'upload', upload: 'up-1' },
  },
  'read-asset-version': {
    tenant: target.tenantText,
    category: 'skill',
    name: 'review',
    version: 'sha256:1',
    path: 'SKILL.md',
    offset: 4,
    limit: 2,
  },
  'set-asset-enabled': {
    tenant: target.tenantText,
    operation: 'op-2',
    holding: 'held-1',
    enabled: false,
  },
  'remove-asset': { tenant: target.tenantText, operation: 'op-3', holding: 'held-1' },
  'query-asset-operation': {
    tenant: target.tenantText,
    operation: 'op-2',
    request: { kind: 'set-asset-enabled', holding: 'held-1', enabled: false },
  },
})

const METHOD: Record<Name, Method> = {
  'list-assets': 'list',
  'describe-asset': 'describe',
  'describe-asset-portrait': 'describe',
  'create-asset': 'createFromData',
  'begin-asset-upload': 'beginUpload',
  'append-asset-upload': 'appendUpload',
  'commit-asset-upload': 'createFromUpload',
  'check-asset': 'check',
  'read-asset-version': 'readVersion',
  'set-asset-enabled': 'setEnabled',
  'remove-asset': 'remove',
  'query-asset-operation': 'recall',
}
const READS: readonly Name[] = [
  'list-assets',
  'describe-asset',
  'describe-asset-portrait',
  'check-asset',
  'read-asset-version',
  'query-asset-operation',
]
const NAMES = Object.keys(METHOD) as Name[]

function setup(categories?: CategoriesPort) {
  const calls: { method: Method; input: Record<string, unknown> }[] = []
  const state = {
    refusal: undefined as 'denied' | 'basis-unavailable' | 'throw' | undefined,
    face: true,
    answer: undefined as unknown,
    throws: false,
    hindrance: undefined as string | 'throw' | undefined,
  }
  const principals: TargetTenantPrincipals = {
    async actingFor(login, tenantText) {
      if (state.refusal === 'throw') throw new Error('identity is down')
      if (state.refusal !== undefined) return { refused: state.refusal }
      const caller = login as unknown as FixtureLogin
      return caller.tenantText === tenantText
        ? { ok: { account: caller.account } as never }
        : { refused: 'denied' }
    },
  }
  const face = new Proxy({} as ManagementPort, {
    get(_target, method: string) {
      return async (input: Record<string, unknown>) => {
        calls.push({ method: method as Method, input })
        if (state.throws) throw new Error('the reply was lost')
        return state.answer
      }
    },
  })
  const listeners: { tenant: string; listener: ChangeListener }[] = []
  const contribution = createAssetsContribution({
    settings: () => undefined,
    categories: () => categories,
    management: () => (state.face ? face : undefined),
    changes: () => ({
      subscribe(tenant, listener) {
        listeners.push({ tenant, listener })
        return () => {}
      },
    }),
    principals,
    async hindrance(_tenant, holding, category) {
      if (state.hindrance === 'throw') throw new Error('the governance is down')
      return state.hindrance && `${holding} of ${category ?? 'any'}: ${state.hindrance}`
    },
  })
  async function call<N extends Name>(name: N, target = ALICE, sample = bodies(target)[name]) {
    const read = readJsonText(JSON.stringify(sample), limits)
    if (read.kind !== 'ok') throw new Error('sample')
    const body = assetsProtocol.operations[name].body.read(read.value as JsonValue, limits)
    if (!body.ok) throw new Error(`${name} body did not read`)
    const handler = contribution.operations[name] as (
      context: unknown,
      value: unknown,
    ) => Promise<AnswerOf<Operations[N]>>
    return handler(
      { principal: loginIdentity(ALICE), messageId: 'm-1', signal: new AbortController().signal },
      body.value,
    )
  }
  return { state, calls, call, contribution, listeners }
}

function writes(name: Name, answer: Readonly<{ outcome: string; body?: unknown }>): boolean {
  if (!('body' in answer)) return true
  const outcomes = assetsProtocol.operations[name].outcomes as Record<string, unknown>
  const codec = outcomes[answer.outcome] as {
    write(value: unknown, at: JsonLimits): { ok: boolean }
  }
  return codec.write(answer.body, limits).ok
}

describe('the first two steps of every asset operation', () => {
  it.each(NAMES)(
    '%s: a login that may not act for the tenant is denied, and the face is not asked',
    async name => {
      const world = setup()
      expect(await world.call(name, BOB)).toEqual({ outcome: 'denied' })
      expect(world.calls).toEqual([])
    },
  )

  it.each(
    NAMES.flatMap(name =>
      (['denied', 'basis-unavailable', 'throw'] as const).map(refusal => [name, refusal] as const),
    ),
  )(
    '%s: the principal answering %s is answered as such, and the face is not asked',
    async (name, refusal) => {
      const world = setup()
      world.state.refusal = refusal
      expect(await world.call(name)).toEqual({
        outcome: refusal === 'denied' ? 'denied' : 'basis-unavailable',
      })
      expect(world.calls).toEqual([])
    },
  )

  it.each(NAMES)('%s: without the management face the answer is basis-unavailable', async name => {
    const world = setup()
    world.state.face = false
    expect(await world.call(name)).toEqual({ outcome: 'basis-unavailable' })
  })
})

describe('the third step: a face that throws', () => {
  it.each(NAMES)('%s: a read answers basis-unavailable, a commit unknown', async name => {
    const world = setup()
    world.state.throws = true
    expect(await world.call(name)).toEqual({
      outcome: READS.includes(name) ? 'basis-unavailable' : 'unknown',
    })
    expect(world.calls.map(c => c.method)).toEqual([METHOD[name]])
  })
})

describe('what each operation hands to the face', () => {
  it('the tenant text, the principal and the fields of the body, the operation as its id', async () => {
    const world = setup()
    world.state.answer = { kind: 'unavailable' }
    for (const name of NAMES) await world.call(name)
    const inputs = Object.fromEntries(world.calls.map(c => [c.method, c.input]))
    const acting = { tenant: ALICE.tenantText, principal: { account: ALICE.account } }
    expect(inputs).toMatchObject({
      list: { ...acting, category: 'skill', after: null, limit: 10 },
      describe: { ...acting, capability: id('skill', 'review') },
      createFromData: { ...acting, operationId: 'op-1', capability: id('note', 'a') },
      beginUpload: {
        ...acting,
        operationId: 'up-1',
        capability: id('skill', 'review'),
        entries: [{ path: 'SKILL.md', bytes: 9 }],
      },
      appendUpload: { ...acting, operationId: 'up-1', path: 'SKILL.md', offset: 0 },
      createFromUpload: { ...acting, operationId: 'up-1' },
      check: {
        ...acting,
        capability: id('skill', 'review'),
        content: { kind: 'upload', upload: 'up-1' },
        expect: 'absent',
      },
      readVersion: {
        ...acting,
        capability: id('skill', 'review'),
        version: 'sha256:1',
        path: 'SKILL.md',
        offset: 4,
        limit: 2,
      },
      setEnabled: { ...acting, operationId: 'op-2', holding: 'held-1', enabled: false },
      remove: { ...acting, operationId: 'op-3', holding: 'held-1' },
      recall: {
        ...acting,
        operationId: 'op-2',
        request: { kind: 'setEnabled', holding: 'held-1', enabled: false },
      },
    })
    expect(Array.from(inputs['appendUpload']?.['bytes'] as Uint8Array)).toEqual(
      Array.from(new TextEncoder().encode('# Review\n')),
    )
  })

  it('a recall repeats each kind of request as the domain names it', async () => {
    const world = setup()
    world.state.answer = { kind: 'not-committed' }
    const manifest = [{ path: 'SKILL.md', bytes: 9 }]
    for (const request of [
      { kind: 'create-asset', category: 'note', name: 'a', body: { a: 1 } },
      { kind: 'create-asset', category: 'note', name: 'a', body: { a: 1 }, expect: 'absent' },
      { kind: 'begin-asset-upload', category: 'skill', name: 'review', manifest },
      { kind: 'begin-asset-upload', category: 'skill', name: 'review', manifest, expect: 'absent' },
      { kind: 'commit-asset-upload' },
      { kind: 'remove-asset', holding: 'held-1' },
    ])
      await world.call('query-asset-operation', ALICE, {
        tenant: ALICE.tenantText,
        operation: 'op-9',
        request,
      })
    expect(world.calls.map(c => c.input['request'])).toEqual([
      { kind: 'create', capability: id('note', 'a') },
      { kind: 'create', capability: id('note', 'a'), expect: 'absent' },
      { kind: 'begin', capability: id('skill', 'review'), entries: manifest },
      { kind: 'begin', capability: id('skill', 'review'), entries: manifest, expect: 'absent' },
      { kind: 'commit' },
      { kind: 'remove', holding: 'held-1' },
    ])
  })
})

describe('what was published and cannot be used yet', () => {
  it.each([
    ['create-asset', 'note'],
    ['commit-asset-upload', 'any'],
  ] as const)(
    '%s says so beside the version, with the category where it knows it, and a word that cannot be had takes nothing from the answer',
    async (name, of) => {
      const s = setup()
      s.state.answer = { kind: 'published', version: 'v1', holdingRef: 'held-1', changed: true }
      const body = { version: 'v1', holding: 'held-1', changed: true }
      expect(await s.call(name)).toEqual({ outcome: 'succeeded', body })
      s.state.hindrance = 'no place is left'
      expect(await s.call(name)).toEqual({
        outcome: 'succeeded',
        body: { ...body, note: `held-1 of ${of}: no place is left` },
      })
      s.state.hindrance = 'throw'
      expect(await s.call(name)).toEqual({ outcome: 'succeeded', body })
      s.state.hindrance = 'no place is left'
      s.state.answer = { kind: 'conflict' }
      expect(await s.call(name)).toEqual({ outcome: 'conflict', body: {} })
    },
  )
})

const PUBLISH_TABLE = [
  [
    { kind: 'published', version: 'v1', holdingRef: 'held-1', changed: true },
    { outcome: 'succeeded', body: { version: 'v1', holding: 'held-1', changed: true } },
  ],
  [{ kind: 'denied' }, { outcome: 'denied' }],
  [{ kind: 'unavailable' }, { outcome: 'basis-unavailable' }],
  [{ kind: 'unknown-category' }, { outcome: 'not-found', body: {} }],
  [{ kind: 'conflict' }, { outcome: 'conflict', body: {} }],
  [{ kind: 'operation-conflict' }, { outcome: 'conflict', body: {} }],
  [
    { kind: 'invalid', reason: 'bad' },
    { outcome: 'invalid', body: { reason: 'bad' } },
  ],
  [{ kind: 'unknown', operationId: 'op-1' }, { outcome: 'unknown' }],
] as const

const HOLDING_TABLE = [
  [{ kind: 'changed' }, { outcome: 'succeeded', body: {} }],
  [{ kind: 'no-change' }, { outcome: 'no-change', body: {} }],
  [{ kind: 'absent' }, { outcome: 'not-found', body: {} }],
  [{ kind: 'denied' }, { outcome: 'denied' }],
  [{ kind: 'unavailable' }, { outcome: 'basis-unavailable' }],
  [{ kind: 'conflict' }, { outcome: 'conflict', body: {} }],
  [{ kind: 'operation-conflict' }, { outcome: 'conflict', body: {} }],
  [
    { kind: 'not-writable', reason: 'official' },
    { outcome: 'not-writable', body: { reason: 'official' } },
  ],
  [{ kind: 'unknown', operationId: 'op-2' }, { outcome: 'unknown' }],
] as const

const TABLES: Record<Name, readonly (readonly [unknown, unknown])[]> = {
  'read-asset-version': [
    [
      { kind: 'body', body: { kind: 'null' } },
      { outcome: 'succeeded', body: { kind: 'data', body: { kind: 'null' } } },
    ],
    [
      { kind: 'manifest', entries: [{ path: 'SKILL.md', bytes: 9, digest: 'sha256:2' }] },
      {
        outcome: 'succeeded',
        body: { kind: 'directory', entries: [{ path: 'SKILL.md', bytes: 9, digest: 'sha256:2' }] },
      },
    ],
    [
      { kind: 'part', part: new Uint8Array([1, 2]), next: 6, bytes: 9 },
      {
        outcome: 'succeeded',
        body: { kind: 'part', part: new Uint8Array([1, 2]), next: 6, bytes: 9 },
      },
    ],
    [{ kind: 'absent' }, { outcome: 'not-found', body: {} }],
    [{ kind: 'denied' }, { outcome: 'denied' }],
    [{ kind: 'unavailable' }, { outcome: 'basis-unavailable' }],
  ],
  'check-asset': [
    [
      { kind: 'checked', version: 'sha256:1', references: [id('note', 'b')] },
      {
        outcome: 'succeeded',
        body: { version: 'sha256:1', references: [{ category: 'note', name: 'b' }] },
      },
    ],
    [{ kind: 'absent' }, { outcome: 'not-found', body: {} }],
    [{ kind: 'unknown-category' }, { outcome: 'not-found', body: {} }],
    [
      { kind: 'incomplete', missing: ['a'] },
      { outcome: 'invalid', body: { reason: 'incomplete', missing: ['a'] } },
    ],
    [
      { kind: 'invalid', reason: 'bad' },
      { outcome: 'invalid', body: { reason: 'bad' } },
    ],
    [{ kind: 'conflict' }, { outcome: 'conflict', body: {} }],
    [{ kind: 'operation-conflict' }, { outcome: 'conflict', body: {} }],
    [{ kind: 'denied' }, { outcome: 'denied' }],
    [{ kind: 'unavailable' }, { outcome: 'basis-unavailable' }],
  ],
  'list-assets': [
    [
      { kind: 'page', items: [ROW], next: 'review', completeness: 'complete' },
      {
        outcome: 'succeeded',
        body: { items: [ROW_WIRE], next: 'review', completeness: 'complete' },
      },
    ],
    [{ kind: 'denied' }, { outcome: 'denied' }],
    [{ kind: 'unavailable' }, { outcome: 'basis-unavailable' }],
    [{ kind: 'invalid' }, { outcome: 'invalid', body: {} }],
    [{ kind: 'unknown-category' }, { outcome: 'not-found', body: {} }],
  ],
  'describe-asset': [
    [
      {
        kind: 'asset',
        row: ROW,
        revision: 3,
        content: { kind: 'directory', entries: [{ path: 'SKILL.md', bytes: 9 }] },
        standing: { kind: 'filtered', reason: 'disabled' },
        settings: true,
      },
      {
        outcome: 'succeeded',
        body: {
          item: ROW_WIRE,
          revision: 3,
          content: { kind: 'directory', entries: [{ path: 'SKILL.md', bytes: 9 }] },
          standing: { kind: 'filtered', reason: 'disabled', by: null },
          settings: true,
        },
      },
    ],
    [
      {
        kind: 'asset',
        row: { ...ROW, summary: null },
        revision: 1,
        content: { kind: 'data', body: { kind: 'null' } },
        standing: { kind: 'selected' },
        settings: false,
      },
      {
        outcome: 'succeeded',
        body: {
          item: { ...ROW_WIRE, summary: null },
          revision: 1,
          content: { kind: 'data', body: { kind: 'null' } },
          standing: { kind: 'selected' },
          settings: false,
        },
      },
    ],
    [{ kind: 'absent' }, { outcome: 'not-found', body: {} }],
    [{ kind: 'denied' }, { outcome: 'denied' }],
    [{ kind: 'unavailable' }, { outcome: 'basis-unavailable' }],
  ],
  'describe-asset-portrait': [
    [{ kind: 'absent' }, { outcome: 'not-found', body: {} }],
    [{ kind: 'denied' }, { outcome: 'denied' }],
    [{ kind: 'unavailable' }, { outcome: 'basis-unavailable' }],
  ],
  'create-asset': PUBLISH_TABLE,
  'commit-asset-upload': [
    ...PUBLISH_TABLE,
    [{ kind: 'absent' }, { outcome: 'not-found', body: {} }],
    [
      { kind: 'incomplete', missing: ['SKILL.md'] },
      { outcome: 'invalid', body: { reason: 'incomplete', missing: ['SKILL.md'] } },
    ],
  ],
  'begin-asset-upload': [
    [
      { kind: 'accepted', partBytes: 8, received: [{ path: 'SKILL.md', bytes: 0 }] },
      { outcome: 'succeeded', body: { partBytes: 8, received: [{ path: 'SKILL.md', bytes: 0 }] } },
    ],
    [{ kind: 'denied' }, { outcome: 'denied' }],
    [{ kind: 'unavailable' }, { outcome: 'basis-unavailable' }],
    [{ kind: 'unknown-category' }, { outcome: 'not-found', body: {} }],
    [{ kind: 'operation-conflict' }, { outcome: 'conflict', body: {} }],
    [{ kind: 'busy' }, { outcome: 'limited', body: {} }],
    [
      { kind: 'invalid', reason: 'limit-exceeded:files' },
      { outcome: 'invalid', body: { reason: 'limit-exceeded:files' } },
    ],
  ],
  'append-asset-upload': [
    [
      { kind: 'received', bytes: 9 },
      { outcome: 'succeeded', body: { received: 9 } },
    ],
    [{ kind: 'absent' }, { outcome: 'not-found', body: {} }],
    [{ kind: 'denied' }, { outcome: 'denied' }],
    [{ kind: 'unavailable' }, { outcome: 'basis-unavailable' }],
    [
      { kind: 'invalid', reason: 'beyond-declared' },
      { outcome: 'invalid', body: { reason: 'beyond-declared' } },
    ],
  ],
  'set-asset-enabled': HOLDING_TABLE,
  'remove-asset': HOLDING_TABLE,
  'query-asset-operation': [
    [{ kind: 'not-committed' }, { outcome: 'not-committed', body: {} }],
    [
      { kind: 'published', version: 'v1', holdingRef: 'held-1', changed: false },
      { outcome: 'succeeded', body: { version: 'v1', holding: 'held-1', changed: false } },
    ],
    [
      { kind: 'accepted', partBytes: 8, received: [] },
      { outcome: 'succeeded', body: { partBytes: 8, received: [] } },
    ],
    [{ kind: 'changed' }, { outcome: 'succeeded', body: {} }],
    [{ kind: 'no-change' }, { outcome: 'no-change', body: {} }],
    [{ kind: 'absent' }, { outcome: 'not-found', body: {} }],
    [{ kind: 'unknown-category' }, { outcome: 'not-found', body: {} }],
    [
      { kind: 'incomplete', missing: ['a'] },
      { outcome: 'invalid', body: { reason: 'incomplete', missing: ['a'] } },
    ],
    [
      { kind: 'invalid', reason: 'bad' },
      { outcome: 'invalid', body: { reason: 'bad' } },
    ],
    [
      { kind: 'not-writable', reason: 'removed' },
      { outcome: 'not-writable', body: { reason: 'removed' } },
    ],
    [{ kind: 'conflict' }, { outcome: 'conflict', body: {} }],
    [{ kind: 'operation-conflict' }, { outcome: 'conflict', body: {} }],
    [{ kind: 'busy' }, { outcome: 'limited', body: {} }],
    [{ kind: 'denied' }, { outcome: 'denied' }],
    [{ kind: 'unavailable' }, { outcome: 'basis-unavailable' }],
    [{ kind: 'unknown', operationId: 'op-2' }, { outcome: 'basis-unavailable' }],
  ],
}

describe('the fourth step: one domain outcome, one wire outcome', () => {
  it.each(
    NAMES.flatMap(name => TABLES[name].map(([domain, wire]) => [name, domain, wire] as const)),
  )('%s: %j answers %j, and the answer writes on the wire', async (name, domain, wire) => {
    const world = setup()
    world.state.answer = domain
    const answer = await world.call(name)
    expect(answer).toEqual(wire)
    expect(writes(name, answer)).toBe(true)
  })
})

describe('describe-asset with a category that tells its effect', () => {
  const asset = {
    kind: 'asset',
    row: ROW,
    revision: 3,
    content: { kind: 'directory', entries: [{ path: 'SKILL.md', bytes: 9 }] },
    standing: { kind: 'filtered', reason: 'disabled' },
    settings: true,
  }
  const placement = (kind: 'placed' | 'unavailable'): CategoryEffect['placement'] => ({
    of: async () =>
      kind === 'unavailable'
        ? { kind, reason: 'the clients cannot be read now' }
        : {
            kind,
            places: [
              {
                point: 'shell.pages',
                key: '',
                id: 'weather',
                side: 'client',
                standing: 'in effect',
                says: '',
              },
              {
                point: 'tool.tools',
                key: 'weather__forecast',
                side: 'server',
                standing: 'not in effect',
                says: 'it is disabled',
              },
            ],
            clients: [{ label: 'desktop-1, connected', says: 'loaded' }],
            advice: null,
          },
  })
  const impact: CategoryEffect['impact'] = {
    of: async ({ change }) => ({
      kind: 'changes',
      lines: [
        { mark: '-', of: null, point: 'shell.pages', key: '', id: 'weather', says: `→ ${change}` },
        { mark: '~', of: 'notes', point: 'tool.tools', key: 'x', says: 'conflict → in effect' },
      ],
      loads: null,
      advice: null,
    }),
  }
  const categoriesWith = (effect: CategoryEffect, elsewhere?: CategoryElsewhere) =>
    ({
      effectOf: () => effect,
      atPoint: (point: string) =>
        point === 'tool.tools' ? { category: 'tool', display: { title: '工具' } } : undefined,
      list: () => [{ category: 'tool', display: { title: '工具' } }],
      elsewhereOf: (category: string) => (category === 'tool' ? elsewhere : undefined),
    }) as unknown as CategoriesPort

  it('tells each place with its id, side, the category a server place falls in and its title, and what disabling and removing take back', async () => {
    const world = setup(categoriesWith({ placement: placement('placed'), impact }))
    world.state.answer = asset
    const answer = await world.call('describe-asset')
    expect(writes('describe-asset', answer)).toBe(true)
    const line = (change: string) => [
      { mark: '-', of: null, point: 'shell.pages', key: '', id: 'weather', says: `→ ${change}` },
      {
        mark: '~',
        of: 'notes',
        point: 'tool.tools',
        key: 'x',
        id: null,
        says: 'conflict → in effect',
      },
    ]
    expect('body' in answer && (answer.body as { effect?: unknown }).effect).toEqual({
      places: [
        {
          point: 'shell.pages',
          key: '',
          id: 'weather',
          side: 'client',
          category: null,
          categoryTitle: null,
          standing: 'in effect',
          says: '',
        },
        {
          point: 'tool.tools',
          key: 'weather__forecast',
          id: null,
          side: 'server',
          category: 'tool',
          categoryTitle: '工具',
          standing: 'not in effect',
          says: 'it is disabled',
        },
      ],
      clients: [{ label: 'desktop-1, connected', says: 'loaded' }],
      advice: null,
      disable: line('disable'),
      remove: line('remove'),
    })
  })

  it('tells what a place gives in another category, and what it gives from none of its places, of this asset alone, and says so when that category cannot tell all of it', async () => {
    const summary = (description: string) => ({ title: 't', description, facts: [] })
    const given = (from: string, via?: { point: string; key: string }) => ({
      name: `${from}-tool`,
      from,
      ...(via === undefined ? {} : { via }),
      summary: summary('看天气'),
      body: { kind: 'null' } as const,
    })
    const via = { point: 'tool.tools', key: 'weather__forecast' }
    type Told = { places: { gives?: unknown }[]; gives?: unknown; givesCompleteness?: string }
    const effectWith = async (list: CategoryElsewhere['list']): Promise<Told> => {
      const world = setup(categoriesWith({ placement: placement('placed'), impact }, { list }))
      world.state.answer = asset
      const answer = await world.call('describe-asset')
      expect(writes('describe-asset', answer)).toBe(true)
      return 'body' in answer ? (answer.body as { effect: Told }).effect : { places: [] }
    }
    const entries = [given('skill:review', via), given('skill:other', via), given('skill:review')]
    const whole = await effectWith(async () => ({ entries, completeness: 'complete' }))
    expect([whole.givesCompleteness, whole.gives]).toEqual([undefined, undefined])
    expect(whole.places.map(place => place.gives)).toEqual([
      undefined,
      [{ category: 'tool', categoryTitle: '工具', name: 'skill:review-tool', says: '看天气' }],
    ])
    const failing = await effectWith(() => Promise.reject(new Error('down')))
    expect(failing.places.map(place => place.gives)).toEqual([undefined, undefined])
    expect(failing.givesCompleteness).toBe('partial')
    const some = await effectWith(async () => ({ entries, completeness: 'partial' }))
    expect([some.places[1]?.gives, some.givesCompleteness]).toEqual([
      whole.places[1]?.gives,
      'partial',
    ])
    // A part the operator runs for it gives from a member the package does not have.
    const elsewhere = { point: 'tool.entry-sources', key: 'av__' }
    const apart = await effectWith(async () => ({
      entries: [given('skill:review', elsewhere), given('skill:other', elsewhere)],
      completeness: 'complete',
    }))
    expect(apart.places.map(place => place.gives)).toEqual([undefined, undefined])
    expect(apart.gives).toEqual([
      { category: 'tool', categoryTitle: '工具', name: 'skill:review-tool', says: '看天气' },
    ])
  })

  it('tells the hosts it reaches when the category names them, and leaves them out when it names none', async () => {
    const effectWith = async (reaches: readonly string[] | undefined) => {
      const placed = placement('placed')
      const world = setup(
        categoriesWith({
          placement: {
            of: async input => {
              const told = await placed.of(input)
              return told.kind === 'placed' && reaches !== undefined ? { ...told, reaches } : told
            },
          },
          impact,
        }),
      )
      world.state.answer = asset
      const answer = await world.call('describe-asset')
      expect(writes('describe-asset', answer)).toBe(true)
      return 'body' in answer ? (answer.body as { effect?: object }).effect : undefined
    }
    const hosts = ['feeds.example.com', '127.0.0.1:8080']
    const without = await effectWith(undefined)
    expect(await effectWith(hosts)).toStrictEqual({ ...without, reaches: hosts })
    expect(without !== undefined && 'reaches' in without).toBe(false)
  })

  it('leaves the effect out when where it is placed cannot be read now, or the category tells none', async () => {
    for (const categories of [
      categoriesWith({ placement: placement('unavailable'), impact }),
      { effectOf: () => undefined } as unknown as CategoriesPort,
    ]) {
      const world = setup(categories)
      world.state.answer = asset
      const answer = await world.call('describe-asset')
      expect(answer.outcome).toBe('succeeded')
      expect('body' in answer && 'effect' in (answer.body as object)).toBe(false)
    }
  })
})

describe('describe-asset-portrait', () => {
  const held = {
    kind: 'asset',
    row: ROW,
    revision: 3,
    content: { kind: 'directory', entries: [{ path: 'SKILL.md', bytes: 9 }] },
    standing: { kind: 'selected' },
    settings: false,
  }
  const drawn: PortraitAnswer = {
    kind: 'drawn',
    portrait: {
      lead: {
        caption: 'agent 凭这句话决定用不用它',
        text: { name: 'description', text: 'Reviews.' },
      },
      standing: [{ kind: 'text', text: '2 个文件' }],
      sections: [
        {
          id: 'tree',
          title: '目录',
          blocks: [{ kind: 'tree', entries: [{ path: 'SKILL.md', bytes: 9 }] }],
        },
      ],
    },
  }
  const asked: { tenant: string; capability: CapabilityId }[] = []
  const portraitOf = (answer: () => Promise<PortraitAnswer>): CategoryPortrait => ({
    of: async input => {
      asked.push(input)
      return answer()
    },
  })
  const categories = (
    standing: 'usable' | 'conflict' | 'unread' | 'none',
    portrait?: CategoryPortrait,
  ) =>
    ({
      describe: (category: string) =>
        standing === 'none'
          ? undefined
          : standing === 'usable'
            ? {
                category,
                display: { title: '技能', summary: 's' },
                creation: 'directory',
                point: 'skill.skills',
              }
            : { category, unusable: standing, detail: 'two contributions' },
      portraitOf: () => (standing === 'usable' ? portrait : undefined),
    }) as unknown as CategoriesPort

  async function ask(port: CategoriesPort | undefined) {
    asked.length = 0
    const world = setup(port)
    world.state.answer = held
    return world.call('describe-asset-portrait')
  }

  it('answers the portrait the category drew, read in and measured, asked for the acting tenant', async () => {
    const answer = await ask(
      categories(
        'usable',
        portraitOf(async () => drawn),
      ),
    )
    expect(writes('describe-asset-portrait', answer)).toBe(true)
    expect(answer).toEqual({
      outcome: 'succeeded',
      body: {
        portrait: {
          lead: {
            caption: 'agent 凭这句话决定用不用它',
            text: { name: 'description', text: 'Reviews.', bytes: 8, shown: 8 },
          },
          standing: [{ kind: 'text', text: '2 个文件' }],
          sections: [
            {
              id: 'tree',
              title: '目录',
              blocks: [{ kind: 'tree', entries: [{ path: 'SKILL.md', bytes: 9 }] }],
            },
          ],
        },
      },
    })
    expect(asked).toEqual([{ tenant: ALICE.tenantText, capability: id('skill', 'review') }])
  })

  it('answers null when the category is usable and draws no portrait', async () => {
    expect(await ask(categories('usable'))).toEqual({
      outcome: 'succeeded',
      body: { portrait: null },
    })
  })

  it.each([
    ['the categories cannot be had', undefined],
    ['the category is in conflict', categories('conflict')],
    ['the category cannot be read', categories('unread')],
    ['the category is not registered', categories('none')],
    [
      'the portrait answers its basis is unavailable',
      categories(
        'usable',
        portraitOf(async () => ({ kind: 'unavailable', reason: 'the catalog is down' })),
      ),
    ],
    [
      'the portrait throws',
      categories(
        'usable',
        portraitOf(async () => {
          throw new Error('secret detail')
        }),
      ),
    ],
    [
      'the portrait draws a wrong shape',
      categories(
        'usable',
        portraitOf(async () => ({ kind: 'drawn', portrait: { lead: 3 } }) as never),
      ),
    ],
  ])('answers basis-unavailable when %s, with nothing of why', async (_, port) => {
    const answer = await ask(port)
    expect(answer).toEqual({ outcome: 'basis-unavailable' })
  })

  it('does not ask the portrait for an asset the tenant does not hold', async () => {
    const world = setup(
      categories(
        'usable',
        portraitOf(async () => drawn),
      ),
    )
    world.state.answer = { kind: 'absent' }
    asked.length = 0
    expect(await world.call('describe-asset-portrait')).toEqual({ outcome: 'not-found', body: {} })
    expect(asked).toEqual([])
  })
})

describe('observe-assets', () => {
  it('opens for a login that may act for the tenant, subscribes to that tenant, and frames each change', async () => {
    const world = setup()
    const opened = await world.contribution.observations['observe-assets'](
      {
        principal: loginIdentity(ALICE),
        messageId: 'm-o',
        revision: 1,
        signal: new AbortController().signal,
      },
      { tenant: ALICE.tenant },
    )
    if (opened.outcome !== 'succeeded') throw new Error(opened.outcome)
    expect(await opened.frames.next()).toEqual({ done: false, value: { kind: 'changed' } })
    expect(world.listeners.map(one => one.tenant)).toEqual([ALICE.tenantText])
    world.listeners[0]?.listener.changed()
    expect(await opened.frames.next()).toEqual({ done: false, value: { kind: 'changed' } })
  })

  it('a login that may not act for the tenant is denied and nothing is subscribed', async () => {
    const world = setup()
    const opened = await world.contribution.observations['observe-assets'](
      {
        principal: loginIdentity(ALICE),
        messageId: 'm-o',
        revision: 1,
        signal: new AbortController().signal,
      },
      { tenant: BOB.tenant },
    )
    expect(opened).toEqual({ outcome: 'denied' })
    expect(world.listeners).toEqual([])
  })

  it('a login whose acting cannot be settled now answers basis-unavailable, not denied', async () => {
    const world = setup()
    world.state.refusal = 'basis-unavailable'
    const opened = await world.contribution.observations['observe-assets'](
      {
        principal: loginIdentity(ALICE),
        messageId: 'm-o',
        revision: 1,
        signal: new AbortController().signal,
      },
      { tenant: ALICE.tenant },
    )
    expect(opened).toEqual({ outcome: 'basis-unavailable' })
    expect(world.listeners).toEqual([])
  })
})
