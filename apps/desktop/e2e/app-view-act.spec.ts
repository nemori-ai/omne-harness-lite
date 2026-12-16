import { interfaceProtocol } from '@omne-harness/interface-protocol'
import { tenantCodec } from '@omne-harness/legal-identity'
import { signUp } from './desk.ts'
import { expect, test } from './desktop.ts'
import { assetsOf, publish } from './tenant-publish.ts'

test.use({ serverProfile: 'single' })

test('界面试用与客户端故障读回（C207, C209, IV-8, IV-9, IV-10）：在租户自己的 Plugin 页里输入、按键与点击，服务端与人随后看到的页面都真多了两本书；点宿主或仅改过样式的部位整批拒 not-yours 且零步执行；未画部位拒 not-drawn；主窗口不动；渲染抛出回退与事件抛出均经 OmneExtensions show 读回', async ({
  launchApp,
  server,
}) => {
  const { page } = await launchApp()
  const name = await signUp(page)
  const { tenant, assets } = await assetsOf(server, name)
  await publish(assets, tenant, 'plugin', 'reading-shelf')
  const navEntry = page.locator('a[data-page="reading-shelf"]')
  await expect(navEntry).toBeVisible({ timeout: 60_000 })

  await page.getByRole('button', { name: '新建会话' }).click()
  const box = page.getByRole('textbox', { name: '输入消息' })
  await box.fill('主窗口正在写的一句话')
  const seenWindow = () =>
    page.evaluate(`(() => {
      const shown = document.querySelector('section.shell-page:not([hidden])')
      const active = document.activeElement
      const input = document.querySelector('textarea')
      const kept = Object.keys(localStorage).sort().map(key => [key, localStorage.getItem(key)])
      return {
        page: shown?.getAttribute('data-page') ?? null,
        focus: active === null ? null : active.tagName + ':' + (active.getAttribute('aria-label') ?? ''),
        text: input?.value ?? null,
        kept,
      }
    })()`)
  await expect
    .poll(async () => JSON.stringify(await seenWindow()), { timeout: 30_000 })
    .toContain('\\"up\\":false')
  const before = await seenWindow()

  const actViaClient = (asked: unknown): Promise<Record<string, unknown>> =>
    page.evaluate(`(async () => {
      const response = await fetch('/device/view', { method: 'POST', body: ${JSON.stringify(JSON.stringify(asked))} })
      const told = await response.json()
      if (typeof told.png !== 'string') return { reason: told.reason, tryout: told.tryout, parts: told.parts }
      return {
        width: String(told.width),
        height: String(told.height),
        png: told.png,
        structure: told.structure,
        threw: told.threw,
      }
    })()`)

  // Verify protocol wire codec accepts the revision-3 frame & results cleanly too
  const mode = {
    theme: 'light' as const,
    size: 'medium' as const,
    look: { kind: 'built-in' as const },
    width: 960,
    height: 640,
  }
  const addTwo = [
    { do: 'type' as const, part: 'reading-shelf.input', text: '沙丘' },
    { do: 'click' as const, part: 'reading-shelf.add' },
    { do: 'type' as const, part: 'reading-shelf.input', text: '三体' },
    { do: 'key' as const, part: 'reading-shelf.input', key: 'Enter' },
  ]
  const wireFrame = interfaceProtocol.observations['observe-requests'].frame.write(
    { request: 'req-e2e-1', page: 'reading-shelf', mode, steps: addTwo },
    {
      maxBytes: 65_536,
      maxDepth: 16,
      maxItems: 256,
      maxMembers: 64,
      maxStringLength: 4096,
      maxNumberLength: 32,
    },
  )
  expect(wireFrame.ok).toBe(true)

  const encodedTenant = tenantCodec.encode(tenant)
  if (!encodedTenant.ok) throw new Error('the tenant does not encode')
  const baseAsked = {
    tenant: encodedTenant.value,
    page: 'reading-shelf',
    ...mode,
  }

  // 1. Add two books via type + click and type + Enter key inside the tenant plugin's own page.
  const done = (await actViaClient({ ...baseAsked, steps: addTwo })) as {
    png?: string
    structure?: { parts: { part: string; text: string }[] }
  }
  expect(typeof done.png, JSON.stringify(done)).toBe('string')
  const listPart = done.structure?.parts.find(each => each.part === 'reading-shelf.list')
  expect(listPart?.text).toContain('沙丘')
  expect(listPart?.text).toContain('三体')

  // 2. Batch atomicity & not-yours: step 1 & 2 target the plugin, step 3 targets a shell part restyled by this plugin.
  const refusedShell = await actViaClient({
    ...baseAsked,
    steps: [
      { do: 'type', part: 'reading-shelf.input', text: '不该被加进去的书' },
      { do: 'click', part: 'reading-shelf.add' },
      { do: 'click', part: 'shell.sidebar.appearance' },
    ],
  })
  expect(refusedShell).toEqual({ reason: 'unsupported', tryout: 'not-yours' })

  // 3. Absent part refuses with not-drawn and lists the parts drawn now.
  const refusedMissing = await actViaClient({
    ...baseAsked,
    steps: [{ do: 'click', part: 'reading-shelf.nonexistent' }],
  })
  expect(refusedMissing).toMatchObject({ reason: 'unsupported', tryout: 'not-drawn' })
  expect(refusedMissing['parts']).toContain('reading-shelf.list')

  // 4. Event handler throwing inside the plugin part reports the thrown message.
  const boom = await actViaClient({
    ...baseAsked,
    steps: [{ do: 'click', part: 'reading-shelf.boom' }],
  })
  expect(typeof boom['png']).toBe('string')
  expect(String(boom['threw'] ?? '')).toContain('shelf handler exploded')

  // 5. The person's main window did not change page, focus, typed text or localStorage (IV-10).
  expect(await seenWindow()).toEqual(before)

  // 6. When the person now opens the reading-shelf page in their window, the two books added by tryout are really there, and the refused third book is not.
  await navEntry.click()
  await expect(page.locator('[data-omne-part="reading-shelf.list"]')).toContainText('沙丘', {
    timeout: 30_000,
  })
  await expect(page.locator('[data-omne-part="reading-shelf.list"]')).toContainText('三体')
  await expect(page.locator('[data-omne-part="reading-shelf.list"]')).not.toContainText(
    '不该被加进去的书',
  )

  // 7. C207: The sidebar icon render threw and fell back to the built-in icon (navEntry is still visible and clickable!),
  //    and clicking the plugin's boom button in the main window throws inside an event handler;
  //    both the draw failure and the event failure are reported to the server and read back via OmneExtensions show!
  await page.locator('[data-omne-part="reading-shelf.boom"]').click()
  await page.waitForTimeout(500)

  await page.getByRole('button', { name: '新建会话' }).click()
  const probeBox = page.getByRole('textbox', { name: '输入消息' })
  await probeBox.fill('show-extension:reading-shelf')
  await probeBox.press('Enter')
  await expect(page.locator('main')).toContainText('went wrong:', { timeout: 30_000 })
  await expect(page.locator('main')).toContainText('shelf icon render exploded')
  await expect(page.locator('main')).toContainText('shelf handler exploded')
})
