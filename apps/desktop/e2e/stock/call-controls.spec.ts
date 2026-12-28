import { expect, test } from '@playwright/test'
import { say } from '../workspace-side.ts'
import { calling, pageStand, saying, unaskedSession } from './in-page.ts'

const LONG = 'sleep 90; echo late'
let stand: Awaited<ReturnType<typeof pageStand>>

test.beforeAll(async () => {
  stand = await pageStand(({ model, said }) => {
    const last = said.at(-1)
    return last?.from === 'person' && last.text.includes('跑')
      ? calling(model, `call_${String(said.length)}`, 'Shell', {
          command: 'execute',
          intent: '等一个慢的命令',
          params: { script: LONG },
        })
      : saying(model, '知道了。')
  })
})
test.afterAll(() => stand?.stop())

test('一次在等的调用：在它那一行上转到后台、停掉，都落到这一次上', async () => {
  const { page, context } = await stand.signedIn('call-controls')
  await page.getByRole('button', { name: '新建会话' }).click()
  await expect(page.getByRole('combobox', { name: '输入消息' })).toBeEnabled({ timeout: 60_000 })
  const { clients, tenant } = await stand.clientsOf(context)
  const session = await unaskedSession(clients, tenant)
  const background = async () => {
    const read = await clients.session['list-background-calls']({ tenant, session })
    return read.outcome === 'succeeded' ? read.body.calls.map(({ status }) => status) : read.outcome
  }
  const answers = page.locator('.omne-message[data-role=assistant]')
  const press = async (item: string) => {
    await page.getByRole('button', { name: '这个调用' }).last().click({ timeout: 60_000 })
    await page.getByRole('menuitem', { name: item }).click()
  }

  await test.step('转到后台：这一轮接着走，它在后台跑着', async () => {
    await say(page, '跑一个慢的')
    await press('转到后台')
    await expect(answers.last()).toContainText('知道了。', { timeout: 30_000 })
    await expect(page.getByText(/没有转到后台/u)).toHaveCount(0)
    expect(await background()).toEqual(['running'])
  })

  await test.step('停掉：这一轮接着走，后台没有多一个', async () => {
    const before = await answers.count()
    await say(page, '再跑一个慢的')
    await press('停掉这个调用')
    await expect(answers.nth(before)).toBeVisible({ timeout: 30_000 })
    await expect(answers.last()).toContainText('知道了。', { timeout: 30_000 })
    await expect(page.getByText(/没有停掉这个调用/u)).toHaveCount(0)
    expect(await background()).toHaveLength(1)
  })
})
