import { Context } from '@deepseek-ai/cordis'
import { assetCategoriesPlugin } from '@omne-harness/assets-cordis-contract/cordis'
import { deepResearch } from '@omne-harness/deep-research/cordis'
import { DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import { expect, it } from 'vitest'

it('every member passes the check of its category and stands on its point', async () => {
  const ctx = new Context()
  await ctx.plugin(DynamisService)
  await ctx.plugin(assetCategoriesPlugin)
  await ctx.plugin(deepResearch.plugin, {})
  const { placed } = (ctx.get('dynamis') as DynamisService).registry()
  expect(
    placed
      .filter(({ point }) => point !== 'dynamis.points')
      .map(({ point, key }) => `${point}/${key}`)
      .sort(),
  ).toEqual([
    'agent.definitions/deep-research',
    'dispatch.workflows/deep-research',
    'plugin.plugins/deep-research',
    'skill.skills/deep-research',
    'skill.skills/research-visuals',
    'slash-command.prompts/deep-research',
  ])
})
