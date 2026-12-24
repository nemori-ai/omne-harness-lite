import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { desktopPrerequisites, openDesktop, type Machine } from '../src/index.ts'

const MAC: Machine = { platform: 'darwin', release: '25.5.0' }
const OTHERS: readonly Machine[] = [
  { platform: 'darwin', release: '22.6.0' },
  { platform: 'linux', release: '25.5.0' },
  { platform: 'win32', release: '10.0.26100' },
]

describe('the program of this product', () => {
  it('is known to the helper as its own by the name the desktop client is given, and is never looked at or used', () => {
    const root = join(import.meta.dirname, '../../../..')
    const read = (path: string) => readFileSync(join(root, path), 'utf8')
    const { appId } = JSON.parse(read('apps/desktop/product.json')) as { appId: string }
    const native = read('packages/computer/computer-helper/native/apps.swift')
    const [, own] = /ourPrefix = "([^"]+)"/u.exec(native)!
    expect(appId.startsWith(own!)).toBe(true)
  })
})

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
