import type { Context, Plugin } from '@deepseek-ai/cordis'
import type { OfficialPlugin } from '@omne-harness/plugin-official/cordis'
import type { OfficialListing } from './entry/official-listing.ts'
import { ungranted } from './official-declared.ts'
import { OFFICIAL_PLUGINS, type ListedPlugin } from './official-plugins.ts'
import { OFFICIAL_LOADS } from './official-plugins/loads.ts'
import { defineRow } from './row.ts'
import { installRowGrant } from './rows/authorization/row-grants.ts'
import type { RowId } from './types.ts'

const loaded = new WeakMap<object, OfficialPlugin>()

/** One official Plugin as a row of the release. Its grants stand for as long as the row does; it does not start while the deployment left out one it asks for. */
export function officialRow(
  official: OfficialPlugin,
  listed: Pick<ListedPlugin, 'grants'> = {},
): Plugin.Object {
  const { manifest, needs, plugin, declares, works } = official
  const { name } = manifest
  const missing = ungranted({ ...listed, declares })
  const start = (ctx: Context, config: unknown) => {
    if (missing.length > 0)
      throw new Error(`the official plugin ${name} is not granted ${missing.join(', ')}`)
    for (const { component } of declares?.actors ?? []) installRowGrant(ctx, component)
    return ctx.plugin(plugin, config)
  }
  const common = {
    row: name,
    implementation: 'real',
    swap: 'rerun',
    manifest: { provides: [], injects: [...needs], sameProviderGroup: null },
  } as const
  const row = works
    ? defineRow({
        ...common,
        lifecycle: { kind: 'body', phase: 'composition' },
        async body(ctx, config) {
          const fiber = start(ctx, config)
          await fiber.await()
          return {
            async stop() {
              await fiber.dispose()
              return { kind: 'settled' }
            },
          }
        },
      })
    : defineRow({
        ...common,
        lifecycle: { kind: 'none' },
        plugin: {
          name,
          inject: [...needs],
          async apply(ctx: Context, config: unknown) {
            await start(ctx, config).await()
          },
        },
      })
  loaded.set(row, official)
  return row
}

/** Each of them as a row of the release: its id and its export are its name. */
export const officialPluginRows = Object.entries(OFFICIAL_PLUGINS).map(([name, { config }]) => ({
  id: name as RowId,
  plugin: name,
  config,
}))

export const OFFICIAL_PLUGIN_LOADERS: Readonly<Record<string, () => Promise<Plugin.Object>>> =
  Object.fromEntries(
    Object.entries(OFFICIAL_PLUGINS).map(([name, listed]) => [
      name,
      async () => {
        const load = OFFICIAL_LOADS[name]
        if (load === undefined)
          throw new Error(`the official plugin ${name} is listed without code`)
        return officialRow(await load(), listed)
      },
    ]),
  )

type Layer = Readonly<{ ops?: readonly unknown[] }>

/** The operator layer with more said of one official Plugin than its entry in the release says; as it was when the release does not list it. */
export const withOfficialConfig = (
  operator: unknown,
  name: string,
  more: Readonly<Record<string, unknown>>,
): unknown => {
  const listed = OFFICIAL_PLUGINS[name]
  if (listed === undefined) return operator
  const { ops = [], ...rest } = (operator ?? {}) as Layer
  const config = { ...(listed.config as object), ...more }
  return { ...rest, ops: [...ops, { kind: 'replace', id: name, config }] }
}

/** What the official Plugins among these rows say they bring. */
export function listingAmong(plugins: Iterable<unknown>): OfficialListing {
  const official = [...plugins].flatMap(plugin => {
    const found = typeof plugin === 'object' && plugin !== null ? loaded.get(plugin) : undefined
    return found === undefined ? [] : [found]
  })
  const members = official.flatMap(({ manifest }) => manifest.server?.members ?? [])
  const supplies = new Set(official.flatMap(each => each.supplies))
  return {
    keysAt: point => members.flatMap(each => (each.point === point ? [each.key] : [])),
    supplies: need => supplies.has(need),
  }
}
