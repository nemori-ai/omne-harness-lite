// The company IM with nothing of Slack: a stand-in, a server that reaches it, and the desktop app on that server.
// usage: OPENROUTER_API_KEY=… node im-desk.mjs <run directory> [ask | nod | answer | help | house | example]
// It stays until Ctrl-C, then stops what it started. The other words do what the person would do, with pictures, and leave.
// Beside them run a made-up calendar, linked already, and the chat of a made-up company, to have the agent link.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { KEYS, startSlack } from '../../../../packages/im/im-slack/tests/stand-in/slack.ts'
import { spent } from './clients.mjs'
import { openDesk, signIn } from './desk.mjs'
import { labUp } from './lab.mjs'
import { answer } from './im-answer-walk.mjs'
import { example, help, house, linksAgenda } from './im-help-walk.mjs'
import { housePage } from './im-house-page.mjs'
import { ask, nod } from './im-walks.mjs'
import { deployment } from './lib.mjs'
import { HOUSE_INTERFACE } from '../../../../packages/im/im-contract/tests/stand-in/house.ts'
import { CALENDAR, startAgenda } from '../rows/im/agenda.ts'

// The key comes from the environment, and leaves it before anything is spawned.
const key = process.env.OPENROUTER_API_KEY ?? ''
delete process.env.OPENROUTER_API_KEY
const [given, mode] = process.argv.slice(2)
if (given === undefined || key === '') {
  console.error(
    'usage: OPENROUTER_API_KEY=… node im-desk.mjs <run directory> [ask | nod | answer | help | house | example]',
  )
  process.exit(2)
}
const dir = resolve(given)
mkdirSync(dir, { recursive: true })
const d = deployment(dir)
const slack = await startSlack()
const agenda = await startAgenda()
const chat = await housePage()
writeFileSync(join(dir, '自研聊天接口说明.md'), HOUSE_INTERFACE)
let desk

async function ends(code) {
  await desk?.close().catch(() => undefined)
  const { gone, pid } = await d.down()
  if (!gone) d.forceStop(pid)
  await Promise.all([slack.close(), agenda.close(), chat.close()])
  process.exit(code)
}

process.once('SIGINT', () => void ends(0))
try {
  await labUp(d, { key, args: ['--slack-api', slack.apiUrl] })
  linksAgenda(d, agenda)
  desk = await openDesk(d)
  await signIn(d, desk.page)
  const told = {
    扮同事: `${slack.url}/play`,
    应用: d.origin(),
    两把假密钥: KEYS,
    假日历: {
      已接好的服务: 'agenda',
      哪个动作: 'free-busy',
      calendar写死成: CALENDAR,
      有日程的两天: '2027-01-05、2027-01-06',
    },
    自研聊天: {
      扮同事: chat.page,
      地址: `http://${chat.host}`,
      令牌: chat.token,
      接口说明: join(dir, '自研聊天接口说明.md'),
    },
    重新登录用: d.file('person.credential'),
  }
  writeFileSync(join(dir, 'im-desk.json'), JSON.stringify(told, null, 2))
  console.log(JSON.stringify(told, null, 2))
  const walk = { ask, nod, answer, help, house, example }[mode]
  if (walk !== undefined) {
    await walk({ ...desk, slack, agenda, chat, d })
    d.step(`花费：${JSON.stringify(await spent(d))}`)
    await ends(0)
  }
  console.log('都起来了。在应用里点「IM」接上，在「扮同事」那一页说话；按 Ctrl-C 一起停掉。')
} catch (failure) {
  console.error(failure)
  await desk?.shot('failed').catch(() => undefined)
  await ends(1)
}
