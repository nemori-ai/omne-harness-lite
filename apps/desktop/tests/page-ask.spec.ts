import { describe, expect, it, vi } from 'vitest'
import {
  DEVICE_PAGE_VERSION,
  DEVICE_PAGE_VERSION_CHOOSE,
  type PageVersionAnswer,
} from '../src/shared/page-version.ts'
import type { KeptUpdate } from '../src/main/page-offers.ts'
import type { Offered } from '../src/main/page-update-machine.ts'
import { pageUpdates } from '../src/main/page-update.ts'
import type { PageVersions, Serving } from '../src/main/page-versions.ts'

const log = { debug() {}, info() {}, warn() {}, error() {} }
const BUILTIN: Serving = { version: 'builtin', root: '/app/page', settled: true }
const V: Offered = {
  version: '0.2.0',
  digest: 'd-0.2.0',
  note: '侧栏能放到右边',
  publisher: 'omne release',
  time: '2026-11-29T12:00:00.000Z',
  commit: 'b016c19dc',
}

function world(input: { listed?: readonly Offered[]; previous?: string } = {}) {
  const did: string[] = []
  let changes = 0
  let kept: KeptUpdate | undefined
  let current = 'builtin'
  const versions: PageVersions = {
    serving: async () => BUILTIN,
    rootOf: version => `/user/versions/${version}`,
    install: async (_directory, label) => ({ kind: 'installed', version: `${label}-abcdef123456` }),
    switchTo(version) {
      did.push(`switch ${version}`)
      current = version
      return {
        outcome: 'moved',
        pointer: { current: version, previous: 'builtin', settled: false },
      }
    },
    previous: () =>
      input.previous !== undefined && input.previous !== current ? input.previous : undefined,
    tell: version => ({
      outcome: 'moved',
      pointer: { current: version, previous: version, settled: true },
    }),
  }
  const updates = pageUpdates(
    {
      versions,
      serve: async serving => void did.push(`serve ${serving.version}`),
      nudge: () => undefined,
      candidate: async () => 'mounted',
      window: {
        watch: async () => 'mounted',
        stable: async () => true,
        reload: () => undefined,
        after: async () => undefined,
      },
      config: { fallLimit: 3, backoffBaseMs: 1, backoffMaxMs: 1 },
      log,
      changed: () => void (changes += 1),
      offers: {
        feed: { list: async () => input.listed ?? [V], download: async () => undefined },
        store: { read: () => kept, write: next => void (kept = next) },
        incoming: digest => `/tmp/page-ask-incoming/${digest}`,
        servingDigest: () => 'd-serving',
      },
    },
    BUILTIN,
  )
  const asked = async (): Promise<PageVersionAnswer> => {
    const answer = await updates.route(new Request(`omne-app://app${DEVICE_PAGE_VERSION}`))
    return (await answer!.json()) as PageVersionAnswer
  }
  const choose = (body: unknown) =>
    updates.route(
      new Request(`omne-app://app${DEVICE_PAGE_VERSION_CHOOSE}`, {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    )!
  return { updates, did, asked, choose, changes: () => changes }
}

describe('asking the person whether to switch to a version the server supplies', () => {
  it('once it came up out of sight, the person is asked with its note, publisher, time and commit', async () => {
    const { updates, asked } = world()
    await updates.offer()
    await vi.waitFor(async () =>
      expect((await asked()).notice).toEqual({
        kind: 'ask',
        version: '0.2.0',
        note: '侧栏能放到右边',
        publisher: 'omne release',
        time: '2026-11-29T12:00:00.000Z',
        commit: 'b016c19dc',
      }),
    )
    expect(updates.waiting()).toBe(true)
  })

  it('“switch now” switches, and the question is gone', async () => {
    const { updates, asked, choose, did } = world()
    await updates.offer()
    await vi.waitFor(async () => expect((await asked()).notice?.kind).toBe('ask'))
    expect((await choose({ version: '0.2.0', choice: 'now' })).status).toBe(204)
    await vi.waitFor(() => expect(did).toContain('switch 0.2.0-abcdef123456'))
    expect((await asked()).notice).toEqual({ kind: 'switched', to: '0.2.0-abcdef123456' })
    expect(updates.waiting()).toBe(false)
  })

  it('“switch when idle” waits for idle, and switches then', async () => {
    const { updates, asked, choose, did } = world()
    await updates.offer()
    await vi.waitFor(async () => expect((await asked()).notice?.kind).toBe('ask'))
    await choose({ version: '0.2.0', choice: 'later' })
    expect((await asked()).notice).toBeNull()
    expect(updates.waiting()).toBe(true)
    expect(did).not.toContain('switch 0.2.0-abcdef123456')
    updates.answer({ kind: 'idle' })
    await vi.waitFor(() => expect(did).toContain('switch 0.2.0-abcdef123456'))
  })

  it('a choice about another version, or of another shape, changes nothing', async () => {
    const { updates, asked, choose, did } = world()
    await updates.offer()
    await vi.waitFor(async () => expect((await asked()).notice?.kind).toBe('ask'))
    expect((await choose({ version: '0.9.0', choice: 'now' })).status).toBe(204)
    expect((await choose({ version: '0.2.0', choice: 'soon' })).status).toBe(400)
    expect(did.filter(line => line.startsWith('switch'))).toEqual([])
    expect(updates.waiting()).toBe(true)
  })

  it('the question is taken back when the server no longer supplies the version', async () => {
    const listed: Offered[] = [V]
    const w = world({ listed })
    await w.updates.offer()
    await vi.waitFor(async () => expect((await w.asked()).notice?.kind).toBe('ask'))
    listed.length = 0
    await w.updates.offer()
    expect((await w.asked()).notice).toBeNull()
    expect(w.updates.waiting()).toBe(false)
  })
})

describe('going back to the version before', () => {
  it('switches to the one that settled before through the same switch, and says which was stopped', async () => {
    const { updates, asked, did } = world({ previous: '0.1.0-0a1b2c3d4e5f' })
    expect(updates.canGoBack()).toBe(true)
    await updates.back()
    expect(did.slice(0, 2)).toEqual(['switch 0.1.0-0a1b2c3d4e5f', 'serve 0.1.0-0a1b2c3d4e5f'])
    expect((await asked()).notice).toEqual({
      kind: 'back',
      from: 'builtin',
      to: '0.1.0-0a1b2c3d4e5f',
    })
  })

  it('says when a switch or a trial ended, so the menu can look again whether there is a way back', async () => {
    const { updates, changes } = world({ previous: '0.1.0-0a1b2c3d4e5f' })
    await updates.back()
    await vi.waitFor(() => expect(changes()).toBeGreaterThanOrEqual(2))
  })

  it('going back sticks: the version left is not brought back while the server still has it', async () => {
    const { updates, asked, choose, did } = world({ previous: 'builtin' })
    await updates.offer()
    await vi.waitFor(async () => expect((await asked()).notice?.kind).toBe('ask'))
    await choose({ version: '0.2.0', choice: 'now' })
    await vi.waitFor(() => expect(did).toContain('switch 0.2.0-abcdef123456'))
    await vi.waitFor(() => expect(updates.canGoBack()).toBe(true))
    await updates.back()
    expect(did).toContain('switch builtin')
    await updates.offer()
    await new Promise(resolve => setTimeout(resolve, 50))
    expect(did.filter(line => line === 'switch 0.2.0-abcdef123456')).toHaveLength(1)
    expect((await asked()).notice?.kind).not.toBe('ask')
    expect(updates.waiting()).toBe(false)
  })

  it('cannot when there is none', async () => {
    const { updates, did } = world()
    expect(updates.canGoBack()).toBe(false)
    await updates.back()
    expect(did).toEqual([])
  })
})
