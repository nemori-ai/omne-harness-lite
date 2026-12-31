// @module-tag slow
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { CATALOG, deployment, list, type Contract, type Registry } from '@omne-harness/dynamis'
import { dynamisKey, type DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import { readJsonText, type JsonValue } from '@omne-harness/json-text'
import { EXEMPLARS_POINT, type ExemplarItem } from '@omne-harness/plugin-host-local'
import type { PluginManifest } from '@omne-harness/plugin-protocol'
import { askExtensionPoints, type PointRules } from '@omne-harness/plugin-tools'
import { describe, expect, it } from 'vitest'
import { pluginEffectPorts } from '../../../src/rows/plugin-host/effect-ports.ts'
import { extensionSightFor } from '../../../src/rows/tool-bindings/extension-points.ts'
import { savedTenant } from '../../r9/support.ts'
import { stageAsset } from '../../support/plugin-packages.ts'
import { savedClients, tenantOf } from '../../support/protocol-clients.ts'
import { onReleaseTree, toolCallsByRequest, type ReleaseTree } from '../../support/release-tree.ts'

const OUT = process.env['OMNE_REGISTRY_DUMP']

/** A value as data: a function is told by its name and how many it takes, and nothing of it is called. */
function told(value: unknown, depth = 0): unknown {
  if (typeof value === 'function') return { function: value.name, takes: value.length }
  if (value === null || typeof value !== 'object') return value
  if (depth > 6) return '…'
  if (Array.isArray(value)) return value.map(each => told(each, depth + 1))
  return Object.fromEntries(
    Object.entries(value).map(([name, each]) => [name, told(each, depth + 1)]),
  )
}

/** The points whose items an author reads; of any other the place is told and not what stands there. */
const READ = [CATALOG, 'plugin.ports', 'plugin.guest-forms', EXEMPLARS_POINT, 'assets.categories']

/** An item as data that still tells where a function stands: whoever reads the dump puts one there that does nothing. */
function encoded(value: unknown): unknown {
  if (typeof value === 'function') return { $function: value.name }
  if (value === null || typeof value !== 'object') return value
  if (Array.isArray(value)) return value.map(encoded)
  return Object.fromEntries(Object.entries(value).map(([name, each]) => [name, encoded(each)]))
}

const EMPTY: Readonly<Record<string, unknown>> = {
  string: '',
  number: 0,
  boolean: false,
  object: {},
  array: [],
  function: { $function: '' },
}

/** An item nobody reads, told by the kinds of the fields its point names: enough to say that it stands. */
function kindsOf(item: unknown, fields: readonly string[]): unknown {
  if (item === null || typeof item !== 'object') return encoded(item)
  return Object.fromEntries(
    [...new Set([...fields, ...Object.keys(item)])].flatMap(name => {
      const each: unknown = Reflect.get(item, name)
      if (each === undefined) return []
      return [[name, each === null ? null : EMPTY[Array.isArray(each) ? 'array' : typeof each]]]
    }),
  )
}

/** What the author's questions about the server tree are answered from, for a tenant that holds nothing. */
function sightOf(ctx: Context, registry: Registry, tenant: string) {
  const sight = extensionSightFor(ctx, tenant)
  const contracts = list<Contract>(registry, CATALOG, null, deployment)
  if (contracts.kind !== 'read') throw new Error('the catalog cannot be read')
  const fieldsAt = new Map(
    contracts.items.map(({ entry }) => [entry.key, Object.keys(entry.item.item.fields)]),
  )
  const { serverPoints, serverPorts, serverProtocols, consents } = pluginEffectPorts(ctx)
  const keys = sight.protocols?.() ?? []
  if (keys === 'unavailable') throw new Error('the protocols cannot be read')
  const ports = serverPorts?.(tenant) ?? []
  return {
    registry: {
      ...registry,
      // What the tenant of the test itself holds is no part of what the deployment is.
      placed: registry.placed
        .filter(entry => entry.scope.length === 0)
        .map(entry =>
          READ.includes(entry.point)
            ? { ...entry, item: encoded(entry.item) }
            : { ...entry, item: kindsOf(entry.item, fieldsAt.get(entry.point) ?? []) },
        ),
    },
    runtime: sight.serverRuntime?.(),
    categories: sight.categories?.(),
    admissions: Object.fromEntries(
      contracts.items.map(({ entry }) => {
        const { fields, ...item } = entry.item.item
        const rules = {
          ...entry.item,
          item: {
            ...item,
            fields: Object.entries(fields).map(([name, kind]) => ({ name, kind })),
          },
        }
        const formed = list(registry, 'plugin.guest-forms', entry.key, deployment)
        const form = formed.kind === 'read' && formed.items.length > 0
        return [entry.key, sight.admission?.('server', entry.key, rules as PointRules, form)]
      }),
    ),
    protocols: keys.flatMap(key => {
      const [name = '', major = ''] = key.split('/v')
      const shown = sight.protocol?.(name, Number(major))
      return typeof shown === 'object' ? [shown] : []
    }),
    points: serverPoints(tenant),
    ports,
    protocolKeys: serverProtocols?.(tenant) ?? [],
    consents: Object.fromEntries(
      ports.flatMap(port => {
        const said = consents?.({ server: { needs: [port] } } as unknown as PluginManifest) ?? []
        return said.length === 0 ? [] : [[port, said]]
      }),
    ),
  }
}

type Files = Readonly<Record<string, string>>
type Judged = Readonly<{ category: string; name: string; files: Files }>

/** Packages a running omne judges here, and the kit judges again with none running: every exemplar whole, and each way one can be wrong. */
function packagesOf(registry: Registry): readonly Judged[] {
  const listed = list<ExemplarItem>(registry, EXEMPLARS_POINT, null, deployment)
  if (listed.kind !== 'read') throw new Error('the exemplars cannot be read')
  const whole = listed.items.flatMap(({ entry }) =>
    entry.item.files === undefined
      ? []
      : [{ category: 'plugin', name: entry.key, files: entry.item.files }],
  )
  const one = (name: string, member: object, files: Files = {}, more: object = {}): Judged => ({
    category: 'plugin',
    name,
    files: {
      'plugin.json': JSON.stringify({
        schema: 1,
        name,
        summary: 's',
        server: { members: [member] },
        ...more,
      }),
      ...files,
    },
  })
  const endpoint = { point: 'mcp.endpoints', key: 'docs' }
  const taken = { name: 'docs', transport: 'streamable-http', auth: 'none' }
  const tools = { point: 'tool.entry-sources', key: 'mine', module: 'tools.js', export: 'tools' }
  const skill = (text: string) => ({
    category: 'skill',
    name: 'weekly',
    files: { 'SKILL.md': text },
  })
  return [
    ...whole,
    one('right-data', { ...endpoint, data: taken }),
    one('wrong-data', { ...endpoint, data: { ...taken, auth: 'magic' } }),
    one('no-such-point', { point: 'mcp.endpointz', key: 'docs', data: taken }),
    one('closed-point', { point: 'plugin.stock', key: 'a', data: {} }),
    one('no-such-file', tools),
    one('there-is-the-file', tools, { 'tools.js': 'export const tools = () => ({ tools: {} })' }),
    one(
      'no-such-port',
      { ...endpoint, data: taken },
      {},
      {
        server: { needs: ['teleport'], members: [{ ...endpoint, data: taken }] },
      },
    ),
    one('no-such-field', { ...endpoint, data: taken }, {}, { sever: {} }),
    skill('---\nname: weekly\ndescription: Writes the weekly report.\n---\n\nWrite it.\n'),
    skill('Write it.\n'),
  ]
}

const FAULT = /^\s*! /mu

/** What the running omne says of each, asked as an author outside asks. */
async function judgedBy(tree: ReleaseTree, packages: readonly Judged[]) {
  const { assets } = savedClients(tree.port, tree.home)
  const tenant = tenantOf(savedTenant(tree.home))
  const said = []
  for (const [index, { category, name, files }] of packages.entries()) {
    const upload = `judge-${String(index)}`
    await stageAsset(assets, tenant, { category, name }, files, upload)
    const checked = await assets['check-asset']({
      tenant,
      category,
      name,
      content: { kind: 'upload', upload },
    })
    const params = readJsonText(JSON.stringify({ category, name, dir: name }), {
      maxBytes: 1024,
      maxDepth: 4,
      maxItems: 8,
      maxMembers: 8,
      maxStringLength: 256,
      maxNumberLength: 8,
    })
    if (params.kind !== 'ok') throw new Error('not JSON')
    const impact = await assets['ask-extensions']({
      tenant,
      command: 'impact',
      params: params.value,
      upload,
    })
    const wrong = impact.outcome === 'succeeded' && FAULT.test(impact.body.text)
    await assets['discard-asset-upload']({ tenant, upload })
    said.push({ category, name, files, taken: checked.outcome === 'succeeded' && !wrong })
  }
  return said
}

/** The words of the running omne about each of its server points, as nobody's client is connected. */
async function shownBy(ctx: Context, registry: Registry, tenant: string) {
  const sight = extensionSightFor(ctx, tenant)
  const shown: Record<string, string> = {}
  for (const { key } of itemsOf(registry, CATALOG)) {
    const params = {
      kind: 'object',
      entries: [{ key: 'name', value: { kind: 'string', value: key } }],
    }
    const answer = await askExtensionPoints(sight, 'show', params as JsonValue)
    if ('ok' in answer) shown[key] = answer.ok
  }
  return shown
}

const itemsOf = (registry: Registry, point: string) => {
  const listing = list(registry, point, null, [])
  return listing.kind === 'read'
    ? listing.items.map(({ entry }) => ({ key: entry.key, id: entry.id, item: told(entry.item) }))
    : []
}

describe('the registry of the release tree, written as data', () => {
  it(
    'writes every declared point with its rules, and what is put on the points an author reads',
    { tags: ['slow'], timeout: 300_000 },
    async ({ skip }) => {
      // The dump is written for whoever asks for it by name; the tree is not started for nobody.
      skip(OUT === undefined, 'OMNE_REGISTRY_DUMP names the file to write')
      const exitCode = await onReleaseTree({ script: toolCallsByRequest(() => []) }, async tree => {
        const registry = (tree.scope.get(dynamisKey) as DynamisService).registry()
        const points = itemsOf(registry, CATALOG).map(({ key, item }) => ({
          name: key,
          contract: item as Contract,
        }))
        const dump = {
          points,
          ports: itemsOf(registry, 'plugin.ports'),
          guestForms: itemsOf(registry, 'plugin.guest-forms'),
          categories: itemsOf(registry, 'assets.categories'),
          sight: sightOf(tree.scope as Context, registry, savedTenant(tree.home)),
          judged: await judgedBy(tree, packagesOf(registry)),
          shown: await shownBy(tree.scope as Context, registry, savedTenant(tree.home)),
        }
        expect(points.length).toBeGreaterThan(0)
        mkdirSync(dirname(OUT as string), { recursive: true })
        writeFileSync(OUT as string, `${JSON.stringify(dump, null, 1)}\n`)
      })
      expect(exitCode).toBe(0)
    },
  )
})
