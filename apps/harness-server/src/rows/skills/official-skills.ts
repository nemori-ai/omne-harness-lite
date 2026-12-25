import type { Context } from '@deepseek-ai/cordis'
import { officialAssetRef, type OfficialAssets } from '@omne-harness/assets'
import { skillBodyContract } from '@omne-harness/skill-contract'
import { skillSkillsPoint } from '@omne-harness/skill-cordis-contract/cordis'
import {
  bringOfficialPackages,
  officialPackages,
  type BroughtPackage,
  type ListedPackage,
} from '../../assets/official-packages.ts'
import type { OfficialSkillPorts } from './tenant-skills.ts'

/** Reads each skill the release brings as its category judges a package; one that cannot be read stops the start. */
export const officialSkills = (
  skills: readonly ListedPackage[],
): Promise<readonly BroughtPackage[]> => officialPackages(skillBodyContract(), skills)

/** Registers one domain's official skills from its own row once assetCategories is present. */
export const bringOfficialSkills = (
  ctx: Context,
  name: string,
  skills: readonly ListedPackage[],
): Promise<readonly BroughtPackage[]> =>
  bringOfficialPackages(
    ctx,
    name,
    { contract: skillBodyContract(), point: skillSkillsPoint.name },
    skills,
  )

/** What the Skill row reads of the skills the release brings. */
export function officialSkillPorts(
  brought: readonly BroughtPackage[],
  assets: OfficialAssets,
): OfficialSkillPorts {
  const category = skillBodyContract().category
  return {
    assets,
    directoryOf: (ref, version) =>
      brought.find(
        each => officialAssetRef(category, each.name) === ref && each.item.version === version,
      )?.directory,
  }
}
