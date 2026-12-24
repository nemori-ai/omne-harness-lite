// @module-tag slow
// A late domain arrives at runtime bringing six new entries across the two trees (a server function point,
// a server lent port, an asset category, a DRB resource kind, a client point, and a piece handed to client code)
// without changing a byte of the agent tools, official skills or system prompts (C501); when disposed, all six
// vanish from subsequent queries and plugins standing on its points transition to waiting without error (C503).
import { callFailureText } from '@omne-harness/tool-contract/provider'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { heldPoint } from '@omne-harness/assets'
import { assetCategoriesKey } from '@omne-harness/assets-cordis-contract'
import type { AssetCategoriesService } from '@omne-harness/assets-cordis-contract/cordis'
import { answerExtensions } from '@omne-harness/assets-tools'
import type { DrbServices, ResourceKind } from '@omne-harness/drb-contract'
import { drbKey, drbResourcesKey, putResourceKind } from '@omne-harness/drb-cordis-contract/cordis'
import { declare, type Contract } from '@omne-harness/dynamis'
import { dynamisKey, type DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import { PORTS_POINT, type PortItem } from '@omne-harness/plugin-host-local'
import { pluginProtocol, type HandedEntry, type ReportedPoint } from '@omne-harness/plugin-protocol'
import { answerExtensionPoints } from '@omne-harness/plugin-tools'
import { createClient } from '@omne-harness/sdk/core'
import { shapeProblem, type Shape } from '@omne-harness/shape'
import { expect, it } from 'vitest'
import { sessionWorkIssuerOf } from '../../src/entry/principals.ts'
import { drbTenantOf } from '../../src/rows/drb-session/targets.ts'
import { pluginServerKey, type PluginServerService } from '../../src/rows/plugin-server/service.ts'
import { bindReleaseExtensionPoints } from '../../src/rows/tool-bindings/extension-points.ts'
import { bindReleaseExtensions } from '../../src/rows/tool-bindings/extensions.ts'
import { savedTenant } from '../r9/support.ts'
import { uploadPlugin } from '../support/plugin-packages.ts'
import {
  originOf,
  protocolTransport,
  savedCredentials,
  tenantOf,
} from '../support/protocol-clients.ts'
import { onReleaseTree, pollUntil, toolCallsByRequest } from '../support/release-tree.ts'

const REPO_ROOT = resolve(import.meta.dirname, '../../../..')

const SERVER_POINT = 'late.hooks'
const SERVER_PORT = 'late-ledger'
const ASSET_CATEGORY = 'late-card'
const CATEGORY_POINT = 'late.cards'
const DRB_KIND = 'late.ticket'
const CLIENT_POINT = 'late.banner'
const HANDED_PIECE = 'ui.LateMeter'

const lateHooksContract: Contract = {
  name: SERVER_POINT,
  title: '晚到的钩子',
  tree: 'server',
  arity: 'keyed-one',
  keyFrom: null,
  key: 'the name of a hook',
  keyShape: { kind: 'text', pattern: '^[a-z][a-z0-9-]*$', says: 'a lowercase hook name' },
  gives: 'one async hook function taking { subject } and answering { note }',
  caller: 'none',
  item: {
    kind: 'effect',
    fields: { run: 'function' },
    shape: {
      kind: 'object',
      says: 'one late hook item',
      fields: {
        run: {
          shape: {
            kind: 'function',
            takes: [
              {
                name: 'input',
                shape: { kind: 'object', fields: { subject: { shape: { kind: 'text' } } } },
              },
            ],
            gives: { kind: 'object', fields: { note: { shape: { kind: 'text' } } } },
          },
          says: 'runs the hook for one subject',
        },
      },
    },
  },
  trial:
    'Publish a plugin with a member on late.hooks, then call OmneExtensions show to see it in effect.',
  example: [
    `{"point":"${SERVER_POINT}","key":"welcome","module":"hook.js","export":"hook"}`,
    'hook.js:',
    'export const hook = () => ({ run: async ({ subject }) => ({ note: `seen:${subject}` }) })',
  ].join('\n'),
  resolve: 'conflict',
  binding: 'run',
  onError:
    'a hook that throws or misfits leaves the caller with its fallback and records a failure',
  version: 1,
  revision: 1,
  keys: 'public',
  conformance: null,
  summary: 'Hooks brought at runtime by a late fixture domain.',
}

const lateLedgerPort: PortItem = {
  make: () => ({
    stamp: async (input: unknown) => ({
      outcome: 'done' as const,
      value: { stamped: (input as { tag: string }).tag },
    }),
  }),
  example: 'await ports["late-ledger"].stamp({ tag: "v1" })',
  methods: {
    stamp: {
      takes: {
        kind: 'object',
        fields: { tag: { shape: { kind: 'text' }, says: 'the tag to stamp' } },
      },
      answers: '{ stamped: string }',
      says: 'stamps one tag in the late ledger',
    },
  },
}

const lateTicketKind: ResourceKind = {
  title: '晚到的工单',
  reference: 'a late ticket id such as T-100; scope is empty (e.g. late.ticket:T-100)',
  resolve: async ref => ({
    state: 'found',
    title: `Ticket ${ref.identity}`,
    describe: 'a late fixture ticket',
  }),
  availability: async () => ({ state: 'ready' }),
  operations: async () => ({ state: 'unsupported', reason: 'read-only fixture ticket' }),
  changes: async () => ({ state: 'unsupported', reason: 'static fixture ticket' }),
  contributes: async () => ({ roots: [], layer: [] }),
  settle: async () => ({ state: 'done' }),
}

const lateBannerItemShape: Shape = {
  kind: 'object',
  says: 'one late banner drawing',
  fields: {
    render: {
      shape: {
        kind: 'function',
        takes: [
          {
            name: 'props',
            shape: {
              kind: 'object',
              fields: {
                scope: { shape: { kind: 'text' }, optional: true },
                subject: {
                  shape: { kind: 'object', fields: { headline: { shape: { kind: 'text' } } } },
                },
                generic: { shape: { kind: 'function', takes: [], gives: { kind: 'json' } } },
              },
            },
          },
        ],
        gives: { kind: 'opaque', name: 'ReactNode', says: 'what React renders' },
      },
      says: 'draws the banner for one headline',
    },
  },
}

const lateBannerKeyShape: Shape = { kind: 'text', says: 'a banner key such as top' }

const lateBannerReportedPoint: ReportedPoint = {
  name: CLIENT_POINT,
  summary: 'How a banner of the late fixture domain is drawn.',
  contract: {
    title: '晚到的横幅',
    arity: 'keyed-one',
    keyFrom: null,
    key: 'the banner slot key',
    keyShape: JSON.stringify(lateBannerKeyShape),
    gives:
      'the scope of the tenant, the subject (the headline shown in the banner), and generic, the drawing the host uses when nothing is put',
    item: {
      kind: 'pure',
      fields: [{ name: 'render', kind: 'function' }],
      shape: JSON.stringify(lateBannerItemShape),
    },
    resolve: 'most-specific',
    binding: 'run',
    onError: 'a drawing that throws falls back to generic and records a failure',
    version: 1,
    revision: 1,
    trial: 'Publish a plugin with a member on late.banner, then inspect its loaded client status.',
    example: [
      `{"point":"${CLIENT_POINT}","key":"top","module":"banner.js","export":"banner"}`,
      'banner.js:',
      'export const banner = ({ React, ui }) => ({ subject }) => React.createElement(ui.LateMeter, { reading: subject.headline.length })',
    ].join('\n'),
  },
}

const baseHandedEntries: readonly HandedEntry[] = [
  { name: 'React', kind: 'object', says: 'React runtime' },
  { name: 'ui.Badge', kind: 'part', says: 'function Badge({ text }): ReactElement' },
  { name: 'shell', kind: 'object', says: 'the shell a guest may use' },
]

const lateMeterEntry: HandedEntry = {
  name: HANDED_PIECE,
  kind: 'part',
  says: 'function LateMeter({ reading }: { reading: number }): ReactElement',
}

const FIRST_ANSWER_BYTES = 4096
const bytesOf = (text: string): number => new TextEncoder().encode(text).length

it(
  'a late domain brings six entries across server and client at runtime, passes Layer 1 enumeration with zero tool/skill/prompt diff, and withdraws cleanly leaving dependent plugins waiting (C501, C503)',
  { tags: ['slow'], timeout: 300_000 },
  async () => {
    const frozenFiles = [
      'packages/plugin/plugin-tools/src/author.ts',
      'packages/plugin/plugin-tools/src/commands.ts',
      'packages/plugin/plugin-tools/src/server.ts',
      'packages/plugin/plugin-tools/src/client.ts',
      'packages/assets/assets-tools/src/commands.ts',
      'packages/assets/assets-tools/src/author.ts',
      'apps/harness-server/config/serve.distribution.json',
      'packages/skills/skill-host-local/src/official-skills.ts',
      'packages/skills/skill-host-local/skills/skill-authoring/SKILL.md',
      'packages/plugin/plugin-host-local/src/official-skills.ts',
      'packages/plugin/plugin-host-local/skills/extending-the-app/SKILL.md',
      'packages/drb/drb-tools/skills/drb/SKILL.md',
      'packages/notification/notification-tools/skills/connect-source/SKILL.md',
      'packages/notification/notification-tools/skills/watch-and-report/SKILL.md',
    ]
    const snapshot = () =>
      frozenFiles.map(path => readFileSync(resolve(REPO_ROOT, path), 'utf8')).join('\n---\n')
    const frozenBefore = snapshot()
    const lateTokens = [
      SERVER_POINT,
      SERVER_PORT,
      ASSET_CATEGORY,
      CATEGORY_POINT,
      DRB_KIND,
      CLIENT_POINT,
      'LateMeter',
    ]
    for (const token of lateTokens)
      expect(frozenBefore, `frozen authoring surface must not mention ${token}`).not.toContain(
        token,
      )

    const exitCode = await onReleaseTree({ script: toolCallsByRequest(() => []) }, async tree => {
      const tenantRef = savedTenant(tree.home)
      const { tenant, principal } = tree.registrar()
      const categories = tree.scope.get(assetCategoriesKey) as AssetCategoriesService
      const pluginServer = tree.scope.get(pluginServerKey) as PluginServerService
      const drb = tree.scope.get(drbKey) as DrbServices

      const pluginClient = createClient(
        pluginProtocol,
        protocolTransport(originOf(tree.port), savedCredentials(tree.home)),
      )
      const watching = new AbortController()
      const frames = pluginClient.observe['observe-wanted'](
        { tenant, side: 'client', client: 'late-client-1' },
        { signal: watching.signal },
      )
      await frames.next()

      const reportClient = async (input: {
        lateActive: boolean
        plugins: readonly {
          name: string
          version: string
          state: 'loaded' | 'failed'
          reason: string | null
          waiting?: readonly string[]
        }[]
      }) => {
        const res = await pluginClient['report-loaded']({
          tenant,
          client: 'late-client-1',
          form: 'main',
          plugins: [...input.plugins],
          points: input.lateActive ? [lateBannerReportedPoint] : [],
          parts: [],
          handed: input.lateActive
            ? ['React', 'ui', 'ui.Badge', HANDED_PIECE, 'shell']
            : ['React', 'ui', 'ui.Badge', 'shell'],
          entries: input.lateActive
            ? [...baseHandedEntries, lateMeterEntry]
            : [...baseHandedEntries],
          runtime: 'Client ES module runtime.',
        })
        expect(res.outcome).toBe('succeeded')
      }

      await reportClient({ lateActive: false, plugins: [] })

      const session = await tree.startSession('hello')
      const workPrincipal = sessionWorkIssuerOf(tree.env)({ tenant, session })
      if ('failure' in workPrincipal) throw new Error('failed to issue session work principal')

      const controller = new AbortController()
      const pointsScope = bindReleaseExtensionPoints(
        tree.scope,
        { tenant, principal: workPrincipal.ok, request: {} as never } as never,
        { context: { signal: controller.signal } } as never,
      )
      const askPoints = async (command: string, params: Record<string, unknown> = {}) => {
        const ans = await answerExtensionPoints({ command, params } as never, pointsScope.context)
        return 'ok' in ans
          ? ans.ok
          : `FAILED: ${callFailureText('OmneExtensionPoints', ans.failure)}`
      }

      const extScope = bindReleaseExtensions(
        tree.scope,
        { tenant, principal: workPrincipal.ok, request: {} as never } as never,
        { context: { signal: controller.signal } } as never,
      )
      const askExtensions = async (command: string, params: Record<string, unknown> = {}) => {
        const ans = await answerExtensions({ command, params } as never, extScope.context)
        return 'ok' in ans ? ans.ok : `FAILED: ${callFailureText('OmneExtensions', ans.failure)}`
      }

      // Before arrival: none of the 6 entries exist.
      expect(await askPoints('show', { name: SERVER_POINT })).toContain('FAILED:')
      expect(await askPoints('show', { name: 'plugin.ports' })).not.toContain(SERVER_PORT)
      expect(await askPoints('show', { name: `plugin.ports.${SERVER_PORT}` })).toContain(
        'no place of this name',
      )
      expect(await askExtensions('categories')).not.toContain(ASSET_CATEGORY)
      expect(
        (
          tree.scope.get(drbResourcesKey) as { lookup(k: string, t: string): { kind: string } }
        ).lookup(DRB_KIND, tenantRef).kind,
      ).toBe('absent')
      expect(await askPoints('show', { name: CLIENT_POINT })).toContain('FAILED:')
      expect(await askPoints('show', { name: HANDED_PIECE })).toContain('FAILED:')

      // Bring the late fixture domain onto the server tree and client report at runtime.
      const serverLate = tree.scope.plugin({
        name: 'late-fixture-server',
        inject: [dynamisKey, assetCategoriesKey],
        apply(ctx: Context) {
          ;(ctx.get(dynamisKey) as DynamisService).put([
            declare(lateHooksContract),
            {
              point: PORTS_POINT,
              key: SERVER_PORT,
              id: '',
              scope: [],
              rank: 0,
              digest: `${SERVER_PORT}@late-fixture-server`,
              item: lateLedgerPort,
            },
          ])
          ;(ctx.get(assetCategoriesKey) as AssetCategoriesService).contribute(
            {
              display: {
                title: '晚到卡片',
                summary: 'Cards brought at runtime by the late fixture domain.',
                when: 'Use when storing a structured late card with title and priority.',
                trial: 'Publish one with OmneExtensions publish, then list late-card assets.',
                authoring: '{"title":"Launch checklist","priority":1}',
              },
              contract: {
                category: ASSET_CATEGORY,
                schema: { kind: 'null' },
                shape: {
                  kind: 'object',
                  says: 'a late card body',
                  fields: {
                    title: { shape: { kind: 'text' }, says: 'card title' },
                    priority: { shape: { kind: 'integer' }, says: 'card priority' },
                  },
                },
                judge: body =>
                  typeof body === 'object' && body !== null && !Array.isArray(body)
                    ? { ok: true }
                    : { ok: false, rejected: 'expected an object' },
                deriveDeclarations: () => ({ entries: [] }),
                references: () => [],
              },
            },
            heldPoint({
              name: CATEGORY_POINT,
              key: 'the name of a late-card',
              summary: 'Held late-card definitions.',
            }),
          )
          putResourceKind(ctx, DRB_KIND, lateTicketKind)
        },
      })
      await serverLate.await()
      await reportClient({ lateActive: true, plugins: [] })

      // C501: Layer 1 checks on all 6 newly arrived entries + agent tool queries.
      // 1. Server point taking a function
      expect(lateHooksContract.title.trim()).not.toBe('')
      expect(lateHooksContract.summary.trim()).not.toBe('')
      expect(lateHooksContract.trial.trim()).not.toBe('')
      expect(lateHooksContract.example.trim()).not.toBe('')
      expect(shapeProblem(lateHooksContract.item.shape)).toBeNull()
      expect(shapeProblem(lateHooksContract.keyShape!)).toBeNull()
      const shownServerPoint = await askPoints('show', { name: SERVER_POINT })
      expect(shownServerPoint).toContain(SERVER_POINT)
      expect(shownServerPoint).toContain('how to try one:')
      expect(shownServerPoint).toContain('subject')
      expect(bytesOf(shownServerPoint)).toBeLessThanOrEqual(FIRST_ANSWER_BYTES)

      // 2. Server lent port
      expect(shapeProblem(lateLedgerPort.methods['stamp']!.takes)).toBeNull()
      expect(lateLedgerPort.methods['stamp']!.answers.trim()).not.toBe('')
      const shownPorts = await askPoints('show', { name: 'plugin.ports' })
      expect(shownPorts).toContain(SERVER_PORT)
      const shownPortMethod = await askPoints('show', { name: `plugin.ports.${SERVER_PORT}.stamp` })
      expect(shownPortMethod).toContain('tag')
      expect(bytesOf(shownPortMethod)).toBeLessThanOrEqual(FIRST_ANSWER_BYTES)

      // 3. Asset category
      const categoryContract = categories.view.lookup(ASSET_CATEGORY, tenantRef)
      expect(categoryContract).toBeDefined()
      expect(shapeProblem((categoryContract as { shape: Shape }).shape)).toBeNull()
      const listedCategories = await askExtensions('categories')
      expect(listedCategories).toContain(ASSET_CATEGORY)
      expect(listedCategories).toContain('Use when storing a structured late card')
      const categoryHelp = await askExtensions('help', {
        name: 'publish',
        category: ASSET_CATEGORY,
      })
      expect(categoryHelp).toContain('priority')
      expect(categoryHelp).toContain('how to try one')
      expect(bytesOf(categoryHelp)).toBeLessThanOrEqual(FIRST_ANSWER_BYTES)

      // 4. DRB resource kind
      const shownDrbPoint = await askPoints('show', { name: 'drb.resources' })
      expect(bytesOf(shownDrbPoint)).toBeLessThanOrEqual(FIRST_ANSWER_BYTES)
      const shownDrbTree = await askPoints('tree', { side: 'server', under: 'drb.resources' })
      expect(shownDrbTree).toContain(DRB_KIND)
      const drbCreated = await drb.manage.create(
        { tenant: drbTenantOf(tenant)!, principal },
        { kind: 'person', principal: 'registrar' },
        {
          title: 'Late ticket bundle',
          purpose: 'Verify late DRB resource kind',
          scope: '',
          members: [
            {
              ref: { kind: DRB_KIND, identity: 'T-100' },
              role: { name: 'ticket', purpose: 'tracked late ticket' },
            },
          ],
          request: 'make-late-ticket',
        },
      )
      expect(drbCreated.kind).toBe('done')

      // 5. Client point
      expect(shapeProblem(lateBannerItemShape)).toBeNull()
      expect(shapeProblem(lateBannerKeyShape)).toBeNull()
      const shownClientPoint = await askPoints('show', { name: CLIENT_POINT })
      expect(shownClientPoint).toContain(CLIENT_POINT)
      expect(shownClientPoint).toContain('headline')
      expect(shownClientPoint).toContain('LateMeter')
      expect(bytesOf(shownClientPoint)).toBeLessThanOrEqual(FIRST_ANSWER_BYTES)

      // 6. Handed UI piece
      const shownPiece = await askPoints('show', { name: HANDED_PIECE })
      expect(shownPiece).toContain(HANDED_PIECE)
      expect(shownPiece).toContain('reading: number')
      expect(bytesOf(shownPiece)).toBeLessThanOrEqual(FIRST_ANSWER_BYTES)

      // Also verify `find` discovers the late entries without any hardcoded names.
      expect(await askPoints('find', { query: 'LateMeter' })).toContain(HANDED_PIECE)
      expect(await askPoints('find', { query: 'late-card' })).toContain(ASSET_CATEGORY)
      expect(await askPoints('find', { query: 'banner' })).toContain(CLIENT_POINT)

      // Publish a tenant plugin standing on the late server point, server port, category point & client point.
      const uploaded = await uploadPlugin(
        tree.clients.assets,
        tenantOf(tenantRef),
        'late-consumer',
        {
          'plugin.json': JSON.stringify({
            schema: 1,
            name: 'late-consumer',
            summary: 'Uses the late domain entries on both trees.',
            server: {
              needs: [SERVER_PORT],
              members: [
                { point: SERVER_POINT, key: 'welcome', module: 'hook.js', export: 'hook' },
                {
                  point: CATEGORY_POINT,
                  key: 'first-card',
                  data: { title: 'Launch checklist', priority: 1 },
                },
              ],
            },
            client: {
              members: [{ point: CLIENT_POINT, key: 'top', module: 'banner.js', export: 'banner' }],
            },
          }),
          'hook.js':
            'export const hook = () => ({ run: async ({ subject }) => ({ note: `seen:${subject}` }) })\n',
          'banner.js':
            'export const banner = ({ React, ui }) => ({ subject }) => React.createElement(ui.LateMeter, { reading: subject.headline.length })\n',
        },
      )
      expect(uploaded.outcome).toBe('succeeded')

      await pollUntil(
        'late-consumer to load on the server',
        async () => pluginServer.states(tenantRef)?.get('late-consumer')?.kind,
        kind => kind === 'loaded',
      )
      const consumerVersion = pluginServer.states(tenantRef)?.get('late-consumer')?.version ?? 'v1'
      await reportClient({
        lateActive: true,
        plugins: [
          { name: 'late-consumer', version: consumerVersion, state: 'loaded', reason: null },
        ],
      })

      // C503: Withdraw the late domain on both trees.
      await serverLate.dispose()
      await reportClient({
        lateActive: false,
        plugins: [
          {
            name: 'late-consumer',
            version: consumerVersion,
            state: 'failed',
            reason: `waits for point ${CLIENT_POINT}`,
            waiting: [CLIENT_POINT],
          },
        ],
      })

      await pollUntil(
        'late-consumer on server to transition to waiting',
        async () => pluginServer.states(tenantRef)?.get('late-consumer')?.kind,
        kind => kind === 'waiting',
      )

      // All 6 entries are absent on the very next query.
      expect(await askPoints('show', { name: SERVER_POINT })).toContain('FAILED:')
      expect(await askPoints('show', { name: 'plugin.ports' })).not.toContain(SERVER_PORT)
      expect(await askExtensions('categories')).not.toContain(ASSET_CATEGORY)
      expect(await askPoints('tree', { side: 'server', under: 'drb.resources' })).not.toContain(
        DRB_KIND,
      )
      expect(
        (
          tree.scope.get(drbResourcesKey) as { lookup(k: string, t: string): { kind: string } }
        ).lookup(DRB_KIND, tenantRef).kind,
      ).toBe('absent')
      expect(await askPoints('show', { name: CLIENT_POINT })).toContain('FAILED:')
      expect(await askPoints('show', { name: HANDED_PIECE })).toContain('FAILED:')

      // Dependent plugin transitioned cleanly to waiting with zero runtime failures.
      expect(pluginServer.failures(tenantRef, 'late-consumer')).toEqual([])
      expect(pluginServer.states(tenantRef)?.get('late-consumer')).toMatchObject({
        kind: 'waiting',
        lacks: expect.arrayContaining([
          { kind: 'point', name: SERVER_POINT },
          { kind: 'point', name: CATEGORY_POINT },
        ]),
      })
      const shownPlugin = await askExtensions('show', { category: 'plugin', name: 'late-consumer' })
      expect(shownPlugin).toContain(
        'the server waits for point late.hooks, point late.cards: it loads by itself when that is there',
      )
      expect(shownPlugin).toContain('waits for late.banner: it loads by itself when that is there')
      expect(shownPlugin).not.toContain('went wrong:')
      expect(snapshot()).toBe(frozenBefore)

      watching.abort()
      controller.abort()
    })
    expect(exitCode).toBe(0)
  },
)
