// @module-tag slow
// Starts the release tree: a resident MCP endpoint the definition names is registered after the session began; the next run
// adopts it, tells the model of it, and leaves the tool declarations of the epoch as they were.
import type { Asked } from '../../src/lab/model-gateway/asked.ts'
import { afterEach, describe, expect, it } from 'vitest'
import type { JsonValue } from '@omne-harness/json-text'
import { savedTenant } from '../r9/support.ts'
import { gateInForce } from '../support/gate-in-force.ts'
import { cliOk, extensions, plan } from '../support/planned-model.ts'
import { tenantOf } from '../support/protocol-clients.ts'
import { historyOf, pollUntil, type ReleaseTree } from '../support/release-tree.ts'
import { settled } from '../support/tools-flow.ts'
import { testPeer, type TestPeer } from '../rows/mcp/peer.ts'
import { inWorkspace, recordingModel, write } from './support.ts'

const AGENT_MD = `---
name: librarian
type: master
summary: Looks things up.
references:
  - { category: tool, name: Tools, resident: true }
  - { category: mcp, name: docs, resident: true }
  - { category: mcp, name: later, resident: true }
---
You look things up. MARK-LIBRARIAN
`

const text = (value: string): JsonValue => ({ kind: 'string', value })

const peers: TestPeer[] = []
afterEach(async () => {
  await Promise.all(peers.splice(0).map(peer => peer.close()))
})

/** Registers an endpoint for the tenant of the tree, gives it the address of the peer, and lets every call go. */
async function endpoint(tree: ReleaseTree, name: string, target: string): Promise<void> {
  const { assets } = tree.clients
  const tenant = tenantOf(savedTenant(tree.home))
  const created = await assets['create-asset']({
    tenant,
    operation: `create-${name}`,
    category: 'mcp',
    name,
    body: {
      kind: 'object',
      entries: [
        { key: 'name', value: text(name) },
        { key: 'transport', value: text('streamable-http') },
        { key: 'auth', value: text('none') },
      ],
    } as never,
  })
  expect(created).toMatchObject({ outcome: 'succeeded' })
  const owner = { kind: 'asset', category: 'mcp', name } as const
  for (const [item, value] of [
    ['target', { kind: 'ordinary', value: text(target) }],
    ['invoke', { kind: 'permission', pick: 'auto' }],
  ] as const) {
    const read = await settled(
      tree,
      `the setting ${item} of ${name} to be there`,
      () => assets['describe-setting']({ tenant, owner, item }),
      // The gate is in force only once the category's capabilities are adopted.
      answer =>
        item === 'invoke' ? gateInForce(answer) !== undefined : answer.outcome === 'succeeded',
    )
    if (read.outcome !== 'succeeded') throw new Error('unreachable')
    const written = await assets['set-setting']({
      tenant,
      owner,
      item,
      operation: `${name}-${item}`,
      expectedRevision: read.body.item.revision,
      value: value as never,
    })
    expect(written, `set ${item} of ${name}`).toMatchObject({ outcome: 'succeeded' })
  }
}

const NOTICE =
  /Tools this session adopted after its tool declarations were fixed: [^"\\]*?runs one\./gu
/** What a request tells the model of tools adopted after its declarations were fixed: each such notice, whole. */
const toldOf = (asked: Asked | undefined): string[] => asked?.transcript.match(NOTICE) ?? []

describe('a resident MCP endpoint registered after the session began, on the release tree', () => {
  it(
    'is judged at the next run with the definition unchanged: the run after it was registered is told of it, and declares what the run before declared',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      const model = recordingModel()
      const docs = await testPeer([
        { name: 'echo', description: 'Echoes the text.', answer: 'echo' },
      ])
      const later = await testPeer([{ name: 'look', description: 'Looks it up.', answer: 'echo' }])
      peers.push(docs, later)
      await inWorkspace(
        async (ask, tree) => {
          await endpoint(tree, 'docs', docs.target)
          await ask(
            [write('work/librarian/AGENT.md', AGENT_MD)],
            [
              extensions('publish', {
                id: 'op-1',
                category: 'AgentDefinition',
                name: 'librarian',
                dir: 'work/librarian',
              }),
            ],
          )
          const created = await cliOk(tree, ['create-session', '--definition', 'librarian'])
          const session = String(created.body['session'])
          const runs = (wanted: number) =>
            pollUntil(
              `run ${String(wanted)} of the librarian session to end`,
              () => historyOf(tree, session),
              all => all.filter(entry => entry.kind === 'run.terminal').length >= wanted,
            )
          const own = () => model.requests.filter(asked => asked.system.includes('MARK-LIBRARIAN'))
          await cliOk(tree, ['send-input', '--session', session, '--text', plan()])
          await runs(1)
          const first = own().at(-1)
          expect(first?.tools.map(tool => tool.name).sort()).toEqual(['Tools', 'mcp__docs'])

          await endpoint(tree, 'later', later.target)
          await cliOk(tree, ['send-input', '--session', session, '--text', 'and now'])
          await runs(2)
          expect(
            own()
              .at(-1)
              ?.tools.map(tool => tool.name)
              .sort(),
          ).toEqual(['Tools', 'mcp__docs'])
          // The model is told in the request of the run that adopts the endpoint, and not before.
          expect(toldOf(first)).toEqual([])
          expect(toldOf(own().at(-1))).toEqual([
            'Tools this session adopted after its tool declarations were fixed: mcp__later. They are not among your tool declarations until the history is next compacted. Until then call each through Tools: `inspect` shows a tool and its commands, `execute` runs one.',
          ])
        },
        { script: model.script },
      )
    },
  )
})
