// @module-tag slow
// The agent for office work on the release tree: it goes without a tool whose Plugin is taken out, the others go without it,
// and /work hands the matter of a conversation to it and brings the report back.
import { expect, it } from 'vitest'
import type { Asked } from '../../src/lab/model-gateway/asked.ts'
import { userMessageId } from '@omne-harness/session-protocol'
import { bodyOf, savedTenant } from '../r9/support.ts'
import { command, direct, plan, plannedStep } from '../support/planned-model.ts'
import { sessionRef, tenantOf } from '../support/protocol-clients.ts'
import {
  historyOf,
  onReleaseTree,
  onReleaseTreeRuns,
  pollUntil,
  toolCallsByRequest,
  toolResults,
  type ReleaseTree,
} from '../support/release-tree.ts'
import { partInput, sessionNamed, systemPart } from '../support/system-part.ts'
import { DISPATCHED, outcomesOf } from './dispatch/release-support.ts'
import { treeOf } from './media-intake/support.ts'

const WORK = "You are OMNE's agent for office work."
/** A model that the scripted gateway can answer as. */
const LUNA = 'openai/gpt-6-luna'

function listening() {
  const requests: Asked[] = []
  const script = toolCallsByRequest(asked => {
    requests.push(asked)
    return plannedStep(asked)
  })
  return { requests, script }
}
async function sessionOf(tree: ReleaseTree, definition: string) {
  const made = await tree.cli(['create-session', '--definition', definition, '--model', LUNA])
  expect(made.status, made.stderr + made.stdout).toBe(0)
  return String(bodyOf(made)['session'])
}
const endedIn = (tree: ReleaseTree, session: string, runs = 1) =>
  pollUntil(
    `run ${String(runs)} to end`,
    () => historyOf(tree, session),
    seen => seen.filter(({ kind }) => kind === 'run.terminal').length >= runs,
  )
async function said(tree: ReleaseTree, session: string, text: string) {
  const sent = await tree.cli(['send-input', '--session', session, '--text', text])
  expect(sent.status, sent.stderr + sent.stdout).toBe(0)
  return endedIn(tree, session)
}
const namesOf = (asked: Asked | undefined) => asked?.tools.map(({ name }) => name) ?? []
async function listed(tree: ReleaseTree, category: string): Promise<readonly string[]> {
  const answer = JSON.parse((await tree.cli(['asset', 'list', category, '--json'])).stdout)
  return answer.body.items.map(({ name }: { name: string }) => name)
}

it(
  'without the Plugin of LongRun the agent is started and does a small thing, that one tool short; without its own Plugin the others are as they were; put back, all are there (WK-3, OP-5)',
  { timeout: 360_000 },
  async () => {
    const { requests, script } = listening()
    const without = [['long-run'], ['work'], []]
    const withoutRows = (run: number) => without[run] ?? []
    const small = plan([
      command('Files', 'write', { path: 'note.md', text: 'done', mode: 'create' }, 'write it'),
    ])
    const ranWork = async (tree: ReleaseTree) => {
      const before = requests.length
      const entries = await said(tree, await sessionOf(tree, 'work'), small)
      expect(toolResults(entries).join('\n')).toContain('note.md')
      expect(requests[before]?.system).toContain(WORK)
      return namesOf(requests[before])
    }
    const short: string[] = []
    const exits = await onReleaseTreeRuns(
      { script, permission: 'bypass-permissions', withoutRows },
      [
        async tree => {
          short.push(...(await ranWork(tree)))
          expect(short).not.toContain('LongRun')
          expect(await listed(tree, 'AgentDefinition')).toContain('work')
        },
        async tree => {
          const definitions = await listed(tree, 'AgentDefinition')
          for (const gone of ['work', 'work-hand']) expect(definitions).not.toContain(gone)
          for (const name of ['general-purpose', 'coding', 'deep-research']) {
            const before = requests.length
            await said(tree, await sessionOf(tree, name), 'hi')
            expect(requests.length, name).toBeGreaterThan(before)
          }
        },
        async tree => {
          const whole = await ranWork(tree)
          expect(whole.filter(name => name !== 'LongRun')).toEqual(short)
          expect(whole).toContain('LongRun')
          expect(whole).not.toContain('IM')
        },
      ],
    )
    expect(exits).toEqual([0, 0, 0])
  },
)

const REPORT = 'The draft stands at /tmp/draft.md.'
const HANDS_ON = direct('Agents', {
  command: 'dispatch',
  intent: 'hand the matter over',
  params: { mode: 'delegate', agent: 'work', model: LUNA, instruction: 'Draft the notice.' },
})

/** The agent of the conversation hands the work on once it reads the prompt of /work; the one it is handed to reports. */
function handing() {
  const requests: Asked[] = []
  const script = toolCallsByRequest(asked => {
    requests.push(asked)
    if (asked.transcript.includes(DISPATCHED))
      return asked.answered
        ? []
        : [
            {
              id: 'call-report',
              tool: 'Agents',
              arguments: JSON.stringify({ command: 'report', params: { text: REPORT } }),
            },
          ]
    if (!asked.mentions('Hand this piece of work to the agent') || asked.answered) return []
    return [{ id: 'call-hand', tool: HANDS_ON.tool, arguments: JSON.stringify(HANDS_ON.arguments) }]
  })
  return { requests, script }
}
const OPTIONS = {
  permission: 'bypass-permissions',
  extraHistoryKinds: ['message.system_reminder'],
} as const

it.each([
  ['a conversation with a person', 'attended'],
  ['a conversation nobody attends', 'unattended'],
] as const)(
  '/work in %s hands the matter to the agent work, and its report comes back',
  { timeout: 240_000 },
  async (_where, attendance) => {
    const { requests, script } = handing()
    await onReleaseTree({ ...OPTIONS, script }, async tree => {
      let session: string
      if (attendance === 'attended') session = await sessionOf(tree, 'coding')
      else {
        const part = await systemPart(tree)
        session = sessionNamed('unattended-work')
        const created = await part.create(session, { attendance, initial: null })
        if (!('ok' in created)) throw new Error(JSON.stringify(created))
        expect(await part.accept(session, partInput('work-start', 'start'))).toHaveProperty('ok')
        await endedIn(tree, session)
      }
      const sent = await tree.clients.session['send-input']({
        tenant: tenantOf(savedTenant(tree.home)),
        session: sessionRef(session),
        acceptId: 'accept-work',
        inputId: 'in-work',
        message: treeOf({
          id: await userMessageId('in-work'),
          role: 'user',
          blocks: [
            {
              kind: 'text',
              id: 'b1',
              visibility: { toHuman: true, toModel: true },
              text: '/work 把通知起草出来',
            },
          ],
        }),
      } as never)
      expect(sent).toMatchObject({ outcome: 'succeeded' })
      expect(await outcomesOf(tree, session, 1)).toContain(REPORT)

      const asked = requests.find(({ transcript }) => transcript.includes('/work 把通知起草出来'))
      expect(asked?.transcript).toContain('reports back: 把通知起草出来')
      const child = requests.find(({ transcript }) => transcript.includes(DISPATCHED))
      expect(child?.system).toContain(WORK)
      expect(child?.transcript).toContain('Draft the notice.')
    })
  },
)

const FURTHER = 'Hand on further.'
const NOT_ITS_OWN = 'The tool call did not run: this session may not make it (admit).'
const HANDS_FURTHER = `Agents.dispatch({ mode: 'delegate', agent: 'work-hand', model: '${LUNA}', instruction: '${FURTHER}' })`

it(
  'work-hand hands nothing on: neither by a call of its own nor from a program (WK-2)',
  { timeout: 240_000 },
  async () => {
    const requests: Asked[] = []
    const toHand = { mode: 'delegate', agent: 'work-hand', model: LUNA }
    const call = (id: string, tool: string, args: object) => ({
      id,
      tool,
      arguments: JSON.stringify(args),
    })
    const script = toolCallsByRequest(asked => {
      requests.push(asked)
      if (!asked.transcript.includes(DISPATCHED)) return plannedStep(asked)
      if (asked.answered) return []
      const dispatch = { command: 'dispatch', intent: 'hand on' }
      return [
        call('call-further', 'Agents', {
          ...dispatch,
          params: { ...toHand, instruction: FURTHER },
        }),
        call('call-program', 'Code', {
          command: 'execute',
          intent: 'hand on',
          code: `return await ${HANDS_FURTHER}`,
        }),
      ]
    })
    await onReleaseTree({ ...OPTIONS, script }, async tree => {
      const session = await sessionOf(tree, 'coding')
      const params = { ...toHand, instruction: 'One part.' }
      const text = plan([
        direct('Agents', { command: 'dispatch', intent: 'hand a part on', params }),
      ])
      await said(tree, session, text)
      await outcomesOf(tree, session, 1)
      const tried = requests.find(asked => asked.mentions('call-program') && asked.answered)
      expect(tried?.by('tool').map(({ text: told }) => told)).toEqual([NOT_ITS_OWN, NOT_ITS_OWN])
      const further = requests.filter(
        ({ transcript }) =>
          transcript.split(DISPATCHED).slice(1).join().includes(FURTHER) &&
          !transcript.includes('One part.'),
      )
      expect(further).toEqual([])
    })
  },
)
