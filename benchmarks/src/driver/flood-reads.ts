import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { readTenantText } from '@omne-harness/public-contract'
import { createClient, createHttpProtocolTransport } from '@omne-harness/sdk'
import { sessionProtocol } from '@omne-harness/session-protocol'

type Login = Readonly<{ tenantId: string; loginProof: string }>
type Page = Readonly<{ next: string | null; exhausted: boolean }>

const [, , home = '', server = '', session = '', level = '0'] = process.argv
const concurrency = Number(level)
const login = JSON.parse(readFileSync(join(home, 'login.json'), 'utf8')) as Login
const tenant = readTenantText(login.tenantId)
if (tenant === undefined) throw new Error('the login of the client names no tenant')
const client = createClient(
  sessionProtocol,
  createHttpProtocolTransport({
    origin: server,
    credentials: () => ({ proof: login.loginProof }),
  }),
)

const tally = { calls: 0, refused: 0, reasons: {} as Record<string, number> }
let stopped = false
process.stdin.on('end', () => (stopped = true)).resume()

async function history(): Promise<string> {
  let cursor: string | null = null
  for (;;) {
    const answer = await client['read-history'](
      (cursor === null
        ? { tenant, session, cursor: null, direction: 'forward', pageBytes: '65536' }
        : { tenant, session, cursor }) as never,
    )
    if (answer.outcome !== 'succeeded') return answer.outcome
    const page = (answer as unknown as Readonly<{ body: Page }>).body
    if (page.exhausted || page.next === null) return 'succeeded'
    cursor = page.next
  }
}

async function loop(): Promise<void> {
  while (!stopped) {
    const outcome = await history().catch(() => 'threw')
    tally.calls += 1
    if (tally.calls === concurrency) process.stdout.write('{"flowing":true}\n')
    if (outcome === 'succeeded') continue
    tally.refused += 1
    tally.reasons[outcome] = (tally.reasons[outcome] ?? 0) + 1
  }
}

await Promise.all(Array.from({ length: concurrency }, loop))
process.stdout.write(`${JSON.stringify(tally)}\n`)
process.exit(0)
