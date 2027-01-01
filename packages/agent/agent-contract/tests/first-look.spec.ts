import type { CategoryDisplay } from '@omne-harness/assets'
import { describe as describeShape, type Shape } from '@omne-harness/shape'
import { describe, expect, it } from 'vitest'
import {
  agentBodyContract,
  agentDefinitionCategoryDisplay,
  loopBodyContract,
  loopDefinitionCategoryDisplay,
} from '@omne-harness/agent-contract'

/** What the extensions tool puts around a category: the head of the answer, the usage and the category line. */
const AROUND = 200
const bytes = (text: string): number => new TextEncoder().encode(text).length

/** The bytes of the first answer of help on a category, as the extensions tool puts it together. */
function firstLook(display: CategoryDisplay, shape: Shape): number {
  const { creation = '', when = '', authoring = '', trial = '' } = display
  const takes = describeShape(shape, { depth: 1 })
  return AROUND + bytes([creation, when, authoring, ...takes, trial].join('\n'))
}

// A longer first look is cut in the middle of the kinds of node: shorten, or move a kind to the rarer ones.
describe('the first look at a category is given whole', () => {
  it('fits an agent definition in 4 KB', () => {
    const shape = agentBodyContract().shape as Shape
    expect(firstLook(agentDefinitionCategoryDisplay, shape)).toBeLessThanOrEqual(4096)
  })

  it('fits a loop definition in 5 KB less what the tool keeps free', () => {
    const shape = loopBodyContract().shape as Shape
    const kept = 160 + bytes(loopDefinitionCategoryDisplay.trial ?? '')
    expect(firstLook(loopDefinitionCategoryDisplay, shape)).toBeLessThanOrEqual(5120 - kept)
  })
})
