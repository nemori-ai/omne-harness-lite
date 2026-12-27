// @module-tag slow
// Starts the release tree: a session on a loop that dispatched another session has its run cancelled.
import { reactLoop } from '@omne-harness/agent-contract/testing'
import { writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { savedTenant } from '../../r9/support.ts'
import { planner, extensions, files, plannedModel } from '../../support/planned-model.ts'
import { tenantOf } from '../../support/protocol-clients.ts'
import {
  historyOf,
  onReleaseTree,
  pollUntil,
  textsOf,
  toolCallsByRequest,
  toolLedger,
  type ReleaseTree,
} from '../../support/release-tree.ts'
import type { GatewayScript } from '../../fixtures/model-gateway.ts'
import { DISPATCHED, call, registryAs, settled } from '../dispatch/release-support.ts'

const TALK = `---
name: talk
summary: Asks the model and acts what it proposes until it only talks.
---
`
const TALK_GRAPH = JSON.stringify(reactLoop({ finish: 'the talk loop took it' }))

const inWorkspace = (tree: ReleaseTree, file: string) =>
  join(dirname(tree.storageRoot), 'workspace', file)

const waitFor = (id: string, file: string) => ({
  id,
  tool: 'Shell',
  arguments: JSON.stringify({
    command: 'execute',
    intent: `wait for ${file}`,
    params: { script: `while [ ! -f ${file} ]; do sleep 0.1; done; echo ${file}` },
  }),
})

// The dispatched agent waits in a Shell call for a file the test writes, then reports; the parent dispatches
// and holds its run in a Shell call of its own. A plan publishes the loop first.
const picked = toolCallsByRequest(asked => {
  if (asked.mentions(DISPATCHED)) {
    if (!asked.answered) return [waitFor('c_wait', 'go')]
    if (!asked.mentions('c_report'))
      return [call('c_report', 'report', { text: 'the word is HERON' })]
    return []
  }
  if (asked.mentions('loops: delegate') && !asked.answered)
    return [
      call('c_dispatch', 'dispatch', {
        mode: 'delegate',
        agent: 'general-purpose',
        instruction: 'Say the word.',
      }),
      waitFor('c_hold', 'hold'),
    ]
  return []
})
const script: GatewayScript = request =>
  request.asked.mentions('PLAN ') ? plannedModel(request) : picked(request)

const createOnSonnet = (tree: ReleaseTree) =>
  tree.cli([
    'create-session',
    '--definition',
    'general-purpose',
    '--model',
    'anthropic/claude-sonnet-5.6',
  ])

async function cancelFirstRun(tree: ReleaseTree, session: string): Promise<void> {
  const started = (await historyOf(tree, session)).find(entry => entry.kind === 'run.started')
  const cancelled = await tree.cli([
    'cancel-run',
    '--session',
    session,
    '--run',
    String(started?.payload['run']),
    '--urgency',
    'graceful',
  ])
  expect(cancelled.status, cancelled.stderr).toBe(0)
}

describe('a loop whose run is cancelled after it dispatched', () => {
  it(
    'ends cancelled; the dispatched session is not cancelled, and its report is taken afterwards',
    { tags: ['slow'], timeout: 420_000 },
    async () => {
      const options = { script, permission: 'bypass-permissions' }
      const exitCode = await onReleaseTree(options, async tree => {
        const created = await createOnSonnet(tree)
        expect(created.status, created.stderr).toBe(0)
        const publisher = String(
          (JSON.parse(created.stdout) as { body: { session: string } }).body.session,
        )
        const write = (path: string, text: string) =>
          files('write', { path, text, mode: 'create', parents: true })
        const published = await planner(tree)(
          publisher,
          [write('loops/talk/LOOP.md', TALK)],
          [write('loops/talk/loop.json', TALK_GRAPH)],
          [
            extensions('publish', {
              id: 'op-loop-talk',
              category: 'LoopDefinition',
              name: 'talk',
              dir: 'loops/talk',
            }),
          ],
        )
        expect(published).toContain('done OmneExtensions publish')

        const opened = await createOnSonnet(tree)
        expect(opened.status, opened.stderr).toBe(0)
        const parent = String(
          (JSON.parse(opened.stdout) as { body: { session: string } }).body.session,
        )
        expect(
          await tree.clients.session['select-loop']({
            tenant: tenantOf(savedTenant(tree.home)),
            session: parent,
            controlId: 'c-talk',
            loop: 'talk',
          }),
        ).toMatchObject({ outcome: 'succeeded' })
        const sent = await tree.cli([
          'send-input',
          '--session',
          parent,
          '--text',
          'loops: delegate',
        ])
        expect(sent.status, sent.stderr).toBe(0)

        const registry = await registryAs(tree, parent)
        const [dispatch] = await pollUntil(
          'the parent to dispatch',
          () => registry.made(),
          made => made.length === 1,
        )
        if (dispatch === undefined) throw new Error('the registry has no dispatch of the parent')
        await pollUntil(
          'the dispatched session to start',
          () => registry.shown(dispatch.id),
          shown => shown.state === 'started',
        )
        await pollUntil(
          'the Shell calls of both sessions to run',
          () => toolLedger(tree.storageRoot).filter(row => row.tool === 'Shell'),
          rows => rows.filter(row => row.execution === 'live').length === 2,
        )

        await cancelFirstRun(tree, parent)
        const cancelled = await settled(tree, parent)
        expect(
          JSON.stringify(cancelled.entries.find(entry => entry.kind === 'run.terminal')),
        ).toContain('"outcome":"cancelled"')
        const made = await pollUntil(
          'the session of the dispatch to be made',
          () => registry.shown(dispatch.id),
          shown => shown.state !== 'accepted',
        )
        expect(made.state).toBe('started')

        writeFileSync(inWorkspace(tree, 'go'), '')
        expect(await registry.delivered(dispatch.id)).toMatchObject({
          state: 'reported',
          report: { text: 'the word is HERON', origin: 'report' },
        })
        const next = await settled(tree, parent, 2)
        const ends = next.entries.filter(entry => entry.kind === 'run.terminal')
        expect(JSON.stringify(ends.at(-1)?.payload)).toContain('"completed"')
        // Only the chosen loop says this: the runs were the loop's, not the current loop's.
        const reply = next.entries.filter(entry => entry.kind === 'message.assistant').at(-1)
        expect(textsOf(reply?.payload)).toEqual(['the talk loop took it'])
      })
      expect(exitCode).toBe(0)
    },
  )
})
