import { createRequire } from 'node:module'
import { mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
// OMNE: the checkout. LOOK_DIR: where the instance and these scripts leave things for each other.
const { OMNE, LOOK_DIR } = process.env
const store = join(OMNE, 'node_modules/.pnpm')
const browser = readdirSync(store).find(name => name.startsWith('playwright-core@'))
const require = createRequire(join(store, browser, 'node_modules/playwright-core/package.json'))
const { chromium } = require('playwright-core')
export const state = JSON.parse(readFileSync(join(LOOK_DIR, 'state.json'), 'utf8'))
export const shot = (page, name) => page.screenshot({ path: join(LOOK_DIR, 'shots', `${name}.png`) })
mkdirSync(join(LOOK_DIR, 'shots'), { recursive: true })
export async function start({ width = 1440, height = 900, dark = false } = {}) {
  const context = await chromium.launchPersistentContext(join(LOOK_DIR, 'profile'), {
    headless: true, channel: 'chrome', viewport: { width, height }, deviceScaleFactor: 2,
    colorScheme: dark ? 'dark' : 'light', args: ['--headless=new'],
  })
  const page = context.pages()[0] ?? await context.newPage()
  const said = []
  page.on('console', m => { if (['error', 'warning'].includes(m.type())) said.push(m.text()) })
  page.on('pageerror', e => said.push('pageerror ' + e.message))
  await page.goto(state.page)
  await page.waitForSelector('.shell-sidebar, input[name=loginIdentifier]')
  if (await page.locator('input[name=loginIdentifier]').count()) {
    const mode = page.getByRole('button', { name: '登录', exact: true })
    if (await mode.count()) await mode.first().click()
    await page.fill('input[name=loginIdentifier]', 'erin')
    await page.fill('input[name=credential]', 'erin-pw-release-tree-71f3')
    await page.click('button[type=submit]')
    await page.waitForSelector('.shell-sidebar')
  }
  return { context, page, said }
}
export async function computer(page, title) {
  const row = title === undefined ? page.locator('.omne-session-item').first() : page.locator('.omne-session-item', { hasText: title }).first()
  await row.click()
  await page.waitForTimeout(800)
  if (!(await page.locator('.omne-session-side[data-open=true], .omne-session-side[data-presentation=bubble]').count()))
    await page.getByRole('button', { name: 'Agent', exact: true }).last().click()
  await page.waitForTimeout(700)
  await page.locator('.omne-session-side-bar').getByText('电脑', { exact: true }).click()
  await page.waitForSelector('.computer-session')
}
