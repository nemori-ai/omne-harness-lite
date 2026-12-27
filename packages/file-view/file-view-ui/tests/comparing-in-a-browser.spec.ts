/** @module-tag slow */
// Slow: builds a page and draws it with a real browser, as widths, wrapping and the keys that reach a fold are its own.
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest'
import { browserStand, missingBrowser, type Stand } from './in-browser/browser.ts'

const SAME = Array.from({ length: 30 }, (_, at) => `const line${String(at)} = ${String(at)}`)
const BEFORE = [...SAME, '  return Math.max(0, sum - off)', '}', ''].join('\n')
const AFTER = BEFORE.replace(
  '  return Math.max(0, sum - off)\n',
  '  const due = Math.max(0, sum - off)\n  return due + shipping(due)\n',
)

const missing = missingBrowser()
beforeEach(({ skip }) => skip(missing !== null, missing ?? ''))
let stand: Stand
beforeAll(async () => {
  if (missing === null) stand = await browserStand()
}, 180_000)
afterAll(() => stand?.close())

const compared = async (width: number) => {
  const page = await stand.page({}, width)
  await page.evaluate(
    ([before, after]) => window.lab.compare('src/cart.ts', before!, after!),
    [BEFORE, AFTER],
  )
  await page.locator('.cm-content').first().waitFor()
  return page
}

it('320 wide and with no network: one text, nothing wider than the page, each change with its sign', async () => {
  const page = await stand.page({}, 320)
  await page.context().route('**/*', route => {
    const isHere = ['localhost', '127.0.0.1'].includes(new URL(route.request().url()).hostname)
    return isHere ? route.continue() : route.abort()
  })
  await page.evaluate(
    ([before, after]) => window.lab.compare('src/cart.ts', before!, after!),
    [BEFORE, AFTER],
  )
  await page.locator('.cm-content').waitFor()
  expect(await page.locator('.cm-content').count()).toBe(1)
  expect(await page.locator('.cm-deletedLine').allTextContents()).toEqual([
    '  return Math.max(0, sum - off)',
  ])
  expect(await page.locator('.cm-changedLine').count()).toBe(2)
  const signs = page.locator('.omne-compare-signs .cm-gutterElement', { hasText: '+' })
  expect(await signs.count()).toBe(2)
  const over = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  )
  expect(over).toBeLessThanOrEqual(0)
})

it('wide enough: the two stand beside each other, what they share at one height', async () => {
  const page = await compared(1_000)
  await page.waitForFunction(() => document.querySelectorAll('.cm-content').length === 2)
  const ends = page.locator('.cm-line', { hasText: /^\}$/u })
  const [left, right] = [await ends.nth(0).boundingBox(), await ends.nth(1).boundingBox()]
  expect(left!.x).toBeLessThan(right!.x)
  expect(Math.abs(left!.y - right!.y)).toBeLessThan(2)
})

it('what did not change is folded away, and the keys alone reach it and open it', async () => {
  const page = await compared(420)
  const fold = page.getByRole('button', { name: /27 行没有变/u })
  await fold.waitFor()
  await page.locator('.cm-content').focus()
  await page.keyboard.press('Shift+Tab')
  await page.keyboard.press('Tab')
  await page.keyboard.press('Tab')
  expect(await fold.evaluate(each => each === document.activeElement)).toBe(true)
  await page.keyboard.press('Enter')
  await page.locator('.cm-line', { hasText: 'const line3 = 3' }).waitFor()
  expect(await fold.count()).toBe(0)
})
