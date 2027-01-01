import { signUp } from './desk.ts'
import { expect, test } from './desktop.ts'
import { assetsOf, publish } from './tenant-publish.ts'

test('the settings of the endpoints a plugin brought are on its own page, each saying which endpoint it is of, and not on the settings page', async ({
  launchApp,
  server,
}) => {
  const { page } = await launchApp()
  const { tenant, assets } = await assetsOf(server, await signUp(page))
  await publish(assets, tenant, 'plugin', 'two-shops')
  const view = page.getByRole('region', { name: 'two-shops' })

  await test.step('its own page has them, told apart by the endpoint', async () => {
    await page.getByRole('link', { name: '资产' }).click()
    await page.getByRole('tab', { name: '插件' }).click()
    await page
      .getByRole('button', { name: /two-shops/u })
      .first()
      .click()
    for (const title of ['连接目标', '连接超时', '程序调用'])
      for (const shop of ['tea', 'cake'])
        await expect(view.getByText(`${shop}：${title}`, { exact: true })).toBeVisible({
          timeout: 30_000,
        })
  })

  await test.step('the settings page has those of the domains and none of them', async () => {
    await page.getByRole('link', { name: '设置', exact: true }).click()
    const settings = page.locator('section[data-page=settings]')
    await expect(settings.getByRole('heading', { name: '日历与时区' })).toBeVisible({
      timeout: 30_000,
    })
    await expect(settings.getByText('连接目标')).toHaveCount(0)
    await expect(settings.getByRole('heading', { name: '连接', exact: true })).toHaveCount(0)
  })
})
