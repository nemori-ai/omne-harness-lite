import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { agentBodyContract } from '@omne-harness/agent-contract'
import type { OfficialAsset } from '@omne-harness/assets'
import { officialPackages } from '../../../src/assets/official-packages.ts'
import { OFFICIAL_PLUGINS } from '../../../src/official-plugins.ts'
import { agentAdoptionsConfig } from '../../../src/rows/agent-adoptions/config.ts'

const PACKAGES = new URL('../../../node_modules/@omne-harness/', import.meta.url)

/** The definitions each official Plugin of the release carries: the folders under its `agents/`. */
export const definitionsByPlugin = Object.keys(OFFICIAL_PLUGINS).map(plugin => {
  const agents = fileURLToPath(new URL(`${plugin}-plugin/agents`, PACKAGES))
  const names = existsSync(agents) ? readdirSync(agents) : []
  return { plugin, definitions: names.map(name => ({ name, directory: join(agents, name) })) }
})

/** The definitions the release brings, as its official layer holds them. */
export async function releasedDefinitions(): Promise<readonly OfficialAsset[]> {
  const contract = agentBodyContract()
  const carried = definitionsByPlugin.flatMap(({ definitions }) => definitions)
  const read = await officialPackages(
    contract,
    carried.toSorted((a, b) => a.name.localeCompare(b.name)),
  )
  return read.map(({ name, item, body, files }) => ({
    capability: { category: contract.category, name } as OfficialAsset['capability'],
    ...item,
    body,
    files,
  }))
}

/** What the release says of every definition alike. */
export const releasedAdoptions = agentAdoptionsConfig.parse(
  (
    JSON.parse(
      readFileSync(new URL('../../../config/serve.distribution.json', import.meta.url), 'utf8'),
    ) as { rows: readonly { id: string; config: unknown }[] }
  ).rows.find(row => row.id === 'agent-adoptions')?.config,
)

/** The names of the tools the release brings. */
export const releasedToolNames: readonly string[] = JSON.parse(
  readFileSync(new URL('../../../config/tool-release.json', import.meta.url), 'utf8'),
).entries.map((entry: { asset: { name: string } }) => entry.asset.name)
