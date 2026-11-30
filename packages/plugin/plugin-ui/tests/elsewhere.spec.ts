import type { Context } from '@deepseek-ai/cordis'
import { describe, expect, it, vi } from 'vitest'
import { pluginProtocol } from '@omne-harness/plugin-protocol'
import { createPluginUiModule } from '@omne-harness/plugin-ui/cordis'
import { STYLE_POINT, changesOn, definePart, tenantScope } from '@omne-harness/shell-contract'
import { ReferenceShell, serveProtocol, startShellOf } from '@omne-harness/shell-contract/testing'
import { fakeSource, given } from './support/fake-source.ts'

const ALICE =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}'

const tab = definePart({
  name: 'tab.part',
  label: '页签',
  summary: '一开始就在',
  depths: ['style'],
})
const style = { point: STYLE_POINT, key: 'tab.part', data: { base: { color: 'red' } } }
const widget = { point: 'desk.widget', key: 'clock.face', module: 'face.js', export: 'face' }
const trayTitle = { point: 'desk.tray-title', key: '', module: 'face.js', export: 'title' }
const page = { point: 'shell.pages', key: '', id: 'clock', module: 'page.js', export: 'page' }

/** The shell of the main window: it never carries the points of the desk widgets. */
class Main extends ReferenceShell {
  constructor(ctx: Context) {
    super(ctx)
    this.tenant = ALICE
  }
  override carries(point: string): boolean {
    return !point.startsWith('desk.')
  }
  override form(): string {
    return 'main'
  }
}

/** The shell of the widget host: it carries the desk points, declared or not, and nothing of the main window. */
class Widgets extends ReferenceShell {
  constructor(ctx: Context) {
    super(ctx)
    this.tenant = ALICE
  }
  override carries(point: string): boolean {
    return point.startsWith('desk.')
  }
  override form(): string {
    return 'desk-widgets'
  }
}

/** A shell that does not say what it carries, the way every shell did before. */
class Silent extends ReferenceShell {
  constructor(ctx: Context) {
    super(ctx)
    this.tenant = ALICE
  }
}

type Told = Readonly<{
  name: string
  state: string
  reason: string | null
  waiting?: readonly string[]
  notCarried?: readonly Readonly<{ point: string; key: string; id?: string }>[]
}>

async function world(shell: typeof ReferenceShell) {
  const started = await startShellOf(shell as never)
  await started.root.plugin({
    name: 'tab-ui',
    inject: ['shell'],
    apply: (ctx: Context) => tab.declare(ctx.shell),
  })
  const source = fakeSource()
  await serveProtocol(started.root, pluginProtocol, source.client)
  await started.root.plugin(createPluginUiModule({ backoff: { delayMs: () => 1 } }))
  const styles = () =>
    changesOn(started.shell.registry(), tenantScope(ALICE), () => true)
      .standing.filter(each => each.point === STYLE_POINT)
      .map(each => `${each.key} by ${each.by.join('+')}`)
  const last = () => source.reports.at(-1)
  const told = (name: string): Told | undefined =>
    (last()?.['plugins'] as readonly Told[] | undefined)?.find(each => each.name === name)
  return { ...started, source, styles, told, last }
}

describe('a member on a point that this shell never carries', () => {
  it('is not missing in the main window: the plugin loads its other members and says where the rest is', async () => {
    const t = await world(Main)
    t.source.set(ALICE, [given('clock', 'v1', style, widget)])
    await vi.waitFor(() =>
      expect(t.told('clock')).toEqual({
        name: 'clock',
        version: 'v1',
        state: 'loaded',
        reason: null,
        notCarried: [{ point: 'desk.widget', key: 'clock.face' }],
      }),
    )
    expect(t.styles()).toEqual(['tab.part by plugin:clock'])
    expect(t.last()?.['form']).toBe('main')
  })

  it('still waits for a point this shell carries but has not declared yet', async () => {
    const t = await world(Widgets)
    t.source.set(ALICE, [given('clock', 'v1', style, widget)])
    await vi.waitFor(() =>
      expect(t.told('clock')).toMatchObject({
        state: 'failed',
        waiting: ['desk.widget'],
        notCarried: [{ point: STYLE_POINT, key: 'tab.part' }],
      }),
    )
    expect(t.styles()).toEqual([])
    expect(t.last()?.['form']).toBe('desk-widgets')
  })

  it('loads a plugin none of whose members is carried here, and puts nothing', async () => {
    const t = await world(Main)
    t.source.set(ALICE, [given('clock', 'v1', widget)])
    await vi.waitFor(() =>
      expect(t.told('clock')).toEqual({
        name: 'clock',
        version: 'v1',
        state: 'loaded',
        reason: null,
        notCarried: [{ point: 'desk.widget', key: 'clock.face' }],
      }),
    )
    expect(t.styles()).toEqual([])
  })

  it('tells of a member on a point without keys that it does not carry, as the manifest writes it, and goes on telling after', async () => {
    const main = await world(Main)
    main.source.set(ALICE, [given('clock', 'v1', style, trayTitle)])
    await vi.waitFor(() =>
      expect(main.told('clock')).toEqual({
        name: 'clock',
        version: 'v1',
        state: 'loaded',
        reason: null,
        notCarried: [{ point: 'desk.tray-title', key: '' }],
      }),
    )
    main.source.set(ALICE, [given('clock', 'v1', style, trayTitle), given('dial', 'v1', style)])
    await vi.waitFor(() => expect(main.told('dial')).toMatchObject({ state: 'loaded' }))
    const widgets = await world(Widgets)
    widgets.source.set(ALICE, [given('notes', 'v1', page)])
    await vi.waitFor(() =>
      expect(widgets.told('notes')).toEqual({
        name: 'notes',
        version: 'v1',
        state: 'loaded',
        reason: null,
        notCarried: [{ point: 'shell.pages', key: '', id: 'clock' }],
      }),
    )
  })

  it('waits as before when the shell does not say what it carries', async () => {
    const t = await world(Silent)
    t.source.set(ALICE, [given('clock', 'v1', style, widget)])
    await vi.waitFor(() =>
      expect(t.told('clock')).toMatchObject({ state: 'failed', waiting: ['desk.widget'] }),
    )
    expect(t.told('clock')?.notCarried).toBeUndefined()
    expect(t.last()?.['form']).toBeUndefined()
  })
})
