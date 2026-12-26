import { mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { identityProtocol } from '@omne-harness/identity-protocol'
import { tenantCodec } from '@omne-harness/legal-identity'
import { createClient, createHttpProtocolTransport } from '@omne-harness/sdk/core'
import { sessionProtocol } from '@omne-harness/session-protocol'
import type { Page } from '@playwright/test'
import { PASSWORD, signUp } from './desk.ts'
import { expect, REPLY, test } from './desktop.ts'
import { assetsOf, publish } from './tenant-publish.ts'

// A person picks the Agent definition of a new session on the row of 新建会话: one of the release, or one
// the tenant brought itself. The session made is of the one picked; with nothing picked it is the deployment's own,
// which the menu marks.
const SUMMARY = 'Writes one scene from a premise and says what it left open.'

/** A folder holding the definition a tenant brings: its name, its summary and one line of prompt. */
function sceneWriter(): string {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), 'scene-writer-')))
  writeFileSync(
    join(folder, 'AGENT.md'),
    `---\nname: scene-writer\ntype: master\nsummary: ${SUMMARY}\n---\nYou write one scene from the premise you are given.\n`,
  )
  return folder
}

/** A definition that keeps a tool resident which nothing the tenant has brings: no session can be made with it. */
function faxWriter(): string {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), 'fax-writer-')))
  writeFileSync(
    join(folder, 'AGENT.md'),
    `---\nname: fax-writer\ntype: master\nsummary: Sends what it writes by fax.\nreferences:\n  - { category: tool, name: Fax, resident: true }\n---\nYou write and send it by fax.\n`,
  )
  return folder
}

/** The definitions of the sessions this login has, in the order of their names. */
async function definitionsOf(origin: string, name: string): Promise<readonly string[]> {
  const identity = createClient(identityProtocol, createHttpProtocolTransport({ origin }))
  const issued = await identity['issue-login']({ loginIdentifier: name, credential: PASSWORD })
  if (issued.outcome !== 'succeeded') throw new Error(`issue-login: ${issued.outcome}`)
  const { loginProof, tenantId } = issued.body
  const tenant = tenantCodec.encode(tenantId)
  if (!tenant.ok) throw new Error('the tenant does not encode')
  const credentials = () => ({ proof: loginProof, tenant: tenant.value })
  const sessions = createClient(
    sessionProtocol,
    createHttpProtocolTransport({ origin, credentials }),
  )
  const listed = await sessions['list-sessions']({ tenant: tenantId, cursor: null })
  if (listed.outcome !== 'succeeded') throw new Error(`list-sessions: ${listed.outcome}`)
  return listed.body.sessions.map(session => session.definition ?? '').sort()
}

const picker = (page: Page) => page.getByRole('button', { name: '新会话的 Agent' })
const newRow = (page: Page) => page.locator('.omne-sessions-new-row')
const said = (page: Page) => newRow(page).locator('.omne-sessions-new-agent')
const option = (page: Page, name: string | RegExp) =>
  page.getByRole('menu').getByRole('menuitemradio', { name, exact: true })

test('新建会话时选 Agent：列出发行自带的与租户自己带来的，缺省的那一份标着默认；选了哪一份，建成的会话就是哪一份，选择记在这台设备上', async ({
  launchApp,
  server,
}) => {
  const { page } = await launchApp()
  const name = await signUp(page)
  const { tenant, assets } = await assetsOf(server, name)

  await test.step("the menu lists the definitions of the release, the deployment's own marked 默认 and checked; one the tenant has not brought is not there", async () => {
    await picker(page).click({ timeout: 30_000 })
    await expect(option(page, /^general-purpose/u)).toHaveAttribute('aria-checked', 'true')
    await expect(option(page, /^general-purpose/u)).toContainText('默认')
    await expect(option(page, /^coding/u)).toHaveAttribute('aria-checked', 'false')
    await expect(option(page, /^examiner/u)).toHaveCount(0)
    await expect(option(page, '默认')).toHaveCount(0)
    await expect(option(page, /^scene-writer/u)).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(picker(page)).toBeFocused()
  })

  await publish(assets, tenant, 'AgentDefinition', 'scene-writer', sceneWriter())

  await test.step('opened again, the menu shows the definition the tenant brought, its summary in the hint; picking it says its name on the row', async () => {
    await picker(page).click()
    await expect(option(page, /^scene-writer/u)).toHaveAttribute('title', SUMMARY, {
      timeout: 30_000,
    })
    await expect(option(page, /^scene-writer/u)).toHaveText('scene-writer')
    await option(page, /^scene-writer/u).click()
    await expect(said(page)).toHaveText('scene-writer')
  })

  await test.step('the session made is of the definition picked, and it answers', async () => {
    await page.getByRole('button', { name: '新建会话' }).click()
    await page.getByRole('combobox', { name: '输入消息' }).fill('say hello')
    await page.getByRole('button', { name: '发送' }).click()
    await expect(page.locator('.omne-message[data-role=assistant]')).toContainText(REPLY, {
      timeout: 60_000,
    })
    expect(await definitionsOf(server, name)).toEqual(['scene-writer'])
  })

  await test.step('the pick is kept on this device: the page read again still says it', async () => {
    await page.reload()
    await expect(said(page)).toHaveText('scene-writer', { timeout: 30_000 })
  })

  await test.step("picking the one marked 默认 again, the row says nothing and the next session is of the deployment's own definition", async () => {
    await picker(page).click()
    await expect(option(page, /^scene-writer/u)).toHaveAttribute('aria-checked', 'true')
    await option(page, /^general-purpose/u).click()
    await expect(said(page)).toHaveCount(0)
    await page.getByRole('button', { name: '新建会话' }).click()
    await expect
      .poll(() => definitionsOf(server, name), { timeout: 30_000 })
      .toEqual(['general-purpose', 'scene-writer'])
  })

  await publish(assets, tenant, 'AgentDefinition', 'fax-writer', faxWriter())

  await test.step('a definition no session can be made with is in the menu, not to be picked, saying why under its name', async () => {
    await picker(page).click()
    const row = option(page, /^fax-writer/u)
    await expect(row).toHaveAttribute('aria-disabled', 'true', { timeout: 30_000 })
    await expect(row).toContainText('用不了')
    await expect(row).toContainText('the resident tool Fax is not a tool of the trusted release')
    await page.screenshot({ path: test.info().outputPath('unusable-definition.png') })
    await row.click({ force: true })
    await expect(option(page, /^general-purpose/u)).toHaveAttribute('aria-checked', 'true')
    await page.keyboard.press('Escape')
    await expect(said(page)).toHaveCount(0)
  })
})
