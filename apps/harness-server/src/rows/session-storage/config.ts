import { isAbsolute } from 'node:path'
import { z } from 'zod'
import { DEFAULT_SESSION_INTAKE_LIMITS } from '@omne-harness/session-contract'

export const DOMAIN_RULE = 'organization-account/1'

export const sessionStorageRowConfigSchema = z.strictObject({
  combinationVersion: z.string().min(1).max(1024),
  directoryFile: z.string().refine(isAbsolute, 'directoryFile must be an absolute path'),
  domainRule: z.literal(DOMAIN_RULE),
  intakeLimits: z
    .strictObject({
      maxPendingInputs: z
        .number()
        .int()
        .min(1)
        .max(Number.MAX_SAFE_INTEGER)
        .default(DEFAULT_SESSION_INTAKE_LIMITS.maxPendingInputs),
      maxInputBytes: z
        .number()
        .int()
        .min(1)
        .max(Number.MAX_SAFE_INTEGER)
        .default(DEFAULT_SESSION_INTAKE_LIMITS.maxInputBytes),
    })
    .prefault({}),
  /** True: the pending limit is the tenant's setting, read through the tenant-level scope. */
  tenantBudget: z.boolean().default(false),
  /** Which execution slot this process holds; model and tool facts of a tenant live in its domain. */
  slot: z.string().min(1).max(120).default('local'),
  /** How many sessions at rest this process keeps warm: the working copy of their journal and what every other holder built for them; absent: 256. */
  warmSessions: z.number().int().min(0).max(65_536).optional(),
  /** A worker of a daemon: the directory is kept by the storage service on this socket, not here. */
  directoryService: z.strictObject({ socket: z.string().min(1) }).optional(),
})

export type SessionStorageRowConfig = z.infer<typeof sessionStorageRowConfigSchema>
