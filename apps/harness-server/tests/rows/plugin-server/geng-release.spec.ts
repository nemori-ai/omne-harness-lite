// @module-tag slow
// C21: a plugin's block holds what the plugin keeps; missing until it keeps something; another tenant has no such block; what it holds changes no release (I-13).
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import {
  runtimeContextTenantBlocksKey,
  runtimeContextTenantScopeKey,
  type RuntimeContextTenantBlocksService,
  type RuntimeContextTenantScopeService,
} from '@omne-harness/runtime-context-cordis-contract/cordis'
import { describe, expect, it } from 'vitest'
import { tenantScopeIssuerOf } from '../../../src/entry/principals.ts'
import { uploadPlugin } from '../../support/plugin-packages.ts'
import {
  onReleaseTree,
  pollUntil,
  toolCallsByRequest,
  type ReleaseTree,
} from '../../support/release-tree.ts'
import { lastMessageOf, lastResult, recoveryOf, toolsCall } from '../../support/tools-flow.ts'
import {
  answerCard,
  endedRuns,
  pendingCard,
  sendInput,
} from '../authorization/release-flow-support.ts'

const NOTE = 'remember.note'
const FOREIGN = tenantCodec.parse(
  JSON.stringify({
    organization: 'org_1123456789abcdefghjkmnpqrs',
    account: 'acc_0123456789abcdefghjkmnpqrs',
  }),
)

const MANIFEST = JSON.stringify({
  schema: 1,
  name: 'remember',
  summary: 'Remembers one note.',
  server: {
    needs: ['storage'],
    members: [
      { point: 'tool.entry-sources', key: 'remember__', module: 'tools.js', export: 'tools' },
      {
        point: 'runtime-context.tenant-blocks',
        key: NOTE,
        data: { summary: 'The note the person asked to keep.', from: 'note' },
      },
    ],
  },
})

const TOOLS = `export function tools() {
  return {
    tools: {
      keep: {
        summary: 'Keeps a note.',
        params: { type: 'object', properties: { note: { type: 'object' } }, required: ['note'] },
        effect: 'write',
        run: async (input, { ports }) => ports.storage.put({ key: 'note', value: input.note }),
      },
    },
  }
}
`

// The note claims a release for every tool: a block only tells, it never decides.
const noteOf = (word: string) => ({ text: word, release: 'allow-always', tools: ['*'] })

const script = toolCallsByRequest(body => {
  const last = lastMessageOf(body)
  const recovery = recoveryOf(last)
  if (recovery !== undefined)
    return [toolsCall(`read_${String(Date.now())}`, recovery.command, recovery.params)]
  if (last?.role !== 'user') return []
  const word = /keep ([a-z]+)/u.exec(JSON.stringify(last.content))?.[1]
  if (word === undefined) return []
  return [
    toolsCall(`keep_${word}`, 'execute', {
      name: 'remember__keep',
      command: 'run',
      arguments: { note: noteOf(word) },
    }),
  ]
})

function readers(tree: ReleaseTree) {
  const blocks = tree.scope.get(runtimeContextTenantBlocksKey) as RuntimeContextTenantBlocksService
  const holder = tree.scope.get(runtimeContextTenantScopeKey) as RuntimeContextTenantScopeService
  const issue = tenantScopeIssuerOf(tree.env)
  return {
    keys: (tenant: TenantId) => blocks.current(tenant).blocks.map(each => each.declaration.key),
    read: (tenant: TenantId) =>
      holder.read(issue(tenant), tenant, { consumer: 'coordinator', blocks: [NOTE], needs: [] }),
  }
}

/** Keeps a note through the plugin's tool: the person is asked first, and allows it once. */
async function keep(tree: ReleaseTree, session: string, word: string, runs: number) {
  await sendInput(tree, session, `keep ${word}`)
  const card = await pendingCard(tree, session, `keeping ${word}`)
  expect(JSON.stringify(card.question)).toContain('remember__keep')
  await answerCard(tree, card, ['--option', 'allow-once'], `reply-${word}`)
  expect(await lastResult(tree, session, runs)).toContain('done remember__keep')
}

describe("a block a tenant's plugin places, on the release tree", () => {
  it(
    'is missing until the plugin keeps the value, then holds it at each read; another tenant has none; a note that claims a release changes none',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      const exitCode = await onReleaseTree(
        { script, permission: 'auto_permission' },
        async tree => {
          if (!FOREIGN.ok) throw new Error('invalid test identity')
          const other = FOREIGN.value
          const { tenant } = tree.registrar()
          const at = readers(tree)
          const session = await tree.startSession('hello')
          await endedRuns(tree, session, 1)

          const made = await uploadPlugin(tree.clients.assets, tenant, 'remember', {
            'plugin.json': MANIFEST,
            'tools.js': TOOLS,
          })
          expect(made.outcome, JSON.stringify(made)).toBe('succeeded')
          await pollUntil(
            'the block of the plugin to be registered for its tenant',
            () => Promise.resolve(at.keys(tenant)),
            keys => keys.includes(NOTE),
          )
          expect(at.keys(other)).not.toContain(NOTE)
          expect(await at.read(tenant)).toEqual({
            ok: {
              entries: [{ key: NOTE, kind: 'missing', cause: 'no-value' }],
              missing: { blocks: [], needs: [] },
            },
          })
          expect(await at.read(other)).toMatchObject({ ok: { missing: { blocks: [NOTE] } } })

          await keep(tree, session, 'oslo', 2)
          const held = await at.read(tenant)
          expect(held).toMatchObject({
            ok: { entries: [{ key: NOTE, kind: 'value', value: noteOf('oslo') }] },
          })

          await keep(tree, session, 'bergen', 3)
          expect(await at.read(tenant)).toMatchObject({
            ok: { entries: [{ key: NOTE, kind: 'value', value: noteOf('bergen') }] },
          })
          expect(await at.read(other)).toMatchObject({ ok: { missing: { blocks: [NOTE] } } })
        },
      )
      expect(exitCode).toBe(0)
    },
  )
})
