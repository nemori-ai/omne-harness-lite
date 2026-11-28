import { Context } from '@deepseek-ai/cordis'
import { deployment, standingOf } from '@omne-harness/dynamis'
import { DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import { fail } from '@omne-harness/operation-result'
import { ENTRY_SOURCES_POINT, type EntrySource } from '@omne-harness/slash-command-contract'
import {
  commandEntrySourcesKey,
  commandEntrySourcesPlugin,
  type CommandEntrySourcesService,
} from '@omne-harness/slash-command-cordis-contract/cordis'
import { describe, expect, it } from 'vitest'

type Sources = CommandEntrySourcesService<string>

const source = (name: string, space = name): EntrySource<string> => ({
  name,
  space,
  list: async () => fail('unavailable'),
  take: async () => fail('not-listed'),
})

const bringing = (name: string, given: EntrySource<string>, official = false) => ({
  name,
  inject: [commandEntrySourcesKey],
  apply(ctx: Context) {
    ;(ctx.get(commandEntrySourcesKey) as Sources).contribute(given, { official })
  },
})

async function tree() {
  const root = new Context()
  await root.plugin(DynamisService)
  await root.plugin(commandEntrySourcesPlugin)
  return { root, service: root.get(commandEntrySourcesKey) as Sources }
}

const names = (service: Sources) =>
  service.sources(deployment).map(slot => [slot.source.name, slot.official])
const tick = () => new Promise<void>(resolve => setTimeout(resolve, 5))

describe('the command entry sources on a real Cordis root', () => {
  it('declares the point, keyed by the source name, on the server tree', async () => {
    const { root } = await tree()
    expect(standingOf(root.dynamis.registry(), ENTRY_SOURCES_POINT, [])).toMatchObject({
      kind: 'declared',
      contract: {
        name: 'slash-command.entry-sources',
        tree: 'server',
        arity: 'keyed-one',
        resolve: 'conflict',
        binding: 'run',
        item: { kind: 'effect' },
      },
    })
  })

  it('has a source while the plugin that brings it lives, with whether the assembly marked it official', async () => {
    const { root, service } = await tree()
    const fiber = root.plugin(bringing('system', source('system', 'omne-official'), true))
    await fiber.await()
    expect(names(service)).toEqual([['system', true]])
    await fiber.dispose()
    expect(names(service)).toEqual([])
  })

  it('has neither of two sources under one name, and the others as usual', async () => {
    const { root, service } = await tree()
    const fibers = [
      root.plugin(bringing('a', source('skill'))),
      root.plugin(bringing('b', source('skill'))),
      root.plugin(bringing('c', source('prompt'))),
    ]
    await Promise.all(fibers.map(fiber => fiber.await()))
    expect(names(service)).toEqual([['prompt', false]])
    await fibers[1]?.dispose()
    expect(names(service).sort()).toEqual([
      ['prompt', false],
      ['skill', false],
    ])
  })

  it('refuses a source whose name or namespace is not a name', async () => {
    const { root, service } = await tree()
    await root
      .plugin(bringing('bad', source('Skill')))
      .await()
      .catch(() => undefined)
    await root
      .plugin(bringing('bad-space', source('skill', 'a b')))
      .await()
      .catch(() => undefined)
    expect(names(service)).toEqual([])
  })

  it('keeps a leaving source out of service at once, and takes it off when its takings in flight end', async () => {
    const { root, service } = await tree()
    const fiber = root.plugin(bringing('skill', source('skill')))
    await fiber.await()
    const done = service.hold('skill')
    service.hold('other')()
    let left = false
    const leaving = Promise.resolve(fiber.dispose()).then(() => {
      left = true
    })
    await tick()
    expect(names(service)).toEqual([])
    expect(left).toBe(false)
    done()
    await leaving
    expect(root.dynamis.registry().retiring).toEqual([])
  })
})

/** A plugin of a tenant puts a source as a plugin member does: in its tenant's scope, as data it wrote. */
const tenantBringing = (
  name: string,
  tenant: string,
  given: EntrySource<string>,
  official = false,
) => ({
  name,
  inject: ['dynamis'],
  apply(ctx: Context) {
    ctx.dynamis.put(by => [
      {
        point: ENTRY_SOURCES_POINT,
        key: given.name,
        id: '',
        scope: ['tenant', tenant],
        rank: 0,
        digest: `${given.name}@${by.fiber}#${by.generation}`,
        item: { ...given, official },
      },
    ])
  },
})

describe('the point is open: a tenant puts a source of its own', () => {
  const as = (service: Sources, tenant: string) =>
    service.sources(['tenant', tenant]).map(slot => [slot.source.name, slot.official])

  it('a tenant sees the sources of the deployment and its own, another tenant only those of the deployment', async () => {
    const { root, service } = await tree()
    await root.plugin(bringing('system', source('system', 'omne-official'), true)).await()
    await root.plugin(tenantBringing('notes-plugin', 't1', source('notes'))).await()
    expect(as(service, 't1').sort()).toEqual([
      ['notes', false],
      ['system', true],
    ])
    expect(as(service, 't2')).toEqual([['system', true]])
  })

  it('a source the tenant writes as official is not official, and an official one is not taken over', async () => {
    const { root, service } = await tree()
    await root.plugin(bringing('system', source('system', 'omne-official'), true)).await()
    await root.plugin(tenantBringing('claims', 't1', source('claims'), true)).await()
    await root.plugin(tenantBringing('takeover', 't1', source('system', 'mine'))).await()
    expect(as(service, 't1').sort()).toEqual([
      ['claims', false],
      ['system', true],
    ])
    expect(
      service.sources(['tenant', 't1']).find(slot => slot.source.name === 'system')?.source.space,
    ).toBe('omne-official')
  })

  it("leaves out a tenant's source whose name is not its key or not a name, whose namespace is not a name, or that answers with what is not a function", async () => {
    const { root, service } = await tree()
    await root.plugin(bringing('system', source('system', 'omne-official'), true)).await()
    const putting: [string, EntrySource<string>][] = [
      ['elsewhere', source('notes-two')],
      ['Bad', source('Bad', 'bad')],
      ['spaced', source('spaced', 'a b')],
      ['watching', { ...source('watching'), watch: 'yes' as never }],
      ['notes', source('notes')],
    ]
    await root.plugin({
      name: 'plugin of t1',
      inject: ['dynamis'],
      apply(ctx: Context) {
        ctx.dynamis.put(by =>
          putting.map(([key, given]) => {
            const at = { point: ENTRY_SOURCES_POINT, key, id: '', rank: 0 }
            const item = { ...given, official: false }
            return { ...at, item, scope: ['tenant', 't1'], digest: `${key}@${by.fiber}` }
          }),
        )
      },
    })
    expect(as(service, 't1').sort()).toEqual([
      ['notes', false],
      ['system', true],
    ])
  })
})
