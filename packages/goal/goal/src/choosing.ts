import { JUDGE_MODELS, type Goals } from '@omne-harness/goal-contract'
import type { GoalsDependencies } from './goals.ts'
import { done, refused, UNAVAILABLE, UNKNOWN } from './answers.ts'
import type { createWriting } from './writing.ts'

type Writing = Pick<ReturnType<typeof createWriting>, 'entered' | 'factsOf'>
const NOT_A_MODEL = {
  entry: null,
  field: 'model',
  problem: `choose one of ${JUDGE_MODELS.join(', ')}, or null for what the tenant has set`,
} as const

/** The decision model chosen for the judging of the goals of a line of work, over what the tenant has set. Only a person chooses; it holds from the next judging on. */
export function createChoosing(
  deps: GoalsDependencies,
  { entered, factsOf }: Writing,
): Pick<Goals, 'judgeOf' | 'chooseJudge'> {
  const { store } = deps
  return {
    async judgeOf(caller, { session }) {
      const at = await entered(caller, session, 'read')
      if ('kind' in at) return at
      const read = await store.chosen(caller.tenant, at.work.line)
      return read.kind === 'unavailable' ? UNAVAILABLE : done(read.value)
    },

    async chooseJudge(caller, { session, model }) {
      const at = await entered(caller, session, 'choose-judge')
      if ('kind' in at) return at
      const chosen = model === null ? null : JUDGE_MODELS.find(known => known === model)
      if (chosen === undefined) return refused({ kind: 'invalid', issues: [NOT_A_MODEL] })
      const facts = await factsOf(caller.tenant, at.work)
      if ('kind' in facts) return facts
      const answer = await store.choose(caller.tenant, at.work.line, chosen)
      if (answer.kind === 'unknown') return UNKNOWN
      return answer.kind === 'committed' ? done(chosen) : UNAVAILABLE
    },
  }
}
