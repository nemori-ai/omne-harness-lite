// @module-tag slow
// Starts the release tree: a loop reads who sent a message or a report from what the input carries, not from its words.
import { existsSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { GatewayScript } from '../../fixtures/model-gateway.ts'
import { savedTenant } from '../../r9/support.ts'
import {
  planner,
  extensions,
  files,
  plan,
  plannedFollowing,
  type PlannedCall,
} from '../../support/planned-model.ts'
import { tenantOf } from '../../support/protocol-clients.ts'
import {
  onReleaseTree,
  pollUntil,
  textsOf,
  toolCalls,
  toolCallsByRequest,
  toolLedger,
  type ReleaseTree,
} from '../../support/release-tree.ts'
import { DISPATCHED, endedAfter, registryAs, settledWhen } from './release-support.ts'

const OPTIONS = {
  permission: 'bypass-permissions',
  extraHistoryKinds: ['message.system_reminder'],
} as const

/** Says back, as JSON, what the producer of the message or report it takes said. */
const SAID = JSON.stringify({
  start: 'take',
  vars: { heard: null },
  nodes: {
    take: {
      kind: 'take',
      exits: {
        taken: {
          to: 'end',
          set: {
            heard:
              "json(answer.inputs.filter(i, i.source == 'dispatch.message' || i.source == 'dispatch.report')[0].said)",
          },
        },
      },
    },
    end: { kind: 'finish', reply: 'heard', exits: { vetoed: { to: 'end', back: 'budget' } } },
  },
})

const write = (path: string, text: string) =>
  files('write', { path, text, mode: 'create', parents: true })

const agents = (command: string, params: Record<string, unknown>): PlannedCall => ({
  tool: 'Agents',
  arguments: {
    command,
    params,
    ...(command === 'dispatch' ? { intent: 'dispatch for the test' } : {}),
  },
})

/** A dispatched agent first waits, in a Shell call, for a file the test writes; then it reports. */
function script(): Readonly<{ script: GatewayScript; release: (tree: ReleaseTree) => void }> {
  const child = toolCallsByRequest(asked => {
    if (!asked.answered)
      return [
        {
          id: 'c_wait',
          tool: 'Shell',
          arguments: JSON.stringify({
            command: 'execute',
            intent: 'wait for the test',
            params: { script: ': > running; while [ ! -f go ]; do sleep 0.1; done; echo released' },
          }),
        },
      ]
    if (asked.mentions('c_report')) return []
    return [
      {
        id: 'c_report',
        tool: 'Agents',
        arguments: JSON.stringify({ command: 'report', params: { text: 'the word is WREN' } }),
      },
    ]
  })
  const release = (tree: ReleaseTree) =>
    writeFileSync(join(dirname(tree.storageRoot), 'workspace', 'go'), '')
  return {
    script: request =>
      request.asked.mentions(DISPATCHED) ? child(request) : plannedFollowing(request),
    release,
  }
}

const replies = (entries: readonly { kind: string; payload: unknown }[]) =>
  entries
    .filter(entry => entry.kind === 'message.assistant')
    .map(entry => textsOf(entry.payload).join(''))

/** The reply the loop gave once it took the input, read as the JSON it said it in. */
async function saidBack(tree: ReleaseTree, session: string, what: string): Promise<unknown> {
  const seen = await settledWhen(tree, session, what, ({ entries }) =>
    replies(entries).some(text => text.startsWith('{')),
  )
  return JSON.parse(replies(seen.entries).find(text => text.startsWith('{')) ?? '')
}

describe('what a message and a report say as data, on the release tree (C2086)', () => {
  it(
    'a loop that takes a message reads who sent it, its definition, what it is to the receiver and its text; one that takes a late report reads the dispatch it is the report of',
    { tags: ['slow'], timeout: 420_000 },
    async () => {
      const { script: gateway, release } = script()
      const exitCode = await onReleaseTree({ ...OPTIONS, script: gateway }, async tree => {
        const created = await tree.cli([
          'create-session',
          '--definition',
          'general-purpose',
          '--model',
          'anthropic/claude-sonnet-5.6',
        ])
        expect(created.status, created.stderr).toBe(0)
        const helper = String(
          (JSON.parse(created.stdout) as { body: { session: string } }).body.session,
        )
        const published = await planner(tree)(
          helper,
          [
            write(
              'loops/said/LOOP.md',
              '---\nname: said\nsummary: Says back what was said.\n---\n',
            ),
          ],
          [write('loops/said/loop.json', SAID)],
          [
            extensions('publish', {
              id: 'op-said',
              category: 'LoopDefinition',
              name: 'said',
              dir: 'loops/said',
            }),
          ],
        )
        expect(published).toContain('done OmneExtensions publish')
        const tenant = tenantOf(savedTenant(tree.home))
        const select = async (session: string, controlId: string) =>
          expect(
            await tree.clients.session['select-loop']({ tenant, session, controlId, loop: 'said' }),
          ).toMatchObject({ outcome: 'succeeded' })

        // A late report: the parent stops waiting for it, picks the loop, then the child reports.
        const parent = await tree.startSession(
          plan([
            agents('dispatch', { mode: 'delegate', agent: 'coding', instruction: 'Say the word.' }),
          ]),
        )
        await pollUntil(
          'the dispatch call to wait for its report',
          () => ({
            phase: toolLedger(tree.storageRoot).find(row => row.tool === 'Agents')?.phase,
            stage: toolCalls(tree.storageRoot).find(row => row.tool === 'Agents')?.entry?.stage,
          }),
          seen => seen.phase === 'suspended' && seen.stage === 'parked',
        )
        const [dispatch] = await (await registryAs(tree, parent)).made()
        if (dispatch === undefined) throw new Error('the parent made no dispatch')
        const listed = await tree.cli(['calls', 'list', '--session', parent, '--json'])
        expect(listed.status, listed.stderr).toBe(0)
        const [reference] = (
          JSON.parse(listed.stdout) as { body: { calls: { producer: { call: string } }[] } }
        ).body.calls.map(item => item.producer.call)
        if (reference === undefined) throw new Error('the dispatch is not in the background')
        const stop = await tree.cli(['calls', 'stop', '--session', parent, '--call', reference])
        expect(stop.status, stop.stderr).toBe(0)
        await pollUntil(
          'the dispatch call to end',
          () => toolLedger(tree.storageRoot).find(row => row.tool === 'Agents'),
          row => row?.phase === 'settled',
        )
        await select(parent, 'c-parent')
        await pollUntil(
          'the dispatched agent to wait',
          () => existsSync(join(dirname(tree.storageRoot), 'workspace', 'running')),
          begun => begun,
        )
        // The loop picked is that of the next run: the one that hears of the stop would take the report itself.
        await settledWhen(
          tree,
          parent,
          'the run that heard of the stop to end',
          endedAfter('This is background call b1'),
        )
        release(tree)
        expect(await saidBack(tree, parent, 'the report as an input')).toEqual({
          from: dispatch.session,
          agent: 'coding',
          relation: 'child',
          text: 'the word is WREN',
          dispatch: dispatch.id,
        })

        // A message: the receiver runs the loop that reads it.
        const receiver = await tree.cli([
          'create-session',
          '--definition',
          'general-purpose',
          '--model',
          'anthropic/claude-sonnet-5.6',
        ])
        expect(receiver.status, receiver.stderr).toBe(0)
        const to = String(
          (JSON.parse(receiver.stdout) as { body: { session: string } }).body.session,
        )
        await select(to, 'c-receiver')
        const sender = await tree.startSession(
          plan([agents('message', { to, text: 'hello from the sender' })]),
        )
        expect(await saidBack(tree, to, 'the message as an input')).toEqual({
          from: sender,
          agent: 'general-purpose',
          relation: 'unrelated',
          text: 'hello from the sender',
        })
      })
      expect(exitCode).toBe(0)
    },
  )
})
