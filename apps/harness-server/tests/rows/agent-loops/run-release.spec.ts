// @module-tag slow
// Starts the release tree: a session that chose a published program loop is driven by it to a reply, through a tool call admission lets out.
import { mkdtempSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { savedTenant } from '../../r9/support.ts'
import { askerIn, extensions, files, plannedModel } from '../../support/planned-calls.ts'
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
      })
      expect(exitCode).toBe(0)
    },
  )
})
