import { signUp } from './desk.ts'
import { expect, test } from './desktop.ts'
import { assetsOf, publish } from './tenant-publish.ts'

// C36: the page of one plugin in the assets is its home. What it brought is listed by where it works; its
// permission is changed here; the tool it brought is in the tools only to see, with a way back; it is disabled
// whole, after what goes with it is listed.
test('a plugin has its own page in the assets: what it brought, its permission, the brought tool only seen with a way back, and disabling it whole', async ({
  launchApp,
  server,
}) => {
  const { page } = await launchApp()
  const name = await signUp(page)
  const { tenant, assets } = await assetsOf(server, name)
  await publish(assets, tenant, 'plugin', 'tool-kit')
  const view = page.getByRole('region', { name: 'tool-kit' })

  await test.step('the plugin tab lists it; its page tells what it brought by where it works', async () => {
    await page.getByRole('link', { name: '资产' }).click()
    await page.getByRole('tab', { name: '插件' }).click()
    await page
      .getByRole('button', { name: /tool-kit/u })
      .first()
      .click()
    await expect(view.getByRole('heading', { name: '它带来了什么' })).toBeVisible()
    await expect(view.getByRole('heading', { name: '给 agent 用的' })).toBeVisible({
      timeout: 30_000,
    })
    await expect(view.getByText(/「wordcount」/u).first()).toBeVisible()
    await expect(view.getByRole('heading', { name: '在服务端' })).toBeVisible()
    await expect(view.getByText(/「kit__」/u).first()).toBeVisible()
  })

  await test.step('its permission is set here', async () => {
    await expect(view.getByRole('heading', { name: '设置与权限' })).toBeVisible()
    await expect(view.getByText('调用这份插件的工具').first()).toBeVisible({ timeout: 30_000 })
    await expect(view.getByText(/有 2 项每次先问你。/u)).toBeVisible({ timeout: 30_000 })
  })

  await test.step('the tool it brought is in the tools only to see, and the way back opens this page', async () => {
    await view
      .getByRole('button', { name: /里看/u })
      .first()
      .click()
    const card = page.getByRole('region', { name: 'wordcount' })
    await expect(card).toContainText('来自 插件「tool-kit」', { timeout: 30_000 })
    await expect(card).toContainText('一起启用、禁用与移除，它的设置也在那一份里')
    await expect(card.getByRole('switch')).toHaveCount(0)
    await card.getByRole('button', { name: '去 插件「tool-kit」' }).click()
    await expect(view.getByRole('heading', { name: '它带来了什么' })).toBeVisible({
      timeout: 30_000,
    })
  })

  await test.step('disabling lists what goes with it first, then disables it whole', async () => {
    await view.getByRole('switch').click()
    const panel = page.getByRole('dialog')
    await expect(panel).toContainText('禁用「tool-kit」会一起收回这些')
    await expect(panel).toContainText('wordcount')
    await expect(panel).toContainText('kit__')
    await panel.getByRole('button', { name: '禁用整份' }).click()
    await expect(view.getByRole('switch')).not.toBeChecked({ timeout: 30_000 })
    await expect(view.getByText('已禁用')).toHaveCount(0)
    await expect(view.getByText(/「wordcount」/u).first()).toBeVisible()
    await expect(view.getByText('没有生效')).toHaveCount(0)
  })

  await test.step('enabling one that brings code tells what code it installs first, then enables it whole (C307)', async () => {
    await view.getByRole('switch').click()
    const panel = page.getByRole('dialog')
    await expect(panel).toContainText('启用「tool-kit」会装上会运行的代码')
    await expect(panel).toContainText('「kit__」：在服务端跑')
    await expect(panel.getByRole('checkbox', { name: '让它直接用这些，不逐次问我' })).toBeChecked()
    await expect(panel.getByRole('list', { name: '直接用' })).toContainText('调用这份插件的工具')
    await expect(panel.getByRole('list', { name: '直接用' })).toContainText('把字数告诉别人')
    await panel.getByRole('button', { name: '启用整份' }).click()
    await expect(view.getByRole('switch')).toBeChecked({ timeout: 30_000 })
  })

  await test.step('the one yes set each gate not to ask, and the server holds it for the tenant', async () => {
    await expect(view.getByRole('button', { name: '自动', pressed: true })).toHaveCount(2, {
      timeout: 90_000,
    })
    const held = async () => {
      const listed = await assets['list-settings']({
        tenant,
        scope: { kind: 'asset' },
        after: null,
        limit: 100,
      })
      if (listed.outcome !== 'succeeded') return listed.outcome
      return listed.body.items.flatMap(view =>
        view.kind === 'permission' && view.owner.kind === 'asset' && view.owner.name === 'tool-kit'
          ? [[view.declaration.title, view.own]]
          : [],
      )
    }
    await expect.poll(held, { timeout: 60_000 }).toEqual([
      [expect.stringContaining('调用这份插件的工具'), 'auto'],
      ['把字数告诉别人', 'auto'],
    ])
  })
})
