import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { OFFICIAL_SKILLS } from '@omne-harness/notification-tools'

it('brings one official Skill, connect-source, whose SKILL.md names itself', () => {
  expect(OFFICIAL_SKILLS.map(skill => skill.name)).toEqual(['connect-source'])
  const text = readFileSync(join(OFFICIAL_SKILLS[0]!.directory, 'SKILL.md'), 'utf8')
  expect(text.split('\n').slice(0, 2)).toEqual(['---', 'name: connect-source'])
})
