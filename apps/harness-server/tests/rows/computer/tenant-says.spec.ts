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
function saying(given: Readonly<{ list?: unknown; tool?: unknown }>) {
  const asked: unknown[][] = []
  const service = (answer: unknown) =>
    answer === undefined
      ? undefined
      : {
          valuesOf: async (...asking: unknown[]) => {
            asked.push(asking)
            return answer
          },
        }
  const services = new Map<unknown, unknown>([
    [tenantIndependentSettingsKey, service(given.list)],
    [tenantAssetSettingsKey, service(given.tool)],
  ])
  const says = tenantSaysOf({ get: (key: unknown) => services.get(key) } as unknown as Context)
  return { says, asked }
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
