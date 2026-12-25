// @module-tag slow
// Starts the release tree: a definition that references many capabilities is published and a session is made with it.
import { describe, expect, it } from 'vitest'
import { cliOk, extensions } from '../support/planned-model.ts'
import { inWorkspace, write } from './support.ts'

const agentMd = (references: number) => `---
name: reviewer
type: master
summary: Reviews one file and reports what it found.
references:
${Array.from({ length: references }, (_, index) => `  - { category: tool, name: t${String(index)} }`).join('\n')}
---
You review code.
`

const publish = (id: string) =>
  extensions('publish', { id, category: 'AgentDefinition', name: 'reviewer', dir: 'work/reviewer' })

describe('a definition that references many capabilities, on the release tree', () => {
  it(
    'is published with 100 references and a session is made with it; over the bytes of a declaration the answer names the limit',
    { tags: ['slow'], timeout: 120_000 },
    async () => {
      await inWorkspace(async (ask, tree) => {
        const published = await ask(
          [write('work/reviewer/AGENT.md', agentMd(100))],
          [publish('op-1')],
        )
        expect(published).toContain('done OmneExtensions publish')
        const made = await cliOk(tree, ['create-session', '--definition', 'reviewer'])
        expect(made.outcome).toBe('succeeded')

        const refused = await ask(
          [write('work/wide/AGENT.md', agentMd(2500).replace('name: reviewer', 'name: wide'))],
          [
            extensions('publish', {
              id: 'op-2',
              category: 'AgentDefinition',
              name: 'wide',
              dir: 'work/wide',
            }),
          ],
        )
        expect(refused).toContain('more than 100000 bytes')
      })
    },
  )
})
