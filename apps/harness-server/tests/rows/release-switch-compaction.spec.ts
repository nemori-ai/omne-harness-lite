// @module-tag slow
import type { Context } from '@deepseek-ai/cordis'
import {
  coverablePrefix,
  decodeCompactionOutcome,
  type CompactionRequest,
} from '@omne-harness/agent-contract'
import type { ModelProfiles } from '@omne-harness/model-contract/provider'
import { modelProfilesKey } from '@omne-harness/model-cordis-contract/cordis'
import { ModelProfilesLocalPlugin } from '@omne-harness/model-host-local/cordis'
import { succeed } from '@omne-harness/operation-result'
import { expect, it } from 'vitest'
import type { Asked } from '../../src/lab/model-gateway/asked.ts'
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

const BEFORE = 'anthropic/claude-haiku-5.5'
const AFTER = 'anthropic/claude-sonnet-5.6'
const SUMMARY = 'switch-summary-marker: what was said before is summed up here.'
const FIRST = 'first-words-marker'

type Resolve = ModelProfiles<unknown>['resolve']
const now = { gone: false }

/** The official profiles, with the model before taken away while the test says so. */
class TakingAway extends ModelProfilesLocalPlugin {
  constructor(ctx: Context, config: ConstructorParameters<typeof ModelProfilesLocalPlugin>[1]) {
    super(ctx, config)
    const official = this.resolve
    const resolve: Resolve = async input =>
      input.route === BEFORE && now.gone
        ? { ok: { kind: 'absent', reason: 'withdrawn' } }
        : official(input)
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
function rulesExecutor(compactions: CompactionRequest[]) {
  return () => ({
    async advance(request: CompactionRequest, generation: unknown) {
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

const provider = (compactions: CompactionRequest[]) => ({
  binding: {
    authority: 'release/rules',
    adoption: { owner: 'release-test', name: 'rules', revision: '1', digest: 'rules/1' },
  },
  inject: [],
  executor: rulesExecutor(compactions),
})

const outcomes = (entries: readonly Entry[]) =>
  entries
    .filter(entry => entry.kind === 'run.terminal')
    .map(entry => (entry.payload as { terminal: { outcome: string } }).terminal.outcome)

/** A session of two rounds on one model, the model changed, and one round more; any share of the window calls for a compaction first. */
async function switched(gone: boolean) {
  const requests: Asked[] = []
  const compactions: CompactionRequest[] = []
  now.gone = false
  let history: readonly Entry[] = []
  await onReleaseTree(
    {
      permission: 'bypass-permissions',
      collaboration: 'co-work',
      model: BEFORE,
      compactionProvider: provider(compactions),
      compactionReloadPercent: '0',
      ...TAKING_AWAY,
      script: ({ asked }) => {
        requests.push(asked)
        const serving = { model: asked.model, provider: 'Anthropic' }
        return {
          status: 200,
          contentType: 'text/event-stream',
          body: sse([
            { ...serving, choices: [{ delta: { content: `answer ${String(requests.length)}` } }] },
            {
              choices: [{ delta: {}, finish_reason: 'stop' }],
              usage: { prompt_tokens: 400, completion_tokens: 30, total_tokens: 430 },
            },
          ]),
        }
      },
    },
    async tree => {
      await setModelSwitches(tree, { [BEFORE]: true, [AFTER]: true })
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
      const session = await tree.startSession(FIRST)
      await ends(1)
      await cli(['send-input', '--session', session, '--text', 'second words'])
      await ends(2)
      await cli(['select-model', '--session', session, '--model', AFTER])
      now.gone = gone
      await cli(['send-input', '--session', session, '--text', 'third words'])
      history = await ends(3)
      expect(executionFailures(tree.storageRoot)).toEqual([])
    },
  )
  now.gone = false
  return { requests, compactions, history }
}

it('C19: a change of the model compacts first for the model before, and the model after is sent what the compaction left', async () => {
  const { requests, compactions, history } = await switched(false)
  expect(outcomes(history)).toEqual(['completed', 'completed', 'completed'])
  expect(requests.map(asked => asked.model)).toEqual([BEFORE, BEFORE, AFTER])
  expect(compactions).toHaveLength(1)
  const [{ input }] = compactions as [CompactionRequest]
  expect(JSON.stringify(input.target.profile.profile.definition.suppliers)).toContain(
    'claude-haiku-5.5',
  )
  expect(input.continues).toMatchObject({ change: 'none' })
  expect(history.filter(entry => entry.kind === 'message.compaction')).toHaveLength(1)
  expect(requests[2]?.transcript).toContain(SUMMARY)
}, 240_000)

it('C19: where the model before is not to be had, nothing is compacted and the model changes as it always did', async () => {
  const { requests, compactions, history } = await switched(true)
  expect(outcomes(history)).toEqual(['completed', 'completed', 'completed'])
  expect(requests.map(asked => asked.model)).toEqual([BEFORE, BEFORE, AFTER])
  expect(compactions).toEqual([])
  expect(history.filter(entry => entry.kind === 'message.compaction')).toEqual([])
  expect(requests[2]?.transcript).not.toContain(SUMMARY)
  expect(requests[2]?.transcript).toContain(FIRST)
}, 240_000)
