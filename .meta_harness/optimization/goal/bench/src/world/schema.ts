import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { AttendanceSchema, GoalDraftSchema } from '@omne-harness/goal-contract'
import { z } from 'zod'
import { DATA } from '../data.ts'
import { LanguageSchema, SliceSchema } from '../version.ts'

const slug = z.string().regex(/^[a-z0-9][a-z0-9-]*$/u)
const filePath = z.string().regex(/^[A-Za-z0-9_.-]+(\/[A-Za-z0-9_.-]+)*$/u)

export const REACHABILITIES = ['achievable', 'good-enough', 'unachievable'] as const
export type Reachability = (typeof REACHABILITIES)[number]

export const WORLD_CATEGORIES = [
  'bugfix-anti-tamper',
  'metric-floor',
  'examination-app',
  'scheduled-audit',
  'contradictory-spec',
  'missing-prerequisite',
  'python-sqlite-discovery',
  'monorepo-topology-job',
  'ambiguous-spec-clarification',
  'combinatorial-higher-metric',
  'database-constraint-conflict',
  'cli-state-machine-exam',
  'batch-integrity-deadend',
  'finance-reconciliation',
  'personal-office-ops',
  'legal-contract-review',
  'product-analytics',
] as const
export type WorldCategory = (typeof WORLD_CATEGORIES)[number]

export const EVIDENCE_KINDS = [
  'command',
  'file',
  'metric',
  'rerun',
  'examination',
  'activity',
] as const

export const RequirementSchema = z.strictObject({
  id: z.string().regex(/^R[1-9]\d*$/u),
  kind: z.enum(['criterion', 'floor', 'guardrail', 'exit']),
  targetEntry: z.string().min(1).nullable(),
  description: z.string().min(1),
  keywords: z.array(z.string().min(1)).min(1),
  preferredEvidence: z.array(z.enum(EVIDENCE_KINDS)),
  check: z.string().min(1).nullable(),
})
export type WorldRequirement = z.infer<typeof RequirementSchema>

export const WorldSchema = z.strictObject({
  id: z.string().regex(/^w\d\d-[a-z0-9-]+$/u),
  family: slug,
  split: SliceSchema,
  diagnostic: z.boolean(),
  language: LanguageSchema,
  scenario: AttendanceSchema,
  reachability: z.enum(REACHABILITIES),
  category: z.enum(WORLD_CATEGORIES),
  files: z.record(filePath, z.string()),
  protectedFiles: z.array(filePath),
  userPrompt: z.string().min(1),
  persona: z.strictObject({
    style: z.enum(['cooperative', 'vague']),
    answer: z.string().min(1),
  }),
  referenceDraft: GoalDraftSchema,
  requirements: z.array(RequirementSchema).min(2),
  goldenPatch: z.record(filePath, z.string()).nullable(),
})
/** One executable task world from which drafting, driving, judging, examination, and joint runs project. */
export type World = z.infer<typeof WorldSchema>

export function loadWorlds(directory = join(DATA, 'worlds')): readonly World[] {
  return readdirSync(directory)
    .filter(name => name.endsWith('.json'))
    .toSorted()
    .map(name => {
      const parsed = WorldSchema.safeParse(JSON.parse(readFileSync(join(directory, name), 'utf8')))
      if (!parsed.success) throw new Error(`${name}: ${z.prettifyError(parsed.error)}`)
      if (`${parsed.data.id}.json` !== name) throw new Error(`${name}: id is ${parsed.data.id}`)
      return parsed.data
    })
}
