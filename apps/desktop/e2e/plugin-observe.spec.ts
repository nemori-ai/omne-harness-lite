import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { ElectronApplication, Page } from '@playwright/test'
import { signUp } from './desk.ts'
import { expect, test } from './desktop.ts'
import { assetsOf, publish } from './tenant-publish.ts'

// C3: in the real application a plugin asks to watch, the person clicks a window on the screen, the mark is drawn
// before the first frame, and each way a lend ends is walked once: the person, the page, the window and the plugin.
const WATCH_CHIP = fileURLToPath(new URL('./fixtures/tenant-plugins/watch-chip', import.meta.url))
const TARGET = fileURLToPath(new URL('./fixtures/watch-target/main.cjs', import.meta.url))
const SHOTS = process.env['OMNE_E2E_OBSERVE_SHOTS']
const FRAME = /^lend-\d+ 帧 \d+x\d+ \d+ 字节 取于 \d+ 现在 \d+ 指针 \d+$/u

type Bounds = Readonly<{ x: number; y: number; width: number; height: number }>
type Targets = Readonly<{
  at(name: string): Bounds
  tell(line: string): void
  front(): Promise<void>
  stop(): Promise<void>
}>

/** Another application with two windows, so what is picked is never a window of this one. */
async function openTargets(): Promise<Targets> {
  const electron = createRequire(import.meta.url)('electron') as unknown as string
  const { ELECTRON_RUN_AS_NODE: _, ...env } = process.env
  const child: ChildProcessWithoutNullStreams = spawn(electron, [TARGET], { env })
  let windows: Readonly<Record<string, Bounds>> | undefined
  let told = 0
  let rest = ''
  child.stdout.setEncoding('utf8')
  child.stdout.on('data', (text: string) => {
    rest += text
    const lines = rest.split('\n')
    rest = lines.pop() ?? ''
    for (const line of lines)
      if (line.startsWith('{')) {
        windows = (JSON.parse(line) as { windows: typeof windows }).windows
        told += 1
      }
  })
  await expect.poll(() => windows !== undefined, { timeout: 30_000 }).toBe(true)
  return {
    at: name => windows![name]!,
    tell: line => void child.stdin.write(`${line}\n`),
    async front() {
      const before = told
      child.stdin.write('front\n')
      await expect.poll(() => told, { timeout: 15_000 }).toBeGreaterThan(before)
    },
    stop: () =>
      new Promise<void>(done => {
        child.once('exit', () => done())
        child.stdin.write('quit\n')
        setTimeout(() => child.kill(), 3_000).unref()
      }),
  }
}

const said = (page: Page) => page.locator('[data-watch="said"]')
const log = (page: Page) => page.locator('[data-watch="log"]')
const press = (page: Page, what: string) => page.locator(`[data-watch="${what}"]`).click()

/** The host's layers are windows of their own, one over each screen: these are their pages. */
const layers = (page: Page): Page[] =>
  page
    .context()
    .pages()
    .filter(each => each.url().includes('observe.html?ticket='))

/** The layer over the screen the targets are on: the one whose own corner is that screen's. */
async function layerAt(page: Page, at: Bounds): Promise<Page> {
  for (const layer of layers(page)) {
    const box = await layer.evaluate<Bounds>(
      '({ x: screenX, y: screenY, width: innerWidth, height: innerHeight })',
    )
    if (at.x >= box.x && at.x < box.x + box.width && at.y >= box.y && at.y < box.y + box.height)
      return layer
  }
  throw new Error('no layer is over the targets')
}

/** A layer that went between being listed and being asked holds no mark: the host rebuilds its layers when a pick ends. */
const marksIn = (layer: Page): Promise<number> =>
  layer
    .locator('svg[data-observe="mark"]')
    .count()
    .catch(() => 0)

const marksOn = async (page: Page): Promise<number> => {
  let seen = 0
  for (const layer of layers(page)) seen = Math.max(seen, await marksIn(layer))
  return seen
}

const menuClick = (app: ElectronApplication, id: string) =>
  app.evaluate(({ Menu }, item) => {
    const line = Menu.getApplicationMenu()?.getMenuItemById(item)
    line?.click()
    return line !== null && line !== undefined
  }, id)

const menuLabels = (app: ElectronApplication) =>
  app.evaluate(({ Menu }) =>
    (Menu.getApplicationMenu()?.items ?? [])
      .filter(each => each.label === '观测')
      .flatMap(each => each.submenu?.items.map(line => line.label) ?? []),
  )

test.skip(process.platform !== 'darwin', 'the windows on the screen are read on macOS only')

test('一份 Plugin 借 observe：人在屏上点窗口，标记先于第一帧；人、页面、窗口与 Plugin 各让它结束一次', async ({
  launchApp,
  server,
}, testInfo) => {
  test.setTimeout(420_000)
  const shots = SHOTS ?? testInfo.outputPath('shots')
  mkdirSync(shots, { recursive: true })
  let shot = 0
  const { app, page } = await launchApp()
  const name = await signUp(page)
  const targets = await openTargets()
  // The application's own window stands clear of the two targets: what is under the pointer there is a target.
  const reach = Math.max(
    targets.at('a').x + targets.at('a').width,
    targets.at('b').x + targets.at('b').width,
  )
  await app.evaluate(({ BrowserWindow }, x) => {
    const main = BrowserWindow.getAllWindows().find(
      each => each.isVisible() && !each.isAlwaysOnTop(),
    )
    main?.setBounds({ x, y: 60, width: 1100, height: 800 })
  }, reach + 40)
  const snap = async (label: string) => {
    shot += 1
    const at = (what: string) =>
      join(shots, `${String(shot).padStart(2, '0')}-${label}-${what}.png`)
    await page.screenshot({ path: at('app') })
    for (const [index, layer] of layers(page).entries())
      await layer.screenshot({ path: at(`layer${String(index)}`), omitBackground: true })
  }
  /** Where a target is in the layer over its screen: its middle, in that layer's own points. */
  const middle = async (name: string) => {
    const bounds = targets.at(name)
    const layer = await layerAt(page, bounds)
    const corner = await layer.evaluate<{ x: number; y: number }>('({ x: screenX, y: screenY })')
    return {
      layer,
      x: bounds.x - corner.x + bounds.width / 2,
      y: bounds.y - corner.y + bounds.height / 2,
    }
  }
  /** Moves the pointer onto a target once the layer over it hears the pointer: it does from when it is told of the picking. */
  const pointAt = async (name: string) => {
    await expect.poll(() => layers(page).length, { timeout: 30_000 }).toBeGreaterThan(0)
    // Whatever else is open on this desk, the targets are the windows in front where they stand.
    await targets.front()
    const { layer, x, y } = await middle(name)
    await expect(layer.locator('.observe-layer[data-picking="true"]')).toBeVisible({
      timeout: 30_000,
    })
    await layer.mouse.move(x, y)
    return layer
  }
  const pick = async (name: string, shift = false) => {
    const layer = await pointAt(name)
    await expect(layer.locator('[data-observe="slip"]')).toContainText(`靶 ${name}`, {
      timeout: 30_000,
    })
    if (shift) await layer.keyboard.down('Shift')
    await layer.mouse.down()
    await layer.mouse.up()
    if (shift) await layer.keyboard.up('Shift')
  }
  try {
    const { tenant, assets } = await assetsOf(server, name)
    const holding = await publish(assets, tenant, 'plugin', 'watch-chip', WATCH_CHIP)
    await expect(said(page)).toHaveText('还没看', { timeout: 30_000 })

    await test.step('asking opens the picking layer; nothing is watched and no frame comes before the person picks', async () => {
      await press(page, 'ask')
      await expect(said(page)).toHaveText('借到了 lend-1', { timeout: 30_000 })
      await expect.poll(() => layers(page).length, { timeout: 30_000 }).toBeGreaterThan(0)
      expect(await marksOn(page)).toBe(0)
      await press(page, 'next')
      await expect(said(page)).toHaveText('lend-1 没有帧：not-started', { timeout: 30_000 })
      const layer = await pointAt('a')
      const slip = layer.locator('[data-observe="slip"]')
      await expect(slip).toContainText('靶 a', { timeout: 30_000 })
      await expect(slip).toContainText('点一下让它看 · 按住 ⇧ 接着选')
      await expect(slip).toContainText('这份示例想看一个窗口，验口子用的。')
      await expect(layer.locator('svg[data-observe="pick"]')).toHaveCount(1)
      await snap('picking')
    })

    await test.step('a click with shift takes that window and keeps picking; the next click takes another and ends it', async () => {
      await pick('a', true)
      await expect(log(page)).toContainText('看着 lend-1：Electron · 靶 a，还要选', {
        timeout: 30_000,
      })
      await expect(said(page)).toHaveText('借到了 lend-2', { timeout: 30_000 })
      await pick('b')
      await expect(said(page)).toHaveText('看着 lend-2：Electron · 靶 b', { timeout: 30_000 })
      await expect.poll(() => marksOn(page), { timeout: 30_000 }).toBe(2)
      const { layer } = await middle('a')
      await expect(layer.locator('[data-observe="slip"]')).toHaveCount(0)
      await expect(layer.locator('[data-observe="tag"]').first()).toContainText('在看')
      expect(await menuLabels(app)).toEqual([
        'Electron · 靶 a',
        'Electron · 靶 b',
        '',
        '全都不看了',
      ])
      await snap('two-marked')
    })

    await test.step('the mark is drawn, then a frame carries its size, the clock and the pointer', async () => {
      await press(page, 'next')
      await expect(said(page)).toHaveText(FRAME, { timeout: 30_000 })
      const words = (await said(page).textContent()) ?? ''
      const [, taken = '0', now = '0'] = /取于 (\d+) 现在 (\d+)/u.exec(words) ?? []
      expect(Number(now)).toBeGreaterThanOrEqual(Number(taken))
      await snap('one-frame')
    })

    await test.step('what the person paused in the menu only the person lifts', async () => {
      expect(await menuClick(app, 'observe:lend-1:pause')).toBe(true)
      await press(page, 'next')
      await expect(said(page)).toHaveText('lend-1 没有帧：paused', { timeout: 30_000 })
      const { layer } = await middle('a')
      await expect(layer.locator('.observe-mark[data-look="paused"]')).toHaveCount(1)
      await snap('paused')
      await press(page, 'resume')
      await expect(said(page)).toHaveText('lend-1 接着看：cannot the-person-paused-it', {
        timeout: 30_000,
      })
      expect(await menuClick(app, 'observe:lend-1:resume')).toBe(true)
      await press(page, 'next')
      await expect(said(page)).toHaveText(FRAME, { timeout: 30_000 })
    })

    await test.step('the person taking one back in the menu ends that lend alone', async () => {
      expect(await menuClick(app, 'observe:lend-2:take-back')).toBe(true)
      await expect.poll(() => marksOn(page), { timeout: 30_000 }).toBe(1)
      await press(page, 'other')
      await press(page, 'next')
      await expect(said(page)).toHaveText('lend-2 没有帧：ended person-took-back', {
        timeout: 30_000,
      })
      await press(page, 'other')
      await snap('one-taken-back')
    })

    await test.step('closing the watched window ends its lend without a frame being asked', async () => {
      targets.tell('close a')
      await expect.poll(() => marksOn(page), { timeout: 30_000 }).toBe(0)
      await expect.poll(() => layers(page).length, { timeout: 30_000 }).toBe(0)
      expect(await menuLabels(app)).toEqual([])
      await press(page, 'next')
      await expect(said(page)).toHaveText('lend-1 没有帧：ended target-gone', { timeout: 30_000 })
      await snap('window-closed')
    })

    await test.step('escape while picking ends that lend as not picked', async () => {
      await press(page, 'ask')
      await expect(said(page)).toHaveText('借到了 lend-3', { timeout: 30_000 })
      await expect.poll(() => layers(page).length, { timeout: 30_000 }).toBeGreaterThan(0)
      const layer = await pointAt('b')
      // The layer goes as the key lands, so the key's release has no page left to go to.
      await layer.keyboard.press('Escape').catch(() => undefined)
      await expect(said(page)).toHaveText('没看成 lend-3：ended person-did-not-pick', {
        timeout: 30_000,
      })
      await expect.poll(() => layers(page).length, { timeout: 30_000 }).toBe(0)
    })

    await test.step('reloading the page ends what it held', async () => {
      await press(page, 'ask')
      await expect(said(page)).toHaveText('借到了 lend-4', { timeout: 30_000 })
      await pick('b')
      await expect.poll(() => marksOn(page), { timeout: 30_000 }).toBe(1)
      await page.reload()
      await expect.poll(() => layers(page).length, { timeout: 30_000 }).toBe(0)
      expect(await menuLabels(app)).toEqual([])
      await expect(said(page)).toHaveText('还没看', { timeout: 60_000 })
      const asked = await page.evaluate(async () =>
        (await fetch('/device/observe/frame?lend=lend-4')).json(),
      )
      expect(asked).toEqual({ kind: 'no-such-lend' })
      await snap('reloaded')
    })

    await test.step('removing the plugin ends what it held', async () => {
      await press(page, 'ask')
      await expect(said(page)).toContainText('借到了 lend-', { timeout: 30_000 })
      await pick('b')
      await expect.poll(() => marksOn(page), { timeout: 30_000 }).toBe(1)
      await snap('before-removal')
      const removed = await assets['remove-asset']({
        tenant,
        operation: 'e2e-watch-chip-rm',
        holding,
      })
      expect(removed.outcome).toBe('succeeded')
      await expect(said(page)).toBeHidden({ timeout: 60_000 })
      await expect.poll(() => marksOn(page), { timeout: 30_000 }).toBe(0)
      await expect.poll(() => layers(page).length, { timeout: 30_000 }).toBe(0)
      await snap('plugin-removed')
    })
  } finally {
    await targets.stop()
  }
})
