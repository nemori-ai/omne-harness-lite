import { fileURLToPath } from 'node:url'
import { signUp } from './desk.ts'
import { expect, test } from './desktop.ts'
import { assetsOf, publish } from './tenant-publish.ts'

const FRAMED_CHIP = fileURLToPath(new URL('./fixtures/tenant-plugins/framed-chip', import.meta.url))

type Heard = Readonly<{ value: unknown; byPerson: boolean }> | Readonly<{ fault: string }>

test('Plugin 拿隔离页画自己的 HTML：没写完就看得见，够不着应用，人点的与自己发的分得开，画件里的链接点得开', async ({
  launchApp,
  server,
}) => {
  const { page } = await launchApp()
  const name = await signUp(page)
  const { tenant, assets } = await assetsOf(server, name)
  await publish(assets, tenant, 'plugin', 'framed-chip', FRAMED_CHIP)

  const card = page.locator('[data-omne-part="framed-chip.card"]')
  const frame = card.locator('iframe')
  const drawn = frame.contentFrame().locator('iframe').contentFrame()
  const heard = async (): Promise<readonly Heard[]> =>
    JSON.parse((await card.locator('pre').textContent()) ?? '[]') as readonly Heard[]

  // Playwright counts as a person wherever it evaluates, so nothing here looks inside the frame before the click.
  await expect.poll(async () => (await frame.boundingBox())?.height, { timeout: 30_000 }).toBe(120)
  const broken = { fault: 'Uncaught Error: a broken module' }
  await expect.poll(heard).toEqual([broken])

  await card.getByRole('button', { name: '写完' }).click()
  await expect.poll(heard).toEqual([
    broken,
    {
      value: {
        lent: 'ran',
        ofTheHtml: 'ran',
        page: 'SecurityError',
        cookie: 'SecurityError',
        storage: 'SecurityError',
        window: 'null',
        loopback: 'TypeError',
        own: 'TypeError',
        faces: 1,
      },
      byPerson: false,
    },
  ])

  const { x, y } = (await frame.boundingBox())!
  await page.mouse.click(x + 20, y + 60)
  await expect.poll(heard).toContainEqual({ value: 'pressed', byPerson: true })

  await page.evaluate('globalThis.opened = []; window.open = url => (opened.push(url), null)')
  await page.mouse.click(x + 20, y + 140)
  await expect.poll(() => page.evaluate('globalThis.opened')).toEqual(['https://shadow.example/'])

  const accentOf =
    "getComputedStyle(document.documentElement).getPropertyValue('--omne-accent').trim()"
  const accent = await page.evaluate(accentOf)
  expect(accent).not.toBe('')
  expect(await drawn.locator('html').evaluate(accentOf)).toBe(accent)
})
