// The company IM with nothing of Slack: a stand-in, a server that reaches it, and the desktop app on that server.
// usage: OPENROUTER_API_KEY=… node im-desk.mjs <run directory> [ask | nod | answer]
// It stays until Ctrl-C, then stops what it started. `ask`, `nod` and `answer` do what the person would do, with pictures, and leave.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { KEYS, startSlack } from '../../../../packages/im/im-slack/tests/stand-in/slack.ts'
import { spent } from './clients.mjs'
import { openDesk, signIn } from './desk.mjs'
import { labUp } from './lab.mjs'
import { answer } from './im-answer-walk.mjs'
import { ask, nod } from './im-walks.mjs'
import { deployment } from './lib.mjs'

// The key comes from the environment, and leaves it before anything is spawned.
const key = process.env.OPENROUTER_API_KEY ?? ''
delete process.env.OPENROUTER_API_KEY
const [given, mode] = process.argv.slice(2)
if (given === undefined || key === '') {
  console.error('usage: OPENROUTER_API_KEY=… node im-desk.mjs <run directory> [ask | nod | answer]')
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
  const walk = { ask, nod, answer }[mode]
  if (walk !== undefined) {
    await walk({ ...desk, slack, d })
    d.step(`花费：${JSON.stringify(await spent(d))}`)
    await ends(0)
  }
  console.log('都起来了。在应用里点「IM」接上，在「扮同事」那一页说话；按 Ctrl-C 一起停掉。')
} catch (failure) {
  console.error(failure)
  await desk?.shot('failed').catch(() => undefined)
  await ends(1)
}
