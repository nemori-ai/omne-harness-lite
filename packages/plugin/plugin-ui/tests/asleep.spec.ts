import type { SideState } from '@omne-harness/plugin-protocol'
import { expect, it, vi } from 'vitest'
import { AsleepPlugins } from '../src/asleep.ts'
import type { PluginEntry, PluginGovernance, PluginSnapshot } from '../src/view/plugin-port.ts'

const POINT = 'file-view.views'
const KEYS = ['.excalidraw', 'type:text/*']
const drawing = (name: string) => ({
  point: POINT,
  key: '.excalidraw',
  id: name,
  module: 'v.js',
  export: 'v',
})

function loading(states: Readonly<Record<string, SideState>>) {
  const now = new Map(Object.entries(states))
  return {
    states: () => now,
    membersOf: (name: string) =>
      name === 'elsewhere' ? [{ ...drawing(name), key: '.ini' }] : [drawing(name)],
    now,
  }
}

const settled = () => new Promise(resolve => setTimeout(resolve, 0))

it.each<readonly [string, SideState, object | null]>([
  [
    'loading for the first time',
    { kind: 'loading', version: '1', next: 'keep' },
    { kind: 'loading' },
  ],
  [
    'loading over one that serves',
    { kind: 'loading', version: '2', next: 'keep', over: '1' },
    null,
  ],
  ['loaded', { kind: 'loaded', version: '1' }, null],
  ['unwanted', { kind: 'unwanted' }, null],
  [
    'failed for a reason of the machine',
    { kind: 'failed', version: '1', reason: 'v.js could not be loaded' },
    { kind: 'failed', reason: null },
  ],
  [
    'failed for a reason told to people',
    { kind: 'failed', version: '1', reason: '这一份要新一点的应用' },
    { kind: 'failed', reason: '这一份要新一点的应用' },
  ],
  [
    'waiting',
    { kind: 'waiting', version: '1', lacks: [{ kind: 'port', name: 'x' }] },
    { kind: 'failed', reason: '它要的东西现在还没有，有了会自己装上' },
  ],
  [
    'held',
    { kind: 'held', version: '1' },
    { kind: 'failed', reason: '装它的时候应用倒下过，所以没有再装' },
  ],
])('%s', (_, state, due) => {
  const asleep = new AsleepPlugins(() => undefined)
  asleep.follow('alice', loading({ view: state, elsewhere: state }))
  expect(asleep.on(POINT, KEYS)).toEqual(due === null ? [] : [{ name: 'view', ...due }])
  expect(asleep.on('shell.pages', KEYS)).toEqual([])
})

const entry = (name: string, enabled: boolean, key: string | null): PluginEntry =>
  ({
    row: { name, enabled, origin: 'customized', summary: null },
    settings: [],
    asking: [],
    alwaysAsking: [],
    detail:
      key === null
        ? null
        : { kind: 'read', asset: { effect: { places: [{ point: POINT, key }] } } },
    action: { kind: 'none' },
  }) as unknown as PluginEntry

function assets(entries: PluginEntry[]) {
  const listeners = new Set<() => void>()
  const view = {
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    getSnapshot: (): PluginSnapshot => ({
      kind: 'read',
      assets: { kind: 'read', entries, partial: false },
    }),
    read: vi.fn(),
    openAsset: vi.fn((name: string) => {
      const at = entries.findIndex(each => each.row.name === name)
      entries[at] = entry(name, false, '.excalidraw')
      for (const listener of listeners) listener()
    }),
    close: vi.fn(),
  }
  const open = vi.fn(() => view)
  return { view, open, governance: { open } as unknown as PluginGovernance }
}

it('one that is disabled is found in the assets, read once somebody asks, and told of when it is known', async () => {
  const { view, open, governance } = assets([
    entry('off-view', false, null),
    entry('on-view', true, '.excalidraw'),
  ])
  const asleep = new AsleepPlugins(() => governance)
  const heard = vi.fn()
  asleep.watch(heard)
  asleep.follow('alice', loading({ 'on-view': { kind: 'loaded', version: '1' } }))
  expect(open).not.toHaveBeenCalled()
  const before = asleep.on(POINT, KEYS)
  expect(before).toEqual([])
  await settled()
  expect(view.openAsset.mock.calls).toEqual([['off-view']])
  expect(heard).toHaveBeenCalled()
  const now = asleep.on(POINT, KEYS)
  expect(now).toEqual([{ name: 'off-view', kind: 'disabled' }])
  expect(asleep.on(POINT, KEYS)).toBe(now)
  asleep.changed(true)
  expect(view.read).toHaveBeenCalled()
})

it('nothing is told once nobody is signed in, and what was open is closed', async () => {
  const { view, governance } = assets([entry('off-view', false, '.excalidraw')])
  const asleep = new AsleepPlugins(() => governance)
  asleep.follow('alice', loading({}))
  expect(asleep.on(POINT, KEYS)).toHaveLength(1)
  await settled()
  asleep.follow(null, null)
  expect(view.close).toHaveBeenCalledOnce()
  expect(asleep.on(POINT, KEYS)).toEqual([])
})
