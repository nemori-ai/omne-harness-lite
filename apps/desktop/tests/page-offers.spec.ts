import { describe, expect, it, vi } from 'vitest'
import type { PageNotice } from '../src/shared/page-version.ts'
import { pageOffers, type KeptUpdate } from '../src/main/page-offers.ts'
import type { Offered } from '../src/main/page-update-machine.ts'
import type { Mount } from '../src/main/page-trial.ts'
import type { Installed } from '../src/main/page-versions.ts'

const log = { debug() {}, info() {}, warn() {}, error() {} }
const offered = (version: string): Offered => ({
  version,
  digest: `d-${version}`,
  note: `note of ${version}`,
  publisher: 'omne release',
  time: '2026-11-29T12:00:00.000Z',
  commit: 'b016c19dc',
})
const V = offered('0.2.0')
const W = offered('0.3.0')

type World = Readonly<{
  listed?: readonly Offered[][]
  install?: (directory: string, label: string) => Installed
  mount?: Mount
  kept?: KeptUpdate
  hold?: boolean
}>

const settle = () => new Promise(resolve => setTimeout(resolve, 0))

function world(input: World = {}) {
  const did: string[] = []
  const told: PageNotice[] = []
  const lists = [...(input.listed ?? [[V]])]
  let kept = input.kept
  let release: () => void = () => undefined
  const held = new Promise<void>(resolve => (release = resolve))
  const offers = pageOffers({
    feed: {
      list: async () => lists.shift() ?? lists.at(-1) ?? [],
      async download(each, _into, signal) {
        did.push(`download ${each.version}`)
        if (input.hold === true) await held
        if (signal.aborted) throw new Error('aborted')
      },
    },
    store: { read: () => kept, write: next => void (kept = next) },
    versions: {
      install: async (directory, label) =>
        input.install?.(directory, label ?? 'page') ?? {
          kind: 'installed',
          version: `${label}-abc`,
        },
      rootOf: version => `/user/versions/${version}`,
    },
    incoming: digest => `/tmp/incoming/${digest}`,
    servingDigest: () => 'd-serving',
    async candidate(root) {
      did.push(`try ${root}`)
      return input.mount ?? 'mounted'
    },
    busy: () => false,
    async switchTo(version) {
      did.push(`switch ${version}`)
    },
    note: notice => void told.push(notice),
    ask: each => void did.push(`ask ${each.version}`),
    withdraw: each => void did.push(`withdraw ${each.version}`),
    log,
  })
  return { offers, did, told, kept: () => kept, release }
}

describe('the versions the connected server supplies, on the desktop', () => {
  it('a new version is downloaded, installed under its name, started out of sight, and the person is to be asked', async () => {
    const { offers, did, kept } = world()
    await offers.offer()
    await vi.waitFor(() =>
      expect(did).toEqual(['download 0.2.0', 'try /user/versions/0.2.0-abc', 'ask 0.2.0']),
    )
    expect(kept()).toEqual({
      state: { kind: 'asking', offered: V },
      installed: { 'd-0.2.0': '0.2.0-abc' },
      dropped: [],
    })
  })

  it('one the check refuses is not installed, the person is told why, and it is not downloaded again', async () => {
    const { offers, did, told } = world({
      listed: [[V], [V]],
      install: () => ({
        kind: 'refused',
        reason: 'signature-invalid',
        detail: 'no key verifies it',
      }),
    })
    await offers.offer()
    await vi.waitFor(() =>
      expect(told).toEqual([{ kind: 'refused', reason: 'signature-invalid', version: '0.2.0' }]),
    )
    await offers.offer()
    await settle()
    expect(did).toEqual(['download 0.2.0'])
  })

  it('one that does not come up out of sight: the person is told why and not asked', async () => {
    const { offers, did, told } = world({ mount: 'not-mounted' })
    await offers.offer()
    await vi.waitFor(() =>
      expect(told).toEqual([{ kind: 'refused', reason: 'not-mounted', version: '0.2.0' }]),
    )
    expect(did).toEqual(['download 0.2.0', 'try /user/versions/0.2.0-abc'])
  })

  it('a newer one while downloading: the download stops and the newer one is downloaded', async () => {
    const { offers, did, release } = world({ listed: [[V], [V, W]], hold: true })
    await offers.offer()
    await offers.offer()
    release()
    await vi.waitFor(() => expect(did).toContain('ask 0.3.0'))
    expect(did).toEqual(expect.arrayContaining(['download 0.2.0', 'download 0.3.0']))
    expect(did).not.toContain('try /user/versions/0.2.0-abc')
  })

  it('“switch now” switches to the installed version', async () => {
    const { offers, did } = world()
    await offers.offer()
    await vi.waitFor(() => expect(did).toContain('ask 0.2.0'))
    offers.answer({ kind: 'now', offered: V })
    await vi.waitFor(() => expect(did.at(-1)).toBe('switch 0.2.0-abc'))
  })

  it('after a restart a version that was being tried is tried again, and one asked about is asked again', async () => {
    const trying = world({
      kept: { state: { kind: 'trying', offered: V }, installed: { 'd-0.2.0': '0.2.0-abc' } },
    })
    trying.offers.resume()
    await vi.waitFor(() =>
      expect(trying.did).toEqual(['try /user/versions/0.2.0-abc', 'ask 0.2.0']),
    )
    const asking = world({
      kept: { state: { kind: 'asking', offered: V }, installed: { 'd-0.2.0': '0.2.0-abc' } },
    })
    asking.offers.resume()
    expect(asking.did).toEqual(['ask 0.2.0'])
  })
})

describe('a version left for good: it fell in its trial, or the person went back from it', () => {
  it('is not downloaded again, not in this run and not after a restart', async () => {
    const first = world({ listed: [[V], [V]] })
    await first.offers.offer()
    await vi.waitFor(() => expect(first.did).toContain('ask 0.2.0'))
    first.offers.answer({ kind: 'now', offered: V })
    await vi.waitFor(() => expect(first.did).toContain('switch 0.2.0-abc'))
    first.offers.drop('0.2.0-abc')
    await first.offers.offer()
    await settle()
    expect(first.did.filter(line => line === 'download 0.2.0')).toHaveLength(1)
    const again = world({ listed: [[V]], kept: first.kept()! })
    again.offers.resume()
    await again.offers.offer()
    await settle()
    expect(again.did).toEqual([])
  })
})
