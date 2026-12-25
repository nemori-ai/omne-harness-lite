// @module-tag slow
import {
  coverablePrefix,
  decodeCompactionOutcome,
  type CompactionRequest,
  type CompactionInput,
} from '@omne-harness/agent-contract'
import type { ModelClock } from '@omne-harness/model-contract/provider'
import { modelClockKey } from '@omne-harness/model-cordis-contract/cordis'
import { succeed } from '@omne-harness/operation-result'
import { rewriteItems } from '@omne-harness/request-context'
import { expect, it } from 'vitest'
import type { Asked } from '../../src/lab/model-gateway/asked.ts'
import { faceOf } from '../governance/tenant-settings-support.ts'
import { loginAccess } from '../model/public-stream-support.ts'
import {
  executionFailures,
  historyOf,
  onReleaseTree,
  pollUntil,
  sse,
  type Entry,
  type ReleaseTree,
} from '../support/release-tree.ts'
import type { SeenCompaction } from '../support/seen-compaction.ts'

// Its entries live an hour, and its window is a million tokens: the line is at 200,000 of them, of history alone.
const MODEL = 'anthropic/claude-haiku-5.5'
const SUMMARY = 'unused-summary-marker: what was said before is summed up here.'
const MINUTE = 60_000
const MADE_TO_FAIL = 'made-to-fail'

/** Sums up everything it may cover; a history that holds the word for it fails. */
function executor(compactions: SeenCompaction[]) {
  return () => ({
    async advance(named: CompactionRequest, input: CompactionInput, generation: unknown) {
      const request = { ...named, input }
      compactions.push(request)
      const { history, outputMessageId } = request.input
      const failed = {
        kind: 'failed',
        reason: 'execution-failed',
        diagnostic: 'the provider was told to fail',
      }
      const summary = { kind: 'text', id: 'summary', text: SUMMARY }
      const message = {
        role: 'compaction',
        id: outputMessageId,
        blocks: [{ ...summary, visibility: { toModel: true, toHuman: true } }],
        covers: { from: history.origin, to: coverablePrefix(history).at(-1) },
        retained: [...history.protected],
        derivation: generation,
      }
      const fails = JSON.stringify(history.entries).includes(MADE_TO_FAIL)
      const judged = decodeCompactionOutcome(
        JSON.stringify(fails ? failed : { kind: 'completed', message }),
      )
      if ('failure' in judged || judged.ok.kind === 'cancelled')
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

const kindsOf = (entries: readonly Entry[], kind: string) =>
  entries.filter(entry => entry.kind === kind)
const outcomes = (entries: readonly Entry[]) =>
  kindsOf(entries, 'run.terminal').map(
    entry => (entry.payload as { terminal: { outcome: string } }).terminal.outcome,
  )

/** Moves the clock Model reads and waits by ahead by so much, on top of what it was moved before. */
function aheadOf(tree: ReleaseTree) {
  const clock = tree.scope.get(modelClockKey) as unknown as Pick<ModelClock, 'now' | 'waitUntil'>
  const own = { now: clock.now, waitUntil: clock.waitUntil }
  let ahead = 0
  const moved = (instant: string, by: number) => new Date(Date.parse(instant) + by).toISOString()
  const ours = {
    now: () => moved(own.now(), ahead),
    waitUntil: (instant: string, signal: AbortSignal) =>
      own.waitUntil(moved(instant, -ahead), signal),
  }
  Object.assign(clock, ours)
  return (ms: number) => {
    ahead += ms
  }
}

async function setMinutes(tree: ReleaseTree, value: number) {
  const face = faceOf(tree)
  const owner = {
    kind: 'independent',
    providerId: 'context',
    definitionId: 'compact-before-rewrite',
  } as const
  const item = { ...(await loginAccess(tree)), owner, item: rewriteItems.unusedMinutes }
  const before = await face.describe(item)
  if (before.kind !== 'described') throw new Error(JSON.stringify(before))
  const written = await face.set({
    ...item,
    operation: `set-${String(value)}`,
    expectedRevision: before.item.revision,
    value: { kind: 'ordinary', value },
  })
  expect(written).toMatchObject({ kind: 'written' })
}

it('a session left unused past the life of its cache is compacted before its next request, and otherwise goes on as it was', async () => {
  const requests: Asked[] = []
  const compactions: SeenCompaction[] = []
  let reported = 0
  let said = ''
  await onReleaseTree(
    {
      permission: 'bypass-permissions',
      collaboration: 'co-work',
      model: MODEL,
      compactionProvider: {
        binding: {
          authority: 'release/rules',
          adoption: { owner: 'release-test', name: 'rules', revision: '1', digest: 'rules/1' },
        },
        inject: [],
        executor: executor(compactions),
      },
      script: ({ asked }) => {
        requests.push(asked)
        const { model } = asked
        // What the entry holds is counted by what was read and written: without both the size is only estimated.
        const usage = {
          prompt_tokens: reported,
          completion_tokens: 5,
          total_tokens: reported + 5,
          prompt_tokens_details: { cached_tokens: 0, cache_write_tokens: reported },
        }
        const content = `answer ${String(requests.length)} ${said}`
        const parts = content.match(/[^]{1,50000}/gu) ?? []
        return {
          status: 200,
          contentType: 'text/event-stream',
          body: sse([
            ...parts.map(part => ({
              model,
              provider: 'Anthropic',
              choices: [{ delta: { content: part } }],
            })),
            { choices: [{ delta: {}, finish_reason: 'stop' }], usage },
          ]),
        }
      },
    },
    async tree => {
      const wait = aheadOf(tree)
      /** One session of two rounds, the clock moved between them; answers what the second round came to. */
      const round = async (tokens: number, minutes: number, first = 'first words') => {
        reported = tokens
        said = 'a '.repeat(tokens)
        const session = await tree.startSession(first)
        const ends = (count: number) =>
          pollUntil(
            `run ${String(count)} of ${session} ends`,
            () => historyOf(tree, session),
            seen => outcomes(seen).length >= count,
          )
        await ends(1)
        said = ''
        wait(minutes * MINUTE)
        const [sent, compacted] = [requests.length, compactions.length]
        const more = await tree.cli(['send-input', '--session', session, '--text', 'back again'])
        expect(more.status, more.stderr).toBe(0)
        const history = await ends(2)
        expect(
          outcomes(history),
          JSON.stringify(kindsOf(history, 'run.terminal').map(entry => entry.payload)),
        ).toEqual(['completed', 'completed'])
        expect(requests).toHaveLength(sent + 1)
        const last = requests.at(-1)
        expect(last?.transcript).toContain('back again')
        return {
          asked: compactions.length - compacted,
          marked: kindsOf(history, 'message.compaction').length,
          over: last?.mentions(SUMMARY) === true && !last.mentions(first),
        }
      }
      const COMPACTED = { asked: 1, marked: 1, over: true }
      const AS_IT_WAS = { asked: 0, marked: 0, over: false }
      expect(await round(210_000, 61)).toEqual(COMPACTED)
      expect(await round(210_000, 56), 'the entry still lives').toEqual(AS_IT_WAS)
      expect(await round(120_000, 61), 'under the share').toEqual(AS_IT_WAS)
      const failed = await round(210_000, 61, MADE_TO_FAIL)
      expect(failed, 'a compaction that fails').toEqual({ asked: 1, marked: 0, over: false })
      await setMinutes(tree, 0)
      expect(await round(210_000, 600), 'switched off').toEqual(AS_IT_WAS)
      expect(executionFailures(tree.storageRoot)).toEqual([])
    },
  )
}, 480_000)
