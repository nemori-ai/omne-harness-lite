import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { BROWSE, browsable, quietly, startBrowserStack } from './browser-stack.ts'
import { signUp } from './desk.ts'
import { expect, test as base } from './desktop.ts'
import { clientsOf } from './live-stack.ts'

/** Where the shots go when a run names a directory; otherwise into the test's own output. */
const SHOTS = process.env['OMNE_E2E_BROWSER_SHOTS']

const test = base.extend<object, { stack: Awaited<ReturnType<typeof startBrowserStack>> }>({
  stack: [
    // oxlint-disable-next-line no-empty-pattern -- Playwright fixtures destructure their dependencies
    async ({}, provide) => {
      const stack = await startBrowserStack()
      await provide(stack)
      await stack.stop()
    },
    { scope: 'worker', timeout: 180_000 },
  ],
  server: [async ({ stack }, provide) => provide(stack.origin), { scope: 'worker' }],
})

/** Counts the pictures the panel draws and tells the colour of the band at the top of the page at each. */
const WATCH = `(() => {
  const drawn = (globalThis.drawn = { at: [], colour: '' })
  const draw = CanvasRenderingContext2D.prototype.drawImage
  CanvasRenderingContext2D.prototype.drawImage = function (...given) {
    draw.apply(this, given)
    drawn.at.push(performance.now())
    if (globalThis.reading) {
      const [r, g] = this.getImageData(Math.round(this.canvas.width / 2), Math.round(this.canvas.width * 0.12), 1, 1).data
      drawn.colour = g > r ? 'green' : 'red'
    }
  }
})()`

const TURN_MS = 3_000
const stage = (page: Page) => page.locator('.browser-stage')
const canvas = (page: Page) => page.locator('.browser-picture')
const pageName = (page: Page) => page.locator('.browser-tab[data-active=true] .browser-tab-name')

test('人在会话旁边看 agent 用浏览器：没接管时怎样碰都没用；接管之后点、滚、打字、选项与确认框都在面板里办完，再交还', async ({
  launchApp,
  stack,
}, info) => {
  test.skip(!browsable, 'the browser host is packaged on macOS only')
  test.setTimeout(240_000)
  const hush = quietly()
  const { app, page } = await launchApp()
  await hush(app)
  const shots = SHOTS ?? info.outputPath('shots')
  mkdirSync(shots, { recursive: true })
  const shot = (name: string) => page.screenshot({ path: join(shots, `${name}.png`) })
  await signUp(page)
  await page.evaluate(WATCH)
  await page.getByRole('button', { name: '新建会话' }).click()
  await expect(page.getByRole('textbox', { name: '输入消息' })).toBeEnabled({ timeout: 30_000 })
  // The agent works by itself here: what it may do is not what this walk looks at.
  const { clients, tenant } = await clientsOf(app, stack.origin)
  const listed = await clients.session['list-sessions']({ tenant, cursor: null, limit: 5 })
  const session = listed.outcome === 'succeeded' ? listed.body.sessions[0]?.session : undefined
  if (session === undefined) throw new Error('no session')
  const mode = await clients.session['read-permission-mode']({ tenant, session })
  if (mode.outcome !== 'succeeded') throw new Error(`mode: ${mode.outcome}`)
  await clients.session['change-permission-mode']({
    tenant,
    session,
    mode: 'bypass-permissions',
    expectedRevision: mode.body.revision,
  })
  await page.getByRole('textbox', { name: '输入消息' }).fill(BROWSE)
  await page.getByRole('button', { name: '发送' }).click()
  await page.getByRole('button', { name: 'Agent', exact: true }).click()
  await page.getByRole('button', { name: '浏览器', exact: true }).last().click()
  await expect(stage(page)).toHaveAttribute('data-link', 'live', { timeout: 60_000 })
  await expect(pageName(page)).toHaveText('Play')
  await expect(page.locator('.browser-hold')).toContainText('agent 正在操作')
  await shot('1-watching')

  // Nothing the pointer does counts before the person takes the page.
  const box = (await canvas(page).boundingBox())!
  const middle = { x: box.x + box.width / 2, y: box.y + box.width * 0.12 }
  await page.mouse.move(middle.x, middle.y)
  await page.mouse.down()
  await page.mouse.up()
  await page.mouse.wheel(0, 400)
  await expect(page.locator('.browser-hold [data-nudged]')).toHaveText('接管')
  await shot('2-barred')

  await page.getByRole('button', { name: '接管' }).click()
  await expect(stage(page)).toHaveAttribute('data-tone', 'mine')
  await expect(page.locator('.omne-message[data-role=assistant]').last()).toContainText(
    '我先停在这里',
    { timeout: 30_000 },
  )
  await shot('3-mine')

  // The band is red until it is pressed; the first press only tells the reading where it stands.
  await page.evaluate('globalThis.reading = true')
  await page.mouse.click(middle.x, middle.y)
  await expect.poll(() => page.evaluate<string>('globalThis.drawn.colour')).toBe('green')
  const presses: number[] = []
  for (let press = 0; press < 20; press += 1) {
    const was = await page.evaluate<string>('globalThis.drawn.colour')
    await page.evaluate(
      `globalThis.pressed = 0; addEventListener('pointerdown', () => { globalThis.pressed = performance.now() }, { capture: true, once: true })`,
    )
    await page.mouse.move(middle.x + press, middle.y)
    await page.mouse.down()
    await page.mouse.up()
    const took = await page.evaluate<number>(`new Promise(resolve => {
      const from = performance.now()
      const look = () => {
        if (globalThis.drawn.colour !== ${JSON.stringify(was)}) resolve(globalThis.drawn.at.at(-1) - globalThis.pressed)
        else if (performance.now() - from > 3000) resolve(-1)
        else setTimeout(look, 1)
      }
      look()
    })`)
    presses.push(took)
    await page.waitForTimeout(80)
  }
  // The wheel turns once for each frame the screen shows, as a hand on it does.
  const pictures = await page.evaluate<number>(`(async () => {
    globalThis.reading = false
    const canvas = document.querySelector('.browser-picture')
    const box = canvas.getBoundingClientRect()
    const spot = { clientX: box.left + box.width / 2, clientY: box.top + box.height / 2 }
    const turn = deltaY => canvas.dispatchEvent(new WheelEvent('wheel', { ...spot, deltaY, bubbles: true, cancelable: true }))
    const frame = () => new Promise(resolve => requestAnimationFrame(resolve))
    drawn.at.length = 0
    const from = performance.now()
    while (performance.now() - from < ${String(TURN_MS)}) { turn(24); await frame() }
    const seen = drawn.at.length
    for (let back = 0; back < 4; back += 1) { turn(-6000); await frame() }
    return seen
  })()`)
  await page.waitForTimeout(500)
  const sorted = presses.toSorted((a, b) => a - b)
  console.log(
    `browser panel: ${((pictures * 1_000) / TURN_MS).toFixed(1)} pictures a second while turned; press to seen ${sorted.map(ms => ms.toFixed(0)).join(' ')} ms`,
  )
  await shot('4-turned')
  // A field, a list and a question of the page, each answered in the panel.
  const scale =
    box.width /
    ((await page.evaluate<number>(`document.querySelector('.browser-stage').clientWidth`)) || 1)
  const at = (x: number, y: number) => page.mouse.click(box.x + x * scale, box.y + y * scale)
  await at(80, 200)
  await page.keyboard.type('Lin')
  await expect(pageName(page)).toHaveText('typed Lin')
  await at(60, 239)
  await page.getByRole('option', { name: 'Pro' }).click()
  await expect(pageName(page)).toHaveText('plan Pro')
  await at(50, 163)
  await expect(page.getByRole('alertdialog')).toContainText('Order one for Lin?')
  await shot('5-asked')
  await page.getByRole('button', { name: '确定' }).click()
  await expect(pageName(page)).toHaveText('ordered')
  await shot('6-ordered')

  await page.getByRole('button', { name: '交还' }).click()
  await expect(stage(page)).toHaveAttribute('data-tone', 'watching')
  await shot('7-given-back')
  expect(presses.every(ms => ms > 0)).toBe(true)
})
