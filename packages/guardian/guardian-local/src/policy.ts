import type { GuardianLimits } from '@omne-harness/guardian'
import { z } from 'zod'

const count = z.int().positive()

/** What a deployment sets of its reviews. None of these numbers but the times was measured: they are first guesses. */
export const guardianPolicySchema = z.strictObject({
  actionMs: count.default(15_000),
  connectionMs: count.default(10_000),
  /** How often a call that ended without an answer is made at most, the first one counted. */
  attempts: count.max(10).default(3),
  heldInARow: count.max(30).default(3),
  failedInARow: count.max(30).default(3),
  pauseMs: count.default(300_000),
  saidCharacters: count.default(12_000),
  argumentCharacters: count.default(12_000),
}) satisfies z.ZodType<GuardianLimits>
