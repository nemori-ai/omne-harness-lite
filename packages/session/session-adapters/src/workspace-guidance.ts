import { createHash } from 'node:crypto'
import { basename } from 'node:path'
import { z } from 'zod'
import type { Adoption } from '@omne-harness/session-contract'
import type { NeedBinding, StatefulBlockDescriptor } from '@omne-harness/runtime-context-contract'

export const WORKSPACE_GUIDANCE_PROVENANCE = '@omne-harness/session-adapters/workspace-guidance'
const text = z.string().min(1)
const source = z.strictObject({
  path: text,
  digest: text,
  text: z.string(),
})
export const workspaceGuidanceScopeSchema = z.strictObject({
  workspace: text,
  instance: text,
  root: text,
})
export type WorkspaceGuidanceScope = z.infer<typeof workspaceGuidanceScopeSchema>
const listed = source.pick({ path: true, digest: true })
const oneManifest = z.strictObject({
  key: z.literal('session.workspace-guidance'),
  scope: workspaceGuidanceScopeSchema.nullable(),
  sources: z.array(listed),
})
const severalManifest = z.strictObject({
  key: z.literal('session.workspace-guidance'),
  rule: text,
  workspaces: z.array(
    z.union([
      z.strictObject({
        name: text,
        rules: z.literal('everywhere').optional(),
        scope: workspaceGuidanceScopeSchema,
        sources: z.array(listed),
        unread: z.array(z.strictObject({ path: text, reason: text })).optional(),
      }),
      z.strictObject({ name: text, lacking: text }),
    ]),
  ),
})
/** What is in force now: of the one workspace or none, or of each of several, the main one first. */
export const workspaceGuidanceManifestSchema = z.union([oneManifest, severalManifest])
export type WorkspaceGuidanceManifest = z.infer<typeof workspaceGuidanceManifestSchema>
export const scopesListed = (
  manifest: WorkspaceGuidanceManifest,
): readonly WorkspaceGuidanceScope[] => {
  if ('scope' in manifest) return manifest.scope === null ? [] : [manifest.scope]
  return manifest.workspaces.flatMap(each => ('scope' in each ? [each.scope] : []))
}
export const workspaceGuidanceBodySchema = z.strictObject({
  key: z.literal('session.workspace-guidance'),
  scope: workspaceGuidanceScopeSchema,
  source,
})
const guidedSchema = z.discriminatedUnion('state', [
  z.strictObject({
    state: z.literal('attached'),
    workspace: text,
    instance: text,
    root: text,
    name: text,
    /** The person said that its rules hold for all the work, wherever it is done. */
    rules: z.literal('everywhere').optional(),
    sources: z.array(source),
    absent: z.array(text).optional(),
    unread: z
      .array(
        z.strictObject({
          path: text,
          reason: z.enum(['denied', 'unreadable', 'unknown']),
          diagnostic: text,
        }),
      )
      .optional(),
  }),
  z.strictObject({ state: z.literal('lacking'), name: text, reason: text }),
])
const valueSchema = z.strictObject({ workspaces: z.array(guidedSchema) })

/** Revision 1 held the one selected workspace with all it had to read, or the first file of it that could not be read, or nothing. */
function fromRevision1(value: unknown): unknown {
  if (typeof value !== 'object' || value === null || !('state' in value)) return value
  if (value.state === 'inactive') return { workspaces: [] }
  const { path, reason, diagnostic, ...rest } = value as Readonly<Record<string, unknown>>
  const root = String(rest['root'])
  const one = { ...rest, state: 'attached', name: basename(root) || root }
  const unread = { sources: [], unread: [{ path, reason, diagnostic }] }
  return { workspaces: [value.state === 'unavailable' ? { ...one, ...unread } : one] }
}
export const workspaceGuidanceSchema = z.preprocess(fromRevision1, valueSchema)
export type WorkspaceGuidance = z.infer<typeof valueSchema>
export type GuidedWorkspace = z.infer<typeof guidedSchema>

declare module '@omne-harness/runtime-context-contract' {
  interface ContextBlocks {
    'session.workspace-guidance': WorkspaceGuidance
  }
}

const key = 'session.workspace-guidance'
export const SESSION_WORKSPACE_GUIDANCE: Adoption = Object.freeze({
  owner: '@omne-harness/session-adapters',
  name: key,
  revision: '3',
  digest:
    'sha256:' +
    createHash('sha256')
      .update(JSON.stringify(z.toJSONSchema(valueSchema)))
      .digest('hex'),
})

/** The block as sessions registered it before the rules of a workspace could hold everywhere, and when only one could be attached. */
export const EARLIER_SESSION_WORKSPACE_GUIDANCES: readonly Adoption[] = Object.freeze([
  Object.freeze({
    ...SESSION_WORKSPACE_GUIDANCE,
    revision: '2',
    digest: 'sha256:315359b4c1031b6a9947ba5438cdcf44c365ef5ca021f71e5550e49230d07a02',
  }),
  Object.freeze({
    ...SESSION_WORKSPACE_GUIDANCE,
    revision: '1',
    digest: 'sha256:a2d39438415f9c527765c1e83541d16d492a5e5a71fbdbeddb7343bf4c0ba1e7',
  }),
])

export const workspaceGuidanceDescriptor = Object.freeze({
  key,
  schema: workspaceGuidanceSchema,
  consumers: ['model'] as const,
  required: true,
  disclosure: 'eligibility-checked',
  carriesPrevious: false,
  volatility: 'per-step',
  kind: 'stateful',
  writers: ['coordinator'] as const,
  reduce: (_current: unknown, update: unknown) => workspaceGuidanceSchema.parse(update),
  persistence: 'checkpointed',
  singleWriterPerStep: true,
} satisfies StatefulBlockDescriptor<typeof key, WorkspaceGuidance>)

export const workspaceGuidanceBindings = [
  {
    key,
    need: {
      name: 'session.workspace-guidance-for-model',
      shape: workspaceGuidanceSchema,
      consumer: 'model',
      purpose: 'Read directory instructions from the selected workspace',
      necessity: 'required',
    },
  },
] as const satisfies readonly NeedBinding<typeof key, WorkspaceGuidance>[]
