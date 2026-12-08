// @module-tag slow
// Starts the release tree: a session takes a loop whose agent node spawns another agent without a definition. The
// child forks the conversation as it is now, and starts on the model and the effort the node names or the parent's.
import { describe, expect, it } from 'vitest'
import { savedTenant } from '../../r9/support.ts'
import {
  askerIn,
  extensions,
  files,
  plan,
  plannedFollowing,
  type PlannedCall,
} from '../../support/planned-calls.ts'
import { sessionRef, tenantOf } from '../../support/protocol-clients.ts'
import {
  onReleaseTree,
  textsOf,
  toolCallsByRequest,
  type ReleaseTree,
} from '../../support/release-tree.ts'
import type { GatewayScript } from '../../fixtures/model-gateway.ts'
import { DISPATCHED, call, registryAs, settled } from '../dispatch/release-support.ts'

const GLM53 = 'z-ai/glm-5.3'
type Outbound = Readonly<{
  model: string
  reasoning?: { effort?: string }
  messages: readonly Readonly<{ role: string; content: unknown }>[]
}>

const front = (name: string, summary: string) => `---\nname: ${name}\nsummary: ${summary}\n---\n`
const leave = (out: string) => ({ to: 'end', set: { out } })
const finish = { kind: 'finish', reply: 'out', exits: { vetoed: { to: 'end', back: 'budget' } } }
const spawning = (named: Readonly<Record<string, string>>) =>
  JSON.stringify({
    start: 'take',
    vars: { out: null },
    nodes: {
      take: { kind: 'take', exits: { taken: { to: 'ask' } } },
      ask: {
        kind: 'agent',
        mode: 'spawn',
        instruction: '"report the word spawned"',
        ...named,
        exits: {
          report: leave('"the report: " + answer.data.report'),
          failed: leave('"failed: " + answer.text'),
          withdrawn: leave('"withdrawn"'),
          blocked: leave('"blocked: " + answer.text'),
        },
      },
      end: finish,
    },
  })

const write = (path: string, text: string) =>
  files('write', { path, text, mode: 'create', parents: true })

/** The child's own part of a request: what follows the message that handed it the work. */
const childAnswered = (body: string) =>
  body.slice(body.lastIndexOf(DISPATCHED)).includes('"role":"tool"')

/** The spawned agent reports; every other request is the planned model's. GLM is served by Z.AI: its record pins that provider. */
function scripted() {
  const children: Outbound[] = []
  const reporting = toolCallsByRequest(body =>
    childAnswered(body) ? [] : [call('c_report', 'report', { text: 'spawned' })],
  )
  const script: GatewayScript = async request => {
    const child = request.body.includes(DISPATCHED)
    if (child) children.push(JSON.parse(request.body) as Outbound)
    const answer = await (child ? reporting : plannedFollowing)(request)
    return request.body.includes(`"model":"${GLM53}"`)
      ? { ...answer, body: answer.body.replaceAll('"OpenAI"', '"Z.AI"') }
      : answer
  }
  return { script, children }
}

const textOf = (content: unknown) =>
  typeof content === 'string' ? content : JSON.stringify(content)

/** Publishes a loop that spawns as the node names, and makes the session use it: one run of planned calls. */
function loopSteps(named: Readonly<Record<string, string>>): PlannedCall[][] {
  return [
    [write('loops/spawning/LOOP.md', front('spawning', 'Spawns another agent.'))],
    [write('loops/spawning/loop.json', spawning(named))],
    [
      extensions('publish', {
        id: 'op-loop-spawning',
        category: 'LoopDefinition',
        name: 'spawning',
        dir: 'loops/spawning',
      }),
    ],
    [
      {
        tool: 'Tools',
        command: 'execute',
        params: { name: 'Loops', command: 'use', arguments: { name: 'spawning' } },
      },
    ],
  ]
}

/** Runs the loop once in a new session and gives what the spawn made: the child, its selection, its requests. */
async function spawnedIn(
  tree: ReleaseTree,
  named: Readonly<Record<string, string>>,
  before: (parent: string) => Promise<void>,
) {
  const created = await tree.cli(['create-session', '--definition', 'coding'])
  expect(created.status, created.stderr).toBe(0)
  const parent = String((JSON.parse(created.stdout) as { body: { session: string } }).body.session)
  await before(parent)
  const steps = loopSteps(named)
  expect(await askerIn(tree)(parent, ...steps)).toContain(
    'done Loops use loop=spawning changed=true',
  )

  const sent = await tree.cli(['send-input', '--session', parent, '--text', 'spawn it'])
  expect(sent.status, sent.stderr).toBe(0)
  const runs = (await settled(tree, parent, 2)).entries
  const ends = runs.filter(entry => entry.kind === 'run.terminal')
  expect(JSON.stringify(ends.at(-1)?.payload)).toContain('"completed"')
  const reply = runs.filter(entry => entry.kind === 'message.assistant').at(-1)
  expect(textsOf(reply?.payload)).toEqual(['the report: spawned'])

  const made = await (await registryAs(tree, parent)).made()
  expect(made.length).toEqual(1)
  const [dispatch] = made
  if (dispatch === undefined) throw new Error('no dispatch')
  const tenant = tenantOf(savedTenant(tree.home))
  const client = tree.clients.session
  const listed = await client['list-sessions']({
    tenant,
    cursor: null,
    parent: sessionRef(parent),
  })
  if (listed.outcome !== 'succeeded') throw new Error(JSON.stringify(listed))
  expect(listed.body.sessions.map(item => [item.session, item.definition])).toEqual([
    [dispatch.session, 'coding'],
  ])
  const selection = await client['read-model-selection']({
    tenant,
    session: sessionRef(dispatch.session),
  })
  if (selection.outcome !== 'succeeded') throw new Error(JSON.stringify(selection))
  return { said: plan(...steps), selection: selection.body }
}

describe('an agent node that spawns, on the release tree', () => {
  it(
    'forks the conversation as it is now, on the model and the effort the node names',
    { tags: ['slow'], timeout: 420_000 },
    async () => {
      const { script, children } = scripted()
      const options = { script, permission: 'bypass-permissions' }
      const exitCode = await onReleaseTree(options, async tree => {
        const named = { model: `"${GLM53}"`, effort: '"medium"' }
        const { said, selection } = await spawnedIn(tree, named, async () => {})
        expect([selection.model, selection.reasoningEffort]).toEqual([GLM53, 'medium'])
        // GLM 5.3 takes the unified medium as high on the wire.
        const [first] = children
        if (first === undefined) throw new Error('the child sent no request')
        expect([first.model, first.reasoning?.effort]).toEqual([GLM53, 'high'])
        const human = first.messages.filter(message => message.role === 'user')
        expect(human.map(message => textOf(message.content)).filter(text => text === said)).toEqual(
          [said],
        )
      })
      expect(exitCode).toBe(0)
    },
  )

  it(
    'starts on the model and the effort of the parent when the node names neither',
    { tags: ['slow'], timeout: 420_000 },
    async () => {
      const { script, children } = scripted()
      const options = { script, permission: 'bypass-permissions' }
      const exitCode = await onReleaseTree(options, async tree => {
        const choose = async (parent: string) => {
          const chosen = await tree.clients.session['select-model']({
            tenant: tenantOf(savedTenant(tree.home)),
            session: sessionRef(parent),
            controlId: 'choose',
            model: GLM53,
            reasoningEffort: 'medium',
          })
          expect(chosen.outcome).toEqual('succeeded')
        }
        const { selection } = await spawnedIn(tree, {}, choose)
        expect([selection.model, selection.reasoningEffort]).toEqual([GLM53, 'medium'])
        const [first] = children
        if (first === undefined) throw new Error('the child sent no request')
        expect([first.model, first.reasoning?.effort]).toEqual([GLM53, 'high'])
      })
      expect(exitCode).toBe(0)
    },
  )
})
