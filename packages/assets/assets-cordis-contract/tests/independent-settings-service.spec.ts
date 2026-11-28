import { Context, type EffectMeta, type Plugin } from '@deepseek-ai/cordis'
import {
  createSettingsRegistry,
  type SettingDefinitions,
} from '@omne-harness/settings'
import { independentSettingsKey } from '@omne-harness/assets-cordis-contract'
import { INDEPENDENT_SETTINGS_POINT, IndependentSettingsService, independentSettingsPlugin } from '@omne-harness/assets-cordis-contract/cordis'
import { describe, expect, it } from 'vitest'
import { DynamisService } from '@omne-harness/dynamis-cordis/cordis'

const ACTIVE = 2
const PENDING = 0
const FAILED = 3

function declaration(providerId: string, title: string): SettingDefinitions {
  return {
    providerId,
    definitionId: 'environment',
    version: '1',
    groups: [{ id: 'general', parentId: null, title, description: `${title}。`, order: 0 }],
    items: [],
  }
}

function labels(effects: readonly EffectMeta[]): string[] {
  return effects.flatMap(effect => [effect.label, ...labels(effect.children)])
}

const scopeOf = (tenant: string) => ['tenant', tenant]
const provider: Plugin.Object = {
  name: 'independent-settings-provider',
  inject: ['dynamis'],
  apply(ctx: Context) {
    const registry = createSettingsRegistry({ capacity: 8 })
    new IndependentSettingsService(ctx, registry, scopeOf)
  },
}

async function settings() {
  const root = new Context()
  await root.plugin(DynamisService)
  await root.plugin(provider)
  return { root, service: root.get(independentSettingsKey) as IndependentSettingsService }
}

describe('the independent settings service on a real Cordis root', () => {
  it('takes a declaration when the plugin starts and withdraws it when its scope unloads', async () => {
    const { root, service } = await settings()
    const fiber = root.plugin(
      independentSettingsPlugin('calendar-settings', declaration('calendar', '日历')),
    )
    await fiber.await()
    expect(labels(fiber.getEffects())).toContain('independentSettings.contribute')
    expect(service.view.list('t1')).toEqual([declaration('calendar', '日历')])
    await fiber.dispose()
    expect(service.view.list('t1')).toEqual([])
  })

  it('does not start a contribution plugin until the service is there', async () => {
    const root = new Context()
    await root.plugin(DynamisService)
    const fiber = root.plugin(
      independentSettingsPlugin('calendar-settings', declaration('calendar', '日历')),
    )
    await new Promise<void>(resolve => setImmediate(resolve))
    expect(fiber.state).toBe(PENDING)
    const service = root.plugin(provider)
    await service
    await fiber.await()
    expect(fiber.state).toBe(ACTIVE)
    await service.dispose()
    expect(fiber.state).toBe(PENDING)
  })

  it('a second plugin for the same version with another content fails to start, as the registry of settings refuses it, and the first one stays', async () => {
    const { root, service } = await settings()
    await root.plugin(independentSettingsPlugin('first', declaration('calendar', '第一份')))
    const second = root.plugin(
      independentSettingsPlugin('second', declaration('calendar', '第二份')),
    )
    await expect(second.await()).rejects.toThrow(/not registered: conflict/)
    expect(second.state).toBe(FAILED)
    await second.dispose()
    expect(service.view.list('t1')).toEqual([declaration('calendar', '第一份')])
  })

  it('gives readers a view that cannot contribute', async () => {
    const { service } = await settings()
    expect(Object.keys(service.view)).toEqual(['list'])
    expect(Object.isFrozen(service.view)).toBe(true)
  })

  it("a tenant's declaration on the point is opened for that tenant only; one of the deployment is locked against it", async () => {
    const { root, service } = await settings()
    await root.plugin(independentSettingsPlugin('calendar-settings', declaration('calendar', '日历')))
    const mine = declaration('notes', '便签')
    await root.plugin({
      name: 'plugin notes',
      inject: ['dynamis'],
      apply(ctx: Context) {
        ctx.dynamis.put(by => [
          {
            point: INDEPENDENT_SETTINGS_POINT,
            key: JSON.stringify([mine.providerId, mine.definitionId]),
            id: '',
            scope: scopeOf('t1'),
            rank: 0,
            digest: `notes@${by.fiber}`,
            item: mine,
          },
        ])
      },
    })
    expect(service.view.list('t1').map(each => each.providerId)).toEqual(['calendar', 'notes'])
    expect(service.view.list('t2').map(each => each.providerId)).toEqual(['calendar'])
  })
})
