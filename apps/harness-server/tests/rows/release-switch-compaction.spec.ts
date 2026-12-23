// @module-tag slow
import type { Context } from '@deepseek-ai/cordis'
import {
  coverablePrefix,
  decodeCompactionOutcome,
  type CompactionRequest,
  type CompactionInput,
} from '@omne-harness/agent-contract'
import type { ModelProfiles } from '@omne-harness/model-contract/provider'
import { modelProfilesKey } from '@omne-harness/model-cordis-contract/cordis'
import { ModelProfilesLocalPlugin } from '@omne-harness/model-host-local/cordis'
import { succeed } from '@omne-harness/operation-result'
import { expect, it } from 'vitest'
import { defineRow } from '../../src/row.ts'
import { modelRowsOperatorConfig } from '../r9/support.ts'
import { setModelSwitches } from '../support/model-switches.ts'
import {
  executionFailures,
  historyOf,
  onReleaseTree,
  pollUntil,
  sse,
  type Entry,
} from '../support/release-tree.ts'
import type { SeenCompaction } from '../support/seen-compaction.ts'

// The windows are 262,144, half a million and a million tokens. The words of the person come to about 110,000:
// over a fifth of the first two.
const NARROW = 'moonshotai/kimi-k2.7-code'
const MIDDLE = 'x-ai/grok-4.7'
const WIDE = 'anthropic/claude-haiku-5.5'
const LONG = ' x'.repeat(55_000)
const SUMMARY = 'switch-summary-marker: what was said before is summed up here.'
const FIRST = 'first-words-marker'

type Resolve = ModelProfiles<unknown>['resolve']
const now: { gone: string | null } = { gone: null }

/** The official profiles, with the model before taken away while the test says so. */
class TakingAway extends ModelProfilesLocalPlugin {
  constructor(ctx: Context, config: ConstructorParameters<typeof ModelProfilesLocalPlugin>[1]) {
    super(ctx, config)
    const official = this.resolve
    const resolve: Resolve = async input =>
      input.route === now.gone ? { ok: { kind: 'absent', reason: 'withdrawn' } } : official(input)
    Object.assign(this, { resolve })
  }
}
const TAKING_AWAY = {
  withoutRows: ['model-profiles'],
  addedRows: [
    {
      id: 'model-profiles',
      plugin: 'takingAway',
      config: modelRowsOperatorConfig({ storageRoot: '/unused' }).profiles,
      definition: defineRow({
        row: 'model-profiles',
        implementation: 'real',
        manifest: { provides: [modelProfilesKey], injects: [], sameProviderGroup: null },
        lifecycle: { kind: 'none' },
        plugin: TakingAway,
      }),
    },
  ],
}

// A rules provider that sums up everything up to the upper bound and keeps the words of the person.
function rulesExecutor(compactions: SeenCompaction[]) {
  return () => ({
    async advance(named: CompactionRequest, input: CompactionInput, generation: unknown) {
      const request = { ...named, input }
      compactions.push(request)
      const history = request.input.history
      const coverable = coverablePrefix(history)
      const kept = coverable.filter(
        ref =>
          history.protected.includes(ref) ||
          history.entries.some(entry => entry.ref === ref && entry.message.role === 'user'),
      )
      const message = {
        role: 'compaction',
        id: request.input.outputMessageId,
        blocks: [
          {
            kind: 'text',
            id: 'summary',
            text: SUMMARY,
            visibility: { toModel: true, toHuman: true },
          },
        ],
        covers: { from: history.origin, to: coverable.at(-1) },
        retained: kept,
        derivation: generation,
      }
      const judged = decodeCompactionOutcome(JSON.stringify({ kind: 'completed', message }))
      if ('failure' in judged || judged.ok.kind !== 'completed')
        throw new Error(JSON.stringify(judged))
      return succeed({
        phase: 'terminal' as const,
        physical: 'settled' as const,
        outcome: judged.ok,
      })
    },
    cancel: async () => succeed('settled' as const),
  })
}

const provider = (compactions: SeenCompaction[]) => ({
  binding: {
    authority: 'release/rules',
    adoption: { owner: 'release-test', name: 'rules', revision: '1', digest: 'rules/1' },
  },
  inject: [],
  executor: rulesExecutor(compactions),
})

const SERVED_BY: Readonly<Record<string, string>> = {
  [NARROW]: 'Moonshot AI',
  [MIDDLE]: 'xAI',
  [WIDE]: 'Anthropic',
}
type Sent = Readonly<{ model: string; raw: string }>
const outcomes = (entries: readonly Entry[]) =>
  entries
    .filter(entry => entry.kind === 'run.terminal')
    .map(entry => (entry.payload as { terminal: { outcome: string } }).terminal.outcome)

/** A session of two rounds on one model, the model changed, and one round more. */
async function switched(before: string, after: string, gone = false) {
  const sent: Sent[] = []
  const compactions: SeenCompaction[] = []
  now.gone = null
  let history: readonly Entry[] = []
  await onReleaseTree(
    {
      permission: 'bypass-permissions',
      collaboration: 'co-work',
      model: before,
      compactionProvider: provider(compactions),
      ...TAKING_AWAY,
      script: ({ body, rawBody }) => {
        const { model } = JSON.parse(body) as { model: string }
        sent.push({ model, raw: rawBody })
        const serving = { model, provider: SERVED_BY[model] }
        return {
          status: 200,
          contentType: 'text/event-stream',
          body: sse([
            { ...serving, choices: [{ delta: { content: `answer ${String(sent.length)}` } }] },
            {
              choices: [{ delta: {}, finish_reason: 'stop' }],
              usage: { prompt_tokens: 400, completion_tokens: 30, total_tokens: 430 },
            },
          ]),
        }
      },
    },
    async tree => {
      await setModelSwitches(tree, { [before]: true, [after]: true })
      const ends = (count: number) =>
        pollUntil(
          `run ${String(count)} ends`,
          () => historyOf(tree, session),
          seen => outcomes(seen).length >= count,
        )
      const cli = async (args: readonly string[]) => {
        const answer = await tree.cli([...args])
        expect(answer.status, `${answer.stdout}\n${answer.stderr}`).toBe(0)
      }
      const session = await tree.startSession(`${FIRST}${LONG}`)
      await ends(1)
      await cli(['send-input', '--session', session, '--text', `second words${LONG}`])
      await ends(2)
      await cli(['select-model', '--session', session, '--model', after])
      now.gone = gone ? before : null
      await cli(['send-input', '--session', session, '--text', 'third words'])
      history = await ends(3)
      expect(executionFailures(tree.storageRoot)).toEqual([])
    },
  )
  now.gone = null
  return { sent, compactions, history }
}

const suppliersOf = ({ input }: SeenCompaction) =>
  JSON.stringify(input.target.profile.profile.definition.suppliers)

it('C19: a change of the model compacts first for the model before, and the model after is sent what the compaction left', async () => {
  const { sent, compactions, history } = await switched(NARROW, MIDDLE)
  expect(outcomes(history)).toEqual(['completed', 'completed', 'completed'])
  expect(sent.map(each => each.model)).toEqual([NARROW, NARROW, MIDDLE])
  expect(compactions).toHaveLength(1)
  const [compaction] = compactions as [SeenCompaction]
  expect(suppliersOf(compaction)).toContain('kimi-k2.7-code')
  expect(compaction.input.continues).toMatchObject({ change: 'none' })
  expect(history.filter(entry => entry.kind === 'message.compaction')).toHaveLength(1)
  expect(sent[2]?.raw).toContain(SUMMARY)
}, 240_000)

it.each([
  ['the model before is not to be had', NARROW, MIDDLE, true, 'grok-4.7'],
  ['the model before had a wider window', WIDE, NARROW, false, 'kimi-k2.7-code'],
])(
  'where %s, the compaction is made for the model after',
  async (_case, before, after, gone, supplier) => {
    const { sent, compactions, history } = await switched(before, after, gone)
    expect(outcomes(history)).toEqual(['completed', 'completed', 'completed'])
    expect(sent.map(each => each.model)).toEqual([before, before, after])
    expect(compactions).toHaveLength(1)
    const [compaction] = compactions as [SeenCompaction]
    expect(suppliersOf(compaction)).toContain(supplier)
    expect(compaction.input).not.toHaveProperty('continues')
    expect(history.filter(entry => entry.kind === 'message.compaction')).toHaveLength(1)
    expect(sent[2]?.raw).toContain(SUMMARY)
  },
  240_000,
)
