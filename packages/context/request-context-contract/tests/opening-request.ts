import type { LiveLimits } from '@omne-harness/model-contract'
import type { OpeningRequest } from '@omne-harness/request-context-contract'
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
