import type { Context } from '@deepseek-ai/cordis'
import { workspaceCodec, type Access } from '@omne-harness/legal-identity'
import type { InstanceView } from '@omne-harness/workspace-contract'
import {
  workspaceCatalogKey,
  workspaceContentsKey,
} from '@omne-harness/workspace-cordis-contract/cordis'
import {
  DEFAULT_MENTION_SEARCH_MS,
  mentionSearchMsOf,
  workspaceMentionSearchSettings,
} from '@omne-harness/workspace-local'
import type { Attachable, MentionPorts } from '@omne-harness/workspace-mention-source'
import { tenantIndependentSettingsKey } from '../governance/independent-settings-service.ts'
import { sessionFileReadingKey } from '../authorization/file-reading.ts'
import { sessionWorkOf } from '../tool-runtime/session-work.ts'
import { nameOfDirectory } from '../session-access/workspace-targets.ts'
import { settingReader } from './setting-reader.ts'

async function attachable(
  ctx: Context,
  access: Access<unknown>,
): Promise<readonly Attachable[] | null> {
  const catalog = ctx.get(workspaceCatalogKey, false)
  const listed = await catalog?.list(access)
  if (catalog === undefined || listed?.kind !== 'read') return null
  const views = await Promise.all(
    listed.value.map(async ({ workspace }) => {
      const text = workspaceCodec.encode(workspace)
      const view = await catalog.describe(access, workspace)
      if (!text.ok || view.kind !== 'read') return []
      return view.value.instances.flatMap(({ instance, availability }: InstanceView) => {
        if (availability.kind !== 'available') return []
        const { directory } = availability
        return [{ workspace: text.value, instance, name: nameOfDirectory(directory), directory }]
      })
    }),
  )
  return views.flat()
}

async function addressOf(
  ctx: Context,
  access: Access<unknown>,
  { workspace, instance }: Readonly<{ workspace: string; instance: string }>,
): Promise<string | null> {
  const parsed = workspaceCodec.parse(workspace)
  const view = parsed.ok
    ? await ctx.get(workspaceCatalogKey, false)?.describe(access, parsed.value)
    : undefined
  if (view?.kind !== 'read') return null
  return view.value.instances.find(each => each.instance === instance)?.address ?? null
}

async function mayRead(
  ctx: Context,
  { principal, tenant }: Access<unknown>,
): Promise<boolean | 'unavailable'> {
  const acting = sessionWorkOf(principal, tenant)?.principal
  if (acting === undefined) return false
  const reading = ctx.get(sessionFileReadingKey, false)
  return (await reading?.mayRead({ principal: acting, tenant, execution: null })) ?? 'unavailable'
}

export function mentionPorts(ctx: Context): MentionPorts<unknown> {
  const contents = () => ctx.get(workspaceContentsKey, false)
  const withinMs = settingReader(
    () => ctx.get(tenantIndependentSettingsKey, false),
    workspaceMentionSearchSettings,
    mentionSearchMsOf,
    DEFAULT_MENTION_SEARCH_MS,
  )
  return {
    files: contents,
    names: () => contents()?.names,
    changes: () => contents()?.changes,
    attachable: access => attachable(ctx, access),
    addressOf: (access, root) => addressOf(ctx, access, root),
    mayRead: access => mayRead(ctx, access),
    withinMs: ({ tenant }) => withinMs(tenant),
  }
}
