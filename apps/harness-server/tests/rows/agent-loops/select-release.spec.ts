// @module-tag slow
// Starts the release tree: a session selects a published loop definition through its protocol and with /loop.
import { straightLoop } from '@omne-harness/agent-contract/testing'
import { mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { userMessageId } from '@omne-harness/session-protocol'
import { describe, expect, it } from 'vitest'
import { savedTenant } from '../../r9/support.ts'
import { planner, extensions, files, plannedModel } from '../../support/planned-model.ts'
import { tenantOf } from '../../support/protocol-clients.ts'
import { onReleaseTree, type ReleaseTree } from '../../support/release-tree.ts'
import { treeOf } from '../media-intake/support.ts'

const LOOP = `---
name: careful
summary: Asks the model and replies.
---
`
const GRAPH = JSON.stringify(straightLoop(['take', 'model'], { reply: 'heard.text' }))

type Send = Parameters<ReleaseTree['clients']['session']['send-input']>[0]

async function ok(tree: ReleaseTree, args: readonly string[]) {
  const ran = await tree.cli(args)
  expect(ran.status, ran.stderr).toBe(0)
  return JSON.parse(ran.stdout) as { outcome: string; body: Record<string, unknown> }
}

describe('selecting a loop on the release tree', () => {
  it(
    'a session takes a published loop through its protocol and with /loop, reads it back, refuses a name it cannot take, and goes back with default',
    { tags: ['slow'], timeout: 420_000 },
    async () => {
      const project = realpathSync(mkdtempSync(join(tmpdir(), 'loop-select-')))
      writeFileSync(join(project, 'README.md'), '# project\n')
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
          [write('loops/careful/LOOP.md', LOOP)],
          [write('loops/careful/loop.json', GRAPH)],
          [
            extensions('publish', {
              id: 'op-loop-1',
              category: 'LoopDefinition',
              name: 'careful',
              dir: 'loops/careful',
            }),
          ],
        )
        expect(published).toContain('done OmneExtensions publish')

        const tenant = tenantOf(savedTenant(tree.home))
        const target = { tenant, session }
        const client = tree.clients.session
        const selected = async () =>
          ((await client['read-loop-selection'](target)) as { body: { loop: string | null } }).body
            .loop
        expect(await selected()).toBeNull()

        expect(
          await client['select-loop']({ ...target, controlId: 'c-1', loop: 'careful' }),
        ).toEqual({ outcome: 'succeeded', body: { controlId: 'c-1', loop: 'careful' } })
        expect(await selected()).toBe('careful')
        expect(
          await client['select-loop']({ ...target, controlId: 'c-1', loop: 'careful' }),
        ).toEqual({ outcome: 'succeeded', body: { controlId: 'c-1', loop: 'careful' } })
        expect(
          await client['select-loop']({ ...target, controlId: 'c-2', loop: 'careful' }),
        ).toEqual({ outcome: 'no-change', body: { loop: 'careful' } })
        expect(await client['select-loop']({ ...target, controlId: 'c-3', loop: 'nope' })).toEqual({
          outcome: 'invalid',
          body: { reason: 'unknown-name', detail: null, refusal: 'unknown-name' },
        })
        expect(await selected()).toBe('careful')

        const candidates = await tree.clients.slashCommand['read-candidates']({
          ...target,
          command: 'omne-official:loop',
          param: 0,
        } as never)
        expect(candidates).toEqual({
          outcome: 'succeeded',
          body: {
            candidates: [
              { value: 'careful', title: 'Asks the model and replies.', current: true },
              { value: 'default', title: '官方环' },
              { value: 'live', title: '通话' },
            ],
          },
        })

        const send = async (input: string, words: string) =>
          client['send-input']({
            ...target,
            acceptId: `accept-${input}`,
            inputId: input,
            message: treeOf({
              id: await userMessageId(input),
              role: 'user',
              blocks: [
                {
                  kind: 'text',
                  id: 'b1',
                  visibility: { toHuman: true, toModel: true },
                  text: words,
                },
              ],
            }),
          } as unknown as Send)
        expect(await send('in-loop-1', '/loop default')).toMatchObject({
          outcome: 'succeeded',
          body: { operation: { name: 'omne-official:loop', outcome: 'succeeded' } },
        })
        expect(await selected()).toBe('default')
        expect(await send('in-loop-2', '/loop careful')).toMatchObject({
          outcome: 'succeeded',
          body: { operation: { name: 'omne-official:loop', outcome: 'succeeded' } },
        })
        expect(await selected()).toBe('careful')
      })
      expect(exitCode).toBe(0)
    },
  )
})
