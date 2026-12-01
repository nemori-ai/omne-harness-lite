import { z } from 'zod'
import { ASSET_KIND, createAssetKind } from '@omne-harness/assets-drb'
import { assetManagementKey } from '@omne-harness/assets-cordis-contract'
import { CANVAS_PILE_KIND, createCanvasPileKind } from '@omne-harness/canvas-drb'
import { canvasKey } from '@omne-harness/canvas-cordis-contract/cordis'
import { putResourceKind } from '@omne-harness/drb-cordis-contract/cordis'
import { dynamisKey } from '@omne-harness/dynamis-cordis/cordis'
import { workspaceInstancesKey } from '@omne-harness/workspace-cordis-contract/cordis'
import { createWorkspaceKind, WORKSPACE_KIND } from '@omne-harness/workspace-drb'
import { defineRow } from '../../row.ts'
import { workspaceOutsideFilesKey } from '../workspace-outside-files/service.ts'
import { workspaceMemberPorts } from './workspace.ts'

export const drbResourcesConfig = z.strictObject({})

/** The kinds of resource a DRB holds from the workspace, the assets and the canvas: each is put on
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
    return {
      async stop() {
        return { kind: 'settled' }
      },
    }
  },
})
