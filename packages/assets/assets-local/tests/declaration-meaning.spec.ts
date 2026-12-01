import { afterEach, describe, expect, it } from 'vitest'
import { createCategoryPoint, type CategoryContribution } from '@omne-harness/assets'
import { SettingDefinitionsSchema } from '@omne-harness/settings'
import { definition, openWorld, pinned, service, type World } from './world.ts'

const worlds: World[] = []
afterEach(async () => {
  await Promise.all(worlds.splice(0).map(world => world.close()))
})

/** A category whose declared settings are presented with the wording it is given now. */
function wordedCategory() {
  let declared = definition()
  const contribution: CategoryContribution = {
    ...service,
    contract: { ...service.contract, settings: () => declared },
  }
  const point = createCategoryPoint()
  point.contribute(contribution)
  return {
    point,
    declare(change: (current: ReturnType<typeof definition>) => unknown) {
      declared = SettingDefinitionsSchema.parse(change(definition()))
    },
  }
}

async function republish(world: World, operationId: string) {
  return world.owner.publish({
    operationId,
    assetRef: 'asset-a',
    pinned: pinned(),
    expectedRevision: 1,
  })
}

describe('a version published again', () => {
  it('is the same version when its declaration means the same: wording and the version label are not its meaning', async () => {
    const category = wordedCategory()
    const world = await openWorld({ categories: category.point })
    worlds.push(world)
    await world.setup()
    category.declare(current => ({
      ...current,
      version: 'reworded',
      groups: current.groups.map(group => ({ ...group, title: 'Usual' })),
      items: current.items.map(item => ({
        ...item,
        presentation: { ...item.presentation, title: 'Show hints', description: 'Other words' },
      })),
    }))
    expect(await republish(world, 'reworded')).toMatchObject({
      kind: 'committed',
      changed: false,
    })
  })

  it('is a version conflict when its declaration means something else', async () => {
    const category = wordedCategory()
    const world = await openWorld({ categories: category.point })
    worlds.push(world)
    await world.setup()
    category.declare(current => ({
      ...current,
      items: current.items.map(item => ({ ...item, default: { kind: 'value', value: true } })),
    }))
    expect(await republish(world, 'other-default')).toEqual({
      kind: 'rejected',
      reason: 'version_conflict',
    })
  })
})
