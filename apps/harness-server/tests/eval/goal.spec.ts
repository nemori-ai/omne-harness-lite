import { describe, expect, it } from 'vitest'
import { GOAL_USAGE } from '@omne-harness/goal-contract'
import { EVAL_GOAL_PROMPT } from '../../src/eval/goal.ts'

const paragraphs = (text: string) => text.split('\n\n')
const usage = paragraphs(GOAL_USAGE)
const prompt = paragraphs(EVAL_GOAL_PROMPT)

describe('the prompt /goal hands out in the eval assembly', () => {
  it('writes the format of a body as the release does, word for word', () => {
    expect(prompt).toHaveLength(7)
    expect(prompt[3]).toBe(usage[2])
    expect(prompt[5]).toBe(usage[4])
  })

  it('keeps the rule for a numeric target as the release words it, and asks for no person and no card', () => {
    const numeric = usage[3]?.split('\n').find(line => line.startsWith('- Any numeric target'))
    expect(numeric).toBeDefined()
    expect(prompt[4]?.split('\n').at(-1)).toBe(numeric)
    expect(EVAL_GOAL_PROMPT).not.toContain('confirm it on a card')
    expect(EVAL_GOAL_PROMPT).toContain('Do not use person: nobody is here to confirm.')
  })

  it('ends as the usage text of the release ends, without the way to revise a goal', () => {
    const revise = ' To revise a standing goal, call propose with changes by number.'
    expect(usage.at(-1)?.endsWith(revise)).toBe(true)
    expect(prompt.at(-1)).toBe(usage.at(-1)?.slice(0, -revise.length))
  })
})
