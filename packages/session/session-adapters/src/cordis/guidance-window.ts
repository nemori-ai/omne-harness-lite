import type { ModelViewRow } from '@omne-harness/session-contract'
import { createHash } from 'node:crypto'
import type { BlockId, TextContentBlock } from '@omne-harness/content-block'
import type { Message } from '@omne-harness/message'
import {
  workspaceGuidanceBodySchema,
  WORKSPACE_GUIDANCE_PROVENANCE,
  scopesListed,
  workspaceGuidanceManifestSchema,
  type GuidedWorkspace,
  type WorkspaceGuidance,
  type WorkspaceGuidanceManifest,
  type WorkspaceGuidanceScope,
} from '../workspace-guidance.ts'

const manifestPrefix = 'blk_guidance_scope_'
const sourcePrefix = 'blk_guidance_source_'
function blockId(prefix: string, partition: string, text: string): BlockId {
  const digest = createHash('sha256')
    .update(JSON.stringify([partition, text]))
    .digest('base64url')
  return (prefix + digest) as BlockId
}

function block(prefix: string, partition: string, value: unknown): TextContentBlock {
  const text = JSON.stringify(value)
  return {
    kind: 'text',
    id: blockId(prefix, partition, text),
    text,
    visibility: { toModel: true, toHuman: true },
  }
}

export type GuidanceIndex = Readonly<{
  manifest: BlockId | null
  sources: ReadonlySet<BlockId>
  scopes: readonly WorkspaceGuidanceScope[]
  /** A list of several workspaces belongs to each of them. */
  sourceScopes: ReadonlyMap<BlockId, readonly WorkspaceGuidanceScope[]>
}>
export const emptyGuidanceIndex = (): GuidanceIndex => ({
  manifest: null,
  sources: new Set(),
  scopes: [],
  sourceScopes: new Map(),
})

/** An entry proves a body only if its committed identifier matches every byte visible to the model. */
export function extendGuidanceIndex(
  previous: GuidanceIndex,
  messages: readonly Message[],
  partition: string,
  authored?: ReadonlyMap<string, readonly WorkspaceGuidanceScope[]>,
): GuidanceIndex {
  let manifest = previous.manifest
  let sources: Set<BlockId> | undefined
  let scopes: Map<string, WorkspaceGuidanceScope> | undefined
  let sourceScopes: Map<BlockId, readonly WorkspaceGuidanceScope[]> | undefined
  const remember = (id: BlockId, whose: readonly WorkspaceGuidanceScope[]) => {
    if (whose.length === 0 || previous.sourceScopes.has(id)) return
    sourceScopes ??= new Map(previous.sourceScopes)
    scopes ??= new Map(previous.scopes.map(scope => [JSON.stringify(scope), scope]))
    for (const scope of whose) scopes.set(JSON.stringify(scope), scope)
    sourceScopes.set(id, whose)
  }
  for (const message of messages) {
    if (message.role !== 'system_reminder') continue
    for (const part of message.blocks) {
      if (part.kind !== 'text' || !part.visibility.toModel) continue
      const attested = authored?.get(part.id)
      if (attested !== undefined) remember(part.id, attested)
      if (part.id.startsWith(manifestPrefix)) {
        const valid = part.id === blockId(manifestPrefix, partition, part.text)
        manifest = valid ? part.id : null
        if (valid && !previous.sourceScopes.has(part.id)) {
          try {
            const parsed = workspaceGuidanceManifestSchema.safeParse(JSON.parse(part.text))
            if (parsed.success) remember(part.id, scopesListed(parsed.data))
          } catch {}
        }
      }
      if (
        part.id.startsWith(sourcePrefix) &&
        !previous.sources.has(part.id) &&
        part.id === blockId(sourcePrefix, partition, part.text)
      ) {
        sources ??= new Set(previous.sources)
        sources.add(part.id)
        try {
          const body = workspaceGuidanceBodySchema.safeParse(JSON.parse(part.text))
          if (body.success) remember(part.id, [body.data.scope])
        } catch {}
      }
    }
  }
  return {
    manifest,
    sources: sources ?? previous.sources,
    scopes: scopes === undefined ? previous.scopes : [...scopes.values()],
    sourceScopes: sourceScopes ?? previous.sourceScopes,
  }
}

export function guidanceBlocks(
  guidance: WorkspaceGuidance,
  history: readonly Message[],
  partition: string,
): TextContentBlock[] {
  return missingGuidanceBlocks(
    guidance,
    extendGuidanceIndex(emptyGuidanceIndex(), history, partition),
    partition,
  )
}

const key = 'session.workspace-guidance'
const RULE =
  'Each AGENTS.md holds for the files below its own directory. The first workspace is the main one: what its AGENTS.md says about no file in particular holds, whatever another one says of that.'
/** Said instead once the rules of one of them hold everywhere. */
const RULE_WHERE_SOME_HOLD_EVERYWHERE =
  'Each AGENTS.md holds for the files below its own directory, except in a workspace marked rules: everywhere. The person said that the rules of that one hold for all the work of this conversation, in whichever directory it is done; an AGENTS.md in a directory of it holds for the kind of work that directory is about, so look there before you do work of that kind. Where such a rule and another AGENTS.md differ on what may be done or on who has to agree, the stricter one holds; on how a thing is written or laid out, the main workspace. The first workspace is the main one.'
type Attached = Extract<GuidedWorkspace, { state: 'attached' }>
const scopeOf = ({ workspace, instance, root }: Attached) => ({ workspace, instance, root })
const listedIn = ({ sources }: Attached) => sources.map(({ path, digest }) => ({ path, digest }))

const holdsEverywhere = (each: GuidedWorkspace): boolean =>
  each.state === 'attached' && each.rules !== undefined

function manifestOf({ workspaces }: WorkspaceGuidance): WorkspaceGuidanceManifest {
  const [only] = workspaces
  if (only === undefined) return { key, scope: null, sources: [] }
  if (workspaces.length === 1 && only.state === 'attached' && only.unread === undefined)
    return { key, scope: scopeOf(only), sources: listedIn(only) }
  return {
    key,
    rule: workspaces.some(holdsEverywhere) ? RULE_WHERE_SOME_HOLD_EVERYWHERE : RULE,
    workspaces: workspaces.map(each => {
      const { name } = each
      if (each.state === 'lacking') return { name, lacking: each.reason }
      const unread = each.unread?.map(({ path, reason }) => ({ path, reason }))
      const reach = each.rules === undefined ? {} : { rules: each.rules }
      const told = { name, ...reach, scope: scopeOf(each), sources: listedIn(each) }
      return unread === undefined ? told : { ...told, unread }
    }),
  }
}

export function missingGuidanceBlocks(
  guidance: WorkspaceGuidance,
  index: GuidanceIndex,
  partition: string,
): TextContentBlock[] {
  const manifest = block(manifestPrefix, partition, manifestOf(guidance))
  const pending: TextContentBlock[] = []
  if (index.manifest !== manifest.id) pending.push(manifest)
  for (const each of guidance.workspaces) {
    if (each.state === 'lacking') continue
    const scope = scopeOf(each)
    for (const source of each.sources) {
      const body = block(sourcePrefix, partition, { key, scope, source })
      if (!index.sources.has(body.id)) pending.push(body)
    }
  }
  return pending
}

/** Only the original producer assigns an opaque qualification source to its own verified blocks. */
export function guidanceProvenance(
  message: Message,
  partition: string,
): NonNullable<ModelViewRow['provenance']> {
  const index = extendGuidanceIndex(emptyGuidanceIndex(), [message], partition)
  const grouped = new Map<string, string[]>()
  for (const [id, whose] of index.sourceScopes)
    for (const scope of whose) {
      const key = JSON.stringify(scope)
      const blocks = grouped.get(key) ?? []
      blocks.push(id)
      grouped.set(key, blocks)
    }
  return [...grouped].map(([key, blocks]) => ({
    owner: WORKSPACE_GUIDANCE_PROVENANCE,
    key,
    blocks,
  }))
}
