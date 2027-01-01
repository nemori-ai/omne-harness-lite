// The company IM with nothing of Slack: a stand-in, a server that reaches it, and the desktop app on that server.
// usage: OPENROUTER_API_KEY=… node im-desk.mjs <run directory> [ask | nod]
// It stays until Ctrl-C, then stops what it started. `ask` and `nod` do what the person would do, with pictures, and leave.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { KEYS, startSlack } from '../../../../packages/im/im-slack/tests/stand-in/slack.ts'
import { openDesk, signIn } from './desk.mjs'
import { labUp } from './lab.mjs'
import { ask, nod } from './im-walks.mjs'
import { deployment } from './lib.mjs'

// The key comes from the environment, and leaves it before anything is spawned.
const key = process.env.OPENROUTER_API_KEY ?? ''
delete process.env.OPENROUTER_API_KEY
const [given, mode] = process.argv.slice(2)
if (given === undefined || key === '') {
  console.error('usage: OPENROUTER_API_KEY=… node im-desk.mjs <run directory> [ask | nod]')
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
  const sumsIn = value => {
    if (typeof value !== 'object' || value === null) return undefined
    if (value.cost?.sums !== undefined) return value.cost.sums
    return Object.values(value)
      .map(sumsIn)
      .find(found => found !== undefined)
  }
  return sumsIn(asked) ?? asked.outcome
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
  const walk = { ask, nod }[mode]
  if (walk !== undefined) {
    await walk({ ...desk, slack, d })
    d.step(`花费：${JSON.stringify(await spent())}`)
    await ends(0)
  }
  console.log('都起来了。在应用里点「IM」接上，在「扮同事」那一页说话；按 Ctrl-C 一起停掉。')
} catch (failure) {
  console.error(failure)
  await desk?.shot('failed').catch(() => undefined)
  await ends(1)
}
