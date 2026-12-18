import { describe, expect, it } from 'vitest'
import { fail, succeed } from '@omne-harness/operation-result'
import {
  capabilityId,
  createCategoryPoint,
  createHeldAssetReads,
  createTenantManagement,
  digestBytes,
  type AssetRow,
  type BodyContract,
  type CapabilityId,
  type OfficialAsset,
  type PackageReader,
  type TenantLayerStore,
} from '@omne-harness/assets'

type Principal = Readonly<{ tenant: string }>

function id(category: string, name: string): CapabilityId {
  const made = capabilityId(category, name)
  if (!made.ok) throw new Error('identity')
  return made.id
}

const body = (category: string): BodyContract => ({
  category,
  schema: { kind: 'null' },
  judge: () => ({ ok: true }),
  deriveDeclarations: () => ({ entries: [] }),
  references: () => [],
})
const reel: BodyContract = {
  ...body('reel'),
  layout: {
    namespace: 'reels',
    limits: { files: 4, fileBytes: 64, totalBytes: 64 },
    inspect: async () => succeed({ kind: 'object', entries: [] }),
  },
}

const row = (name: string, enabled: boolean): AssetRow => ({
  capability: id('reel', name),
  layer: 'tenant',
  asset: `reel/${name}`,
  version: 'v1',
  selection: 'follow',
  enabled,
  holding: `held-${name}`,
  origin: 'customized',
  summary: null,
})

const encoder = new TextEncoder()
const CUT = encoder.encode('a cut of the reel')
const entries = [{ path: 'cut.bin', bytes: CUT.byteLength, digest: digestBytes(CUT) }]

/** A reader with no stream of its own, as an official package may be. */
const wholeOnly: PackageReader = {
  manifest: async () => succeed({ entries }),
  open: async (path, expected) =>
    path === 'cut.bin' && expected === digestBytes(CUT) ? succeed(CUT) : fail('entry-not-found'),
}

function setup(
  over: Partial<TenantLayerStore> | 'throws' = {},
  official: () => readonly OfficialAsset[] | 'unavailable' = () => [],
) {
  const categories = createCategoryPoint()
  categories.contribute({ contract: reel, display: { title: 'Reel', summary: 'R.' }, point: 'r' })
  categories.contribute({
    contract: body('rival'),
    display: { title: 'A', summary: 'A.' },
    point: 'x',
  })
  categories.contribute({
    contract: body('rival'),
    display: { title: 'B', summary: 'B.' },
    point: 'y',
  })
  categories.contribute({
    contract: body('note'),
    display: { title: 'N', summary: 'N.' },
    point: 'n',
  })
  const touched: string[] = []
  const admitted: string[] = []
  const write = (name: string) => async () => {
    touched.push(name)
    throw new Error(`${name} is a write`)
  }
  const store: TenantLayerStore = {
    list: async request =>
      request.category === 'reel'
        ? { kind: 'page', items: [row('a', true), row('b', false)], next: null }
        : { kind: 'unavailable' },
    held: async () => ({ kind: 'absent' }),
    files: async capability =>
      capability.category === 'note'
        ? { kind: 'body', version: 'v1', body: { kind: 'null' } }
        : { kind: 'files', version: 'v1', from: wholeOnly },
    async version(capability, version) {
      touched.push(`version ${version}`)
      return version === 'v0' ? { kind: 'files', version, from: wholeOnly } : { kind: 'absent' }
    },
    holding: write('holding'),
    change: write('change'),
    recall: write('recall'),
    recallPublication: write('recallPublication'),
    recallById: write('recallById'),
    uploads: {
      begin: write('begin'),
      resume: write('resume'),
      append: write('append'),
      reader: write('reader'),
      discard: write('discard'),
    },
    layers: [],
    ...(over === 'throws' ? {} : over),
  }
  const ports = {
    acting: {
      async admit(input: Readonly<{ principal: Principal; tenant: string }>) {
        admitted.push(`${input.principal.tenant}->${input.tenant}`)
        return input.principal.tenant === input.tenant ? ('admitted' as const) : ('denied' as const)
      },
    },
    categories,
    publishing: { publish: write('publish'), check: write('check') },
    official,
    async storeOf() {
      if (over === 'throws') throw new Error('the tenant set does not open')
      return store
    },
  }
  return {
    reads: createHeldAssetReads<Principal>(ports),
    management: createTenantManagement<Principal>(ports),
    touched,
    admitted,
  }
}

const alice = { tenant: 'alice', principal: { tenant: 'alice' } } as const

async function text(parts: AsyncIterable<Uint8Array>): Promise<string> {
  let read = ''
  for await (const part of parts) read += new TextDecoder().decode(part)
  return read
}

describe('the list of the read port is the management list (I-4)', () => {
  it('answers the same rows as the management view at the same moment: the disabled one with it, flagged', async () => {
    const s = setup()
    const asked = { ...alice, category: 'reel', after: null, limit: 10 }
    const listed = await s.reads.list(asked)
    expect(listed).toEqual(await s.management.list(asked))
    expect(listed).toMatchObject({
      kind: 'page',
      items: [{ enabled: true }, { enabled: false }],
      completeness: 'complete',
    })
  })

  it.each([
    ['a limit of 0', { category: 'reel', limit: 0 }, 'invalid'],
    ['a limit over the page', { category: 'reel', limit: 101 }, 'invalid'],
    ['a category that is not there', { category: 'gone', limit: 10 }, 'unknown-category'],
    ['a store that cannot list', { category: 'note', limit: 10 }, 'unavailable'],
  ])('%s answers %s, never an empty page', async (_, asked, kind) => {
    expect(await setup().reads.list({ ...alice, after: null, ...asked })).toEqual({ kind })
  })

  it('another tenant is denied before anything is read, and the answer is the same whether the asset is there or not', async () => {
    const s = setup()
    const bob = { tenant: 'alice', principal: { tenant: 'bob' } }
    expect(await s.reads.list({ ...bob, category: 'reel', after: null, limit: 10 })).toEqual({
      kind: 'denied',
    })
    const there = await s.reads.open({ ...bob, capability: id('reel', 'a') })
    const absent = await s.reads.open({ ...bob, capability: id('reel', 'nothing') })
    expect([there, absent]).toEqual([{ kind: 'denied' }, { kind: 'denied' }])
    expect(s.touched).toEqual([])
  })
})

describe('open reads the held version or one version of its line (I-2, I-3)', () => {
  it('a directory without a version is the held version, as files answers, and its reader streams', async () => {
    const s = setup()
    const opened = await s.reads.open({ ...alice, capability: id('reel', 'a') })
    if (opened.kind !== 'files') throw new Error(opened.kind)
    expect(opened.version).toBe('v1')
    expect(opened.from).not.toBe(wholeOnly)
    expect(Object.isFrozen(opened.from)).toBe(true)
    expect(await opened.from.manifest()).toEqual(succeed({ entries }))
    expect(await opened.from.open('cut.bin', digestBytes(CUT))).toEqual(succeed(CUT))
    expect(await text(opened.from.stream('cut.bin', digestBytes(CUT)))).toBe('a cut of the reel')
    expect(
      await text(opened.from.stream('cut.bin', digestBytes(CUT), { offset: 2, length: 3 })),
    ).toBe('cut')
    expect(await s.management.files({ ...alice, capability: id('reel', 'a') })).toMatchObject({
      kind: 'files',
      version: 'v1',
    })
  })

  it('data answers its body and version', async () => {
    expect(await setup().reads.open({ ...alice, capability: id('note', 'a') })).toEqual({
      kind: 'body',
      version: 'v1',
      body: { kind: 'null' },
    })
  })

  it('with a version it reads that version of the line; a version not on it is absent', async () => {
    const s = setup()
    expect(
      await s.reads.open({ ...alice, capability: id('reel', 'a'), version: 'v0' }),
    ).toMatchObject({ kind: 'files', version: 'v0' })
    expect(await s.reads.open({ ...alice, capability: id('reel', 'a'), version: 'v9' })).toEqual({
      kind: 'absent',
    })
    expect(s.touched).toEqual(['version v0', 'version v9'])
  })

  it('the layer answers what it holds before an official asset of the name; only what it does not hold is the official one', async () => {
    const officialReel: OfficialAsset = {
      capability: id('reel', 'a'),
      asset: 'official/reel/a',
      version: 'official-v',
      body: { kind: 'null' },
      files: wholeOnly,
    }
    const s = setup(
      {
        files: async c =>
          c.name === 'a' ? { kind: 'files', version: 'v1', from: wholeOnly } : { kind: 'absent' },
      },
      () => [officialReel, { ...officialReel, capability: id('reel', 'b') }],
    )
    expect(await s.reads.open({ ...alice, capability: id('reel', 'a') })).toMatchObject({
      version: 'v1',
    })
    expect(await s.reads.open({ ...alice, capability: id('reel', 'b') })).toMatchObject({
      kind: 'files',
      version: 'official-v',
    })
    const unread = setup({ files: async () => ({ kind: 'absent' }) }, () => 'unavailable')
    expect(await unread.reads.open({ ...alice, capability: id('reel', 'b') })).toEqual({
      kind: 'unavailable',
    })
  })

  it.each([
    ['a category that is not there', setup(), id('gone', 'a')],
    ['a category with two contributions', setup(), id('rival', 'a')],
    ['a store that does not open', setup('throws'), id('reel', 'a')],
    [
      'a store whose read throws',
      setup({
        files: async () => {
          throw new Error('read failed')
        },
      }),
      id('reel', 'a'),
    ],
  ])('%s is unavailable, not absent', async (_, s, capability) => {
    expect(await s.reads.open({ ...alice, capability })).toEqual({ kind: 'unavailable' })
  })

  it('writes nothing: no store write, no publish, no upload', async () => {
    const s = setup()
    await s.reads.list({ ...alice, category: 'reel', after: null, limit: 10 })
    await s.reads.open({ ...alice, capability: id('reel', 'a') })
    await s.reads.open({ ...alice, capability: id('reel', 'a'), version: 'v0' })
    expect(s.touched).toEqual(['version v0'])
  })
})
