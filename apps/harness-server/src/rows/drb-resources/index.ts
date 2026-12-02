import { z } from 'zod'
import { ASSET_KIND, createAssetKind } from '@omne-harness/assets-drb'
import { assetManagementKey } from '@omne-harness/assets-cordis-contract'
import { CANVAS_PILE_KIND, createCanvasPileKind } from '@omne-harness/canvas-drb'
import { canvasKey } from '@omne-harness/canvas-cordis-contract/cordis'
import { createAgentKind, DISPATCH_AGENT_KIND } from '@omne-harness/dispatch-drb'
import { putResourceKind } from '@omne-harness/drb-cordis-contract/cordis'
import { dynamisKey } from '@omne-harness/dynamis-cordis/cordis'
import { createMcpEndpointKind, MCP_ENDPOINT_KIND } from '@omne-harness/mcp-drb'
import { scheduleQueriesKey } from '@omne-harness/schedule-cordis-contract/cordis'
import { createScheduleKind, SCHEDULE_KIND } from '@omne-harness/schedule-drb'
import { workspaceInstancesKey } from '@omne-harness/workspace-cordis-contract/cordis'
import { createWorkspaceKind, WORKSPACE_KIND } from '@omne-harness/workspace-drb'
import { defineRow } from '../../row.ts'
import { agentDefinitionCatalogKey } from '../agent-adoptions/definition-catalog.ts'
import { mcpMemberLookKey } from '../mcp/member-look.ts'
import { workspaceOutsideFilesKey } from '../workspace-outside-files/service.ts'
import { dispatchMemberPorts } from './dispatch.ts'
import { scheduleMemberPorts } from './schedule.ts'
import { workspaceMemberPorts } from './workspace.ts'

export const drbResourcesConfig = z.strictObject({})

/** The kinds of resource a DRB holds from the workspace, the assets, the canvas, MCP, dispatch and schedule: each is put on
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
          instances: () => child.get(workspaceInstancesKey, false),
          outsideFiles: () => child.get(workspaceOutsideFilesKey, false),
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
        createCanvasPileKind({ look: (c, r) => canvas.look(c, r) }),
      )
    })
    ctx.inject([dynamisKey, mcpMemberLookKey], child => {
      const look = child.get(mcpMemberLookKey)?.look
      if (look === undefined) return
      putResourceKind(child, MCP_ENDPOINT_KIND, createMcpEndpointKind({ look }))
    })
    ctx.inject([dynamisKey, agentDefinitionCatalogKey], child => {
      const kind = createAgentKind(
        dispatchMemberPorts(() => child.get(agentDefinitionCatalogKey, false)),
      )
      putResourceKind(child, DISPATCH_AGENT_KIND, kind)
    })
    ctx.inject([dynamisKey, scheduleQueriesKey], child => {
      putResourceKind(child, SCHEDULE_KIND, createScheduleKind(scheduleMemberPorts(child)))
    })
    return {
      async stop() {
        return { kind: 'settled' }
      },
    }
  },
})
