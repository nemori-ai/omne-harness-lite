// @module-tag slow
// Starts the release tree: a session that selected no loop runs the one its Agent definition names, and a default loop the definition cannot give what it uses is refused when the Run opens.
import { mkdtempSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { savedTenant } from '../../r9/support.ts'
import { planner, extensions, files, plannedModel } from '../../support/planned-model.ts'
import { tenantOf } from '../../support/protocol-clients.ts'
import {
  historyOf,
  onReleaseTree,
  pollUntil,
  textsOf,
  type ReleaseTree,
} from '../../support/release-tree.ts'

const finishing = (reply: string) => ({
  kind: 'finish',
  reply,
  exits: { vetoed: { to: 'end', back: 'budget' } },
})

const PLAIN = JSON.stringify({
  start: 'take',
  vars: { said: null },
  nodes: {
    take: {
      kind: 'take',
      exits: { taken: { to: 'end', set: { said: 'answer.inputs[0].text' } } },
    },
    end: finishing('"plain: " + said'),
  },
})

// Names the tool Shell in the graph itself, so a definition that does not reference Shell cannot run it.
const kept = { to: 'end', set: { ran: 'answer' } }
const NEEDY = JSON.stringify({
  start: 'take',
  vars: { ran: null },
  nodes: {
    take: { kind: 'take', exits: { taken: { to: 'run' } } },
    run: {
      kind: 'tool',
      name: JSON.stringify('Shell'),
      arguments: JSON.stringify({
        command: 'execute',
        intent: 'say it ran',
        params: { script: 'echo needy-ran' },
      }),
      exits: { result: kept, failed: kept, blocked: kept },
    },
    end: finishing('"needy: " + ran.text'),
  },
})

// The advance tries the start again after 1, 5 and 30 seconds before it gives up and says so.
const GIVES_UP_WITHIN_MS = 90_000

const loopMd = (name: string, summary: string) => `---\nname: ${name}\nsummary: ${summary}\n---\n`

const agentMd = (name: string, loops: string) => `---
name: ${name}
type: master
summary: Says back what it is told.
${loops}
references:
  - { category: tool, name: Files, resident: true }
---
You say back what you are told.
`

async function ok(tree: ReleaseTree, args: readonly string[]) {
  const ran = await tree.cli(args)
  expect(ran.status, ran.stderr).toBe(0)
  return JSON.parse(ran.stdout) as { outcome: string; body: Record<string, unknown> }
}

const write = (path: string, text: string) =>
  files('write', { path, text, mode: 'create', parents: true })

const publish = (category: string, name: string, dir: string) =>
  extensions('publish', { id: `op-${name}`, category, name, dir })

describe('the loop a Run adopts on the release tree', () => {
  it(
    'a session that selected none runs the default loop of its Agent definition and goes back to it when the selection is cleared; a session is created with a loop that fits and refused one that does not; a default loop the definition cannot run is not opened',
    { tags: ['slow'], timeout: 420_000 },
    async () => {
      const project = realpathSync(mkdtempSync(join(tmpdir(), 'loop-adopt-')))
      const options = { script: plannedModel, permission: 'bypass-permissions' }
      const exitCode = await onReleaseTree(options, async tree => {
        const { workspace, instance } = (await ok(tree, ['workspace', 'register', project])).body
        const at = ['--workspace', String(workspace), '--instance', String(instance)]
        const create = async (definition: string) =>
          String(
            (await ok(tree, ['create-session', '--definition', definition, ...at])).body['session'],
          )
        const helper = await create('general-purpose')
        const published = await planner(tree)(
          helper,
          [write('loops/plain/LOOP.md', loopMd('plain', 'Says the input back.'))],
          [write('loops/plain/loop.json', PLAIN)],
          [publish('LoopDefinition', 'plain', 'loops/plain')],
          [write('loops/needy/LOOP.md', loopMd('needy', 'Runs a shell line itself.'))],
          [write('loops/needy/loop.json', NEEDY)],
          [publish('LoopDefinition', 'needy', 'loops/needy')],
          [
            write(
              'agents/plainer/AGENT.md',
              agentMd('plainer', 'defaultLoop: plain\nallowedLoops: [plain, default]'),
            ),
          ],
          [publish('AgentDefinition', 'plainer', 'agents/plainer')],
          [write('agents/picky/AGENT.md', agentMd('picky', 'defaultLoop: needy'))],
          [publish('AgentDefinition', 'picky', 'agents/picky')],
        )
        expect(published).toContain('done OmneExtensions publish')

        const tenant = tenantOf(savedTenant(tree.home))
        const client = tree.clients.session
        const selected = async (session: string) =>
          (
            (await client['read-loop-selection']({ tenant, session })) as {
              body: { loop: string | null }
            }
          ).body.loop
        const say = async (session: string, text: string) => {
          const sent = await tree.cli(['send-input', '--session', session, '--text', text])
          expect(sent.status, sent.stderr).toBe(0)
        }
        const repliesAfter = async (session: string, runs: number) => {
          const entries = await pollUntil(
            `run ${String(runs)} of ${session} to end`,
            () => historyOf(tree, session),
            seen => seen.filter(entry => entry.kind === 'run.terminal').length >= runs,
          )
          const ended = entries.filter(entry => entry.kind === 'run.terminal').at(-1)
          expect(JSON.stringify(ended?.payload)).toContain('"completed"')
          return textsOf(
            entries.filter(entry => entry.kind === 'message.assistant').at(-1)?.payload,
          )
        }

        const asked = tree.modelAuthorizations().length
        const plainer = await create('plainer')
        expect(await selected(plainer)).toBeNull()
        await say(plainer, 'hello')
        expect(await repliesAfter(plainer, 1)).toEqual(['plain: hello'])

        expect(
          await client['select-loop']({
            tenant,
            session: plainer,
            controlId: 'c-1',
            loop: 'default',
          }),
        ).toMatchObject({ outcome: 'succeeded' })
        expect(await selected(plainer)).toBe('default')
        expect(
          await client['select-loop']({ tenant, session: plainer, controlId: 'c-2', loop: null }),
        ).toEqual({ outcome: 'succeeded', body: { controlId: 'c-2', loop: null } })
        expect(await selected(plainer)).toBeNull()
        await say(plainer, 'again')
        expect(await repliesAfter(plainer, 2)).toEqual(['plain: again'])
        expect(tree.modelAuthorizations()).toHaveLength(asked)

        // SE-45: a session is created with a loop that fits its definition, and runs on it; one that does not fit is not created, and is not selected later.
        const started = String(
          (
            await ok(tree, [
              'create-session',
              '--definition',
              'general-purpose',
              '--model',
              'anthropic/claude-sonnet-5.6',
              '--loop',
              'plain',
              ...at,
            ])
          ).body['session'],
        )
        expect(await selected(started)).toBe('plain')
        await say(started, 'from the start')
        expect(await repliesAfter(started, 1)).toEqual(['plain: from the start'])
        expect(tree.modelAuthorizations()).toHaveLength(asked)
        const lacking =
          'the definition does not allow the loop needy; the definition references no tool named Shell'
        const refused = await tree.cli([
          'create-session',
          '--definition',
          'plainer',
          '--loop',
          'needy',
          ...at,
        ])
        expect(JSON.parse(refused.stdout)).toMatchObject({
          outcome: 'invalid',
          body: { loop: { reason: 'not-allowed', detail: lacking } },
        })
        expect(
          await client['select-loop']({
            tenant,
            session: plainer,
            controlId: 'c-3',
            loop: 'needy',
          }),
        ).toEqual({
          outcome: 'invalid',
          body: { reason: 'disabled', detail: lacking, refusal: 'not-allowed' },
        })
        expect(await selected(plainer)).toBeNull()

        // A default loop that names a tool the definition does not reference: the Run is opened neither on it nor on the official loop.
        // What is missing is said in the answer of the adoption (the cases of `agent-host-local`); the outlet names the step and the reason only.
        const picky = await create('picky')
        await say(picky, 'hi')
        const gaveUp = () =>
          tree.records.filter(
            record =>
              record.kind === 'telemetry' &&
              record['name'] === 'omne.session.diagnostic' &&
              JSON.stringify(record['work']).includes(picky),
          )
        const until = Date.now() + GIVES_UP_WITHIN_MS
        while (gaveUp().length === 0 && Date.now() < until)
          await new Promise(resolve => setTimeout(resolve, 500))
        expect(gaveUp().map(record => record['fields'])).toContainEqual({
          owner: 'C2',
          step: 'invoke',
          reason: 'retries-exhausted',
        })
        const entries = await historyOf(tree, picky)
        expect(entries.filter(entry => entry.kind === 'message.assistant')).toEqual([])
        expect(tree.modelAuthorizations()).toHaveLength(asked)
      })
      expect(exitCode).toBe(0)
    },
  )
})
