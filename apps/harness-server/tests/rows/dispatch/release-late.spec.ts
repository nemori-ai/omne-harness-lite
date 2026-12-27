// @module-tag slow
// Starts the release tree: a dispatching call is stopped while its work goes on, and what comes of the work afterwards says which call it is of.
import { writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { expect, it } from 'vitest'
import type { GatewayScript } from '../../fixtures/model-gateway.ts'
import {
  historyOf,
  onReleaseTree,
  pollUntil,
  sse,
  toolCallsByRequest,
  type ReleaseTree,
} from '../../support/release-tree.ts'
import { DISPATCHED, call, outcomes, registryAs, settledWhen } from './release-support.ts'

const dispatch = (id: string, word: string) =>
  call(id, 'dispatch', { mode: 'delegate', agent: 'general-purpose', instruction: `Do ${word}.` })
const holds = (file: string) => ({
  id: `c_${file}`,
  tool: 'Shell',
  arguments: JSON.stringify({
    command: 'execute',
    intent: `wait for ${file}`,
    params: { script: `while [ ! -f ${file} ]; do sleep 0.1; done; echo ${file}` },
  }),
})
const stops = (id: string) => ({
  id: `c_stop_${id}`,
  tool: 'BkgToolCalls',
  arguments: JSON.stringify({ command: 'terminate', params: { id, reason: 'no need to wait' } }),
})

const picked = toolCallsByRequest(asked => {
  if (asked.mentions(DISPATCHED)) {
    const good = asked.mentions('Do the good one.')
    if (!asked.answered) return [holds(good ? 'go-good' : 'go-bad')]
    return good && !asked.mentions('c_report')
      ? [call('c_report', 'report', { text: 'the word is HERON' })]
      : []
  }
  if (!asked.mentions('late: two')) return []
  if (!asked.answered) return [dispatch('c_good', 'the good one'), dispatch('c_bad', 'the bad one')]
  return asked.mentions('c_stop_b1') ? [] : [stops('b1'), stops('b2')]
})
const noReply = {
  status: 200,
  contentType: 'text/event-stream',
  body: sse([{ model: 'm', choices: [{ delta: {}, finish_reason: 'stop' }] }]),
}
/** The agent of the bad one gets no reply after its first call: its run fails without a report. */
const script: GatewayScript = request =>
  request.asked.mentions(DISPATCHED) &&
  request.asked.mentions('Do the bad one.') &&
  request.asked.answered
    ? noReply
    : picked(request)

const letGo = (tree: ReleaseTree, file: string) =>
  writeFileSync(join(dirname(tree.storageRoot), 'workspace', file), '')

it(
  'names the call that stopped waiting by its short number, both with a report and with none',
  { timeout: 420_000 },
  async () => {
    const options = {
      script,
      permission: 'bypass-permissions',
      extraHistoryKinds: ['message.system_reminder'],
    }
    await onReleaseTree(options, async tree => {
      const parent = await tree.startSession('late: two')
      const registry = await registryAs(tree, parent)
      await pollUntil(
        'both calls to be told that they stopped waiting',
        () => historyOf(tree, parent),
        entries =>
          outcomes(entries).filter(text => text.includes('this call stopped waiting')).length === 2,
      )
      expect(await registry.made()).toHaveLength(2)
      letGo(tree, 'go-good')
      letGo(tree, 'go-bad')
      const { entries } = await settledWhen(
        tree,
        parent,
        'both ends of the work',
        ({ outcomes: said }) =>
          ['the word is HERON', 'No report of that dispatch will come'].every(words =>
            said.includes(words),
          ),
      )
      const told = outcomes(entries)
      const numbered = (id: string, words: string) =>
        told.filter(
          text =>
            text.startsWith(`This is background call ${id} (Agents dispatch: `) &&
            text.includes(words),
        )
      const good = numbered('b1', 'the word is HERON')
      expect(good).toHaveLength(1)
      expect(good[0]).toContain('(Agents dispatch: dispatch c_good).')
      const bad = numbered('b2', 'ended without a report')
      expect(bad).toHaveLength(1)
      expect(bad[0]).toMatch(/Why: run-failed: /u)
    })
  },
)
