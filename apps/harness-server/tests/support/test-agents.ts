import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { agentBodyContract } from '@omne-harness/agent-contract'
import { agentDefinitionsPoint } from '@omne-harness/agent-cordis-contract/cordis'
import { officialPlugin } from '@omne-harness/plugin-official/cordis'
import { onTestFinished } from 'vitest'
import { officialRow } from '../../src/official-plugins.ts'
import type { AddedRow } from './release-tree.ts'

type Head = Readonly<{ summary?: string; [field: string]: unknown }>

/** Agent definitions of a test, brought to the official layer beside those of the release: the head of each by its name. */
export function testAgents(heads: Readonly<Record<string, Head>>): AddedRow {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'test-agents-')))
  onTestFinished(() => rmSync(root, { recursive: true, force: true }))
  for (const [name, head] of Object.entries(heads)) {
    mkdirSync(join(root, name))
    const written = { name, type: 'master', summary: 'An agent of a test.', ...head }
    writeFileSync(join(root, name, 'AGENT.md'), `---\n${JSON.stringify(written)}\n---\n\nAnswer.\n`)
  }
  const definition = officialRow(
    officialPlugin({
      name: 'test-agents',
      summary: 'The agents of a test.',
      root: pathToFileURL(`${root}/`),
      members: Object.keys(heads).map(name => ({
        point: agentDefinitionsPoint.name,
        key: name,
        directory: name,
        contract: agentBodyContract(),
      })),
    }),
  )
  return { id: 'test-agents', plugin: 'test-agents', config: {}, definition }
}
