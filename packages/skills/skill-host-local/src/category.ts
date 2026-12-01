import { categoryContributionPlugin } from '@omne-harness/assets-cordis-contract/cordis'
import { skillSkillsPoint } from '@omne-harness/skill-cordis-contract/cordis'
import { skillBodyContract, skillCategoryDisplay } from '@omne-harness/skill-contract'

type Contribution = Parameters<typeof categoryContributionPlugin>[1]

/** The Skill category as a contribution; `portrait` comes from what the assembly knows. */
export function skillCategory(
  portrait?: Contribution['portrait'],
): ReturnType<typeof categoryContributionPlugin> {
  return categoryContributionPlugin(
    'skill-category',
    {
      contract: skillBodyContract(),
      display: skillCategoryDisplay,
      ...(portrait === undefined ? {} : { portrait }),
    },
    skillSkillsPoint,
  )
}

export const skillCategoryPlugin = skillCategory()
