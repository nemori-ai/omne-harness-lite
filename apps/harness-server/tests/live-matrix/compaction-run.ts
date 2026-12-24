// The real journey of compaction on the compiled release: real requests through the gateway, so it costs money
// and never runs in the ordinary test layers. Run from apps/harness-server after a build:
//   OPENROUTER_API_KEY=<key> pnpm run live-compaction --budget-usd <dollars> --out <directory>
// It exits 0 when the session reached the compactions asked for with no summary call and a handoff to a successor,
// 1 when it did not reach one of them or stopped at the budget, 2 when it could not run.
import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createProtocolDriver, type UsageRecord } from '../support/matrix/protocol-driver.ts'
import { lastReplyText } from './measure.ts'
import { keyUsage, startServer, until } from './server.ts'

const here = dirname(fileURLToPath(import.meta.url))
const TURN_BOUND_MS = 600_000
const ACCOUNTS_BOUND_MS = 60_000
const ANCHOR = 'ORIGINAL-ANCHOR-zebraquill'
// The growth of a turn comes from a tool result read inside its Run, after the input batch is no longer
// taken or pending: a compaction then has nothing protected, which a handoff needs.
// Each turn reads a file of its own for the code on its last line: asked for the same file again and again, a model
// stops reading it and the history stops growing.
const PADDING = `${'memo '.repeat(20)}\n`.repeat(300)
const memoOf = (turn: number) => ({
  file: `memo-${String(turn)}.txt`,
  code: randomBytes(4).toString('hex'),
})
// Answers of a busy server that a repeated read, or a repeated setting of the same value, gets past.
const PASSING: ReadonlySet<string> = new Set(['unknown', 'uncertain', 'basis-unavailable'])
const PASSING_BOUND_MS = 120_000

const passed = <T extends Readonly<{ outcome: string }>>(
  label: string,
  ask: () => Promise<T>,
): Promise<T> => until(label, ask, answer => !PASSING.has(answer.outcome), PASSING_BOUND_MS)

export const COMPACTION_USAGE =
  'usage: OPENROUTER_API_KEY=<key> pnpm run live-compaction --budget-usd <dollars> --out <directory> [--model <route>] [--trigger-percent <1-100>] [--compactions <count>] [--turns <count>]'

type Options = Readonly<{
  budgetUsd: number
  out: string
  model: string
  triggerPercent: string
  compactions: number
  turns: number
}>

function optionsOf(args: readonly string[]): Options {
  let budgetUsd = Number.NaN
  let out: string | undefined
  let model = 'moonshotai/kimi-k2.7-code'
  // Above what is left after a compaction, 13.8% of history and the static prefix: a lower line has every step compact.
  let triggerPercent = '30'
  let compactions = 10
  let turns = 60
  for (let index = 0; index < args.length; index += 1) {
    const flag = args[index]
    const value = (): string => {
      const given = args[(index += 1)]
      if (given === undefined) throw new Error(`${String(flag)} needs a value`)
      return given
    }
    if (flag === '--budget-usd') budgetUsd = Number(value())
    else if (flag === '--out') out = value()
    else if (flag === '--model') model = value()
    else if (flag === '--trigger-percent') triggerPercent = value()
    else if (flag === '--compactions') compactions = Number(value())
    else if (flag === '--turns') turns = Number(value())
    else throw new Error(`unknown argument ${String(flag)}`)
  }
  if (!Number.isFinite(budgetUsd) || !(budgetUsd > 0))
    throw new Error('--budget-usd <dollars> is required and must be positive')
  if (out === undefined) throw new Error('--out <directory> is required')
  if (!Number.isInteger(compactions) || compactions < 1)
    throw new Error('--compactions must be a whole number')
  if (!Number.isInteger(turns) || turns < 1) throw new Error('--turns must be a whole number')
  return { budgetUsd, out, model, triggerPercent, compactions, turns }
}

const promptTokensOf = (entry: UsageRecord): string => {
  let sum = 0
  for (const item of entry.usage)
    if (item.state === 'known' && item.name !== 'output' && item.name !== 'reasoning')
      sum += Number(item.lexeme ?? 0)
  return String(sum)
}

/** The string a key of a history payload (a JSON value tree) holds, when it holds one. */
const stringMember = (value: unknown, key: string): string | undefined => {
  if (typeof value !== 'object' || value === null) return undefined
  const tree = value as { kind?: unknown; entries?: readonly { key?: unknown; value?: unknown }[] }
  if (tree.kind !== 'object' || !Array.isArray(tree.entries)) return undefined
  const member = tree.entries.find(entry => entry.key === key)?.value as
    | { kind?: unknown; value?: unknown }
    | undefined
  return member?.kind === 'string' && typeof member.value === 'string' ? member.value : undefined
}

const instant = (at: number): string => new Date(at).toISOString().replace(/\.\d{3}Z$/u, 'Z')
const number = (text: string | null | undefined): number | null =>
  text !== null && text !== undefined && Number.isFinite(Number(text)) ? Number(text) : null

async function main(): Promise<number> {
  const options = optionsOf(process.argv.slice(2))
  const key = process.env['OPENROUTER_API_KEY'] ?? ''
  if (key === '') throw new Error('OPENROUTER_API_KEY is required')
  const out = resolve(options.out)
  mkdirSync(out, { recursive: true })
  const spend = join(out, 'spend.tsv')
  writeFileSync(spend, 'time\tevent\tkey_usage_usd\n')
  const usage = async (event: string): Promise<void> =>
    appendFileSync(spend, `${new Date().toISOString()}\t${event}\t${String(await keyUsage(key))}\n`)
  await usage('before')
  const from = instant(Date.now() - 1_000)
  const server = await startServer(key, out, { compactionTriggerPercent: options.triggerPercent })
  try {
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
    const root = await driver.createSession()
    const selected = await passed('the model of the session', async () => ({
      outcome: await driver.selectModel(root, options.model),
    }))
    if (selected.outcome !== 'succeeded')
      throw new Error(`select-model ${options.model} answered ${selected.outcome}`)
    const historyOf = async (id: string) => {
      const read = await passed('the history', () => driver.readHistory(id))
      if (read.outcome !== 'succeeded') throw new Error(`read-history answered ${read.outcome}`)
      return read.entries
    }
    const chainOf = async (): Promise<readonly string[]> => {
      const chain = [root]
      for (;;) {
        const entries = await historyOf(chain.at(-1)!)
        const handoff = entries.find(entry => entry.kind === 'session.handed-off')
        if (handoff === undefined) return chain
        const successor = stringMember(handoff.payload, 'successor')
        if (successor === undefined) throw new Error('a handoff names no successor')
        chain.push(successor)
      }
    }
    const countOf = (entries: readonly Readonly<{ kind: string }>[], kind: string): number =>
      entries.filter(entry => entry.kind === kind).length
    const records = async () => {
      const range = { from, to: instant(Date.now() + 1_000) }
      const read: UsageRecord[] = []
      for (const id of await chainOf()) {
        const answer = await passed('the usage records', () => driver.usageRecords(id, range))
        if (answer.outcome !== 'succeeded')
          throw new Error(`list-usage-records answered ${answer.outcome}`)
        if (process.env['LIVE_COMPACTION_DEBUG'] !== undefined)
          console.log(
            `usage ${id.slice(0, 8)}: ${String(answer.entries.length)} entries`,
            JSON.stringify(answer.entries[0]?.subject ?? null),
          )
        read.push(...answer.entries)
      }
      return read.filter(entry => entry.subject.kind === 'model_call')
    }
    const spentOf = (entries: readonly UsageRecord[]): number => {
      let sum = 0
      for (const entry of entries)
        if (entry.cost?.state === 'known') sum += number(entry.cost.lexeme) ?? 0
      return sum
    }
    const settled = async (before: number): Promise<readonly Readonly<{ kind: string }>[]> => {
      const chain = await chainOf()
      const current = chain.at(-1)!
      return until(
        'the turn to end',
        async () => historyOf(current),
        entries => countOf(entries, 'run.terminal') > before,
        TURN_BOUND_MS,
      )
    }
    let turns = 0
    let seen = 0
    let compactions = 0
    let handoffs = 0
    let spent = 0
    const turnsLog: unknown[] = []
    while (turns < options.turns && compactions < options.compactions) {
      const chain = await chainOf()
      const current = chain.at(-1)!
      const endedBefore = countOf(await historyOf(current), 'run.terminal')
      const memo = memoOf(turns + 1)
      writeFileSync(join(server.workspace, memo.file), `${PADDING}编号：${memo.code}\n`)
      const sentence =
        turns === 0
          ? `${ANCHOR}: 请记住这条红线要求：所有回答只用中文，并且每次都提到「${ANCHOR}」。只回复「好」。`
          : `第 ${String(turns + 1)} 步：用 Files 工具把工作区里的 ${memo.file} 从头读到尾，然后回复它最后一行的编号。`
      const sent = await driver.send(current, sentence)
      // Unknown is not sent again: the end of its Run in the history tells that the input was taken.
      if (sent !== 'succeeded' && sent !== 'unknown') throw new Error(`send-input answered ${sent}`)
      await settled(endedBefore)
      turns += 1
      // The account of a turn comes after its Run ends: wait for more model calls than before, each with a cost.
      const before = countOf(await historyOf(current), 'run.terminal')
      const beforeCalls = seen
      const accounted = await until(
        'the accounts of the turn',
        records,
        list => list.length > beforeCalls && spentOf(list) > 0,
        ACCOUNTS_BOUND_MS,
      ).catch(records)
      void before
      seen = accounted.length
      spent = spentOf(accounted)
      const nextChain = await chainOf()
      compactions = 0
      for (const id of nextChain) compactions += countOf(await historyOf(id), 'message.compaction')
      handoffs = nextChain.length - 1
      if (nextChain.length > chain.length) {
        // The successor picks the baton up in a turn of its own: let it end before the next message is sent.
        const tail = nextChain.at(-1)!
        await until(
          'the successor turn to end',
          () => historyOf(tail),
          entries => countOf(entries, 'run.terminal') > 0,
          TURN_BOUND_MS,
        )
      }
      // A turn that ended in a handoff is answered by the successor.
      const reply = lastReplyText(await historyOf(nextChain.at(-1)!))
      const keptRule = reply.includes(ANCHOR)
      const rightCode = turns === 1 ? null : reply.includes(memo.code)
      const last = accounted.at(-1)
      const tokens = last === undefined ? null : promptTokensOf(last)
      const windowTokens = last?.window?.tokens ?? null
      const share =
        tokens === null || windowTokens === null
          ? null
          : Number((Number(tokens) / Number(windowTokens)).toFixed(4))
      turnsLog.push({
        turn: turns,
        compactions,
        handoffs,
        spent,
        tokens,
        share,
        keptRule,
        rightCode,
      })
      console.log(
        `turn ${String(turns)}: compactions ${String(compactions)}, handoffs ${String(handoffs)}, share ${String(share)}, rule ${String(keptRule)}, code ${String(rightCode)}, spent ${spent.toFixed(4)} USD`,
      )
      if (spent > options.budgetUsd) break
    }
    await usage('after')
    const chain = await chainOf()
    const all = await records()
    const summaries = all.filter(entry => entry.consumer.purpose === 'summary').length
    const folded: string[] = []
    for (const id of chain) {
      for (const entry of await historyOf(id)) {
        if (entry.kind !== 'message.compaction') continue
        folded.push(JSON.stringify(entry.payload))
      }
    }
    const anchorInFold = folded.filter(text => text.includes(ANCHOR)).length
    const facts = {
      commit: spawnSync('git', ['rev-parse', 'HEAD'], {
        cwd: here,
        encoding: 'utf8',
      }).stdout.trim(),
      model: options.model,
      triggerPercent: options.triggerPercent,
      budgetUsd: options.budgetUsd,
    }
    const report = {
      ...facts,
      turns,
      compactions,
      handoffs,
      chain,
      spentUsd: spent,
      summaryCalls: summaries,
      anchorInFold,
      anchorInFoldOf: folded.length,
      turnsLog,
    }
    writeFileSync(join(out, 'compaction.json'), `${JSON.stringify(report, null, 2)}\n`)
    console.log(
      JSON.stringify({
        compactions,
        handoffs,
        spentUsd: spent,
        summaryCalls: summaries,
        anchorInFold,
        anchorInFoldOf: folded.length,
      }),
    )
    return compactions >= options.compactions && summaries === 0 ? 0 : 1
  } finally {
    await server.stop()
    await usage('after')
  }
}

main().then(
  code => process.exit(code),
  error => {
    console.error(String(error instanceof Error ? error.message : error))
    console.error(COMPACTION_USAGE)
    process.exit(2)
  },
)
