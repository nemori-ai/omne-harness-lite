import { fileSavingSettings } from '@omne-harness/file-view-contract'
import { expect, it, vi } from 'vitest'
import { followSettings, type SettingsKeeper } from '../src/model/saving-settings.ts'

type Snapshot = ReturnType<ReturnType<SettingsKeeper['openIndependent']>['getSnapshot']>

const read = (effective: object, item = 'most-writes'): Snapshot => ({
  kind: 'read',
  holdings: [{ rows: [{ view: { kind: 'ordinary', item, effective } }] }],
})
const set = (value: unknown) => read({ value: { kind: 'set', value }, source: 'tenant' })
const seven = { kind: 'number', lexeme: '7' }

function setup(tenant?: string) {
  const state = { tenant, snapshot: { kind: 'reading' } as Snapshot }
  type Listeners = Set<(scope: string | undefined) => void>
  const [toScope, toKeeper]: readonly [Listeners, Listeners] = [new Set(), new Set()]
  const close = vi.fn()
  const openIndependent = vi.fn(() => ({
    getSnapshot: () => state.snapshot,
    read: () => undefined,
    close,
  }))
  const listen = (to: Listeners) => (listener: (scope: string | undefined) => void) => {
    to.add(listener)
    return () => void to.delete(listener)
  }
  const keeper = { now: { openIndependent } }
  const settings = followSettings(
    { get: () => keeper.now, subscribe: listen(toKeeper) },
    { get: () => state.tenant, set: () => undefined, subscribe: listen(toScope) },
  )
  return {
    state,
    settings,
    openIndependent,
    close,
    keeper,
    told: () => toKeeper.forEach(tell => tell(undefined)),
    moved: () => toScope.forEach(tell => tell(state.tenant)),
  }
}

it('one press of save writes as often as was set, and as often as by default while that is not known', () => {
  const { state, settings } = setup('ann')
  expect(settings.mostWrites()).toBe(3)
  state.snapshot = set(seven)
  expect(settings.mostWrites()).toBe(7)
  for (const unknown of [
    { kind: 'unreadable' } as const,
    read({ value: { kind: 'unset' }, source: null }),
    read({ value: { kind: 'set', value: seven } }, 'another'),
    set({ kind: 'string', value: '7' }),
    set({ kind: 'number', lexeme: '0' }),
  ]) {
    state.snapshot = unknown
    expect(settings.mostWrites()).toBe(3)
  }
})

it('is read for whoever is signed in, and for the next one after them', () => {
  const { state, settings, openIndependent, close, moved } = setup()
  expect(openIndependent).not.toHaveBeenCalled()
  state.tenant = 'ann'
  moved()
  state.tenant = 'bob'
  moved()
  expect(openIndependent.mock.calls).toEqual([
    ['ann', 'file-view'],
    ['bob', 'file-view'],
  ])
  settings.stop()
  expect(close).toHaveBeenCalledTimes(2)
})

it('is read once however often it is told of other things on the page, and again from another keeper', () => {
  const { keeper, openIndependent, close, told } = setup('ann')
  for (let other = 0; other < 20; other += 1) told()
  expect(openIndependent).toHaveBeenCalledTimes(1)
  expect(close).not.toHaveBeenCalled()
  keeper.now = { openIndependent }
  told()
  expect(openIndependent).toHaveBeenCalledTimes(2)
  expect(close).toHaveBeenCalledTimes(1)
})

it('the default told in words is the one that holds', () => {
  const [item] = fileSavingSettings.items
  expect(item.default.value).toBe(3)
  expect(item.presentation).toMatchObject({ unit: '回', clear: '回到默认：3 回。' })
})
