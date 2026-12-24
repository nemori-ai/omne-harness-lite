import { describe, expect, it } from 'vitest'
import { desktopPrerequisites, openDesktop, type Machine } from '../src/index.ts'

const MAC: Machine = { platform: 'darwin', release: '25.5.0' }
const OTHERS: readonly Machine[] = [
  { platform: 'darwin', release: '22.6.0' },
  { platform: 'linux', release: '25.5.0' },
  { platform: 'win32', release: '10.0.26100' },
]

describe('a machine without eyes for its system', () => {
  it.each(OTHERS)('says that it is not supported, on $platform $release', async machine => {
    const { eyes, close } = openDesktop({ app: '/', box: '/no/such' }, machine)
    expect(await eyes.readiness()).toEqual({ kind: 'away', because: 'unsupported' })
    await close()
    expect(await desktopPrerequisites('/', machine)).toBe('unsatisfied')
  })

  it('lacks what it needs too when its helper is not where the settings say', async () => {
    expect(await desktopPrerequisites('/', MAC)).toBe('satisfied')
    expect(await desktopPrerequisites('/', { ...MAC, release: '23.0.0' })).toBe('satisfied')
    expect(await desktopPrerequisites('/no/such.app', MAC)).toBe('unsatisfied')
    const { eyes, close } = openDesktop({ app: '/no/such.app', box: '/no/such' }, MAC)
    expect(await eyes.readiness()).toEqual({ kind: 'away', because: 'helper' })
    await close()
  })
})
