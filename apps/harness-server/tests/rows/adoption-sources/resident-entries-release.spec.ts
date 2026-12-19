// @module-tag slow
// A row lists a tool entry only to the work principal of a session, and a definition keeps it resident (#2418).
// Slow: it starts the release tree, creates sessions through the CLI and runs one.
import type { Context } from '@deepseek-ai/cordis'
import { succeed } from '@omne-harness/operation-result'
import type { SessionId } from '@omne-harness/session-contract'
import { sessionKey, type SessionService } from '@omne-harness/session-cordis-contract/cordis'
import { createToolMessageResultCodec } from '@omne-harness/tool'
import type { ToolMessageContentBlock } from '@omne-harness/tool-contract/provider'
import {
  toolEntrySourcesKey,
  type ToolEntrySourcesService,
} from '@omne-harness/tool-cordis-contract/cordis'
import { guestEntrySource } from '@omne-harness/tool-host-local'
import { expect, it } from 'vitest'
import { sessionWorkIssuerOf } from '../../../src/entry/principals.ts'
import { defineRow } from '../../../src/row.ts'
import { agentAdoptionsConfig } from '../../../src/rows/agent-adoptions/config.ts'
import { sessionWorkOf } from '../../../src/rows/tool-runtime/session-work.ts'
import { bodyOf, savedTenant } from '../../r9/support.ts'
import { uploadPlugin } from '../../support/plugin-packages.ts'
import { tenantOf } from '../../support/protocol-clients.ts'
import {
  historyOf,
  onReleaseTree,
  pollUntil,
  releaseDistribution,
  toolCalls,
  toolResults,
  type AddedRow,
  type ReleaseTree,
} from '../../support/release-tree.ts'
import { settled } from '../../support/tools-flow.ts'
import { answerCard, pendingCard } from '../authorization/release-flow-support.ts'
import { planned } from '../drb-resources/mail-tree.ts'

const PLUGIN = 'fix'
const PREFIX = `${PLUGIN}__`
const TOOL = `${PREFIX}lookup`
const MANIFEST = JSON.stringify({
  schema: 1,
  name: PLUGIN,
  summary: 'Looks topics up in the notes of a session.',
  server: {
    members: [
      {
        point: 'governance.permission-declarations',
        key: `plugin/${PLUGIN}`,
        id: PLUGIN,
        data: { asset: { category: 'plugin', name: PLUGIN }, gates: [{ id: 'invoke' }] },
      },
    ],
  },
})

/** A row like a project host: it lists its entries to the work principal of a session, and to no one else. */
const entryRow = defineRow({
  row: 'resident-entry-fixture',
  implementation: 'real',
  manifest: { provides: [], injects: [toolEntrySourcesKey], sameProviderGroup: null },
  lifecycle: { kind: 'none' },
  plugin: {
    name: 'resident-entry-fixture',
    inject: [toolEntrySourcesKey],
    apply(ctx: Context) {
      const lookup = {
        summary: 'Looks a topic up in the notes of the session.',
        params: { type: 'object', properties: { topic: { type: 'string' } }, required: ['topic'] },
        effect: 'read',
        run: async (input: { topic: string }) => ({ topic: input.topic, notes: ['bounce it'] }),
      }
      const guest = guestEntrySource(
        { tools: { lookup } },
        { key: PREFIX, plugin: PLUGIN, bind: () => ({ ports: {}, close() {} }) },
        { resultContract: createToolMessageResultCodec(1).adoption },
      )
      const worker = (access: { principal: unknown; tenant: never }) =>
        sessionWorkOf(access.principal, access.tenant) !== undefined
      const sources = ctx.get(toolEntrySourcesKey) as ToolEntrySourcesService<
        unknown,
        ToolMessageContentBlock
      >
      sources.contribute({
        ...guest,
        list: access =>
          worker(access as never)
            ? guest.list(access)
            : Promise.resolve(succeed({ entries: [], withheld: [] })),
        select: (access, name) =>
          worker(access as never) ? guest.select(access, name) : undefined,
      })
    },
  },
})
const ENTRY_ROW: AddedRow = {
  id: 'resident-entry-fixture',
  plugin: 'residentEntryRow',
  config: {},
  definition: entryRow,
}

const PERMISSION = 'auto_permission'

/** The mappings of the release, with two definitions like coding that keep one more tool resident each. */
function mappingsWith(extra: Readonly<Record<string, string>>) {
  const { rows } = releaseDistribution({ permission: PERMISSION }) as {
    rows: { id: string; config: unknown }[]
  }
  const config = agentAdoptionsConfig.parse(rows.find(row => row.id === 'agent-adoptions')?.config)
  const coding = config.mappings.find(mapping => mapping.name === 'coding')
  if (coding === undefined) throw new Error('No coding mapping')
  const added = Object.entries(extra).map(([name, tool]) => {
    const copy = structuredClone(coding)
    const references = copy.definition['references'] as unknown[]
    return {
      ...copy,
      name,
      candidate: { ...copy.candidate, name, digest: `sha256:${name}` },
      definition: {
        ...copy.definition,
        name,
        references: [
          ...references,
          { capability: { category: 'tool', name: tool }, resident: true },
        ],
      },
    }
  })
  return { ...config, mappings: [...config.mappings, ...added] }
}

/** What the session keeps resident, as its coordinator reads it. */
async function residentsOf(tree: ReleaseTree, session: string): Promise<readonly string[]> {
  const { tenant } = tree.registrar()
  const principal = sessionWorkIssuerOf(tree.env)({ tenant, session: session as SessionId })
  if ('failure' in principal) throw new Error('no session work principal')
  const service = tree.scope.intercept(sessionKey, { caller: 'coordinator' }).get(sessionKey) as
    | SessionService
    | undefined
  if (service === undefined) throw new Error('no Session service')
  const work = await service.work.readWork({
    principal: principal.ok,
    tenant,
    session: session as SessionId,
  })
  if (!('ok' in work)) throw new Error(JSON.stringify(work))
  return work.ok.residents.map(resident => resident.capability)
}

const declaredIn = (body: string): readonly string[] =>
  ((JSON.parse(body) as { tools?: { function?: { name?: string } }[] }).tools ?? []).map(
    tool => tool.function?.name ?? '',
  )

it(
  'a definition keeps resident an entry its row lists only to the work principal: the session is made, its first run adopts it, the model calls it directly and gets the result; a resident no source claims fails the creation as invalid, the answer names it and the host log says why',
  { tags: ['slow'], timeout: 300_000 },
  async () => {
    const bodies: string[] = []
    const exit = await onReleaseTree(
      {
        script: request => {
          bodies.push(request.body)
          return planned(request)
        },
        permission: PERMISSION,
        addedRows: [ENTRY_ROW],
        rowConfig: { 'agent-adoptions': mappingsWith({ roomy: TOOL, faxed: 'Fax' }) },
      },
      async tree => {
        const tenant = tenantOf(savedTenant(tree.home))
        const made = await uploadPlugin(tree.clients.assets, tenant, PLUGIN, {
          'plugin.json': MANIFEST,
        })
        expect(made.outcome, JSON.stringify(made)).toBe('succeeded')
        await settled(
          tree,
          'the declaration of the plugin to be adopted',
          async () => {
            const listed = await tree.clients.assets['list-settings']({
              tenant,
              scope: { kind: 'asset', asset: { category: 'plugin', name: PLUGIN } },
              after: null,
              limit: 50,
            })
            return listed.outcome === 'succeeded'
              ? listed.body.items.flatMap(item => (item.kind === 'permission' ? [item.item] : []))
              : []
          },
          items => items.includes('invoke'),
        )

        const created = await tree.cli(['create-session', '--definition', 'roomy'])
        expect(created.status, created.stdout + created.stderr).toBe(0)
        const session = String(bodyOf(created)['session'])
        const call = { tool: TOOL, command: 'run', params: { topic: 'lighting' } }
        const sent = await tree.cli([
          'send-input',
          '--session',
          session,
          '--text',
          `PLAN ${JSON.stringify([call])} END`,
        ])
        expect(sent.status, sent.stderr).toBe(0)
        // The plugin's invoke gate asks by default: the card names the direct call of the entry.
        const card = await pendingCard(tree, session, 'the direct call of the resident entry')
        expect(JSON.stringify(card.question)).toContain(TOOL)
        await answerCard(tree, card, ['--option', 'allow-once'], 'reply-one')
        const ended = await pollUntil(
          'the first run ends',
          () => historyOf(tree, session),
          seen => seen.some(entry => entry.kind === 'run.terminal'),
        )
        const result = toolResults(ended).at(-1) ?? ''
        expect(result).toContain(`done ${TOOL}`)
        expect(result).toContain('bounce it')
        expect(declaredIn(bodies.find(body => body.includes('PLAN ')) ?? '{}')).toContain(TOOL)
        expect(toolCalls(tree.storageRoot).map(row => row.tool)).toEqual([TOOL])
        expect(await residentsOf(tree, session)).toContain(TOOL)
        const logged = tree.records.map(record => JSON.stringify(record))
        expect(logged.filter(line => line.includes('a resident is left out'))).toEqual([
          expect.stringContaining(`resident tool ${TOOL}: the session has no work principal`),
        ])

        const faxed = await tree.cli(['create-session', '--definition', 'faxed'])
        expect(faxed.status).not.toBe(0)
        expect(JSON.parse(faxed.stdout)).toMatchObject({
          outcome: 'invalid',
          body: {
            field: 'definition',
            reason: expect.stringContaining(
              'the resident tool Fax is not a tool of the trusted release',
            ),
          },
        })
        const said = tree.records
          .map(record => JSON.stringify(record))
          .filter(line => line.includes('a session is not created'))
        expect(said).toEqual([expect.stringContaining('Fax is not a tool of the trusted release')])
      },
    )
    expect(exit).toBe(0)
  },
)
