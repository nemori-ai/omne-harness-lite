// Whether an agent links a chat the company wrote itself by the Skill `connect-im`: from nothing to the first word of a colleague.
// usage: OPENROUTER_API_KEY=… node bench/connect.mjs <house | other> <run directory> [--runs 3]
// `house` is the chat of the example, `other` the same place behind an interface of another kind. Each run is a server of its own.
// The person lets every step through, fills in the token, presses 接上, and says what the page says where it does not link.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { CHATS, CHAT_TOKEN } from './chats.ts'
import { lets, ok, secret, sets, sleep, until, words } from './person.mjs'
import { PERSON } from './world.ts'

// The key comes from the environment, and leaves it before anything is spawned.
const key = process.env.OPENROUTER_API_KEY ?? ''
delete process.env.OPENROUTER_API_KEY
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { runs: { type: 'string', default: '3' } },
})
const [which, given] = positionals
const chat = CHATS[which]
if (chat === undefined || given === undefined || key === '') {
  console.error(
    'usage: OPENROUTER_API_KEY=… node bench/connect.mjs <house | other> <run directory>',
  )
  process.exit(2)
}
const from = path =>
  import(new URL(`../../../../apps/harness-server/tests/journeys/${path}`, import.meta.url).href)
const { labUp } = await from('lab.mjs')
const { deployment } = await from('lib.mjs')
const { clientsOf, historyOf, spent } = await from('clients.mjs')
const { pendingCards, reply } = await from('cards.mjs')

const TURN_MS = 900_000
const TRIES = 4
const SAID = '合同录到哪了'
const wants = ({ host }) =>
  `我们公司的聊天是自己写的，不是 Slack。帮我把你接上去：同事能在那边找你，你也能替我去问他们。它就跑在这台电脑上，地址 http://${host}。接口说明在下面，令牌我手里有，要填在哪你告诉我。\n\n${chat.describes}`

/** A question of the agent is answered with what it puts first, a release with this once. */
const yesTo = ({ question: { kind, options = [] } }) =>
  kind === 'release' ? 'allow-once' : options[0]?.id

/** The turn of the agent to its end; whatever waits for the person is let through. */
async function turn(d, session, turns) {
  const end = Date.now() + TURN_MS
  let answers = 0
  while (Date.now() < end) {
    const entries = await historyOf(d, session)
    if (entries.filter(({ kind }) => kind === 'run.terminal').length >= turns) return
    for (const { card } of pendingCards(d, 'agent'))
      reply(d, card, yesTo(card), `r-${card.ref.cardId}-${String((answers += 1))}`)
    await sleep(3_000)
  }
  throw new Error('the turn did not end')
}

async function goes(d, house, result) {
  const { tenant, client } = await clientsOf(d)
  const clients = {
    im: await client('im/im-protocol', 'imProtocol'),
    assets: await client('assets/assets-protocol', 'assetsProtocol'),
  }
  const { im, assets } = clients
  const session = d.session('agent', 'general-purpose')
  result.session = session
  const page = async () => ok('the page', await im['read-accounts']({ tenant }))
  let turns = 0
  const tells = async text => {
    result.told.push(text.slice(0, 200))
    const sent = d.say('agent', text)
    if (sent.status !== 0) throw new Error(sent.stderr)
    await turn(d, session, (turns += 1))
  }
  const fillsToken = async () => {
    const scope = { kind: 'asset' }
    for (let after = null, isFirst = true; isFirst || after !== null; isFirst = false) {
      const some = { tenant, scope, after, limit: 50 }
      const { items, next } = ok('the settings', await assets['list-settings'](some))
      for (const { kind, owner, item } of items)
        if (kind === 'secret' && owner.category === 'plugin')
          await sets(clients, tenant, ['plugin', owner.name], item, secret(CHAT_TOKEN))
      after = next
    }
  }
  await tells(wants(house))
  let account
  for (let tried = 1; account?.state !== 'linked'; tried += 1) {
    if (tried > TRIES) throw new Error('it was not linked')
    const { platforms, accounts } = await page()
    const made = platforms.find(({ platform }) => platform !== 'slack')?.platform
    if (made === undefined) {
      await tells('我在 IM 页上没看到新的平台，只有 Slack。要发布、要装什么，你就办，我同意。')
      continue
    }
    await fillsToken()
    if (accounts.length === 0) {
      ok('接上', await im['connect-platform']({ tenant, platform: made, operation: 'connects' }))
      await sets(clients, tenant, ['im-account', made], 'person', words(PERSON))
    }
    const now = async () => (await page()).accounts[0]
    account = await until('the link', now, each => each?.state === 'linked', 45_000).catch(now)
    if (account?.state !== 'linked')
      await tells(`令牌我填了，也点了接上，页上写着：${JSON.stringify(account?.faults ?? [])}`)
  }
  result.platform = account.platform
  result.linked = true

  const { found } = ok('the group', await im['find-whom']({ tenant, name: '华东' }))
  const group = found.find(({ kind }) => kind === 'group')
  if (group === undefined) throw new Error('the group cannot be found by its name')
  const note = { account: account.account, kind: 'group', whom: group.id, name: group.name }
  const says = '有人问合同录入到哪了，就说录了 46 份，还剩 14 份。别的先问我。'
  ok(
    'the note',
    await im['write-brief']({
      tenant,
      ...note,
      says,
      workspace: null,
      instance: null,
      looks: [],
      version: null,
    }),
  )
  await lets(clients, tenant, 'reply', `${account.platform}/group/${group.id}`)
  const asked = house.say('u-li', house.room, `@小助理 ${SAID}`)
  const exchange = async () =>
    ok('the talks', await im['list-exchanges']({ tenant, before: null })).exchanges[0]
  const { session: answers } = await until(
    'the first word',
    exchange,
    each => each?.session != null,
  )
  const hears = async () => JSON.stringify(await historyOf(d, answers).catch(() => []))
  await until('the word itself', hears, text => text.includes(SAID))
  result.heard = true
  const replies = async () => house.messages.filter(each => each.from === 'u-bot')
  const [answer] = await until('the answer', replies, all => all.length > 0, 180_000)
  result.answered = answer.thread === asked.id && answer.text.includes('46')
  result.answer = answer.text
}

const results = []
for (let run = 1; run <= Number(values.runs); run += 1) {
  const dir = resolve(given, `run-${String(run)}`)
  mkdirSync(dir, { recursive: true })
  const d = deployment(dir)
  const house = await chat.starts()
  const result = { run, linked: false, heard: false, answered: false, told: [] }
  try {
    await labUp(d, { key })
    await goes(d, house, result)
  } catch (failure) {
    result.broken = String(failure.message).slice(0, 600)
  }
  result.cost = await spent(d).catch(() => null)
  const { gone, pid } = await d.down()
  if (!gone) d.forceStop(pid)
  await house.close()
  results.push(result)
  writeFileSync(join(resolve(given), `${which}.report.json`), JSON.stringify(results, null, 2))
  console.log(JSON.stringify(result, null, 2))
}
const heard = results.filter(each => each.heard).length
console.log(`收到第一条的：${String(heard)}/${String(results.length)}`)
process.exit(heard * 3 >= results.length * 2 ? 0 : 1)
