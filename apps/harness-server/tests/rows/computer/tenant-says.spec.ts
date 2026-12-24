import type { Context } from '@deepseek-ai/cordis'
import { tenantCodec } from '@omne-harness/legal-identity'
import { describe, expect, it } from 'vitest'
import { tenantSaysOf } from '../../../src/rows/computer/tenant-says.ts'
import { tenantIndependentSettingsKey } from '../../../src/rows/governance/independent-settings-service.ts'
import { tenantAssetSettingsKey } from '../../../src/rows/governance/tenant-settings-service.ts'
import { fixtureTenant } from '../../entry/support.ts'

const encoded = tenantCodec.encode(fixtureTenant('a'))
if (!encoded.ok) throw new Error('the tenant has no text')
const TENANT = encoded.value

/** A tree with the two services of the settings, each answering what is given; undefined: it is not there. */
function saying(
  given: Readonly<{ list?: unknown; tool?: unknown }>,
  /** How often the settings do not tell before they do. */
  busy = 0,
) {
  const asked: unknown[][] = []
  const waited: number[] = []
  const service = (answer: unknown) =>
    answer === undefined
      ? undefined
      : {
          valuesOf: async (...asking: unknown[]) => {
            asked.push(asking)
            return asked.length <= busy ? 'unknown' : answer
          },
        }
  const services = new Map<unknown, unknown>([
    [tenantIndependentSettingsKey, service(given.list)],
    [tenantAssetSettingsKey, service(given.tool)],
  ])
  const tree = { get: (key: unknown) => services.get(key) } as unknown as Context
  const says = tenantSaysOf(tree, async ms => waited.push(ms))
  return { says, asked, waited }
}

const MAIL = { change: 'keep-out', key: 'com.example.mail', name: 'Mail' }

describe('the changes a tenant made to the list', () => {
  it('are those it stored, asked for that tenant', async () => {
    const { says, asked } = saying({ list: { changes: [MAIL] } })
    expect(await says.changes(TENANT)).toEqual([MAIL])
    expect(asked[0]![0]).toBe(TENANT)
  })

  it('are none where it never made one', async () => {
    expect(await saying({ list: {} }).says.changes(TENANT)).toEqual([])
  })

  it.each([
    ['the settings are not there', undefined],
    ['the settings do not tell', 'unknown'],
    ['what is stored is no list of changes', { changes: [{ key: 'com.example.mail' }] }],
  ])('are not known, which is not none, where %s', async (_case, list) => {
    expect(await saying({ list }).says.changes(TENANT)).toBeUndefined()
  })
})

describe('what a tenant denied for good', () => {
  const rule = (...targets: readonly object[]) => ({ pick: null, allowedSet: null, targets })

  it('is every target denied at any gate of the tool, asked for that tenant', async () => {
    const { says, asked } = saying({
      tool: {
        use: rule(
          { target: 'com.example.mail', pick: 'deny' },
          { target: 'com.example.notes', pick: 'allow' },
        ),
        web: rule({ target: 'com.example.browser https://bank.example', pick: 'deny' }),
      },
    })
    expect(await says.denied(TENANT)).toEqual([
      { app: 'com.example.mail', site: null },
      { app: 'com.example.browser', site: 'https://bank.example' },
    ])
    expect(asked).toEqual([[fixtureTenant('a'), 'harness.preinstalled.tool.Computer']])
  })

  it('is nothing where it set nothing, or no longer holds the tool', async () => {
    expect(await saying({ tool: {} }).says.denied(TENANT)).toEqual([])
  })

  it.each([
    ['the settings are not there', undefined, TENANT],
    ['the settings do not tell', 'unknown', TENANT],
    ['the tenant is none', {}, 'no tenant'],
  ])('is not known, which is not nothing, where %s', async (_case, tool, tenant) => {
    expect(await saying({ tool }).says.denied(tenant)).toBeUndefined()
  })
})

describe('settings that do not tell at once', () => {
  it.each(['changes', 'denied'] as const)(
    'are asked again for the %s, and then tell',
    async what => {
      const { says, asked, waited } = saying({ list: {}, tool: {} }, 3)
      expect(await says[what](TENANT)).toEqual([])
      expect(asked).toHaveLength(4)
      expect(waited).toEqual([200, 600, 1_200])
    },
  )

  it('are asked no more after that', async () => {
    const { says, asked } = saying({ list: {} }, 4)
    expect(await says.changes(TENANT)).toBeUndefined()
    expect(asked).toHaveLength(4)
  })

  it('are asked once where they are not there', async () => {
    const { says, waited } = saying({})
    expect(await says.changes(TENANT)).toBeUndefined()
    expect(waited).toEqual([])
  })
})
