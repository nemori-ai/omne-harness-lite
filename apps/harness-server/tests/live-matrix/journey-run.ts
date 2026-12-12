// The real journey of the cache: real requests through the gateway, so it costs money and never runs in the
// ordinary test layers. Run from apps/harness-server after a build:
//   OPENROUTER_API_KEY=<key> pnpm run live-journey --budget-usd <dollars> --out <directory>
// It exits 0 when it walked to a compaction and a fork and wrote its report, 1 when it did not reach one of them
// or stopped at the budget, 2 when it could not run. The key goes only where the live matrix puts it.
import { spawnSync } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { encodeInstant } from '@omne-harness/utc-instant'
import { createProtocolDriver, type UsageRecord } from '../support/matrix/protocol-driver.ts'
import { CACHE_REPRESENTATIVE, accountsOf, type Lost } from './cache-cells.ts'
import {
  JOURNEY_USAGE,
  journeyFiles,
  journeyOptions,
  journeyReport,
  readingsOf,
  refusedIn,
  walk,
  type JourneyRequest,
  type Refused,
  type Walker,
} from './journey.ts'
import { answered, capturedOf, reconcileCaptured, reconcileChecks } from './reconcile.ts'
import { EXCHANGES_FILE, keyUsage, startServer, until } from './server.ts'

const here = dirname(fileURLToPath(import.meta.url))
// What makes two walks the same journey: `perf cache-stats --journeys` compares no walks that differ in these.
const optionsOf = (options: ReturnType<typeof journeyOptions>) => ({
  triggerPercent: options.triggerPercent,
  files: options.files,
  keepAlive: options.keepAlive ?? null,
})
const TURN_BOUND_MS = 1_200_000
const ACCOUNTS_BOUND_MS = 60_000
const instant = (at: number): string => new Date(at).toISOString().replace(/\.\d{3}Z$/u, 'Z')
const number = (lexeme: string | null | undefined): number | null =>
  lexeme !== null && lexeme !== undefined && Number.isFinite(Number(lexeme)) ? Number(lexeme) : null

function requestOf(chain: JourneyRequest['chain'], record: UsageRecord): JourneyRequest {
  const known = (name: string): number => {
    const item = record.usage.find(each => each.name === name)
    return item?.state === 'known' ? (number(item.lexeme) ?? 0) : 0
  }
  const cache = record.cache
  const lost = (cause: keyof Lost): number =>
    cache?.kind === 'measured' ? (number(cache.lost[cause]) ?? 0) : 0
  return {
    chain,
    at: record.at === null ? null : encodeInstant(record.at),
    purpose: record.consumer.purpose,
    input: known('input'),
    read: known('cache-read'),
    written: known('cache-write'),
    lost:
      cache?.kind === 'measured'
        ? {
            declared: lost('declared'),
            expired: lost('expired'),
            upstream: lost('upstream'),
            unexplained: lost('unexplained'),
          }
        : null,
    costUsd: record.cost?.state === 'known' ? number(record.cost.lexeme) : null,
    ...(record.keepAlive === true ? { keepAlive: true as const } : {}),
  }
}

async function main(): Promise<number> {
  const options = journeyOptions(process.argv.slice(2), CACHE_REPRESENTATIVE)
  const key = process.env['OPENROUTER_API_KEY'] ?? ''
  if (key === '') throw new Error('OPENROUTER_API_KEY is required')
  // The server runs in a directory of its own: a relative path would be read from there.
  const out = resolve(options.out)
  mkdirSync(out, { recursive: true })
  const spend = join(out, 'spend.tsv')
  writeFileSync(spend, 'time\tevent\tkey_usage_usd\n')
  const usage = async (event: string): Promise<void> =>
    appendFileSync(spend, `${new Date().toISOString()}\t${event}\t${String(await keyUsage(key))}\n`)
  await usage('before')
  const from = instant(Date.now() - 1_000)
  const server = await startServer(key, out, {
    compactionTriggerPercent: options.triggerPercent,
    ...(options.keepAlive === undefined ? {} : { keepAlive: options.keepAlive }),
  })
  try {
    for (const [name, text] of Object.entries(journeyFiles(options.files)))
      writeFileSync(join(server.workspace, name), text)
    const driver = createProtocolDriver(server.origin)
    await until(
      'the server to accept a registration',
      () => driver.register(),
      outcome => outcome === 'succeeded',
    )
    if ((await driver.login()) !== 'succeeded') throw new Error('login failed')
    await until(
      'the model of the journey to be turned on',
      () => driver.enableModels([options.model]),
      outcome => outcome === 'succeeded',
    )
    const session = await driver.createSession()
    if ((await driver.selectModel(session, options.model)) !== 'succeeded')
      throw new Error(`select-model ${options.model} failed`)
    const records = async (): Promise<
      readonly (readonly [JourneyRequest['chain'], UsageRecord])[]
    > => {
      const range = { from, to: instant(Date.now() + 1_000) }
      const listed = (await driver.listSessions()).sessions
      const read = await Promise.all(
        listed.map(async id => {
          const answer = await driver.usageRecords(id, range)
          if (answer.outcome !== 'succeeded')
            throw new Error(`list-usage-records answered ${answer.outcome}`)
          const chain = id === session ? ('main' as const) : ('child' as const)
          return answer.entries
            .filter(record => record.subject.kind === 'model_call')
            .map(record => [chain, record] as const)
        }),
      )
      return read.flat()
    }
    let turns = 0
    let seen = 0
    const walker: Walker = {
      say: async text => {
        const sent = await driver.send(session, text)
        if (sent !== 'succeeded') throw new Error(`send-input answered ${sent}`)
        turns += 1
        await until(
          `turn ${String(turns)} to end`,
          () => driver.readHistory(session),
          read => read.entries.filter(entry => entry.kind === 'run.terminal').length >= turns,
          TURN_BOUND_MS,
        )
        console.log(`turn ${String(turns)} ended: ${text.slice(0, 40)}`)
      },
      // The accounts of a turn come after its Run ends: wait for more of them than before, each with its cost,
      // and give what there is when the wait runs out. A cost that never came then stops the walk. A keep-alive
      // goes out after the turn it belongs to ended, so it is waited for again on its own: one of them still in
      // flight is no reason to give up what the turn did.
      requests: async () => {
        const mapped = async (): Promise<readonly JourneyRequest[]> =>
          (await records()).map(([chain, record]) => requestOf(chain, record))
        const costed = (requests: readonly JourneyRequest[], kept: boolean): boolean =>
          requests.every(each => each.costUsd !== null || (!kept && each.keepAlive === true))
        const settled = (requests: readonly JourneyRequest[]): boolean =>
          requests.length > seen && costed(requests, false)
        const first = await until(
          'the accounts of the turn',
          mapped,
          settled,
          ACCOUNTS_BOUND_MS,
        ).catch(mapped)
        const requests = costed(first, true)
          ? first
          : await until(
              'the accounts of the keep-alives of the turn',
              mapped,
              made => costed(made, true),
              ACCOUNTS_BOUND_MS,
            ).catch(mapped)
        seen = requests.length
        return requests
      },
      refused: async () => {
        const listed = await driver.listSessions()
        if (listed.outcome !== 'succeeded')
          throw new Error(`list-sessions answered ${listed.outcome}`)
        const read = await Promise.all(
          listed.sessions.map(async (id): Promise<readonly Refused[]> => {
            const history = await driver.readHistory(id)
            if (history.outcome !== 'succeeded')
              throw new Error(`read-history of ${id} answered ${history.outcome}`)
            return refusedIn(history.entries, id, id === session ? 'main' : 'child')
          }),
        )
        return read.flat()
      },
    }
    const walked = await walk(walker, options)
    const commit = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: here, encoding: 'utf8' })
    const facts = {
      commit: commit.stdout.trim(),
      model: options.model,
      budgetUsd: options.budgetUsd,
    }
    writeFileSync(join(out, 'report.md'), journeyReport(walked, facts))
    writeFileSync(
      join(out, 'journey.json'),
      `${JSON.stringify({ ...facts, options: optionsOf(options), ...walked, readings: walked.outcome === 'walked' ? readingsOf(walked) : [] }, null, 2)}\n`,
    )
    const exchanges = join(out, EXCHANGES_FILE)
    const captured = existsSync(exchanges) ? capturedOf(readFileSync(exchanges, 'utf8')) : []
    const accounts = accountsOf((await records()).map(([, record]) => record))
    const reconciled = reconcileCaptured(answered(captured, accounts))
    writeFileSync(join(out, 'reconcile.json'), `${JSON.stringify(reconciled, null, 2)}\n`)
    for (const check of reconcileChecks(reconciled))
      console.log(`${check.holds ? 'holds' : 'BROKEN'}: ${check.name}: ${check.detail}`)
    console.log(journeyReport(walked, facts).split('\n').slice(0, 3).join('\n'))
    console.log(`Report: ${join(out, 'report.md')}`)
    return walked.outcome === 'walked' ? 0 : 1
  } finally {
    await server.stop()
    await usage('after')
  }
}

main().then(
  code => process.exit(code),
  error => {
    console.error(String(error instanceof Error ? error.message : error))
    console.error(JOURNEY_USAGE)
    process.exit(2)
  },
)
