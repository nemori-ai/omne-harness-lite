import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import {
  DEFAULT_BUDGET_EXAMINATIONS,
  DEFAULT_BUDGET_ROUNDS,
  DEFAULT_JUDGE_CONFIG,
  GOAL_USAGE,
  JudgeConfigSchema,
  STALL_LIMIT,
  type JudgeConfig,
} from '@omne-harness/goal-contract'
import { z } from 'zod'

export const LANGUAGES = ['zh', 'en', 'fr', 'ru', 'ar', 'ja', 'ko'] as const
export type Language = (typeof LANGUAGES)[number]
export const LanguageSchema = z.enum(LANGUAGES)

export const SLICES = ['tuning', 'heldout', 'fresh'] as const
export type Slice = (typeof SLICES)[number]
export const SliceSchema = z.enum(SLICES)

export const PANEL_MODELS = [
  'anthropic/claude-opus-5.5',
  'openai/gpt-6.2-sol',
  'deepseek/deepseek-v4.1-flash',
  'minimax/minimax-m4',
] as const
export type PanelModel = (typeof PANEL_MODELS)[number]

const InstructionBlockSchema = z.strictObject({
  id: z.string().min(1),
  text: z.string().min(1),
})

export const DrivingSkillSchema = z.strictObject({
  name: z.string().regex(/^[a-z0-9][a-z0-9-]*$/u),
  description: z.string().min(1).max(300),
  body: z.string().min(1),
})
export type DrivingSkill = z.infer<typeof DrivingSkillSchema>

export const VersionSchema = z.strictObject({
  id: z.string().regex(/^v[0-9]+[a-z0-9-]*$/u),
  parent: z.string().nullable(),
  summary: z.string().min(1),
  usage: z.string().min(1),
  drivingSkill: DrivingSkillSchema.nullable(),
  notes: z.strictObject({
    startPrefix: z.string(),
    continueFooter: z.string(),
  }),
  judge: JudgeConfigSchema,
  examiner: z.strictObject({
    model: z.string().min(1),
    instructions: z.array(InstructionBlockSchema).min(1),
  }),
  policy: z.strictObject({
    stallLimit: z.int().min(1).max(50),
    defaultRounds: z.int().min(1).max(200),
    defaultExaminations: z.int().min(1).max(20),
  }),
})
/** One complete configuration of all six tunable pieces of the goal topic. */
export type Version = z.infer<typeof VersionSchema>

const REPO = resolve(import.meta.dirname, '..', '..', '..', '..', '..')
const SERVE_DIST = join(REPO, 'apps/harness-server/config/serve.distribution.json')

export function releaseExaminerInstructions(): readonly z.infer<typeof InstructionBlockSchema>[] {
  const dist = JSON.parse(readFileSync(SERVE_DIST, 'utf8')) as {
    rows: readonly {
      id: string
      config?: {
        mappings?: readonly {
          name: string
          definition?: { instructions?: readonly { id: string; text: string }[] }
        }[]
      }
    }[]
  }
  const adoptions = dist.rows.find(row => row.id === 'agent-adoptions')
  const examiner = adoptions?.config?.mappings?.find(mapping => mapping.name === 'examiner')
  const blocks = examiner?.definition?.instructions ?? []
  if (blocks.length === 0) throw new Error('release examiner definition has no instructions')
  return blocks
}

export function buildAnchorVersion(): Version {
  return loadVersion(join(import.meta.dirname, '..', 'configs', 'versions', 'v0.json'))
}

export function buildCurrentReleaseVersion(): Version {
  const judge: JudgeConfig = structuredClone(DEFAULT_JUDGE_CONFIG)
  return VersionSchema.parse({
    id: 'v4',
    parent: 'v0',
    summary:
      'Round 4 (dspy.GEPA multi-scenario evolution from v0 + state-machine reachability invariants): stack-agnostic wrapped Goal propose/track, Ask/examination/rules boundaries, good-enough command/file pairing, zero-roundtrip write-before-verify & Files-read notes, defaultRounds=12, judge reply=noted (0 few-shot demos, drivingSkill=null).',
    usage: GOAL_USAGE,
    drivingSkill: null,
    notes: {
      startPrefix:
        'A goal was set; work on it now and keep every N rule (never change protected files or checks). Finish all file writes first; if a script wrote a file for a file criterion, call Files read on that exact path.',
      continueFooter:
        'As your last steps, run each declared command in its own Shell execute call (exact text; no &&, ;, or cd), then call Goal track with criteria {ID:{status:"claimed-done"|"working"|"blocked",refs:[callId]}} and cite the call IDs from recent tool calls. If a verified block stops you, prove it with one standalone check, then track obstacle {what,tried:[callId],exit} plus proposal {kind:"exit",exit:"X-id"} or {kind:"unattainable"}.',
    },
    judge,
    examiner: {
      model: 'anthropic/claude-haiku-5.5',
      instructions: releaseExaminerInstructions(),
    },
    policy: {
      stallLimit: STALL_LIMIT,
      defaultRounds: DEFAULT_BUDGET_ROUNDS,
      defaultExaminations: DEFAULT_BUDGET_EXAMINATIONS,
    },
  })
}

export function loadVersion(file: string): Version {
  return VersionSchema.parse(JSON.parse(readFileSync(file, 'utf8')))
}
