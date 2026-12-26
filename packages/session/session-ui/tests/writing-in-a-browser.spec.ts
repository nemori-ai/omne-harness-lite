/** @module-tag slow */
// Slow: builds a page and writes in it with a real browser, as carets, composition, undo and the clipboard are its own.
import type { Page } from '@playwright/test'
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest'
import type { Pointed } from '../src/model/words.ts'
import { browserStand, missingBrowser, type Stand } from './in-browser/browser.ts'

const missing = missingBrowser()
beforeEach(({ skip }) => skip(missing !== null, missing ?? ''))
let stand: Stand
beforeAll(async () => {
  if (missing === null) stand = await browserStand()
}, 180_000)
afterAll(() => stand?.close())

const CART: Pointed = {
  source: 'workspace',
  identity: '["workspace","ws_1","in_1","src/cart.ts"]',
  version: 'sha256:1',
  shown: '@cart.ts:9-12',
  kind: 'file',
  icon: 'file',
  name: 'cart.ts',
  within: 'shop',
  lines: { from: 9, to: 12 },
}
const SHOWN = CART.shown

const box = (page: Page) => page.getByRole('combobox', { name: '输入消息' })
const written = async (page: Page) =>
  (await box(page).locator('.cm-line').allTextContents()).join('\n')
const chips = (page: Page) => page.locator('.omne-pointed').allInnerTexts()
const shots = process.env['OMNE_COMPOSER_SHOTS']
const opened = async () => {
  const page = await stand.page()
  await box(page).click()
  return page
}
const point = (page: Page, pointed = CART) =>
  page.evaluate(given => window.lab.point(given), pointed)
const sent = (page: Page) => page.evaluate(() => window.lab.sent())
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
const START = process.platform === 'darwin' ? 'Meta+ArrowLeft' : 'Home'

/** An input method at work: each step shows what it has so far, and the last puts the words in. */
const inputMethod = async (page: Page) => {
  const input = await page.context().newCDPSession(page)
  const compose = (text: string) =>
    input.send('Input.imeSetComposition', {
      text,
      selectionStart: text.length,
      selectionEnd: text.length,
    })
  return {
    compose,
    commit: (text: string) => input.send('Input.insertText', { text }),
    press: (key: string) =>
      input.send('Input.dispatchKeyEvent', {
        type: 'rawKeyDown',
        key,
        code: key,
        windowsVirtualKeyCode: 229,
      }),
    write: async (spelled: string, words: string) => {
      for (let at = 1; at <= spelled.length; at += 1) await compose(spelled.slice(0, at))
      await input.send('Input.insertText', { text: words })
    },
  }
}

it('a thing pointed at is passed in one step, goes in one press, and comes back with one undo', async () => {
  const page = await opened()
  await page.keyboard.type('看')
  await point(page)
  await page.keyboard.type('对吗')
  expect(await written(page)).toBe(`看 ${SHOWN} 对吗`)
  for (let step = 0; step < 4; step += 1) await page.keyboard.press('ArrowLeft')
  await page.keyboard.type('(')
  expect(await written(page)).toBe(`看 (${SHOWN} 对吗`)
  await page.keyboard.press('Backspace')
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('Backspace')
  expect([await written(page), await chips(page)]).toEqual(['看  对吗', []])
  await page.keyboard.press(`${MOD}+z`)
  expect([await written(page), await chips(page)]).toEqual([`看 ${SHOWN} 对吗`, [SHOWN]])
})

it('a press in the middle of one puts the caret beside it, and what is typed there leaves it whole', async () => {
  const page = await opened()
  await point(page)
  await page.locator('.omne-pointed').click()
  await page.keyboard.type('旁')
  expect(await chips(page)).toEqual([SHOWN])
  expect((await written(page)).replace('旁', '')).toBe(`${SHOWN} `)
})

it('words composed before, between and after them come in whole, and Enter meanwhile sends nothing', async () => {
  const page = await opened()
  const method = await inputMethod(page)
  await point(page)
  await point(page)
  await method.write('ni hao', '你好')
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.press('ArrowLeft')
  await method.write('he', '和')
  await page.keyboard.press(START)
  await method.compose('kan')
  await method.press('Enter')
  await method.press('ArrowDown')
  await method.commit('看')
  expect(await written(page)).toBe(`看${SHOWN} 和${SHOWN} 你好`)
  expect([await chips(page), await sent(page)]).toEqual([[SHOWN, SHOWN], []])
  await page.keyboard.press('Enter')
  await expect.poll(() => sent(page)).toEqual([`看${SHOWN} 和${SHOWN} 你好`])
  expect(await written(page)).toBe('')
})

it('composing over one that is chosen puts the words in its place, and nothing typed is lost', async () => {
  const page = await opened()
  const method = await inputMethod(page)
  await point(page)
  await page.keyboard.press(START)
  await page.keyboard.press('Shift+ArrowRight')
  await method.write('zhe', '这')
  expect([await written(page), await chips(page)]).toEqual(['这 ', []])
  await page.keyboard.press(`${MOD}+z`)
  expect(await chips(page)).toEqual([SHOWN])
})

it('composing right after a command that is marked, and given up halfway, leaves the words as they were', async () => {
  const page = await opened()
  const method = await inputMethod(page)
  await page.keyboard.type('/plan')
  await method.write('a', '啊')
  expect(await written(page)).toBe('/plan啊')
  await method.compose('ban')
  await method.compose('')
  expect(await written(page)).toBe('/plan啊')
  await page.keyboard.type('。')
  expect(await written(page)).toBe('/plan啊。')
})

it('words that come back while others are being composed stand before them, and nothing composed is lost', async () => {
  const page = await opened()
  const method = await inputMethod(page)
  await page.keyboard.type('接着')
  await method.compose('xie')
  await page.evaluate(() => window.lab.giveBack('没发出去的'))
  await method.compose('xie yi')
  await method.commit('写一')
  await page.keyboard.type('句')
  expect(await written(page)).toBe('没发出去的\n\n接着写一句')
})

const rows = (page: Page) =>
  page.getByRole('option').evaluateAll(all => all.map(row => (row as HTMLElement).innerText))
const standsOn = async (page: Page) => {
  const row = await box(page).getAttribute('aria-activedescendant')
  return row === null ? null : page.locator(`[id="${row}"] .omne-mention-name`).innerText()
}

it('an @ lists what is at hand with the focus still in the words; letters and Enter make it one thing', async () => {
  const page = await opened()
  await page.keyboard.type('折扣不对，看 @')
  await expect.poll(() => standsOn(page)).toBe('cart.ts')
  expect((await rows(page)).slice(0, 2).map(row => row.split('\n').at(-1))).toEqual([
    '正开着',
    'agent 刚改的',
  ])
  expect(await box(page).evaluate(field => field === document.activeElement)).toBe(true)
  await page.keyboard.type('cou')
  await expect.poll(() => standsOn(page)).toBe('coupon.ts')
  await page.keyboard.press('Enter')
  expect([await written(page), await chips(page)]).toEqual([
    '折扣不对，看 @coupon.ts ',
    ['@coupon.ts'],
  ])
  expect(await sent(page)).toEqual([])
  await page.keyboard.type('这里')
  await page.keyboard.press('Enter')
  await expect
    .poll(() => page.evaluate(() => window.lab.pointedAt()))
    .toEqual([['src/coupon.ts sha256:9']])
})

it('an input method at work in the list keeps every key, and what it wrote is looked for', async () => {
  const page = await opened()
  const method = await inputMethod(page)
  await method.write('kan', '看')
  await page.keyboard.type('@')
  await expect.poll(() => standsOn(page)).toBe('cart.ts')
  await method.compose('c')
  await method.press('ArrowDown')
  await method.press('Enter')
  await method.compose('co')
  await method.commit('cou')
  await expect.poll(() => standsOn(page)).toBe('coupon.ts')
  expect([await written(page), await sent(page)]).toEqual(['看@cou', []])
  await page.keyboard.press('Enter')
  expect(await chips(page)).toEqual(['@coupon.ts'])
})

it('Enter pressed before anything is found neither sends nor chooses', async () => {
  const page = await opened()
  await page.evaluate(() => window.lab.holdFinding())
  await page.keyboard.type('@cou')
  await page.keyboard.press('Enter')
  await page.evaluate(() => (Reflect.get(window, 'release') as () => void)())
  await expect.poll(() => standsOn(page)).toBe('coupon.ts')
  expect([await written(page), await sent(page)]).toEqual(['@cou', []])
})

it('an address and what is not chosen go as the words they are', async () => {
  const page = await opened()
  await page.keyboard.type('写给 user@example.com')
  expect(await rows(page)).toEqual([])
  await page.keyboard.type(' 抄送 @nobody')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Enter')
  await expect.poll(() => sent(page)).toEqual(['写给 user@example.com 抄送 @nobody'])
  expect(await page.evaluate(() => window.lab.pointedAt())).toEqual([[]])
})

it('goes into a directory and out again, and what was chosen there comes back with one undo', async () => {
  const page = await opened()
  await page.keyboard.type('@docs')
  await expect.poll(() => standsOn(page)).toBe('docs')
  await page.keyboard.press('Tab')
  await expect.poll(() => standsOn(page)).toBe('coupons.md')
  expect(await written(page)).toBe('@docs/')
  await page.keyboard.press('Backspace')
  await expect.poll(() => written(page)).toBe('@')
  await page.keyboard.type('docs')
  await expect.poll(() => standsOn(page)).toBe('docs')
  await page.keyboard.press('/')
  await expect.poll(() => standsOn(page)).toBe('coupons.md')
  await page.keyboard.press('Enter')
  expect(await chips(page)).toEqual(['@coupons.md'])
  await page.waitForTimeout(50)
  await page.keyboard.press(`${MOD}+z`)
  expect([await written(page), await chips(page)]).toEqual(['@docs/', []])
})

it('copied and put back here it is still one; elsewhere it is the words it shows', async () => {
  const page = await opened()
  await page.keyboard.type('看')
  await point(page)
  await page.keyboard.press(`${MOD}+a`)
  await page.keyboard.press(`${MOD}+c`)
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press(`${MOD}+v`)
  expect([await written(page), await chips(page)]).toEqual([
    `看 ${SHOWN} 看 ${SHOWN} `,
    [SHOWN, SHOWN],
  ])
  await page.evaluate(() => {
    const other = document.createElement('textarea')
    other.id = 'elsewhere'
    document.body.append(other)
  })
  await page.locator('#elsewhere').focus()
  await page.keyboard.press(`${MOD}+v`)
  expect(await page.locator('#elsewhere').inputValue()).toBe(`看 ${SHOWN} `)
})

it('cut from here it comes back as one', async () => {
  const page = await opened()
  await point(page)
  await page.keyboard.press(`${MOD}+a`)
  await page.keyboard.press(`${MOD}+x`)
  expect(await written(page)).toBe('')
  await page.keyboard.press(`${MOD}+v`)
  expect(await chips(page)).toEqual([SHOWN])
})

it('plain words of many lines come in as they are, and Shift+Enter starts a line', async () => {
  const page = await opened()
  await page.evaluate(() => navigator.clipboard.writeText('  第一行\r\n<b>二</b>\n\n    四'))
  await page.keyboard.press(`${MOD}+v`)
  await page.keyboard.press('Shift+Enter')
  await page.keyboard.type('五')
  await page.keyboard.press('Enter')
  await expect.poll(() => sent(page)).toEqual(['  第一行\n<b>二</b>\n\n    四\n五'])
})

it('the taken name of a command replaces what was typed, with the caret after it, and one undo gives it back', async () => {
  const page = await opened()
  await page.keyboard.type('/pl')
  await expect.poll(() => page.locator('[data-ghost]').getAttribute('data-ghost')).toBe('an <目标>')
  await page.keyboard.press('Tab')
  await page.keyboard.type('做完')
  expect(await written(page)).toBe('/plan 做完')
  await page.keyboard.press(`${MOD}+z`)
  await page.keyboard.press(`${MOD}+z`)
  expect(await written(page)).toBe('/pl')
})

it('a screen reader hears what is pointed at, and the field says what it is for while it is empty', async () => {
  const page = await opened()
  await expect.poll(() => box(page).getAttribute('aria-placeholder')).toBe('发消息给Agent')
  expect(await box(page).evaluate(field => field.textContent)).toBe('')
  await point(page)
  const heard = page.getByRole('img', { name: /^点名，cart\.ts 第 9 到 12 行，工作区 shop/ })
  expect(await heard.count()).toBe(1)
})

it('words of some thousand characters take each key within a frame', async () => {
  const page = await opened()
  await page.evaluate(text => window.lab.write(text), '折扣怎么算，说的是这一段。'.repeat(400))
  await point(page)
  const input = await page.context().newCDPSession(page)
  await input.send('Performance.enable')
  const busy = async () => {
    const { metrics } = await input.send('Performance.getMetrics')
    return metrics.find(({ name }) => name === 'TaskDuration')?.value ?? Number.NaN
  }
  const before = await busy()
  for (let typed = 0; typed < 50; typed += 1) await page.keyboard.press('a')
  expect(((await busy()) - before) * 1000).toBeLessThan(16 * 50)
})

it.runIf(shots !== undefined)('looks as it should, by day and by night', async () => {
  for (const theme of ['light', 'dark']) {
    const page = await stand.page({ theme }, 900)
    await page.screenshot({ path: `${String(shots)}/empty-${theme}.png` })
    await box(page).click()
    await page.keyboard.type('/plan 折扣不对，看')
    await point(page)
    await page.keyboard.type('这几行，再对照')
    await point(page, { ...CART, shown: '@docs', kind: 'directory', name: 'docs' })
    await page.screenshot({ path: `${String(shots)}/written-${theme}.png` })
    await page.keyboard.type('，还有 @')
    await page.getByRole('option').first().waitFor()
    await page.screenshot({ path: `${String(shots)}/finding-${theme}.png` })
    await page.keyboard.type('docs')
    await page.getByText('选它会挂上').waitFor()
    await page.screenshot({ path: `${String(shots)}/outside-${theme}.png` })
  }
})
