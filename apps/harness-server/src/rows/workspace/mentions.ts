import type { Context } from '@deepseek-ai/cordis'
import { workspaceCodec, type Access } from '@omne-harness/legal-identity'
import type { InstanceId } from '@omne-harness/workspace-contract'
import {
  workspaceCatalogKey,
  workspaceContentsKey,
  workspaceCopiesKey,
  workspaceInstancesKey,
} from '@omne-harness/workspace-cordis-contract/cordis'
import {
  DEFAULT_MENTION_SEARCH_MS,
  mentionSearchMsOf,
  workspaceMentionSearchSettings,
} from '@omne-harness/workspace-local'
import type { Attachable, MentionPorts } from '@omne-harness/workspace-mention-source'
import { tenantIndependentSettingsKey } from '../governance/independent-settings-service.ts'
import { sessionFileReadingKey, type ReadingNow } from '../authorization/file-reading.ts'
import { sessionWorkOf } from '../tool-runtime/session-work.ts'
import { nameOfDirectory } from '../session-access/workspace-targets.ts'
import { settingReader } from './setting-reader.ts'

const DESCRIBED_AT_ONCE = 8

async function attachable(
  ctx: Context,
  access: Access<unknown>,
  signal: AbortSignal,
): Promise<readonly Attachable[] | null> {
  const catalog = ctx.get(workspaceCatalogKey, false)
  const listed = await catalog?.list(access)
  if (catalog === undefined || listed?.kind !== 'read') return null
  const found: (readonly Attachable[])[] = listed.value.map(() => [])
  const left = listed.value.entries()
  const work = async (): Promise<void> => {
    for (const [at, { workspace }] of left) {
      if (signal.aborted) return
      const text = workspaceCodec.encode(workspace)
      const view = await catalog.describe(access, workspace)
      if (!text.ok || view.kind !== 'read') continue
      found[at] = view.value.instances.flatMap(({ instance, availability }) => {
        if (availability.kind !== 'available') return []
        const { directory } = availability
        return [{ workspace: text.value, instance, name: nameOfDirectory(directory), directory }]
      })
    }
  }
  await Promise.all(Array.from({ length: DESCRIBED_AT_ONCE }, work))
  return signal.aborted ? null : found.flat()
}

async function canAttach(
  ctx: Context,
  access: Access<unknown>,
  { workspace, instance }: Pick<Attachable, 'workspace' | 'instance'>,
): Promise<boolean> {
  const parsed = workspaceCodec.parse(workspace)
  if (!parsed.ok) return false
  const at = { workspace: parsed.value, instance: instance as InstanceId }
  const verified = await ctx.get(workspaceInstancesKey, false)?.verify(access, at)
  return verified?.kind === 'attachable'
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

async function mayRead(ctx: Context, { principal, tenant }: Access<unknown>): Promise<ReadingNow> {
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
    landed: () => ctx.get(workspaceCopiesKey, false)?.landed,
    attachable: (access, signal) => attachable(ctx, access, signal),
    canAttach: (access, one) => canAttach(ctx, access, one),
    addressOf: (access, root) => addressOf(ctx, access, root),
    mayRead: access => mayRead(ctx, access),
    withinMs: ({ tenant }) => withinMs(tenant),
  }
}
