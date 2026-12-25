// @module-tag slow
// Starts the release tree: an agent writes a loop definition in its workspace and publishes it with OmneExtensions.
import { mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { planner, extensions, files, plannedModel } from '../../support/planned-model.ts'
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
const again = { to: 'model', back: 'budget' }
const ended = { to: 'end' }
// Asks the model and acts what it proposes; a reply that proposes nothing goes to the point review, and ends once that passes.
const CAREFUL_GRAPH = {
  start: 'take',
  vars: { reply: null },
  nodes: {
    take: { kind: 'take', exits: { taken: { to: 'model' } } },
    model: {
      kind: 'model',
      exits: {
        reply: [
          { when: 'size(answer.actions) > 0', set: { reply: 'answer' }, to: 'act' },
          { set: { reply: 'answer' }, to: 'review' },
        ],
        truncated: [
          { when: 'size(answer.actions) > 0', set: { reply: 'answer' }, to: 'act' },
          again,
        ],
        interrupted: ended,
        no_reply: ended,
        not_taken: ended,
        rejected: again,
        lost: again,
        needs_compaction: ended,
        blocked: ended,
      },
    },
    act: { kind: 'act', actions: 'reply.actions.map(action, action.id)', exits: { done: again } },
    review: {
      kind: 'extend',
      point: 'review',
      side: 'before',
      object: '{"text": reply.text}',
      exits: { passed: ended, vetoed: again },
    },
    end: { kind: 'finish', reply: 'reply.text', exits: { vetoed: again } },
  },
}
const GRAPH = JSON.stringify(CAREFUL_GRAPH, null, 2)
const CAREFUL = { category: 'LoopDefinition', name: 'careful' } as const

async function ok(tree: ReleaseTree, args: readonly string[]) {
  const ran = await tree.cli(args)
  expect(ran.status, ran.stderr).toBe(0)
  return JSON.parse(ran.stdout) as { outcome: string; body: Record<string, unknown> }
}

describe('loop definitions on the release tree', () => {
  it(
    'an agent publishes a loop definition and reads its points back; a broken one is refused with the reason, a graph that fails its check with every place (C4)',
    { tags: ['slow'], timeout: 420_000 },
    async () => {
      const project = realpathSync(mkdtempSync(join(tmpdir(), 'loop-release-')))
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
        const ask = planner(tree)
        const session = String(created.body['session'])
        const write = (path: string, text: string) =>
          files('write', { path, text, mode: 'create', parents: true })

        const published = await ask(
          session,
          [write('loops/careful/LOOP.md', LOOP)],
          [write('loops/careful/loop.json', GRAPH)],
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
          [write('loops/sloppy/loop.json', GRAPH)],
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

        const heard = Object.fromEntries(
          Object.entries(CAREFUL_GRAPH.nodes.model.exits).filter(([outcome]) => outcome !== 'lost'),
        )
        const holed = {
          ...CAREFUL_GRAPH,
          nodes: {
            ...CAREFUL_GRAPH.nodes,
            model: { kind: 'model', exits: heard },
            end: { kind: 'finish', reply: 'reply.text', exits: {} },
          },
        }
        const unchecked = await ask(
          session,
          [write('loops/holed/LOOP.md', LOOP.replace('name: careful', 'name: holed'))],
          [write('loops/holed/loop.json', JSON.stringify(holed))],
          [
            extensions('publish', {
              id: 'op-loop-3',
              category: 'LoopDefinition',
              name: 'holed',
              dir: 'loops/holed',
            }),
          ],
        )
        expect(unchecked).toContain('loop.json: model: lost: there is no exit for "lost"')
        expect(unchecked).toContain('end: vetoed: there is no exit for "vetoed"')
        expect(unchecked).not.toContain('"changed":true')
      })
      expect(exitCode).toBe(0)
    },
  )
})
