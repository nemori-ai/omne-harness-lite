import { afterEach, describe, expect, it, vi } from 'vitest'
import { generateKeyPairSync } from 'node:crypto'
import { mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pageSettings, shippedKeys } from '../src/main/page-settings.ts'

const given = {
  OMNE_PAGE_PUBLISHER_KEY: 'a key from the environment',
  OMNE_PAGE_MOUNT_MS: '800',
  OMNE_PAGE_STABLE_MS: '900',
  OMNE_PAGE_CHECK_MS: '1000',
  OMNE_PAGE_IDLE_MS: '2000',
}

afterEach(() => void vi.unstubAllGlobals())

describe('页面包的设定', () => {
  it('发行档不读环境：环境里给了公钥与时限也不认，没有带公钥就什么都装不上', () => {
    vi.stubGlobal('OMNE_BUILD_PROFILE', 'release')
    expect(pageSettings(given, [])).toEqual({
      publisherKeys: [],
      mountMs: 15_000,
      stableMs: 10_000,
      checkEveryMs: 1_800_000,
      idleMs: 300_000,
    })
  })

  it('测试档与开发档：认环境里的公钥、两个时限与问服务端的间隔', () => {
    for (const profile of ['test', 'dev']) {
      vi.stubGlobal('OMNE_BUILD_PROFILE', profile)
      expect(pageSettings(given, [])).toEqual({
        publisherKeys: ['a key from the environment'],
        mountMs: 800,
        stableMs: 900,
        checkEveryMs: 1000,
        idleMs: 2000,
      })
    }
  })

  it('测试档：没给、给了空串、给的不是正整数，各自落回缺省', () => {
    vi.stubGlobal('OMNE_BUILD_PROFILE', 'test')
    const byDefault = {
      publisherKeys: [],
      mountMs: 15_000,
      stableMs: 10_000,
      checkEveryMs: 1_800_000,
      idleMs: 300_000,
    }
    expect(pageSettings({}, [])).toEqual(byDefault)
    expect(pageSettings({ OMNE_PAGE_PUBLISHER_KEY: '' }, [])).toEqual(byDefault)
    for (const wrong of ['0', '-5', '1.5', 'soon', ''])
      expect(pageSettings({ OMNE_PAGE_MOUNT_MS: wrong, OMNE_PAGE_STABLE_MS: wrong }, [])).toEqual(
        byDefault,
      )
  })
})

describe('发行公钥随应用带在 config/publisher-keys.json', () => {
  const pem = () =>
    generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'pem' }).toString()
  const file = (text: string): string => {
    const path = join(realpathSync(mkdtempSync(join(tmpdir(), 'keys-'))), 'publisher-keys.json')
    writeFileSync(path, text)
    return path
  }

  it('发行档只认文件里的现用与备用两把，环境里给的不认', () => {
    vi.stubGlobal('OMNE_BUILD_PROFILE', 'release')
    const [now, next] = [pem(), pem()]
    const { keys } = shippedKeys(file(JSON.stringify({ keys: [now, next] })))
    expect(pageSettings(given, keys).publisherKeys).toEqual([now, next])
  })

  it('测试档：文件里的加上环境里给的一把', () => {
    vi.stubGlobal('OMNE_BUILD_PROFILE', 'test')
    const now = pem()
    const { keys } = shippedKeys(file(JSON.stringify({ keys: [now] })))
    expect(pageSettings(given, keys).publisherKeys).toEqual([now, 'a key from the environment'])
  })

  it('文件读不成或不对：一把都没有，并说明原因', () => {
    expect(shippedKeys(join(tmpdir(), 'no-such-dir', 'publisher-keys.json'))).toMatchObject({
      keys: [],
      problem: expect.stringContaining('cannot be read'),
    })
    expect(shippedKeys(file(JSON.stringify({ keys: [pem(), pem(), pem()] })))).toMatchObject({
      keys: [],
      problem: expect.stringContaining('at most two'),
    })
  })

  it('应用带的这份文件放着现用与备用两把发行公钥，与服务端带的那份相同', () => {
    const shipped = join(import.meta.dirname, '..', 'config', 'publisher-keys.json')
    const server = join(
      import.meta.dirname,
      '..',
      '..',
      'harness-server',
      'config',
      'publisher-keys.json',
    )
    const read = shippedKeys(shipped)
    expect(read.problem).toBeUndefined()
    expect(read.keys).toHaveLength(2)
    expect(new Set(read.keys).size).toBe(2)
    expect(shippedKeys(server)).toEqual(read)
  })
})
