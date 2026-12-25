// @module-tag slow
import { writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { expect, it } from 'vitest'
import type { Asked } from '../../../src/lab/model-gateway/asked.ts'
import type { GatewayScript } from '../../../src/lab/model-gateway/gateway.ts'
import { bodyOf, type CliRun } from '../../r9/support.ts'
import { answeringDecisions } from '../../support/decisions-script.ts'
import {
  type Entry,
  historyOf,
  onReleaseTree,
  pollUntil,
  sse,
  toolResults,
  type ReleaseTree,
  type ScriptedToolCall,
} from '../../support/release-tree.ts'
import { DRAFT, WRITE } from '../goal/journey.ts'
import { FILED, misfiled } from '../../support/session-columns.ts'

const BATON = 'OMNE_CONTINUITY_BATON_V1'
const PADDING = 'memo '.repeat(8_000)
const LABEL = 'the monthly report'
const HERE = { mode: 'existing', sessionRef: 'current' }
const WORK = { kind: 'agent', instruction: DRAFT, session: HERE }
const DEFINITION = {
  label: LABEL,
  recurrence: { kind: 'once', localAt: '2099-01-01T09:00:00' },
  limits: { eligibleLimit: null, jobLimit: null, excludeDates: [] },
  purpose: {
    kind: 'execution',
    work: WORK,
    scope: { kind: 'fleet' },
    catchUp: { kind: 'none' },
    overlap: 'skip',
    misfire: { kind: 'lapse' },
  },
}
const DONE = /done Schedules create\n(.+)$/su

const schedules = (id: string, command: string, params: object): ScriptedToolCall => ({
  id,
  tool: 'Schedules',
  arguments: JSON.stringify({ command, params }),
})

/** The model says this much text beside its calls. */
function saying(asked: Asked, text: string, calls: readonly ScriptedToolCall[]) {
  const serving = { model: asked.model, provider: 'Moonshot AI' }
  const tool_calls = calls.map((call, index) => ({
    index,
    id: call.id,
    type: 'function',
    function: { name: call.tool, arguments: call.arguments },
  }))
  return {
    status: 200,
    contentType: 'text/event-stream',
    body: sse([
      { ...serving, choices: [{ delta: { content: text } }] },
      ...(calls.length === 0 ? [] : [{ ...serving, choices: [{ delta: { tool_calls } }] }]),
      { choices: [{ delta: {}, finish_reason: calls.length === 0 ? 'stop' : 'tool_calls' }] },
    ]),
  }
}

/** The agent makes a schedule for its own session and fills its context until the session hands off; the successor pauses that schedule; the round of the Job does the work. */
function agentScript(): GatewayScript {
  let made = ''
  let steps = 0
  return ({ asked }) => {
    const once = (call: ScriptedToolCall) =>
      saying(asked, 'done', asked.answerTo(call.id) === undefined ? [call] : [])
    if (asked.by('reminder').some(each => each.text.startsWith('A goal was set;')))
      return once(WRITE)
    if (asked.mentions(BATON))
      return once(schedules('call-pause', 'pause', { schedule: made, revision: 1 }))
    const answer = asked.answerTo('call-create')
    if (answer !== undefined && made === '')
      made =
        (JSON.parse(DONE.exec(answer)?.[1] ?? '{}') as { schedule?: string }).schedule ?? answer
    if (made === '') return once(schedules('call-create', 'create', { definition: DEFINITION }))
    steps += 1
    if (steps > 90) throw new Error('the long conversation did not hand off')
    const args = JSON.stringify({ command: 'unknown-command', params: {} })
    const fill = { id: `call-fill-${String(steps)}`, tool: 'Ask', arguments: args }
    return saying(asked, `STEP ${String(steps)}: ${PADDING}`, [fill])
  }
}

function succeeded(run: CliRun): Record<string, unknown> {
  expect(run.result?.['outcome'], run.stdout + run.stderr).toBe('succeeded')
  return bodyOf(run) as Record<string, unknown>
}
const count = (entries: readonly Entry[], kind: string) =>
  entries.filter(entry => entry.kind === kind).length
const quiet = (entries: readonly Entry[]) =>
  count(entries, 'run.started') > 0 &&
  count(entries, 'run.started') === count(entries, 'run.terminal')
const settled = (tree: ReleaseTree, session: string) =>
  pollUntil(`${session} to be quiet`, () => historyOf(tree, session), quiet)

it(
  'after a handoff the successor manages the schedule its work made, a Job for the old session runs once in the successor though the old one is archived, and each of the two sessions names that Job',
  { timeout: 600_000 },
  async () => {
    const options = {
      script: answeringDecisions(agentScript(), () => ({ criterion: 'holds' })),
      permission: 'bypass-permissions',
      model: 'moonshotai/kimi-k2.7-code',
      compactionTriggerPercent: '20',
      unacknowledgedResults: 8,
    }
    await onReleaseTree(options, async tree => {
      const origin = await tree.startSession(`Keep the monthly report going. ${PADDING}`)
      const sessions = async () =>
        succeeded(await tree.cli(['list-sessions']))['sessions'] as {
          session: string
          origin?: string | null
        }[]
      const successor = await pollUntil(
        'the session to hand off',
        async () => (await sessions()).find(item => item.origin === origin)?.session ?? '',
        found => found !== '',
      )
      await settled(tree, origin)
      const next = await settled(tree, successor)
      const listed = succeeded(await tree.cli(['schedule', 'list']))
      const [schedule] = listed['items'] as { schedule: string; label: string }[]
      const shown = succeeded(
        await tree.cli(['schedule', 'show', '--schedule', schedule?.schedule ?? '']),
      )
      expect([schedule?.label, shown['control']], toolResults(next).join('\n')).toEqual([
        LABEL,
        'paused',
      ])

      expect('ok' in (await tree.archive(origin))).toBe(true)
      const file = join(dirname(tree.home), 'work.json')
      const session = { mode: 'existing', sessionRef: origin }
      writeFileSync(file, JSON.stringify({ ...WORK, session }))
      const started = succeeded(
        await tree.cli(['schedule', 'start-job', '--work-file', file, '--start-id', 'after']),
      )
      const job = String(started['job'])
      const done = await pollUntil(
        'the Job to conclude',
        async () => succeeded(await tree.cli(['schedule', 'job', '--job', job])),
        read => read['state'] === 'concluded',
      )
      expect([done['outcome'], done['reason']]).toEqual(['succeeded', null])
      expect(done['where']).toMatchObject({ session: successor, account: { outcome: 'achieved' } })
      const after = await settled(tree, successor)
      expect(count(after, 'run.started')).toBe(2)
      expect(count(await historyOf(tree, origin), 'run.started')).toBe(1)
      const runs = after.filter(entry => entry.kind === 'run.started')
      expect(done['where']).toMatchObject({ account: { run: runs.at(-1)?.payload['run'] } })

      for (const named of [origin, successor]) {
        const jobs = succeeded(await tree.cli(['schedule', 'session-jobs', '--session', named]))
        expect((jobs['items'] as { job: string }[]).map(item => item.job)).toEqual([job])
      }
      expect(misfiled(tree.storageRoot, { origin, successor })).toEqual(FILED)
    })
  },
)
