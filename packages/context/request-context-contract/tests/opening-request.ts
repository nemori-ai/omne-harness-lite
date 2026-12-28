import type { LiveLimits } from '@omne-harness/model-contract'
import type {
  OpeningHandover,
  OpeningMeasure,
  OpeningRequest,
} from '@omne-harness/request-context-contract'
import { adoption } from './fixtures.js'

export const LIMITS: LiveLimits = {
  instructionsTokens: '16384',
  historyMessages: '128',
  historyTokens: '8192',
  commandTokens: '500',
}
export function request(limits: Partial<LiveLimits> = {}, own = 'be brief'): OpeningRequest {
  return {
    recipient: { route: 'lab/live', profile: adoption, limits: { ...LIMITS, ...limits } },
    instructions: { own, joint: '\n\n' },
  }
}

/** A count no estimate in the source shares: a word is a token, a run of other characters one each. */
export const words = (text: string): number => text.match(/[a-z]+|[^a-z\s]/giu)?.length ?? 0
export const PER_MESSAGE = 4
export const counting =
  (count: (text: string) => number = words): OpeningMeasure<never> =>
  async texts => ({ ok: { tokens: texts.map(count), perMessage: PER_MESSAGE } })
export const costOf = (history: readonly Readonly<{ text: string }>[], count = words): number =>
  history.reduce((sum, { text }) => sum + count(text) + PER_MESSAGE, 0)
export const told = (more: Partial<OpeningHandover> = {}): OpeningHandover => ({
  folds: new Set(),
  doing: null,
  earlier: () => '',
  ...more,
})
