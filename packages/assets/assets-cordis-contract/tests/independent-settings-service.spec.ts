import { Context, type EffectMeta, type Plugin } from '@deepseek-ai/cordis'
import { createSettingsRegistry, type SettingDefinitions } from '@omne-harness/settings'
import { independentSettingsKey } from '@omne-harness/assets-cordis-contract'
import {
  INDEPENDENT_SETTINGS_POINT,
  IndependentSettingsService,
  independentSettingsPlugin,
} from '@omne-harness/assets-cordis-contract/cordis'
import { describe, expect, it } from 'vitest'
import { DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import { standingOf } from '@omne-harness/dynamis'

const ACTIVE = 2
const PENDING = 0

function declaration(providerId: string, title: string): SettingDefinitions {
  return {
    providerId,
    definitionId: 'environment',
    version: '1',
    groups: [{ id: 'general', parentId: null, title, description: `${title}。`, order: 0 }],
    items: [],
  }
}

const secretItem = {
  id: 'token',
  groupId: 'general',
  category: 'preference',
  presentation: {
    title: '令牌',
    description: '一个令牌。',
    impact: '下一次读起照新值。',
    clear: '清掉令牌。',
    adoption: 'next-read',
  },
  valueSchema: { type: 'string' },
  default: { kind: 'absent' },
  merge: 'override',
  sensitivity: 'ordinary',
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

/** The host's rule: a fiber `<who>@<version>` declares under the provider `<who>` alone. */
const mayProvide = (providerId: string, fibers: readonly string[]) =>
  fibers.every(fiber => fiber.slice(0, fiber.lastIndexOf('@')) === providerId)

async function settings(judged = false) {
  const root = new Context()
  await root.plugin(DynamisService)
  await root.plugin({
    ...provider,
    apply(ctx: Context) {
      const registry = createSettingsRegistry({ capacity: 8 })
      new IndependentSettingsService(ctx, registry, scopeOf, judged ? mayProvide : undefined)
    },
  })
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

  it('two plugins with one key and another content are both there and the key is left out; withdrawing one, the other is listed', async () => {
    const { root, service } = await settings()
    const first = await root.plugin(
      independentSettingsPlugin('first', declaration('calendar', '第一份')),
    )
    await root.plugin(independentSettingsPlugin('second', declaration('calendar', '第二份')))
    expect(service.view.list('t1')).toEqual([])
    await first.dispose()
    expect(service.view.list('t1')).toEqual([declaration('calendar', '第二份')])
  })

  it('gives readers a view that cannot contribute', async () => {
    const { service } = await settings()
    expect(Object.keys(service.view)).toEqual(['list'])
    expect(Object.isFrozen(service.view)).toBe(true)
  })

  it("a tenant's declaration on the point is opened for that tenant only; one of the deployment is locked against it", async () => {
    const { root, service } = await settings()
    await root.plugin(
      independentSettingsPlugin('calendar-settings', declaration('calendar', '日历')),
    )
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

  it("opens the tenant's declaration the point's member to copy gives, and not one that is no declaration, is under another key, or carries a secret", async () => {
    const { root, service } = await settings()
    const point = standingOf(root.dynamis.registry(), INDEPENDENT_SETTINGS_POINT, [])
    if (point.kind !== 'declared') throw new Error(point.kind)
    const copied = JSON.parse(point.contract.example?.split('\n')[0] ?? '{}') as {
      key: string
      data: SettingDefinitions
    }
    const secret = { ...secretItem, sensitivity: 'secret', default: { kind: 'absent' } }
    const putting: [string, unknown][] = [
      [copied.key, copied.data],
      ['["broken","x"]', { providerId: 'broken', definitionId: 'x' }],
      ['["other","key"]', declaration('elsewhere', '别处')],
      ['["keys","environment"]', { ...declaration('keys', '钥匙'), items: [secret] }],
    ]
    await root.plugin({
      name: 'plugin of t1',
      inject: ['dynamis'],
      apply(ctx: Context) {
        ctx.dynamis.put(by =>
          putting.map(([key, item]) => {
            const at = { point: INDEPENDENT_SETTINGS_POINT, key, id: '', rank: 0, item }
            return { ...at, scope: scopeOf('t1'), digest: `${key}@${by.fiber}` }
          }),
        )
      },
    })
    expect(service.view.list('t1')).toEqual([copied.data])
    expect(service.view.list('t2')).toEqual([])
  })

  it('opens a declaration of a tenant only under the provider the host says its holders stand for', async () => {
    const { root, service } = await settings(true)
    const point = standingOf(root.dynamis.registry(), INDEPENDENT_SETTINGS_POINT, [])
    if (point.kind !== 'declared') throw new Error(point.kind)
    const copied = JSON.parse(point.contract.example?.split('\n')[0] ?? '{}') as {
      key: string
      data: SettingDefinitions
    }
    const theirs = { ...copied.data, providerId: 'plugin:other' }
    const putting: [string, unknown][] = [
      [copied.key, copied.data],
      [JSON.stringify(['plugin:other', theirs.definitionId]), theirs],
    ]
    await root.plugin({
      name: `${copied.data.providerId}@1`,
      inject: ['dynamis'],
      apply(ctx: Context) {
        ctx.dynamis.put(by =>
          putting.map(([key, item]) => {
            const at = { point: INDEPENDENT_SETTINGS_POINT, key, id: '', rank: 0, item }
            return { ...at, scope: scopeOf('t1'), digest: `${key}@${by.fiber}` }
          }),
        )
      },
    })
    expect(service.view.list('t1')).toEqual([copied.data])
  })
})
