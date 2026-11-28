// @module-tag slow
// Starts the release tree: a session that chose a published program loop is driven by it to a reply, through a tool call admission lets out.
import { mkdtempSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { savedTenant } from '../../r9/support.ts'
import type { LoopExtensionDeclaration } from '@omne-harness/agent-contract'
import type { BuiltinExtensions } from '@omne-harness/loop-extension-contract'
import { askerIn, extensions, files, plannedModel } from '../../support/planned-calls.ts'
import { tenantOf as publishingTenantOf } from '../loop-extension/support.ts'
import { tenantOf } from '../../support/protocol-clients.ts'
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
const SCRIPT = `const taken = await take()
const read = await tool({
  name: 'Files',
  arguments: { command: 'read', intent: 'check the loop file', params: { path: 'loops/echo/LOOP.md' } },
})
const said = taken.inputs.map(input => input.text).join(' ')
const file = read.ok && read.text.includes('name: echo') ? 'reads back' : 'does not read: ' + read.text
return finish(\`you said: \${said}; the loop file \${file}\`)
`

const TALK = `---
name: talk
summary: Asks the model and acts what it proposes until it only talks.
---
`
const TALK_SCRIPT = `await take()
let reply = await model()
while (reply.actions.length > 0) {
  for (const action of reply.actions) await act(action)
  reply = await model()
}
return finish()
`

const GUARD: LoopExtensionDeclaration = {
  name: 'guard',
  position: 'before_action',
  power: 'veto',
  implementation: { kind: 'builtin', builtinName: 'guard' },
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
        const created = await ok(tree, ['create-session', '--definition', 'coding', ...at])
        const session = String(created.body['session'])
        const write = (path: string, text: string) =>
          files('write', { path, text, mode: 'create', parents: true })
        const published = await askerIn(tree)(
          session,
          [write('loops/echo/LOOP.md', LOOP)],
          [write('loops/echo/loop.ts', SCRIPT)],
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
        const created = await ok(tree, ['create-session', '--definition', 'coding', ...at])
        const session = String(created.body['session'])
        const write = (path: string, text: string) =>
          files('write', { path, text, mode: 'create', parents: true })
        const asker = askerIn(tree)
        const published = await asker(
          session,
          [write('loops/talk/LOOP.md', TALK)],
          [write('loops/talk/loop.ts', TALK_SCRIPT)],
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
})
