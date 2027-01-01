import type { ToolConfiguration } from '@omne-harness/tool'
import { z } from 'zod'
import { videoDecoderConfig } from '../video-decoder.ts'

const positive = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER)
const nonNegative = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER)
const timerMs = z.number().int().min(1).max(2_147_483_647)
const jsonLimits = z.strictObject({
  maxBytes: positive,
  maxDepth: positive,
  maxItems: positive,
  maxMembers: positive,
  maxStringLength: positive,
  maxNumberLength: positive,
})

export const toolConfigurationSchema = z.strictObject({
  authorBufferBytes: positive,
  authorBufferItems: positive,
  authorWaitHistoryBytes: positive,
  authorWaitHistoryItems: positive,
  processBatchBytes: positive,
  processBatchDelayMs: nonNegative,
  observerBufferBytes: positive,
  resultPageBytes: positive,
  offloading: z.strictObject({
    maxInlineUtf8Bytes: positive,
    maxRetentionMs: positive,
    maxBodyBytes: positive,
    previewUtf8Bytes: positive,
    maxPageBytes: positive,
    maxWriterMetadataBytes: positive,
    permitMs: positive,
    clockSkewMs: nonNegative,
    orphanGraceMs: positive,
    jsonDocument: jsonLimits,
    jsonRecord: jsonLimits,
  }),
  reconciliationDelayMs: nonNegative,
  ledgerCommitAttempts: positive,
  queueCapacity: positive,
  driverStepsPerRun: positive,
  driverRetryDelayMs: timerMs,
}) satisfies z.ZodType<Omit<ToolConfiguration, 'readResultArguments'>>

export const toolRuntimeConfigSchema = z.strictObject({
  combinationVersion: z.string().min(1).max(1024),
  configuration: toolConfigurationSchema,
  capacity: positive,
  observersPerCall: positive,
  observerQueueFrames: positive,
  observerResidenceMs: positive,
  /** What calls changed and is not yet recorded: so many are tried at once, and so long is asked who made it. */
  untoldChanges: z
    .strictObject({
      pendingCalls: positive.default(1_000),
      authorWaitMs: timerMs.default(600_000),
    })
    .prefault({}),
  /** A change of a file is judged and tried anew so often when another program writes to it at that moment; of what calls read and wrote, so much is kept in memory to tell which lines changed since. */
  seenFiles: z
    .strictObject({
      attempts: positive.default(4),
      keptBytes: positive.default(32 * 1024 * 1024),
    })
    .prefault({}),
  /** The files that are compared with what they were made from before they are handed over, and how much of that goes on. */
  comparedFiles: z
    .strictObject({
      extensions: z.array(z.string().regex(/^[a-z0-9]+$/u)).default([]),
      concurrent: positive.default(1),
      waitMs: timerMs.default(10_000),
      timeMs: timerMs.default(45_000),
    })
    .prefault({}),
  /** The video decoder; with it each call gets a reader, so Files reads videos. */
  video: videoDecoderConfig.optional(),
})

export type ToolRuntimeConfig = z.infer<typeof toolRuntimeConfigSchema>
