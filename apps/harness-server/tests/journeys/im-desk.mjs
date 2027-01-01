// The company IM with nothing of Slack: a stand-in, a server that reaches it, and the desktop app on that server.
// usage: OPENROUTER_API_KEY=… node im-desk.mjs <run directory> [walk]
// It stays until Ctrl-C, then stops what it started. `walk` does what the person would do, with pictures, and leaves.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { KEYS, startSlack } from '../../../../packages/im/im-slack/tests/stand-in/slack.ts'
import { expect, openDesk, signIn } from './desk.mjs'
import { labUp } from './lab.mjs'
import { deployment, sleep } from './lib.mjs'

// The key comes from the environment, and leaves it before anything is spawned.
const key = process.env.OPENROUTER_API_KEY ?? ''
delete process.env.OPENROUTER_API_KEY
const [given, mode] = process.argv.slice(2)
if (given === undefined || key === '') {
  console.error('usage: OPENROUTER_API_KEY=… node im-desk.mjs <run directory> [walk]')
  process.exit(2)
}
const dir = resolve(given)
mkdirSync(dir, { recursive: true })
const d = deployment(dir)
const slack = await startSlack()
let desk

async function ends(code) {
  await desk?.close().catch(() => undefined)
  const { gone, pid } = await d.down()
  if (!gone) d.forceStop(pid)
  await slack.close()
  process.exit(code)
}

/** What the model calls of this run cost, as the usage page would tell. */
async function spent() {
  const { createClient, createHttpProtocolTransport } =
    await import('../../../../packages/access/sdk/dist/core/index.js')
  const { usageProtocol } = await import('../../../../packages/usage/usage-protocol/dist/index.js')
  const { tenantCodec } = await import('../../../../packages/common/legal-identity/dist/index.js')
  const login = JSON.parse(d.read('omne-home/login.json'))
  const transport = createHttpProtocolTransport({
    origin: d.origin(),
    credentials: () => ({ proof: login.loginProof, tenant: login.tenantId }),
  })
  const { parseInstant } = await import('../../../../packages/common/utc-instant/dist/index.js')
  const now = Date.now()
  const at = ms => parseInstant(new Date(ms).toISOString()).value
  const asked = await createClient(usageProtocol, transport)['query-usage']({
    tenant: tenantCodec.parse(login.tenantId).value,
    scope: { kind: 'tenant' },
    range: { from: at(now - 86_400_000), to: at(now + 60_000) },
    zone: 'UTC',
    bucket: 'none',
    groupBy: [],
  })
  return JSON.stringify(asked).match(/"cost":\{"sums":\[[^\]]*\]/u)?.[0] ?? asked.outcome
}

/** What the person does by hand, once: links the IM, sends the agent to ask, lets the words go, answers as the colleague. */
async function walk({ page, shot }) {
  const colleague = (what, args = {}) =>
    fetch(`${slack.url}/play/act`, {
      method: 'POST',
      body: JSON.stringify({ as: 'xiaoli', what, ...args }),
    }).then(answer => answer.json())
  const inDirect = async () =>
    (await colleague('rooms')).find(({ name }) => name === '跟助理的私聊')?.messages ?? []
  const nav = page.getByRole('link', { name: 'IM', exact: true })
  const main = page.getByRole('main')
  const both = async label => {
    await page.emulateMedia({ colorScheme: 'light' })
    await shot(label)
    await page.emulateMedia({ colorScheme: 'dark' })
    await shot(`${label}-dark`)
    await page.emulateMedia({ colorScheme: 'light' })
  }
  const fills = async (label, value) => {
    const field = page.getByRole('textbox', { name: label }).or(page.getByLabel(label)).first()
    await field.fill(value)
    await field.press('Enter')
    await sleep(1_500)
  }
  await nav.click()
  await expect(page.getByRole('button', { name: '接上 Slack' })).toBeVisible()
  await both('im-empty')
  await page.getByRole('button', { name: '接上 Slack' }).click()
  await expect(page.getByLabel(/应用级密钥/u).first()).toBeVisible({ timeout: 30_000 })
  await shot('fill-in')
  await fills(/怎么称呼你/u, '王宁')
  await fills(/应用级密钥/u, KEYS.appToken)
  await fills(/机器人密钥/u, 'xoxb-wrong')
  await nav.click()
  await expect(page.getByText(/不认「机器人密钥」，请核对后重填/u)).toBeVisible({ timeout: 30_000 })
  await both('wrong-key')
  await page.getByRole('button', { name: '填 Slack 要的几样' }).click()
  await fills(/机器人密钥/u, KEYS.botToken)
  await nav.click()
  await expect(page.getByText(/助理在那边叫/u)).toBeVisible({ timeout: 30_000 })
  await shot('linked')

  await page.getByRole('button', { name: '新建会话' }).click()
  const says = page.getByRole('combobox', { name: '输入消息' })
  await says.fill('帮我问下小李，华东区退货的数什么时候能给？')
  await says.press('Enter')
  const lets = page.getByRole('button', { name: '本次放行' })
  // A new session asks nobody of the first word; every word after it is asked of the person, whatever the mode.
  await expect.poll(async () => (await inDirect()).length, { timeout: 300_000 }).toBe(1)
  await shot('sent')

  const [asked] = await inDirect()
  d.record(`  - 小李看到的：${asked.text}`)
  const { id: channel } = (await colleague('rooms')).find(({ name }) => name === '跟助理的私聊')
  await colleague('say', {
    channel,
    text: '周四下班前。对了，要不要把仓里还没点完的也算进去？',
  })
  // It brings the question back instead of deciding it; the person says what to answer.
  await expect(page.getByText(/周四下班前/u).first()).toBeVisible({ timeout: 300_000 })
  await shot('came-back')
  await says.fill('不算，先按点完的给就行，谢谢他。')
  await says.press('Enter')
  await expect(lets).toBeVisible({ timeout: 300_000 })
  await both('card-next')
  d.record(`  - 接着回的那张卡：${(await main.innerText()).slice(-1_500)}`)
  if ((await inDirect()).length !== 2)
    throw new Error('something was said before the person let it')
  await lets.click()
  await expect.poll(async () => (await inDirect()).length, { timeout: 60_000 }).toBe(3)
  await sleep(15_000)
  await shot('answered')

  await nav.click()
  const talks = page.locator('.im-page')
  await talks.getByRole('button', { name: '说了什么' }).click()
  await expect(talks.getByText(/周四下班前/u).first()).toBeVisible({ timeout: 30_000 })
  await both('exchange')
  await page.getByRole('button', { name: /^接手/u }).click()
  await expect(page.getByRole('button', { name: /^交还/u })).toBeVisible({ timeout: 30_000 })
  await colleague('say', { channel, text: '那我先按不算的给你' })
  await expect(page.getByText('有新话')).toBeVisible({ timeout: 30_000 })
  await both('taken')
  await page.getByRole('button', { name: /^交还/u }).click()
  await expect(page.getByRole('button', { name: /^接手/u })).toBeVisible({ timeout: 30_000 })
  await page.getByRole('button', { name: /^去和 小李/u }).click()
  const replies = page.locator('.omne-message[data-role=assistant]')
  await expect.poll(() => replies.count(), { timeout: 300_000 }).toBeGreaterThan(3)
  await sleep(10_000)
  await shot('handed-back')
  d.record(
    `  - 私聊里一共：${JSON.stringify((await inDirect()).map(({ who, text }) => [who, text]))}`,
  )
}

process.once('SIGINT', () => void ends(0))
try {
  await labUp(d, { key, args: ['--slack-api', slack.apiUrl] })
  desk = await openDesk(d)
  await signIn(d, desk.page)
  const told = {
    扮同事: `${slack.url}/play`,
    应用: d.origin(),
    两把假密钥: KEYS,
    重新登录用: d.file('person.credential'),
  }
  writeFileSync(join(dir, 'im-desk.json'), JSON.stringify(told, null, 2))
  console.log(JSON.stringify(told, null, 2))
  if (mode === 'walk') {
    await walk(desk)
    d.step(`花费：${JSON.stringify(await spent())}`)
    await ends(0)
  }
  console.log('都起来了。在应用里点「IM」接上，在「扮同事」那一页说话；按 Ctrl-C 一起停掉。')
} catch (failure) {
  console.error(failure)
  await desk?.shot('failed').catch(() => undefined)
  await ends(1)
}
