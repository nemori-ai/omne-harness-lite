import { readJsonText, writeJsonText, type JsonLimits } from '@omne-harness/json-text'
import { revisionOf, type Codec } from '@omne-harness/public-contract'
import { describe, expect, it } from 'vitest'
import { assetsProtocol } from '@omne-harness/assets-protocol'

const limits: JsonLimits = {
  maxBytes: 100_000,
  maxDepth: 50,
  maxItems: 10_000,
  maxMembers: 100,
  maxStringLength: 10_000,
  maxNumberLength: 100,
}
const tenant = JSON.stringify({
  organization: 'org_00000000000000000000000000',
  account: 'acc_00000000000000000000000000',
})

function tree(value: unknown) {
  const read = readJsonText(JSON.stringify(value), limits)
  if (read.kind !== 'ok') throw new Error('sample is not JSON')
  return read.value
}
function expectRoundTrip(codec: Codec<any>, sample: unknown) {
  const read = codec.read(tree(sample), limits)
  expect(read.ok).toBe(true)
  if (!read.ok) return
  const written = codec.write(read.value, limits)
  expect(written.ok).toBe(true)
  if (written.ok) expect(JSON.parse(writeJsonText(written.value))).toEqual(sample)
}
const rejects = (codec: Codec<any>, sample: unknown) =>
  expect(codec.read(tree(sample), limits).ok).toBe(false)

const table = {
  'list-settings': { identity: 'login', effect: 'read', limit: 'small' },
  'describe-setting': { identity: 'login', effect: 'read', limit: 'small' },
  'set-setting': { identity: 'login', effect: 'commit', limit: 'small' },
  'clear-setting': { identity: 'login', effect: 'commit', limit: 'small' },
  'list-categories': { identity: 'login', effect: 'read', limit: 'small' },
  'describe-category': { identity: 'login', effect: 'read', limit: 'small' },
  'list-assets': { identity: 'login', effect: 'read', limit: 'small' },
  'describe-asset': { identity: 'login', effect: 'read', limit: 'small' },
  'describe-asset-portrait': { identity: 'login', effect: 'read', limit: 'small' },
  'create-asset': { identity: 'login', effect: 'commit', limit: 'input' },
  'begin-asset-upload': { identity: 'login', effect: 'commit', limit: 'input' },
  'append-asset-upload': { identity: 'login', effect: 'commit', limit: 'input' },
  'commit-asset-upload': { identity: 'login', effect: 'commit', limit: 'small' },
  'discard-asset-upload': { identity: 'login', effect: 'commit', limit: 'small' },
  'check-asset': { identity: 'login', effect: 'read', limit: 'input' },
  'read-asset-version': { identity: 'login', effect: 'read', limit: 'small' },
  'ask-extensions': { identity: 'login', effect: 'read', limit: 'small' },
  'read-package': { identity: 'login', effect: 'read', limit: 'small' },
  'set-asset-enabled': { identity: 'login', effect: 'commit', limit: 'small' },
  'remove-asset': { identity: 'login', effect: 'commit', limit: 'small' },
  'query-asset-operation': { identity: 'login', effect: 'read', limit: 'input' },
} as const

const always = ['succeeded', 'protocol-rejected', 'basis-unavailable', 'denied']
const published = ['invalid', 'not-found', 'conflict', 'unknown']
const holding = ['no-change', 'not-found', 'not-writable', 'conflict', 'unknown']
const outcomes = {
  'list-settings': ['not-visible', 'conflict'],
  'describe-setting': ['not-visible', 'conflict'],
  'set-setting': ['no-change', 'not-visible', 'invalid', 'conflict', 'not-writable', 'unknown'],
  'clear-setting': ['no-change', 'not-visible', 'invalid', 'conflict', 'not-writable', 'unknown'],
  'list-categories': [],
  'describe-category': ['not-found'],
  'list-assets': ['not-found', 'invalid'],
  'describe-asset': ['not-found'],
  'describe-asset-portrait': ['not-found'],
  'create-asset': published,
  'begin-asset-upload': ['invalid', 'not-found', 'conflict', 'limited', 'unknown'],
  'append-asset-upload': ['not-found', 'invalid', 'unknown'],
  'commit-asset-upload': published,
  'discard-asset-upload': ['unknown'],
  'check-asset': ['invalid', 'not-found', 'conflict'],
  'read-asset-version': ['not-found'],
  'ask-extensions': ['invalid'],
  'read-package': ['invalid', 'not-found'],
  'set-asset-enabled': holding,
  'remove-asset': holding,
  'query-asset-operation': [
    'no-change',
    'not-committed',
    'not-found',
    'not-writable',
    'invalid',
    'conflict',
    'limited',
  ],
} as const

const operations = assetsProtocol.operations
type Name = keyof typeof operations

const asset = { kind: 'asset', category: 'tool', name: 'shell' }
const independent = { kind: 'independent', providerId: 'calendar', definitionId: 'environment' }
const declaration = {
  title: 'Invoke',
  purpose: 'Whether Shell may run',
  appliesAt: 'next call',
  clearEffect: 'falls back',
  group: { id: 'shell', title: 'Shell', description: 'Shell settings' },
}
const head = { owner: asset, item: 'invoke', revision: '7', declaration }
const views = {
  ordinary: {
    ...head,
    kind: 'ordinary',
    valueSchema: { type: 'integer', minimum: 1 },
    default: { kind: 'set', value: 3 },
    own: { kind: 'unset' },
    effective: { value: { kind: 'set', value: 3 }, source: 'default' },
    lockedBy: null,
    editable: { kind: 'yes' },
  },
  permission: {
    ...head,
    kind: 'permission',
    choices: [
      { value: 'deny', label: 'Deny', description: '', permitsOperation: false },
      { value: 'auto', label: 'Auto', description: 'no approval', permitsOperation: true },
    ],
    default: 'ask',
    own: 'auto',
    effective: { kind: 'value', value: 'ask', source: 'organization' },
    bound: ['deny', 'ask'],
    editable: { kind: 'no', reason: 'prohibited-above' },
  },
  prohibited: {
    ...head,
    kind: 'permission',
    choices: [],
    default: 'ask',
    own: null,
    effective: { kind: 'prohibited', by: 'organization' },
    bound: null,
    editable: { kind: 'no', reason: 'locked' },
  },
  secret: {
    ...head,
    kind: 'secret',
    own: 'unreadable',
    official: 'unreadable',
    editable: { kind: 'no', reason: 'not-a-source' },
  },
} as const

describe('assets/v1', () => {
  it('is assets major 1 with the setting, category and asset operations and one observation', () => {
    expect(assetsProtocol.name).toBe('assets')
    expect(assetsProtocol.major).toBe(1)
    expect(Object.keys(operations).sort()).toEqual(Object.keys(table).sort())
    expect(Object.keys(assetsProtocol.observations)).toEqual(['observe-assets'])
  })

  it('observe-assets needs a login, opens on a tenant and only says something changed', () => {
    const observation = assetsProtocol.observations['observe-assets']
    expect(observation.identity).toBe('login')
    expect(observation.ends).toEqual([])
    expect('countsAsAccess' in observation).toBe(false)
    expectRoundTrip(observation.open, { tenant })
    rejects(observation.open, {})
    expectRoundTrip(observation.frame, { kind: 'changed' })
    rejects(observation.frame, { kind: 'changed', revision: 3 })
  })

  it.each(Object.entries(table))(
    '%s has the identity, effect and limit of the table',
    (name, row) => {
      const operation = operations[name as Name]
      expect({
        identity: operation.identity,
        effect: operation.effect,
        limit: operation.limit,
      }).toEqual(row)
      expect('countsAsAccess' in operation).toBe(false)
      expect('carriesCredential' in operation).toBe(false)
    },
  )

  it.each(Object.entries(outcomes))('%s answers the outcomes of §9', (name, own) => {
    const operation = operations[name as Name]
    expect(Object.keys(operation.outcomes).sort()).toEqual([...always, ...own].sort())
    for (const fixed of ['protocol-rejected', 'basis-unavailable', 'denied', 'unknown'])
      if (fixed in operation.outcomes)
        expect(operation.outcomes[fixed as keyof typeof operation.outcomes]).toBe(true)
  })
})

describe('bodies', () => {
  const write = { tenant, owner: asset, item: 'invoke', operation: 'op-1', expectedRevision: '7' }

  it('every setting operation carries its target tenant in the body', () => {
    for (const [name, operation] of Object.entries(operations))
      if (name !== 'list-categories')
        rejects(operation.body, { owner: asset, item: 'invoke', after: null, limit: 10 })
  })

  const skill = { category: 'skill', name: 'review' }
  const manifest = [
    { path: 'SKILL.md', bytes: 120 },
    { path: 'scripts/run.mjs', bytes: 0 },
  ]
  const requests = {
    'describe-category': [{ category: 'skill' }, { category: '' }],
    'list-assets': [
      { tenant, category: 'skill', after: 'review', limit: 100 },
      { tenant, category: 'skill', after: null, limit: 101 },
    ],
    'describe-asset': [
      { tenant, ...skill },
      { tenant, category: 'skill' },
    ],
    'describe-asset-portrait': [
      { tenant, ...skill },
      { tenant, name: 'review' },
    ],
    'create-asset': [
      { tenant, operation: 'op-1', category: 'fixture', name: 'a', body: { depth: [1, 'a'] } },
      { tenant, category: 'fixture', name: 'a', body: {} },
    ],
    'begin-asset-upload': [
      { tenant, operation: 'up-1', ...skill, manifest },
      { tenant, operation: 'up-1', ...skill, manifest: [{ path: 'SKILL.md' }] },
    ],
    'append-asset-upload': [
      { tenant, upload: 'up-1', path: 'SKILL.md', offset: 0, bytes: 'IyBSZXZpZXcK' },
      { tenant, upload: 'up-1', path: 'SKILL.md', offset: -1, bytes: 'IyBSZXZpZXcK' },
    ],
    'commit-asset-upload': [
      { tenant, upload: 'up-1' },
      { tenant, operation: 'up-1' },
    ],
    'check-asset': [
      { tenant, ...skill, expect: 'absent', content: { kind: 'upload', upload: 'up-1' } },
      { tenant, ...skill, content: { kind: 'zip', upload: 'up-1' } },
    ],
    'read-asset-version': [
      { tenant, ...skill, version: 'sha256:1', path: 'SKILL.md', offset: 0, limit: 4 },
      { tenant, ...skill, version: 'sha256:1', offset: -1 },
    ],
    'set-asset-enabled': [
      { tenant, operation: 'op-2', holding: 'held-1', enabled: false },
      { tenant, operation: 'op-2', ...skill, enabled: false },
    ],
    'remove-asset': [
      { tenant, operation: 'op-3', holding: 'held-1' },
      { tenant, holding: 'held-1' },
    ],
  } as const

  it.each(Object.entries(requests))(
    '%s reads its body and rejects one that is off by a field',
    (name, [good, bad]) => {
      const codec = operations[name as Name].body
      expectRoundTrip(codec, good)
      rejects(codec, bad)
    },
  )

  it('every asset operation but describe-category carries its target tenant', () => {
    for (const [name, [good]] of Object.entries(requests))
      if (name !== 'describe-category') {
        const { tenant: _tenant, ...withoutTenant } = good as Record<string, unknown>
        rejects(operations[name as Name].body, withoutTenant)
      }
  })

  it('create-asset, begin-asset-upload and their recall take expect absent alone, from revision 12 (AS-37)', () => {
    const create = { tenant, operation: 'op-1', ...skill, body: {}, expect: 'absent' }
    expectRoundTrip(operations['create-asset'].body, create)
    rejects(operations['create-asset'].body, { ...create, expect: 'present' })
    expectRoundTrip(operations['begin-asset-upload'].body, {
      tenant,
      operation: 'up-1',
      ...skill,
      manifest,
      expect: 'absent',
    })
    const { tenant: _tenant, operation: _operation, ...request } = create
    expectRoundTrip(operations['query-asset-operation'].body, {
      tenant,
      operation: 'op-1',
      request: { kind: 'create-asset', ...request },
    })
    expect(revisionOf(assetsProtocol)).toBeGreaterThanOrEqual(12)
    const read = operations['create-asset'].body.read(tree(create), limits)
    if (!read.ok) throw new Error('create did not read')
    const older = operations['create-asset'].body.write(read.value, limits, 11)
    if (!older.ok) throw new Error('create did not write at revision 11')
    expect(JSON.parse(writeJsonText(older.value))).not.toHaveProperty('expect')
  })

  it('check-asset answers the version and references, or a refusal of a publish (AS-38)', () => {
    const answers = operations['check-asset'].outcomes
    expectRoundTrip(answers.succeeded, {
      version: 'sha256:1',
      references: [{ category: 'skill', name: 'helper' }],
    })
    expectRoundTrip(answers.invalid, { reason: 'incomplete', missing: ['SKILL.md'] })
    expectRoundTrip(answers['not-found'], {})
    expectRoundTrip(answers.conflict, {})
    expectRoundTrip(operations['check-asset'].body, {
      tenant,
      ...skill,
      content: { kind: 'data', body: { depth: [1] } },
    })
  })

  it('read-asset-version answers a body, a manifest with digests, or one page of a file (AS-39)', () => {
    const answers = operations['read-asset-version'].outcomes
    expectRoundTrip(answers.succeeded, { kind: 'data', body: { depth: [1] } })
    expectRoundTrip(answers.succeeded, {
      kind: 'directory',
      entries: [{ path: 'SKILL.md', bytes: 9, digest: 'sha256:2' }],
    })
    expectRoundTrip(answers.succeeded, { kind: 'part', part: 'IyBS', next: 3, bytes: 9 })
    expectRoundTrip(answers.succeeded, { kind: 'part', part: '', next: null, bytes: 9 })
    expectRoundTrip(answers['not-found'], {})
    expectRoundTrip(operations['read-asset-version'].body, {
      tenant,
      ...skill,
      version: 'sha256:1',
    })
    rejects(answers.succeeded, { kind: 'directory', entries: [{ path: 'SKILL.md', bytes: 9 }] })
  })

  it('an appended part is base64 text, read back to the same bytes', () => {
    const codec = operations['append-asset-upload'].body
    const read = codec.read(tree(requests['append-asset-upload'][0]), limits)
    expect(read.ok && Array.from(read.value.bytes)).toEqual(
      Array.from(new TextEncoder().encode('# Review\n')),
    )
    rejects(codec, { ...requests['append-asset-upload'][0], bytes: 'IyBSZXZpZXcK=' })
  })

  it('query-asset-operation names the operation and repeats the request of each kind', () => {
    const codec = operations['query-asset-operation'].body
    for (const request of [
      { kind: 'create-asset', category: 'fixture', name: 'a', body: { depth: 1 } },
      { kind: 'begin-asset-upload', ...skill, manifest },
      { kind: 'commit-asset-upload' },
      { kind: 'set-asset-enabled', holding: 'held-1', enabled: true },
      { kind: 'remove-asset', holding: 'held-1' },
    ])
      expectRoundTrip(codec, { tenant, operation: 'op-1', request })
    rejects(codec, { tenant, operation: 'op-1', request: { kind: 'append-asset-upload' } })
    rejects(codec, { tenant, request: { kind: 'commit-asset-upload' } })
  })

  it('list-categories asks for the deployment, or for a tenant: after is the next text or null, limit is a page limit', () => {
    const codec = operations['list-categories'].body
    expectRoundTrip(codec, { after: null, limit: 100 })
    expectRoundTrip(codec, { after: 'model-provider', limit: 1 })
    expectRoundTrip(codec, { tenant, after: null, limit: 10 })
    rejects(codec, { tenant: '', after: null, limit: 10 })
    rejects(codec, { after: null, limit: 101 })
    rejects(codec, { after: null })
  })

  it('describe-category names a category, for the deployment or for a tenant', () => {
    const codec = operations['describe-category'].body
    expectRoundTrip(codec, { category: 'skill' })
    expectRoundTrip(codec, { category: 'skill', tenant })
    rejects(codec, { category: 'skill', tenant: '' })
  })

  it('list-settings asks for one half: the assets, narrowed to one or not, or the independent settings', () => {
    const codec = operations['list-settings'].body
    expectRoundTrip(codec, { tenant, scope: { kind: 'asset' }, after: null, limit: 100 })
    expectRoundTrip(codec, {
      tenant,
      scope: { kind: 'asset', asset: { name: 'shell' } },
      after: '20',
      limit: 1,
    })
    expectRoundTrip(codec, { tenant, scope: { kind: 'independent' }, after: null, limit: 100 })
    rejects(codec, { tenant, after: null, limit: 100 })
    rejects(codec, { tenant, asset: { name: 'shell' }, after: null, limit: 100 })
    rejects(codec, { tenant, scope: { kind: 'both' }, after: null, limit: 100 })
    rejects(codec, {
      tenant,
      scope: { kind: 'independent', asset: { name: 'shell' } },
      after: null,
      limit: 100,
    })
    rejects(codec, { tenant, scope: { kind: 'asset' }, after: null, limit: 101 })
    rejects(codec, { tenant, scope: { kind: 'asset' }, after: null })
  })

  it('describe-setting names one item of an asset or of an independent group', () => {
    const codec = operations['describe-setting'].body
    expectRoundTrip(codec, { tenant, owner: asset, item: 'invoke' })
    expectRoundTrip(codec, { tenant, owner: { kind: 'asset', name: 'shell' }, item: 'invoke' })
    expectRoundTrip(codec, { tenant, owner: independent, item: 'timezone' })
    rejects(codec, { tenant, owner: asset, item: '' })
    rejects(codec, { tenant, asset: { category: 'tool', name: 'shell' }, item: 'invoke' })
    rejects(codec, { tenant, owner: { kind: 'independent', providerId: 'calendar' }, item: 'x' })
    rejects(codec, { tenant, owner: { ...independent, name: 'shell' }, item: 'x' })
  })

  it('set-setting takes an ordinary value, a pick or a secret, never an allowed set', () => {
    const codec = operations['set-setting'].body
    expectRoundTrip(codec, { ...write, value: { kind: 'ordinary', value: { depth: [1, 'a'] } } })
    expectRoundTrip(codec, { ...write, value: { kind: 'permission', pick: 'auto' } })
    expectRoundTrip(codec, { ...write, value: { kind: 'secret', secret: 'sk' } })
    rejects(codec, { ...write, value: { kind: 'permission', pick: 'auto', allowed: ['auto'] } })
    rejects(codec, { ...write, expectedRevision: '07', value: { kind: 'permission', pick: 'a' } })
    rejects(codec, { ...write, operation: '', value: { kind: 'permission', pick: 'a' } })
  })

  it('clear-setting carries the operation and the revision it read', () => {
    const codec = operations['clear-setting'].body
    expectRoundTrip(codec, write)
    expectRoundTrip(codec, { ...write, owner: independent })
    rejects(codec, { tenant, owner: asset, item: 'invoke', operation: 'op-1' })
  })

  it('a pick and a clear may name one target of a permission item, from revision 13', () => {
    const site = 'https://example.com'
    const set = { ...write, value: { kind: 'permission', pick: 'auto', target: site } }
    expectRoundTrip(operations['set-setting'].body, set)
    expectRoundTrip(operations['clear-setting'].body, { ...write, target: site })
    rejects(operations['clear-setting'].body, { ...write, target: '' })
    const read = operations['clear-setting'].body.read(tree({ ...write, target: site }), limits)
    if (!read.ok) throw new Error('clear did not read')
    const older = operations['clear-setting'].body.write(read.value, limits, 12)
    if (!older.ok) throw new Error('clear did not write at revision 12')
    expect(JSON.parse(writeJsonText(older.value))).not.toHaveProperty('target')
    const listed = operations['list-settings'].outcomes.succeeded
    const permission = { ...views.permission, targets: [{ target: site, pick: 'auto' }] }
    expectRoundTrip(listed, { items: [permission], next: null, completeness: 'complete' })
  })
})

describe('answers', () => {
  it('a listed page carries every kind of view, its next and its completeness', () => {
    const codec = operations['list-settings'].outcomes.succeeded
    expectRoundTrip(codec, { items: Object.values(views), next: '2', completeness: 'partial' })
    expectRoundTrip(codec, { items: [], next: null, completeness: 'complete' })
  })

  it('a view names its owner, asset or independent, and the group its item is in', () => {
    const codec = operations['describe-setting'].outcomes.succeeded
    expectRoundTrip(codec, { item: { ...views.ordinary, owner: independent } })
    rejects(codec, { item: { ...views.ordinary, owner: { kind: 'asset', name: 'shell' } } })
    rejects(codec, { item: { ...views.ordinary, asset: { category: 'tool', name: 'shell' } } })
    const { group: _group, ...withoutGroup } = declaration
    rejects(codec, { item: { ...views.ordinary, declaration: withoutGroup } })
  })

  it('an ordinary view carries the names of its enum values and its unit from revision 7, and not before', () => {
    const codec = operations['describe-setting'].outcomes.succeeded
    const labels = [{ value: 'read', title: '许读', description: '可以读工作区之外的文件。' }]
    const labelled = { item: { ...views.ordinary, enumLabels: labels, unit: '分钟' } }
    expectRoundTrip(codec, labelled)
    const read = codec.read(tree(labelled), limits)
    if (!read.ok) throw new Error('the labelled view does not read')
    const older = codec.write(read.value, limits, 6)
    expect(older.ok && JSON.parse(writeJsonText(older.value))).toEqual({ item: views.ordinary })
    expect(codec.read(tree(labelled), limits, 6).ok).toBe(false)
    rejects(codec, { item: { ...views.ordinary, enumLabels: [{ value: 'read', title: '许读' }] } })
  })

  it('a permission view says that no governance declaration interprets it now from revision 18; an older reader is told that nothing is let through', () => {
    const codec = operations['describe-setting'].outcomes.succeeded
    const older = {
      ...views.permission,
      effective: { kind: 'empty-bound' },
      bound: null,
      editable: { kind: 'no', reason: 'not-a-source' },
    }
    const undeclared = { item: { ...older, undeclared: true } }
    expectRoundTrip(codec, undeclared)
    const read = codec.read(tree(undeclared), limits)
    if (!read.ok) throw new Error('the undeclared view does not read')
    const written = codec.write(read.value, limits, 17)
    expect(written.ok && JSON.parse(writeJsonText(written.value))).toEqual({ item: older })
    expect(codec.read(tree({ item: older }), limits, 17).ok).toBe(true)
    expect(codec.read(tree(undeclared), limits, 17).ok).toBe(false)
  })

  it('a directory category says where a package writes its name from revision 8, and not before', () => {
    const codec = operations['describe-category'].outcomes.succeeded
    const limits8 = { files: 1, fileBytes: 2, totalBytes: 3 }
    const base = { category: 'plugin', title: '插件', summary: '一份清单。', hint: null }
    const named = {
      ...base,
      creation: { kind: 'directory', limits: limits8, nameAt: 'plugin.json#/name' },
    }
    expectRoundTrip(codec, named)
    const read = codec.read(tree(named), limits)
    if (!read.ok) throw new Error('the named category does not read')
    const older = codec.write(read.value, limits, 7)
    expect(older.ok && JSON.parse(writeJsonText(older.value))).toEqual({
      ...base,
      creation: { kind: 'directory', limits: limits8 },
    })
    expect(codec.read(tree(named), limits, 7).ok).toBe(false)
  })

  it.each(Object.entries(views))('a described %s view carries its revision', (_, view) => {
    const codec = operations['describe-setting'].outcomes.succeeded
    expectRoundTrip(codec, { item: view })
    const { revision: _revision, ...withoutRevision } = view
    rejects(codec, { item: withoutRevision })
  })

  it('a page of categories carries each category with its name, summary and creation, and its next', () => {
    const codec = operations['list-categories'].outcomes.succeeded
    for (const creation of ['none', 'data', 'directory'])
      expectRoundTrip(codec, {
        items: [{ category: 'tool', title: '工具', summary: '代理可以调用的函数。', creation }],
        next: 'tool',
      })
    expectRoundTrip(codec, { items: [], next: null })
    rejects(codec, { items: [{ category: 'tool', title: '工具', summary: 's' }], next: null })
    rejects(codec, {
      items: [{ category: 'tool', title: '工具', summary: 's', creation: 'upload' }],
      next: null,
    })
  })

  it('a described category gives a data schema or the three directory limits, by its creation', () => {
    const codec = operations['describe-category'].outcomes.succeeded
    const head = { category: 'skill', title: '技能', summary: '一份带说明的目录。', hint: null }
    expectRoundTrip(codec, { ...head, creation: { kind: 'none' } })
    expectRoundTrip(codec, { ...head, hint: '选一个目录', creation: { kind: 'data', schema: {} } })
    const limits3 = { files: 200, fileBytes: 1_048_576, totalBytes: 8_388_608 }
    expectRoundTrip(codec, { ...head, creation: { kind: 'directory', limits: limits3 } })
    rejects(codec, { ...head, creation: { kind: 'directory' } })
    rejects(codec, { ...head, creation: { kind: 'none', schema: {} } })
  })

  const summary = {
    title: 'Review',
    description: 'Reviews a change.',
    facts: [{ name: 'files', text: '2' }],
  }
  const row = {
    category: 'skill',
    name: 'review',
    version: 'sha256:00',
    selection: 'follow',
    enabled: true,
    holding: 'held-1',
    origin: 'customized',
    summary,
  }

  it('a page of assets carries each row with its holding, origin and summary', () => {
    const codec = operations['list-assets'].outcomes.succeeded
    expectRoundTrip(codec, {
      items: [row, { ...row, name: 'plain', origin: 'official', enabled: false, summary: null }],
      next: 'review',
      completeness: 'partial',
    })
    expectRoundTrip(codec, { items: [], next: null, completeness: 'complete' })
    const { holding: _holding, ...withoutHolding } = row
    rejects(codec, { items: [withoutHolding], next: null, completeness: 'complete' })
    rejects(codec, {
      items: [{ ...row, summary: { ...summary, facts: Array(9).fill(summary.facts[0]) } }],
      next: null,
      completeness: 'complete',
    })
  })

  it('a described asset carries its row, revision, content, standing and whether it has settings', () => {
    const codec = operations['describe-asset'].outcomes.succeeded
    const base = { item: row, revision: 3, settings: true }
    for (const content of [
      { kind: 'data', body: { depth: 1 } },
      { kind: 'directory', entries: [{ path: 'SKILL.md', bytes: 120 }] },
    ])
      for (const standing of [
        { kind: 'selected' },
        { kind: 'filtered', reason: 'disabled', by: null },
        { kind: 'filtered', reason: 'blocked', by: 'organization' },
        { kind: 'unavailable', layer: 'tenant' },
      ])
        expectRoundTrip(codec, { ...base, content, standing })
    rejects(codec, { ...base, content: { kind: 'directory' }, standing: { kind: 'selected' } })
  })

  it('a portrait came at revision 10 and is a read', () => {
    const operation = operations['describe-asset-portrait']
    expect([operation.identity, operation.effect, operation.since]).toEqual(['login', 'read', 10])
  })

  it('a portrait carries every block and inline kind, or null when the category draws none', () => {
    const codec = operations['describe-asset-portrait'].outcomes.succeeded
    const measured = (name: string, text: string) => ({ name, text, bytes: 6, shown: 6 })
    const asset = (kind: string) => ({
      kind: 'asset',
      category: 'tool',
      name: 'Shell',
      state: { kind },
    })
    const portrait = {
      lead: { caption: '给模型的说明', text: measured('description', 'Runs.') },
      standing: [
        { kind: 'text', text: '3 个命令' },
        { kind: 'caution', text: '会改动' },
      ],
      sections: [
        {
          id: 'all',
          title: '全部',
          blocks: [
            {
              kind: 'facts',
              facts: [
                {
                  name: '谁带着它',
                  value: [
                    asset('held'),
                    asset('disabled'),
                    asset('absent'),
                    asset('unknown'),
                    {
                      kind: 'asset',
                      category: 'tool',
                      name: 'X',
                      state: { kind: 'not-in-effect', says: '被禁止' },
                    },
                  ],
                },
              ],
            },
            {
              kind: 'rows',
              columns: ['命令'],
              rows: [
                {
                  cells: [
                    [
                      { kind: 'code', text: 'run' },
                      { kind: 'setting', item: 'gate', text: '询问' },
                    ],
                  ],
                  detail: [
                    {
                      kind: 'rows',
                      columns: ['参数'],
                      rows: [{ cells: [[{ kind: 'text', text: 'a' }]], detail: [] }],
                    },
                    { kind: 'code', text: measured('call', '{}') },
                  ],
                },
              ],
            },
            { kind: 'share', parts: [{ name: '指令', bytes: 10 }] },
            { kind: 'bars', bars: [{ label: [asset('held')], bytes: 4 }] },
            { kind: 'document', text: measured('SKILL.md', '# 标题') },
            { kind: 'tree', entries: [{ path: 'SKILL.md', bytes: 8 }] },
            ...['every-round', 'discovery', 'read', 'use', 'error', 'named'].map(moment => ({
              kind: 'footprint',
              moment,
              what: '原文',
              texts: [measured('t', '你好')],
            })),
            { kind: 'note', text: '按下一轮' },
            { kind: 'gap', says: '现在算不出' },
          ],
        },
      ],
    }
    expectRoundTrip(codec, { portrait })
    expectRoundTrip(codec, { portrait: { ...portrait, lead: null } })
    expectRoundTrip(codec, { portrait: null })
    const blocks = (block: unknown) => ({
      portrait: { ...portrait, sections: [{ id: 's', title: 'S', blocks: [block] }] },
    })
    rejects(codec, blocks({ kind: 'chart' }))
    rejects(codec, blocks({ kind: 'footprint', moment: 'later', what: '', texts: [] }))
    rejects(codec, blocks({ kind: 'document', text: { name: 'a', text: 'b' } }))
    rejects(codec, {})
    const nested = {
      cells: [],
      detail: [
        {
          kind: 'rows',
          columns: [],
          rows: [{ cells: [], detail: [{ kind: 'note', text: 'deep' }] }],
        },
      ],
    }
    rejects(codec, blocks({ kind: 'rows', columns: [], rows: [nested] }))
  })

  it('an effect names the hosts it reaches from revision 9, and not before', () => {
    const codec = operations['describe-asset'].outcomes.succeeded
    const effect = { places: [], clients: null, advice: null, disable: null, remove: null }
    const base = {
      item: row,
      revision: 3,
      content: { kind: 'data', body: {} },
      standing: { kind: 'selected' },
      settings: false,
    }
    const reaching = {
      ...base,
      effect: { ...effect, reaches: ['feeds.example.com', '127.0.0.1:8080'] },
    }
    expectRoundTrip(codec, reaching)
    const read = codec.read(tree(reaching), limits)
    if (!read.ok) throw new Error('the reaching effect does not read')
    const older = codec.write(read.value, limits, 8)
    expect(older.ok && JSON.parse(writeJsonText(older.value))).toEqual({ ...base, effect })
    expect(codec.read(tree(reaching), limits, 8).ok).toBe(false)
    rejects(codec, { ...base, effect: { ...effect, reaches: [''] } })
  })

  it('a creation answers the version, the holding and whether it changed; a refusal its reason', () => {
    for (const name of ['create-asset', 'commit-asset-upload'] as const) {
      const { succeeded, invalid } = operations[name].outcomes
      expectRoundTrip(succeeded, { version: 'sha256:00', holding: 'held-1', changed: false })
      rejects(succeeded, { version: 'sha256:00', holding: 'held-1' })
      expectRoundTrip(invalid, { reason: 'creation-closed' })
      expectRoundTrip(invalid, { reason: 'incomplete', missing: ['SKILL.md'] })
      rejects(invalid, {})
    }
  })

  it('an upload answers the part size and what has arrived; an append the bytes received', () => {
    expectRoundTrip(operations['begin-asset-upload'].outcomes.succeeded, {
      partBytes: 524_288,
      received: [{ path: 'SKILL.md', bytes: 0 }],
    })
    expectRoundTrip(operations['append-asset-upload'].outcomes.succeeded, { received: 120 })
  })

  it('a holding change that cannot be made says whether it is official or removed', () => {
    for (const name of ['set-asset-enabled', 'remove-asset'] as const) {
      const outcomes = operations[name].outcomes
      expectRoundTrip(outcomes.succeeded, {})
      for (const reason of ['official', 'removed'])
        expectRoundTrip(outcomes['not-writable'], { reason })
      rejects(outcomes['not-writable'], { reason: 'locked' })
    }
  })

  it('a recalled operation answers the success of whichever kind it was', () => {
    const codec = operations['query-asset-operation'].outcomes.succeeded
    expectRoundTrip(codec, { version: 'sha256:00', holding: 'held-1', changed: true })
    expectRoundTrip(codec, { partBytes: 1, received: [] })
    expectRoundTrip(codec, {})
    rejects(codec, { version: 'sha256:00' })
  })

  it('a write answers the new revision, and not-writable its reason', () => {
    for (const name of ['set-setting', 'clear-setting'] as const) {
      const { succeeded, 'not-writable': notWritable } = operations[name].outcomes
      expectRoundTrip(succeeded, { revision: '8' })
      for (const reason of ['locked', 'out-of-bound', 'prohibited-above', 'not-a-source'])
        expectRoundTrip(notWritable, { reason })
      rejects(notWritable, {})
    }
  })
})
