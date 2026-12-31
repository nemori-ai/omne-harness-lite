/** @module-tag slow */
// Slow: builds a page and draws it with a real browser, as the size of a picture is its own.
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest'
import { browserStand, missingBrowser, type Stand } from './in-browser/browser.ts'

const drawing = (attributes: string) => [
  ...new TextEncoder().encode(
    `<svg xmlns="http://www.w3.org/2000/svg" ${attributes}><rect width="100%" height="100%"/></svg>`,
  ),
]
const BOX = 'viewBox="0 0 960 520"'

const missing = missingBrowser()
beforeEach(({ skip }) => skip(missing !== null, missing ?? ''))
let stand: Stand
beforeAll(async () => {
  if (missing === null) stand = await browserStand()
}, 180_000)
afterAll(() => stand?.close())

const opened = async (attributes: string) => {
  const page = await stand.page({}, 560)
  await page.evaluate(bytes => window.lab.openBytes('a.svg', bytes), drawing(attributes))
  await page.locator('.aimd-image[data-status="ready"]').waitFor({ state: 'attached' })
  const drawn = await page.locator('.omne-image img').boundingBox()
  const room = await page
    .locator('.omne-media-image-preview')
    .evaluate(element => element.getBoundingClientRect().width)
  return { page, drawn: drawn!, room }
}

it.each(['', 'width="100%" height="100%"'])(
  'a drawing with no size of its own takes the width there is, in its proportion, and opens large: %s',
  async size => {
    const { page, drawn, room } = await opened(`${BOX} ${size}`)
    expect(room).toBeGreaterThan(400)
    expect(drawn.width).toBeCloseTo(room, 0)
    expect(drawn.width / drawn.height).toBeCloseTo(960 / 520, 1)
    await page.locator('.omne-image button').first().click()
    const large = page.locator('dialog .aimd-image-preview-img')
    // It grows into its place.
    await expect.poll(async () => (await large.boundingBox())?.width).toBeGreaterThan(room * 0.8)
  },
)

it('a drawing with a size of its own keeps it, small as it is', async () => {
  const { drawn } = await opened(`${BOX} width="120" height="65"`)
  expect([drawn.width, drawn.height]).toEqual([120, 65])
})

const compared = async (before: string, after: string) => {
  const page = await stand.page({}, 1_000)
  await page.evaluate(
    ([one, two]) => window.lab.compareBytes('a.svg', one!, two!),
    [drawing(before), drawing(after)],
  )
  await page.waitForFunction(
    () => document.querySelectorAll('.aimd-image[data-status="ready"]').length === 2,
  )
  const widths = () =>
    page
      .locator('.omne-compare-picture img')
      .evaluateAll(each => each.map(image => Math.round(image.getBoundingClientRect().width)))
  return { page, widths }
}

it('two versions with no size of their own are drawn equally wide', async () => {
  const { widths } = await compared(BOX, 'viewBox="0 0 96 96"')
  const [before, after] = await widths()
  expect(before).toBeGreaterThan(200)
  expect(before).toBe(after)
})

it('of two versions, the one with a size keeps it and the other is seen too', async () => {
  const { widths } = await compared(`${BOX} width="120" height="65"`, BOX)
  const [before, after] = await widths()
  expect(before).toBe(120)
  expect(after).toBeGreaterThan(200)
})
