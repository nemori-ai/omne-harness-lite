// @module-tag slow
import { UNHURRIED_MS } from '../../support/tools-flow.ts'
import { describe, expect, it } from 'vitest'
import type { GatewayScript } from '../../fixtures/model-gateway.ts'
import { planner, plannedFollowing, type PlannedCall } from '../../support/planned-model.ts'
import {
  historyOf,
  onReleaseTree,
  pollUntil,
  type ReleaseTree,
} from '../../support/release-tree.ts'

type Printed = Readonly<{ status: number | null; outcome?: string; body?: any }>
async function run(tree: ReleaseTree, ...argv: string[]): Promise<Printed> {
  const ran = await tree.cli(argv)
  return { status: ran.status, ...(JSON.parse(ran.stdout || '{}') as object) }
}

/** Usage is not resident in the coding definition: a call of it goes through Tools. */
const usage = (command: string, params: Record<string, unknown> = {}): PlannedCall => ({
  tool: 'Tools',
  arguments: { command: 'execute', params: { name: 'Usage', command, arguments: params } },
})

/** The planned model, which also says what each request took: 1000 new, 500 read from the cache. */
const plannedWithUsage: GatewayScript = async request => {
  const said = await plannedFollowing(request)
  const taken = {
    choices: [],
    usage: {
      prompt_tokens: 1500,
      completion_tokens: 3,
      prompt_tokens_details: { cached_tokens: 500, cache_write_tokens: 0 },
    },
  }
  return {
    ...said,
    body: said.body.replace('data: [DONE]', `data: ${JSON.stringify(taken)}\n\ndata: [DONE]`),
  }
}

/** Every record the owner reads over the command line, page after page. */
async function everyRecord(tree: ReleaseTree, range: readonly string[]) {
  const entries: any[] = []
  let after: string | null = null
  do {
    const page = await run(
      tree,
      'list-usage-records',
      ...range,
      ...(after === null ? [] : ['--after', after]),
    )
    expect(page).toMatchObject({ status: 0, outcome: 'succeeded' })
    entries.push(...page.body.entries)
    after = page.body.next
  } while (after !== null)
  return entries
}

const SINCE = new Date(Date.now() - 3_600_000).toISOString()
const BEFORE = new Date(Date.now() + 7_200_000).toISOString()

const ended = (tree: ReleaseTree, session: string) =>
  pollUntil(
    `the Run of ${session} to end`,
    () => historyOf(tree, session),
    entries => entries.some(entry => entry.kind === 'run.terminal'),
  )

/** The answer of one command in the results: its head line and the JSON under it. */
function answerOf(results: string, head: string) {
  const at = results.indexOf(head)
  if (at < 0) throw new Error(`no result has ${head}: ${results}`)
  const [line, json] = results.slice(at).split('\n')
  return { line: line ?? '', value: JSON.parse(json ?? 'null') as any }
}

describe('the Usage tool on the release tree', () => {
  it(
    'lets the agent of one session read what its own session and another of its tenant used, as the owner reads it, and answers a missing session as not found',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      const exitCode = await onReleaseTree(
        { script: plannedWithUsage, toolsAttemptMs: UNHURRIED_MS },
        async tree => {
          const target = await tree.startSession('PRIVATE-WORDS spend something')
          await ended(tree, target)
          const range = ['--since', SINCE, '--before', BEFORE, '--session', target]
          await pollUntil(
            'the main dispatch of the other session to settle',
            () => run(tree, 'list-usage-records', ...range),
            read =>
              (read.body?.entries ?? []).some(
                (entry: any) => entry.consumer.purpose === 'main' && entry.outcome !== 'pending',
              ),
          )
          const summed = await run(
            tree,
            'query-usage',
            ...range,
            '--zone',
            'UTC',
            '--group-by',
            'model',
          )
          expect(summed).toMatchObject({ status: 0, outcome: 'succeeded' })

          const created = await run(tree, 'create-session', '--definition', 'coding')
          expect(created).toMatchObject({ status: 0, outcome: 'succeeded' })
          const reader = String(created.body.session)
          const missing = `${target.slice(0, -1)}${target.endsWith('a') ? 'b' : 'a'}`
          const results = await planner(tree)(
            reader,
            [usage('query')],
            [usage('query', { session: target })],
            [usage('records', { session: target })],
            [usage('query', { session: missing })],
          )

          const own = answerOf(results, `done Usage query session=${reader}`)
          expect(own.line).toMatch(/ from=1970-01-01T00:00:00\.000Z to=\d{4}-\d\d-\d\dT[\d:.]+Z$/)
          expect(own.value.coverage.sources).toEqual(['model', 'tool'])
          expect(own.value.total.calls).toBeGreaterThan(0)

          const other = answerOf(results, `done Usage query session=${target}`)
          for (const measure of ['calls', 'units', 'tokens', 'cost'] as const)
            expect(other.value.total[measure], measure).toEqual(summed.body.total[measure])
          expect(other.value.total.tokens['cache-read']).toEqual({
            known: '500',
            unknown: 0,
            provisional: 0,
          })
          expect(other.value.groups.map((cell: any) => cell.key)).toEqual(
            summed.body.groups.map((cell: any) => cell.key),
          )

          const records = answerOf(results, `done Usage records session=${target}`)
          expect(records.line).toMatch(/ entries=[1-9]\d* next=\S+$/)
          const units = new Set((await everyRecord(tree, range)).map(entry => entry.unit))
          for (const entry of records.value) expect(units.has(entry.unit), entry.unit).toBe(true)
          expect(records.value[0]).toMatchObject({ source: 'model', outcome: 'completed' })
          expect(results).not.toContain('PRIVATE-WORDS')

          expect(results).toContain(
            `session: there is no such session; with Sessions among your tools, list gives them; you gave "${missing}".`,
          )
        },
      )
      expect(exitCode).toBe(0)
    },
  )
})
