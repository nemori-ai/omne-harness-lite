import { describe, expect, it } from 'vitest'
import { keymapOf, tenantScope } from '@omne-harness/shell-contract'
import { startShellOf } from '@omne-harness/shell-contract/testing'
import { trayTitleNow, widgetsNow } from '../src/page/widgets/model.ts'
import {
  SUMMON,
  TRAY_TITLE_POINT,
  WIDGET_POINT,
  edgeOf,
  sizeOf,
} from '../src/page/widgets/points.ts'
import { scopeStore, WidgetShell } from '../src/page/widgets/shell.ts'

const ALICE = 'alice'
const login = {
  state: () => 'signed-in' as const,
  subscribe: () => () => undefined,
  login: async () => 'signed-in' as const,
  logout: async () => 'signed-out' as const,
}
const pluginOf = (fiber: string) => (fiber.startsWith('plugin:') ? fiber.slice(7) : undefined)
const face = { title: '番茄钟', width: 220, height: 150, edge: 'right', render: () => null }

async function world() {
  const scope = scopeStore()
  scope.set(ALICE)
  const started = await startShellOf(WidgetShell, { login, scope })
  const put = async (plugin: string, point: string, key: string, item: object) => {
    await started.shell.host(
      `plugin:${plugin}`,
      inside => void inside.putItem({ point, key }, item, tenantScope(ALICE), true),
      [],
    )
  }
  return { ...started, put, now: () => widgetsNow(started.shell.registry(), ALICE, pluginOf) }
}

describe('the widgets that stand for a tenant', () => {
  it('lists one widget per key with the plugin that put it', async () => {
    const t = await world()
    await t.put('clock', WIDGET_POINT, 'clock.face', face)
    expect(
      t.now().map(({ key, plugin, title, width, height, edge }) => ({
        key,
        plugin,
        title,
        width,
        height,
        edge,
      })),
    ).toEqual([
      {
        key: 'clock.face',
        plugin: 'clock',
        title: '番茄钟',
        width: 220,
        height: 150,
        edge: 'right',
      },
    ])
  })

  it('opens nothing for a key two plugins put, and nothing for another tenant or none', async () => {
    const t = await world()
    await t.put('clock', WIDGET_POINT, 'clock.face', face)
    await t.put('other', WIDGET_POINT, 'clock.face', { ...face, title: '别的' })
    expect(t.now()).toEqual([])
    expect(widgetsNow(t.shell.registry(), 'bob', pluginOf)).toEqual([])
    expect(widgetsNow(t.shell.registry(), undefined, pluginOf)).toEqual([])
  })

  it('reads the tray title item, and none when two are put', async () => {
    const t = await world()
    const tray = { watch: () => () => undefined }
    await t.put('clock', TRAY_TITLE_POINT, '', tray)
    expect(trayTitleNow(t.shell.registry(), ALICE)).toBe(tray)
    await t.put('other', TRAY_TITLE_POINT, '', { watch: () => () => undefined })
    expect(trayTitleNow(t.shell.registry(), ALICE)).toBeUndefined()
  })

  it('reads the actions again for the tenant once one signs in', async () => {
    const scope = scopeStore()
    const { shell } = await startShellOf(WidgetShell, { login, scope })
    const key = { point: 'shell.actions', key: '' }
    await shell.host(
      'plugin:clock',
      inside =>
        void inside.putItem(key, { ...SUMMON, run: () => undefined }, tenantScope(ALICE), true),
      [],
    )
    expect(shell.items('actions')).toEqual([])
    scope.set(ALICE)
    expect(shell.items('actions').map(action => action.id)).toEqual(['desk.summon'])
  })

  it('takes the key a plugin gives the summoning on shell.keymap', async () => {
    const t = await world()
    await t.shell.host(
      'widget-host',
      host => void host.contribute('actions', { ...SUMMON, run: () => undefined }, { lock: true }),
    )
    await t.put('keys', 'shell.keymap', 'desk.summon', { keys: 'Ctrl+Alt+K' })
    const rows = keymapOf(t.shell.items('actions'), t.shell.keyChanges(), true)
    expect(rows).toEqual([{ layer: 'system', chord: 'Ctrl+Alt+K', action: 'desk.summon' }])
  })

  it('carries the desk points and the keymap, nothing else, and tells its name', async () => {
    const t = await world()
    expect(t.shell.carries(WIDGET_POINT)).toBe(true)
    expect(t.shell.carries('shell.keymap')).toBe(true)
    expect(t.shell.carries('shell.pages')).toBe(false)
    expect(t.shell.form()).toBe('desk-widgets')
  })
})

describe('the size and edge of a widget', () => {
  it('holds the size inside the limits and reads any edge but left as right', () => {
    expect(sizeOf({ width: 10, height: 9000 })).toEqual({ width: 160, height: 640 })
    expect(sizeOf({ width: Number.NaN, height: 200.6 })).toEqual({ width: 160, height: 201 })
    expect(edgeOf({ edge: 'left' })).toBe('left')
    expect(edgeOf({ edge: 'top' as never })).toBe('right')
  })
})
