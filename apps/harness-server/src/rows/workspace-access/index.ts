import type { Context } from '@deepseek-ai/cordis'
import { accessRegistryKey } from '@omne-harness/access-cordis-contract/cordis'
import { principalIssuerKey } from '@omne-harness/identity/cordis'
import type {
  WorkspaceCopyChanges,
  WorkspaceCopyFaces,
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
  workspaceCopiesKey,
  workspaceInstancesKey,
  workspaceGovernanceKey,
} from '@omne-harness/workspace-cordis-contract/cordis'
import { dynamisKey } from '@omne-harness/dynamis-cordis/cordis'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import { workspaceStorageDomain } from '@omne-harness/workspace-local'
import { tenantScope } from '../../entry/tenant-scope.ts'
import { defineRow } from '../../row.ts'
import { memberActingOfCall } from '../server-entry/identity.ts'
import { sessionListChangesKey } from '../session-list-changes.ts'
import { sessionCopiesKey } from '../workspace-copies/service.ts'
import { bothEnded, elsewhereOf } from '../work-unit/elsewhere.ts'
import { HEEDED } from '../work-unit/heeded.ts'

function principalsOf(ctx: Context): WorkspacePrincipals {
  const actForMember = memberActingOfCall(ctx)
  return {
    async actingFor(login, tenant) {
      const issued = await actForMember(login, tenant)
      return issued.outcome === 'issued' ? { ok: issued.principal } : { refused: issued.outcome }
    },
  }
}

function copiesOf(ctx: Context): WorkspaceCopyFaces | null {
  const copies = ctx.get(workspaceCopiesKey, false)
  const lines = ctx.get(sessionCopiesKey, false)?.lines
  return copies == null || lines === undefined ? null : { copies, lines }
}

/** Another process names no workspace of its commits, so whoever listens reads again after each. A copy is told of with the session that works in it, so what is told of a session as it is listed tells of its copy as well. */
export function workspaceCopyChangesOf(ctx: Context): WorkspaceCopyChanges {
  const elsewhere = heardOnce(told => elsewhereOf(ctx, { domain: workspaceStorageDomain })(told))
  const sessionsElsewhere = heardOnce(told =>
    elsewhereOf(ctx, { participants: HEEDED.SESSIONS })(told),
  )
  return (tenant, workspace, listener) => {
    const news = ctx.get(workspaceCopiesKey, false)?.news
    const text = tenantCodec.encode(tenant)
    if (news === undefined || !text.ok) return undefined
    const ofTenant = (of: string) => {
      if (of === text.value) listener.changed()
    }
    const sessions = ctx.get(sessionListChangesKey, false)
    const ends = [
      news.subscribe(workspace, listener.changed),
      elsewhere(ofTenant),
      sessionsElsewhere(ofTenant),
      ...(sessions === undefined ? [] : [sessions.subscribe(text.value, listener)]),
    ]
    return () => ends.forEach(end => end())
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
    : {
        governance,
        instances,
        catalog,
        files,
        record: files.changes,
        conventions,
        copies: copiesOf(ctx),
      }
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
  const elsewhere = heardOnce(told => elsewhereOf(ctx, { domain: workspaceStorageDomain })(told))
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
  copyChanges: workspaceCopyChangesOf,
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
