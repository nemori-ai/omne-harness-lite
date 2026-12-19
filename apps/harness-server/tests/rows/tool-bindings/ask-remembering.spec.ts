import { describe, expect, it } from 'vitest'
import type { WriteOutcome } from '@omne-harness/settings'
import type {
  ActingSettings,
  ActingSettingView,
} from '../../../src/rows/governance/acting-settings.ts'
import type { Context } from '@deepseek-ai/cordis'
import { askRemembering, rememberingOf } from '../../../src/rows/tool-bindings/ask.ts'
import { fixtureTenant } from '../../entry/support.ts'

const tenant = fixtureTenant('a')
const ITEM = 'rememberedAnswers'

type Table = Readonly<Record<string, string>>
type Given = Readonly<{
  own?: Table
  organization?: Table
  listed?: 'denied' | 'unavailable' | 'no-item'
  conflicts?: number
  refuse?: WriteOutcome
}>

function settings(given: Given = {}) {
  let own = given.own
  let revision = 1
  let conflicts = given.conflicts ?? 0
  const writes: unknown[] = []
  const presence = (table: Table | undefined) =>
    table === undefined ? ({ kind: 'unset' } as const) : ({ kind: 'set', value: table } as const)
  const view = (): ActingSettingView =>
    ({
      kind: 'ordinary',
      owner: { kind: 'asset', category: 'tool', name: 'Ask' },
      item: ITEM,
      revision: String(revision),
      own: presence(own),
      effective: { value: presence(own ?? given.organization), source: 'tenant' },
    }) as never
  const acting: ActingSettings = {
    async list(input) {
      expect(input).toEqual({
        principal: 'work',
        tenant,
        asset: { category: 'tool', name: 'Ask' },
      })
      if (given.listed === 'no-item') return []
      return given.listed ?? [view()]
    },
    async write(input) {
      writes.push(input)
      if (given.refuse !== undefined) return given.refuse
      if (conflicts > 0) {
        conflicts -= 1
        revision += 1
        return { kind: 'conflict' }
      }
      if (input.expectedRevision !== String(revision)) return { kind: 'conflict' }
      if (input.change.kind === 'set') own = input.change.value as Table
      revision += 1
      return { kind: 'written', revision: String(revision) }
    },
  }
  return {
    port: askRemembering({ acting, principal: 'work', tenant }),
    writes,
    own: () => own,
  }
}

describe('the plain answers Ask remembers for a tenant', () => {
  it('reads the effective table, and only its text values', async () => {
    const { port } = settings({ organization: { who: 'Ada', n: 3 as never } })
    expect(await port.answers()).toEqual({ who: 'Ada' })
    expect(await settings().port.answers()).toEqual({})
  })

  it('answers unavailable when the setting cannot be listed or is not declared', async () => {
    for (const listed of ['denied', 'unavailable', 'no-item'] as const)
      expect(await settings({ listed }).port.answers()).toBe('unavailable')
  })

  it('merges the new values into the tenant own table at the revision it read', async () => {
    const at = settings({ own: { who: 'Ada', city: 'Rome' } })
    expect(await at.port.keep({ city: 'Paris', phone: '1' })).toBe('remembered')
    expect(at.own()).toEqual({ who: 'Ada', city: 'Paris', phone: '1' })
    expect(at.writes).toEqual([
      expect.objectContaining({
        principal: 'work',
        tenant,
        asset: { category: 'tool', name: 'Ask' },
        item: ITEM,
        expectedRevision: '1',
        change: { kind: 'set', value: { who: 'Ada', city: 'Paris', phone: '1' } },
      }),
    ])
  })

  it('reads again and writes again when another form wrote first', async () => {
    const at = settings({ own: { who: 'Ada' }, conflicts: 2 })
    expect(await at.port.keep({ city: 'Paris' })).toBe('remembered')
    expect(at.writes).toHaveLength(3)
    const operations = at.writes.map(each => (each as { operation: string }).operation)
    expect(new Set(operations).size).toBe(3)
    expect(operations.every(each => /^ask-remember\/[0-9a-f]{64}$/.test(each))).toBe(true)
  })

  it('gives up when the writes keep conflicting', async () => {
    const at = settings({ conflicts: 100 })
    expect(await at.port.keep({ city: 'Paris' })).toBe('not-remembered')
    expect(at.writes).toHaveLength(8)
  })

  it('is not remembered when the write is refused or its result is unknown', async () => {
    for (const refuse of [
      { kind: 'denied' },
      { kind: 'invalid' },
      { kind: 'unknown' },
      { kind: 'not-writable', reason: 'locked' },
    ] as const)
      expect(await settings({ refuse }).port.keep({ a: 'b' })).toBe('not-remembered')
    expect(await settings({ listed: 'unavailable' }).port.keep({ a: 'b' })).toBe('not-remembered')
  })
})

describe('the Ask port a call gets', () => {
  const call = { principal: 'work', tenant, call: 'c1', request: {} } as never
  const served = (acting: ActingSettings | undefined) =>
    rememberingOf({ get: () => acting } as unknown as Context, call)

  it('reads and keeps through the settings face the tree serves at the call', async () => {
    let face: ActingSettings | undefined
    const port = rememberingOf({ get: () => face } as unknown as Context, call)
    expect(await port.answers()).toBe('unavailable')
    face = {
      list: async () => [
        {
          kind: 'ordinary',
          item: ITEM,
          revision: '1',
          own: { kind: 'set', value: { who: 'Ada' } },
          effective: { value: { kind: 'set', value: { who: 'Ada' } }, source: 'tenant' },
        } as never,
      ],
      write: async () => ({ kind: 'written', revision: '2' }),
    }
    expect(await port.answers()).toEqual({ who: 'Ada' })
    expect(await port.keep({ city: 'Paris' })).toBe('remembered')
  })

  it('answers unavailable and not remembered when the face is not served or throws', async () => {
    const absent = served(undefined)
    expect(await absent.answers()).toBe('unavailable')
    expect(await absent.keep({ a: 'b' })).toBe('not-remembered')
    const broken = served({
      list: () => Promise.reject(new Error('down')),
      write: () => Promise.reject(new Error('down')),
    })
    expect(await broken.answers()).toBe('unavailable')
    expect(await broken.keep({ a: 'b' })).toBe('not-remembered')
  })
})
