// @module-tag slow
// Starts the release tree: an agent asks how a loop definition is written and publishes the example help gives.
import { describe, expect, it } from 'vitest'
import { extensions } from '../support/planned-model.ts'
import { inWorkspace, write } from './support.ts'

const KINDS = [
  'take',
  'model',
  'tool',
  'agent',
  'select_loop',
  'chat',
  'decide',
  'finish',
  'fail',
  'map',
]
/** Named together at the first look; each is told in full at its own place. */
const RARER = ['embed', 'rerank', 'generate', 'workflow', 'live_open', 'live_say', 'live_end']

describe('how a loop definition is written, on the release tree (C211)', () => {
  it(
    'help names every kind of node with its outcomes, and the example it gives is published as it stands',
    { tags: ['slow'], timeout: 240_000 },
    () =>
      inWorkspace(async ask => {
        const helped = await ask([
          extensions('help', { name: 'publish', category: 'LoopDefinition' }),
        ])
        const lines = helped.split('\n').map(line => line.trimEnd())
        for (const kind of KINDS)
          expect(
            lines.some(line => line.startsWith(`- ${kind} (`)),
            kind,
          ).toBe(true)
        expect(helped).not.toContain('more lines')
        const rarer = lines.find(line => line.startsWith('Rarer kinds')) ?? ''
        for (const kind of RARER) expect(rarer, kind).toMatch(new RegExp(`\\b${kind}\\b`, 'u'))
        const live = await ask([
          extensions('help', { name: 'publish', category: 'LoopDefinition/live_open' }),
        ])
        expect(live).toContain('- live_open (model?, instructions,')
        expect(live).toContain('Outcomes: opened, failed, blocked.')
        const open = lines.indexOf('---')
        const close = lines.indexOf('---', open + 1)
        const declared = `${lines.slice(open, close + 1).join('\n')}\n`
        const from = lines.findIndex(line => line.startsWith('{ "start"'))
        const to = lines.findIndex((line, at) => at > from && line.startsWith('A graph is'))
        const graph = lines.slice(from, to).join('\n')
        const published = await ask(
          [write('work/careful/LOOP.md', declared), write('work/careful/loop.json', graph)],
          [
            extensions('publish', {
              id: 'op-loop-help',
              category: 'LoopDefinition',
              name: 'careful',
              dir: 'work/careful',
            }),
          ],
        )
        expect(published).toContain('done OmneExtensions publish')
      }),
  )
})
