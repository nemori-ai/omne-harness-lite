import { Context } from '@deepseek-ai/cordis'
import { assetCategoriesPlugin } from '@omne-harness/assets-cordis-contract/cordis'
import { DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import { skillCategoryDisplay } from '@omne-harness/skill-contract'
import { skillCategory, skillCategoryPlugin } from '@omne-harness/skill-host-local/cordis'
import { expect, it } from 'vitest'

it('contributes the skill category with its own name and withdraws it on unload', async () => {
  const root = new Context()
  await root.plugin(DynamisService)
  await root.plugin(assetCategoriesPlugin)
  const fiber = root.plugin(skillCategoryPlugin)
  await fiber.await()
  expect(root.assetCategories.view.list(null)).toEqual([
    {
      category: 'skill',
      display: skillCategoryDisplay,
      creation: 'directory',
      point: 'skill.skills',
    },
  ])
  expect(root.assetCategories.view.lookup('skill', null)?.layout?.namespace).toBe('skills')
  await fiber.dispose()
  expect(root.assetCategories.view.list(null)).toEqual([])
})

it('carries the portrait it is made with, and none without one', async () => {
  const root = new Context()
  await root.plugin(DynamisService)
  await root.plugin(assetCategoriesPlugin)
  const portrait = { of: async () => ({ kind: 'unavailable', reason: 'test' }) as const }
  const fiber = root.plugin(skillCategory(portrait))
  await fiber.await()
  expect(root.assetCategories.view.portraitOf('skill', null)).toBe(portrait)
  await fiber.dispose()
  await root.plugin(skillCategoryPlugin)
  expect(root.assetCategories.view.portraitOf('skill', null)).toBeUndefined()
})
