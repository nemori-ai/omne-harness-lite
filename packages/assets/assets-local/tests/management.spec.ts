import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { writeJsonText } from '@omne-harness/json-text'
import {
  capabilityId,
  contractsFor,
  createCategoryPoint,
  createTenantManagement,
  createTenantPublishing,
  digestBytes,
  packageDigest,
  pinBody,
  readBodyText,
  type BodyContract,
  type CapabilityId,
  type JsonValue,
  type PackageReader,
  type TenantActing,
} from '@omne-harness/assets'
import { createTenantLayerStore } from '../src/layer-store.ts'
import { createTenantPublisher } from '../src/tenant-publisher.ts'
import { openWorld, type World } from './world.ts'

const worlds: World[] = []
afterEach(async () => {
  for (const world of worlds.splice(0)) await world.close()
})

const display = { title: 'Test', summary: 'A category that exists only in these tests.' }
const NOTE_SUMMARY = { title: 'A note', description: 'One sentence.', facts: [] }

function category(name: string, directory: boolean): BodyContract {
  return {
    category: name,
    schema: { kind: 'null' },
    judge: () => ({ ok: true }),
    deriveDeclarations: () => ({ entries: [] }),
    references: () => [],
    ...(directory
      ? {
          layout: {
            namespace: `${name}s`,
            limits: { files: 4, fileBytes: 64, totalBytes: 128 },
            inspect: async () => ({ ok: { kind: 'object', entries: [] } }),
          },
        }
      : { summarize: () => NOTE_SUMMARY }),
  }
}

function id(name: string, capability: string): CapabilityId {
  const made = capabilityId(name, capability)
  if (!made.ok) throw new Error('identity')
  return made.id
}

function read(text: string): JsonValue {
  const result = readBodyText(text, {
    maxBytes: 64,
    maxDepth: 2,
    maxItems: 4,
    maxMembers: 4,
    maxStringLength: 32,
    maxNumberLength: 8,
  })
  if (result.kind !== 'ok') throw new Error('body')
  return result.value
}

const encoder = new TextEncoder()
function files(content: Readonly<Record<string, string>>): PackageReader {
  const bytes = new Map(Object.entries(content).map(([path, text]) => [path, encoder.encode(text)]))
  return {
    async manifest() {
      return {
        ok: {
          entries: [...bytes].map(([path, data]) => ({
            path,
            bytes: data.length,
            digest: digestBytes(data),
          })),
        },
      }
    },
    async open(path) {
      const data = bytes.get(path)
      return data === undefined ? { failure: 'entry-not-found' } : { ok: data }
    },
  }
}

type Principal = Readonly<{ tenant: string }>
const ALICE = { tenant: 'tenant-a', principal: { tenant: 'tenant-a' } } as const

async function world() {
  const categories = createCategoryPoint()
  categories.contribute({ contract: category('note', false), display, point: 'note.items' })
  categories.contribute({ contract: category('bundle', true), display, point: 'bundle.items' })
  const packageRoot = realpathSync(mkdtempSync(join(tmpdir(), 'assets-management-')))
  const opened = await openWorld({
    withBook: true,
    categories,
    packageRoot,
    uploads: { idleMs: 60_000, maxOpen: 4, partBytes: 8 },
  })
  worlds.push(opened)
  const publisher = createTenantPublisher(opened.owner, 'tenant-a')
  const acting: TenantActing<Principal> = {
    admit: async ({ principal, tenant }) => (principal.tenant === tenant ? 'admitted' : 'denied'),
  }
  const publishing = createTenantPublishing<Principal>({
    acting,
    categories,
    publisherOf: async tenant => (tenant === 'tenant-a' ? publisher : undefined),
  })
  const beforePublish: { run?: () => void } = {}
  const management = createTenantManagement<Principal>({
    acting,
    categories,
    publishing: {
      check: request => publishing.check(request),
      async publish(request) {
        beforePublish.run?.()
        return publishing.publish(request)
      },
    },
    official: () => [],
    storeOf: async tenant =>
      tenant === 'tenant-a'
        ? createTenantLayerStore(opened.owner, 'tenant-a', contractsFor(categories, null), [
            opened.tenantLayer,
          ])
        : undefined,
  })
  async function publish(
    name: string,
    text = '{"a":1}',
    operationId = `publish-${name}-${Buffer.from(text).toString('hex')}`,
  ) {
    const outcome = await publisher.publish({
      operationId,
      capability: id('note', name),
      content: { kind: 'data', body: read(text) },
    })
    if (outcome.kind !== 'published') throw new Error(JSON.stringify(outcome))
    return outcome.holdingRef
  }
  async function names(category = 'note') {
    const page = await management.list({ ...ALICE, category, after: null, limit: 10 })
    if (page.kind !== 'page') throw new Error(JSON.stringify(page))
    return page.items.map(item => `${item.capability.name}:${item.enabled ? 'on' : 'off'}`)
  }
  return { ...opened, packageRoot, publisher, management, publish, names, beforePublish }
}

describe('the management service over the local assets of a tenant', () => {
  it('lists the held assets of one category with their holding, origin and summary; disabled ones in, removed ones out', async () => {
    const w = await world()
    const a = await w.publish('a')
    await w.publish('b')
    const c = await w.publish('c')
    await w.management.setEnabled({
      ...ALICE,
      operationId: 'disable-a',
      holding: a,
      enabled: false,
    })
    await w.management.remove({ ...ALICE, operationId: 'remove-c', holding: c })
    const page = await w.management.list({ ...ALICE, category: 'note', after: null, limit: 10 })
    expect(page).toMatchObject({
      kind: 'page',
      next: null,
      completeness: 'complete',
      items: [
        {
          capability: { name: 'a' },
          enabled: false,
          holding: a,
          origin: 'customized',
          summary: NOTE_SUMMARY,
        },
        { capability: { name: 'b' }, enabled: true, origin: 'customized' },
      ],
    })
  })

  it('refuses the principal of another tenant on every method, and says nothing of the asset', async () => {
    const w = await world()
    const a = await w.publish('a')
    const bob = { tenant: 'tenant-a', principal: { tenant: 'tenant-b' } }
    expect(await w.management.list({ ...bob, category: 'note', after: null, limit: 10 })).toEqual({
      kind: 'denied',
    })
    expect(await w.management.describe({ ...bob, capability: id('note', 'a') })).toEqual({
      kind: 'denied',
    })
    expect(await w.management.remove({ ...bob, operationId: 'remove', holding: a })).toEqual({
      kind: 'denied',
    })
    expect(await w.names()).toEqual(['a:on'])
  })

  it('describes a data asset with its body, and a directory asset with its files, without their bytes', async () => {
    const w = await world()
    await w.publish('a', '{"a":7}')
    expect(await w.management.describe({ ...ALICE, capability: id('note', 'a') })).toMatchObject({
      kind: 'asset',
      revision: 1,
      content: { kind: 'data', body: read('{"a":7}') },
      standing: { kind: 'selected' },
      settings: false,
      row: { summary: NOTE_SUMMARY, origin: 'customized' },
    })
    await w.publisher.publish({
      operationId: 'publish-bundle',
      capability: id('bundle', 'b'),
      content: { kind: 'directory', from: files({ 'README.md': 'hello', 'docs/a.txt': 'abc' }) },
    })
    expect(await w.management.describe({ ...ALICE, capability: id('bundle', 'b') })).toMatchObject({
      kind: 'asset',
      content: {
        kind: 'directory',
        entries: [
          { path: 'README.md', bytes: 5 },
          { path: 'docs/a.txt', bytes: 3 },
        ],
      },
      row: { summary: null },
    })
  })

  it('gives the files of the held version: a directory as its package, data as its body, none when not held', async () => {
    const w = await world()
    await w.publisher.publish({
      operationId: 'publish-bundle',
      capability: id('bundle', 'b'),
      content: { kind: 'directory', from: files({ 'README.md': 'hello', 'docs/a.txt': 'abc' }) },
    })
    const held = await w.management.files({ ...ALICE, capability: id('bundle', 'b') })
    if (held.kind !== 'files') throw new Error(JSON.stringify(held))
    const described = await w.management.describe({ ...ALICE, capability: id('bundle', 'b') })
    expect(described).toMatchObject({ row: { version: held.version } })
    const manifest = await held.from.manifest()
    if (!('ok' in manifest)) throw new Error(JSON.stringify(manifest))
    const hello = digestBytes(encoder.encode('hello'))
    expect(manifest.ok.entries).toEqual([
      { path: 'README.md', bytes: 5, digest: hello },
      { path: 'docs/a.txt', bytes: 3, digest: digestBytes(encoder.encode('abc')) },
    ])
    const opened = await held.from.open('README.md', hello)
    if (!('ok' in opened)) throw new Error(JSON.stringify(opened))
    expect(new TextDecoder().decode(opened.ok)).toBe('hello')
    await w.publish('a', '{"a":7}')
    expect(await w.management.files({ ...ALICE, capability: id('note', 'a') })).toMatchObject({
      kind: 'body',
      body: read('{"a":7}'),
    })
    expect(await w.management.files({ ...ALICE, capability: id('note', 'z') })).toEqual({
      kind: 'absent',
    })
    expect(
      await w.management.files({
        ...ALICE,
        principal: { tenant: 'tenant-b' },
        capability: id('note', 'a'),
      }),
    ).toEqual({ kind: 'denied' })
  })

  it('a disabled asset is described as filtered out for being disabled; a removed one is absent', async () => {
    const w = await world()
    const a = await w.publish('a')
    await w.management.setEnabled({ ...ALICE, operationId: 'off', holding: a, enabled: false })
    expect(await w.management.describe({ ...ALICE, capability: id('note', 'a') })).toMatchObject({
      standing: { kind: 'filtered', reason: 'disabled' },
    })
    await w.management.remove({ ...ALICE, operationId: 'gone', holding: a })
    expect(await w.management.describe({ ...ALICE, capability: id('note', 'a') })).toEqual({
      kind: 'absent',
    })
  })

  it('disable, enable and remove answer as table two says, and every read sees the new state', async () => {
    const w = await world()
    const a = await w.publish('a')
    const change = (operationId: string, enabled: boolean) =>
      w.management.setEnabled({ ...ALICE, operationId, holding: a, enabled })
    expect(await change('off-1', false)).toEqual({ kind: 'changed' })
    expect(await w.names()).toEqual(['a:off'])
    expect(await change('off-2', false)).toEqual({ kind: 'no-change' })
    expect(await change('on-1', true)).toEqual({ kind: 'changed' })
    expect(await w.management.remove({ ...ALICE, operationId: 'rm-1', holding: a })).toEqual({
      kind: 'changed',
    })
    expect(await w.names()).toEqual([])
    expect(await change('on-2', true)).toEqual({ kind: 'not-writable', reason: 'removed' })
    expect(await w.management.remove({ ...ALICE, operationId: 'rm-2', holding: a })).toEqual({
      kind: 'no-change',
    })
    expect(
      await w.management.setEnabled({
        ...ALICE,
        operationId: 'x',
        holding: 'held-none',
        enabled: false,
      }),
    ).toEqual({
      kind: 'absent',
    })
  })

  it('the same operation sent again answers its first receipt; with another input it is an operation conflict', async () => {
    const w = await world()
    const a = await w.publish('a')
    const off = { ...ALICE, operationId: 'off', holding: a, enabled: false }
    expect(await w.management.setEnabled(off)).toEqual({ kind: 'changed' })
    expect(await w.management.setEnabled(off)).toEqual({ kind: 'changed' })
    expect(await w.management.setEnabled({ ...off, enabled: true })).toEqual({
      kind: 'operation-conflict',
    })
    expect(await w.management.remove({ ...ALICE, operationId: 'off', holding: a })).toEqual({
      kind: 'operation-conflict',
    })
    expect(await w.names()).toEqual(['a:off'])
  })

  it('a recall of a change asks with its holding and its change; another holding, change or kind under that operation is a conflict', async () => {
    const w = await world()
    const a = await w.publish('a')
    const b = await w.publish('b')
    const off = { ...ALICE, operationId: 'off', holding: a, enabled: false }
    expect(await w.management.setEnabled(off)).toEqual({ kind: 'changed' })
    const recall = (request: Parameters<typeof w.management.recall>[0]['request']) =>
      w.management.recall({ ...ALICE, operationId: 'off', request })
    expect(await recall({ kind: 'setEnabled', holding: a, enabled: false })).toEqual({
      kind: 'changed',
    })
    expect(await recall({ kind: 'setEnabled', holding: b, enabled: false })).toEqual({
      kind: 'operation-conflict',
    })
    expect(await recall({ kind: 'setEnabled', holding: a, enabled: true })).toEqual({
      kind: 'operation-conflict',
    })
    expect(await recall({ kind: 'remove', holding: a })).toEqual({ kind: 'operation-conflict' })
    expect(await recall({ kind: 'create', capability: id('note', 'a') })).toEqual({
      kind: 'operation-conflict',
    })
  })

  it('recalls an operation by its id alone: what it was, on which capability, and its first outcome', async () => {
    const w = await world()
    const made = await w.management.createFromData({
      ...ALICE,
      operationId: 'make-a',
      capability: id('note', 'a'),
      body: read('{"a":1}'),
    })
    if (made.kind !== 'published') throw new Error(JSON.stringify(made))
    const byId = (operationId: string) => w.management.recallById({ ...ALICE, operationId })
    expect(await byId('make-a')).toEqual({
      kind: 'publish',
      capability: id('note', 'a'),
      version: made.version,
      outcome: made,
    })
    const holding = made.holdingRef
    await w.management.setEnabled({ ...ALICE, operationId: 'off', holding, enabled: false })
    await w.management.setEnabled({ ...ALICE, operationId: 'off-again', holding, enabled: false })
    await w.management.remove({ ...ALICE, operationId: 'rm', holding })
    expect(await byId('off')).toEqual({
      kind: 'setEnabled',
      holding,
      capability: id('note', 'a'),
      enabled: false,
      outcome: { kind: 'changed' },
    })
    // A change the service decides is no change writes nothing, so there is no operation to recall.
    expect(await byId('off-again')).toEqual({ kind: 'absent' })
    expect(await byId('rm')).toEqual({
      kind: 'remove',
      holding,
      capability: id('note', 'a'),
      outcome: { kind: 'changed' },
    })
    expect(await byId('never')).toEqual({ kind: 'absent' })
    expect(
      await w.management.recallById({
        ...ALICE,
        principal: { tenant: 'tenant-b' },
        operationId: 'rm',
      }),
    ).toEqual({ kind: 'denied' })
    expect(await w.names()).toEqual([])
  })

  it('a holding the deployment installed is official: it is listed, but not disabled or removed', async () => {
    const w = await world()
    await w.owner.publish({
      operationId: 'deploy-publish',
      assetRef: 'note/d',
      expectedRevision: 0,
      pinned: pinBody({
        identity: id('note', 'd'),
        version: 'v1',
        source: 'deploy',
        body: read('1'),
      }),
    })
    await w.owner.hold({
      operationId: 'deploy-hold',
      holdingRef: 'deployment.note.d',
      scopeRef: 'tenant-a',
      assetRef: 'note/d',
      selection: { kind: 'pinned', version: 'v1' },
      sources: [
        {
          sourceId: 'deploy',
          ownerRef: 'deployment',
          scope: { kind: 'tenant', subjectRef: 'tenant-a' },
        },
      ],
      grants: [],
    })
    const holding = 'deployment.note.d'
    expect(
      await w.management.list({ ...ALICE, category: 'note', after: null, limit: 10 }),
    ).toMatchObject({
      items: [{ holding, origin: 'official' }],
    })
    expect(
      await w.management.setEnabled({ ...ALICE, operationId: 'off', holding, enabled: false }),
    ).toEqual({
      kind: 'not-writable',
      reason: 'official',
    })
    expect(await w.management.remove({ ...ALICE, operationId: 'rm', holding })).toEqual({
      kind: 'not-writable',
      reason: 'official',
    })
    expect(await w.names()).toEqual(['d:on'])
    expect(await w.management.files({ ...ALICE, capability: id('note', 'd') })).toEqual({
      kind: 'body',
      version: 'v1',
      body: read('1'),
    })
  })

  it('the old reference of a holding removed and created again never reaches the new one', async () => {
    const w = await world()
    const old = await w.publish('a', '{"a":1}')
    await w.management.remove({ ...ALICE, operationId: 'rm', holding: old })
    const fresh = await w.publish('a', '{"a":2}')
    expect(fresh).not.toBe(old)
    expect(
      await w.management.setEnabled({
        ...ALICE,
        operationId: 'off-old',
        holding: old,
        enabled: false,
      }),
    ).toEqual({
      kind: 'not-writable',
      reason: 'removed',
    })
    expect(await w.management.remove({ ...ALICE, operationId: 'rm-old', holding: old })).toEqual({
      kind: 'no-change',
    })
    expect(await w.names()).toEqual(['a:on'])
  })

  it('an unregistered category is unknown-category; a cursor that is no name is invalid', async () => {
    const w = await world()
    expect(
      await w.management.list({ ...ALICE, category: 'nobody', after: null, limit: 10 }),
    ).toEqual({
      kind: 'unknown-category',
    })
    expect(await w.management.list({ ...ALICE, category: 'note', after: '', limit: 10 })).toEqual({
      kind: 'invalid',
    })
  })
})

describe('creating assets through the management service over the local assets of a tenant', () => {
  const DOCS = id('bundle', 'docs')
  const LONG = 'a file longer than one part'
  const ENTRIES = [
    { path: 'README.md', bytes: LONG.length },
    { path: 'lib/a.txt', bytes: 3 },
  ]
  const begin = (operationId = 'up-1') =>
    ({ ...ALICE, operationId, capability: DOCS, entries: ENTRIES }) as const

  async function send(
    w: Awaited<ReturnType<typeof world>>,
    path: string,
    text: string,
    operationId = 'up-1',
  ) {
    const bytes = encoder.encode(text)
    let offset = 0
    while (offset < bytes.length) {
      const sent = await w.management.appendUpload({
        ...ALICE,
        operationId,
        path,
        offset,
        bytes: bytes.subarray(offset, offset + 8),
      })
      if (sent.kind !== 'received') throw new Error(JSON.stringify(sent))
      offset = sent.bytes
    }
  }

  async function nothingVisible(w: Awaited<ReturnType<typeof world>>) {
    expect(await w.names('bundle')).toEqual([])
    expect(await w.management.describe({ ...ALICE, capability: DOCS })).toEqual({ kind: 'absent' })
    expect(await w.owner.readHeldCapability({ capability: DOCS })).toEqual({ kind: 'absent' })
    expect(
      await w.management.list({
        tenant: 'tenant-a',
        principal: { tenant: 'tenant-b' },
        category: 'bundle',
        after: null,
        limit: 10,
      }),
    ).toEqual({ kind: 'denied' })
  }

  it('an upload begun as create only keeps that to its commit: a second one for the same asset is a conflict (AS-37)', async () => {
    const w = await world()
    for (const operationId of ['up-1', 'up-2']) {
      await w.management.beginUpload({ ...begin(operationId), expect: 'absent' })
      await send(w, 'README.md', LONG, operationId)
      await send(w, 'lib/a.txt', 'abc', operationId)
    }
    const first = await w.management.createFromUpload({ ...ALICE, operationId: 'up-1' })
    expect(first).toMatchObject({ kind: 'published', changed: true })
    const before = await w.management.describe({ ...ALICE, capability: DOCS })
    expect(await w.management.createFromUpload({ ...ALICE, operationId: 'up-2' })).toEqual({
      kind: 'conflict',
    })
    expect(await w.management.describe({ ...ALICE, capability: DOCS })).toEqual(before)
  })

  it('a create only is recalled with its original request: what it answered, its conflict too (AS-37)', async () => {
    const w = await world()
    const create = (operationId: string) =>
      w.management.createFromData({
        ...ALICE,
        operationId,
        capability: id('note', 'a'),
        body: read('{"a":1}'),
        expect: 'absent',
      })
    const first = await create('c-1')
    expect(first).toMatchObject({ kind: 'published' })
    expect(await create('c-2')).toEqual({ kind: 'conflict' })
    const request = { kind: 'create', capability: id('note', 'a'), expect: 'absent' } as const
    expect(await w.management.recall({ ...ALICE, operationId: 'c-1', request })).toEqual(first)
    expect(await w.management.recall({ ...ALICE, operationId: 'c-2', request })).toEqual({
      kind: 'conflict',
    })
  })

  it('beginning an upload again with another expectation is another input under the same operation', async () => {
    const w = await world()
    await w.management.beginUpload(begin())
    expect(await w.management.beginUpload({ ...begin(), expect: 'absent' })).toEqual({
      kind: 'operation-conflict',
    })
  })

  it('a check of an upload reads it without taking it: the commit after it publishes the version it answered (AS-38)', async () => {
    const w = await world()
    await w.management.beginUpload(begin())
    await send(w, 'README.md', LONG)
    await send(w, 'lib/a.txt', 'abc')
    const check = {
      ...ALICE,
      capability: DOCS,
      content: { kind: 'upload', upload: 'up-1' },
    } as const
    const checked = await w.management.check(check)
    if (checked.kind !== 'checked') throw new Error(JSON.stringify(checked))
    await nothingVisible(w)
    expect(await w.management.check(check)).toEqual(checked)
    const outcome = await w.management.createFromUpload({ ...ALICE, operationId: 'up-1' })
    expect(outcome).toMatchObject({ kind: 'published', version: checked.version })
  })

  it('a check of an upload not there, not complete, or for another asset answers as its commit would', async () => {
    const w = await world()
    const check = (upload: string, capability = DOCS) =>
      w.management.check({ ...ALICE, capability, content: { kind: 'upload', upload } })
    expect(await check('up-9')).toEqual({ kind: 'absent' })
    await w.management.beginUpload(begin())
    await send(w, 'README.md', LONG)
    expect(await check('up-1')).toEqual({ kind: 'incomplete', missing: ['lib/a.txt'] })
    await send(w, 'lib/a.txt', 'abc')
    expect(await check('up-1', id('bundle', 'other'))).toEqual({
      kind: 'invalid',
      reason: 'upload-of-another-asset',
    })
    expect(
      await w.management.check({
        tenant: 'tenant-a',
        principal: { tenant: 'tenant-b' },
        capability: DOCS,
        content: { kind: 'upload', upload: 'up-1' },
      }),
    ).toEqual({ kind: 'denied' })
  })

  it('a directory sent in parts is published on commit, held, listed, and its upload is gone', async () => {
    const w = await world()
    expect(await w.management.beginUpload(begin())).toMatchObject({
      kind: 'accepted',
      partBytes: 8,
    })
    await send(w, 'README.md', LONG)
    await send(w, 'lib/a.txt', 'abc')
    const outcome = await w.management.createFromUpload({ ...ALICE, operationId: 'up-1' })
    expect(outcome).toMatchObject({ kind: 'published', changed: true })
    expect(await w.names('bundle')).toEqual(['docs:on'])
    const described = await w.management.describe({ ...ALICE, capability: DOCS })
    expect(described.kind === 'asset' && described.content).toEqual({
      kind: 'directory',
      entries: ENTRIES,
    })
    expect(await w.owner.uploads.reader('up-1')).toEqual({ kind: 'absent' })
  })

  it('half an upload is visible to nobody: after begin, with half received, and collected before commit', async () => {
    const w = await world()
    await w.management.beginUpload(begin())
    await nothingVisible(w)
    await send(w, 'README.md', LONG)
    await nothingVisible(w)
    await send(w, 'lib/a.txt', 'abc')
    await nothingVisible(w)
  })

  it('a commit before everything arrived names the missing paths and publishes nothing', async () => {
    const w = await world()
    await w.management.beginUpload(begin())
    await send(w, 'README.md', LONG)
    expect(await w.management.createFromUpload({ ...ALICE, operationId: 'up-1' })).toEqual({
      kind: 'incomplete',
      missing: ['lib/a.txt'],
    })
    expect(await w.names('bundle')).toEqual([])
  })

  it('after a commit has published and dropped the upload, the same commit and its recall answer the same outcome', async () => {
    const w = await world()
    await w.management.beginUpload(begin())
    await send(w, 'README.md', LONG)
    await send(w, 'lib/a.txt', 'abc')
    const first = await w.management.createFromUpload({ ...ALICE, operationId: 'up-1' })
    expect(first.kind).toBe('published')
    expect(await w.management.createFromUpload({ ...ALICE, operationId: 'up-1' })).toEqual(first)
    expect(
      await w.management.recall({ ...ALICE, operationId: 'up-1', request: { kind: 'commit' } }),
    ).toEqual(first)
  })

  it('an upload swept while it is committed publishes nothing and leaves no version', async () => {
    const w = await world()
    await w.management.beginUpload(begin())
    await send(w, 'README.md', LONG)
    await send(w, 'lib/a.txt', 'abc')
    w.beforePublish.run = () =>
      rmSync(join(w.packageRoot, '.uploads'), { recursive: true, force: true })
    expect(await w.management.createFromUpload({ ...ALICE, operationId: 'up-1' })).toEqual({
      kind: 'invalid',
      reason: 'source-failed:material-unavailable',
    })
    expect(await w.names('bundle')).toEqual([])
    expect(await w.owner.readAsset({ assetRef: 'bundle/docs' })).toEqual({ kind: 'absent' })
    expect(
      await w.management.recall({ ...ALICE, operationId: 'up-1', request: { kind: 'commit' } }),
    ).toEqual({ kind: 'absent' })
  })

  it('a begin on a data category is invalid; one over the limits says which limit', async () => {
    const w = await world()
    expect(await w.management.beginUpload({ ...begin(), capability: id('note', 'a') })).toEqual({
      kind: 'invalid',
      reason: 'not-a-directory-category',
    })
    expect(
      await w.management.beginUpload({
        ...begin(),
        entries: ['a', 'b', 'c', 'd', 'e'].map(path => ({ path, bytes: 1 })),
      }),
    ).toEqual({ kind: 'invalid', reason: 'limit-exceeded:files' })
  })

  it('two creations of one name at once: exactly one is published, and the other is recalled as the conflict it was', async () => {
    const w = await world()
    const make = (operationId: string) =>
      w.management.createFromData({
        ...ALICE,
        operationId,
        capability: id('note', 'same'),
        body: read(`{"by":"${operationId}"}`),
      })
    const outcomes = await Promise.all([make('make-1'), make('make-2')])
    expect(outcomes.map(outcome => outcome.kind).sort()).toEqual(['conflict', 'published'])
    const loser = outcomes[0]?.kind === 'conflict' ? 'make-1' : 'make-2'
    expect(
      await w.management.recall({
        ...ALICE,
        operationId: loser,
        request: { kind: 'create', capability: id('note', 'same') },
      }),
    ).toEqual({ kind: 'conflict' })
    expect(await w.names()).toEqual(['same:on'])
  })

  it('a data asset is created through the service, and its recall answers the same; another capability conflicts', async () => {
    const w = await world()
    const outcome = await w.management.createFromData({
      ...ALICE,
      operationId: 'make-a',
      capability: id('note', 'a'),
      body: read('{"a":1}'),
    })
    expect(outcome).toMatchObject({ kind: 'published', changed: true })
    expect(await w.names()).toEqual(['a:on'])
    expect(
      await w.management.recall({
        ...ALICE,
        operationId: 'make-a',
        request: { kind: 'create', capability: id('note', 'a') },
      }),
    ).toEqual(outcome)
    expect(
      await w.management.recall({
        ...ALICE,
        operationId: 'make-a',
        request: { kind: 'create', capability: id('note', 'b') },
      }),
    ).toEqual({ kind: 'operation-conflict' })
    expect(
      await w.management.recall({
        ...ALICE,
        operationId: 'never',
        request: { kind: 'create', capability: id('note', 'a') },
      }),
    ).toEqual({ kind: 'not-committed' })
  })
})

describe('a version read back on the local assets of a tenant (AS-39)', () => {
  async function published(
    w: Awaited<ReturnType<typeof world>>,
    input: Parameters<typeof w.publisher.publish>[0],
  ) {
    const outcome = await w.publisher.publish(input)
    if (outcome.kind !== 'published') throw new Error(JSON.stringify(outcome))
    return outcome.version
  }

  it('reads an earlier data version after a newer one; its body computes the version it was published as', async () => {
    const w = await world()
    const capability = id('note', 'a')
    const data = (text: string) => ({ kind: 'data', body: read(text) }) as const
    const first = await published(w, { operationId: 'p-1', capability, content: data('{"a":1}') })
    await published(w, { operationId: 'p-2', capability, content: data('{"a":2}') })
    const back = await w.management.readVersion({ ...ALICE, capability, version: first })
    expect(back).toEqual({ kind: 'body', body: read('{"a":1}') })
    if (back.kind !== 'body') throw new Error(JSON.stringify(back))
    expect(digestBytes(encoder.encode(writeJsonText(back.body)))).toBe(first)
  })

  it('reads an earlier directory version: its manifest computes the version, and each file its digest, page by page', async () => {
    const w = await world()
    const capability = id('bundle', 'a')
    const directory = (content: Record<string, string>) =>
      ({ kind: 'directory', from: files(content) }) as const
    const content = { 'a.txt': 'hello world', 'lib/b.txt': 'bee' }
    const first = await published(w, {
      operationId: 'p-1',
      capability,
      content: directory(content),
    })
    await published(w, { operationId: 'p-2', capability, content: directory({ 'a.txt': 'new' }) })
    const asking = { ...ALICE, capability, version: first }
    const listed = await w.management.readVersion(asking)
    if (listed.kind !== 'manifest') throw new Error(JSON.stringify(listed))
    expect(listed.entries.map(entry => entry.path).sort()).toEqual(['a.txt', 'lib/b.txt'])
    expect(packageDigest(listed.entries)).toBe(first)
    for (const entry of listed.entries) {
      const bytes: number[] = []
      let offset: number | null = 0
      while (offset !== null) {
        const page = await w.management.readVersion({
          ...asking,
          path: entry.path,
          offset,
          limit: 4,
        })
        if (page.kind !== 'part') throw new Error(JSON.stringify(page))
        expect(page.bytes).toBe(entry.bytes)
        bytes.push(...page.part)
        offset = page.next
      }
      const whole = new Uint8Array(bytes)
      expect(new TextDecoder().decode(whole)).toBe(content[entry.path as keyof typeof content])
      expect(digestBytes(whole)).toBe(entry.digest)
    }
  })

  it('a version not on the line, of another asset or not a version at all, and a path not in the manifest, answer absent alike', async () => {
    const w = await world()
    const capability = id('bundle', 'a')
    const content = { kind: 'directory', from: files({ 'a.txt': 'hello' }) } as const
    const version = await published(w, { operationId: 'p-1', capability, content })
    const asking = { ...ALICE, capability, version }
    for (const asked of [
      { ...asking, version: `sha256:${'0'.repeat(64)}` },
      { ...asking, version: 'not a version' },
      { ...asking, capability: id('bundle', 'b') },
      { ...asking, capability: id('note', 'a') },
      { ...asking, path: 'b.txt' },
    ])
      expect(await w.management.readVersion(asked)).toEqual({ kind: 'absent' })
  })

  it('a principal of another tenant is denied, and learns nothing of whether the version is there', async () => {
    const w = await world()
    const capability = id('note', 'a')
    const content = { kind: 'data', body: read('{"a":1}') } as const
    const version = await published(w, { operationId: 'p-1', capability, content })
    const bob = { tenant: 'tenant-a', principal: { tenant: 'tenant-b' } }
    for (const asked of [version, `sha256:${'0'.repeat(64)}`])
      expect(await w.management.readVersion({ ...bob, capability, version: asked })).toEqual({
        kind: 'denied',
      })
  })
})
