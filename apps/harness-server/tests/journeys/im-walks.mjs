import { KEYS } from '../../../../packages/im/im-slack/tests/stand-in/slack.ts'
import { expect } from './desk.mjs'
import { sleep } from './lib.mjs'

/** The hands of the person in the application and of whoever they play on Slack. */
export function handsOf({ page, shot, slack }) {
  const as =
    who =>
    (what, args = {}) =>
      fetch(`${slack.url}/play/act`, {
        method: 'POST',
        body: JSON.stringify({ as: who, what, ...args }),
      }).then(answer => answer.json())
  const roomOf = async (who, name = '跟助理的私聊') =>
    (await as(who)('rooms')).find(room => room.name === name)
  const nav = page.getByRole('link', { name: 'IM', exact: true })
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
  const says = async text => {
    const field = page.getByRole('combobox', { name: '输入消息' })
    await field.fill(text)
    await field.press('Enter')
  }
  return { as, roomOf, nav, both, fills, says }
}

/** Links the IM, with one key wrong at first. */
export async function connects({ page, shot }, { nav, both, fills }) {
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
}

/** The person binds their own account with a code they send to the assistant; answers their private talk with it. */
export async function binds({ page, shot }, { as, both }) {
  const me = as('me')
  await expect(page.getByRole('button', { name: '绑定', exact: true })).toBeVisible()
  await both('not-bound')
  await page.getByRole('button', { name: '绑定', exact: true }).click()
  const code = await page.locator('.im-code code').innerText()
  await shot('code')
  const mine = await me('dm')
  await me('say', { channel: mine, text: code })
  await expect(page.getByRole('button', { name: '解绑', exact: true })).toBeVisible({
    timeout: 30_000,
  })
  await both('bound')
  return mine
}

/** Links the IM, sends the agent to ask, lets the words go, answers as the colleague. */
export async function ask(run) {
  const { page, shot, d } = run
  const { as, roomOf, nav, both, says } = handsOf(run)
  const colleague = as('xiaoli')
  const inDirect = async () => (await roomOf('xiaoli'))?.messages ?? []
  const main = page.getByRole('main')
  await connects(run, handsOf(run))

  await page.getByRole('button', { name: '新建会话' }).click()
  await says('帮我问下小李，华东区退货的数什么时候能给？')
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
  await says('不算，先按点完的给就行，谢谢他。')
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

/** The person binds their own account, lets a word go with one press in private, takes a talk over by speaking in it, and takes the account off. */
export async function nod(run) {
  const { page, shot, slack, d } = run
  const hands = handsOf(run)
  const { as, roomOf, nav, both, says } = hands
  const [me, li] = [as('me'), as('xiaoli')]
  await connects(run, hands)
  const mine = await binds(run, hands)
  d.step('绑上了：码私聊发给助理，页面随即认得')

  const openCard = async () =>
    (await roomOf('me')).messages.findLast(({ blocks }) =>
      blocks?.some(({ type }) => type === 'actions'),
    )
  const buttonOf = (card, label) =>
    card.blocks.flatMap(({ elements = [] }) => elements).find(({ text }) => text.text === label)
      .action_id
  const waitsFor = async what => {
    await expect.poll(async () => (await openCard())?.ts, { timeout: 300_000 }).toBeTruthy()
    const card = await openCard()
    d.record(`  - ${what}：${card.text}`)
    return card
  }

  await page.getByRole('button', { name: '新建会话' }).click()
  await says('去 #huadong 群里点名问一下小李，华东区退货的数什么时候能给？')
  const inGroup = async () => (await roomOf('xiaoli', '#huadong')).messages
  const ours = async () => (await inGroup()).filter(({ who }) => who === '助理')
  await expect.poll(async () => (await ours()).length, { timeout: 300_000 }).toBe(1)
  const { id: channel } = await roomOf('xiaoli', '#huadong')
  const [{ ts: thread }] = await ours()
  await li('say', { channel, thread, text: '周四下班前。还没点完的要不要也算进去？' })
  await expect(page.getByText(/周四下班前/u).first()).toBeVisible({ timeout: 300_000 })
  await sleep(20_000)
  const before = await openCard()
  if (before === undefined) await says('不算，先按点完的给就行，你回他一句，谢谢他。')
  const card = await waitsFor('私聊里的卡')
  await shot('card-in-app')
  if (
    !card.blocks.some(({ text }) => text?.text.includes('小李') || text?.text.includes('huadong'))
  )
    throw new Error('the card does not say whom it goes to')

  // Nobody else gets at a private talk; a press of somebody else is made as the platform would tell of it.
  const pressedBy = await fetch(`${slack.url}/stand-in/interactions`, {
    method: 'POST',
    body: new URLSearchParams({
      payload: JSON.stringify({
        type: 'block_actions',
        user: { id: slack.user('xiaoli') },
        container: { type: 'message', message_ts: card.ts, channel_id: mine },
        actions: [{ type: 'button', value: buttonOf(card, '本次放行') }],
      }),
    }),
  })
  await sleep(3_000)
  if ((await ours()).length !== 1) throw new Error('somebody else let it go')
  d.step(`旁人点不算：平台答 ${String(pressedBy.status)}，群里还是一条，卡还在`)
  await me('press', { channel: mine, ts: card.ts, action: buttonOf(card, '本次放行') })
  await expect.poll(async () => (await ours()).length, { timeout: 60_000 }).toBe(2)
  await expect.poll(openCard, { timeout: 30_000 }).toBeUndefined()
  const closed = (await roomOf('me')).messages.find(({ ts }) => ts === card.ts)
  d.step(`本人点一下就发出去了，卡面收成：${closed.text.split('\n').at(-1)}`)
  await sleep(8_000)
  await shot('let-go-from-private')

  await me('say', { channel, thread, text: '小李，我直接跟你说吧，周五也行' })
  await nav.click()
  await expect(page.getByRole('button', { name: /^交还/u })).toBeVisible({ timeout: 30_000 })
  await both('taken-by-speaking')
  await li('say', { channel, thread, text: '行，那我周五给' })
  await me('say', { channel, thread, text: '<@U_IM> 剩下的你接着跟，帮我跟小李确认一下周五几点' })
  await expect(page.getByRole('button', { name: /^接手/u })).toBeVisible({ timeout: 30_000 })
  d.step('本人在群里一开口，往来就归他；@ 助理就交还')
  const next = await waitsFor('交还之后要回的')
  await shot('handed-back')

  await nav.click()
  await page.getByRole('button', { name: '解绑', exact: true }).click()
  await expect(page.getByRole('button', { name: '绑定', exact: true })).toBeVisible()
  const count = (await ours()).length
  await me('press', { channel: mine, ts: next.ts, action: buttonOf(next, '本次放行') })
  await sleep(3_000)
  if ((await ours()).length !== count) throw new Error('an account that was taken off let it go')
  await expect.poll(openCard, { timeout: 90_000 }).toBeUndefined()
  const last = (await roomOf('me')).messages
  d.step(
    `解绑再点不算；卡面收成：${last
      .find(({ ts }) => ts === next.ts)
      .text.split('\n')
      .at(-1)}`,
  )
  d.record(`  - 私聊里一共：${JSON.stringify(last.map(({ who, text }) => [who, text]))}`)
  d.record(`  - 群里一共：${JSON.stringify((await inGroup()).map(({ who, text }) => [who, text]))}`)
  await both('taken-off')
}
