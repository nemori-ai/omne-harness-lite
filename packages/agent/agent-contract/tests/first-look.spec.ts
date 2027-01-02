import type { CategoryDisplay } from '@omne-harness/assets'
import { describe as describeShape, type Shape } from '@omne-harness/shape'
import { describe, expect, it } from 'vitest'
import {
  agentBodyContract,
  agentDefinitionCategoryDisplay,
  loopBodyContract,
  loopDefinitionCategoryDisplay,
} from '@omne-harness/agent-contract'

const bytes = (text: string): number => new TextEncoder().encode(text).length
/** The line of usage the extensions tool puts first. */
const USAGE =
  'Usage: OmneExtensions {"command": "publish", "params": {id, category, name, dir?, data?, brings?=leave|source|code|data}}'
const HEAD = 'done OmneExtensions help publish'

/** The lines of the first answer of help on a category, as the extensions tool puts them together. */
function firstLook(category: string, display: CategoryDisplay, shape: Shape): string {
  const { creation = '', when = '', authoring = '', trial = '' } = display
  return [
    USAGE,
    `category ${category}: from a directory. ${creation}`,
    `when to use: ${when}`,
    authoring,
    'takes:',
    ...describeShape(shape, { depth: 1 }),
    `how to try one: ${trial}`,
    '',
  ].join('\n')
}

// A longer first look is cut in the middle of the kinds of node: shorten, or move a kind to the rarer ones.
describe('the first look at a category is given whole', () => {
  it('fits an agent definition in 4 KB', () => {
    const shape = agentBodyContract().shape as Shape
    const look = firstLook('AgentDefinition', agentDefinitionCategoryDisplay, shape)
    expect(bytes(`${HEAD}\n${look}`)).toBeLessThanOrEqual(4096)
  })

  it('shows how a gate is written where a definition names one', () => {
    const look = firstLook(
      'AgentDefinition',
      agentDefinitionCategoryDisplay,
      agentBodyContract().shape as Shape,
    )
    expect(look).toMatch(
      /^letThrough: \[\{ capabilityId: tool\.Files, enforcementKey: tool\.read \}\].*permissionBounds: the same with allowedSet/mu,
    )
  })

  it('fits a loop definition in 5 KB less what the tool keeps free', () => {
    const shape = loopBodyContract().shape as Shape
    const look = firstLook('LoopDefinition', loopDefinitionCategoryDisplay, shape)
    // The tool keeps 160 bytes and room for the last line, which it says again when it cuts.
    const last = `how to try one: ${loopDefinitionCategoryDisplay.trial ?? ''}\n`
    expect(bytes(look)).toBeLessThanOrEqual(5120 - 160 - bytes(last))
  })
})
