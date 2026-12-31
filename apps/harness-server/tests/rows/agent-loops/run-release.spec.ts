// @module-tag slow
// Starts the release tree: a session that chose a published program loop is driven by it to a reply, through a tool call admission lets out.
import { reactLoop } from '@omne-harness/agent-contract/testing'
import { mkdtempSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { savedTenant } from '../../r9/support.ts'
import type { LoopExtensionDeclaration, LoopPointPosition } from '@omne-harness/agent-contract'
import type { BuiltinExtensions } from '@omne-harness/loop-extension-contract'
import { planner, extensions, files, plannedModel } from '../../support/planned-model.ts'
import { tenantOf as publishingTenantOf } from '../loop-extension/support.ts'
import { tenantOf } from '../../support/protocol-clients.ts'
import { answerCard, pendingCard } from '../authorization/release-flow-support.ts'
import {
  historyOf,
  onReleaseTree,
  pollUntil,
  textsOf,
  type ReleaseTree,
} from '../../support/release-tree.ts'

const LOOP = `---
name: echo
summary: Says back what it was asked.
---
`
const kept = (name: string) => ({ to: 'end', set: { [name]: 'answer' } })
const finishing = (reply: string) => ({
  kind: 'finish',
  reply,
  exits: { vetoed: { to: 'end', back: 'budget' } },
})
const toolNode = (name: string, argument: unknown, into: string) => ({
  kind: 'tool',
  name: JSON.stringify(name),
  arguments: JSON.stringify(argument),
  exits: { result: kept(into), failed: kept(into), blocked: kept(into) },
})
// Takes the input, reads its own LOOP.md with Files, and says both back.
const GRAPH = JSON.stringify({
  start: 'take',
  vars: { said: null, read: null },
  nodes: {
    take: {
      kind: 'take',
      exits: { taken: { to: 'read', set: { said: 'answer.inputs[0].text' } } },
    },
    read: toolNode(
      'Files',
      { command: 'read', intent: 'check the loop file', params: { path: 'loops/echo/LOOP.md' } },
      'read',
    ),
    end: finishing(
      '"you said: " + said + "; the loop file " + (read.ok && read.text.contains("name: echo") ? "reads back" : "does not read: " + read.text)',
    ),
  },
})

const TALK = `---
name: talk
summary: Asks the model and acts what it proposes until it only talks.
---
`
const TALK_GRAPH = JSON.stringify(reactLoop())

const ASKER = `---
name: asker
summary: Runs a shell line itself, once a person lets it.
---
`
const ASKER_GRAPH = JSON.stringify({
  start: 'take',
  vars: { ran: null },
  nodes: {
    take: { kind: 'take', exits: { taken: { to: 'run' } } },
    run: toolNode(
      'Shell',
      {
        command: 'execute',
        intent: 'say it is done',
        params: { script: 'echo program-done', outside: 'host' },
      },
      'ran',
    ),
    end: finishing(
      'ran.ok && ran.text.contains("program-done") ? "it ran" : "it did not run: " + ran.text',
    ),
  },
})

const GUARD: LoopExtensionDeclaration = {
  name: 'guard',
  position: 'before_action',
  power: 'veto',
  implementation: { kind: 'builtin', builtinName: 'guard' },
}

const CAREFUL = `---
name: careful
summary: Lets a review point stop a draft before it is given.
points:
  - name: review
    side: before
    shape: { type: object, properties: { text: { type: string } }, required: [text] }
    allows: [veto]
---
`
const reviewed = (text: string, into: string, to: string) => ({
  kind: 'extend',
  point: 'review',
  side: 'before',
  object: `{"text": "${text} " + asked}`,
  exits: { passed: { to, set: { [into]: 'answer' } }, vetoed: { to, set: { [into]: 'answer' } } },
})
const CAREFUL_GRAPH = JSON.stringify({
  start: 'take',
  vars: { asked: null, first: null, second: null },
  nodes: {
    take: {
      kind: 'take',
      exits: { taken: { to: 'first', set: { asked: 'answer.inputs[0].text' } } },
    },
    first: reviewed('rough', 'first', 'second'),
    second: reviewed('fair', 'second', 'end'),
    end: finishing(
      '"first: " + (has(first.veto) ? first.veto : "passed") + "; second: " + (has(second.veto) ? second.veto : second.object.text)',
    ),
  },
})
const CRITIC: LoopExtensionDeclaration<LoopPointPosition> = {
  name: 'critic',
  position: 'careful.review',
  power: 'veto',
  implementation: { kind: 'builtin', builtinName: 'critic' },
}

async function ok(tree: ReleaseTree, args: readonly string[]) {
  const ran = await tree.cli(args)
  expect(ran.status, ran.stderr).toBe(0)
  return JSON.parse(ran.stdout) as { outcome: string; body: Record<string, unknown> }
}

describe('a program loop on the release tree', () => {
  it(
    'a session that chose it takes the input, reads a file through admission and replies from the script, with the model asked nothing',
    { tags: ['slow'], timeout: 420_000 },
    async () => {
      const project = realpathSync(mkdtempSync(join(tmpdir(), 'loop-run-')))
      const options = { script: plannedModel, permission: 'bypass-permissions' }
      const exitCode = await onReleaseTree(options, async tree => {
        const { workspace, instance } = (await ok(tree, ['workspace', 'register', project])).body
        const at = ['--workspace', String(workspace), '--instance', String(instance)]
        const created = await ok(tree, [
          'create-session',
          '--definition',
          'general-purpose',
          '--model',
          'anthropic/claude-sonnet-5.6',
          ...at,
        ])
        const session = String(created.body['session'])
        const write = (path: string, text: string) =>
          files('write', { path, text, mode: 'create', parents: true })
        const published = await planner(tree)(
          session,
          [write('loops/echo/LOOP.md', LOOP)],
          [write('loops/echo/loop.json', GRAPH)],
          [
            extensions('publish', {
              id: 'op-loop-run',
              category: 'LoopDefinition',
              name: 'echo',
              dir: 'loops/echo',
            }),
          ],
        )
        expect(published).toContain('done OmneExtensions publish')
        const tenant = tenantOf(savedTenant(tree.home))
        expect(
          await tree.clients.session['select-loop']({
            tenant,
            session,
            controlId: 'c-run',
            loop: 'echo',
          }),
        ).toMatchObject({ outcome: 'succeeded' })

        const asked = tree.modelAuthorizations().length
        const sent = await tree.cli([
          'send-input',
          '--session',
          session,
          '--text',
          'what was decided?',
        ])
        expect(sent.status, sent.stderr).toBe(0)
        const entries = await pollUntil(
          'the loop run to end',
          () => historyOf(tree, session),
          seen => seen.filter(entry => entry.kind === 'run.terminal').length >= 2,
        )
        const ended = entries.filter(entry => entry.kind === 'run.terminal').at(-1)
        expect(JSON.stringify(ended?.payload)).toContain('"completed"')
        const reply = entries.filter(entry => entry.kind === 'message.assistant').at(-1)
        expect(textsOf(reply?.payload)).toEqual([
          'you said: what was decided?; the loop file reads back',
        ])
        expect(tree.modelAuthorizations()).toHaveLength(asked)

        // C9: a tenant extension that vetoes at before_action blocks the program's own tool call.
        const builtins = tree.scope.get('loopExtensionBuiltins') as BuiltinExtensions
        builtins.register('guard', async () => ({
          kind: 'output',
          value: { kind: 'veto', reason: 'the guard does not let this file be read' },
        }))
        const publisher = await publishingTenantOf(tree)
        await publisher.publish(GUARD)
        await publisher.run('guard', true)
        const again = await tree.cli(['send-input', '--session', session, '--text', 'once more'])
        expect(again.status, again.stderr).toBe(0)
        const guarded = await pollUntil(
          'the guarded loop run to end',
          () => historyOf(tree, session),
          seen => seen.filter(entry => entry.kind === 'run.terminal').length >= 3,
        )
        const blocked = guarded.filter(entry => entry.kind === 'message.assistant').at(-1)
        expect(textsOf(blocked?.payload)).toEqual([
          'you said: once more; the loop file does not read: the guard does not let this file be read',
        ])

        // C10: a point the loop declares; the critic put there vetoes the rough draft and the script takes the other branch.
        await publisher.run('guard', false)
        const careful = String(
          (
            await ok(tree, [
              'create-session',
              '--definition',
              'general-purpose',
              '--model',
              'anthropic/claude-sonnet-5.6',
              ...at,
            ])
          ).body['session'],
        )
        const wrote = await planner(tree)(
          careful,
          [write('loops/careful/LOOP.md', CAREFUL)],
          [write('loops/careful/loop.json', CAREFUL_GRAPH)],
          [
            extensions('publish', {
              id: 'op-loop-careful',
              category: 'LoopDefinition',
              name: 'careful',
              dir: 'loops/careful',
            }),
          ],
        )
        expect(wrote).toContain('done OmneExtensions publish')
        builtins.register('critic', async input => {
          const text = String((input.subject as Readonly<{ text?: unknown }>).text)
          const value = text.startsWith('rough')
            ? { kind: 'veto', reason: 'too rough' }
            : { kind: 'observed' }
          return { kind: 'output', value }
        })
        await publisher.publish(CRITIC)
        await publisher.run('critic', true)
        expect(
          await tree.clients.session['select-loop']({
            tenant,
            session: careful,
            controlId: 'c-careful',
            loop: 'careful',
          }),
        ).toMatchObject({ outcome: 'succeeded' })
        const plan = await tree.cli(['send-input', '--session', careful, '--text', 'the plan'])
        expect(plan.status, plan.stderr).toBe(0)
        const reviewed = await pollUntil(
          'the careful loop run to end',
          () => historyOf(tree, careful),
          seen => seen.filter(entry => entry.kind === 'run.terminal').length >= 2,
        )
        const answered = reviewed.filter(entry => entry.kind === 'message.assistant').at(-1)
        expect(textsOf(answered?.payload)).toEqual(['first: too rough; second: fair the plan'])
      })
      expect(exitCode).toBe(0)
    },
  )

  it(
    'a model loop acts the tool call the model proposed through admission; history pairs it',
    { tags: ['slow'], timeout: 420_000 },
    async () => {
      const project = realpathSync(mkdtempSync(join(tmpdir(), 'loop-talk-')))
      const options = { script: plannedModel, permission: 'bypass-permissions' }
      const exitCode = await onReleaseTree(options, async tree => {
        const { workspace, instance } = (await ok(tree, ['workspace', 'register', project])).body
        const at = ['--workspace', String(workspace), '--instance', String(instance)]
        const created = await ok(tree, [
          'create-session',
          '--definition',
          'general-purpose',
          '--model',
          'anthropic/claude-sonnet-5.6',
          ...at,
        ])
        const session = String(created.body['session'])
        const write = (path: string, text: string) =>
          files('write', { path, text, mode: 'create', parents: true })
        const asker = planner(tree)
        const published = await asker(
          session,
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
        const tenant = tenantOf(savedTenant(tree.home))
        expect(
          await tree.clients.session['select-loop']({
            tenant,
            session,
            controlId: 'c-talk',
            loop: 'talk',
          }),
        ).toMatchObject({ outcome: 'succeeded' })

        const asked = tree.modelAuthorizations().length
        const read = await asker(session, [files('read', { path: 'loops/talk/LOOP.md' })])
        expect(read).toContain('name: talk')
        const entries = await historyOf(tree, session)
        const ended = entries.filter(entry => entry.kind === 'run.terminal').at(-1)
        expect(JSON.stringify(ended?.payload)).toContain('"completed"')
        const last = entries.filter(entry => entry.kind.startsWith('message.')).slice(-4)
        expect(last.map(entry => entry.kind)).toEqual([
          'message.user',
          'message.assistant',
          'message.tool',
          'message.assistant',
        ])
        const proposed = JSON.stringify(last[1]?.payload)
        const callId = /"callId":"([^"]+)"/u.exec(proposed)?.[1]
        expect(callId).toBeDefined()
        expect(JSON.stringify(last[2]?.payload)).toContain(`"callId":"${callId}"`)
        expect(tree.modelAuthorizations().length - asked).toBe(2)
      })
      expect(exitCode).toBe(0)
    },
  )

  it(
    'a program loop whose own tool call needs a person waits on the card, and goes on once the person answers through the CLI',
    { tags: ['slow'], timeout: 420_000 },
    async () => {
      const project = realpathSync(mkdtempSync(join(tmpdir(), 'loop-asker-')))
      const options = { script: plannedModel, permission: 'bypass-permissions' }
      const exitCode = await onReleaseTree(options, async tree => {
        const { workspace, instance } = (await ok(tree, ['workspace', 'register', project])).body
        const at = ['--workspace', String(workspace), '--instance', String(instance)]
        const created = await ok(tree, [
          'create-session',
          '--definition',
          'general-purpose',
          '--model',
          'anthropic/claude-sonnet-5.6',
          ...at,
        ])
        const session = String(created.body['session'])
        const write = (path: string, text: string) =>
          files('write', { path, text, mode: 'create', parents: true })
        const published = await planner(tree)(
          session,
          [write('loops/asker/LOOP.md', ASKER)],
          [write('loops/asker/loop.json', ASKER_GRAPH)],
          [
            extensions('publish', {
              id: 'op-loop-asker',
              category: 'LoopDefinition',
              name: 'asker',
              dir: 'loops/asker',
            }),
          ],
        )
        expect(published).toContain('done OmneExtensions publish')
        const tenant = tenantOf(savedTenant(tree.home))
        expect(
          await tree.clients.session['select-loop']({
            tenant,
            session,
            controlId: 'c-asker',
            loop: 'asker',
          }),
        ).toMatchObject({ outcome: 'succeeded' })
        const mode = (await ok(tree, ['read-permission-mode', '--session', session])).body
        await ok(tree, [
          'change-permission-mode',
          '--session',
          session,
          '--mode',
          'auto_permission',
          '--expected-revision',
          String(mode['revision']),
        ])

        const sent = await tree.cli(['send-input', '--session', session, '--text', 'run it'])
        expect(sent.status, sent.stderr).toBe(0)
        const card = await pendingCard(tree, session, 'the program call')
        await answerCard(tree, card, ['--option', 'allow-once'], 'reply-asker')
        const entries = await pollUntil(
          'the asker loop run to end',
          () => historyOf(tree, session),
          seen => seen.filter(entry => entry.kind === 'run.terminal').length >= 2,
        )
        const ended = entries.filter(entry => entry.kind === 'run.terminal').at(-1)
        expect(JSON.stringify(ended?.payload)).toContain('"completed"')
        const reply = entries.filter(entry => entry.kind === 'message.assistant').at(-1)
        expect(textsOf(reply?.payload)).toEqual(['it ran'])
        expect(await tree.cards({ sessionRef: session, states: ['pending'] })).toEqual([])
      })
      expect(exitCode).toBe(0)
    },
  )
})
