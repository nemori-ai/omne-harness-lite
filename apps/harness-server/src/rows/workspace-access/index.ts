import type { Context } from '@deepseek-ai/cordis'
import { accessRegistryKey } from '@omne-harness/access-cordis-contract/cordis'
import { principalIssuerKey } from '@omne-harness/identity/cordis'
import type {
  WorkspaceFaces,
  WorkspaceFileChanges,
  WorkspacePrincipals,
} from '@omne-harness/workspace-access'
import { createWorkspaceAccessPlugin } from '@omne-harness/workspace-access/cordis'
import {
  conventionsOnPoint,
  workspaceCatalogKey,
  workspaceContentsKey,
  workspaceConventionsKey,
  workspaceInstancesKey,
  workspaceGovernanceKey,
} from '@omne-harness/workspace-cordis-contract/cordis'
import { dynamisKey } from '@omne-harness/dynamis-cordis/cordis'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import { workspaceStorageDomain } from '@omne-harness/workspace-local'
import { tenantScope } from '../../entry/tenant-scope.ts'
import { defineRow } from '../../row.ts'
import { memberActingOfCall } from '../server-entry/identity.ts'
import { bothEnded, elsewhereOf } from '../work-unit/elsewhere.ts'

function principalsOf(ctx: Context): WorkspacePrincipals {
  const actForMember = memberActingOfCall(ctx)
  return {
    async actingFor(login, tenant) {
      const issued = await actForMember(login, tenant)
      return issued.outcome === 'issued' ? { ok: issued.principal } : { refused: issued.outcome }
    },
  }
}

function facesOf(ctx: Context): WorkspaceFaces | undefined {
  const governance = ctx.get(workspaceGovernanceKey)
  const instances = ctx.get(workspaceInstancesKey)
  const catalog = ctx.get(workspaceCatalogKey)
  const files = ctx.get(workspaceContentsKey)
  const conventions = ctx.get(workspaceConventionsKey)
  return governance === undefined ||
    instances === undefined ||
    catalog === undefined ||
    files === undefined ||
    conventions === undefined
    ? undefined
    : { governance, instances, catalog, files, record: files.changes, conventions }
}

/** What a convention is taken for is read with the files, so its change is told as theirs. */
function conventionsChanged(ctx: Context, tenant: TenantId, changed: () => void): () => void {
  if (ctx.get(dynamisKey, false) === undefined) return () => undefined
  return conventionsOnPoint(ctx).watch(tenantScope(tenant), changed)
}

type Told = (tenant: string) => void
type Telling = (told: Told) => () => void

/** One subscription for however many listen: each commit elsewhere is told of every tenant, listed anew each time. */
function heardOnce(open: Telling): Telling {
  const listeners = new Set<Told>()
  let close: (() => void) | undefined
  return told => {
    const own: Told = tenant => told(tenant)
    listeners.add(own)
    close ??= open(tenant => {
      for (const listener of listeners) listener(tenant)
    })
    return () => {
      listeners.delete(own)
      if (listeners.size > 0) return
      close?.()
      close = undefined
    }
  }
}

/** What this process is told of an instance. A commit of another process to the facts of workspaces names neither
 *  tenant nor instance, so the record is read on from where this process has told of. */
export function workspaceFileChangesOf(ctx: Context): WorkspaceFileChanges {
  const elsewhere = heardOnce(told => elsewhereOf(ctx, workspaceStorageDomain)(told))
  return {
    subscribe({ tenant, instance }, listener) {
      const contents = ctx.get(workspaceContentsKey)
      if (contents === undefined || !tenantCodec.encode(tenant).ok) return undefined
      return bothEnded(
        bothEnded(
          contents.news.subscribe(instance, listener),
          elsewhere(() => contents.news.recordedElsewhere()),
        ),
        conventionsChanged(ctx, tenant, () => listener.changed(null)),
      )
    },
  }
}

const plugin = createWorkspaceAccessPlugin({
  principals: principalsOf,
  faces: facesOf,
  changes: workspaceFileChangesOf,
})

export const workspaceAccessRow = defineRow({
  row: 'workspace-access',
  implementation: 'real',
  swap: 'implementation',
  manifest: {
    provides: [],
    injects: [accessRegistryKey, principalIssuerKey],
    sameProviderGroup: null,
  },
  lifecycle: { kind: 'none' },
  plugin: { ...plugin, inject: [accessRegistryKey, principalIssuerKey] },
})
