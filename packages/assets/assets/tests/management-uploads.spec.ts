import { describe, expect, it } from 'vitest'
import {
  capabilityId,
  createCategoryPoint,
  createTenantManagement,
  type BodyContract,
  type CapabilityId,
  type PackageReader,
  type StorePublication,
  type StoreUploads,
  type TenantCheckOutcome,
  type TenantCheckRequest,
  type TenantLayerStore,
  type TenantPublishOutcome,
  type TenantPublishRequest,
} from '@omne-harness/assets'

type Principal = Readonly<{ tenant: string }>

function id(category: string, name: string): CapabilityId {
  const made = capabilityId(category, name)
  if (!made.ok) throw new Error('identity')
  return made.id
}

const base = {
  schema: { kind: 'null' },
  judge: () => ({ ok: true }) as const,
  deriveDeclarations: () => ({ entries: [] }),
  references: () => [],
} as const
const directory: BodyContract = {
  ...base,
  category: 'bundle',
  layout: {
    namespace: 'bundles',
    limits: { files: 2, fileBytes: 8, totalBytes: 16 },
    inspect: async () => ({ ok: { kind: 'null' } }),
  },
}
const display = { title: 'T', summary: 'S.' }

const BUNDLE = id('bundle', 'docs')
const ENTRIES = [{ path: 'README.md', bytes: 5 }]
const READER: PackageReader = {
  manifest: async () => ({ ok: { entries: [] } }),
  open: async () => ({ failure: 'entry-not-found' }),
}
const CHECKED: TenantCheckOutcome = { kind: 'checked', version: 'v1', references: [] }
const PUBLISHED: TenantPublishOutcome = {
  kind: 'published',
  version: 'v1',
  holdingRef: 'held-1',
  changed: true,
}

type Options = {
  publication?: StorePublication | 'throws'
  reader?: Awaited<ReturnType<StoreUploads['reader']>>
  publish?: TenantPublishOutcome | 'throws'
  check?: TenantCheckOutcome | 'throws'
  uploads?: Partial<StoreUploads>
  recall?: Awaited<ReturnType<TenantLayerStore['recall']>>
  /** A second contribution of the directory category: it is a conflict and gives no contract. */
  rival?: true
  /** The tenant has no store yet: only a write may open one. */
  unregistered?: true
}

function setup(options: Options = {}) {
  const categories = createCategoryPoint()
  categories.contribute({ contract: directory, display, point: 'test.site1' })
  categories.contribute({ contract: { ...base, category: 'note' }, display, point: 'note.items' })
  categories.contribute({
    contract: {
      ...directory,
      category: 'tool',
      layout: { ...directory.layout!, namespace: 'tools' },
    },
    display,
    generalCreation: 'closed',
    point: 'tool.items',
  })
  if (options.rival === true)
    categories.contribute({ contract: directory, display, point: 'bundle.rival' })
  const published: TenantPublishRequest<Principal>[] = []
  const checked: TenantCheckRequest<Principal>[] = []
  const discarded: string[] = []
  const calls: string[] = []
  const uploads: StoreUploads = {
    async begin(input) {
      calls.push(`begin ${input.operationId}`)
      return { kind: 'accepted', partBytes: 4, received: [{ path: 'README.md', bytes: 0 }] }
    },
    resume: async () => ({ kind: 'absent' }),
    async append(input) {
      calls.push(`append ${input.path}@${input.offset}`)
      return { kind: 'received', bytes: input.offset + input.bytes.length }
    },
    async reader(operationId) {
      calls.push(`reader ${operationId}`)
      return options.reader ?? { kind: 'ready', capability: BUNDLE, from: READER }
    },
    async discard(operationId) {
      discarded.push(operationId)
    },
    ...options.uploads,
  }
  const store: TenantLayerStore = {
    list: async () => ({ kind: 'invalid' }),
    held: async () => ({ kind: 'absent' }),
    files: async () => ({ kind: 'absent' }),
    version: async () => ({ kind: 'absent' }),
    holding: async () => ({ kind: 'absent' }),
    change: async () => ({ kind: 'unknown' }),
    recall: async () => options.recall ?? { kind: 'not-found' },
    async recallPublication(operationId) {
      calls.push(`recall ${operationId}`)
      if (options.publication === 'throws') throw new Error('the receipts cannot be read')
      return options.publication ?? { kind: 'not-found' }
    },
    recallById: async () => ({ kind: 'not-found' }),
    uploads,
    layers: [
      {
        layer: 'tenant',
        list: async () => ({ state: 'invalid' }),
        candidates: async () => ({ layer: 'tenant', state: 'unavailable' }),
      },
    ],
  }
  const management = createTenantManagement<Principal>({
    acting: {
      admit: async input => (input.principal.tenant === input.tenant ? 'admitted' : 'denied'),
    },
    categories,
    publishing: {
      async check(request) {
        checked.push(request)
        if (options.check === 'throws') throw new Error('the reply was lost')
        return options.check ?? CHECKED
      },
      async publish(request) {
        published.push(request)
        if (options.publish === 'throws') throw new Error('the reply was lost')
        return options.publish ?? PUBLISHED
      },
    },
    official: () => [],
    storeOf: async () => (options.unregistered === true ? undefined : store),
    ...(options.unregistered === true
      ? {
          writableStoreOf: async () => {
            calls.push('open for writing')
            return store
          },
        }
      : {}),
  })
  return { management, published, checked, discarded, calls }
}

const scope = { tenant: 'alice', principal: { tenant: 'alice' } } as const
const other = { tenant: 'alice', principal: { tenant: 'mallory' } } as const

describe('creating from data', () => {
  it('hands the body to the publishing service under the operation', async () => {
    const s = setup()
    const body = { kind: 'null' } as const
    expect(
      await s.management.createFromData({
        ...scope,
        operationId: 'op-1',
        capability: id('note', 'a'),
        body,
      }),
    ).toEqual(PUBLISHED)
    expect(s.published).toEqual([
      {
        ...scope,
        operationId: 'op-1',
        capability: id('note', 'a'),
        content: { kind: 'data', body },
      },
    ])
  })

  it('creating from data hands the body to the publishing service, which reads it', async () => {
    const s = setup()
    const body = { kind: 'object', entries: [{ key: 'a', value: { kind: 'string', value: 'x' } }] }
    await s.management.createFromData({
      ...scope,
      operationId: 'op-1',
      capability: id('note', 'a'),
      body: body as never,
    })
    expect(s.published.map(each => each.content)).toEqual([{ kind: 'data', body }])
  })

  it('a publishing service that throws leaves the outcome unknown', async () => {
    const s = setup({ publish: 'throws' })
    expect(
      await s.management.createFromData({
        ...scope,
        operationId: 'op-1',
        capability: id('note', 'a'),
        body: { kind: 'null' },
      }),
    ).toEqual({ kind: 'unknown', operationId: 'op-1' })
  })
})

describe('beginning an upload', () => {
  const begin = (capability = BUNDLE, who: typeof scope | typeof other = scope) => ({
    ...who,
    operationId: 'up-1',
    capability,
    entries: ENTRIES,
  })

  it('a principal who may not act for the tenant is denied and nothing is begun', async () => {
    const s = setup()
    expect(await s.management.beginUpload(begin(BUNDLE, other))).toEqual({ kind: 'denied' })
    expect(s.calls).toEqual([])
  })

  it.each([
    ['a category not there', id('gone', 'x'), { kind: 'unknown-category' }],
    [
      'a category closed to general creation',
      id('tool', 'x'),
      { kind: 'invalid', reason: 'creation-closed' },
    ],
    ['a data category', id('note', 'x'), { kind: 'invalid', reason: 'not-a-directory-category' }],
  ])('%s is refused before the store', async (_label, capability, answer) => {
    const s = setup()
    expect(await s.management.beginUpload(begin(capability))).toEqual(answer)
    expect(s.calls).toEqual([])
  })

  it('a category that is a conflict is unavailable, and nothing is begun', async () => {
    const s = setup({ rival: true })
    expect(await s.management.beginUpload(begin())).toEqual({ kind: 'unavailable' })
    expect(s.calls).toEqual([])
  })

  it('a directory category is begun in the store, and its answer passes through', async () => {
    const s = setup()
    expect(await s.management.beginUpload(begin())).toEqual({
      kind: 'accepted',
      partBytes: 4,
      received: [{ path: 'README.md', bytes: 0 }],
    })
    expect(s.calls).toEqual(['begin up-1'])
  })

  it('a store that throws answers unavailable', async () => {
    const s = setup({
      uploads: {
        begin: async () => {
          throw new Error('disk')
        },
      },
    })
    expect(await s.management.beginUpload(begin())).toEqual({ kind: 'unavailable' })
  })

  it('a tenant without a store yet: beginning an upload opens one for writing, and a read still finds none', async () => {
    const s = setup({ unregistered: true })
    expect(await s.management.beginUpload(begin())).toMatchObject({ kind: 'accepted' })
    expect(
      await s.management.recall({
        ...scope,
        operationId: 'op-1',
        request: { kind: 'create', capability: id('note', 'a') },
      }),
    ).toEqual({ kind: 'unavailable' })
    expect(s.calls).toEqual(['open for writing', 'begin up-1'])
  })
})

describe('appending to an upload', () => {
  const part = (who: typeof scope | typeof other = scope) => ({
    ...who,
    operationId: 'up-1',
    path: 'README.md',
    offset: 0,
    bytes: new TextEncoder().encode('hel'),
  })

  it('passes the part to the store and answers what it received', async () => {
    const s = setup()
    expect(await s.management.appendUpload(part())).toEqual({ kind: 'received', bytes: 3 })
  })

  it('a principal who may not act for the tenant is denied and nothing is written', async () => {
    const s = setup()
    expect(await s.management.appendUpload(part(other))).toEqual({ kind: 'denied' })
    expect(s.calls).toEqual([])
  })

  it('a store that throws answers unavailable', async () => {
    const s = setup({
      uploads: {
        append: async () => {
          throw new Error('disk')
        },
      },
    })
    expect(await s.management.appendUpload(part())).toEqual({ kind: 'unavailable' })
  })
})

describe('committing an upload: table one, third row', () => {
  const commit = (who: typeof scope | typeof other = scope) => ({ ...who, operationId: 'up-1' })

  it('a receipt under the operation is the answer: nothing is read or published again', async () => {
    const s = setup({
      publication: {
        kind: 'published',
        capability: BUNDLE,
        version: 'v1',
        holdingRef: 'held-1',
        changed: false,
      },
    })
    expect(await s.management.createFromUpload(commit())).toEqual({
      kind: 'published',
      version: 'v1',
      holdingRef: 'held-1',
      changed: false,
    })
    expect(s.calls).toEqual(['recall up-1'])
    expect(s.published).toEqual([])
  })

  it('a refused receipt is answered as it was refused', async () => {
    const s = setup({ publication: { kind: 'conflict' } })
    expect(await s.management.createFromUpload(commit())).toEqual({ kind: 'conflict' })
    expect(s.published).toEqual([])
  })

  it.each([
    ['no upload', { kind: 'absent' }],
    ['an upload not collected', { kind: 'incomplete', missing: ['README.md'] }],
    ['a store that cannot read it', { kind: 'unavailable' }],
  ] as const)(
    'without a receipt, %s is the answer and nothing is published',
    async (_label, reader) => {
      const s = setup({ reader })
      expect(await s.management.createFromUpload(commit())).toEqual(reader)
      expect(s.published).toEqual([])
    },
  )

  it('a collected upload is published as a directory of its own capability, then discarded', async () => {
    const s = setup()
    expect(await s.management.createFromUpload(commit())).toEqual(PUBLISHED)
    expect(s.calls).toEqual(['recall up-1', 'reader up-1'])
    expect(s.published).toEqual([
      {
        ...scope,
        operationId: 'up-1',
        capability: BUNDLE,
        content: { kind: 'directory', from: READER },
      },
    ])
    expect(s.discarded).toEqual(['up-1'])
  })

  it.each([
    ['refused', { kind: 'invalid', reason: 'bad' }],
    ['unknown', { kind: 'unknown', operationId: 'up-1' }],
  ] as const)('a publication %s keeps the upload', async (_label, outcome) => {
    const s = setup({ publish: outcome })
    expect(await s.management.createFromUpload(commit())).toEqual(outcome)
    expect(s.discarded).toEqual([])
  })

  it('a publication that throws is unknown, and the upload is kept', async () => {
    const s = setup({ publish: 'throws' })
    expect(await s.management.createFromUpload(commit())).toEqual({
      kind: 'unknown',
      operationId: 'up-1',
    })
    expect(s.discarded).toEqual([])
  })

  it('a discard that fails does not change the outcome', async () => {
    const s = setup({
      uploads: {
        discard: async () => {
          throw new Error('disk')
        },
      },
    })
    expect(await s.management.createFromUpload(commit())).toEqual(PUBLISHED)
  })

  it('receipts that cannot be read answer unavailable', async () => {
    const s = setup({ publication: 'throws' })
    expect(await s.management.createFromUpload(commit())).toEqual({ kind: 'unavailable' })
  })

  it('a principal who may not act for the tenant is denied before any receipt is read', async () => {
    const s = setup()
    expect(await s.management.createFromUpload(commit(other))).toEqual({ kind: 'denied' })
    expect(s.calls).toEqual([])
  })
})

describe('recalling an operation', () => {
  const recall = (
    request: Parameters<ReturnType<typeof setup>['management']['recall']>[0]['request'],
  ) => ({
    ...scope,
    operationId: 'op-1',
    request,
  })
  const receipt: StorePublication = {
    kind: 'published',
    capability: id('note', 'a'),
    version: 'v1',
    holdingRef: 'held-1',
    changed: true,
  }

  it('a creation answers its receipt, or an operation conflict when it was another capability', async () => {
    const s = setup({ publication: receipt })
    expect(
      await s.management.recall(recall({ kind: 'create', capability: id('note', 'a') })),
    ).toEqual(PUBLISHED)
    expect(
      await s.management.recall(recall({ kind: 'create', capability: id('note', 'b') })),
    ).toEqual({
      kind: 'operation-conflict',
    })
    expect(s.published).toEqual([])
  })

  it('a creation without a receipt was not committed, whatever is staged under its operation', async () => {
    const s = setup({ reader: { kind: 'absent' } })
    expect(
      await s.management.recall(recall({ kind: 'create', capability: id('note', 'a') })),
    ).toEqual({
      kind: 'not-committed',
    })
    expect(s.calls).toEqual(['recall op-1'])
  })

  it.each([
    ['still staged and collected', undefined, { kind: 'not-committed' }],
    [
      'still staged and not collected',
      { kind: 'incomplete', missing: ['a'] } as const,
      { kind: 'not-committed' },
    ],
    ['not staged', { kind: 'absent' } as const, { kind: 'absent' }],
    ['unreadable', { kind: 'unavailable' } as const, { kind: 'unavailable' }],
  ])('a commit without a receipt, %s, answers %j', async (_label, reader, answer) => {
    const s = setup(reader === undefined ? {} : { reader })
    expect(await s.management.recall(recall({ kind: 'commit' }))).toEqual(answer)
    expect(s.published).toEqual([])
  })

  it('a begin is resumed with what it was begun with, its expectation too', async () => {
    const resumed: unknown[] = []
    const s = setup({
      uploads: {
        async resume(input) {
          resumed.push(input)
          return { kind: 'absent' }
        },
      },
    })
    const begin = { kind: 'begin', capability: BUNDLE, entries: ENTRIES, expect: 'absent' } as const
    expect(await s.management.recall(recall(begin))).toEqual({ kind: 'not-committed' })
    expect(resumed).toEqual([
      { operationId: 'op-1', capability: BUNDLE, entries: ENTRIES, expect: 'absent' },
    ])
  })

  it('a begin answers what the store resumes, and one not there was not committed', async () => {
    const accepted = {
      kind: 'accepted',
      partBytes: 4,
      received: [{ path: 'README.md', bytes: 2 }],
    } as const
    const begin = { kind: 'begin', capability: BUNDLE, entries: ENTRIES } as const
    expect(await setup().management.recall(recall(begin))).toEqual({ kind: 'not-committed' })
    const s = setup({ uploads: { resume: async () => accepted } })
    expect(await s.management.recall(recall(begin))).toEqual(accepted)
    expect(s.calls).toEqual([])
  })

  it.each([
    ['setEnabled', { kind: 'setEnabled', holding: 'held-1', enabled: false } as const],
    ['remove', { kind: 'remove', holding: 'held-1' } as const],
  ])('%s answers its receipt, or not committed without one', async (_label, request) => {
    expect(await setup().management.recall(recall(request))).toEqual({ kind: 'not-committed' })
    const s = setup({ recall: { kind: 'committed', changed: false } })
    expect(await s.management.recall(recall(request))).toEqual({ kind: 'no-change' })
  })

  it('a principal who may not act for the tenant is denied; receipts that throw are unavailable', async () => {
    const s = setup()
    expect(
      await s.management.recall({ ...other, operationId: 'op-1', request: { kind: 'commit' } }),
    ).toEqual({ kind: 'denied' })
    const t = setup({ publication: 'throws' })
    expect(await t.management.recall(recall({ kind: 'commit' }))).toEqual({ kind: 'unavailable' })
  })
})

describe('a check of data or of an upload (AS-38)', () => {
  const NOTE = id('note', 'a')

  it('data goes to the publishing service as it is, with the expectation, and its answer comes back', async () => {
    const s = setup()
    const body = { kind: 'null' } as const
    const answer = await s.management.check({
      ...scope,
      capability: NOTE,
      content: { kind: 'data', body },
      expect: 'absent',
    })
    expect(answer).toEqual(CHECKED)
    expect(s.checked).toEqual([
      { ...scope, capability: NOTE, content: { kind: 'data', body }, expect: 'absent' },
    ])
    expect(s.calls).toEqual([])
  })

  it('an upload is read, not taken, and goes as a directory with the expectation of the check', async () => {
    const s = setup({ reader: { kind: 'ready', capability: BUNDLE, from: READER } })
    const answer = await s.management.check({
      ...scope,
      capability: BUNDLE,
      content: { kind: 'upload', upload: 'up-1' },
      expect: 'absent',
    })
    expect(answer).toEqual(CHECKED)
    expect(s.checked).toEqual([
      {
        ...scope,
        capability: BUNDLE,
        content: { kind: 'directory', from: READER },
        expect: 'absent',
      },
    ])
    expect(s.calls).toEqual(['reader up-1'])
    expect(s.discarded).toEqual([])
  })

  it.each([
    ['another category', id('note', 'docs')],
    ['another name', id('bundle', 'other')],
  ])(
    'an upload of %s is invalid, upload-of-another-asset, and nothing is checked',
    async (_, capability) => {
      const s = setup({ reader: { kind: 'ready', capability: BUNDLE, from: READER } })
      expect(
        await s.management.check({
          ...scope,
          capability,
          content: { kind: 'upload', upload: 'up-1' },
        }),
      ).toEqual({ kind: 'invalid', reason: 'upload-of-another-asset' })
      expect(s.checked).toEqual([])
    },
  )

  it.each([
    ['not there', { kind: 'absent' } as const],
    ['not complete', { kind: 'incomplete', missing: ['README.md'] } as const],
    ['unreadable', { kind: 'unavailable' } as const],
  ])('an upload %s answers as its commit would', async (_, reader) => {
    const s = setup({ reader })
    expect(
      await s.management.check({
        ...scope,
        capability: BUNDLE,
        content: { kind: 'upload', upload: 'up-1' },
      }),
    ).toEqual(reader)
    expect(s.checked).toEqual([])
  })

  it('an upload whose reader throws is unavailable', async () => {
    const s = setup({
      uploads: {
        reader: async () => {
          throw new Error('the staging cannot be read')
        },
      },
    })
    expect(
      await s.management.check({
        ...scope,
        capability: BUNDLE,
        content: { kind: 'upload', upload: 'up-1' },
      }),
    ).toEqual({ kind: 'unavailable' })
  })

  it('a principal who may not act for the tenant is denied before the upload is read', async () => {
    const s = setup()
    expect(
      await s.management.check({
        ...other,
        capability: BUNDLE,
        content: { kind: 'upload', upload: 'up-1' },
      }),
    ).toEqual({ kind: 'denied' })
    expect(s.calls).toEqual([])
  })

  it('a publishing service that throws is unavailable, for data as for an upload', async () => {
    const s = setup({ check: 'throws' })
    for (const content of [
      { kind: 'data', body: { kind: 'null' } },
      { kind: 'upload', upload: 'up-1' },
    ] as const)
      expect(await s.management.check({ ...scope, capability: BUNDLE, content })).toEqual({
        kind: 'unavailable',
      })
  })
})
