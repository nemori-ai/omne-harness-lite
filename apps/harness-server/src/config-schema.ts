import { isAbsolute } from 'node:path'
import { z } from 'zod'
import type { RowId } from './types.ts'

export type ConfigErrorCode =
  | 'invalid-config'
  | 'async-schema'
  | 'unknown-plugin'
  | 'duplicate-row-id'
  | 'unknown-target'

export class ConfigError extends Error {
  readonly code: ConfigErrorCode

  constructor(code: ConfigErrorCode, message: string) {
    super(message)
    this.name = 'ConfigError'
    this.code = code
  }
}

export function parseBoundary<S extends z.ZodType>(schema: S, input: unknown): z.output<S> {
  let result: z.ZodSafeParseResult<z.output<S>>
  try {
    result = schema.safeParse(input) as z.ZodSafeParseResult<z.output<S>>
  } catch (error) {
    if (error instanceof z.core.$ZodAsyncError) {
      throw new ConfigError('async-schema', 'configuration schema must be synchronous')
    }
    throw error
  }
  if (result.success) return result.data
  const issues = result.error.issues
  const code = issues.map(issueTag).find(tag => tag !== undefined) ?? 'invalid-config'
  const detail = issues
    .map(issue => `${issue.path.map(String).join('.') || '<root>'}: ${issue.message}`)
    .join('; ')
  throw new ConfigError(code, detail)
}

function issueTag(issue: z.core.$ZodIssue): ConfigErrorCode | undefined {
  return issue.code === 'custom'
    ? (issue.params?.['tag'] as ConfigErrorCode | undefined)
    : undefined
}

const rowIdSchema = z
  .string()
  .regex(/^[a-z0-9][a-z0-9-]*$/, 'row id must be lower-case letters, digits and hyphens')
  .transform(id => id as RowId)

const roleSchema = z.enum(['daemon', 'storage', 'worker'])

const dataSchema = z.json()

function rowSchema(allowlist: readonly string[]) {
  return z.strictObject({
    id: rowIdSchema,
    plugin: z.string().refine(name => allowlist.includes(name), {
      error: issue => `plugin export "${String(issue.input)}" is not in the allowlist`,
      params: { tag: 'unknown-plugin' satisfies ConfigErrorCode },
    }),
    config: dataSchema,
    roles: z.array(roleSchema).min(1).optional(),
  })
}

const absolutePath = z.string().refine(isAbsolute, 'expected an absolute path')

/** An external row: its implementation comes from the version directory the operator names. */
const directoryRowSchema = z.strictObject({
  id: rowIdSchema,
  directory: absolutePath,
  config: dataSchema,
})

export function distributionSchema(allowlist: readonly string[]) {
  return z
    .strictObject({
      profile: z.enum(['single', 'daemon']).optional(),
      /** How many worker processes a daemon runs; the slots are numbered from one. */
      workers: z.number().int().min(1).max(64).optional(),
      /** A unit whose worker fell this often within this long is paused until a person retries it. */
      unitPause: z
        .strictObject({
          falls: z.number().int().min(1).max(1000),
          withinSeconds: z.number().int().min(1).max(86_400),
        })
        .optional(),
      /** Whether a worker may place a tool call on another slot, and how long its own queue must be first; absent, it may not. */
      callPlacement: z
        .strictObject({
          enabled: z.boolean(),
          queueBound: z.number().int().min(0).max(100_000),
        })
        .optional(),
      /** The Worker slots of the storage of all workers together, which the daemon grants and takes back; absent, each worker keeps its own limit. */
      workerSlots: z.strictObject({ total: z.number().int().min(1).max(100_000) }).optional(),
      rows: z.array(rowSchema(allowlist)),
    })
    .superRefine((value, ctx) => {
      const seen = new Set<string>()
      for (const [index, row] of value.rows.entries()) {
        if (seen.has(row.id)) {
          ctx.addIssue({
            code: 'custom',
            path: ['rows', index, 'id'],
            message: `duplicate row id "${row.id}"`,
            params: { tag: 'duplicate-row-id' satisfies ConfigErrorCode },
          })
        }
        seen.add(row.id)
      }
    })
}

export function operatorSchema(allowlist: readonly string[]) {
  return z.strictObject({
    ops: z.array(
      z.discriminatedUnion('kind', [
        z.strictObject({ kind: z.literal('replace'), id: rowIdSchema, config: dataSchema }),
        z.strictObject({ kind: z.literal('disable'), id: rowIdSchema }),
        z.strictObject({
          kind: z.literal('insert'),
          after: rowIdSchema,
          row: z.union([rowSchema(allowlist), directoryRowSchema]),
        }),
      ]),
    ),
    /** The version directories this deployment takes without a publisher's signature. */
    versionDirectories: z.array(absolutePath).optional(),
  })
}
