import { isAbsolute } from 'node:path'
import { z } from 'zod'
import { ConfigError } from '../../config-schema.ts'

const absolutePath = z
  .string()
  .refine(value => (process.platform === 'win32' ? /^[a-z]:[\\/]/i.test(value) : isAbsolute(value)))

export const executionHostRowConfig = z
  .object({
    stateDirectory: absolutePath,
    maintainIntervalMs: z.number().int().positive().safe().default(60000),
    screen: z.boolean().default(true),
    browser: z
      .object({
        executable: absolutePath,
        processes: z.number().int().positive().max(32).default(2),
        tabsPerTenant: z.number().int().positive().safe().default(20),
        readCharsMax: z.number().int().positive().safe().default(64_000),
        proxy: z
          .object({
            server: z.string().trim().min(1),
            bypass: z.string().optional(),
            username: z.string().optional(),
            password: z.string().optional(),
          })
          .strict()
          .optional(),
      })
      .strict()
      .optional(),
  })
  .passthrough()

export function parseExecutionHostRowConfig(value: unknown) {
  const parsed = executionHostRowConfig.safeParse(value)
  if (!parsed.success)
    throw new ConfigError('invalid-config', 'invalid execution-host configuration')
  return parsed.data
}
