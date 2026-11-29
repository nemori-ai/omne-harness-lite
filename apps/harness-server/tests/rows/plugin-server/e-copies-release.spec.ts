// @module-tag slow
// The members to copy of five open points, published by a tenant as plugins, on the release tree (C14, C15, C22).
import { assetCategoriesKey, independentSettingsKey } from '@omne-harness/assets-cordis-contract'
import type {
  AssetCategoriesService,
  IndependentSettingsService,
} from '@omne-harness/assets-cordis-contract/cordis'
import type { CanvasOperations, TenantId as CanvasTenant } from '@omne-harness/canvas-contract'
import { canvasKey } from '@omne-harness/canvas-cordis-contract/cordis'
import { standingOf } from '@omne-harness/dynamis'
import { dynamisKey, type DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import { accountCodec, tenant, tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import type { CommandCatalog } from '@omne-harness/slash-command-contract'
import { commandCatalogKey } from '@omne-harness/slash-command-cordis-contract/cordis'
import { describe, expect, it } from 'vitest'
import { registeredPermissionDeclarations } from '../../../src/entry/permission-declarations.ts'
import { savedTenant } from '../../r9/support.ts'
import { uploadPlugin } from '../../support/plugin-packages.ts'
import { tenantOf } from '../../support/protocol-clients.ts'
import {
  onReleaseTree,
  pollUntil,
  toolCallsByRequest,
  type ReleaseTree,
} from '../../support/release-tree.ts'
import { endedRuns } from '../authorization/release-flow-support.ts'

/** One member of a plugin and its files, from the member to copy the point shows. */
function copied(example: string): { member: object; files: Record<string, string> } {
  const [first = '{}', ...rest] = example.split('\n')
  const files: Record<string, string> = {}
  let at: string | undefined
  for (const line of rest) {
    const named = /^(\S+\.js):$/u.exec(line)
    if (named !== null) at = named[1] ?? ''
    else if (at !== undefined) files[at] = `${files[at] ?? ''}${line}\n`
  }
  return { member: JSON.parse(first) as object, files }
}

const textOf = (who: TenantId): string => {
  const text = tenantCodec.encode(who)
  if (!text.ok) throw new Error('the tenant has no text')
  return text.value
}

/** What each point's reader gives one tenant, as the host reads it where it uses it. */
function readers(tree: ReleaseTree) {
  const service = <T>(key: string) => tree.scope.get(key) as T
  const catalog = () => service<CommandCatalog<unknown>>(commandCatalogKey)
  const canvas = () => service<CanvasOperations>(canvasKey)
  return {
    'settings.independent': async (who: TenantId) =>
      service<IndependentSettingsService>(independentSettingsKey)
        .view.list(textOf(who))
        .map(each => `${each.providerId}/${each.definitionId}`),
    'governance.permission-declarations': async (who: TenantId) =>
      registeredPermissionDeclarations(tree.scope, textOf(who)).map(
        each => `${each.asset.category}/${each.asset.name}`,
      ),
    'assets.categories': async (who: TenantId) =>
      service<AssetCategoriesService>(assetCategoriesKey)
        .view.list(textOf(who))
        .map(each => each.category),
    'slash-command.entry-sources': async (who: TenantId) => {
      const read = await catalog().read({ principal: null, tenant: who, session: 'copies' })
      return read.catalog.entries.map(entry => `${entry.space}:${entry.name}`)
    },
    'canvas.kinds': async (who: TenantId) => {
      const read = await canvas().kinds({ tenant: textOf(who) as CanvasTenant, subject: null })
      return read.kind === 'done' ? read.value.map(kind => kind.name) : [read.kind]
    },
  } as const
}

type Point = keyof ReturnType<typeof readers>

/** The plugin each member is published in, and what its tenant then reads on the point. */
const COPIES: Readonly<Record<Point, Readonly<{ plugin: string; reads: string }>>> = {
  // Both are written for a plugin named notes, so they are published together, in one.
  'settings.independent': { plugin: 'notes', reads: 'plugin:notes/display' },
  'governance.permission-declarations': { plugin: 'notes', reads: 'plugin/notes' },
  'assets.categories': { plugin: 'copy-categories', reads: 'note' },
  'slash-command.entry-sources': { plugin: 'copy-commands', reads: 'notes:weekly' },
  'canvas.kinds': { plugin: 'copy-canvas', reads: 'notes.card' },
}

const manifest = (name: string, members: readonly object[]) =>
  JSON.stringify({ schema: 1, name, summary: 'Members to copy.', server: { members } })

describe('the members to copy of five open points, on the release tree', () => {
  it(
    'each, published by a tenant as written, is read on its point by that tenant, is used, and no other tenant reads it',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      const exitCode = await onReleaseTree({ script: toolCallsByRequest(() => []) }, async tree => {
        const session = await tree.startSession('hello')
        await endedRuns(tree, session, 1)
        const alice = tenantOf(savedTenant(tree.home))
        const account = accountCodec.parse(`acc_${'7'.repeat(26)}`)
        if (!account.ok) throw new Error('the account of the other tenant did not parse')
        const frank = tenant(alice.organization, account.value)
        const read = readers(tree)
        const registry = (tree.scope.get(dynamisKey) as DynamisService).registry()
        const points = Object.keys(COPIES) as Point[]

        const before = await Promise.all(points.map(point => read[point](frank)))
        const plugins = new Map<string, { members: object[]; files: Record<string, string> }>()
        for (const point of points) {
          const declared = standingOf(registry, point, [])
          if (declared.kind !== 'declared') throw new Error(`${point} is ${declared.kind}`)
          const { member, files } = copied(declared.contract.example ?? '')
          const kept = plugins.get(COPIES[point].plugin) ?? { members: [], files: {} }
          plugins.set(COPIES[point].plugin, {
            members: [...kept.members, member],
            files: { ...kept.files, ...files },
          })
        }
        for (const [plugin, { members, files }] of plugins) {
          const made = await uploadPlugin(tree.clients.assets, alice, plugin, {
            'plugin.json': manifest(plugin, members),
            ...files,
          })
          expect(made.outcome, `${plugin}: ${JSON.stringify(made)}`).toBe('succeeded')
        }
        for (const point of points)
          await pollUntil(
            `the member to copy of ${point} to be read by its tenant`,
            () => read[point](alice),
            seen => seen.includes(COPIES[point].reads),
          )
        const after = await Promise.all(points.map(point => read[point](frank)))
        expect(after).toEqual(before)
        for (const [at, point] of points.entries())
          expect(after[at], point).not.toContain(COPIES[point].reads)

        // Each is used where its host uses it, with the code the plugin gave; notes has one declaration of its gates.
        const gates = await read['governance.permission-declarations'](alice)
        expect(gates.filter(each => each === 'plugin/notes')).toHaveLength(1)
        const owner = {
          kind: 'independent',
          providerId: 'plugin:notes',
          definitionId: 'display',
        } as const
        const setting = await pollUntil(
          'the settings of the plugin to be opened for its tenant',
          () => tree.clients.assets['describe-setting']({ tenant: alice, owner, item: 'compact' }),
          described => described.outcome === 'succeeded',
        )
        expect(setting).toMatchObject({ body: { item: { kind: 'ordinary' } } })
        const categories = tree.scope.get(assetCategoriesKey) as AssetCategoriesService
        const note = categories.view.lookup('note', textOf(alice))
        expect(await note?.judge({ kind: 'string', value: 'buy milk' })).toEqual({ ok: true })
        expect(await note?.judge({ kind: 'null' })).toEqual({
          ok: false,
          rejected: 'a note is a text',
        })
        const catalog = tree.scope.get(commandCatalogKey) as CommandCatalog<unknown>
        const asker = { principal: null, tenant: alice, session: 'copies' }
        const naming = { name: 'notes:weekly', args: '', request: 'copies-1' }
        expect(await catalog.take(asker, naming)).toMatchObject({
          ok: { kind: 'text', text: 'Write the weekly notes.' },
        })
        const canvas = tree.scope.get(canvasKey) as CanvasOperations
        const drawer = { tenant: textOf(alice) as CanvasTenant, subject: null }
        const place = (ref: string) =>
          canvas.place(drawer, { canvas: 'main', reference: { kind: 'notes.card', ref } })
        expect(await place('note-1')).toMatchObject({ kind: 'done' })
        expect(await place('elsewhere')).toEqual({ kind: 'conflict', reason: 'not-admitted' })
      })
      expect(exitCode).toBe(0)
    },
  )
})
