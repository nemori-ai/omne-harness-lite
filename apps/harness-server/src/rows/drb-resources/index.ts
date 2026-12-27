import { z } from 'zod'
import { ASSET_KIND, createAssetKind } from '@omne-harness/assets-drb'
import { assetManagementKey } from '@omne-harness/assets-cordis-contract'
import { CANVAS_PILE_KIND, createCanvasPileKind } from '@omne-harness/canvas-drb'
import { canvasKey } from '@omne-harness/canvas-cordis-contract/cordis'
import { createAgentKind, DISPATCH_AGENT_KIND } from '@omne-harness/dispatch-drb'
import { putResourceKind } from '@omne-harness/drb-cordis-contract/cordis'
import { dynamisKey } from '@omne-harness/dynamis-cordis/cordis'
import { createMcpEndpointKind, MCP_ENDPOINT_KIND } from '@omne-harness/mcp-drb'
import { mediaKey } from '@omne-harness/media-cordis-contract/cordis'
import { createMediaObjectKind, MEDIA_OBJECT_KIND } from '@omne-harness/media-drb'
import { scheduleQueriesKey } from '@omne-harness/schedule-cordis-contract/cordis'
import { createScheduleKind, SCHEDULE_KIND } from '@omne-harness/schedule-drb'
import { workspaceInstancesKey } from '@omne-harness/workspace-cordis-contract/cordis'
import { createWorkspaceKind, WORKSPACE_KIND } from '@omne-harness/workspace-drb'
import { defineRow } from '../../row.ts'
import { agentDefinitionCatalogKey } from '../agent-adoptions/definition-catalog.ts'
import { CANVAS_PILES } from '../canvas-notification/sources.ts'
import { DISPATCH_REPORTS } from '../dispatch-notification/sources.ts'
import { mcpMemberLookKey } from '../mcp/member-look.ts'
import { SCHEDULE_JOBS } from '../schedule-notification/sources.ts'
import { workspaceOutsideFilesKey } from '../workspace-outside-files/service.ts'
import { conventionBrought, conventionSources } from './convention.ts'
import { dispatchMemberPorts } from './dispatch.ts'
import { mediaMemberPorts } from './media.ts'
import { scheduleMemberPorts } from './schedule.ts'
import { instantTextOf } from '../../entry/time.ts'
import { workspaceMemberPorts } from './workspace.ts'

export const drbResourcesConfig = z.strictObject({})

/** The one-time events of a source: what a member's changes can be subscribed to. A standing item is read, not sent. */
type Typed = Readonly<{ name: string; kind: Readonly<{ kind: string }> }>
const typesOf = (source: { types: readonly Typed[] }) =>
  source.types.filter(type => type.kind.kind === 'event').map(type => type.name)
const PILE_CHANGES = { source: CANVAS_PILES.name, event: typesOf(CANVAS_PILES)[0]! }

/** The kinds of resource a DRB holds from the workspace, the assets, the canvas, MCP, dispatch, schedule and media: each is put on
 * `drb.resources` while the service it asks is there, and leaves with it. */
export const drbResourcesRow = defineRow({
  row: 'drb-resources',
  implementation: 'real',
  swap: 'implementation',
  manifest: { provides: [], injects: [], sameProviderGroup: null },
  lifecycle: { kind: 'body', phase: 'composition' },
  Config: drbResourcesConfig,
  async body(ctx, raw) {
    drbResourcesConfig.parse(raw)
    ctx.inject([dynamisKey, workspaceInstancesKey], child => {
      const kind = createWorkspaceKind(
        workspaceMemberPorts({
          now: () => instantTextOf(ctx, 'drb-resources'),
          instances: () => child.get(workspaceInstancesKey, false),
          outsideFiles: () => child.get(workspaceOutsideFilesKey, false),
          brought: conventionBrought(conventionSources(child)),
        }),
      )
      putResourceKind(child, WORKSPACE_KIND, kind)
    })
    ctx.inject([dynamisKey, assetManagementKey], child => {
      const management = child.get(assetManagementKey)?.management
      if (management === undefined) return
      putResourceKind(
        child,
        ASSET_KIND,
        createAssetKind({ describe: input => management.describe(input) }),
      )
    })
    ctx.inject([dynamisKey, canvasKey], child => {
      const canvas = child.get(canvasKey)
      if (canvas === undefined) return
      putResourceKind(
        child,
        CANVAS_PILE_KIND,
        createCanvasPileKind({ look: (c, r) => canvas.look(c, r), changes: PILE_CHANGES }),
      )
    })
    ctx.inject([dynamisKey, mcpMemberLookKey], child => {
      const { look, refresh } = child.get(mcpMemberLookKey) ?? {}
      if (look === undefined || refresh === undefined) return
      putResourceKind(child, MCP_ENDPOINT_KIND, createMcpEndpointKind({ look, refresh }))
    })
    ctx.inject([dynamisKey, agentDefinitionCatalogKey], child => {
      const kind = createAgentKind({
        ...dispatchMemberPorts(() => child.get(agentDefinitionCatalogKey, false)),
        events: typesOf(DISPATCH_REPORTS),
      })
      putResourceKind(child, DISPATCH_AGENT_KIND, kind)
    })
    ctx.inject([dynamisKey, scheduleQueriesKey], child => {
      const ports = { ...scheduleMemberPorts(child), events: typesOf(SCHEDULE_JOBS) }
      putResourceKind(child, SCHEDULE_KIND, createScheduleKind(ports))
    })
    ctx.inject([dynamisKey, mediaKey], child => {
      const kind = createMediaObjectKind(mediaMemberPorts(() => child.get(mediaKey)?.custody))
      putResourceKind(child, MEDIA_OBJECT_KIND, kind)
    })
    return {
      async stop() {
        return { kind: 'settled' }
      },
    }
  },
})
