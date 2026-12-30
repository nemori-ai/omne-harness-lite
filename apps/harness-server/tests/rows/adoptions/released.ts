import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { agentBodyContract } from '@omne-harness/agent-contract'
import type { OfficialAsset } from '@omne-harness/assets'
import { officialPackages } from '../../../src/assets/official-packages.ts'
import { agentAdoptionsConfig } from '../../../src/rows/agent-adoptions/config.ts'

const PACKAGES = new URL('../../../../../packages/', import.meta.url)
const directoryOf = (path: string, name: string) => ({
  name,
  directory: fileURLToPath(new URL(`${path}/agents/${name}`, PACKAGES)),
})

/** The definitions the release brings, as its official layer holds them. */
export async function releasedDefinitions(): Promise<readonly OfficialAsset[]> {
  const contract = agentBodyContract()
  const read = await officialPackages(contract, [
    directoryOf('official-agents/official-agents', 'coding'),
    directoryOf('deep-research/deep-research', 'deep-research'),
    directoryOf('goal/goal-plugin', 'examiner'),
    directoryOf('official-agents/official-agents', 'general-purpose'),
    directoryOf('deep-research/deep-research', 'research-designer'),
    directoryOf('deep-research/deep-research', 'research-reader'),
  ])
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
