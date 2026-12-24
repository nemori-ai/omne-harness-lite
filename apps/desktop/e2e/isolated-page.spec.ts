import { fileURLToPath } from 'node:url'
import { tenantCodec } from '@omne-harness/legal-identity'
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
  await drawn.getByRole('link', { name: '去看' }).click()
  await expect.poll(() => page.evaluate('globalThis.opened')).toEqual(['https://shadow.example/'])

  const accentOf =
    "getComputedStyle(document.documentElement).getPropertyValue('--omne-accent').trim()"
  const accent = await page.evaluate(accentOf)
  expect(accent).not.toBe('')
  expect(await drawn.locator('html').evaluate(accentOf)).toBe(accent)
})

type Framed = Readonly<{
  label: string
  answered: boolean
  text: string
  controls: readonly Readonly<{ name: string; role: string; value: string }>[]
  faults: readonly string[]
}>
type Tried = Readonly<{
  threw?: string
  structure: Readonly<{
    parts: readonly Readonly<{ part: string; text: string }>[]
    framed?: readonly Framed[]
  }>
}>

test('离屏试用够得着隔离页里的控件：拖滑块金额跟着变，按钮按得到；没有的控件说没有，人面前的那一份不动', async ({
  launchApp,
  server,
}) => {
  const { page } = await launchApp()
  const name = await signUp(page)
  const { tenant, assets } = await assetsOf(server, name)
  await publish(assets, tenant, 'plugin', 'framed-chip', FRAMED_CHIP)
  const card = page.locator('[data-omne-part="framed-chip.card"]')
  await expect(card.locator('pre')).toContainText('a broken module', { timeout: 30_000 })
  const before = await card.locator('pre').textContent()

  const encoded = tenantCodec.encode(tenant)
  if (!encoded.ok) throw new Error('the tenant does not encode')
  const part = 'framed-chip.card'
  const act = (steps: readonly unknown[]): Promise<Tried> => {
    const asked = {
      tenant: encoded.value,
      page: 'settings',
      theme: 'light',
      size: 'medium',
      look: { kind: 'built-in' },
      width: 960,
      height: 640,
      steps,
    }
    return page.evaluate(`(async () => {
      const response = await fetch('/device/view', { method: 'POST', body: ${JSON.stringify(JSON.stringify(asked))} })
      const { png, ...told } = await response.json()
      return told
    })()`)
  }

  const finish = { do: 'click', part }
  const slid = await act([
    finish,
    { do: 'type', part, control: '月份', text: '24' },
    { do: 'click', part, control: '点我' },
  ])
  expect(slid.threw).toBeUndefined()
  const [framed] = slid.structure.framed ?? []
  expect(framed).toMatchObject({ label: '隔离小卡的画', answered: true })
  expect(framed?.text).toContain('每月 500')
  expect(framed?.controls).toContainEqual(
    expect.objectContaining({ name: '月份', role: 'slider', value: '24' }),
  )
  expect(framed?.faults.join()).toContain('a broken module')
  expect(framed?.text).toContain('按过了')

  const missed = await act([finish, { do: 'click', part, control: '没有的' }])
  expect(missed.threw).toContain('step 2 was not done')
  expect(missed.threw).toContain('点我, ')
  expect(missed.threw).toContain('月份')

  expect(await card.locator('pre').textContent()).toBe(before)
})
