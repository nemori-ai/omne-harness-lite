import type { Context } from '@deepseek-ai/cordis'
import type { BodyContract, PackageReader } from '@omne-harness/assets'
import {
  broughtDefinitionsPlugin,
  type BroughtDefinition,
} from '@omne-harness/assets-cordis-contract/cordis'
import { createDirectorySource, directoryPackageReader } from '@omne-harness/skill-host-local'
import { packageJudged } from '../rows/tenant-assets/layers.ts'
import { officialItem } from './official-holdings.ts'

/** A definition a member brings with the release, as its list gives it: its name and the directory it lies in. */
export type ListedPackage = Readonly<{ name: string; directory: string }>

/** A definition the release brings, as the official layer holds it, and the directory its files lie in. */
export type BroughtPackage = BroughtDefinition &
  Readonly<{ files: PackageReader; directory: string }>

/** Reads each as its category judges a package; one that cannot be read stops the start. */
export async function officialPackages(
  contract: BodyContract,
  listed: readonly ListedPackage[],
): Promise<readonly BroughtPackage[]> {
  const source = createDirectorySource()
  return Promise.all(
    listed.map(async ({ name, directory }) => {
      const files = directoryPackageReader(source, directory)
      const judged = await packageJudged(contract, files)
      if (judged === undefined)
        throw new Error(
          `the official ${contract.category} ${name} in ${directory} cannot be read as one`,
        )
      const item = officialItem(contract.category, name, judged.digest)
      return { name, item, body: judged.body, files, directory }
    }),
  )
}

/** Brings the definitions one domain has for one category, from its own row, once the categories are there. */
export async function bringOfficialPackages(
  ctx: Context,
  plugin: string,
  category: Readonly<{ contract: BodyContract; point: string }>,
  listed: readonly ListedPackage[],
): Promise<readonly BroughtPackage[]> {
  const brought = await officialPackages(category.contract, listed)
  const held = brought.map(({ directory: _directory, ...each }) => each)
  ctx.plugin(broughtDefinitionsPlugin(plugin, category.point, held))
  return brought
}
