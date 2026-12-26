import type { GoalJudging } from '@omne-harness/goal'
import { DEFAULT_JUDGE_CONFIG } from '@omne-harness/goal-contract'
import {
  examinationSettingsOf,
  goalJudgeSettings,
  judgeSettingOf,
  type ExaminationSettings,
} from '@omne-harness/goal-local'
import type { Context } from '@deepseek-ai/cordis'
import type { SettingDefinitions } from '@omne-harness/settings'
import type { GoalConfig } from './config.ts'
import type { GoalHost } from './host.ts'

const UNAVAILABLE = { kind: 'unavailable' } as const
/** Reads what is in force for a tenant of one definition. Undefined: it cannot be read now. */
export type SettingBasis = (tenant: string, definition: SettingDefinitions) => Promise<unknown>

const basisOf = (settings: SettingBasis, tenant: string): Promise<unknown> =>
  settings(tenant, goalJudgeSettings).catch(() => undefined)

/** What the tenant set of examinations, read at each use. Null: it cannot be read now. */
export const examinationSettingsFor = async (
  settings: SettingBasis,
  tenant: string,
): Promise<ExaminationSettings | null> => examinationSettingsOf(await basisOf(settings, tenant))

/** How a judging is asked: the configuration this release was measured with, under the model the session chose for itself, or else the one the tenant's setting names, read at each judging. A tenant that locked its setting is not chosen over. A setting that cannot be read is no basis, never the default. */
export function releaseJudging(settings: SettingBasis): GoalJudging {
  return {
    async config(tenant, _session, chosen) {
      const set = judgeSettingOf(await basisOf(settings, tenant))
      if (set === null) return UNAVAILABLE
      const model = set.locked || chosen === null ? set.model : chosen
      return { kind: 'read', value: { ...DEFAULT_JUDGE_CONFIG, model } }
    },
    async examination(tenant) {
      const set = await examinationSettingsFor(settings, tenant)
      if (set === null) return UNAVAILABLE
      return { kind: 'read', value: { maxExaminations: set.maxExaminations, job: set.job } }
    },
  }
}

export type ReadExamination = (tenant: string) => Promise<ExaminationSettings | null>

/** What a tenant set of examinations, with the model replaced: a read that gives nothing still gives nothing. */
export const underModel =
  (read: ReadExamination, model: string | undefined): ReadExamination =>
  async tenant => {
    const set = await read(tenant)
    if (set === null || model === undefined) return set
    return { ...set, examiner: { ...set.examiner, model } }
  }

/** What is in force for the examinations of a tenant, in this deployment. */
export const examinationOf = (
  ctx: Context,
  host: Pick<GoalHost, 'settingBasis'>,
  { examinerModel }: Pick<GoalConfig, 'examinerModel'>,
): ReadExamination =>
  underModel(
    tenant => examinationSettingsFor((...asked) => host.settingBasis(ctx, ...asked), tenant),
    examinerModel,
  )
