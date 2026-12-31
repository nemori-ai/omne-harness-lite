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
let lab
let desk

async function ends(code) {
  await desk?.close().catch(() => undefined)
  const { gone, pid } = await d.down()
  if (!gone) d.forceStop(pid)
  await slack.close()
  process.exit(code)
}

/** What the person does by hand, once: links the IM, sends the agent to ask, lets the words go, answers as the colleague. */
async function walk({ page, shot }) {
  const nav = page.getByRole('navigation').getByRole('button', { name: 'IM', exact: true })
  await nav.click()
  await shot('im-empty')
  await page.getByRole('button', { name: '接上 Slack' }).click()
  await shot('fill-in')
  const fills = async (label, value) => {
    const field = page.getByLabel(label, { exact: false }).first()
    await field.fill(value)
    await field.press('Enter')
    await sleep(1_500)
  }
  await fills('同事怎么称呼你', '王宁')
  await fills('App-Level Token', KEYS.appToken)
  await fills('Bot User OAuth Token', 'xoxb-wrong')
  await nav.click()
  await expect(page.getByText(/请核对后重填/u)).toBeVisible({ timeout: 30_000 })
  await shot('wrong-key')
}

process.once('SIGINT', () => void ends(0))
try {
  lab = await labUp(d, { key, args: ['--slack-api', slack.apiUrl] })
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
    await ends(0)
  }
  console.log('都起来了。在应用里点「IM」接上，在「扮同事」那一页说话；按 Ctrl-C 一起停掉。')
} catch (failure) {
  console.error(failure)
  await ends(1)
}
