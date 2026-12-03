import type { Page, TestInfo } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { readJsonText, writeJsonText } from '@omne-harness/json-text'
import { expect, test } from './desktop.ts'
import { signUp } from './desk.ts'
import { assetsOf } from './tenant-publish.ts'

test.use({ startupTimeoutMs: 90_000 })

async function openWeb(page: Page, info: TestInfo): Promise<void> {
  try {
    if (await page.getByRole('heading', { name: 'Web', exact: true }).isVisible()) return
    await page.locator('[data-asset-row="Web"]').click()
  } catch (error) {
    await page.screenshot({ path: info.outputPath('tools-page.png'), fullPage: true })
    await info.attach('tools-page-dom', { body: await page.content(), contentType: 'text/html' })
    throw error
  }
}

test('Web 选择随另一客户端发布更新，并可去精确的 Exa 资产填写密钥', async ({
  launchApp,
  server,
}, info) => {
  const { page } = await launchApp()
  const login = await signUp(page)
  const { tenant, assets } = await assetsOf(server, login)
  const tools = await assets['list-assets']({ tenant, category: 'tool', after: null, limit: 100 })
  await info.attach('tool-assets', { body: JSON.stringify(tools), contentType: 'application/json' })
  await page.getByRole('link', { name: '资产', exact: true }).click()
  await page.getByRole('tab', { name: '工具', exact: true }).click()
  await openWeb(page, info)
  const choice = page.getByRole('combobox', { name: '搜索引擎', exact: true })
  try {
    await expect(choice).toBeEnabled({ timeout: 30_000 })
  } catch (error) {
    await page.screenshot({ path: info.outputPath('selector-missing.png'), fullPage: true })
    await info.attach('web-settings-dom', { body: await page.content(), contentType: 'text/html' })
    throw error
  }
  await expect(choice).toContainText('官方 Exa（默认）')
  await expect(page.getByRole('textbox')).toHaveCount(0)
  for (const name of ['SearchA', 'SearchB']) {
    const body = readJsonText(
      JSON.stringify({
        engine: 'searxng',
        protocolVersion: 1,
        target: `https://${name.toLowerCase()}.example/search`,
        options: { language: 'zh-CN', safeSearch: 1, categories: ['general'] },
        credentials: [],
      }),
      {
        maxBytes: 16384,
        maxDepth: 16,
        maxItems: 100,
        maxMembers: 100,
        maxStringLength: 8192,
        maxNumberLength: 32,
      },
    )
    if (body.kind !== 'ok') throw new Error('fixture body did not parse')
    const published = await assets['create-asset']({
      tenant,
      operation: randomUUID(),
      category: 'web-search',
      name,
      body: body.value,
    })
    expect(published.outcome).toBe('succeeded')
    await info.attach(`published-${name}`, {
      body: JSON.stringify(published),
      contentType: 'application/json',
    })
  }
  const searchAssets = await assets['list-assets']({
    tenant,
    category: 'web-search',
    after: null,
    limit: 100,
  })
  await info.attach('search-assets-after-publish', {
    body: JSON.stringify(searchAssets),
    contentType: 'application/json',
  })
  await choice.click()
  try {
    await expect(page.getByRole('option', { name: 'SearchA', exact: true })).toBeVisible({
      timeout: 30_000,
    })
  } catch (error) {
    await page.screenshot({ path: info.outputPath('search-options-missing.png'), fullPage: true })
    await info.attach('search-options-dom', {
      body: await page.content(),
      contentType: 'text/html',
    })
    throw error
  }
  await expect(page.getByRole('option', { name: 'SearchB', exact: true })).toBeVisible()
  for (const name of ['Jina', 'DeepSeek', 'Kimi-Basic', 'Kimi-Pro'])
    await expect(page.getByRole('option', { name, exact: true })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(choice).toContainText('官方 Exa（默认）')
  await page.getByRole('button', { name: '打开Exa资产设置', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Exa', exact: true })).toBeVisible()
  await expect(page.locator('input[type="password"]')).toHaveCount(1)
  const options = page.getByRole('textbox', { name: /原生搜索选项：JSON$/ })
  await options.fill('{"type":"deep","highlightChars":321}')
  await options
    .locator('xpath=ancestor::li[1]')
    .getByRole('button', { name: '设置', exact: true })
    .click()
  await expect(options.locator('xpath=ancestor::li[1]').getByRole('status')).toContainText('已保存')
  const readOptions = () =>
    assets['describe-setting']({
      tenant,
      owner: { kind: 'asset', category: 'web-search', name: 'Exa' },
      item: 'options',
    })
  let savedOptions = await readOptions()
  const optionsReads: unknown[] = [savedOptions]
  try {
    await expect
      .poll(
        async () => {
          if (savedOptions.outcome === 'succeeded') return savedOptions.outcome
          savedOptions = await readOptions()
          optionsReads.push(savedOptions)
          return savedOptions.outcome
        },
        { timeout: 30_000 },
      )
      .toBe('succeeded')
  } finally {
    await info.attach('exa-options-readback', {
      body: JSON.stringify(optionsReads),
      contentType: 'application/json',
    })
  }
  if (savedOptions.outcome !== 'succeeded' || savedOptions.body.item.kind !== 'ordinary')
    throw new Error('ordinary Exa options not readable')
  const effectiveOptions = savedOptions.body.item.effective.value
  if (effectiveOptions.kind !== 'set') throw new Error('Exa options not set after save')
  expect(JSON.parse(writeJsonText(effectiveOptions.value))).toEqual({
    type: 'deep',
    highlightChars: 321,
  })
  await page.getByRole('tab', { name: '工具', exact: true }).click()
  await openWeb(page, info)
  await page.getByRole('button', { name: '打开Exa资产设置', exact: true }).click()
  try {
    await expect(options).toBeVisible()
    await expect
      .poll(async () => JSON.parse(await options.inputValue()))
      .toEqual({ type: 'deep', highlightChars: 321 })
  } catch (error) {
    await page.screenshot({ path: info.outputPath('options-readback-missing.png'), fullPage: true })
    await info.attach('options-readback-dom', {
      body: await page.content(),
      contentType: 'text/html',
    })
    throw error
  }

  await page.screenshot({ path: info.outputPath('exa-asset-settings.png'), fullPage: true })
  await page.getByRole('tab', { name: '工具', exact: true }).click()
  await openWeb(page, info)
  await choice.click()
  try {
    await expect(page.getByRole('option', { name: /^SearchA/ })).toBeEnabled()
    await page.getByRole('option', { name: 'SearchA', exact: true }).click()
  } catch (error) {
    await page.screenshot({ path: info.outputPath('selection-menu-failure.png'), fullPage: true })
    await info.attach('selection-menu-dom', {
      body: await page.content(),
      contentType: 'text/html',
    })
    await info.attach('selection-menu-assets', {
      body: JSON.stringify(
        await assets['list-assets']({ tenant, category: 'web-search', after: null, limit: 100 }),
      ),
      contentType: 'application/json',
    })
    throw error
  }
  await choice
    .locator('xpath=ancestor::li[1]')
    .getByRole('button', { name: '设置', exact: true })
    .click()
  await expect(choice.locator('xpath=ancestor::li[1]').getByRole('status')).toContainText('已保存')
  await page.getByRole('tab', { name: '搜索引擎', exact: true }).click()
  await page.getByRole('tab', { name: '工具', exact: true }).click()
  await openWeb(page, info)
  await expect(choice).toContainText('SearchA')
  const listed = await assets['list-assets']({
    tenant,
    category: 'web-search',
    after: null,
    limit: 100,
  })
  expect(listed.outcome).toBe('succeeded')
  if (listed.outcome !== 'succeeded') throw new Error('list failed')
  const selected = listed.body.items.find(row => row.name === 'SearchA')
  if (selected === undefined) throw new Error('selected asset missing')
  expect(
    (
      await assets['set-asset-enabled']({
        tenant,
        operation: randomUUID(),
        holding: selected.holding,
        enabled: false,
      })
    ).outcome,
  ).toBe('succeeded')
  await expect(page.getByText('原选择已不可用，尚未改选其他搜索引擎。')).toBeVisible()
  await expect(choice).toContainText('SearchA')
  await expect(choice).toBeEnabled()
  await expect(page.getByText('原选择已不可用，尚未改选其他搜索引擎。')).toBeVisible()
  await page.screenshot({ path: info.outputPath('selection-disabled.png'), fullPage: true })
})
