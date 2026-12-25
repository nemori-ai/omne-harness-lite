import type { Plugin } from '@deepseek-ai/cordis'
import type { OfficialPlugin } from '@omne-harness/plugin-official/cordis'
import { defineRow } from './row.ts'
import type { RowId } from './types.ts'

type Brought = Readonly<{
  load(): Promise<OfficialPlugin>
  config: Readonly<Record<string, never>>
}>

/** The official Plugins this release brings, by name. Nothing else in the application names one: to leave one out, take its entry away. */
const OFFICIAL_PLUGINS: Readonly<Record<string, Brought>> = {
  'official-agents': {
    load: async () => (await import('@omne-harness/official-agents/cordis')).officialAgents,
    config: {},
  },
}

/** One official Plugin as a row of the release. */
export function officialRow({ manifest, needs, plugin }: OfficialPlugin): Plugin.Object {
  return defineRow({
    row: manifest.name,
    implementation: 'real',
    swap: 'rerun',
    manifest: { provides: [], injects: [...needs], sameProviderGroup: null },
    lifecycle: { kind: 'none' },
    plugin,
  })
}

/** Each of them as a row of the release: its id and its export are its name. */
export const officialPluginRows = Object.entries(OFFICIAL_PLUGINS).map(([name, { config }]) => ({
  id: name as RowId,
  plugin: name,
  config,
}))

export const OFFICIAL_PLUGIN_LOADERS: Readonly<Record<string, () => Promise<Plugin.Object>>> =
  Object.fromEntries(
    Object.entries(OFFICIAL_PLUGINS).map(([name, { load }]) => [
      name,
      async () => officialRow(await load()),
    ]),
  )
