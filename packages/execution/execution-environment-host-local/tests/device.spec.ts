import { describe, expect, it } from 'vitest'
import {
  originRef,
  type AcquisitionSettlement,
  type FacilityKey,
  type HostDevice,
  type ScreenFacility,
} from '@omne-harness/execution-environment-contract'
import { scriptedScreenPng } from '@omne-harness/execution-environment-contract/testing'
import { ScreenRefused, type ScreenBackend } from '@omne-harness/screen'
import { screenDevice, settlementOf, tenantScreenDevice } from '../src/device.ts'
import { createHostFilesDomain } from '../src/host-domain.ts'
import { createHostFilesProvider } from '../src/host-provider.ts'

const device = (key: string, release: HostDevice['release']): HostDevice => ({
  key: key as FacilityKey,
  descriptor: { key: key as FacilityKey, operations: [], guarded: [] },
  facility: () => ({}) as never,
  release,
  prerequisites: async () => 'satisfied',
})

const backendOf = (): ScreenBackend => ({
  name: 'fixture',
  verification: 'contract-suite',
  permission: async () => 'satisfied',
  list: async () => [
    {
      id: 'only',
      name: 'Only',
      primary: true,
      pixels: { width: 4, height: 4 },
      scale: 1,
      origin: { x: 0, y: 0 },
    },
  ],
  capture: async () => 'not-found',
})

describe('releasing what the devices of a scope hold', () => {
  it.each([
    ['no device settled nothing', [], undefined],
    ['every device settled', [undefined, undefined], undefined],
    ['one device does not know', [undefined, { kind: 'unknown' }], { kind: 'unknown' }],
    ['one device is unavailable', [undefined, { kind: 'unavailable' }], { kind: 'unavailable' }],
    [
      'unknown outranks unavailable',
      [{ kind: 'unavailable' }, { kind: 'unknown' }],
      { kind: 'unknown' },
    ],
    [
      'unavailable outranks conflict and pending',
      [{ kind: 'pending', resources: [] }, { kind: 'conflict' }, { kind: 'unavailable' }],
      { kind: 'unavailable' },
    ],
    [
      'conflict outranks pending',
      [{ kind: 'pending', resources: [] }, { kind: 'conflict' }],
      { kind: 'conflict' },
    ],
    [
      'pending comes with its resources',
      [{ kind: 'pending', resources: [] }, undefined],
      { kind: 'pending', resources: [] },
    ],
    [
      'unsupported is last',
      [{ kind: 'unsupported' }, { kind: 'notAllocated' }],
      { kind: 'unsupported' },
    ],
  ] as const)('%s', (_, settlements, expected) => {
    expect(settlementOf(settlements as readonly (AcquisitionSettlement | undefined)[])).toEqual(
      expected,
    )
  })

  it('hands out the screen facility built over its backend', () => {
    const device = screenDevice({} as never)
    const facility = device.facility('tenant' as never, 'scope') as
      | { list?: unknown; capture?: unknown }
      | undefined
    expect(facility).toBeDefined()
    expect(typeof facility?.list).toBe('function')
    expect(typeof facility?.capture).toBe('function')
  })

  it('answers its prerequisites with what the screen backend says of its permission', async () => {
    const permission = { kind: 'missing', reason: 'screen recording is not allowed' }
    const device = screenDevice({ permission: async () => permission } as never)
    expect(await device.prerequisites()).toEqual(permission)
    expect(await device.release('tenant' as never, 'scope')).toBeUndefined()
  })

  it('pictures the screens for each tenant by a backend of its own, and takes no picture to check that one', async () => {
    const captured: string[] = []
    const device = tenantScreenDevice({
      of: tenant => ({
        ...backendOf(),
        async capture({ screen }) {
          if (String(tenant) === 'refused') throw new ScreenRefused('locked')
          captured.push(`${String(tenant)} ${screen}`)
          return { png: scriptedScreenPng(4, 4), width: 4, height: 4, leftOut: 2 }
        },
      }),
      prerequisites: async () => 'unsatisfied',
    })
    expect(await device.prerequisites()).toBe('unsatisfied')
    const capture = (tenant: string) =>
      (device.facility(tenant as never, 'scope') as ScreenFacility<unknown>).capture({
        requestId: 'r',
        access: { principal: 'someone', tenant: tenant as never },
        origin: originRef('test'),
        binding: { kind: 'host_machine' },
        screen: null,
        region: null,
      })
    expect(await capture('mine')).toMatchObject({ kind: 'done', value: { leftOut: 2 } })
    expect(await capture('refused')).toMatchObject({ kind: 'rejected', reason: 'unavailable' })
    expect(captured).toEqual(['mine only'])
  })

  it('has no scope holding release without devices, and asks every device with devices', async () => {
    const without = createHostFilesProvider({ domain: createHostFilesDomain() })
    expect(without.releaseScopeHoldings).toBeUndefined()
    const asked: string[] = []
    const provider = createHostFilesProvider({
      domain: createHostFilesDomain(),
      devices: [
        device('screen', async (tenant, scope) => {
          asked.push(`screen:${tenant}:${scope}`)
          return undefined
        }),
        device('browser', async (tenant, scope) => {
          asked.push(`browser:${tenant}:${scope}`)
          return { kind: 'unknown' }
        }),
      ],
    })
    expect(provider.facilities).toEqual(['files', 'command', 'terminal', 'screen', 'browser'])
    expect(await provider.releaseScopeHoldings?.({ ref: 's1' } as never, 't1' as never)).toBe(
      'unavailable',
    )
    expect(asked).toEqual(['screen:t1:s1', 'browser:t1:s1'])
  })
})
