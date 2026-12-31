import { tenantCodec } from '@omne-harness/legal-identity'
import { describe, expect, it } from 'vitest'
import {
  commandPlacesReader,
  commandPlacesSettings,
} from '../../../src/rows/execution-sandbox/command-places.ts'

const read = tenantCodec.parse(
  JSON.stringify({ organization: `org_${'a'.repeat(26)}`, account: `acc_${'1'.repeat(26)}` }),
)
if (!read.ok) throw new Error('fixture tenant')
const tenant = read.value

describe('where commands may run', () => {
  const asked = (set: unknown) =>
    commandPlacesReader(() => ({
      valuesOf: async () => {
        if (set instanceof Error) throw set
        return set as never
      },
    }))(tenant)

  it('is what the tenant set, the system by itself when it set nothing', async () => {
    expect(await asked({})).toEqual({ ok: 'computed' })
    for (const level of ['computed', 'never-host', 'host'])
      expect(await asked({ level })).toEqual({ ok: level })
  })

  it('is no value where it cannot be read or is none of the three: nothing runs on a guess', async () => {
    for (const set of ['unknown', { level: 'anywhere' }, new Error('off')])
      expect(await asked(set)).toMatchObject({ failure: { kind: 'unavailable' } })
    expect(await commandPlacesReader(() => undefined)(tenant)).toMatchObject({
      failure: { kind: 'unavailable' },
    })
  })

  it('says whether this machine has a sandbox, and why not, and a person alone sets it', () => {
    const told = (standing: Parameters<typeof commandPlacesSettings>[0]) => {
      const { groups, items } = commandPlacesSettings(standing)
      expect(items[0]?.presentation.byPerson).toBe(true)
      return groups[0]?.description
    }
    expect(told({ kind: 'holds' })).toContain('这台电脑有沙箱')
    expect(told({ kind: 'none', why: 'not-listed' })).toContain('没有装沙箱')
    expect(told({ kind: 'none', why: 'no-way-here' })).toContain('这个操作系统上还没有沙箱')
    expect(told({ kind: 'none', why: 'does-not-hold' })).toContain('自检没有通过')
  })
})
