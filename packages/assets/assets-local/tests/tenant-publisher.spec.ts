import { mkdtempSync, readdirSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  capabilityId,
  createCategoryPoint,
  digestBytes,
  pinBody,
  readBodyText,
  type BodyContract,
  type CapabilityId,
  type JsonValue,
  type PackageReader,
} from '@omne-harness/assets'
import { originOf, TENANT_PUBLISHING_OWNER } from '../src/origin.ts'
import { createTenantPublisher, newHoldingRef } from '../src/tenant-publisher.ts'
import { openWorld, type World } from './world.ts'

const worlds: World[] = []
afterEach(async () => {
  for (const world of worlds.splice(0)) await world.close()
})

const encoder = new TextEncoder()
const display = { title: 'Test', summary: 'A category that exists only in these tests.' }

function category(
  name: string,
  directory: boolean,
  accepts = true,
  references: readonly CapabilityId[] = [],
): BodyContract {
  return {
    category: name,
    schema: { kind: 'null' },
    judge: () => (accepts ? { ok: true } : { ok: false, rejected: 'refused' }),
    deriveDeclarations: () => ({ entries: [] }),
    references: () => references,
    ...(directory
      ? {
          layout: {
            namespace: `${name}s`,
            limits: { files: 2, fileBytes: 16, totalBytes: 32 },
            inspect: async () => ({ ok: { kind: 'object', entries: [] } }),
          },
        }
      : {}),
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

async function world(packageRoot?: string) {
  const categories = createCategoryPoint()
  categories.contribute({ contract: category('note', false), display, point: 'note.items' })
  categories.contribute({
    contract: category('refused', false, false),
    display,
    point: 'refused.items',
  })
  categories.contribute({ contract: category('bundle', true), display, point: 'bundle.items' })
  categories.contribute({
    contract: category('linked', false, true, [id('note', 'b')]),
    display,
    point: 'linked.items',
  })
  categories.contribute({
    contract: category('refused-bundle', true, false),
    display,
    point: 'refused-bundle.items',
  })
  const opened = await openWorld({
    categories,
    ...(packageRoot === undefined ? {} : { packageRoot }),
  })
  worlds.push(opened)
  return { ...opened, publisher: createTenantPublisher(opened.owner, 'tenant-a') }
}

const root = () => realpathSync(mkdtempSync(join(tmpdir(), 'assets-tenant-publisher-')))

describe('the origin of a holding', () => {
  const source = (ownerRef: string) => ({
    sourceId: ownerRef,
    ownerRef,
    scope: { kind: 'tenant' as const, subjectRef: 'tenant-a' },
  })
  it.each([
    [[source(TENANT_PUBLISHING_OWNER)], 'customized'],
    [[source('harness-server.tool-release'), source(TENANT_PUBLISHING_OWNER)], 'customized'],
    [[source('harness-server.tool-release')], 'official'],
    [[], 'official'],
  ] as const)('%o is %s', (sourceLayout, origin) => {
    expect(originOf({ sourceLayout: [...sourceLayout] })).toBe(origin)
  })
})

describe('the tenant publisher answers in the outcomes of the publish service', () => {
  it('数据型：发布并持有，持有引用由这次操作生成，版本是正文的摘要；同一操作再发认回', async () => {
    const w = await world()
    const content = { kind: 'data', body: read('{"a":1}') } as const
    const first = await w.publisher.publish({
      operationId: 'publish-1',
      capability: id('note', 'a'),
      content,
    })
    const minted = newHoldingRef('publish-1')
    expect(minted).toMatch(/^held-[0-9a-f]{32}$/)
    expect(first).toMatchObject({ kind: 'published', holdingRef: minted, changed: true })
    expect(await w.owner.readHolding({ holdingRef: minted, scopeRef: 'tenant-a' })).toMatchObject({
      kind: 'holding',
      holding: {
        assetRef: 'note/a',
        state: 'held',
        sourceLayout: [{ sourceId: 'tenant', scope: { kind: 'tenant', subjectRef: 'tenant-a' } }],
        grants: [{ sourceId: 'tenant', actions: ['set', 'clear'] }],
      },
    })
    expect(
      await w.publisher.publish({ operationId: 'publish-1', capability: id('note', 'a'), content }),
    ).toEqual(first)
  })

  it('在持时再发布：新版本落在同一份持有上', async () => {
    const w = await world()
    const first = await w.publisher.publish({
      operationId: 'publish-1',
      capability: id('note', 'a'),
      content: { kind: 'data', body: read('1') },
    })
    const second = await w.publisher.publish({
      operationId: 'publish-2',
      capability: id('note', 'a'),
      content: { kind: 'data', body: read('2') },
    })
    expect(second).toMatchObject({ kind: 'published', changed: true })
    expect(second.kind === 'published' && first.kind === 'published').toBe(true)
    if (second.kind === 'published' && first.kind === 'published')
      expect(second.holdingRef).toBe(first.holdingRef)
  })

  it('同一操作标识、不同正文：operation-conflict', async () => {
    const w = await world()
    await w.publisher.publish({
      operationId: 'publish-1',
      capability: id('note', 'a'),
      content: { kind: 'data', body: read('1') },
    })
    expect(
      await w.publisher.publish({
        operationId: 'publish-1',
        capability: id('note', 'a'),
        content: { kind: 'data', body: read('2') },
      }),
    ).toEqual({ kind: 'operation-conflict' })
  })

  it('移除之后同名再发布：一份新的持有，引用不同，旧的那份仍是已移除', async () => {
    const w = await world()
    await w.publisher.publish({
      operationId: 'publish-1',
      capability: id('note', 'a'),
      content: { kind: 'data', body: read('1') },
    })
    const old = newHoldingRef('publish-1')
    await w.owner.changeHolding({
      operationId: 'remove',
      holdingRef: old,
      scopeRef: 'tenant-a',
      expectedRevision: 1,
      change: { kind: 'remove' },
    })
    const again = await w.publisher.publish({
      operationId: 'publish-2',
      capability: id('note', 'a'),
      content: { kind: 'data', body: read('2') },
    })
    expect(again).toEqual({
      kind: 'published',
      version: expect.any(String),
      holdingRef: newHoldingRef('publish-2'),
      changed: true,
    })
    expect(newHoldingRef('publish-2')).not.toBe(old)
    expect(await w.owner.readHolding({ holdingRef: old, scopeRef: 'tenant-a' })).toMatchObject({
      holding: { state: 'removed' },
    })
    expect(await w.owner.readHeldCapability({ capability: id('note', 'a') })).toMatchObject({
      holding: { holdingRef: newHoldingRef('publish-2'), state: 'held' },
    })
  })

  it('两个操作同时新建同名：恰好一个成功，另一个答 conflict；之后再发落在成功的那一份上', async () => {
    const w = await world()
    const both = await Promise.all(
      ['race-1', 'race-2'].map(operationId =>
        w.publisher.publish({
          operationId,
          capability: id('note', 'a'),
          content: { kind: 'data', body: read(operationId === 'race-1' ? '1' : '2') },
        }),
      ),
    )
    const kinds = both.map(outcome => outcome.kind).sort()
    expect(kinds).toEqual(['conflict', 'published'])
    const winner = both.find(outcome => outcome.kind === 'published')
    const next = await w.publisher.publish({
      operationId: 'after-race',
      capability: id('note', 'a'),
      content: { kind: 'data', body: read('3') },
    })
    expect(next).toMatchObject({
      kind: 'published',
      holdingRef: winner?.kind === 'published' ? winner.holdingRef : 'none',
    })
  })

  it('这个能力身份由部署持有：invalid、held-by-deployment，不写', async () => {
    const w = await world()
    await w.owner.publish({
      operationId: 'deploy-publish',
      assetRef: 'note/a',
      expectedRevision: 0,
      pinned: pinBody({
        identity: id('note', 'a'),
        version: 'v1',
        source: 'deploy',
        body: read('1'),
      }),
    })
    await w.owner.hold({
      operationId: 'deploy-hold',
      holdingRef: 'harness.preinstalled.note.a',
      scopeRef: 'tenant-a',
      assetRef: 'note/a',
      selection: { kind: 'pinned', version: 'v1' },
      sources: [
        {
          sourceId: 'deploy',
          ownerRef: 'harness-server.release',
          scope: { kind: 'tenant', subjectRef: 'tenant-a' },
        },
      ],
      grants: [{ sourceId: 'deploy', actions: ['set', 'clear'] }],
    })
    expect(
      await w.publisher.publish({
        operationId: 'publish-1',
        capability: id('note', 'a'),
        content: { kind: 'data', body: read('2') },
      }),
    ).toEqual({ kind: 'invalid', reason: 'held-by-deployment' })
  })

  it('判定不过、正文不是读过的：invalid', async () => {
    const w = await world()
    expect(
      await w.publisher.publish({
        operationId: 'publish-1',
        capability: id('refused', 'a'),
        content: { kind: 'data', body: read('1') },
      }),
    ).toEqual({ kind: 'invalid', reason: 'invalid-input' })
    expect(
      await w.publisher.publish({
        operationId: 'publish-2',
        capability: id('note', 'a'),
        content: { kind: 'data', body: { kind: 'null' } },
      }),
    ).toEqual({ kind: 'invalid', reason: 'body-not-read' })
  })

  it('目录型：发布并持有；超限 invalid；没有根目录 unavailable；读口读不出 unavailable', async () => {
    const w = await world(root())
    expect(
      await w.publisher.publish({
        operationId: 'publish-1',
        capability: id('bundle', 'b'),
        content: { kind: 'directory', from: files({ 'README.md': 'one' }) },
      }),
    ).toMatchObject({ kind: 'published', holdingRef: newHoldingRef('publish-1'), changed: true })
    expect(
      await w.publisher.publish({
        operationId: 'publish-2',
        capability: id('bundle', 'b'),
        content: { kind: 'directory', from: files({ a: '1', b: '2', c: '3' }) },
      }),
    ).toEqual({ kind: 'invalid', reason: 'limit-exceeded:files' })
    const broken: PackageReader = {
      manifest: async () => ({ failure: 'unavailable' }),
      open: async () => ({ failure: 'unavailable' }),
    }
    expect(
      await w.publisher.publish({
        operationId: 'publish-3',
        capability: id('bundle', 'b'),
        content: { kind: 'directory', from: broken },
      }),
    ).toEqual({ kind: 'unavailable' })
    const rootless = await world()
    expect(
      await rootless.publisher.publish({
        operationId: 'publish-1',
        capability: id('bundle', 'b'),
        content: { kind: 'directory', from: files({ 'README.md': 'one' }) },
      }),
    ).toEqual({ kind: 'unavailable' })
  })
})

describe('create only (AS-37) and the check (AS-38) on the local assets of a tenant', () => {
  const KINDS = ['data', 'directory'] as const
  const of = (kind: (typeof KINDS)[number]) =>
    kind === 'data'
      ? {
          capability: id('note', 'a'),
          content: (text: string) => ({ kind: 'data', body: read(`{"a":${text}}`) }) as const,
        }
      : {
          capability: id('bundle', 'a'),
          content: (text: string) =>
            ({ kind: 'directory', from: files({ 'a.txt': text }) }) as const,
        }
  const worldOf = (kind: (typeof KINDS)[number]) => world(kind === 'directory' ? root() : undefined)

  it.each(KINDS)(
    '%s: a create only of an asset that is there is a conflict, even with the same content, and writes nothing',
    async kind => {
      const packages = kind === 'directory' ? root() : undefined
      const w = await world(packages)
      const { capability, content } = of(kind)
      const assetRef = `${capability.category}/${capability.name}`
      const versions = () =>
        packages === undefined ? [] : readdirSync(join(packages, 'bundles', 'a')).sort()
      const first = await w.publisher.publish({
        operationId: 'p-1',
        capability,
        content: content('1'),
        expect: 'absent',
      })
      expect(first).toMatchObject({ kind: 'published', changed: true })
      const before = await w.owner.readAsset({ assetRef })
      const placed = versions()
      expect(placed).toHaveLength(kind === 'directory' ? 1 : 0)
      for (const [operationId, text] of [
        ['p-2', '2'],
        ['p-3', '1'],
      ] as const)
        expect(
          await w.publisher.publish({
            operationId,
            capability,
            content: content(text),
            expect: 'absent',
          }),
        ).toEqual({ kind: 'conflict' })
      expect(await w.owner.readAsset({ assetRef })).toEqual(before)
      expect(versions()).toEqual(placed)
      expect(
        await w.publisher.publish({ operationId: 'p-4', capability, content: content('2') }),
      ).toMatchObject({ kind: 'published', changed: true })
    },
  )

  it.each(KINDS)(
    '%s: the same create only sent again answers what it answered, not a conflict',
    async kind => {
      const w = await worldOf(kind)
      const { capability, content } = of(kind)
      const send = () =>
        w.publisher.publish({
          operationId: 'p-1',
          capability,
          content: content('1'),
          expect: 'absent',
        })
      const first = await send()
      expect(first).toMatchObject({ kind: 'published' })
      expect(await send()).toEqual(first)
    },
  )

  it.each(KINDS)(
    '%s: of two create only at once, one is published and the other is a conflict',
    async kind => {
      const w = await worldOf(kind)
      const { capability, content } = of(kind)
      const answers = await Promise.all(
        ['1', '2'].map(text =>
          w.publisher.publish({
            operationId: `p-${text}`,
            capability,
            content: content(text),
            expect: 'absent',
          }),
        ),
      )
      expect(answers.map(answer => answer.kind).sort()).toEqual(['conflict', 'published'])
    },
  )

  it.each(KINDS)(
    '%s: a check answers the version a publish then gets, and nothing is there until that publish',
    async kind => {
      const w = await worldOf(kind)
      const { capability, content } = of(kind)
      const checked = await w.publisher.check({
        capability,
        content: content('1'),
        expect: 'absent',
      })
      if (checked.kind !== 'checked') throw new Error(JSON.stringify(checked))
      expect(checked.references).toEqual([])
      expect(await w.owner.readHeldCapability({ capability })).toEqual({ kind: 'absent' })
      expect(
        (await w.owner.readAsset({ assetRef: `${capability.category}/${capability.name}` })).kind,
      ).not.toBe('asset')
      const published = await w.publisher.publish({
        operationId: 'p-1',
        capability,
        content: content('1'),
      })
      expect(published).toMatchObject({ kind: 'published', version: checked.version })
    },
  )

  it('a check answers the capabilities the body references, by the contract of its category', async () => {
    const w = await world()
    const checked = await w.publisher.check({
      capability: id('linked', 'a'),
      content: { kind: 'data', body: read('{"a":1}') },
    })
    expect(checked).toMatchObject({ kind: 'checked', references: [id('note', 'b')] })
  })

  it.each([
    [
      'a data body its category refuses',
      id('refused', 'a'),
      () => ({ kind: 'data', body: read('{"a":1}') }) as const,
    ],
    [
      'a body that is not read',
      id('note', 'a'),
      () => ({ kind: 'data', body: { kind: 'string' } }) as never,
    ],
    [
      'a directory its category refuses',
      id('refused-bundle', 'a'),
      () => ({ kind: 'directory', from: files({ 'a.txt': '1' }) }) as const,
    ],
    [
      'a directory over the limits of its layout',
      id('bundle', 'a'),
      () =>
        ({ kind: 'directory', from: files({ 'a.txt': '1', 'b.txt': '2', 'c.txt': '3' }) }) as const,
    ],
  ] as const)('a check meets what a publish meets for %s', async (_case, capability, content) => {
    const checking = await world(root())
    const checked = await checking.publisher.check({ capability, content: content() })
    const publishing = await world(root())
    const published = await publishing.publisher.publish({
      operationId: 'p-1',
      capability,
      content: content(),
    })
    expect(checked).toEqual(published)
    expect(checked.kind).toBe('invalid')
  })

  it('a check of create only meets the conflict a publish meets once the asset is there', async () => {
    const w = await world()
    const capability = id('note', 'a')
    const content = { kind: 'data', body: read('{"a":1}') } as const
    await w.publisher.publish({ operationId: 'p-1', capability, content })
    expect(await w.publisher.check({ capability, content, expect: 'absent' })).toEqual({
      kind: 'conflict',
    })
    expect(await w.publisher.check({ capability, content })).toMatchObject({ kind: 'checked' })
  })
})

describe('a check meets what a publish meets before and around its judgment (AS-38)', () => {
  it('a capability the deployment holds is invalid, held-by-deployment, for the check as for the publish', async () => {
    const w = await world()
    await w.owner.publish({
      operationId: 'deploy-publish',
      assetRef: 'note/a',
      expectedRevision: 0,
      pinned: pinBody({
        identity: id('note', 'a'),
        version: 'v1',
        source: 'deploy',
        body: read('1'),
      }),
    })
    await w.owner.hold({
      operationId: 'deploy-hold',
      holdingRef: 'harness.preinstalled.note.a',
      scopeRef: 'tenant-a',
      assetRef: 'note/a',
      selection: { kind: 'pinned', version: 'v1' },
      sources: [
        {
          sourceId: 'deploy',
          ownerRef: 'harness-server.release',
          scope: { kind: 'tenant', subjectRef: 'tenant-a' },
        },
      ],
      grants: [{ sourceId: 'deploy', actions: ['set', 'clear'] }],
    })
    const content = { kind: 'data', body: read('{"a":2}') } as const
    expect(await w.publisher.check({ capability: id('note', 'a'), content })).toEqual({
      kind: 'invalid',
      reason: 'held-by-deployment',
    })
  })

  it.each(['data', 'directory'] as const)(
    '%s: a refused content answers its refusal for a create only, though the asset is there',
    async kind => {
      const answers = []
      for (const doing of ['check', 'publish'] as const) {
        const w = await world(root())
        const capability = kind === 'data' ? id('note', 'a') : id('bundle', 'a')
        const good =
          kind === 'data'
            ? ({ kind: 'data', body: read('{"a":1}') } as const)
            : ({ kind: 'directory', from: files({ 'a.txt': '1' }) } as const)
        const refused =
          kind === 'data'
            ? ({ kind: 'data', body: { kind: 'string' } } as never)
            : ({
                kind: 'directory',
                from: files({ 'a.txt': '1', 'b.txt': '2', 'c.txt': '3' }),
              } as const)
        await w.publisher.publish({ operationId: 'earlier', capability, content: good })
        answers.push(
          doing === 'check'
            ? await w.publisher.check({ capability, content: refused, expect: 'absent' })
            : await w.publisher.publish({
                operationId: 'p-1',
                capability,
                content: refused,
                expect: 'absent',
              }),
        )
      }
      expect(answers[0]).toEqual(answers[1])
      expect(answers[0]?.kind).toBe('invalid')
    },
  )

  it('a create only whose asset cannot be read answers as the publish would', async () => {
    const w = await world()
    const failing = createTenantPublisher(
      { ...w.owner, readAsset: async () => ({ kind: 'rejected', reason: 'unavailable' }) },
      'tenant-a',
    )
    const capability = id('note', 'a')
    const content = { kind: 'data', body: read('{"a":1}') } as const
    const checked = await failing.check({ capability, content, expect: 'absent' })
    const published = await failing.publish({
      operationId: 'p-1',
      capability,
      content,
      expect: 'absent',
    })
    expect(checked).toEqual(published)
    expect(checked.kind).not.toBe('checked')
  })
})
