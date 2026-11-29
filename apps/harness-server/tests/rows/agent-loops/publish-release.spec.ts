// @module-tag slow
// Starts the release tree: an agent writes a loop definition in its workspace and publishes it with OmneExtensions.
import { mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { askerIn, extensions, files, plannedModel } from '../../support/planned-calls.ts'
import { onReleaseTree, type ReleaseTree } from '../../support/release-tree.ts'

const LOOP = `---
name: careful
summary: Asks the model, and lets a review point stop a reply before it is given.
points:
  - name: review
    side: before
    shape: { type: object, properties: { text: { type: string } } }
    allows: [rewrite, veto]
    rewritable: [[text]]
  - { name: noted, side: after, shape: { type: object } }
---
Asks the model until it has no more actions, then lets the review point look at the reply.
`
const SCRIPT = `await take()
for (;;) {
  const reply = await model()
  if (reply.actions.length > 0) { await act({ ids: reply.actions.map(action => action.id) }); continue }
  const review = await extend({ point: 'review', object: { text: reply.text } })
  if (!review.veto) return finish(reply.text)
}
`
const CAREFUL = { category: 'LoopDefinition', name: 'careful' } as const

async function ok(tree: ReleaseTree, args: readonly string[]) {
  const ran = await tree.cli(args)
  expect(ran.status, ran.stderr).toBe(0)
  return JSON.parse(ran.stdout) as { outcome: string; body: Record<string, unknown> }
}

describe('loop definitions on the release tree', () => {
  it(
    'an agent publishes a loop definition and reads its points back; a broken one is refused with the reason',
    { tags: ['slow'], timeout: 420_000 },
    async () => {
      const project = realpathSync(mkdtempSync(join(tmpdir(), 'loop-release-')))
      writeFileSync(join(project, 'README.md'), '# project\n')
      const options = { script: plannedModel, permission: 'bypass-permissions' }
      const exitCode = await onReleaseTree(options, async tree => {
        const { workspace, instance } = (await ok(tree, ['workspace', 'register', project])).body
        const at = ['--workspace', String(workspace), '--instance', String(instance)]
        const created = await ok(tree, ['create-session', '--definition', 'coding', ...at])
        const ask = askerIn(tree)
        const session = String(created.body['session'])
        const write = (path: string, text: string) =>
          files('write', { path, text, mode: 'create', parents: true })

        const published = await ask(
          session,
          [write('loops/careful/LOOP.md', LOOP)],
          [write('loops/careful/loop.ts', SCRIPT)],
          [extensions('categories', {})],
          [extensions('publish', { id: 'op-loop-1', ...CAREFUL, dir: 'loops/careful' })],
          [extensions('show', CAREFUL)],
        )
        expect(published).toMatch(/^LoopDefinition\s/mu)
        expect(published).toContain('done OmneExtensions publish')
        expect(published).toMatch(/"id":"op-loop-1".*"changed":true/u)
        expect(published).toContain('done OmneExtensions show')
        expect(published).toContain('点 review')
        expect(published).toContain('前置；可改写 text，可否决')
        expect(published).toContain('点 noted')

        const refused = await ask(
          session,
          [
            write(
              'loops/sloppy/LOOP.md',
              LOOP.replace('name: careful', 'name: sloppy').replace(
                '{ name: noted, side: after, shape: { type: object } }',
                '{ name: noted, side: after, shape: { type: object }, allows: [veto] }',
              ),
            ),
          ],
          [write('loops/sloppy/loop.ts', SCRIPT)],
          [
            extensions('publish', {
              id: 'op-loop-2',
              category: 'LoopDefinition',
              name: 'sloppy',
              dir: 'loops/sloppy',
            }),
          ],
        )
        expect(refused).toContain('the point "noted" is after: it cannot allow veto')
      })
      expect(exitCode).toBe(0)
    },
  )
})
