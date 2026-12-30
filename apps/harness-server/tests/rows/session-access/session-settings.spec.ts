import { Context } from '@deepseek-ai/cordis'
import { independentSettingsKey } from '@omne-harness/assets-cordis-contract'
import {
  sessionHandoffSettings,
  unlimitedHandoffsItem,
} from '@omne-harness/session-adapters/cordis'
import { evidence, memoryAccess } from '@omne-harness/session-contract/testing'
import type { SettingDefinitions } from '@omne-harness/settings'
import { describe, expect, it } from 'vitest'
import { tenantIndependentSettingsKey } from '../../../src/rows/governance/independent-settings-service.ts'
import {
  sessionSettings,
  sessionSettingsIn,
} from '../../../src/rows/session-access/session-settings.ts'

const { tenant } = memoryAccess('session-settings')
type Work = Parameters<typeof sessionSettingsIn>[2]
const workOf = (name: string, relation?: object): Work =>
  ({ definition: { name }, creation: { ...(relation && { relation }) } }) as unknown as Work
const PLAIN = workOf('coding')
const own = (value: boolean): Work => ({
  ...PLAIN,
  changes: [
    {
      kind: 'declaration',
      item: unlimitedHandoffsItem,
      value: { kind: 'boolean', value },
      basis: evidence('set'),
    } as const,
  ],
})
const by = (value: boolean, locked = false) => [
  {
    id: 'tenant',
    values: [{ itemId: 'unlimited', value: { kind: 'value' as const, value }, locked }],
  },
]
const changed = (more: object): SettingDefinitions => ({
  ...sessionHandoffSettings,
  items: sessionHandoffSettings.items.map(item => ({ ...item, ...more })),
})
const set = (value: boolean) => ({ kind: 'set', value })

describe('the settings a session can have of its own', () => {
  it('tell what was set for it, what holds without that, and from where the value in effect is', () => {
    const at = (sources: Parameters<typeof sessionSettingsIn>[1], work: Work) =>
      sessionSettingsIn(sessionHandoffSettings, sources, work)?.[0]
    expect(at([], PLAIN)).toMatchObject({
      name: { providerId: 'session', definitionId: 'handoffs', itemId: 'unlimited' },
      consequence: expect.stringContaining('越早的细节'),
      own: { kind: 'unset' },
      outer: set(false),
      effective: { value: set(false), source: 'default' },
      locked: false,
    })
    expect(at(by(true), own(false))).toMatchObject({
      own: set(false),
      outer: set(true),
      effective: { value: set(false), source: 'session' },
    })
    expect(at(by(true), PLAIN)).toMatchObject({ effective: { value: set(true), source: 'tenant' } })
    expect(at(by(false, true), own(true))).toMatchObject({
      own: set(true),
      effective: { value: set(false), source: 'tenant' },
      locked: true,
    })
  })

  const closed = {
    ...sessionHandoffSettings,
    items: sessionHandoffSettings.items.map(item => {
      const { perSession, ...rest } = item
      expect(perSession).toBe(true)
      return rest
    }),
  }

  it('are only those the declaration opens and that were not given up', () => {
    const { presentation } = sessionHandoffSettings.items[0]!
    const { experiment, ...rest } = presentation
    expect(experiment).toBeDefined()
    const retired = { presentation: { ...rest, retired: { reason: 'r', now: 'n' } } }
    for (const definition of [closed, changed(retired)])
      expect(sessionSettingsIn(definition, [], own(true))).toEqual([])
  })

  it('are for the sessions a person leads with one of its agents where the declaration says so, with what is told as one begins', () => {
    const { presentation } = sessionHandoffSettings.items[0]!
    const kept = changed({
      sessionsOf: ['researcher'],
      presentation: { ...presentation, opening: 'It costs more.' },
    })
    const at = (work: Work) => sessionSettingsIn(kept, [], work)
    const parent = { kind: 'child', parent: 's-1' }
    expect(at(workOf('researcher'))).toMatchObject([{ opening: 'It costs more.' }])
    expect(at(workOf('researcher', { kind: 'handoff', origin: 's-1' }))).toHaveLength(1)
    expect(at(workOf('researcher', parent))).toEqual([])
    expect(at(PLAIN)).toEqual([])
    expect(
      sessionSettingsIn(sessionHandoffSettings, [], workOf('researcher', parent)),
    ).toHaveLength(1)
    expect(sessionSettingsIn(sessionHandoffSettings, [], PLAIN)?.[0]).not.toHaveProperty('opening')
  })

  it('are read from every declaration that opens one, and not told at all while one cannot be read', async () => {
    const other = { ...closed, definitionId: 'other' }
    const reading = (answer: unknown) => {
      const asked: string[] = []
      const ctx = {
        get: (key: string) =>
          key === independentSettingsKey
            ? { view: { list: () => [other, sessionHandoffSettings] } }
            : key === tenantIndependentSettingsKey
              ? {
                  async layersOf(_: string, { definitionId }: SettingDefinitions) {
                    asked.push(definitionId)
                    return answer
                  },
                }
              : undefined,
      } as unknown as Context
      return { asked, read: () => sessionSettings(ctx).read(tenant, PLAIN) }
    }
    const open = reading({ definition: sessionHandoffSettings, sources: by(true) })
    expect((await open.read())?.map(({ effective }) => effective.value)).toEqual([set(true)])
    expect(open.asked).toEqual(['handoffs'])
    expect(await reading('unknown').read()).toBeUndefined()
    expect(await sessionSettings(new Context()).read(tenant, PLAIN)).toBeUndefined()
  })
})
