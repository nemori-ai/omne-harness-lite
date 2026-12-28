// @module-tag slow
// Starts the release tree: an agent of another definition runs the workflow deep-research by its name. One part cannot be
// researched, the check of another gives nothing, and the result comes back all the same.
import { existsSync, mkdtempSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import type { GatewayScript } from '../../fixtures/model-gateway.ts'
import {
  plan,
  plannedFollowing,
  planner,
  skills,
  type PlannedCall,
} from '../../support/planned-model.ts'
import { onReleaseTree, toolCallsThenText, type ReleaseTree } from '../../support/release-tree.ts'
import { DISPATCHED, dispatchIn, registryAs, settledWhen } from './release-support.ts'

const REQUEST = 'Compare heat pumps in Japan and Germany, with "exact" figures'
const INPUT = JSON.stringify({
  request: REQUEST,
  context: '',
  folder: 'research/heat',
  result: 'heat.md',
})
const part = (name: string) => ({
  title: name,
  file: `research/heat/parts/${name}.md`,
  covers: `all about ${name}`,
})
const PLAN = {
  brief: 'research/heat/brief.md',
  folder: 'research/heat',
  result: 'heat.md',
  parts: ['japan', 'germany', 'costs'].map(part),
}
const LISTED = { members: [{ name: 'EcoCute', why: 'japan', source: '' }], sources: [] }
const CHECKED = { corrected: ['12 is 13'], unconfirmed: [], notes: '' }
const RESULT = { result: 'heat.md', open: ['the 2026 figure'], missing: [] }

/** What the agent of each step was told, by the step. */
type Steps = Record<'list' | 'plan' | 'research' | 'check' | 'whole', string[]>
const TOLD: Readonly<Record<keyof Steps, string>> = {
  list: 'Your step is a list of what belongs',
  plan: 'Your step is the plan',
  research: 'Your step is to research and write one part',
  check: 'Your step is to make it complete and right',
  whole: 'Your step is to make the result in',
}
const stepOf = (told: string): keyof Steps => {
  const step = (Object.keys(TOLD) as (keyof Steps)[]).find(each => told.includes(TOLD[each]))
  if (step === undefined) throw new Error(`no step of the workflow is told so: ${told}`)
  return step
}

const reportOf = (step: keyof Steps, told: string): Record<string, unknown> | string | null => {
  if (step === 'list') return told.includes('The specialists: who works') ? null : LISTED
  if (step === 'plan') return PLAN
  if (step === 'whole') return RESULT
  if (step === 'research')
    return told.includes('Your step is to research and write one part:\n\ngermany')
      ? null
      : 'written'
  return told.includes('parts/costs.md') ? null : CHECKED
}

const run: PlannedCall = {
  tool: 'DynamicWorkflow',
  arguments: {
    command: 'run',
    intent: 'research the question',
    params: { name: 'deep-research', input: INPUT },
  },
}

async function ok(tree: ReleaseTree, args: readonly string[]) {
  const ran = await tree.cli(args)
  expect(ran.status, ran.stderr).toBe(0)
  return JSON.parse(ran.stdout) as { body: Record<string, unknown> }
}

it(
  'any agent reads the method, and an agent of another definition runs the workflow by its name: every step has the words of the user whole, a part that fails and a check that fails stop nothing, and what is missing is told to the last step (DR-4)',
  { tags: ['slow'], timeout: 600_000 },
  async () => {
    const steps: Steps = { list: [], plan: [], research: [], check: [], whole: [] }
    const seen = new Set<string>()
    /** What the agent of a step answers. The first request of a dispatch is where its step was told. */
    const working: GatewayScript = request => {
      const { asked } = request
      const id = dispatchIn(asked)
      const told = asked.said.map(said => said.text).join('\n')
      const step = stepOf(told)
      if (id !== undefined && !seen.has(id)) {
        seen.add(id)
        steps[step].push(told)
      }
      const report = reportOf(step, told)
      if (report === null)
        return { status: 400, contentType: 'application/json', body: '{"error":{"message":"no"}}' }
      const text = typeof report === 'string' ? report : JSON.stringify(report)
      const call = { command: 'report', params: { text } }
      return toolCallsThenText(() => [
        { id: 'report', tool: 'Agents', arguments: JSON.stringify(call) },
      ])(request)
    }
    const exitCode = await onReleaseTree(
      {
        script: request =>
          request.asked.transcript.includes(DISPATCHED)
            ? working(request)
            : plannedFollowing(request),
        permission: 'bypass-permissions',
        extraHistoryKinds: ['message.system_reminder'],
      },
      async tree => {
        const project = realpathSync(mkdtempSync(join(tmpdir(), 'deep-research-release-')))
        const { workspace, instance } = (await ok(tree, ['workspace', 'register', project])).body
        const at = ['--workspace', String(workspace), '--instance', String(instance)]
        const sessionOf = async (definition: string) => {
          const made = await ok(tree, ['create-session', '--definition', definition, ...at])
          return String(made.body['session'])
        }
        const read = [skills('read', { skill: 'deep-research' })]
        const method = await planner(tree)(await sessionOf('coding'), read)
        expect(method).toContain('# Deep research')
        const directory = /^directory=(.+)$/mu.exec(method)?.[1] ?? ''
        expect(existsSync(join(directory, 'scripts/report.mjs')), directory).toBe(true)

        const session = await sessionOf('general-purpose')
        await ok(tree, ['send-input', '--session', session, '--text', plan([run])])
        const { outcomes } = await settledWhen(tree, session, 'the research to come back', seen =>
          seen.outcomes.includes('the 2026 figure'),
        )
        expect(outcomes).toContain('heat.md')
        const [made] = await (await registryAs(tree, session)).made()
        expect(made).toMatchObject({ mode: 'workflow', state: 'reported' })
        expect(JSON.parse(String(made?.report?.text))).toEqual({
          ...RESULT,
          next: expect.stringContaining('build the page'),
        })
      },
    )
    expect(exitCode).toBe(0)
    expect(Object.values(steps).map(told => told.length)).toEqual([3, 1, 3, 2, 1])
    for (const told of Object.values(steps).flat()) expect(told).toContain(JSON.stringify(REQUEST))
    expect(steps.plan[0]).toContain('EcoCute')
    const [whole = ''] = steps.whole
    expect(whole).toContain('12 is 13')
    expect(whole).toContain('nobody checked this part')
    expect(whole).toContain('"ok":false')
  },
)
