import { describe, expect, it } from 'vitest'
import { isSkillSourcePrefix } from '@omne-harness/skill-contract'
import {
  createMemorySkillEntrySource,
  runConformanceCase,
  skillEntrySourceConformance,
} from '@omne-harness/skill-contract/testing'
import { alice, mallory, type Principal } from './conformance-world.ts'

describe('the memory source conforms to the Skill entry source port (C401, C405)', () => {
  const source = createMemorySkillEntrySource<Principal>({
    prefix: 'mem__',
    label: 'memory',
    skills: { mem__review: { description: 'Reviews.', body: '---\nname: review\n---\n' } },
    may: access => access.principal === 'alice',
  })
  for (const conformance of skillEntrySourceConformance<Principal>())
    it(`${conformance.clause} ${conformance.name}`, async () => {
      const verdict = await runConformanceCase(conformance, {
        source,
        access: alice,
        stranger: mallory,
        known: 'mem__review',
      })
      expect(verdict).toEqual({ kind: 'passed' })
    })
})

it('a prefix is a name of lower-case letters, digits and single hyphens, ending in two underscores', () => {
  expect(
    ['mcp__', 'a1__', 'desk-notes__', 'omne-desktop-skins__'].map(isSkillSourcePrefix),
  ).toEqual([true, true, true, true])
  const wrong = ['mcp_', 'Mcp__', '__', 'mcp__x', '1a__', '-a__', 'a-__', 'a--b__', 'a_b__']
  expect(wrong.map(isSkillSourcePrefix)).toEqual(wrong.map(() => false))
})
