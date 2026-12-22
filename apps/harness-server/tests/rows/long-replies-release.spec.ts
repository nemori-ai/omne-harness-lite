// @module-tag slow
import { readdirSync, readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import type { Asked } from '../../src/lab/model-gateway/asked.ts'
import {
  executionFailures,
  historyOf,
  onReleaseTree,
  pollUntil,
  sse,
  type Entry,
} from '../support/release-tree.ts'

const MODEL = 'minimax/minimax-m4'
const DIRECTORY = new URL(
  '../../../../packages/model/pi-ai-minimax/tests/fixtures/long-replies/',
  import.meta.url,
)
const NAMES = readdirSync(DIRECTORY)
  .toSorted()
  .map(file => file.replace(/\.sse\.gz$/u, ''))
const streamOf = (name: string) =>
  gunzipSync(readFileSync(new URL(`${name}.sse.gz`, DIRECTORY))).toString('utf8')

const CUT = 'Your previous reply stopped at the output limit of the model'
const WHOLE_CALLS: Readonly<Record<string, string>> = {
  'drb-idx-1-last': 'Files',
  'drb-idx-2': 'Files',
  'drb-idx-6': 'Files',
  'tb-batched-eval-parity': 'Shell',
  'tb-cad-model': 'Shell',
}
const HALF_CALLS: Readonly<Record<string, string>> = { 'tb-data-anonymization': 'Shell' }

const outcomes = (entries: readonly Entry[]) =>
  entries
    .filter(entry => entry.kind === 'run.terminal')
    .map(entry => (entry.payload as { terminal: { outcome: string } }).terminal.outcome)
const toolsAnswered = (entries: readonly Entry[]) =>
  entries.filter(entry => entry.kind === 'message.tool').length

describe('eleven real long replies of minimax-m4, replayed on the release tree', () => {
  it(
    'ends no round for its length: a whole call is run, a reply cut at the output limit is told to the model and the round goes on',
    { tags: ['slow'], timeout: 600_000 },
    async () => {
      const sent = new Map<string, Asked[]>()
      await onReleaseTree(
        {
          permission: 'bypass-permissions',
          model: MODEL,
          unacknowledgedResults: 4,
          script: ({ asked }) => {
            const name = NAMES.find(item => asked.mentions(`replay ${item} now`))
            if (name === undefined) throw new Error('a request for no replayed session')
            const requests = sent.get(name) ?? []
            sent.set(name, [...requests, asked])
            return {
              status: 200,
              contentType: 'text/event-stream',
              body:
                requests.length === 0
                  ? streamOf(name)
                  : sse([
                      {
                        model: MODEL,
                        provider: 'Minimax',
                        choices: [{ delta: { content: 'done' } }],
                      },
                      { choices: [{ delta: {}, finish_reason: 'stop' }] },
                    ]),
            }
          },
        },
        async tree => {
          for (const name of NAMES) {
            const session = await tree.startSession(`replay ${name} now`)
            const history = await pollUntil(
              `the round of ${name} ends`,
              () => historyOf(tree, session),
              entries => outcomes(entries).length >= 1,
            )
            const [, second] = sent.get(name) ?? []
            const whole = WHOLE_CALLS[name]
            const half = HALF_CALLS[name]
            expect({ name, outcomes: outcomes(history) }).toEqual({ name, outcomes: ['completed'] })
            expect({ name, requests: sent.get(name)?.length }).toEqual({ name, requests: 2 })
            expect({ name, tools: toolsAnswered(history) }).toEqual({
              name,
              tools: whole === undefined ? 0 : 1,
            })
            expect({ name, told: second?.mentions(CUT) }).toEqual({
              name,
              told: whole === undefined,
            })
            if (half !== undefined)
              expect(second?.transcript).toContain(
                `These tool calls arrived only in part and were not run: ${half}.`,
              )
          }
          expect(executionFailures(tree.storageRoot)).toEqual([])
        },
      )
    },
  )
})
