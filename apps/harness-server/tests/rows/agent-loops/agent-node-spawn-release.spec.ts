// @module-tag slow
// Starts the release tree: a session takes a loop whose agent node spawns another agent without a definition. The
// child forks the conversation as it is now, and starts on the model and the effort the node names or the parent's.
import type { Asked } from '../../../src/lab/model-gateway/asked.ts'
import { DatabaseSync } from 'node:sqlite'
import { inflateRawSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { savedTenant } from '../../r9/support.ts'
import {
  planner,
  extensions,
  files,
  plan,
  plannedFollowing,
  type PlannedCall,
  loops,
} from '../../support/planned-model.ts'
import { sessionRef, tenantOf } from '../../support/protocol-clients.ts'
import {
  historyOf,
  onReleaseTree,
  pollUntil,
  sqliteFiles,
  textsOf,
  toolCallsByRequest,
  type ReleaseTree,
} from '../../support/release-tree.ts'
import type { GatewayScript } from '../../fixtures/model-gateway.ts'
import { DISPATCHED, call, registryAs, settled } from '../dispatch/release-support.ts'

const GLM53 = 'z-ai/glm-5.3'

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
const childAnswered = (asked: Asked) =>
  asked.said
    .slice(asked.said.findLastIndex(each => each.text.includes(DISPATCHED)))
    .some(each => each.from === 'tool')

/** The spawned agent reports, once `held` is over; every other request is the planned model's. GLM is served by Z.AI: its record pins that provider. */
function scripted(held: Promise<void> = Promise.resolve()) {
  const children: Asked[] = []
  const reporting = toolCallsByRequest(asked =>
    childAnswered(asked) ? [] : [call('c_report', 'report', { text: 'spawned' })],
  )
  const script: GatewayScript = async request => {
    const child = request.asked.mentions(DISPATCHED)
    if (child) {
      children.push(request.asked)
      await held
    }
    const answer = await (child ? reporting : plannedFollowing)(request)
    return request.asked.model === GLM53
      ? { ...answer, body: answer.body.replaceAll('"OpenAI"', '"Z.AI"') }
      : answer
  }
  return { script, children }
}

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
    [loops('use', { name: 'spawning' })],
  ]
}

/** Runs the loop once in a new session and gives what the spawn made: the child, its selection, its requests. */
async function spawnedIn(
  tree: ReleaseTree,
  named: Readonly<Record<string, string>>,
  before: (parent: string) => Promise<void>,
  meanwhile: (parent: string) => Promise<void> = async () => {},
) {
  const created = await tree.cli([
    'create-session',
    '--definition',
    'general-purpose',
    '--model',
    'anthropic/claude-sonnet-5.6',
  ])
  expect(created.status, created.stderr).toBe(0)
  const parent = String((JSON.parse(created.stdout) as { body: { session: string } }).body.session)
  await before(parent)
  const steps = loopSteps(named)
  expect(await planner(tree)(parent, ...steps)).toContain(
    'done Loops use loop=spawning changed=true',
  )

  const sent = await tree.cli(['send-input', '--session', parent, '--text', 'spawn it'])
  expect(sent.status, sent.stderr).toBe(0)
  await meanwhile(parent)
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
    [dispatch.session, 'general-purpose'],
  ])
  const selection = await client['read-model-selection']({
    tenant,
    session: sessionRef(dispatch.session),
  })
  if (selection.outcome !== 'succeeded') throw new Error(JSON.stringify(selection))
  return { said: plan(...steps), selection: selection.body, child: dispatch.session }
}

type Dispatched = Readonly<{
  call: string
  work: string
  continued?: Readonly<{ call: string }>
  lost: readonly Readonly<{ cause: string }>[]
}>

/** The dispatches of the release tree in the order they were prepared: the call, its run, what it continued, its losses. */
function dispatchesOf(tree: ReleaseTree): Dispatched[] {
  // A stored JSON cell is its text, or a byte 1 and the raw deflate of its text.
  const json = (cell: unknown) => {
    const bytes = Buffer.from(cell as Uint8Array | string)
    return JSON.parse((bytes[0] === 1 ? inflateRawSync(bytes.subarray(1)) : bytes).toString())
  }
  const rows: (Dispatched & { prepared: string })[] = []
  for (const file of sqliteFiles(tree.storageRoot)) {
    const db = new DatabaseSync(file, { readOnly: true, timeout: 5000 })
    try {
      const has = "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'md_dispatch_fact'"
      if (db.prepare(has).get() === undefined) continue
      const facts = 'SELECT f.call, f.prepared, f.fact, d.record FROM md_dispatch_fact f'
      const joined = `${facts} JOIN md_dispatch d ON d.call = f.call AND d.seq = f.seq`
      for (const row of db.prepare(joined).all()) {
        const record = json(row['record']) as { continued?: { call: string } }
        const fact = json(row['fact']) as {
          consumer: { work: string }
          cache?: { lost?: Dispatched['lost'] }
        }
        rows.push({
          call: String(row['call']),
          work: fact.consumer.work,
          prepared: String(row['prepared']),
          ...(record.continued === undefined ? {} : { continued: record.continued }),
          lost: fact.cache?.lost ?? [],
        })
      }
    } finally {
      db.close()
    }
  }
  return rows.sort((left, right) => left.prepared.localeCompare(right.prepared))
}

/**
 * A reply with no tool call that carries a reasoning state of its own, so it names the call that produced it. It
 * reports its usage as an upstream does: the forked session replays that state, and a request that replays a
 * state is metered by the output count of the call that produced it.
 */
function reasoned(answer: Awaited<ReturnType<GatewayScript>>, model: string, id: number) {
  if (answer.body.includes('tool_calls')) return answer
  const item = { type: 'reasoning.encrypted', id: `rs_${String(id)}`, index: 0, data: 'S' }
  const details = [{ ...item, format: 'openai-responses-v1' }]
  const from = { model }
  const state = { ...from, choices: [{ delta: { reasoning_details: details } }] }
  const usage = { prompt_tokens: 100, completion_tokens: 5, total_tokens: 105 }
  const counted = `data: ${JSON.stringify({ ...from, choices: [], usage })}\n\ndata: [DONE]`
  if (!answer.body.includes('data: [DONE]')) throw new Error('the scripted reply has no end mark')
  const body = answer.body.replace('data: [DONE]', counted)
  return { ...answer, body: `data: ${JSON.stringify(state)}\n\n${body}` }
}

describe('an agent node that spawns, on the release tree', () => {
  it(
    'gives the first request of the child the call its fork took over as the one it continues',
    { tags: ['slow'], timeout: 420_000 },
    async () => {
      const reporting = toolCallsByRequest(asked =>
        childAnswered(asked) ? [] : [call('c_report', 'report', { text: 'spawned' })],
      )
      let replies = 0
      const script: GatewayScript = async request => {
        if (request.asked.mentions(DISPATCHED)) return reporting(request)
        const { model } = request.asked
        return reasoned(await plannedFollowing(request), model, (replies += 1))
      }
      const options = { script, permission: 'bypass-permissions' }
      const exitCode = await onReleaseTree(options, async tree => {
        const { child } = await spawnedIn(tree, {}, async () => {})
        const started = (await historyOf(tree, child)).find(entry => entry.kind === 'run.started')
        const run = (started?.payload as { run?: string } | undefined)?.run
        if (run === undefined) throw new Error('the child started no run')
        const dispatches = dispatchesOf(tree)
        const at = dispatches.findIndex(dispatch => dispatch.work.startsWith(`${run}/`))
        const [parent, first] = [dispatches[at - 1], dispatches[at]]
        if (parent === undefined || first === undefined) throw new Error('no spawn')
        expect(first.continued?.call).toBe(parent.call)
        expect(first.lost.filter(part => part.cause === 'unexplained')).toEqual([])
      })
      expect(exitCode).toBe(0)
    },
  )

  it(
    'forks the conversation as it is now, on the model and the effort the node names',
    { tags: ['slow'], timeout: 420_000 },
    async () => {
      const { script, children } = scripted()
      const options = { script, permission: 'bypass-permissions' }
      const exitCode = await onReleaseTree(options, async tree => {
        const named = { model: `"${GLM53}"`, effort: '"max"' }
        const { said, selection } = await spawnedIn(tree, named, async () => {})
        expect([selection.model, selection.reasoningEffort]).toEqual([GLM53, 'max'])
        const [first] = children
        if (first === undefined) throw new Error('the child sent no request')
        expect([first.model, first.effort]).toEqual([GLM53, 'max'])
        const human = first.by('person').map(each => each.text)
        expect(human.filter(text => text === said)).toEqual([said])
      })
      expect(exitCode).toBe(0)
    },
  )

  it(
    'starts on the model and the effort of the parent when the node names neither',
    { tags: ['slow'], timeout: 420_000 },
    async () => {
      const held = Promise.withResolvers<void>()
      const { script, children } = scripted(held.promise)
      const options = { script, permission: 'bypass-permissions' }
      const exitCode = await onReleaseTree(options, async tree => {
        // A person sees in the list of background calls what the graph wrote, the errand of a node without a name.
        const seen = async (parent: string) => {
          const at = { tenant: tenantOf(savedTenant(tree.home)), session: sessionRef(parent) }
          const calls = await pollUntil(
            'the spawned agent to stand in the background',
            async () => {
              const listed = await tree.clients.session['list-background-calls'](at)
              return listed.outcome === 'succeeded' ? listed.body.calls : []
            },
            all => all.length > 0,
          ).finally(held.resolve)
          expect(calls.map(item => item.label)).toMatchObject([
            { tool: 'Agents', intent: 'report the word spawned' },
          ])
        }
        const choose = async (parent: string) => {
          const chosen = await tree.clients.session['select-model']({
            tenant: tenantOf(savedTenant(tree.home)),
            session: sessionRef(parent),
            controlId: 'choose',
            model: GLM53,
            reasoningEffort: 'max',
          })
          expect(chosen.outcome).toEqual('succeeded')
        }
        const { selection } = await spawnedIn(tree, {}, choose, seen)
        expect([selection.model, selection.reasoningEffort]).toEqual([GLM53, 'max'])
        const [first] = children
        if (first === undefined) throw new Error('the child sent no request')
        expect([first.model, first.effort]).toEqual([GLM53, 'max'])
      })
      expect(exitCode).toBe(0)
    },
  )
})
